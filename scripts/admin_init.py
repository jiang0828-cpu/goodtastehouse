"""Initialize SQLite schema, bootstrap the first admin account safely (zero hardcoded passwords), and optionally issue invite codes."""

from __future__ import annotations

import argparse
import getpass
import os
import secrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.config import load_config
from backend.db import db_session, record_audit_log, run_migrations, utc_now_iso
from backend.security import USERNAME_RE, generate_invite_code, hash_password


def bootstrap_admin(
    *,
    db_path: Path,
    username: str = "admin",
    display_name: str = "掌勺管理员",
    password: str,
    invite_count: int = 2,
    super_admin: bool = False,
) -> dict:
    """Create or ensure an active admin (or super-admin) user and issue optional starter invite codes."""
    if not USERNAME_RE.match(username):
        raise ValueError("管理员用户名需为 2–24 位中英文、数字、下划线或短横线")
    pw_hash = hash_password(password)
    run_migrations(db_path)
    super_flag = 1 if super_admin else 0

    now = datetime.now(timezone.utc).replace(microsecond=0)
    now_iso = now.isoformat()
    expires_iso = (now + timedelta(days=30)).isoformat()
    created_invites: list[str] = []

    with db_session(db_path) as conn:
        existing = conn.execute("SELECT id, COALESCE(is_super_admin, 0) AS is_super_admin FROM users WHERE username = ?", (username,)).fetchone()
        if existing:
            admin_id = existing["id"]
            keep_super = 1 if (super_flag or int(existing["is_super_admin"])) else 0
            conn.execute(
                """
                UPDATE users
                SET display_name = ?, password_hash = ?, role = 'admin', is_super_admin = ?, status = 'active', updated_at = ?
                WHERE id = ?
                """,
                (display_name, pw_hash, keep_super, now_iso, admin_id),
            )
            super_flag = keep_super
            action = "cli.super_admin_reset" if super_flag else "cli.admin_reset"
        else:
            admin_id = "u_" + secrets.token_hex(8)
            conn.execute(
                """
                INSERT INTO users (id, username, display_name, password_hash, role, is_super_admin, status, household_id, invited_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'admin', ?, 'active', NULL, 'system_cli', ?, ?)
                """,
                (admin_id, username, display_name, pw_hash, super_flag, now_iso, now_iso),
            )
            action = "cli.super_admin_bootstrap" if super_flag else "cli.admin_bootstrap"

        for _ in range(max(0, invite_count)):
            code = generate_invite_code("YW")
            conn.execute(
                """
                INSERT INTO invites (code, target_role, household_id, max_uses, used_count, note, created_by, expires_at, revoked_at, created_at)
                VALUES (?, 'user', NULL, 1, 0, '初始化亲友邀请码', ?, ?, NULL, ?)
                """,
                (code, admin_id, expires_iso, now_iso),
            )
            created_invites.append(code)

        record_audit_log(
            conn,
            actor_user_id=admin_id,
            actor_username=username,
            action=action,
            target_type="user",
            target_id=admin_id,
            detail={"starterInvites": len(created_invites)},
        )

    return {
        "adminId": admin_id,
        "username": username,
        "displayName": display_name,
        "isSuperAdmin": bool(super_flag),
        "inviteCodes": created_invites,
        "initializedAt": utc_now_iso(),
    }


def main() -> int:
    """CLI entry point for safe administrator initialization."""
    parser = argparse.ArgumentParser(description="Initialize Renjian Youwei database and admin account.")
    parser.add_argument("--data-dir", type=Path, default=None, help="Runtime data directory containing renjian.db")
    parser.add_argument("--username", default="admin", help="Administrator login username")
    parser.add_argument("--display-name", default="掌勺管理员", help="Administrator display name")
    parser.add_argument("--super-admin", action="store_true", help="Grant highest super-administrator privileges")
    parser.add_argument("--generate-password", action="store_true", help="Generate a strong one-time random password")
    parser.add_argument("--invites", type=int, default=2, help="Number of starter invite codes to issue")
    args = parser.parse_args()

    overrides = {"RENJIAN_DATA_DIR": str(args.data_dir.resolve())} if args.data_dir else None
    cfg = load_config(overrides)

    generated_once = False
    if args.generate_password:
        password = secrets.token_urlsafe(14)
        generated_once = True
    elif os.environ.get("RENJIAN_BOOTSTRAP_PASSWORD"):
        password = os.environ["RENJIAN_BOOTSTRAP_PASSWORD"]
    else:
        p1 = getpass.getpass("请输入新管理员密码（至少8位，输入不回显）: ")
        p2 = getpass.getpass("请再次输入确认管理员密码: ")
        if p1 != p2:
            print("错误：两次输入的密码不一致。", file=sys.stderr)
            return 1
        password = p1

    result = bootstrap_admin(
        db_path=cfg.db_path,
        username=args.username,
        display_name=args.display_name,
        password=password,
        invite_count=args.invites,
        super_admin=bool(args.super_admin),
    )
    tier_label = "超级管理员" if result["isSuperAdmin"] else "管理员"
    print(f"数据库迁移与{tier_label}初始化完成：{cfg.db_path}")
    print(f"{tier_label}账号：{result['username']}（显示名：{result['displayName']}）")
    if generated_once:
        print(f"一次性随机初始密码（请立即保存并在首次登录后修改）：{password}")
    if result["inviteCodes"]:
        print("初始亲友注册邀请码：", ", ".join(result["inviteCodes"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
