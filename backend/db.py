"""SQLite WAL database manager, ordered schema migrations (v2.0–v2.6), and online consistent backup."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


MIGRATIONS: tuple[tuple[int, str, str], ...] = (
    (
        1,
        "v2.0_system_meta",
        """
        CREATE TABLE IF NOT EXISTS system_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        """,
    ),
    (
        2,
        "v2.2_accounts_invites_sessions",
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            display_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin', 'user', 'family_member')),
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
            household_id TEXT,
            invited_by TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            last_login_at TEXT
        );

        CREATE TABLE IF NOT EXISTS invites (
            code TEXT PRIMARY KEY,
            target_role TEXT NOT NULL DEFAULT 'user' CHECK(target_role IN ('user', 'family_member')),
            household_id TEXT,
            max_uses INTEGER NOT NULL DEFAULT 1,
            used_count INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL,
            expires_at TEXT,
            revoked_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            user_agent TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
        """,
    ),
    (
        3,
        "v2.3_personal_sync_and_private_photos",
        """
        CREATE TABLE IF NOT EXISTS user_sync_states (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            favorites_json TEXT NOT NULL DEFAULT '{}',
            ratings_json TEXT NOT NULL DEFAULT '{}',
            checked_steps_json TEXT NOT NULL DEFAULT '{}',
            family_json TEXT NOT NULL DEFAULT '{"members":[],"applyFilter":false}',
            planner_json TEXT NOT NULL DEFAULT '{}',
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_photos (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            entry_id TEXT NOT NULL DEFAULT '',
            rel_path TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            byte_size INTEGER NOT NULL,
            width INTEGER NOT NULL DEFAULT 0,
            height INTEGER NOT NULL DEFAULT 0,
            sha256 TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_user_photos_user ON user_photos(user_id);

        CREATE TABLE IF NOT EXISTS journal_entries (
            id TEXT NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            dish_id TEXT NOT NULL DEFAULT '',
            dish_name TEXT NOT NULL,
            cooked_date TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            photo_ids_json TEXT NOT NULL DEFAULT '[]',
            version INTEGER NOT NULL DEFAULT 1,
            deleted_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, id)
        );
        CREATE INDEX IF NOT EXISTS idx_journal_user_updated ON journal_entries(user_id, updated_at);
        """,
    ),
    (
        4,
        "v2.4_friend_meal_shares",
        """
        CREATE TABLE IF NOT EXISTS friend_shares (
            token TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            entry_id TEXT NOT NULL,
            dish_id TEXT NOT NULL DEFAULT '',
            dish_name TEXT NOT NULL,
            cooked_date TEXT NOT NULL,
            note_snapshot TEXT NOT NULL DEFAULT '',
            photo_ids_json TEXT NOT NULL DEFAULT '[]',
            visibility TEXT NOT NULL CHECK(visibility IN ('specified_users', 'unlisted_token')),
            access_code_hash TEXT NOT NULL DEFAULT '',
            include_note INTEGER NOT NULL DEFAULT 1,
            include_photos INTEGER NOT NULL DEFAULT 1,
            include_author_name INTEGER NOT NULL DEFAULT 1,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            view_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_friend_shares_owner ON friend_shares(owner_user_id);

        CREATE TABLE IF NOT EXISTS friend_share_recipients (
            share_token TEXT NOT NULL REFERENCES friend_shares(token) ON DELETE CASCADE,
            recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            PRIMARY KEY (share_token, recipient_user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_share_recipient_user ON friend_share_recipients(recipient_user_id);
        """,
    ),
    (
        5,
        "v2.5_household_collaboration",
        """
        CREATE TABLE IF NOT EXISTS households (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            owner_user_id TEXT NOT NULL REFERENCES users(id),
            join_code TEXT NOT NULL UNIQUE,
            dietary_profiles_json TEXT NOT NULL DEFAULT '{"members":[],"applyFilter":true}',
            shared_planner_json TEXT NOT NULL DEFAULT '{}',
            shopping_checks_json TEXT NOT NULL DEFAULT '{}',
            extra_items_json TEXT NOT NULL DEFAULT '[]',
            revision INTEGER NOT NULL DEFAULT 1,
            updated_by_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS household_members (
            household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            member_role TEXT NOT NULL DEFAULT 'member' CHECK(member_role IN ('owner', 'member')),
            joined_at TEXT NOT NULL,
            PRIMARY KEY (household_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_household_members_user ON household_members(user_id);
        """,
    ),
    (
        6,
        "v2.6_admin_recipes_and_audit_logs",
        """
        CREATE TABLE IF NOT EXISTS custom_recipes (
            id TEXT PRIMARY KEY,
            is_override INTEGER NOT NULL DEFAULT 0,
            is_published INTEGER NOT NULL DEFAULT 1,
            recipe_json TEXT NOT NULL,
            video_json TEXT NOT NULL DEFAULT '{}',
            updated_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            actor_user_id TEXT,
            actor_username TEXT NOT NULL DEFAULT '',
            action TEXT NOT NULL,
            target_type TEXT NOT NULL DEFAULT '',
            target_id TEXT NOT NULL DEFAULT '',
            detail_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
        """,
    ),
    (
        7,
        "v2.7_super_admin_flag",
        """
        ALTER TABLE users ADD COLUMN is_super_admin INTEGER NOT NULL DEFAULT 0;
        """,
    ),
)


def connect_db(db_path: Path) -> sqlite3.Connection:
    """Open a configured SQLite connection with WAL, foreign keys, and Row factory."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


@contextmanager
def db_session(db_path: Path) -> Iterator[sqlite3.Connection]:
    """Yield a transactional SQLite connection that commits on exit and closes cleanly."""
    conn = connect_db(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def run_migrations(db_path: Path, target_version: int | None = None) -> list[int]:
    """Apply pending SQLite migrations in strict version order and return newly applied versions."""
    applied_now: list[int] = []
    with db_session(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            );
            """
        )
        existing = {
            int(row["version"])
            for row in conn.execute("SELECT version FROM schema_migrations ORDER BY version").fetchall()
        }
        now = utc_now_iso()
        for version, name, sql in MIGRATIONS:
            if target_version is not None and version > target_version:
                break
            if version in existing:
                continue
            conn.executescript(sql)
            conn.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                (version, name, now),
            )
            applied_now.append(version)

        conn.execute(
            """
            INSERT INTO system_meta (key, value, updated_at)
            VALUES ('schema_version', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
            """,
            (str(max(existing | set(applied_now) | {1})), now),
        )
    return applied_now


def record_audit_log(
    conn: sqlite3.Connection,
    *,
    actor_user_id: str | None,
    actor_username: str,
    action: str,
    target_type: str = "",
    target_id: str = "",
    detail: dict | None = None,
) -> None:
    """Append an operational audit log row inside the active transaction."""
    conn.execute(
        """
        INSERT INTO audit_logs (actor_user_id, actor_username, action, target_type, target_id, detail_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            actor_user_id,
            actor_username,
            action,
            target_type,
            target_id,
            json.dumps(detail or {}, ensure_ascii=False),
            utc_now_iso(),
        ),
    )


def online_backup_sqlite(source_db: Path, destination_db: Path) -> dict:
    """Perform a transactionally consistent online backup of a live WAL SQLite database."""
    if not source_db.is_file():
        raise FileNotFoundError(f"源数据库不存在: {source_db}")
    destination_db.parent.mkdir(parents=True, exist_ok=True)
    if destination_db.exists():
        destination_db.unlink()

    src_conn = connect_db(source_db)
    dst_conn = sqlite3.connect(str(destination_db))
    try:
        src_conn.backup(dst_conn)
        dst_conn.execute("PRAGMA journal_mode=DELETE;")
        check = dst_conn.execute("PRAGMA integrity_check;").fetchone()
        integrity = str(check[0]) if check else "unknown"
        if integrity.lower() != "ok":
            raise RuntimeError(f"备份数据库完整性校验未通过: {integrity}")
    finally:
        dst_conn.close()
        src_conn.close()

    return {
        "destination": str(destination_db),
        "bytes": destination_db.stat().st_size,
        "integrity": "ok",
        "createdAt": utc_now_iso(),
    }


def verify_sqlite_integrity(db_path: Path) -> bool:
    """Run PRAGMA integrity_check on a SQLite file and return True iff ok."""
    if not db_path.is_file():
        return False
    conn = sqlite3.connect(str(db_path))
    try:
        row = conn.execute("PRAGMA integrity_check;").fetchone()
        return bool(row and str(row[0]).lower() == "ok")
    finally:
        conn.close()
