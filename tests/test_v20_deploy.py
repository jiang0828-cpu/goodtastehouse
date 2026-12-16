"""Verify v2.0 (T-015): container isolation, Nginx/Cloudflare config, healthcheck, cache headers, and atomic release/rollback."""

from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from backend.config import PROJECT_ROOT, load_config
from backend.main import create_app
from scripts.release_v2 import build_v2_release, rollback_v2_release


class V20ContainerAndDeployTests(unittest.TestCase):
    """Test v2.0 deployment configurations, API health/cache isolation, and release rollback."""

    def test_docker_compose_and_nginx_isolation_and_no_hardcoded_secrets(self) -> None:
        """Container names are isolated, ports bind 127.0.0.1 only, Nginx isolates /api/ cache, and .env.example has no real tokens."""
        compose_txt = (PROJECT_ROOT / "deploy" / "docker-compose.yml").read_text(encoding="utf-8")
        nginx_txt = (PROJECT_ROOT / "deploy" / "nginx" / "default.conf").read_text(encoding="utf-8")
        env_txt = (PROJECT_ROOT / "deploy" / ".env.example").read_text(encoding="utf-8")

        self.assertIn("name: renjian-youwei", compose_txt)
        self.assertIn("container_name: renjian_youwei_api", compose_txt)
        self.assertIn("container_name: renjian_youwei_nginx", compose_txt)
        self.assertIn("container_name: renjian_youwei_cloudflared", compose_txt)
        self.assertIn("127.0.0.1:${RENJIAN_LOCAL_PORT:-18920}:8080", compose_txt)
        self.assertIn("RENJIAN_LOCAL_PORT=18920", env_txt)
        for script in ("healthcheck.sh", "deploy_release.sh", "rollback_release.sh"):
            body = (PROJECT_ROOT / "deploy" / "scripts" / script).read_text(encoding="utf-8")
            self.assertIn('LOCAL_PORT="${RENJIAN_LOCAL_PORT:-18920}"', body)
            self.assertNotIn("18080", body)
        self.assertNotIn("0.0.0.0:80:", compose_txt)
        self.assertNotIn("0.0.0.0:443:", compose_txt)

        self.assertIn("location /api/", nginx_txt)
        self.assertIn('Cache-Control "private, no-store, no-cache, must-revalidate', nginx_txt)
        self.assertIn("location /assets/", nginx_txt)
        self.assertIn('Cache-Control "public, max-age=604800', nginx_txt)
        self.assertIn("CHANGE_ME_IN_SERVER_ENV_ONLY", env_txt)

    def test_health_version_cache_headers_and_static_confinement(self) -> None:
        """/api/health and /api/version return no-store headers; sensitive server paths return 404."""
        with TemporaryDirectory() as tmp:
            cfg = load_config(
                {
                    "RENJIAN_DATA_DIR": str(Path(tmp) / "data"),
                    "RENJIAN_STATIC_DIR": str(PROJECT_ROOT),
                    "RENJIAN_APP_VERSION": "2.0.0",
                }
            )
            client = TestClient(create_app(cfg))

            r_health = client.get("/api/health")
            self.assertEqual(r_health.status_code, 200)
            data = r_health.json()
            self.assertEqual(data["status"], "ok")
            self.assertTrue(data["sqliteWal"])
            self.assertTrue(data["photosVaultReady"])
            self.assertIn("no-store", r_health.headers.get("cache-control", ""))

            r_ver = client.get("/api/version")
            self.assertEqual(r_ver.status_code, 200)
            self.assertEqual(r_ver.json()["appVersion"], "2.0.0")
            self.assertIn("no-store", r_ver.headers.get("cache-control", ""))

            # Public cover image allows public CDN caching
            r_img = client.get("/assets/dishes/lu01.webp")
            self.assertEqual(r_img.status_code, 200)
            self.assertIn("public", r_img.headers.get("cache-control", ""))

            # Negative path: attempts to read backend source, deploy configs, or docs over HTTP are strictly blocked
            for forbidden_url in ("/backend/main.py", "/deploy/.env.example", "/docs/人间有味说明书.md", "/.git/config"):
                r_bad = client.get(forbidden_url)
                self.assertEqual(r_bad.status_code, 404, f"Expected 404 for {forbidden_url}")

    def test_v2_release_bundle_build_and_atomic_rollback(self) -> None:
        """Build v2.0 bundle, build v2.1 bundle rotating previous/, then rollback to restore v2.0."""
        with TemporaryDirectory() as tmp:
            out_base = Path(tmp) / "releases"
            m1 = build_v2_release(PROJECT_ROOT, out_base, app_version="2.0.0")
            self.assertEqual(m1["dishImageCount"], 230)
            self.assertFalse(m1["previousAvailable"])

            # Simulate marker difference between v2.0 and next release
            marker = out_base / "current" / "index.html"
            orig_html = marker.read_text(encoding="utf-8")
            marker.write_text(orig_html + "\n<!-- RELEASE_V20_MARKER -->\n", encoding="utf-8")

            m2 = build_v2_release(PROJECT_ROOT, out_base, app_version="2.0.1")
            self.assertTrue(m2["previousAvailable"])
            self.assertNotIn("RELEASE_V20_MARKER", (out_base / "current" / "index.html").read_text(encoding="utf-8"))
            self.assertIn("RELEASE_V20_MARKER", (out_base / "previous" / "index.html").read_text(encoding="utf-8"))

            rollback_v2_release(out_base)
            self.assertIn("RELEASE_V20_MARKER", (out_base / "current" / "index.html").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
