"""Environment-driven configuration for Renjian Youwei backend (zero hardcoded secrets)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class AppConfig:
    """Immutable runtime settings loaded from environment variables."""

    app_version: str
    data_version: str
    build_id: str
    data_dir: Path
    db_path: Path
    photos_dir: Path
    backups_dir: Path
    static_dir: Path
    session_cookie_name: str
    session_ttl_days: int
    cookie_secure_mode: str  # 'auto' | 'true' | 'false'
    max_photo_bytes: int
    max_photos_per_entry: int
    login_rate_limit_per_10m: int

    def ensure_runtime_dirs(self) -> None:
        """Create isolated private runtime directories outside the public static webroot."""
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.photos_dir.mkdir(parents=True, exist_ok=True)
        self.backups_dir.mkdir(parents=True, exist_ok=True)


def load_config(overrides: dict | None = None) -> AppConfig:
    """Load backend configuration from environment variables with optional test overrides."""
    env = dict(os.environ)
    if overrides:
        for k, v in overrides.items():
            env[k] = str(v)

    default_data_dir = PROJECT_ROOT / ".handoff" / "out" / "runtime_data_dev"
    data_dir = Path(env.get("RENJIAN_DATA_DIR", str(default_data_dir))).resolve()
    static_dir = Path(env.get("RENJIAN_STATIC_DIR", str(PROJECT_ROOT))).resolve()

    max_photo_mb = max(1, int(env.get("RENJIAN_MAX_PHOTO_MB", "5")))
    cfg = AppConfig(
        app_version=env.get("RENJIAN_APP_VERSION", "2.7.12"),
        data_version=env.get("RENJIAN_DATA_VERSION", "recipes-230-v2"),
        build_id=env.get("RENJIAN_BUILD_ID", "20261216-v2.7.12"),
        data_dir=data_dir,
        db_path=Path(env.get("RENJIAN_DB_PATH", str(data_dir / "renjian.db"))).resolve(),
        photos_dir=Path(env.get("RENJIAN_PHOTOS_DIR", str(data_dir / "photos"))).resolve(),
        backups_dir=Path(env.get("RENJIAN_BACKUPS_DIR", str(data_dir / "backups"))).resolve(),
        static_dir=static_dir,
        session_cookie_name=env.get("RENJIAN_SESSION_COOKIE", "renjian_sid"),
        session_ttl_days=max(1, int(env.get("RENJIAN_SESSION_TTL_DAYS", "30"))),
        cookie_secure_mode=env.get("RENJIAN_COOKIE_SECURE", "auto").strip().lower(),
        max_photo_bytes=max_photo_mb * 1024 * 1024,
        max_photos_per_entry=max(1, int(env.get("RENJIAN_MAX_PHOTOS_PER_ENTRY", "3"))),
        login_rate_limit_per_10m=max(3, int(env.get("RENJIAN_LOGIN_RATE_LIMIT", "12"))),
    )
    cfg.ensure_runtime_dirs()
    return cfg
