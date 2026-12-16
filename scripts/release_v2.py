"""Build, rotate, and rollback versioned v2 static + PWA release bundles (`current/` and `previous/`)."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

CORE_RUNTIME_FILES = (
    "index.html",
    "styles.css",
    "app.js",
    "data/recipes.js",
    "data/videos.js",
    "data/catalog-extra.js",
    "assets/ui/seal-logo.svg",
    "assets/ui/dish-fallback.svg",
)

OPTIONAL_V2_FILES = (
    "cloud-app.js",
    "manifest.webmanifest",
    "sw.js",
    "assets/ui/pwa-icon-192.png",
    "assets/ui/pwa-icon-512.png",
)

FORBIDDEN_SEGMENTS = {
    "content",
    "docs",
    ".handoff",
    ".collab",
    "tests",
    "scripts",
    "backend",
    "deploy",
    "runtime_data",
    ".git",
    "__pycache__",
}


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def rmtree_safe(path: Path, retries: int = 6) -> None:
    """Delete directory tree with Windows file-lock retry protection."""
    if not path.exists():
        return
    for attempt in range(retries):
        try:
            shutil.rmtree(path)
            return
        except PermissionError:
            if attempt < retries - 1:
                time.sleep(0.12 * (attempt + 1))
            else:
                for child in sorted(path.rglob("*"), reverse=True):
                    if child.is_file():
                        child.unlink(missing_ok=True)
                shutil.rmtree(path, ignore_errors=True)


def sync_clean_dir(src: Path, dst: Path) -> None:
    """Replace dst directory contents cleanly from src while preserving dst's directory inode for Docker bind mounts."""
    dst.mkdir(parents=True, exist_ok=True)
    for child in list(dst.iterdir()):
        if child.is_dir():
            rmtree_safe(child)
        else:
            child.unlink(missing_ok=True)
    shutil.copytree(src, dst, dirs_exist_ok=True)


def build_v2_release(
    root: Path = ROOT,
    out_base: Path | None = None,
    app_version: str = "2.7.13",
) -> dict:
    """Build clean v2 static+PWA bundle into out_base/current and preserve out_base/previous."""
    target_base = out_base if out_base is not None else (root / "deploy" / "releases")
    current_dir = target_base / "current"
    prev_dir = target_base / "previous"
    staging_dir = target_base / "staging_next"

    rmtree_safe(staging_dir)
    staging_dir.mkdir(parents=True, exist_ok=True)

    for rel in CORE_RUNTIME_FILES:
        src = root / rel
        if not src.is_file():
            raise FileNotFoundError(f"v2 发布包缺少必需文件: {rel}")
        dst = staging_dir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)

    included_optional: list[str] = []
    for rel in OPTIONAL_V2_FILES:
        src = root / rel
        if src.is_file():
            dst = staging_dir / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            included_optional.append(rel)

    dishes_src = root / "assets" / "dishes"
    webp_files = sorted(dishes_src.glob("*.webp")) if dishes_src.is_dir() else []
    if len(webp_files) < 200:
        raise ValueError(f"assets/dishes WebP 配图不足 200 张（当前 {len(webp_files)} 张）")
    dishes_dst = staging_dir / "assets" / "dishes"
    dishes_dst.mkdir(parents=True, exist_ok=True)
    for img in webp_files:
        shutil.copy2(img, dishes_dst / img.name)

    records: list[dict] = []
    total_bytes = 0
    for item in sorted(staging_dir.rglob("*")):
        if not item.is_file():
            continue
        rel_parts = item.relative_to(staging_dir).parts
        if any(seg in FORBIDDEN_SEGMENTS for seg in rel_parts):
            raise ValueError(f"v2 发布包混入禁止目录: {rel_parts}")
        if item.suffix.lower() in {".py", ".md", ".db", ".sqlite", ".env", ".key", ".pem"}:
            raise ValueError(f"v2 发布包混入禁止后缀文件: {item.name}")
        size = item.stat().st_size
        total_bytes += size
        records.append(
            {
                "path": item.relative_to(staging_dir).as_posix(),
                "bytes": size,
                "sha256": sha256_file(item),
            }
        )

    had_previous = False
    if (current_dir / "index.html").is_file():
        sync_clean_dir(current_dir, prev_dir)
        had_previous = True
    elif (prev_dir / "index.html").is_file():
        had_previous = True

    sync_clean_dir(staging_dir, current_dir)
    rmtree_safe(staging_dir)

    manifest = {
        "bundle": "人间有味 · v2 阿里云容器静态与 PWA 发布包",
        "appVersion": app_version,
        "dataVersion": "recipes-230-v2",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dishImageCount": len(webp_files),
        "optionalV2Files": included_optional,
        "totalFiles": len(records),
        "totalBytes": total_bytes,
        "previousAvailable": had_previous,
        "currentPath": "current",
        "previousPath": "previous" if had_previous else None,
        "files": records,
    }
    (target_base / "release-v2-manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    return manifest


def rollback_v2_release(out_base: Path) -> dict:
    """Atomically swap out_base/previous back into out_base/current."""
    current_dir = out_base / "current"
    prev_dir = out_base / "previous"
    rollback_tmp = out_base / "rollback_backup"
    if not (prev_dir / "index.html").is_file():
        raise FileNotFoundError(f"未找到可回滚的 previous 发布包: {prev_dir}")

    if (current_dir / "index.html").is_file():
        sync_clean_dir(current_dir, rollback_tmp)
    sync_clean_dir(prev_dir, current_dir)
    if (rollback_tmp / "index.html").is_file():
        sync_clean_dir(rollback_tmp, prev_dir)
        rmtree_safe(rollback_tmp)

    return {
        "rolledBackAt": datetime.now(timezone.utc).isoformat(),
        "restoredCurrent": str(current_dir),
    }


def main() -> None:
    """CLI entry point for building or rolling back v2 release bundles."""
    parser = argparse.ArgumentParser(description="Build or rollback Renjian Youwei v2 release bundle.")
    parser.add_argument("--out-base", type=Path, default=ROOT / "deploy" / "releases")
    parser.add_argument("--version", default="2.7.13")
    parser.add_argument("--rollback", action="store_true")
    args = parser.parse_args()

    if args.rollback:
        res = rollback_v2_release(args.out_base.resolve())
        print(f"已回滚至上一可用发布包: {res['restoredCurrent']}")
    else:
        manifest = build_v2_release(ROOT, args.out_base.resolve(), app_version=args.version)
        print(
            f"v2 发布包已生成: {args.out_base.resolve() / 'current'} "
            f"(共 {manifest['totalFiles']} 文件, 回退包={'可用' if manifest['previousAvailable'] else '首次构建'})"
        )


if __name__ == "__main__":
    main()
