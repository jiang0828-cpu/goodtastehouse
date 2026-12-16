"""Authentication, password hashing, session token security, rate limiting, and image magic-byte validation."""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import sqlite3
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

from fastapi import HTTPException, Request

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_\-\u4e00-\u9fff]{2,24}$")
SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_\-]{2,64}$")


def hash_password(password: str) -> str:
    """Hash a plaintext password using stdlib scrypt (with PBKDF2-HMAC-SHA256 fallback)."""
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        raise ValueError("密码长度须在 8 至 128 位之间")
    salt = secrets.token_bytes(16)
    if hasattr(hashlib, "scrypt"):
        n, r, p = 16384, 8, 1
        dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32)
        return f"scrypt${n}${r}${p}${salt.hex()}${dk.hex()}"
    iterations = 310000
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations, dklen=32)
    return f"pbkdf2_sha256${iterations}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification of plaintext password against a stored password hash."""
    if not isinstance(password, str) or not isinstance(stored_hash, str) or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    try:
        if parts[0] == "scrypt" and len(parts) == 6 and hasattr(hashlib, "scrypt"):
            n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
            salt = bytes.fromhex(parts[4])
            expected = bytes.fromhex(parts[5])
            actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=len(expected))
            return hmac.compare_digest(actual, expected)
        if parts[0] == "pbkdf2_sha256" and len(parts) == 4:
            iterations = int(parts[1])
            salt = bytes.fromhex(parts[2])
            expected = bytes.fromhex(parts[3])
            actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations, dklen=len(expected))
            return hmac.compare_digest(actual, expected)
    except Exception:
        return False
    return False


def hash_token(raw_token: str) -> str:
    """Compute SHA-256 hex digest of a session token or access code."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_invite_code(prefix: str = "YW") -> str:
    """Generate a human-friendly high-entropy invite code (excluding ambiguous 0/O/1/I)."""
    alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    body = "".join(secrets.choice(alphabet) for _ in range(8))
    return f"{prefix}-{body[:4]}-{body[4:]}"


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter keyed by client IP + action."""

    def __init__(self, max_attempts: int = 12, window_seconds: int = 600) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._hits: dict[str, list[float]] = defaultdict(list)

    def check_and_record(self, key: str, now: float | None = None) -> None:
        """Raise HTTP 429 if attempts within window exceed max_attempts; otherwise record hit."""
        ts = now if now is not None else time.monotonic()
        cutoff = ts - self.window_seconds
        bucket = [t for t in self._hits[key] if t >= cutoff]
        if len(bucket) >= self.max_attempts:
            self._hits[key] = bucket
            raise HTTPException(status_code=429, detail="尝试过于频繁，请稍后再试")
        bucket.append(ts)
        self._hits[key] = bucket


def get_client_ip(request: Request) -> str:
    """Resolve client IP preferring Cloudflare CF-Connecting-IP when behind local proxy."""
    cf_ip = request.headers.get("cf-connecting-ip", "").strip()
    if cf_ip:
        return cf_ip
    xff = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if xff:
        return xff
    return request.client.host if request.client else "127.0.0.1"


def should_use_secure_cookie(request: Request, mode: str) -> bool:
    """Determine Secure attribute for session cookie based on config and HTTPS proxy headers."""
    if mode == "true":
        return True
    if mode == "false":
        return False
    if request.url.scheme == "https":
        return True
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return proto == "https"


def verify_csrf_protection(request: Request, cookie_name: str) -> None:
    """Block cross-origin state-changing requests authenticated via browser cookie."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    # Explicit Bearer header is immune to ambient browser CSRF
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return
    # Custom XHR/fetch header cannot be sent cross-origin without CORS preflight approval
    if request.headers.get("x-requested-with", "") == "RenjianYouwei":
        return
    # If a session cookie is present without X-Requested-With, require matching Origin/Referer host
    if cookie_name in request.cookies:
        host = request.headers.get("host", "").strip().lower()
        origin = request.headers.get("origin", "").strip()
        referer = request.headers.get("referer", "").strip()
        candidate = origin or referer
        if not candidate:
            raise HTTPException(status_code=403, detail="缺少安全来源校验头，请求已拦截")
        parsed = urlparse(candidate)
        if parsed.netloc.lower() != host:
            raise HTTPException(status_code=403, detail="跨站请求来源校验未通过")


def extract_request_token(request: Request, cookie_name: str) -> str:
    """Extract session token from Authorization Bearer header or HttpOnly session cookie."""
    auth_header = request.headers.get("authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return request.cookies.get(cookie_name, "").strip()


def lookup_authenticated_user(conn: sqlite3.Connection, raw_token: str) -> dict | None:
    """Return active user dict if session token is valid, unrevoked, and unexpired."""
    if not raw_token or len(raw_token) < 16:
        return None
    now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    t_hash = hash_token(raw_token)
    row = conn.execute(
        """
        SELECT u.id, u.username, u.display_name, u.role, u.status, u.household_id,
               COALESCE(u.is_super_admin, 0) AS is_super_admin,
               s.expires_at, s.revoked_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (t_hash,),
    ).fetchone()
    if not row:
        return None
    if row["revoked_at"] is not None or row["status"] != "active":
        return None
    if str(row["expires_at"]) <= now_iso:
        return None
    return {
        "id": row["id"],
        "username": row["username"],
        "displayName": row["display_name"],
        "role": row["role"],
        "isSuperAdmin": bool(row["is_super_admin"]),
        "status": row["status"],
        "householdId": row["household_id"],
    }


def create_user_session(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    ttl_days: int,
    user_agent: str = "",
) -> tuple[str, str]:
    """Create a new server-side session row storing only SHA-256 token hash; return (raw_token, expires_at)."""
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc).replace(microsecond=0)
    expires = now + timedelta(days=max(1, ttl_days))
    conn.execute(
        """
        INSERT INTO sessions (token_hash, user_id, user_agent, created_at, expires_at, revoked_at)
        VALUES (?, ?, ?, ?, ?, NULL)
        """,
        (hash_token(raw_token), user_id, (user_agent or "")[:200], now.isoformat(), expires.isoformat()),
    )
    conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now.isoformat(), user_id))
    return raw_token, expires.isoformat()


def sniff_safe_image_mime(raw_bytes: bytes, max_bytes: int) -> tuple[str, str]:
    """Validate binary image magic bytes (JPEG, PNG, WebP only) and enforce byte size limit."""
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="上传图片内容为空")
    if len(raw_bytes) > max_bytes:
        raise HTTPException(status_code=413, detail=f"单张图片不能超过 {max_bytes // (1024 * 1024)} MB")
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "image/webp", ".webp"
    raise HTTPException(status_code=400, detail="仅支持真实 JPEG、PNG 或 WebP 格式照片（拒绝脚本或伪装后缀）")


def decode_data_uri_image(data_uri: str, max_bytes: int) -> tuple[bytes, str, str]:
    """Decode a base64 image data URI and validate its magic bytes."""
    if not isinstance(data_uri, str) or not data_uri.startswith("data:image/"):
        raise HTTPException(status_code=400, detail="无效的图片 Data URI")
    comma_idx = data_uri.find(",")
    if comma_idx == -1 or ";base64" not in data_uri[:comma_idx]:
        raise HTTPException(status_code=400, detail="图片 Data URI 缺少 base64 编码体")
    try:
        raw = base64.b64decode(data_uri[comma_idx + 1 :], validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="图片 base64 解码失败") from exc
    mime, ext = sniff_safe_image_mime(raw, max_bytes)
    return raw, mime, ext


def resolve_safe_photo_path(photos_root: Path, rel_path: str) -> Path:
    """Resolve a stored relative photo path and prevent path traversal outside photos_root."""
    root_resolved = photos_root.resolve()
    candidate = (root_resolved / rel_path).resolve()
    if not candidate.is_relative_to(root_resolved):
        raise HTTPException(status_code=403, detail="非法文件路径访问已拦截")
    return candidate
