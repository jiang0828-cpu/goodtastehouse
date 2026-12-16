"""Verify v2.4 (directed friend sharing, privacy switches, expiration, instant revocation) and v2.5 (family kitchen collaboration)."""

from __future__ import annotations

import base64
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from backend.config import PROJECT_ROOT, load_config
from backend.db import db_session
from backend.main import create_app
from scripts.admin_init import bootstrap_admin

TINY_PNG_URI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
AJAX_HDR = {"X-Requested-With": "RenjianYouwei"}


class V24AndV25ShareAndFamilyTests(unittest.TestCase):
    """Test v2.4 friend meal shares & revocation and v2.5 shared household menu & shopping basket collaboration."""

    def test_v24_specified_friend_share_privacy_access_code_expiry_and_instant_revocation(self) -> None:
        """Only invited friends can read specified_users share; revoking immediately returns 410 for both card and shared photo."""
        with TemporaryDirectory() as tmp:
            cfg = load_config({"RENJIAN_DATA_DIR": str(Path(tmp) / "data"), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            boot = bootstrap_admin(db_path=cfg.db_path, username="adm", password="AdminPassword_2026!", invite_count=3)
            c1, c2, c3 = boot["inviteCodes"]
            app = create_app(cfg)

            alice = TestClient(app)
            bob = TestClient(app)
            stranger = TestClient(app)
            guest = TestClient(app)

            alice.post("/api/auth/register", json={"inviteCode": c1, "username": "alice", "displayName": "小艾", "password": "Password_12345"}, headers=AJAX_HDR)
            bob.post("/api/auth/register", json={"inviteCode": c2, "username": "bob", "displayName": "老友阿博", "password": "Password_12345"}, headers=AJAX_HDR)
            stranger.post("/api/auth/register", json={"inviteCode": c3, "username": "eve", "displayName": "路人", "password": "Password_12345"}, headers=AJAX_HDR)

            # Alice syncs a private family allergen profile AND a journal entry with photo
            alice.post(
                "/api/sync/push",
                json={
                    "mode": "merge",
                    "familyState": {"members": [{"id": "m1", "nickname": "保密宝宝", "allergens": ["花生"]}], "applyFilter": True},
                    "journalEntries": [
                        {
                            "id": "j-share-1",
                            "dishId": "a101",
                            "dishName": "番茄炒蛋",
                            "cookedDate": "2026-12-15",
                            "note": "加了一小勺水淀粉，滑嫩多汁。",
                            "photos": [{"id": "p1", "dataUrl": TINY_PNG_URI, "width": 640, "height": 480}],
                        }
                    ],
                },
                headers=AJAX_HDR,
            )

            # 1. Create directed share ONLY for 'bob' with anonymous author (includeAuthorName=False)
            sh_res = alice.post(
                "/api/shares",
                json={
                    "entryId": "j-share-1",
                    "visibility": "specified_users",
                    "recipientUsernames": ["bob"],
                    "expiresInHours": 24,
                    "includeNote": True,
                    "includePhotos": True,
                    "includeAuthorName": False,
                },
                headers=AJAX_HDR,
            )
            self.assertEqual(sh_res.status_code, 200)
            token = sh_res.json()["share"]["token"]

            # Guest -> 401; Uninvited logged-in user 'eve' -> 403!
            self.assertEqual(guest.get(f"/api/shares/{token}").status_code, 401)
            self.assertEqual(stranger.get(f"/api/shares/{token}").status_code, 403)

            # Invited friend 'bob' sees it in /api/shares/mine received list and can open card + photo!
            bob_mine = bob.get("/api/shares/mine").json()
            self.assertEqual(len(bob_mine["received"]), 1)

            bob_view = bob.get(f"/api/shares/{token}")
            self.assertEqual(bob_view.status_code, 200)
            card = bob_view.json()["share"]
            self.assertEqual(card["authorName"], "一位好友")
            self.assertEqual(card["dishName"], "番茄炒蛋")
            # Ensure zero family restriction data ever leaks into share payload
            self.assertNotIn("保密宝宝", bob_view.text)
            self.assertNotIn("花生", bob_view.text)

            shared_photo_url = card["photos"][0]
            self.assertEqual(stranger.get(shared_photo_url).status_code, 403)
            bob_photo = bob.get(shared_photo_url)
            self.assertEqual(bob_photo.status_code, 200)
            self.assertIn("no-store", bob_photo.headers.get("cache-control", ""))

            # 2. Alice revokes the share -> BOTH card and shared photo URL immediately return 410 Gone!
            rev_res = alice.post(f"/api/shares/{token}/revoke", headers=AJAX_HDR)
            self.assertEqual(rev_res.status_code, 200)
            self.assertEqual(bob.get(f"/api/shares/{token}").status_code, 410)
            self.assertEqual(bob.get(shared_photo_url).status_code, 410)

            # 3. Access-code protected unlisted link + expiration test
            sh2 = alice.post(
                "/api/shares",
                json={
                    "entryId": "j-share-1",
                    "visibility": "unlisted_token",
                    "accessCode": "8866",
                    "expiresInHours": 24,
                    "includeNote": False,
                    "includePhotos": False,
                },
                headers=AJAX_HDR,
            ).json()["share"]
            t2 = sh2["token"]
            self.assertEqual(guest.get(f"/api/shares/{t2}").status_code, 403)
            self.assertEqual(guest.get(f"/api/shares/{t2}?code=0000").status_code, 403)
            ok_code = guest.get(f"/api/shares/{t2}?code=8866")
            self.assertEqual(ok_code.status_code, 200)
            self.assertEqual(ok_code.json()["share"]["note"], "")
            self.assertEqual(ok_code.json()["share"]["photos"], [])

            # Force expiration in DB -> returns 410 Gone
            with db_session(cfg.db_path) as conn:
                conn.execute("UPDATE friend_shares SET expires_at = '2020-01-01T00:00:00+00:00' WHERE token = ?", (t2,))
            self.assertEqual(guest.get(f"/api/shares/{t2}?code=8866").status_code, 410)

    def test_v25_household_creation_family_invite_shared_menu_and_shopping_checklist(self) -> None:
        """Create household, register spouse straight into household via HOME invite, collaborate on menu & basket checks."""
        with TemporaryDirectory() as tmp:
            cfg = load_config({"RENJIAN_DATA_DIR": str(Path(tmp) / "data"), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            boot = bootstrap_admin(db_path=cfg.db_path, username="adm", password="AdminPassword_2026!", invite_count=1)
            app = create_app(cfg)

            husband = TestClient(app)
            husband.post(
                "/api/auth/register",
                json={"inviteCode": boot["inviteCodes"][0], "username": "dad", "displayName": "爸爸", "password": "Password_12345"},
                headers=AJAX_HDR,
            )

            # Create shared household kitchen
            hh_res = husband.post(
                "/api/family/create",
                json={
                    "name": "幸福三口小灶",
                    "dietaryProfiles": {
                        "members": [{"id": "m1", "nickname": "奶奶", "role": "adult", "taboos": ["不吃辣"], "allergens": []}],
                        "applyFilter": True,
                    },
                    "sharedPlanner": {"plan": {"days": 1, "servings": 3}},
                },
                headers=AJAX_HDR,
            )
            self.assertEqual(hh_res.status_code, 200)
            hh = hh_res.json()["household"]
            self.assertEqual(hh["name"], "幸福三口小灶")

            # Generate a family registration invite code (HOME-...) so Mom registers directly as family_member in this household!
            fam_inv = husband.post("/api/family/invite", json={"expiresDays": 7}, headers=AJAX_HDR).json()["inviteCode"]
            self.assertTrue(fam_inv.startswith("HOME-"))

            wife = TestClient(app)
            reg_mom = wife.post(
                "/api/auth/register",
                json={"inviteCode": fam_inv, "username": "mom", "displayName": "妈妈", "password": "Password_12345"},
                headers=AJAX_HDR,
            )
            self.assertEqual(reg_mom.status_code, 200)
            self.assertEqual(reg_mom.json()["user"]["role"], "family_member")
            self.assertEqual(reg_mom.json()["user"]["householdId"], hh["id"])

            # Mom checks off '番茄' in the shared shopping basket and adds extra item '小葱 1把'
            upd = wife.put(
                "/api/family/state",
                json={
                    "toggleShoppingKey": "番茄",
                    "extraItems": [{"id": "ex1", "text": "小葱 1把", "checked": False, "by": "妈妈"}],
                },
                headers=AJAX_HDR,
            )
            self.assertEqual(upd.status_code, 200)

            # Dad refreshes /api/family and immediately sees Mom's checked '番茄', extra item, and '妈妈' attribution!
            dad_hh = husband.get("/api/family").json()["household"]
            self.assertEqual(len(dad_hh["members"]), 2)
            self.assertTrue(dad_hh["shoppingChecks"]["番茄"]["checked"])
            self.assertEqual(dad_hh["shoppingChecks"]["番茄"]["by"], "妈妈")
            self.assertEqual(dad_hh["extraItems"][0]["text"], "小葱 1把")
            self.assertEqual(dad_hh["updatedByName"], "妈妈")


if __name__ == "__main__":
    unittest.main()
