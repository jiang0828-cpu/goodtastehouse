"""Verify T-014 D0 clean release staging, debounced doc preview watcher, and 200-dish media inspection."""

from __future__ import annotations

import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.build import ROOT
from scripts.inspect_media import inspect_media
from scripts.preview_docs import DocPreviewWatcher
from scripts.stage_release import stage_release


class OpsAndD0ReleaseTests(unittest.TestCase):
    """Validate D0 staging isolation, rollback bundle rotation, doc watcher resilience, and media audit."""

    def test_d0_release_bundle_excludes_non_runtime_and_rotates_prev(self) -> None:
        """D0 staging copies only runtime files (208 total) and rotates previous dist/ to prev/."""
        with TemporaryDirectory() as tmp:
            out_base = Path(tmp) / "release-d0"
            m1 = stage_release(ROOT, out_base)
            self.assertEqual(m1["dishImageCount"], 230)
            self.assertEqual(m1["totalFiles"], 238)  # 8 entry/data/ui files + 230 webp covers
            self.assertFalse(m1["previousBundleAvailable"])

            dist_dir = out_base / "dist"
            self.assertTrue((dist_dir / "index.html").is_file())
            self.assertTrue((dist_dir / "data" / "catalog-extra.js").is_file())
            for forbidden in ("content", "docs", ".handoff", ".collab", "tests", "scripts"):
                self.assertFalse((dist_dir / forbidden).exists(), f"Forbidden path leaked: {forbidden}")
            self.assertEqual(list(dist_dir.rglob("*.py")), [])
            self.assertEqual(list(dist_dir.rglob("*.md")), [])

            # Second stage rotates dist -> prev
            m2 = stage_release(ROOT, out_base)
            self.assertTrue(m2["previousBundleAvailable"])
            self.assertTrue((out_base / "prev" / "index.html").is_file())
            self.assertTrue((out_base / "release-manifest.json").is_file())

    def test_doc_preview_watcher_debounce_error_recovery_and_history_safety(self) -> None:
        """Coalesce consecutive saves, keep last good preview on error, preserve history, and stop cleanly."""
        with TemporaryDirectory() as tmp:
            docs_dir = Path(tmp) / "docs"
            out_dir = docs_dir / "export"
            docs_dir.mkdir(parents=True)
            out_dir.mkdir(parents=True)

            hist_snapshot = out_dir / "人间有味说明书_v1.0_2026-12-15.html"
            hist_snapshot.write_text("<html>HISTORICAL SNAPSHOT</html>", encoding="utf-8")

            md_file = docs_dir / "人间有味说明书.md"
            valid_v1 = "# 人间有味 · 项目说明书\n\n| 项 | 内容 |\n|---|---|\n| 文档版本 | v1.8 |\n| 最后更新 | 2026-12-15 |\n\n初版正文。\n"
            md_file.write_text(valid_v1, encoding="utf-8")

            watcher = DocPreviewWatcher(docs=docs_dir, out_dir=out_dir, debounce_sec=0.25)
            first = watcher.step(now=0.0)
            self.assertIsNotNone(first)
            self.assertTrue(first[0])
            self.assertEqual(watcher.refresh_count, 1)

            latest_html = out_dir / "人间有味说明书_最新.html"
            self.assertIn("初版正文", latest_html.read_text(encoding="utf-8"))

            # Rapid consecutive saves at t=1.00 and t=1.10 must coalesce into a single build after t=1.35
            md_file.write_text(valid_v1.replace("初版正文", "中间草稿"), encoding="utf-8")
            os.utime(md_file, ns=(1_000_000_000, 1_000_000_000))
            self.assertIsNone(watcher.step(now=1.00))

            md_file.write_text(valid_v1.replace("初版正文", "合并后终稿"), encoding="utf-8")
            os.utime(md_file, ns=(2_000_000_000, 2_000_000_000))
            self.assertIsNone(watcher.step(now=1.10))
            self.assertIsNone(watcher.step(now=1.20))

            debounced = watcher.step(now=1.40)
            self.assertIsNotNone(debounced)
            self.assertTrue(debounced[0])
            self.assertEqual(watcher.refresh_count, 2, "两次快速连续保存应合并为 1 次增量构建")
            good_html = latest_html.read_text(encoding="utf-8")
            self.assertIn("合并后终稿", good_html)

            # Broken header format must preserve the last good _最新.html untouched
            md_file.write_text("# 损坏的表头\n正文无版本号表", encoding="utf-8")
            os.utime(md_file, ns=(3_000_000_000, 3_000_000_000))
            self.assertIsNone(watcher.step(now=2.00))
            failed = watcher.step(now=2.30)
            self.assertIsNotNone(failed)
            self.assertFalse(failed[0])
            self.assertEqual(latest_html.read_text(encoding="utf-8"), good_html, "导出失败必须保留最后成功版")
            self.assertEqual(hist_snapshot.read_text(encoding="utf-8"), "<html>HISTORICAL SNAPSHOT</html>")

            # Closing/stopping immediately halts all steps
            watcher.stop()
            self.assertTrue(watcher.stopped)
            self.assertIsNone(watcher.step(now=3.00))

    def test_media_inspection_200_ledger(self) -> None:
        """All 230 local WebP covers and video classifications pass offline inspection."""
        report = inspect_media(ROOT)
        self.assertEqual(report["totalRecipes"], 230)
        self.assertEqual(report["images"]["validWebpCount"], 230)
        self.assertEqual(report["images"]["invalidOrMissing"], [])
        self.assertEqual(
            report["videos"]["totalVerifiedWorkUrls"] + report["videos"]["pendingReviewCount"],
            230,
        )
        self.assertGreaterEqual(report["videos"]["totalVerifiedWorkUrls"], 197)
        self.assertEqual(report["videos"]["duplicateUrls"], [])


if __name__ == "__main__":
    unittest.main()
