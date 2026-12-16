"""Package a Linux-ready (LF-normalized) production deployment bundle for Aliyun ECS."""

from __future__ import annotations

import hashlib
import io
import tarfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

INCLUDE_FILES = (
    "index.html",
    "styles.css",
    "app.js",
    "cloud-app.js",
    "manifest.webmanifest",
    "sw.js",
    "data/recipes.js",
    "data/videos.js",
    "data/catalog-extra.js",
    "assets/ui/seal-logo.svg",
    "assets/ui/dish-fallback.svg",
    "assets/ui/pwa-icon-192.png",
    "assets/ui/pwa-icon-512.png",
    "backend/__init__.py",
    "backend/config.py",
    "backend/db.py",
    "backend/security.py",
    "backend/backup_service.py",
    "backend/main.py",
    "backend/requirements.txt",
    "deploy/.env.example",
    "deploy/Dockerfile.api",
    "deploy/docker-compose.yml",
    "deploy/docker-compose.direct-https.yml",
    "deploy/nginx/default.conf",
    "deploy/nginx/host-nginx-cloudflare-strict.conf.example",
    "deploy/scripts/deploy_release.sh",
    "deploy/scripts/rollback_release.sh",
    "deploy/scripts/healthcheck.sh",
    "scripts/release_v2.py",
    "scripts/admin_init.py",
    "scripts/backup_restore.py",
    "scripts/upgrade_v2.py",
)

TEXT_LF_EXTS = {".sh", ".py", ".yml", ".yaml", ".conf", ".example", ".txt", ".html", ".css", ".js", ".webmanifest", ".svg"}


def build_server_tarball(out_dir: Path | None = None) -> dict:
    """Create renjian-youwei-v2.7.12-deploy.tar.gz with LF line endings and executable .sh permissions."""
    target_dir = out_dir or (ROOT / ".handoff" / "out" / "deploy-pack")
    target_dir.mkdir(parents=True, exist_ok=True)
    tar_path = target_dir / "renjian-youwei-v2.7.13-deploy.tar.gz"

    now_ts = int(time.time())
    count = 0

    with tarfile.open(tar_path, "w:gz") as tar:
        def add_clean_file(src: Path, arc_rel: str) -> None:
            nonlocal count
            raw = src.read_bytes()
            if src.suffix.lower() in TEXT_LF_EXTS or src.name.endswith(".conf.example") or src.name == ".env.example":
                raw = raw.replace(b"\r\n", b"\n")
            info = tarfile.TarInfo(name=arc_rel)
            info.size = len(raw)
            info.mtime = now_ts
            info.mode = 0o755 if src.suffix.lower() == ".sh" else 0o644
            tar.addfile(info, io.BytesIO(raw))
            count += 1

        for rel in INCLUDE_FILES:
            src = ROOT / rel
            if not src.is_file():
                raise FileNotFoundError(f"打包缺少文件: {rel}")
            add_clean_file(src, rel)

        for img in sorted((ROOT / "assets" / "dishes").glob("*.webp")):
            add_clean_file(img, f"assets/dishes/{img.name}")

    sha = hashlib.sha256(tar_path.read_bytes()).hexdigest()
    return {
        "tarPath": str(tar_path),
        "bytes": tar_path.stat().st_size,
        "fileCount": count,
        "sha256": sha,
    }


if __name__ == "__main__":
    res = build_server_tarball()
    print(
        f"Linux 部署包已就绪: {res['tarPath']} "
        f"({res['fileCount']} 文件, {res['bytes'] / (1024 * 1024):.2f} MB, SHA256={res['sha256'][:16]}...)"
    )
