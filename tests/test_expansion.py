"""Verify incremental expansion batches, baseline ID preservation, quality rules, and failure paths."""

from __future__ import annotations

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.build import (
    EXPANSION_BATCHES,
    ROOT,
    build_expansion,
    check_expansion_film,
    check_expansion_recipe,
    load_collection,
    load_expansion,
)


class ExpansionPipelineTests(unittest.TestCase):
    """Validate frozen 80-dish baseline compatibility and incremental batch rules."""

    def test_baseline_80_ids_and_covers_unchanged(self) -> None:
        """All 80 baseline IDs, names, and covers remain identical to the frozen manifest."""
        manifest_path = ROOT / ".handoff" / "out" / "baseline-80-manifest.json"
        self.assertTrue(manifest_path.is_file(), "缺少固化的 80 道基线清单")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(len(manifest), 80)

        base_recipes, base_films = load_collection(ROOT / "content")
        self.assertEqual(len(base_recipes), 80)
        by_id = {r["id"]: r for r in base_recipes}
        for item in manifest:
            self.assertIn(item["id"], by_id)
            dish = by_id[item["id"]]
            self.assertEqual(dish["name"], item["name"])
            self.assertEqual(dish["cuisine"], item["cuisine"])
            self.assertEqual(base_films[dish["name"]]["cover"], item["cover"])

    def test_loaded_expansion_integrity_and_child_guides(self) -> None:
        """Every present incremental batch passes schema, image, culture, and child-guide checks."""
        base_recipes, base_films = load_collection(ROOT / "content")
        bundle = load_expansion(ROOT, base_recipes, base_films)
        summary = bundle["summary"]
        self.assertEqual(summary["missing_image_count"], 0)
        self.assertGreaterEqual(summary["child_guide_count"], 20)

        batches_dir = ROOT / "content" / "batches"
        present = [b for b in EXPANSION_BATCHES if (batches_dir / f"{b}.json").is_file()]
        if len(present) == 11:
            self.assertEqual(summary["baseline_count"], 80)
            self.assertEqual(summary["expansion_count"], 150)
            self.assertEqual(summary["total_recipes"], 230)
            self.assertEqual(
                summary["batches"],
                {
                    "A1": 24, "A2": 16, "A3": 16, "A4": 16,
                    "A5": 12, "A6": 12, "A7": 12, "A8": 12,
                    "A9": 10, "A10": 10, "A11": 10,
                },
            )

    def test_expansion_negative_and_exception_paths(self) -> None:
        """Reject drink with forced cuisine, pastry missing pastryMeta, search URL as video, or missing cover."""
        sample_drink = {
            "id": "a401",
            "batch": "A4",
            "name": "测试豆浆",
            "aliases": [],
            "cuisine": "粤菜",  # 违规：饮品不强挂菜系
            "categories": ["饮品"],
            "region": "全国",
            "meals": ["早餐"],
            "minutes": 25,
            "difficulty": "家常",
            "servings": 2,
            "ingredients": [["黄豆", 80, "克"], ["清水", 800, "毫升"]],
            "steps": ["泡豆。", "打浆。", "过滤。", "假沸后继续煮沸5分钟。"],
            "heat": "小火防溢",
            "doneness": "彻底煮沸去皂苷",
            "remedy": "撇去浮沫",
            "origin": "传统豆饮",
            "pairing": "配油条",
            "tip": "必须煮透",
            "source": "https://www.cnsoc.org",
            "verifiedDate": "2026-12-15",
            "drinkMeta": {
                "volumeMl": 600,
                "cups": 2,
                "temperature": "热饮",
                "addedSugar": "无额外加糖",
                "caffeine": "无咖啡因",
            },
        }
        with self.assertRaisesRegex(ValueError, "饮品"):
            check_expansion_recipe(sample_drink)

        sample_pastry = dict(sample_drink, id="a301", cuisine="家常", categories=["点心"])
        with self.assertRaisesRegex(ValueError, "pastryMeta"):
            check_expansion_recipe(sample_pastry)

        # 禁止用搜索结果冒充原站视频地址
        with self.assertRaisesRegex(ValueError, "搜索结果"):
            check_expansion_film(
                "番茄炒蛋",
                {
                    "bvid": "BV1Py4y1S7EF",
                    "title": "番茄炒蛋",
                    "author": "作者",
                    "cover": "assets/dishes/a101.webp",
                    "url": "https://search.bilibili.com/all?keyword=番茄炒蛋",
                    "matchLevel": "与本菜一致",
                    "titleVerified": True,
                    "playbackVerified": False,
                },
                "a101",
                ROOT,
            )

        # 封面文件不存在时报错
        with TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, "示意图不存在"):
                check_expansion_film(
                    "番茄炒蛋",
                    {
                        "bvid": "",
                        "title": "",
                        "author": "",
                        "cover": "assets/dishes/a101.webp",
                        "url": "",
                        "matchLevel": "待核验",
                        "titleVerified": False,
                        "playbackVerified": False,
                    },
                    "a101",
                    Path(tmp),
                )


if __name__ == "__main__":
    unittest.main()
