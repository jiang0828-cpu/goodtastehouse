"""Build and verify the D0 runtime-only local release directory with rollback preservation."""

from __future__ import annotations

import hashlib
import json
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

REQUIRED_ENTRY_FILES = (
    "index.html",
    "styles.css",
    "app.js",
    "data/recipes.js",
    "data/videos.js",
    "data/catalog-extra.js",
    "assets/ui/seal-logo.svg",
    "assets/ui/dish-fallback.svg",
)

FORBIDDEN_SEGMENTS = {
    "content",
    "docs",
    ".handoff",
    ".collab",
    "tests",
    "scripts",
    ".git",
    "__pycache__",
}


def sha256_file(path: Path) -> str:
    """Return hex SHA-256 digest of a file."""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def rmtree_safe(path: Path, retries: int = 6) -> None:
    """Remove a directory tree with short retries for Windows Defender/Indexer directory locks."""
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
    """Synchronize src directory cleanly into dst without Windows directory-rename locks."""
    rmtree_safe(dst)
    dst.mkdir(parents=True, exist_ok=True)
    shutil.copytree(src, dst, dirs_exist_ok=True)


def stage_release(root: Path = ROOT, out_base: Path | None = None) -> dict:
    """Stage a clean runtime-only D0 bundle under .handoff/out/release-d0/dist and preserve prev/."""
    target_base = out_base if out_base is not None else (root / ".handoff" / "out" / "release-d0")
    dist_dir = target_base / "dist"
    prev_dir = target_base / "prev"
    staging_tmp = target_base / "staging_next"

    rmtree_safe(staging_tmp)
    staging_tmp.mkdir(parents=True, exist_ok=True)

    # 1. Copy explicit runtime entry & static data files
    for rel in REQUIRED_ENTRY_FILES:
        src = root / rel
        if not src.is_file():
            raise FileNotFoundError(f"D0 缺少必需运行文件: {rel}")
        dst = staging_tmp / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)

    # 2. Copy validated local dish WebP illustrations
    dishes_src = root / "assets" / "dishes"
    if not dishes_src.is_dir():
        raise FileNotFoundError("D0 缺少 assets/dishes 图库目录")
    dishes_dst = staging_tmp / "assets" / "dishes"
    dishes_dst.mkdir(parents=True, exist_ok=True)
    webp_files = sorted(dishes_src.glob("*.webp"))
    if not webp_files:
        raise ValueError("assets/dishes 下未找到任何 .webp 配图")
    for img in webp_files:
        shutil.copy2(img, dishes_dst / img.name)

    # 3. Audit staging_tmp to guarantee zero forbidden source/docs/tickets/private files
    file_records: list[dict] = []
    total_bytes = 0
    for item in sorted(staging_tmp.rglob("*")):
        if not item.is_file():
            continue
        rel_parts = item.relative_to(staging_tmp).parts
        if any(seg in FORBIDDEN_SEGMENTS for seg in rel_parts):
            raise ValueError(f"D0 发布包混入禁止目录: {rel_parts}")
        if item.suffix.lower() in {".py", ".md", ".patch", ".env"} or "backup" in item.name.lower():
            raise ValueError(f"D0 发布包混入非运行源码或备份文件: {item.name}")
        size = item.stat().st_size
        total_bytes += size
        file_records.append(
            {
                "path": item.relative_to(staging_tmp).as_posix(),
                "bytes": size,
                "sha256": sha256_file(item),
            }
        )

    # 4. Rotate existing dist -> prev so previous working bundle is always recoverable
    had_previous = False
    if (dist_dir / "index.html").is_file():
        sync_clean_dir(dist_dir, prev_dir)
        had_previous = True
    elif (prev_dir / "index.html").is_file():
        had_previous = True

    sync_clean_dir(staging_tmp, dist_dir)
    rmtree_safe(staging_tmp)

    # Read catalog recipe count from verification summary if available
    ver_file = root / ".handoff" / "out" / "catalog-verification.json"
    recipe_count = len(webp_files)
    if ver_file.is_file():
        try:
            recipe_count = int(json.loads(ver_file.read_text(encoding="utf-8")).get("total_recipes", recipe_count))
        except Exception:
            pass

    manifest = {
        "bundle": "人间有味 · D0 本地纯净发布包",
        "dataVersion": f"recipes-{recipe_count}-v1.5",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "totalRecipes": recipe_count,
        "dishImageCount": len(webp_files),
        "totalFiles": len(file_records),
        "totalBytes": total_bytes,
        "previousBundleAvailable": had_previous,
        "distPath": "dist",
        "prevPath": "prev" if had_previous else None,
        "files": file_records,
    }
    (target_base / "release-manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(
        f"D0 发布包已就绪：{dist_dir}（共 {manifest['totalFiles']} 个运行文件，"
        f"{manifest['dishImageCount']} 张配图，前版回退包={'可用' if had_previous else '首次构建'}）。"
    )
    return manifest


if __name__ == "__main__":
    stage_release()
