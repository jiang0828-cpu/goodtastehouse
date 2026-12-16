"""CLI tool for online consistent SQLite + private photo backup, archive inspection, and offsite restore."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.backup_service import (
    create_consistent_backup_archive,
    inspect_backup_archive,
    restore_from_backup_archive,
)
from backend.config import load_config


def main() -> int:
    """CLI entry point for backup, inspect, and restore commands."""
    parser = argparse.ArgumentParser(description="Renjian Youwei consistent DB + photo backup & offsite restore tool.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_bak = sub.add_parser("backup", help="Create a consistent online SQLite + photo .tar.gz archive")
    p_bak.add_argument("--data-dir", type=Path, default=None)
    p_bak.add_argument("--out-dir", type=Path, default=None)
    p_bak.add_argument("--tag", default="cli")

    p_ins = sub.add_parser("inspect", help="Verify archive SHA-256 digests and SQLite PRAGMA integrity_check")
    p_ins.add_argument("--archive", type=Path, required=True)

    p_res = sub.add_parser("restore", help="Verify and restore SQLite DB + private photos from a .tar.gz archive")
    p_res.add_argument("--archive", type=Path, required=True)
    p_res.add_argument("--data-dir", type=Path, default=None)

    args = parser.parse_args()
    cfg = load_config()

    if args.cmd == "backup":
        data_dir = args.data_dir.resolve() if args.data_dir else cfg.data_dir
        out_dir = args.out_dir.resolve() if args.out_dir else cfg.backups_dir
        info = create_consistent_backup_archive(data_dir=data_dir, out_dir=out_dir, tag=args.tag)
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    if args.cmd == "inspect":
        info = inspect_backup_archive(args.archive.resolve())
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    if args.cmd == "restore":
        data_dir = args.data_dir.resolve() if args.data_dir else cfg.data_dir
        info = restore_from_backup_archive(archive_path=args.archive.resolve(), data_dir=data_dir)
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
