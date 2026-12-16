"""Verify v2.6: lightweight admin console, last-admin protection, custom/override recipes, consistent SQLite+photo backup & offsite restore, and safe upgrade."""

from __future__ import annotations

import base64
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from backend.backup_service import (
    create_consistent_backup_archive,
    inspect_backup_archive,
    restore_from_backup_archive,
)
from backend.config import PROJECT_ROOT, load_config
from backend.main import create_app
from scripts.admin_init import bootstrap_admin
from scripts.upgrade_v2 import run_safe_upgrade

TINY_PNG_URI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
AJAX_HDR = {"X-Requested-With": "RenjianYouwei"}


class V26AdminBackupAndUpgradeTests(unittest.TestCase):
    """Test v2.6 admin management, recipe overrides, online consistent backup + offsite restore, and upgrade tool."""

    def test_admin_last_admin_protection_recipe_management_and_runtime_stats(self) -> None:
        """Admin cannot disable/demote last active admin; unsafe recipe URLs are blocked; valid custom recipes publish cleanly."""
        with TemporaryDirectory() as tmp:
            cfg = load_config({"RENJIAN_DATA_DIR": str(Path(tmp) / "data"), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            boot = bootstrap_admin(db_path=cfg.db_path, username="chief", password="ChiefPassword_2026!", invite_count=0)
            app = create_app(cfg)
            adm = TestClient(app)
            adm.post("/api/auth/login", json={"username": "chief", "password": "ChiefPassword_2026!"}, headers=AJAX_HDR)

            # 1. Protecting the last active admin from accidental self-disable or demotion!
            r_self_disable = adm.patch(
                f"/api/admin/users/{boot['adminId']}",
                json={"status": "disabled"},
                headers=AJAX_HDR,
            )
            self.assertEqual(r_self_disable.status_code, 400)
            self.assertIn("最后一位活跃管理员", r_self_disable.json()["detail"])

            # 2. Issue batch invite codes & revoke one
            inv_res = adm.post(
                "/api/admin/invites",
                json={"count": 2, "targetRole": "user", "maxUses": 3, "expiresDays": 15, "note": "周末家宴"},
                headers=AJAX_HDR,
            )
            self.assertEqual(inv_res.status_code, 200)
            codes = inv_res.json()["codes"]
            self.assertEqual(len(codes), 2)
            self.assertEqual(adm.post(f"/api/admin/invites/{codes[0]}/revoke", headers=AJAX_HDR).status_code, 200)

            # 3. Block dangerous javascript: URL in admin recipe management
            bad_rec = adm.post(
                "/api/admin/recipes",
                json={
                    "recipe": {
                        "id": "custom_bad",
                        "name": "危险菜谱",
                        "ingredients": [["豆腐", 200, "克"]],
                        "steps": ["切块煮熟。"],
                        "source": "javascript:alert(1)",
                    }
                },
                headers=AJAX_HDR,
            )
            self.assertEqual(bad_rec.status_code, 400)

            # 4. Publish valid custom dish + video override and read via public /api/recipes/custom
            ok_rec = adm.post(
                "/api/admin/recipes",
                json={
                    "isOverride": False,
                    "isPublished": True,
                    "recipe": {
                        "id": "custom_soup01",
                        "name": "山药玉米羊肚菌汤",
                        "cuisine": "家常",
                        "minutes": 45,
                        "ingredients": [["铁棍山药", 250, "克"], ["甜玉米", 1, "根"], ["羊肚菌", 6, "朵"]],
                        "steps": ["羊肚菌温水泡发洗净泥沙。", "与山药玉米同入砂锅小火慢炖 40 分钟加少许盐。"],
                    },
                    "video": {"url": "https://www.bilibili.com/video/BV1xx411c7mD", "title": "山药汤家常做法"},
                },
                headers=AJAX_HDR,
            )
            self.assertEqual(ok_rec.status_code, 200)

            pub = TestClient(app).get("/api/recipes/custom").json()
            self.assertEqual(len(pub["recipes"]), 1)
            self.assertEqual(pub["recipes"][0]["name"], "山药玉米羊肚菌汤")
            self.assertIn("山药玉米羊肚菌汤", pub["videos"])

            # 5. Runtime monitoring stats
            stats = adm.get("/api/admin/stats").json()
            self.assertTrue(stats["ok"])
            self.assertGreater(stats["storage"]["dbBytes"], 0)
            self.assertGreater(stats["storage"]["diskFreeBytes"], 0)
            self.assertEqual(stats["counts"]["customRecipes"], 1)

    def test_online_consistent_backup_tamper_detection_offsite_restore_and_safe_upgrade(self) -> None:
        """Create online consistent SQLite + photo archive, restore to a fresh offsite directory, and verify all records & photos."""
        with TemporaryDirectory() as tmp:
            src_data = Path(tmp) / "server_a_data"
            offsite_data = Path(tmp) / "server_b_offsite_restore"
            releases_dir = Path(tmp) / "releases"

            cfg_a = load_config({"RENJIAN_DATA_DIR": str(src_data), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            boot = bootstrap_admin(db_path=cfg_a.db_path, username="adm", password="AdminPassword_2026!", invite_count=1)
            app_a = create_app(cfg_a)

            # Register a user and upload a private photo + journal entry
            u_client = TestClient(app_a)
            u_client.post(
                "/api/auth/register",
                json={"inviteCode": boot["inviteCodes"][0], "username": "cook1", "displayName": "主厨一号", "password": "CookPassword_123"},
                headers=AJAX_HDR,
            )
            sync_r = u_client.post(
                "/api/sync/push",
                json={
                    "mode": "merge",
                    "userState": {"favorites": {"chuan01": True}, "ratings": {"chuan01": 5}, "checkedSteps": {}},
                    "journalEntries": [
                        {
                            "id": "j-bak-1",
                            "dishId": "chuan01",
                            "dishName": "麻婆豆腐",
                            "cookedDate": "2026-12-15",
                            "note": "异地备份恢复完整性验证笔记",
                            "photos": [{"id": "p1", "dataUrl": TINY_PNG_URI, "width": 500, "height": 500}],
                        }
                    ],
                },
                headers=AJAX_HDR,
            ).json()["sync"]
            photo_url = sync_r["journalEntries"][0]["photos"][0]["url"]

            # Admin triggers online consistent backup via /api/admin/backups AND downloads the .tar.gz archive
            adm = TestClient(app_a)
            adm.post("/api/auth/login", json={"username": "adm", "password": "AdminPassword_2026!"}, headers=AJAX_HDR)
            bak_res = adm.post("/api/admin/backups", headers=AJAX_HDR)
            self.assertEqual(bak_res.status_code, 200)
            archive_name = bak_res.json()["backup"]["archiveName"]

            dl_res = adm.get(f"/api/admin/backups/{archive_name}")
            self.assertEqual(dl_res.status_code, 200)
            downloaded_tar = Path(tmp) / archive_name
            downloaded_tar.write_bytes(dl_res.content)

            # Inspect archive integrity
            insp = inspect_backup_archive(downloaded_tar)
            self.assertTrue(insp["valid"])
            self.assertEqual(insp["photoFileCount"], 1)
            self.assertEqual(insp["tableCounts"]["users"], 2)

            # Negative path: corrupted/truncated archive is rejected BEFORE touching target data!
            corrupted_tar = Path(tmp) / "corrupted.tar.gz"
            corrupted_tar.write_bytes(dl_res.content[:40])
            with self.assertRaises(Exception):
                restore_from_backup_archive(archive_path=corrupted_tar, data_dir=offsite_data)

            # Offsite restore onto brand-new Server B directory!
            rest_info = restore_from_backup_archive(archive_path=downloaded_tar, data_dir=offsite_data)
            self.assertTrue(rest_info["restored"])

            cfg_b = load_config({"RENJIAN_DATA_DIR": str(offsite_data), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            app_b = create_app(cfg_b)
            u_server_b = TestClient(app_b)
            login_b = u_server_b.post(
                "/api/auth/login",
                json={"username": "cook1", "password": "CookPassword_123"},
                headers=AJAX_HDR,
            )
            self.assertEqual(login_b.status_code, 200)
            pulled_b = u_server_b.get("/api/sync/pull").json()["sync"]
            self.assertEqual(pulled_b["journalEntries"][0]["note"], "异地备份恢复完整性验证笔记")
            self.assertEqual(u_server_b.get(photo_url).status_code, 200)

            # Safe upgrade tool test: creates pre-upgrade backup, runs migrations, stages v2 bundle with PWA files
            upg = run_safe_upgrade(root=PROJECT_ROOT, data_dir=offsite_data, releases_dir=releases_dir, target_version="2.6.0")
            self.assertEqual(upg["upgradedTo"], "2.6.0")
            self.assertTrue(Path(upg["preUpgradeBackup"]).is_file())
            self.assertTrue((releases_dir / "current" / "manifest.webmanifest").is_file())
            self.assertTrue((releases_dir / "current" / "sw.js").is_file())
            self.assertTrue((releases_dir / "current" / "cloud-app.js").is_file())

    def test_super_admin_full_privileges_and_protection(self) -> None:
        """Super Admin can directly create admins/users, promote/demote/delete accounts, dissolve households, and cannot be tampered with by regular admins."""
        with TemporaryDirectory() as tmp:
            cfg = load_config({"RENJIAN_DATA_DIR": str(Path(tmp) / "data"), "RENJIAN_STATIC_DIR": str(PROJECT_ROOT)})
            s_boot = bootstrap_admin(
                db_path=cfg.db_path,
                username="root_chef",
                display_name="超级管理员",
                password="FictionalSuper_2026!",
                invite_count=0,
                super_admin=True,
            )
            self.assertTrue(s_boot["isSuperAdmin"])
            app = create_app(cfg)

            sup = TestClient(app)
            login_res = sup.post("/api/auth/login", json={"username": "root_chef", "password": "FictionalSuper_2026!"}, headers=AJAX_HDR)
            self.assertEqual(login_res.status_code, 200)
            self.assertTrue(login_res.json()["user"]["isSuperAdmin"])

            # 1. Super Admin directly provisions a regular admin AND a regular user without invite codes
            c_adm = sup.post(
                "/api/admin/users",
                json={"username": "sub_admin", "displayName": "副厨管理员", "role": "admin", "password": "SubAdminPass_2026!"},
                headers=AJAX_HDR,
            )
            self.assertEqual(c_adm.status_code, 200)
            sub_adm_id = c_adm.json()["user"]["id"]

            c_usr = sup.post(
                "/api/admin/users",
                json={"username": "temp_user", "displayName": "临时厨友", "role": "user", "password": "TempUserPass_2026!"},
                headers=AJAX_HDR,
            )
            self.assertEqual(c_usr.status_code, 200)
            temp_usr_id = c_usr.json()["user"]["id"]

            # 2. Regular admin CANNOT create users directly, CANNOT modify or disable Super Admin, and CANNOT delete users
            sub = TestClient(app)
            sub.post("/api/auth/login", json={"username": "sub_admin", "password": "SubAdminPass_2026!"}, headers=AJAX_HDR)
            self.assertEqual(
                sub.post("/api/admin/users", json={"username": "x1", "role": "user", "password": "Password_12345"}, headers=AJAX_HDR).status_code,
                403,
            )
            self.assertIn(
                sub.patch(f"/api/admin/users/{s_boot['adminId']}", json={"status": "disabled"}, headers=AJAX_HDR).status_code,
                (400, 403),
            )
            self.assertEqual(
                sub.patch(f"/api/admin/users/{s_boot['adminId']}", json={"resetPassword": "HackPassword_123"}, headers=AJAX_HDR).status_code,
                403,
            )
            self.assertEqual(sub.delete(f"/api/admin/users/{temp_usr_id}", headers=AJAX_HDR).status_code, 403)

            # 3. Super Admin himself is also protected from accidental self-demotion/self-deletion
            self.assertEqual(
                sup.patch(f"/api/admin/users/{s_boot['adminId']}", json={"role": "user"}, headers=AJAX_HDR).status_code,
                400,
            )
            self.assertEqual(sup.delete(f"/api/admin/users/{s_boot['adminId']}", headers=AJAX_HDR).status_code, 400)

            # 4. Super Admin can demote sub_admin, reset password, dissolve household, and delete temp_user
            self.assertEqual(
                sup.patch(f"/api/admin/users/{sub_adm_id}", json={"role": "user"}, headers=AJAX_HDR).status_code,
                200,
            )
            u_cli = TestClient(app)
            u_cli.post("/api/auth/login", json={"username": "temp_user", "password": "TempUserPass_2026!"}, headers=AJAX_HDR)
            hh_id = u_cli.post("/api/family/create", json={"name": "测试家庭空间"}, headers=AJAX_HDR).json()["household"]["id"]
            gov = sup.get("/api/admin/governance").json()
            self.assertEqual(len(gov["households"]), 1)
            self.assertEqual(sup.delete(f"/api/admin/households/{hh_id}", headers=AJAX_HDR).status_code, 200)
            self.assertEqual(sup.delete(f"/api/admin/users/{temp_usr_id}", headers=AJAX_HDR).status_code, 200)


if __name__ == "__main__":
    unittest.main()
