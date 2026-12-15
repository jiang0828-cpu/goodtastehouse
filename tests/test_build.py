"""Check the final data pipeline, including input failures before output."""

from __future__ import annotations

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.build import FEATURED, ROOT, build, load_collection


class BuildTests(unittest.TestCase):
    """Exercise real recipes and in-memory changes written into a test directory."""

    def test_collection(self) -> None:
        """Every cuisine covers all meals, and generated IDs match the covers."""
        records, videos = load_collection(ROOT / "content")
        self.assertEqual(len(records), 80)
        self.assertEqual(len({r["id"] for r in records}), 80)
        self.assertEqual([r["name"] for r in records[:6]], list(FEATURED))
        for row in records:
            film = videos[row["name"]]
            self.assertEqual(film["cover"], f"assets/dishes/{row['id']}.webp")
        for cuisine in ("鲁菜", "川菜", "粤菜", "苏菜"):
            dishes = [r for r in records if r["cuisine"] == cuisine]
            self.assertEqual(len(dishes), 20)
            meals = {m for r in dishes for m in r["meals"]}
            self.assertEqual(meals, {"早餐", "午餐", "晚餐"})

    def test_bad_data(self) -> None:
        """Prevent incomplete, duplicate or mismatched records from reaching the UI."""
        for failure in ("duplicate", "missing", "amount", "link", "cover", "steps"):
            with self.subTest(failure=failure), TemporaryDirectory() as folder:
                root = Path(folder)
                content = root / "content"
                content.mkdir()
                for filename in ("lu.json", "chuan.json", "yue.json", "films.json"):
                    data = json.loads((ROOT / "content" / filename).read_text(encoding="utf-8"))
                    if filename == "lu.json":
                        if failure == "duplicate":
                            data[0]["name"] = data[1]["name"]
                        if failure == "amount":
                            data[0]["ingredients"][0][1] = -1
                        if failure == "steps":
                            data[0]["steps"] = []
                    if filename == "films.json":
                        if failure == "missing":
                            del data["麻婆豆腐"]
                        if failure in ("cover", "link"):
                            field = "cover" if failure == "cover" else "url"
                            data["麻婆豆腐"][field] = data["口水鸡"][field]
                    (content / filename).write_text(json.dumps(data), encoding="utf-8")
                with self.assertRaises(ValueError):
                    build(root)
                self.assertFalse((root / "data").exists())
