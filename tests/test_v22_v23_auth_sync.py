"""Verify v2.2 (invite auth, roles, CSRF, session revocation) and v2.3 (multi-device cloud sync & private photo vault)."""

from __future__ import annotations

import base64
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from backend.config import PROJECT_ROOT, load_config
from backend.main import create_app
from scripts.admin_init import bootstrap_admin

# Valid minimal 1x1 PNG binary
TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
)
TINY_PNG_DATA_URI = "data:image/png;base64," + base64.b64encode(TINY_PNG).decode("ascii")
AJAX_HDR = {"X-Requested-With": "RenjianYouwei"}


class V22AndV23AuthAndSyncTests(unittest.TestCase):
    """End-to-end verification of v2.2 invite-only accounts/roles and v2.3 multi-device sync & photo isolation."""

    def test_v22_invite_registration_role_boundaries_csrf_and_disable_revocation(self) -> None:
        """Guests read public recipes only; registration requires valid invite; CSRF & disabled accounts are blocked."""
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "data"
            cfg = load_config({"RENJIAN_DATA_DIR": str(data_dir), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            boot = bootstrap_admin(
                db_path=cfg.db_path,
                username="chef_admin",
                display_name="总厨管理员",
                password="StrongTestPassword_2026!",
                invite_count=1,
            )
            invite_code = boot["inviteCodes"][0]

            app = create_app(cfg)
            guest_client = TestClient(app)

            # 1. Guest state: /api/auth/me is guest, /api/sync/pull & /api/admin/stats are 401
            me_guest = guest_client.get("/api/auth/me")
            self.assertEqual(me_guest.status_code, 200)
            self.assertEqual(me_guest.json()["role"], "guest")
            self.assertEqual(guest_client.get("/api/sync/pull").status_code, 401)
            self.assertEqual(guest_client.get("/api/admin/stats").status_code, 401)

            # 2. Registration without or with invalid invite code MUST fail
            r_bad_inv = guest_client.post(
                "/api/auth/register",
                json={"inviteCode": "YW-FAKE-0000", "username": "lin", "password": "UserPass_12345"},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_bad_inv.status_code, 400)

            # 3. Valid single-use invite registers user 'lin' and consumes the invite
            user_client = TestClient(app)
            r_reg = user_client.post(
                "/api/auth/register",
                json={"inviteCode": invite_code, "username": "lin", "displayName": "阿林", "password": "UserPass_12345"},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_reg.status_code, 200)
            user_lin = r_reg.json()["user"]
            self.assertEqual(user_lin["role"], "user")

            # Reusing single-use invite fails with 410
            r_reuse = guest_client.post(
                "/api/auth/register",
                json={"inviteCode": invite_code, "username": "other", "password": "UserPass_12345"},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_reuse.status_code, 410)

            # 4. Standard user cannot access /api/admin/* (403)
            self.assertEqual(user_client.get("/api/admin/users").status_code, 403)

            # 5. CSRF defense: cookie-authenticated POST without X-Requested-With or matching Origin is blocked (403)
            r_csrf = user_client.post("/api/auth/logout")
            self.assertEqual(r_csrf.status_code, 403)

            # 6. Admin disables user 'lin' -> lin's active session is immediately revoked!
            admin_client = TestClient(app)
            r_adm_login = admin_client.post(
                "/api/auth/login",
                json={"username": "chef_admin", "password": "StrongTestPassword_2026!"},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_adm_login.status_code, 200)

            r_disable = admin_client.patch(
                f"/api/admin/users/{user_lin['id']}",
                json={"status": "disabled"},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_disable.status_code, 200)

            # Existing cookie on user_client is immediately rejected
            self.assertFalse(user_client.get("/api/auth/me").json()["authenticated"])
            self.assertEqual(user_client.get("/api/sync/pull").status_code, 401)

    def test_v23_multi_device_sync_inline_photo_migration_and_cross_user_isolation(self) -> None:
        """Device A pushes local favorites, plan, and base64 journal photo -> Device B pulls -> User B cannot read User A's photo."""
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "data"
            cfg = load_config({"RENJIAN_DATA_DIR": str(data_dir), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            boot = bootstrap_admin(
                db_path=cfg.db_path,
                username="admin_root",
                password="AdminPassword_2026!",
                invite_count=2,
            )
            code_a, code_b = boot["inviteCodes"][0], boot["inviteCodes"][1]
            app = create_app(cfg)

            dev_a1 = TestClient(app)
            dev_a1.post(
                "/api/auth/register",
                json={"inviteCode": code_a, "username": "alice", "displayName": "小艾", "password": "AlicePassword_123"},
                headers=AJAX_HDR,
            )

            # Negative test: uploading disguised script/HTML as photo is strictly rejected by magic-byte sniffer!
            r_fake_img = dev_a1.post(
                "/api/photos",
                files={"file": ("evil.png", b"<script>alert(1)</script>", "image/png")},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_fake_img.status_code, 400)

            # Device A1 pushes favorites, ratings, weekly plan, and a journal entry with an inline base64 PNG photo
            push_res = dev_a1.post(
                "/api/sync/push",
                json={
                    "mode": "merge",
                    "userState": {"favorites": {"lu01": True, "a101": True}, "ratings": {"lu01": 5}, "checkedSteps": {"lu01": [0, 1]}},
                    "plannerState": {"pantryItems": [{"raw": "鸡蛋 4个", "canonical": "鸡蛋", "amount": 4, "unit": "个"}]},
                    "journalEntries": [
                        {
                            "id": "j-alice-1",
                            "dishId": "lu01",
                            "dishName": "糖醋鲤鱼",
                            "cookedDate": "2026-12-15",
                            "note": "外焦里嫩，全家光盘。",
                            "photos": [{"id": "local-1", "dataUrl": TINY_PNG_DATA_URI, "width": 800, "height": 600}],
                            "version": 1,
                            "updatedAt": "2026-12-15T08:00:00Z",
                        }
                    ],
                },
                headers=AJAX_HDR,
            )
            self.assertEqual(push_res.status_code, 200)
            synced = push_res.json()["sync"]
            self.assertEqual(len(synced["journalEntries"]), 1)
            vault_photo_url = synced["journalEntries"][0]["photos"][0]["url"]
            self.assertTrue(vault_photo_url.startswith("/api/photos/ph_"))

            # Device A2 (phone/WeChat login as alice) pulls exact synced data & private photo
            dev_a2 = TestClient(app)
            dev_a2.post(
                "/api/auth/login",
                json={"username": "alice", "password": "AlicePassword_123"},
                headers=AJAX_HDR,
            )
            pull_a2 = dev_a2.get("/api/sync/pull").json()["sync"]
            self.assertTrue(pull_a2["userState"]["favorites"]["lu01"])
            self.assertEqual(pull_a2["userState"]["ratings"]["lu01"], 5)
            self.assertEqual(pull_a2["journalEntries"][0]["note"], "外焦里嫩，全家光盘。")

            photo_resp = dev_a2.get(vault_photo_url)
            self.assertEqual(photo_resp.status_code, 200)
            self.assertEqual(photo_resp.content, TINY_PNG)
            self.assertIn("no-store", photo_resp.headers.get("cache-control", ""))

            # User B registers and attempts to access Alice's private photo URL -> strictly 403 Forbidden!
            user_b = TestClient(app)
            user_b.post(
                "/api/auth/register",
                json={"inviteCode": code_b, "username": "bob", "displayName": "阿博", "password": "BobPassword_123"},
                headers=AJAX_HDR,
            )
            self.assertEqual(user_b.get(vault_photo_url).status_code, 403)

            # Unauthenticated guest attempting to read Alice's private photo -> strictly 401!
            self.assertEqual(TestClient(app).get(vault_photo_url).status_code, 401)

            # Tombstone deletion sync: Device A2 deletes 'j-alice-1' -> disappears on pull
            del_res = dev_a2.post(
                "/api/sync/push",
                json={"mode": "merge", "deletedJournalIds": ["j-alice-1"]},
                headers=AJAX_HDR,
            )
            self.assertEqual(del_res.status_code, 200)
            self.assertEqual(len(dev_a1.get("/api/sync/pull").json()["sync"]["journalEntries"]), 0)


if __name__ == "__main__":
    unittest.main()
