"""Safe version upgrade tool: pre-upgrade consistent backup -> SQLite migration -> static release -> auto-rollback on error."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.backup_service import create_consistent_backup_archive, restore_from_backup_archive
from backend.config import load_config
from backend.db import run_migrations, verify_sqlite_integrity
from scripts.release_v2 import build_v2_release, rollback_v2_release


def run_safe_upgrade(
    *,
    root: Path = ROOT,
    data_dir: Path,
    releases_dir: Path,
    target_version: str = "2.7.0",
) -> dict:
    """Execute pre-upgrade backup, DB migration, and static release staging with automatic rollback on failure."""
    data_root = data_dir.resolve()
    rel_root = releases_dir.resolve()
    data_root.mkdir(parents=True, exist_ok=True)
    rel_root.mkdir(parents=True, exist_ok=True)

    db_path = data_root / "renjian.db"
    pre_backup = None
    if db_path.is_file():
        pre_backup = create_consistent_backup_archive(
            data_dir=data_root,
            out_dir=data_root / "backups",
            tag=f"pre-upgrade-{target_version}",
        )

    had_prev_release = (rel_root / "current" / "index.html").is_file()
    try:
        applied_migrations = run_migrations(db_path)
        if not verify_sqlite_integrity(db_path):
            raise RuntimeError("迁移后 SQLite PRAGMA integrity_check 未通过")
        release_manifest = build_v2_release(root, rel_root, app_version=target_version)
    except Exception as exc:
        if had_prev_release and (rel_root / "previous" / "index.html").is_file():
            rollback_v2_release(rel_root)
        if pre_backup:
            restore_from_backup_archive(archive_path=Path(pre_backup["archivePath"]), data_dir=data_root)
        raise RuntimeError(f"升级失败，已自动回滚数据库与发布包: {exc}") from exc

    return {
        "upgradedTo": target_version,
        "appliedMigrations": applied_migrations,
        "preUpgradeBackup": pre_backup["archivePath"] if pre_backup else None,
        "totalReleaseFiles": release_manifest["totalFiles"],
        "previousRollbackReady": release_manifest["previousAvailable"],
    }


def main() -> int:
    """CLI entry point for safe version upgrades."""
    parser = argparse.ArgumentParser(description="Upgrade Renjian Youwei safely with automatic backup and rollback.")
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--releases-dir", type=Path, default=ROOT / "deploy" / "releases")
    parser.add_argument("--version", default="2.7.0")
    args = parser.parse_args()

    cfg = load_config()
    data_dir = args.data_dir.resolve() if args.data_dir else cfg.data_dir
    res = run_safe_upgrade(
        root=ROOT,
        data_dir=data_dir,
        releases_dir=args.releases_dir.resolve(),
        target_version=args.version,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
