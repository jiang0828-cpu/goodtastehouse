"""Consistent SQLite + private photo vault offsite backup & verified atomic restore service."""

from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
import tarfile
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.db import online_backup_sqlite, run_migrations, verify_sqlite_integrity


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def create_consistent_backup_archive(
    *,
    data_dir: Path,
    out_dir: Path | None = None,
    tag: str = "manual",
) -> dict:
    """Create a .tar.gz offsite backup archive with an online consistent SQLite snapshot and all photos."""
    data_root = data_dir.resolve()
    db_path = data_root / "renjian.db"
    photos_dir = data_root / "photos"
    backups_dir = (out_dir or (data_root / "backups")).resolve()
    backups_dir.mkdir(parents=True, exist_ok=True)

    if not db_path.is_file():
        run_migrations(db_path)

    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    safe_tag = "".join(c for c in tag if c.isalnum() or c in ("-", "_"))[:24] or "backup"
    archive_name = f"renjian-backup-{safe_tag}-{ts}.tar.gz"
    archive_path = backups_dir / archive_name

    with TemporaryDirectory() as tmp:
        stage = Path(tmp) / "bundle"
        stage.mkdir(parents=True, exist_ok=True)

        snap_db = stage / "renjian.db"
        online_backup_sqlite(db_path, snap_db)

        # Collect DB row counts from the consistent snapshot
        counts: dict[str, int] = {}
        conn = sqlite3.connect(str(snap_db))
        try:
            for tbl in ("users", "invites", "journal_entries", "user_photos", "friend_shares", "households", "custom_recipes"):
                exists = conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (tbl,)
                ).fetchone()
                if exists:
                    counts[tbl] = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
        finally:
            conn.close()

        stage_photos = stage / "photos"
        stage_photos.mkdir(parents=True, exist_ok=True)
        photo_files_count = 0
        if photos_dir.is_dir():
            for p in sorted(photos_dir.rglob("*")):
                if p.is_file():
                    rel = p.relative_to(photos_dir)
                    dst = stage_photos / rel
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(p, dst)
                    photo_files_count += 1

        file_entries: list[dict] = []
        for item in sorted(stage.rglob("*")):
            if item.is_file():
                file_entries.append(
                    {
                        "path": item.relative_to(stage).as_posix(),
                        "bytes": item.stat().st_size,
                        "sha256": _sha256_file(item),
                    }
                )

        manifest = {
            "backupFormat": "renjian-server-backup-v1",
            "createdAt": datetime.now(timezone.utc).isoformat(),
            "tag": safe_tag,
            "photoFileCount": photo_files_count,
            "tableCounts": counts,
            "files": file_entries,
        }
        (stage / "backup-manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )

        with tarfile.open(archive_path, "w:gz") as tar:
            for item in sorted(stage.rglob("*")):
                if item.is_file():
                    tar.add(item, arcname=item.relative_to(stage).as_posix())

    return {
        "archiveName": archive_name,
        "archivePath": str(archive_path),
        "archiveBytes": archive_path.stat().st_size,
        "archiveSha256": _sha256_file(archive_path),
        "manifest": manifest,
    }


def inspect_backup_archive(archive_path: Path) -> dict:
    """Verify tar safety, file SHA-256 digests, and SQLite PRAGMA integrity_check without mutating live data."""
    if not archive_path.is_file():
        raise FileNotFoundError(f"备份归档不存在: {archive_path}")

    with TemporaryDirectory() as tmp:
        extract_dir = Path(tmp) / "inspect"
        extract_dir.mkdir(parents=True, exist_ok=True)
        _safe_extract_tar(archive_path, extract_dir)

        manifest_file = extract_dir / "backup-manifest.json"
        if not manifest_file.is_file():
            raise ValueError("归档缺少 backup-manifest.json 清单")
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
        if manifest.get("backupFormat") != "renjian-server-backup-v1":
            raise ValueError(f"不支持的备份格式版本: {manifest.get('backupFormat')}")

        for entry in manifest.get("files", []):
            rel = entry["path"]
            target = (extract_dir / rel).resolve()
            if not target.is_relative_to(extract_dir.resolve()) or not target.is_file():
                raise ValueError(f"备份缺失清单文件: {rel}")
            actual_sha = _sha256_file(target)
            if actual_sha != entry["sha256"]:
                raise ValueError(f"文件 SHA-256 校验不匹配（归档可能损坏）: {rel}")

        snap_db = extract_dir / "renjian.db"
        if not verify_sqlite_integrity(snap_db):
            raise ValueError("备份内 SQLite 数据库未通过 PRAGMA integrity_check")

    return {
        "valid": True,
        "archivePath": str(archive_path),
        "createdAt": manifest.get("createdAt"),
        "tag": manifest.get("tag"),
        "photoFileCount": manifest.get("photoFileCount", 0),
        "tableCounts": manifest.get("tableCounts", {}),
    }


def restore_from_backup_archive(*, archive_path: Path, data_dir: Path) -> dict:
    """Verify backup archive, save pre-restore snapshot, and restore SQLite DB + private photos."""
    inspection = inspect_backup_archive(archive_path)
    data_root = data_dir.resolve()
    data_root.mkdir(parents=True, exist_ok=True)

    pre_restore_info = None
    live_db = data_root / "renjian.db"
    if live_db.is_file():
        pre_restore_info = create_consistent_backup_archive(
            data_dir=data_root,
            out_dir=data_root / "backups",
            tag="pre-restore-safety",
        )

    with TemporaryDirectory() as tmp:
        extract_dir = Path(tmp) / "restore"
        extract_dir.mkdir(parents=True, exist_ok=True)
        _safe_extract_tar(archive_path, extract_dir)

        # Remove existing SQLite + WAL/SHM sidecars before placing verified snapshot
        for suffix in ("", "-wal", "-shm"):
            candidate = data_root / f"renjian.db{suffix}"
            if candidate.exists():
                candidate.unlink()
        shutil.copy2(extract_dir / "renjian.db", live_db)
        run_migrations(live_db)

        photos_dst = data_root / "photos"
        if photos_dst.exists():
            shutil.rmtree(photos_dst)
        photos_dst.mkdir(parents=True, exist_ok=True)
        photos_src = extract_dir / "photos"
        if photos_src.is_dir():
            shutil.copytree(photos_src, photos_dst, dirs_exist_ok=True)

    if not verify_sqlite_integrity(live_db):
        raise RuntimeError("恢复后数据库完整性复检失败")

    return {
        "restored": True,
        "inspection": inspection,
        "preRestoreBackup": pre_restore_info["archivePath"] if pre_restore_info else None,
    }


def _safe_extract_tar(archive_path: Path, destination: Path) -> None:
    """Extract tar.gz while blocking path traversal, absolute paths, and symlinks."""
    dest_resolved = destination.resolve()
    with tarfile.open(archive_path, "r:gz") as tar:
        for member in tar.getmembers():
            if member.issym() or member.islnk() or member.isdev():
                raise ValueError(f"归档包含不安全的链接或设备节点: {member.name}")
            target = (dest_resolved / member.name).resolve()
            if not target.is_relative_to(dest_resolved):
                raise ValueError(f"归档包含越界路径: {member.name}")
        tar.extractall(path=dest_resolved, filter="data")
