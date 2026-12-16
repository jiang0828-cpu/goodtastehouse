"""FastAPI application for Renjian Youwei (人间有味) v2.0–v2.6."""

from __future__ import annotations

import hashlib
import json
import mimetypes
import secrets
import shutil
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse

from backend.backup_service import create_consistent_backup_archive, inspect_backup_archive
from backend.config import AppConfig, load_config
from backend.db import connect_db, db_session, record_audit_log, run_migrations, utc_now_iso
from backend.security import (
    SAFE_ID_RE,
    USERNAME_RE,
    SlidingWindowRateLimiter,
    create_user_session,
    decode_data_uri_image,
    extract_request_token,
    generate_invite_code,
    get_client_ip,
    hash_password,
    hash_token,
    lookup_authenticated_user,
    resolve_safe_photo_path,
    should_use_secure_cookie,
    sniff_safe_image_mime,
    verify_csrf_protection,
    verify_password,
)

ALLOWED_PUBLIC_ROOT_FILES = {
    "index.html",
    "styles.css",
    "app.js",
    "cloud-app.js",
    "manifest.webmanifest",
    "sw.js",
}
ALLOWED_PUBLIC_DIRS = ("data", "assets")


def _json_loads(raw: str | None, fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except Exception:
        return fallback


def _sanitize_http_url(url: Any) -> str:
    if not isinstance(url, str):
        return ""
    val = url.strip()
    if val.startswith("https://") or val.startswith("http://"):
        return val
    return ""


def create_app(config: AppConfig | None = None) -> FastAPI:
    """Create and configure a Renjian Youwei FastAPI application instance."""
    cfg = config or load_config()
    cfg.ensure_runtime_dirs()
    run_migrations(cfg.db_path)
    started_monotonic = time.monotonic()
    auth_limiter = SlidingWindowRateLimiter(max_attempts=cfg.login_rate_limit_per_10m, window_seconds=600)

    app = FastAPI(
        title="人间有味 API",
        version=cfg.app_version,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.config = cfg
    app.state.auth_limiter = auth_limiter

    @app.middleware("http")
    async def security_and_cache_isolation_middleware(request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/"):
            try:
                verify_csrf_protection(request, cfg.session_cookie_name)
            except HTTPException as exc:
                resp = JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
                _apply_private_no_store_headers(resp)
                return resp

        response: Response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
        response.headers["Referrer-Policy"] = "no-referrer"

        if path.startswith("/api/") or path == "/healthz":
            _apply_private_no_store_headers(response)
        elif path in ("/", "/index.html", "/sw.js", "/manifest.webmanifest"):
            response.headers["Cache-Control"] = "public, no-cache, must-revalidate"
        elif path.startswith("/assets/"):
            response.headers["Cache-Control"] = "public, max-age=604800, stale-while-revalidate=86400"
        elif path.endswith(".js") or path.endswith(".css"):
            response.headers["Cache-Control"] = "public, no-cache, must-revalidate"
        return response

    def _apply_private_no_store_headers(resp: Response) -> None:
        resp.headers["Cache-Control"] = "private, no-store, no-cache, must-revalidate, max-age=0"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Vary"] = "Cookie, Authorization"
        resp.headers["X-Robots-Tag"] = "noindex, nofollow"

    def _current_user(request: Request, conn) -> dict | None:
        token = extract_request_token(request, cfg.session_cookie_name)
        return lookup_authenticated_user(conn, token)

    def _require_user(request: Request, conn) -> dict:
        user = _current_user(request, conn)
        if not user:
            raise HTTPException(status_code=401, detail="请先登录后再执行此操作")
        return user

    def _require_admin(request: Request, conn) -> dict:
        user = _require_user(request, conn)
        if user["role"] != "admin":
            raise HTTPException(status_code=403, detail="仅管理员可执行此操作")
        return user

    def _require_super_admin(request: Request, conn) -> dict:
        user = _require_admin(request, conn)
        if not user.get("isSuperAdmin"):
            raise HTTPException(status_code=403, detail="仅超级管理员可执行此操作")
        return user

    def _set_session_cookie(request: Request, response: Response, raw_token: str) -> None:
        response.set_cookie(
            key=cfg.session_cookie_name,
            value=raw_token,
            max_age=cfg.session_ttl_days * 86400,
            httponly=True,
            samesite="lax",
            secure=should_use_secure_cookie(request, cfg.cookie_secure_mode),
            path="/",
        )

    def _store_photo_bytes(
        conn,
        *,
        user_id: str,
        raw_bytes: bytes,
        mime_type: str,
        ext: str,
        entry_id: str = "",
        width: int = 0,
        height: int = 0,
    ) -> dict:
        photo_id = "ph_" + secrets.token_hex(12)
        rel_path = f"{user_id}/{photo_id}{ext}"
        abs_path = resolve_safe_photo_path(cfg.photos_dir, rel_path)
        abs_path.parent.mkdir(parents=True, exist_ok=True)
        abs_path.write_bytes(raw_bytes)
        digest = hashlib.sha256(raw_bytes).hexdigest()
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO user_photos (id, user_id, entry_id, rel_path, mime_type, byte_size, width, height, sha256, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (photo_id, user_id, entry_id[:64], rel_path, mime_type, len(raw_bytes), int(width or 0), int(height or 0), digest, now),
        )
        return {
            "id": photo_id,
            "url": f"/api/photos/{photo_id}",
            "mimeType": mime_type,
            "bytes": len(raw_bytes),
            "width": int(width or 0),
            "height": int(height or 0),
        }

    # ==================== v2.0: Health, Version & Public Recipe Overrides ====================

    @app.get("/healthz")
    @app.get("/api/health")
    def api_health() -> dict:
        """Verify SQLite WAL connectivity, writable photo vault, and static catalog availability."""
        conn = connect_db(cfg.db_path)
        try:
            conn.execute("SELECT 1").fetchone()
            mode_row = conn.execute("PRAGMA journal_mode;").fetchone()
            journal_mode = str(mode_row[0]).lower() if mode_row else ""
        finally:
            conn.close()

        photos_ok = cfg.photos_dir.is_dir()
        static_ok = (cfg.static_dir / "index.html").is_file()
        return {
            "status": "ok",
            "appVersion": cfg.app_version,
            "dataVersion": cfg.data_version,
            "buildId": cfg.build_id,
            "sqliteWal": journal_mode == "wal",
            "photosVaultReady": photos_ok,
            "staticCatalogReady": static_ok,
            "uptimeSeconds": round(time.monotonic() - started_monotonic, 2),
        }

    @app.get("/api/version")
    def api_version() -> dict:
        """Return runtime version metadata for PWA update checks and deploy verification."""
        return {
            "appVersion": cfg.app_version,
            "dataVersion": cfg.data_version,
            "buildId": cfg.build_id,
            "pwaCacheVersion": f"renjian-pwa-{cfg.app_version}-{cfg.build_id}",
            "capabilities": [
                "pwa",
                "kitchen_mode",
                "invite_auth",
                "cloud_sync",
                "private_photos",
                "friend_shares",
                "family_collab",
                "admin_console",
            ],
        }

    @app.get("/api/recipes/custom")
    def api_public_custom_recipes() -> dict:
        """Return admin-published custom recipes and metadata overrides for catalog merging."""
        with db_session(cfg.db_path) as conn:
            rows = conn.execute(
                """
                SELECT id, is_override, recipe_json, video_json, updated_at
                FROM custom_recipes
                WHERE is_published = 1
                ORDER BY created_at ASC
                """
            ).fetchall()
        items = []
        videos = {}
        for r in rows:
            rec = _json_loads(r["recipe_json"], None)
            if isinstance(rec, dict) and rec.get("id") and rec.get("name"):
                rec["id"] = r["id"]
                rec["_isOverride"] = bool(r["is_override"])
                items.append(rec)
                vid = _json_loads(r["video_json"], None)
                if isinstance(vid, dict) and vid.get("url"):
                    videos[rec["name"]] = vid
        return {"recipes": items, "videos": videos}

    # ==================== v2.2: Invite-Only Account System & Role Permissions ====================

    @app.get("/api/auth/me")
    def api_auth_me(request: Request) -> dict:
        """Return current user session identity (or guest state without 401 noise)."""
        with db_session(cfg.db_path) as conn:
            user = _current_user(request, conn)
            if not user:
                return {"authenticated": False, "role": "guest", "user": None, "household": None}
            hh_summary = None
            if user.get("householdId"):
                hh = conn.execute(
                    "SELECT id, name, join_code, revision, updated_at FROM households WHERE id = ?",
                    (user["householdId"],),
                ).fetchone()
                if hh:
                    hh_summary = {
                        "id": hh["id"],
                        "name": hh["name"],
                        "joinCode": hh["join_code"],
                        "revision": hh["revision"],
                        "updatedAt": hh["updated_at"],
                    }
            received_count = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM friend_share_recipients r
                    JOIN friend_shares s ON s.token = r.share_token
                    WHERE r.recipient_user_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
                    """,
                    (user["id"], utc_now_iso()),
                ).fetchone()[0]
            )
            return {
                "authenticated": True,
                "role": user["role"],
                "isSuperAdmin": bool(user.get("isSuperAdmin")),
                "user": user,
                "household": hh_summary,
                "receivedSharesCount": received_count,
            }

    @app.post("/api/invites/verify")
    async def api_verify_invite(request: Request) -> dict:
        """Verify whether an invite code is active, unexpired, and has remaining uses."""
        auth_limiter.check_and_record(f"invite:{get_client_ip(request)}")
        body = await request.json()
        code = str(body.get("code", "")).strip().upper()
        if not code:
            raise HTTPException(status_code=400, detail="请输入邀请码")
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            inv = conn.execute("SELECT * FROM invites WHERE code = ?", (code,)).fetchone()
            if not inv or inv["revoked_at"] is not None:
                raise HTTPException(status_code=404, detail="邀请码无效或已被撤回")
            if inv["expires_at"] and str(inv["expires_at"]) <= now:
                raise HTTPException(status_code=410, detail="邀请码已过期")
            if int(inv["used_count"]) >= int(inv["max_uses"]):
                raise HTTPException(status_code=410, detail="邀请码可使用次数已用完")
            hh_name = ""
            if inv["household_id"]:
                hh = conn.execute("SELECT name FROM households WHERE id = ?", (inv["household_id"],)).fetchone()
                hh_name = hh["name"] if hh else ""
            return {
                "valid": True,
                "code": code,
                "targetRole": inv["target_role"],
                "householdName": hh_name,
                "note": inv["note"],
            }

    @app.post("/api/auth/register")
    async def api_register(request: Request, response: Response) -> dict:
        """Register a new account via a valid invite code (supports user or family_member binding)."""
        auth_limiter.check_and_record(f"register:{get_client_ip(request)}")
        body = await request.json()
        code = str(body.get("inviteCode", "")).strip().upper()
        username = str(body.get("username", "")).strip()
        display_name = str(body.get("displayName", "")).strip() or username
        password = str(body.get("password", ""))

        if not code:
            raise HTTPException(status_code=400, detail="本厨房采用邀请制注册，请填写有效邀请码")
        if not USERNAME_RE.match(username):
            raise HTTPException(status_code=400, detail="用户名需为 2–24 位中英文、数字、下划线或短横线")
        if len(display_name) > 24:
            raise HTTPException(status_code=400, detail="显示称呼不能超过 24 个字")
        try:
            pw_hash = hash_password(password)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            inv = conn.execute("SELECT * FROM invites WHERE code = ?", (code,)).fetchone()
            if not inv or inv["revoked_at"] is not None:
                raise HTTPException(status_code=400, detail="邀请码无效或已被撤回")
            if inv["expires_at"] and str(inv["expires_at"]) <= now:
                raise HTTPException(status_code=410, detail="邀请码已过期")
            if int(inv["used_count"]) >= int(inv["max_uses"]):
                raise HTTPException(status_code=410, detail="邀请码已达使用上限")

            dup = conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone()
            if dup:
                raise HTTPException(status_code=409, detail="该用户名已被注册，请换一个")

            cur = conn.execute(
                """
                UPDATE invites
                SET used_count = used_count + 1
                WHERE code = ? AND revoked_at IS NULL AND used_count < max_uses
                """,
                (code,),
            )
            if cur.rowcount != 1:
                raise HTTPException(status_code=409, detail="邀请码已被占用，请重试")

            user_id = "u_" + secrets.token_hex(8)
            role = inv["target_role"]
            household_id = inv["household_id"]
            if household_id:
                exists_hh = conn.execute("SELECT 1 FROM households WHERE id = ?", (household_id,)).fetchone()
                if not exists_hh:
                    household_id = None

            conn.execute(
                """
                INSERT INTO users (id, username, display_name, password_hash, role, status, household_id, invited_by, created_at, updated_at, last_login_at)
                VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
                """,
                (user_id, username, display_name, pw_hash, role, household_id, inv["created_by"], now, now, now),
            )
            if household_id:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO household_members (household_id, user_id, member_role, joined_at)
                    VALUES (?, ?, 'member', ?)
                    """,
                    (household_id, user_id, now),
                )

            raw_token, expires_at = create_user_session(
                conn,
                user_id=user_id,
                ttl_days=cfg.session_ttl_days,
                user_agent=request.headers.get("user-agent", ""),
            )
            record_audit_log(
                conn,
                actor_user_id=user_id,
                actor_username=username,
                action="user.register",
                target_type="invite",
                target_id=code,
                detail={"role": role, "householdId": household_id},
            )

        _set_session_cookie(request, response, raw_token)
        return {
            "ok": True,
            "user": {
                "id": user_id,
                "username": username,
                "displayName": display_name,
                "role": role,
                "isSuperAdmin": False,
                "status": "active",
                "householdId": household_id,
            },
            "expiresAt": expires_at,
        }

    @app.post("/api/auth/login")
    async def api_login(request: Request, response: Response) -> dict:
        """Authenticate an active user and establish an HttpOnly session cookie."""
        auth_limiter.check_and_record(f"login:{get_client_ip(request)}")
        body = await request.json()
        username = str(body.get("username", "")).strip()
        password = str(body.get("password", ""))
        if not username or not password:
            raise HTTPException(status_code=400, detail="请输入用户名与密码")

        with db_session(cfg.db_path) as conn:
            row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            if not row or not verify_password(password, row["password_hash"]):
                raise HTTPException(status_code=401, detail="用户名或密码不正确")
            if row["status"] != "active":
                raise HTTPException(status_code=403, detail="该账号已被停用，请联系管理员")

            raw_token, expires_at = create_user_session(
                conn,
                user_id=row["id"],
                ttl_days=cfg.session_ttl_days,
                user_agent=request.headers.get("user-agent", ""),
            )
            record_audit_log(
                conn,
                actor_user_id=row["id"],
                actor_username=row["username"],
                action="user.login",
                target_type="user",
                target_id=row["id"],
            )
            user_dict = {
                "id": row["id"],
                "username": row["username"],
                "displayName": row["display_name"],
                "role": row["role"],
                "isSuperAdmin": bool(row["is_super_admin"]) if "is_super_admin" in row.keys() else False,
                "status": row["status"],
                "householdId": row["household_id"],
            }

        _set_session_cookie(request, response, raw_token)
        return {"ok": True, "user": user_dict, "expiresAt": expires_at}

    @app.post("/api/auth/logout")
    def api_logout(request: Request, response: Response) -> dict:
        """Revoke active session token in SQLite and clear the browser session cookie."""
        raw_token = extract_request_token(request, cfg.session_cookie_name)
        if raw_token:
            with db_session(cfg.db_path) as conn:
                conn.execute(
                    "UPDATE sessions SET revoked_at = ? WHERE token_hash = ?",
                    (utc_now_iso(), hash_token(raw_token)),
                )
        response.delete_cookie(key=cfg.session_cookie_name, path="/")
        return {"ok": True}

    @app.post("/api/auth/password")
    async def api_change_password(request: Request) -> dict:
        """Change the current user's password and invalidate all other active sessions."""
        body = await request.json()
        old_pw = str(body.get("oldPassword", ""))
        new_pw = str(body.get("newPassword", ""))
        try:
            new_hash = hash_password(new_pw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        cur_token = extract_request_token(request, cfg.session_cookie_name)
        cur_hash = hash_token(cur_token) if cur_token else ""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
            if not row or not verify_password(old_pw, row["password_hash"]):
                raise HTTPException(status_code=400, detail="原密码不正确")
            conn.execute(
                "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
                (new_hash, now, user["id"]),
            )
            conn.execute(
                "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ?",
                (now, user["id"], cur_hash),
            )
            record_audit_log(
                conn,
                actor_user_id=user["id"],
                actor_username=user["username"],
                action="user.password_change",
                target_type="user",
                target_id=user["id"],
            )
        return {"ok": True}

    # ==================== v2.3: Private Photo Vault & Personal Cloud Sync ====================

    @app.post("/api/photos")
    async def api_upload_photo(
        request: Request,
        file: UploadFile | None = File(default=None),
        entry_id: str = Form(default=""),
        width: int = Form(default=0),
        height: int = Form(default=0),
    ) -> dict:
        """Upload a private EXIF-stripped photo (multipart file or JSON dataUri) to user's private vault."""
        content_type = request.headers.get("content-type", "").lower()
        if "application/json" in content_type:
            body = await request.json()
            raw_bytes, mime, ext = decode_data_uri_image(str(body.get("dataUri", "")), cfg.max_photo_bytes)
            entry_id = str(body.get("entryId", ""))
            width = int(body.get("width", 0) or 0)
            height = int(body.get("height", 0) or 0)
        else:
            if file is None:
                raise HTTPException(status_code=400, detail="未收到上传图片文件")
            raw_bytes = await file.read()
            mime, ext = sniff_safe_image_mime(raw_bytes, cfg.max_photo_bytes)

        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            meta = _store_photo_bytes(
                conn,
                user_id=user["id"],
                raw_bytes=raw_bytes,
                mime_type=mime,
                ext=ext,
                entry_id=entry_id,
                width=width,
                height=height,
            )
        return {"ok": True, "photo": meta}

    @app.get("/api/photos/{photo_id}")
    def api_get_private_photo(photo_id: str, request: Request) -> FileResponse:
        """Stream a private user photo strictly to its authenticated owner (zero public caching)."""
        if not SAFE_ID_RE.match(photo_id):
            raise HTTPException(status_code=404, detail="照片不存在")
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            row = conn.execute("SELECT * FROM user_photos WHERE id = ?", (photo_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="照片不存在")
            if row["user_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="无权访问他人私密照片")
            abs_path = resolve_safe_photo_path(cfg.photos_dir, row["rel_path"])
            if not abs_path.is_file():
                raise HTTPException(status_code=404, detail="照片文件缺失")
            return FileResponse(path=str(abs_path), media_type=row["mime_type"])

    def _assemble_user_cloud_payload(conn, user_id: str) -> dict:
        st = conn.execute("SELECT * FROM user_sync_states WHERE user_id = ?", (user_id,)).fetchone()
        favorites = _json_loads(st["favorites_json"], {}) if st else {}
        ratings = _json_loads(st["ratings_json"], {}) if st else {}
        checked_steps = _json_loads(st["checked_steps_json"], {}) if st else {}
        family_state = _json_loads(st["family_json"], {"members": [], "applyFilter": False}) if st else {"members": [], "applyFilter": False}
        planner_state = _json_loads(st["planner_json"], {}) if st else {}
        revision = int(st["revision"]) if st else 0
        updated_at = st["updated_at"] if st else ""

        p_rows = conn.execute(
            "SELECT id, mime_type, byte_size, width, height FROM user_photos WHERE user_id = ?",
            (user_id,),
        ).fetchall()
        photo_map = {
            r["id"]: {
                "id": r["id"],
                "dataUrl": f"/api/photos/{r['id']}",
                "url": f"/api/photos/{r['id']}",
                "mimeType": r["mime_type"],
                "compressedBytes": r["byte_size"],
                "width": r["width"],
                "height": r["height"],
            }
            for r in p_rows
        }

        j_rows = conn.execute(
            "SELECT * FROM journal_entries WHERE user_id = ? ORDER BY cooked_date DESC, updated_at DESC",
            (user_id,),
        ).fetchall()
        active_entries = []
        deleted_ids = []
        for jr in j_rows:
            if jr["deleted_at"]:
                deleted_ids.append(jr["id"])
                continue
            pids = [pid for pid in _json_loads(jr["photo_ids_json"], []) if pid in photo_map]
            active_entries.append(
                {
                    "id": jr["id"],
                    "dishId": jr["dish_id"],
                    "dishName": jr["dish_name"],
                    "cookedDate": jr["cooked_date"],
                    "note": jr["note"],
                    "photos": [photo_map[pid] for pid in pids],
                    "photoIds": pids,
                    "version": int(jr["version"]),
                    "createdAt": jr["created_at"],
                    "updatedAt": jr["updated_at"],
                }
            )

        return {
            "revision": revision,
            "updatedAt": updated_at,
            "userState": {
                "favorites": favorites if isinstance(favorites, dict) else {},
                "ratings": ratings if isinstance(ratings, dict) else {},
                "checkedSteps": checked_steps if isinstance(checked_steps, dict) else {},
            },
            "familyState": family_state if isinstance(family_state, dict) else {"members": [], "applyFilter": False},
            "plannerState": planner_state if isinstance(planner_state, dict) else {},
            "journalEntries": active_entries,
            "deletedJournalIds": deleted_ids,
        }

    @app.get("/api/sync/pull")
    def api_sync_pull(request: Request) -> dict:
        """Pull current authenticated user's synced personal records and journal metadata."""
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            data = _assemble_user_cloud_payload(conn, user["id"])
            return {"ok": True, "sync": data}

    @app.post("/api/sync/push")
    async def api_sync_push(request: Request) -> dict:
        """Push & merge (or replace) personal records, migrating any inline base64 journal photos to private vault."""
        body = await request.json()
        mode = "replace" if body.get("mode") == "replace" else "merge"
        in_user_state = body.get("userState") if isinstance(body.get("userState"), dict) else {}
        in_favs = in_user_state.get("favorites") if isinstance(in_user_state.get("favorites"), dict) else {}
        in_rates = in_user_state.get("ratings") if isinstance(in_user_state.get("ratings"), dict) else {}
        in_steps = in_user_state.get("checkedSteps") if isinstance(in_user_state.get("checkedSteps"), dict) else {}
        in_family = body.get("familyState") if isinstance(body.get("familyState"), dict) else None
        in_planner = body.get("plannerState") if isinstance(body.get("plannerState"), dict) else None
        in_journals = body.get("journalEntries") if isinstance(body.get("journalEntries"), list) else []
        in_deleted_ids = body.get("deletedJournalIds") if isinstance(body.get("deletedJournalIds"), list) else []

        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            uid = user["id"]
            existing = conn.execute("SELECT * FROM user_sync_states WHERE user_id = ?", (uid,)).fetchone()

            if mode == "merge" and existing:
                cur_favs = _json_loads(existing["favorites_json"], {})
                for k, v in in_favs.items():
                    if v:
                        cur_favs[str(k)] = True
                    elif v is False and body.get("explicitUnfavorite"):
                        cur_favs.pop(str(k), None)
                # If client pushes exact authoritative favorites map when online:
                if body.get("authoritativeUserState"):
                    cur_favs = {str(k): True for k, v in in_favs.items() if v}

                cur_rates = _json_loads(existing["ratings_json"], {})
                if body.get("authoritativeUserState"):
                    cur_rates = {str(k): int(v) for k, v in in_rates.items() if isinstance(v, int) and 1 <= v <= 5}
                else:
                    for k, v in in_rates.items():
                        if isinstance(v, int) and 1 <= v <= 5:
                            cur_rates[str(k)] = v

                cur_steps = _json_loads(existing["checked_steps_json"], {})
                if body.get("authoritativeUserState"):
                    cur_steps = in_steps
                else:
                    for k, v in in_steps.items():
                        if isinstance(v, list):
                            merged_set = sorted(set(cur_steps.get(str(k), [])) | {int(x) for x in v if isinstance(x, int)})
                            cur_steps[str(k)] = merged_set

                cur_family = _json_loads(existing["family_json"], {"members": [], "applyFilter": False})
                if in_family and (in_family.get("members") or body.get("authoritativeUserState")):
                    cur_family = in_family

                cur_planner = _json_loads(existing["planner_json"], {})
                if in_planner and (in_planner.get("pantryItems") or in_planner.get("plan") or body.get("authoritativeUserState")):
                    cur_planner = in_planner
                next_rev = int(existing["revision"]) + 1
            else:
                cur_favs = {str(k): True for k, v in in_favs.items() if v}
                cur_rates = {str(k): int(v) for k, v in in_rates.items() if isinstance(v, int) and 1 <= v <= 5}
                cur_steps = in_steps
                cur_family = in_family or {"members": [], "applyFilter": False}
                cur_planner = in_planner or {}
                next_rev = (int(existing["revision"]) + 1) if existing else 1

            conn.execute(
                """
                INSERT INTO user_sync_states (user_id, favorites_json, ratings_json, checked_steps_json, family_json, planner_json, revision, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    favorites_json=excluded.favorites_json,
                    ratings_json=excluded.ratings_json,
                    checked_steps_json=excluded.checked_steps_json,
                    family_json=excluded.family_json,
                    planner_json=excluded.planner_json,
                    revision=excluded.revision,
                    updated_at=excluded.updated_at
                """,
                (
                    uid,
                    json.dumps(cur_favs, ensure_ascii=False),
                    json.dumps(cur_rates, ensure_ascii=False),
                    json.dumps(cur_steps, ensure_ascii=False),
                    json.dumps(cur_family, ensure_ascii=False),
                    json.dumps(cur_planner, ensure_ascii=False),
                    next_rev,
                    now,
                ),
            )

            # Soft-delete requested tombstones
            for del_id in in_deleted_ids:
                if isinstance(del_id, str) and del_id:
                    conn.execute(
                        "UPDATE journal_entries SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND id = ?",
                        (now, now, uid, del_id[:64]),
                    )

            # Upsert journal entries and store inline data:image/* photos into private vault
            owned_photo_ids = {
                r["id"]
                for r in conn.execute("SELECT id FROM user_photos WHERE user_id = ?", (uid,)).fetchall()
            }
            for item in in_journals[:500]:
                if not isinstance(item, dict):
                    continue
                jid = str(item.get("id", "")).strip()[:64]
                dish_name = str(item.get("dishName", "")).strip()[:60]
                if not jid or not dish_name:
                    continue
                dish_id = str(item.get("dishId", "")).strip()[:32]
                cooked_date = str(item.get("cookedDate", "")).strip()[:16] or now[:10]
                note = str(item.get("note", "")).strip()[:1000]
                version = max(1, int(item.get("version", 1) or 1))
                created_at = str(item.get("createdAt", "")).strip()[:32] or now
                updated_at = str(item.get("updatedAt", "")).strip()[:32] or now

                cur_j = conn.execute(
                    "SELECT version, updated_at, deleted_at FROM journal_entries WHERE user_id = ? AND id = ?",
                    (uid, jid),
                ).fetchone()
                if cur_j and mode == "merge":
                    if cur_j["deleted_at"] and str(cur_j["updated_at"]) >= updated_at:
                        continue
                    if int(cur_j["version"]) > version and str(cur_j["updated_at"]) > updated_at:
                        continue

                resolved_pids: list[str] = []
                raw_photos = item.get("photos") if isinstance(item.get("photos"), list) else []
                for ph in raw_photos[: cfg.max_photos_per_entry]:
                    if isinstance(ph, dict):
                        pid = str(ph.get("id", "")).strip()
                        durl = str(ph.get("dataUrl", "") or ph.get("url", "")).strip()
                        if pid and pid in owned_photo_ids:
                            resolved_pids.append(pid)
                        elif durl.startswith("/api/photos/"):
                            cand = durl.split("/api/photos/", 1)[1].split("?")[0]
                            if cand in owned_photo_ids:
                                resolved_pids.append(cand)
                        elif durl.startswith("data:image/"):
                            raw_b, mime_t, ext_t = decode_data_uri_image(durl, cfg.max_photo_bytes)
                            saved = _store_photo_bytes(
                                conn,
                                user_id=uid,
                                raw_bytes=raw_b,
                                mime_type=mime_t,
                                ext=ext_t,
                                entry_id=jid,
                                width=int(ph.get("width", 0) or 0),
                                height=int(ph.get("height", 0) or 0),
                            )
                            owned_photo_ids.add(saved["id"])
                            resolved_pids.append(saved["id"])

                conn.execute(
                    """
                    INSERT INTO journal_entries (id, user_id, dish_id, dish_name, cooked_date, note, photo_ids_json, version, deleted_at, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
                    ON CONFLICT(user_id, id) DO UPDATE SET
                        dish_id=excluded.dish_id,
                        dish_name=excluded.dish_name,
                        cooked_date=excluded.cooked_date,
                        note=excluded.note,
                        photo_ids_json=excluded.photo_ids_json,
                        version=excluded.version,
                        deleted_at=NULL,
                        updated_at=excluded.updated_at
                    """,
                    (
                        jid,
                        uid,
                        dish_id,
                        dish_name,
                        cooked_date,
                        note,
                        json.dumps(resolved_pids, ensure_ascii=False),
                        version,
                        created_at,
                        updated_at,
                    ),
                )

            merged = _assemble_user_cloud_payload(conn, uid)
        return {"ok": True, "sync": merged}

    # ==================== v2.4: Friend Meal Sharing (朋友家的饭) ====================

    @app.post("/api/shares")
    async def api_create_friend_share(request: Request) -> dict:
        """Create a directed or token-protected friend share with expiration, privacy flags, and revocation support."""
        body = await request.json()
        entry_id = str(body.get("entryId", "")).strip()
        visibility = str(body.get("visibility", "specified_users")).strip()
        if visibility not in ("specified_users", "unlisted_token"):
            raise HTTPException(status_code=400, detail="无效的分享可见范围")

        expires_hours = max(1, min(2160, int(body.get("expiresInHours", 168) or 168)))
        include_note = bool(body.get("includeNote", True))
        include_photos = bool(body.get("includePhotos", True))
        include_author = bool(body.get("includeAuthorName", True))
        access_code = str(body.get("accessCode", "")).strip()
        access_hash = hash_token(access_code) if access_code else ""
        recipient_names = [
            str(u).strip() for u in (body.get("recipientUsernames") or []) if str(u).strip()
        ]

        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            jr = conn.execute(
                "SELECT * FROM journal_entries WHERE user_id = ? AND id = ? AND deleted_at IS NULL",
                (user["id"], entry_id),
            ).fetchone()
            if not jr:
                raise HTTPException(status_code=404, detail="请先将这篇灶边小记同步至云端后再创建可控分享")

            recipient_rows = []
            if visibility == "specified_users":
                if not recipient_names:
                    raise HTTPException(status_code=400, detail="指定好友分享请至少填写一位好友用户名")
                for uname in recipient_names:
                    r_user = conn.execute(
                        "SELECT id, username, display_name FROM users WHERE username = ? AND status = 'active'",
                        (uname,),
                    ).fetchone()
                    if not r_user:
                        raise HTTPException(status_code=404, detail=f"未找到可用好友账号：{uname}")
                    recipient_rows.append(r_user)

            token = "sh_" + secrets.token_urlsafe(18)
            now = datetime.now(timezone.utc).replace(microsecond=0)
            expires_at = (now + timedelta(hours=expires_hours)).isoformat()

            conn.execute(
                """
                INSERT INTO friend_shares (
                    token, owner_user_id, entry_id, dish_id, dish_name, cooked_date,
                    note_snapshot, photo_ids_json, visibility, access_code_hash,
                    include_note, include_photos, include_author_name,
                    expires_at, revoked_at, view_count, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)
                """,
                (
                    token,
                    user["id"],
                    jr["id"],
                    jr["dish_id"],
                    jr["dish_name"],
                    jr["cooked_date"],
                    jr["note"] if include_note else "",
                    jr["photo_ids_json"] if include_photos else "[]",
                    visibility,
                    access_hash,
                    1 if include_note else 0,
                    1 if include_photos else 0,
                    1 if include_author else 0,
                    expires_at,
                    now.isoformat(),
                ),
            )
            for ru in recipient_rows:
                conn.execute(
                    "INSERT OR IGNORE INTO friend_share_recipients (share_token, recipient_user_id) VALUES (?, ?)",
                    (token, ru["id"]),
                )

            record_audit_log(
                conn,
                actor_user_id=user["id"],
                actor_username=user["username"],
                action="share.create",
                target_type="friend_share",
                target_id=token,
                detail={"visibility": visibility, "recipients": [r["username"] for r in recipient_rows]},
            )

        return {
            "ok": True,
            "share": {
                "token": token,
                "shareHash": f"#share={token}",
                "visibility": visibility,
                "recipients": [r["username"] for r in recipient_rows],
                "hasAccessCode": bool(access_hash),
                "expiresAt": expires_at,
            },
        }

    @app.get("/api/shares/mine")
    def api_list_my_and_received_shares(request: Request) -> dict:
        """List shares created by the current user and valid shares directed to the current user."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            created_rows = conn.execute(
                "SELECT * FROM friend_shares WHERE owner_user_id = ? ORDER BY created_at DESC",
                (user["id"],),
            ).fetchall()
            created_list = []
            for r in created_rows:
                recips = [
                    x["username"]
                    for x in conn.execute(
                        """
                        SELECT u.username FROM friend_share_recipients fr
                        JOIN users u ON u.id = fr.recipient_user_id
                        WHERE fr.share_token = ?
                        """,
                        (r["token"],),
                    ).fetchall()
                ]
                status = "active"
                if r["revoked_at"]:
                    status = "revoked"
                elif str(r["expires_at"]) <= now:
                    status = "expired"
                created_list.append(
                    {
                        "token": r["token"],
                        "dishName": r["dish_name"],
                        "cookedDate": r["cooked_date"],
                        "visibility": r["visibility"],
                        "recipients": recips,
                        "hasAccessCode": bool(r["access_code_hash"]),
                        "status": status,
                        "viewCount": int(r["view_count"]),
                        "expiresAt": r["expires_at"],
                        "createdAt": r["created_at"],
                    }
                )

            rec_rows = conn.execute(
                """
                SELECT s.*, u.display_name AS author_display
                FROM friend_share_recipients fr
                JOIN friend_shares s ON s.token = fr.share_token
                JOIN users u ON u.id = s.owner_user_id
                WHERE fr.recipient_user_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
                ORDER BY s.created_at DESC
                """,
                (user["id"], now),
            ).fetchall()
            received_list = [
                {
                    "token": r["token"],
                    "dishId": r["dish_id"],
                    "dishName": r["dish_name"],
                    "cookedDate": r["cooked_date"],
                    "authorName": r["author_display"] if r["include_author_name"] else "一位好友",
                    "expiresAt": r["expires_at"],
                }
                for r in rec_rows
            ]

        return {"ok": True, "created": created_list, "received": received_list}

    @app.post("/api/shares/{token}/revoke")
    def api_revoke_share(token: str, request: Request) -> dict:
        """Immediately revoke a friend share so its link and all shared photo URLs become inaccessible."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            row = conn.execute("SELECT owner_user_id, revoked_at FROM friend_shares WHERE token = ?", (token,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="分享记录不存在")
            if row["owner_user_id"] != user["id"] and user["role"] != "admin":
                raise HTTPException(status_code=403, detail="无权撤回他人的分享")
            conn.execute("UPDATE friend_shares SET revoked_at = ? WHERE token = ?", (now, token))
            record_audit_log(
                conn,
                actor_user_id=user["id"],
                actor_username=user["username"],
                action="share.revoke",
                target_type="friend_share",
                target_id=token,
            )
        return {"ok": True, "revokedAt": now}

    def _verify_share_access(conn, request: Request, token: str, code: str = "") -> tuple[Any, dict | None]:
        row = conn.execute(
            """
            SELECT s.*, u.display_name AS owner_display
            FROM friend_shares s
            JOIN users u ON u.id = s.owner_user_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="未找到该分享或链接有误")
        if row["revoked_at"] is not None:
            raise HTTPException(status_code=410, detail="该分享已被作者撤回")
        if str(row["expires_at"]) <= utc_now_iso():
            raise HTTPException(status_code=410, detail="该分享已过有效期")

        viewer = _current_user(request, conn)
        is_owner = bool(viewer and (viewer["id"] == row["owner_user_id"] or viewer.get("isSuperAdmin")))

        if row["visibility"] == "specified_users" and not is_owner:
            if not viewer:
                raise HTTPException(status_code=401, detail="该分享仅限指定好友查看，请先登录")
            allowed = conn.execute(
                "SELECT 1 FROM friend_share_recipients WHERE share_token = ? AND recipient_user_id = ?",
                (token, viewer["id"]),
            ).fetchone()
            if not allowed:
                raise HTTPException(status_code=403, detail="您不在该分享的受邀好友名单内")

        if row["access_code_hash"] and not is_owner:
            supplied = (code or request.headers.get("x-share-code", "")).strip()
            if not supplied or hash_token(supplied) != row["access_code_hash"]:
                raise HTTPException(status_code=403, detail="需要输入正确的分享访问口令")

        return row, viewer

    @app.get("/api/shares/{token}")
    def api_view_friend_share(token: str, request: Request, code: str = Query(default="")) -> dict:
        """View a valid, unrevoked friend meal share card with strict privacy field filtering."""
        with db_session(cfg.db_path) as conn:
            row, _ = _verify_share_access(conn, request, token, code)
            conn.execute("UPDATE friend_shares SET view_count = view_count + 1 WHERE token = ?", (token,))
            pids = _json_loads(row["photo_ids_json"], []) if row["include_photos"] else []
            from urllib.parse import quote as _url_quote

            code_qs = f"?code={_url_quote(code, safe='')}" if code else ""
            photo_urls = [f"/api/shares/{token}/photos/{pid}{code_qs}" for pid in pids]
            return {
                "ok": True,
                "share": {
                    "token": row["token"],
                    "dishId": row["dish_id"],
                    "dishName": row["dish_name"],
                    "cookedDate": row["cooked_date"],
                    "authorName": row["owner_display"] if row["include_author_name"] else "一位好友",
                    "note": row["note_snapshot"] if row["include_note"] else "",
                    "photos": photo_urls,
                    "expiresAt": row["expires_at"],
                },
            }

    @app.get("/api/shares/{token}/photos/{photo_id}")
    def api_view_shared_photo(
        token: str,
        photo_id: str,
        request: Request,
        code: str = Query(default=""),
    ) -> FileResponse:
        """Stream a shared photo ONLY while the share is active, unrevoked, unexpired, and authorized."""
        with db_session(cfg.db_path) as conn:
            row, _ = _verify_share_access(conn, request, token, code)
            if not row["include_photos"]:
                raise HTTPException(status_code=403, detail="该分享未开放照片查看")
            pids = _json_loads(row["photo_ids_json"], [])
            if photo_id not in pids:
                raise HTTPException(status_code=404, detail="照片不在该分享范围内")
            ph = conn.execute(
                "SELECT rel_path, mime_type FROM user_photos WHERE id = ? AND user_id = ?",
                (photo_id, row["owner_user_id"]),
            ).fetchone()
            if not ph:
                raise HTTPException(status_code=404, detail="照片不存在")
            abs_path = resolve_safe_photo_path(cfg.photos_dir, ph["rel_path"])
            if not abs_path.is_file():
                raise HTTPException(status_code=404, detail="照片文件缺失")
            return FileResponse(path=str(abs_path), media_type=ph["mime_type"])

    # ==================== v2.5: Family Kitchen Collaboration (家庭厨房共享) ====================

    def _serialize_household(conn, household_id: str) -> dict | None:
        hh = conn.execute("SELECT * FROM households WHERE id = ?", (household_id,)).fetchone()
        if not hh:
            return None
        members = [
            {
                "userId": m["user_id"],
                "username": m["username"],
                "displayName": m["display_name"],
                "memberRole": m["member_role"],
                "joinedAt": m["joined_at"],
            }
            for m in conn.execute(
                """
                SELECT hm.user_id, hm.member_role, hm.joined_at, u.username, u.display_name
                FROM household_members hm
                JOIN users u ON u.id = hm.user_id
                WHERE hm.household_id = ?
                ORDER BY hm.joined_at ASC
                """,
                (household_id,),
            ).fetchall()
        ]
        return {
            "id": hh["id"],
            "name": hh["name"],
            "ownerUserId": hh["owner_user_id"],
            "joinCode": hh["join_code"],
            "members": members,
            "dietaryProfiles": _json_loads(hh["dietary_profiles_json"], {"members": [], "applyFilter": True}),
            "sharedPlanner": _json_loads(hh["shared_planner_json"], {}),
            "shoppingChecks": _json_loads(hh["shopping_checks_json"], {}),
            "extraItems": _json_loads(hh["extra_items_json"], []),
            "revision": int(hh["revision"]),
            "updatedByName": hh["updated_by_name"],
            "updatedAt": hh["updated_at"],
        }

    @app.get("/api/family")
    def api_get_family_workspace(request: Request) -> dict:
        """Fetch current user's shared household kitchen workspace."""
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            if not user.get("householdId"):
                return {"ok": True, "hasHousehold": False, "household": None}
            hh = _serialize_household(conn, user["householdId"])
            if not hh:
                return {"ok": True, "hasHousehold": False, "household": None}
            return {"ok": True, "hasHousehold": True, "household": hh}

    @app.post("/api/family/create")
    async def api_create_household(request: Request) -> dict:
        """Create a new shared household kitchen and bind current user as owner."""
        body = await request.json()
        name = str(body.get("name", "")).strip()[:32] or "我们家的厨房"
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            if user.get("householdId"):
                existing = _serialize_household(conn, user["householdId"])
                if existing:
                    raise HTTPException(status_code=409, detail="您已加入家庭厨房，如需新建请先退出当前家庭")

            hh_id = "hh_" + secrets.token_hex(8)
            join_code = generate_invite_code("FAM")
            init_dietary = body.get("dietaryProfiles") if isinstance(body.get("dietaryProfiles"), dict) else {"members": [], "applyFilter": True}
            init_planner = body.get("sharedPlanner") if isinstance(body.get("sharedPlanner"), dict) else {}

            conn.execute(
                """
                INSERT INTO households (
                    id, name, owner_user_id, join_code, dietary_profiles_json,
                    shared_planner_json, shopping_checks_json, extra_items_json,
                    revision, updated_by_name, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, '{}', '[]', 1, ?, ?, ?)
                """,
                (
                    hh_id,
                    name,
                    user["id"],
                    join_code,
                    json.dumps(init_dietary, ensure_ascii=False),
                    json.dumps(init_planner, ensure_ascii=False),
                    user["displayName"],
                    now,
                    now,
                ),
            )
            conn.execute(
                "INSERT INTO household_members (household_id, user_id, member_role, joined_at) VALUES (?, ?, 'owner', ?)",
                (hh_id, user["id"], now),
            )
            conn.execute("UPDATE users SET household_id = ?, updated_at = ? WHERE id = ?", (hh_id, now, user["id"]))
            hh = _serialize_household(conn, hh_id)
        return {"ok": True, "household": hh}

    @app.post("/api/family/join")
    async def api_join_household(request: Request) -> dict:
        """Join an existing household kitchen using its family join code."""
        body = await request.json()
        join_code = str(body.get("joinCode", "")).strip().upper()
        if not join_code:
            raise HTTPException(status_code=400, detail="请输入家庭厨房加入口令")
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            hh_row = conn.execute("SELECT id FROM households WHERE join_code = ?", (join_code,)).fetchone()
            if not hh_row:
                raise HTTPException(status_code=404, detail="家庭口令无效，请向家人核对")
            hh_id = hh_row["id"]
            conn.execute(
                "INSERT OR IGNORE INTO household_members (household_id, user_id, member_role, joined_at) VALUES (?, ?, 'member', ?)",
                (hh_id, user["id"], now),
            )
            conn.execute("UPDATE users SET household_id = ?, updated_at = ? WHERE id = ?", (hh_id, now, user["id"]))
            hh = _serialize_household(conn, hh_id)
        return {"ok": True, "household": hh}

    @app.post("/api/family/leave")
    def api_leave_household(request: Request) -> dict:
        """Leave the current shared household kitchen (transfers ownership or cleans up empty household)."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            hh_id = user.get("householdId")
            if not hh_id:
                return {"ok": True}
            conn.execute("DELETE FROM household_members WHERE household_id = ? AND user_id = ?", (hh_id, user["id"]))
            conn.execute("UPDATE users SET household_id = NULL, updated_at = ? WHERE id = ?", (now, user["id"]))
            rem = conn.execute(
                "SELECT user_id FROM household_members WHERE household_id = ? ORDER BY joined_at ASC LIMIT 1",
                (hh_id,),
            ).fetchone()
            if rem:
                conn.execute(
                    "UPDATE households SET owner_user_id = ?, updated_at = ? WHERE id = ?",
                    (rem["user_id"], now, hh_id),
                )
                conn.execute(
                    "UPDATE household_members SET member_role = 'owner' WHERE household_id = ? AND user_id = ?",
                    (hh_id, rem["user_id"]),
                )
            else:
                conn.execute("DELETE FROM households WHERE id = ?", (hh_id,))
        return {"ok": True}

    @app.post("/api/family/invite")
    async def api_create_family_registration_invite(request: Request) -> dict:
        """Generate a registration invite code that registers a family member straight into this household."""
        body = await request.json() if request.headers.get("content-length") not in (None, "0") else {}
        expires_days = max(1, min(90, int((body or {}).get("expiresDays", 7) or 7)))
        now = datetime.now(timezone.utc).replace(microsecond=0)
        expires_at = (now + timedelta(days=expires_days)).isoformat()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            hh_id = user.get("householdId")
            if not hh_id:
                raise HTTPException(status_code=400, detail="请先创建或加入家庭厨房")
            code = generate_invite_code("HOME")
            conn.execute(
                """
                INSERT INTO invites (code, target_role, household_id, max_uses, used_count, note, created_by, expires_at, revoked_at, created_at)
                VALUES (?, 'family_member', ?, 1, 0, ?, ?, ?, NULL, ?)
                """,
                (code, hh_id, f"{user['displayName']}的家庭邀请", user["id"], expires_at, now.isoformat()),
            )
        return {"ok": True, "inviteCode": code, "expiresAt": expires_at}

    @app.put("/api/family/state")
    async def api_update_family_workspace(request: Request) -> dict:
        """Collaboratively update shared family restrictions, weekly menu, shopping checklist, and extra items."""
        body = await request.json()
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            user = _require_user(request, conn)
            hh_id = user.get("householdId")
            if not hh_id:
                raise HTTPException(status_code=400, detail="尚未加入任何家庭厨房")
            member_chk = conn.execute(
                "SELECT 1 FROM household_members WHERE household_id = ? AND user_id = ?",
                (hh_id, user["id"]),
            ).fetchone()
            if not member_chk:
                raise HTTPException(status_code=403, detail="您不是该家庭厨房成员")

            hh = conn.execute("SELECT * FROM households WHERE id = ?", (hh_id,)).fetchone()
            if not hh:
                raise HTTPException(status_code=404, detail="家庭厨房不存在")

            dietary = body.get("dietaryProfiles") if isinstance(body.get("dietaryProfiles"), dict) else _json_loads(hh["dietary_profiles_json"], {"members": [], "applyFilter": True})
            planner = body.get("sharedPlanner") if isinstance(body.get("sharedPlanner"), dict) else _json_loads(hh["shared_planner_json"], {})
            checks = body.get("shoppingChecks") if isinstance(body.get("shoppingChecks"), dict) else _json_loads(hh["shopping_checks_json"], {})
            extras = body.get("extraItems") if isinstance(body.get("extraItems"), list) else _json_loads(hh["extra_items_json"], [])

            # Stamp shopping checks modified by this user
            if isinstance(body.get("toggleShoppingKey"), str) and body["toggleShoppingKey"].strip():
                key = body["toggleShoppingKey"].strip()[:80]
                prev = checks.get(key) if isinstance(checks.get(key), dict) else {}
                new_checked = not bool(prev.get("checked"))
                checks[key] = {"checked": new_checked, "by": user["displayName"], "at": now}

            next_rev = int(hh["revision"]) + 1
            conn.execute(
                """
                UPDATE households
                SET dietary_profiles_json = ?,
                    shared_planner_json = ?,
                    shopping_checks_json = ?,
                    extra_items_json = ?,
                    revision = ?,
                    updated_by_name = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    json.dumps(dietary, ensure_ascii=False),
                    json.dumps(planner, ensure_ascii=False),
                    json.dumps(checks, ensure_ascii=False),
                    json.dumps(extras[:200], ensure_ascii=False),
                    next_rev,
                    user["displayName"],
                    now,
                    hh_id,
                ),
            )
            updated_hh = _serialize_household(conn, hh_id)
        return {"ok": True, "household": updated_hh}

    # ==================== v2.6: Lightweight Admin Console, Backups & Monitoring ====================

    @app.get("/api/admin/stats")
    def api_admin_stats(request: Request) -> dict:
        """Return runtime resource usage, database & WAL metrics, entity counts, and recent audit logs."""
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
            now = utc_now_iso()
            counts = {
                "users": int(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]),
                "activeUsers": int(conn.execute("SELECT COUNT(*) FROM users WHERE status = 'active'").fetchone()[0]),
                "activeSessions": int(
                    conn.execute(
                        "SELECT COUNT(*) FROM sessions WHERE revoked_at IS NULL AND expires_at > ?",
                        (now,),
                    ).fetchone()[0]
                ),
                "invites": int(conn.execute("SELECT COUNT(*) FROM invites").fetchone()[0]),
                "journals": int(conn.execute("SELECT COUNT(*) FROM journal_entries WHERE deleted_at IS NULL").fetchone()[0]),
                "photos": int(conn.execute("SELECT COUNT(*) FROM user_photos").fetchone()[0]),
                "photoBytes": int(conn.execute("SELECT COALESCE(SUM(byte_size), 0) FROM user_photos").fetchone()[0]),
                "activeShares": int(
                    conn.execute(
                        "SELECT COUNT(*) FROM friend_shares WHERE revoked_at IS NULL AND expires_at > ?",
                        (now,),
                    ).fetchone()[0]
                ),
                "households": int(conn.execute("SELECT COUNT(*) FROM households").fetchone()[0]),
                "customRecipes": int(conn.execute("SELECT COUNT(*) FROM custom_recipes").fetchone()[0]),
            }
            logs = [
                {
                    "id": r["id"],
                    "actor": r["actor_username"],
                    "action": r["action"],
                    "targetType": r["target_type"],
                    "targetId": r["target_id"],
                    "detail": _json_loads(r["detail_json"], {}),
                    "createdAt": r["created_at"],
                }
                for r in conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 50").fetchall()
            ]

        db_bytes = cfg.db_path.stat().st_size if cfg.db_path.is_file() else 0
        wal_path = Path(str(cfg.db_path) + "-wal")
        wal_bytes = wal_path.stat().st_size if wal_path.is_file() else 0
        disk = shutil.disk_usage(cfg.data_dir)

        return {
            "ok": True,
            "appVersion": cfg.app_version,
            "dataVersion": cfg.data_version,
            "uptimeSeconds": round(time.monotonic() - started_monotonic, 2),
            "storage": {
                "dbBytes": db_bytes,
                "walBytes": wal_bytes,
                "photoBytes": counts["photoBytes"],
                "diskFreeBytes": disk.free,
                "diskTotalBytes": disk.total,
            },
            "counts": counts,
            "recentAuditLogs": logs,
        }

    @app.get("/api/admin/invites")
    def api_admin_list_invites(request: Request) -> dict:
        """List all registration invite codes."""
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
            rows = conn.execute("SELECT * FROM invites ORDER BY created_at DESC LIMIT 200").fetchall()
        return {
            "ok": True,
            "invites": [
                {
                    "code": r["code"],
                    "targetRole": r["target_role"],
                    "householdId": r["household_id"],
                    "maxUses": int(r["max_uses"]),
                    "usedCount": int(r["used_count"]),
                    "note": r["note"],
                    "expiresAt": r["expires_at"],
                    "revokedAt": r["revoked_at"],
                    "createdAt": r["created_at"],
                }
                for r in rows
            ],
        }

    @app.post("/api/admin/invites")
    async def api_admin_create_invites(request: Request) -> dict:
        """Issue one or more invite codes with role, maxUses, expiration days, and note."""
        body = await request.json()
        count = max(1, min(20, int(body.get("count", 1) or 1)))
        target_role = str(body.get("targetRole", "user")).strip()
        if target_role not in ("user", "family_member"):
            raise HTTPException(status_code=400, detail="邀请码目标角色仅支持 user 或 family_member")
        max_uses = max(1, min(100, int(body.get("maxUses", 1) or 1)))
        expires_days = max(1, min(365, int(body.get("expiresDays", 30) or 30)))
        note = str(body.get("note", "")).strip()[:80]
        household_id = str(body.get("householdId", "")).strip() or None

        now = datetime.now(timezone.utc).replace(microsecond=0)
        expires_at = (now + timedelta(days=expires_days)).isoformat()
        created_codes: list[str] = []

        with db_session(cfg.db_path) as conn:
            admin = _require_admin(request, conn)
            for _ in range(count):
                code = generate_invite_code("YW")
                conn.execute(
                    """
                    INSERT INTO invites (code, target_role, household_id, max_uses, used_count, note, created_by, expires_at, revoked_at, created_at)
                    VALUES (?, ?, ?, ?, 0, ?, ?, ?, NULL, ?)
                    """,
                    (code, target_role, household_id, max_uses, note, admin["id"], expires_at, now.isoformat()),
                )
                created_codes.append(code)
            record_audit_log(
                conn,
                actor_user_id=admin["id"],
                actor_username=admin["username"],
                action="admin.invite_create",
                target_type="invite",
                target_id=",".join(created_codes),
                detail={"count": count, "targetRole": target_role, "maxUses": max_uses},
            )
        return {"ok": True, "codes": created_codes, "expiresAt": expires_at}

    @app.post("/api/admin/invites/{code}/revoke")
    def api_admin_revoke_invite(code: str, request: Request) -> dict:
        """Revoke an invite code immediately."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            admin = _require_admin(request, conn)
            conn.execute("UPDATE invites SET revoked_at = ? WHERE code = ?", (now, code.strip().upper()))
            record_audit_log(
                conn,
                actor_user_id=admin["id"],
                actor_username=admin["username"],
                action="admin.invite_revoke",
                target_type="invite",
                target_id=code.strip().upper(),
            )
        return {"ok": True}

    @app.get("/api/admin/users")
    def api_admin_list_users(request: Request) -> dict:
        """List registered users with journal/photo counts (never exposing password hashes or private note text)."""
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
            rows = conn.execute(
                """
                SELECT u.id, u.username, u.display_name, u.role, u.status, u.household_id,
                       COALESCE(u.is_super_admin, 0) AS is_super_admin,
                       u.created_at, u.last_login_at,
                       (SELECT COUNT(*) FROM journal_entries j WHERE j.user_id = u.id AND j.deleted_at IS NULL) AS journal_cnt,
                       (SELECT COUNT(*) FROM user_photos p WHERE p.user_id = u.id) AS photo_cnt
                FROM users u
                ORDER BY COALESCE(u.is_super_admin, 0) DESC, u.created_at ASC
                """
            ).fetchall()
        return {
            "ok": True,
            "users": [
                {
                    "id": r["id"],
                    "username": r["username"],
                    "displayName": r["display_name"],
                    "role": r["role"],
                    "isSuperAdmin": bool(r["is_super_admin"]),
                    "status": r["status"],
                    "householdId": r["household_id"],
                    "journalCount": int(r["journal_cnt"]),
                    "photoCount": int(r["photo_cnt"]),
                    "createdAt": r["created_at"],
                    "lastLoginAt": r["last_login_at"],
                }
                for r in rows
            ],
        }

    @app.post("/api/admin/users")
    async def api_admin_create_user(request: Request) -> dict:
        """Super Admin direct user creation without requiring an invite code (supports user, family_member, or admin)."""
        body = await request.json()
        username = str(body.get("username", "")).strip()
        display_name = str(body.get("displayName", "")).strip() or username
        role = str(body.get("role", "user")).strip()
        password = str(body.get("password", ""))

        if not USERNAME_RE.match(username):
            raise HTTPException(status_code=400, detail="用户名需为 2–24 位中英文、数字、下划线或短横线")
        if len(display_name) > 24:
            raise HTTPException(status_code=400, detail="显示称呼不能超过 24 个字")
        if role not in ("admin", "user", "family_member"):
            raise HTTPException(status_code=400, detail="无效的角色类型")
        try:
            pw_hash = hash_password(password)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            super_adm = _require_super_admin(request, conn)
            dup = conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone()
            if dup:
                raise HTTPException(status_code=409, detail="该用户名已存在，请换一个")
            new_uid = "u_" + secrets.token_hex(8)
            conn.execute(
                """
                INSERT INTO users (id, username, display_name, password_hash, role, is_super_admin, status, household_id, invited_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 0, 'active', NULL, ?, ?, ?)
                """,
                (new_uid, username, display_name, pw_hash, role, super_adm["id"], now, now),
            )
            record_audit_log(
                conn,
                actor_user_id=super_adm["id"],
                actor_username=super_adm["username"],
                action="super_admin.user_create",
                target_type="user",
                target_id=new_uid,
                detail={"username": username, "role": role},
            )
        return {
            "ok": True,
            "user": {
                "id": new_uid,
                "username": username,
                "displayName": display_name,
                "role": role,
                "isSuperAdmin": False,
                "status": "active",
            },
        }

    @app.patch("/api/admin/users/{user_id}")
    async def api_admin_update_user(user_id: str, request: Request) -> dict:
        """Update user status (active/disabled), role, displayName, or reset temporary password, with strict super-admin & last-admin protection."""
        body = await request.json()
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            admin = _require_admin(request, conn)
            target = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if not target:
                raise HTTPException(status_code=404, detail="目标用户不存在")

            target_is_super = bool(target["is_super_admin"]) if "is_super_admin" in target.keys() else False
            actor_is_super = bool(admin.get("isSuperAdmin"))

            new_status = str(body.get("status", target["status"])).strip()
            new_role = str(body.get("role", target["role"])).strip()
            new_display = str(body.get("displayName", target["display_name"])).strip() or target["display_name"]
            if len(new_display) > 24:
                raise HTTPException(status_code=400, detail="显示称呼不能超过 24 个字")
            if new_status not in ("active", "disabled"):
                raise HTTPException(status_code=400, detail="无效的用户状态")
            if new_role not in ("admin", "user", "family_member"):
                raise HTTPException(status_code=400, detail="无效的角色类型")

            if target_is_super:
                if new_status != "active" or new_role != "admin":
                    raise HTTPException(status_code=400, detail="超级管理员拥有最高保护权限，不可停用或降级")
                if admin["id"] != target["id"]:
                    raise HTTPException(status_code=403, detail="无权修改超级管理员账号")

            if not actor_is_super and admin["id"] != target["id"]:
                if target["role"] == "admin" or new_role == "admin":
                    raise HTTPException(status_code=403, detail="仅超级管理员可任免或管理其他管理员账号")

            if target["role"] == "admin" and (new_role != "admin" or new_status != "active"):
                other_admins = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM users WHERE role = 'admin' AND status = 'active' AND id != ?",
                        (user_id,),
                    ).fetchone()[0]
                )
                if other_admins < 1:
                    raise HTTPException(status_code=400, detail="不能停用或降级全站最后一位活跃管理员")

            conn.execute(
                "UPDATE users SET status = ?, role = ?, display_name = ?, updated_at = ? WHERE id = ?",
                (new_status, new_role, new_display, now, user_id),
            )
            if new_status == "disabled":
                conn.execute("UPDATE sessions SET revoked_at = ? WHERE user_id = ?", (now, user_id))

            reset_pw = str(body.get("resetPassword", "")).strip()
            if reset_pw:
                try:
                    pw_hash = hash_password(reset_pw)
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc
                conn.execute("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", (pw_hash, now, user_id))
                conn.execute("UPDATE sessions SET revoked_at = ? WHERE user_id = ?", (now, user_id))

            record_audit_log(
                conn,
                actor_user_id=admin["id"],
                actor_username=admin["username"],
                action="admin.user_update",
                target_type="user",
                target_id=user_id,
                detail={"status": new_status, "role": new_role, "passwordReset": bool(reset_pw)},
            )
        return {"ok": True}

    @app.delete("/api/admin/users/{user_id}")
    def api_admin_delete_user(user_id: str, request: Request) -> dict:
        """Super Admin exclusive: permanently delete a user account and clean up private photo files & household ownership."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            super_adm = _require_super_admin(request, conn)
            target = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if not target:
                raise HTTPException(status_code=404, detail="目标用户不存在")
            target_is_super = bool(target["is_super_admin"]) if "is_super_admin" in target.keys() else False
            if target_is_super or target["id"] == super_adm["id"]:
                raise HTTPException(status_code=400, detail="不能删除超级管理员或当前正在使用的账号")

            photo_rows = conn.execute("SELECT rel_path FROM user_photos WHERE user_id = ?", (user_id,)).fetchall()
            hh_id = target["household_id"]
            if hh_id:
                conn.execute("DELETE FROM household_members WHERE household_id = ? AND user_id = ?", (hh_id, user_id))
                rem = conn.execute(
                    "SELECT user_id FROM household_members WHERE household_id = ? ORDER BY joined_at ASC LIMIT 1",
                    (hh_id,),
                ).fetchone()
                if rem:
                    conn.execute("UPDATE households SET owner_user_id = ?, updated_at = ? WHERE id = ?", (rem["user_id"], now, hh_id))
                    conn.execute("UPDATE household_members SET member_role = 'owner' WHERE household_id = ? AND user_id = ?", (hh_id, rem["user_id"]))
                else:
                    conn.execute("DELETE FROM households WHERE id = ?", (hh_id,))

            conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
            record_audit_log(
                conn,
                actor_user_id=super_adm["id"],
                actor_username=super_adm["username"],
                action="super_admin.user_delete",
                target_type="user",
                target_id=user_id,
                detail={"username": target["username"], "role": target["role"]},
            )

        for pr in photo_rows:
            try:
                p = resolve_safe_photo_path(cfg.photos_dir, pr["rel_path"])
                if p.is_file():
                    p.unlink()
            except Exception:
                pass
        return {"ok": True}

    @app.get("/api/admin/governance")
    def api_admin_governance_overview(request: Request) -> dict:
        """List all active friend shares and all shared households across the site for admin/super-admin governance."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
            share_rows = conn.execute(
                """
                SELECT s.token, s.dish_name, s.cooked_date, s.visibility, s.view_count, s.expires_at, s.created_at,
                       u.username AS owner_username, u.display_name AS owner_display
                FROM friend_shares s
                JOIN users u ON u.id = s.owner_user_id
                WHERE s.revoked_at IS NULL AND s.expires_at > ?
                ORDER BY s.created_at DESC
                LIMIT 100
                """,
                (now,),
            ).fetchall()
            hh_rows = conn.execute(
                """
                SELECT h.id, h.name, h.join_code, h.revision, h.updated_at,
                       u.username AS owner_username, u.display_name AS owner_display,
                       (SELECT COUNT(*) FROM household_members hm WHERE hm.household_id = h.id) AS member_cnt
                FROM households h
                LEFT JOIN users u ON u.id = h.owner_user_id
                ORDER BY h.updated_at DESC
                LIMIT 100
                """
            ).fetchall()
        return {
            "ok": True,
            "activeShares": [
                {
                    "token": r["token"],
                    "dishName": r["dish_name"],
                    "cookedDate": r["cooked_date"],
                    "visibility": r["visibility"],
                    "viewCount": int(r["view_count"]),
                    "expiresAt": r["expires_at"],
                    "ownerUsername": r["owner_username"],
                    "ownerDisplay": r["owner_display"],
                }
                for r in share_rows
            ],
            "households": [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "joinCode": r["join_code"],
                    "revision": int(r["revision"]),
                    "memberCount": int(r["member_cnt"]),
                    "ownerUsername": r["owner_username"] or "",
                    "ownerDisplay": r["owner_display"] or "",
                    "updatedAt": r["updated_at"],
                }
                for r in hh_rows
            ],
        }

    @app.delete("/api/admin/households/{hh_id}")
    def api_admin_dissolve_household(hh_id: str, request: Request) -> dict:
        """Super Admin exclusive: dissolve a shared household space and detach its members cleanly."""
        now = utc_now_iso()
        with db_session(cfg.db_path) as conn:
            super_adm = _require_super_admin(request, conn)
            hh = conn.execute("SELECT id, name FROM households WHERE id = ?", (hh_id,)).fetchone()
            if not hh:
                raise HTTPException(status_code=404, detail="家庭厨房空间不存在")
            conn.execute("UPDATE users SET household_id = NULL, updated_at = ? WHERE household_id = ?", (now, hh_id))
            conn.execute("DELETE FROM households WHERE id = ?", (hh_id,))
            record_audit_log(
                conn,
                actor_user_id=super_adm["id"],
                actor_username=super_adm["username"],
                action="super_admin.household_dissolve",
                target_type="household",
                target_id=hh_id,
                detail={"name": hh["name"]},
            )
        return {"ok": True}

    @app.get("/api/admin/recipes")
    def api_admin_list_recipes(request: Request) -> dict:
        """List all custom recipes and dish overrides."""
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
            rows = conn.execute("SELECT * FROM custom_recipes ORDER BY updated_at DESC").fetchall()
        return {
            "ok": True,
            "items": [
                {
                    "id": r["id"],
                    "isOverride": bool(r["is_override"]),
                    "isPublished": bool(r["is_published"]),
                    "recipe": _json_loads(r["recipe_json"], {}),
                    "video": _json_loads(r["video_json"], {}),
                    "updatedBy": r["updated_by"],
                    "updatedAt": r["updated_at"],
                }
                for r in rows
            ],
        }

    @app.post("/api/admin/recipes")
    async def api_admin_upsert_recipe(request: Request) -> dict:
        """Create or update a custom recipe or override an existing 200-catalog dish safely."""
        body = await request.json()
        rec = body.get("recipe") if isinstance(body.get("recipe"), dict) else {}
        dish_id = str(rec.get("id", "")).strip()
        name = str(rec.get("name", "")).strip()
        if not SAFE_ID_RE.match(dish_id) or not name:
            raise HTTPException(status_code=400, detail="菜谱必须包含合法编号（字母数字短横线）与菜名")

        ingredients = rec.get("ingredients")
        steps = rec.get("steps")
        if not isinstance(ingredients, list) or len(ingredients) < 1:
            raise HTTPException(status_code=400, detail="菜谱至少需包含 1 项定量配料")
        if not isinstance(steps, list) or len(steps) < 1:
            raise HTTPException(status_code=400, detail="菜谱至少需包含 1 条烹调步骤")

        if "source" in rec:
            raw_src = str(rec.get("source", "")).strip()
            if raw_src and not _sanitize_http_url(raw_src):
                raise HTTPException(status_code=400, detail="参考资料链接仅允许 http/https 安全协议")

        vid = body.get("video") if isinstance(body.get("video"), dict) else {}
        if vid.get("url") and not _sanitize_http_url(vid.get("url")):
            raise HTTPException(status_code=400, detail="视频直达链接仅允许 http/https 安全协议")

        is_override = 1 if body.get("isOverride") else 0
        is_published = 1 if body.get("isPublished", True) else 0
        now = utc_now_iso()

        with db_session(cfg.db_path) as conn:
            admin = _require_admin(request, conn)
            conn.execute(
                """
                INSERT INTO custom_recipes (id, is_override, is_published, recipe_json, video_json, updated_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    is_override=excluded.is_override,
                    is_published=excluded.is_published,
                    recipe_json=excluded.recipe_json,
                    video_json=excluded.video_json,
                    updated_by=excluded.updated_by,
                    updated_at=excluded.updated_at
                """,
                (
                    dish_id,
                    is_override,
                    is_published,
                    json.dumps(rec, ensure_ascii=False),
                    json.dumps(vid, ensure_ascii=False),
                    admin["username"],
                    now,
                    now,
                ),
            )
            record_audit_log(
                conn,
                actor_user_id=admin["id"],
                actor_username=admin["username"],
                action="admin.recipe_upsert",
                target_type="recipe",
                target_id=dish_id,
                detail={"name": name, "isOverride": bool(is_override), "isPublished": bool(is_published)},
            )
        return {"ok": True, "id": dish_id}

    @app.delete("/api/admin/recipes/{dish_id}")
    def api_admin_delete_recipe(dish_id: str, request: Request) -> dict:
        """Delete an admin custom recipe or restore an overridden dish back to its static baseline."""
        with db_session(cfg.db_path) as conn:
            admin = _require_admin(request, conn)
            conn.execute("DELETE FROM custom_recipes WHERE id = ?", (dish_id,))
            record_audit_log(
                conn,
                actor_user_id=admin["id"],
                actor_username=admin["username"],
                action="admin.recipe_delete",
                target_type="recipe",
                target_id=dish_id,
            )
        return {"ok": True}

    @app.get("/api/admin/backups")
    def api_admin_list_backups(request: Request) -> dict:
        """List consistent server backup archives stored in backups_dir."""
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
        files = sorted(cfg.backups_dir.glob("renjian-backup-*.tar.gz"), reverse=True)
        return {
            "ok": True,
            "backups": [
                {
                    "filename": f.name,
                    "bytes": f.stat().st_size,
                    "modifiedAt": datetime.fromtimestamp(f.stat().st_mtime, tz=timezone.utc).isoformat(),
                }
                for f in files[:50]
            ],
        }

    @app.post("/api/admin/backups")
    async def api_admin_create_backup(request: Request) -> dict:
        """Trigger an online consistent SQLite + photo vault .tar.gz backup archive."""
        with db_session(cfg.db_path) as conn:
            admin = _require_admin(request, conn)
            info = create_consistent_backup_archive(
                data_dir=cfg.data_dir,
                out_dir=cfg.backups_dir,
                tag="admin-console",
            )
            record_audit_log(
                conn,
                actor_user_id=admin["id"],
                actor_username=admin["username"],
                action="admin.backup_create",
                target_type="backup",
                target_id=info["archiveName"],
                detail={"bytes": info["archiveBytes"], "sha256": info["archiveSha256"]},
            )
        return {"ok": True, "backup": info}

    @app.get("/api/admin/backups/{filename}")
    def api_admin_download_backup(filename: str, request: Request) -> FileResponse:
        """Download a verified backup archive for offsite saving (strict admin auth & path confinement)."""
        with db_session(cfg.db_path) as conn:
            _require_admin(request, conn)
        if "/" in filename or "\\" in filename or not filename.startswith("renjian-backup-") or not filename.endswith(".tar.gz"):
            raise HTTPException(status_code=400, detail="非法的备份归档文件名")
        target = (cfg.backups_dir / filename).resolve()
        if not target.is_relative_to(cfg.backups_dir.resolve()) or not target.is_file():
            raise HTTPException(status_code=404, detail="备份文件不存在")
        inspect_backup_archive(target)
        return FileResponse(path=str(target), filename=filename, media_type="application/gzip")

    # ==================== Safe Local Static File Serving (Whitelisted Public Assets Only) ====================

    @app.get("/", include_in_schema=False)
    def serve_root_index() -> FileResponse:
        index_path = cfg.static_dir / "index.html"
        if not index_path.is_file():
            raise HTTPException(status_code=404, detail="前端首页尚未构建")
        return FileResponse(str(index_path), media_type="text/html; charset=utf-8")

    @app.get("/{rel_path:path}", include_in_schema=False)
    def serve_whitelisted_static(rel_path: str) -> FileResponse:
        clean = rel_path.strip("/")
        if not clean:
            return serve_root_index()
        if clean.startswith("api/"):
            raise HTTPException(status_code=404, detail="接口不存在")

        allowed = clean in ALLOWED_PUBLIC_ROOT_FILES or any(
            clean.startswith(prefix + "/") for prefix in ALLOWED_PUBLIC_DIRS
        )
        if not allowed:
            raise HTTPException(status_code=404, detail="资源不存在")

        static_root = cfg.static_dir.resolve()
        candidate = (static_root / clean).resolve()
        if not candidate.is_relative_to(static_root) or not candidate.is_file():
            raise HTTPException(status_code=404, detail="资源不存在")

        media_type, _ = mimetypes.guess_type(str(candidate))
        if candidate.name.endswith(".webmanifest"):
            media_type = "application/manifest+json; charset=utf-8"
        elif candidate.name.endswith(".js"):
            media_type = "application/javascript; charset=utf-8"
        elif candidate.name.endswith(".css"):
            media_type = "text/css; charset=utf-8"
        return FileResponse(str(candidate), media_type=media_type or "application/octet-stream")

    return app


app = create_app()
