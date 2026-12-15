"""Verify that extending a collection preserves established browser IDs."""

from __future__ import annotations

import io
import json
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.build import ROOT, build, load_collection


class GrowthTests(unittest.TestCase):
    """Keep the current catalog untouched and simulate a future Lu dish."""

    def setUp(self) -> None:
        """Prepare a private input directory and an additional test-only record."""
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.content = self.root / "content"
        self.content.mkdir()
        for filename in ("chuan.json", "yue.json"):
            (self.content / filename).write_bytes((ROOT / "content" / filename).read_bytes())
        self.rows = json.loads((ROOT / "content/lu.json").read_text(encoding="utf-8"))
        self.films = json.loads((ROOT / "content/films.json").read_text(encoding="utf-8"))
        self.name = "临时扩容测试菜"
        self.rows.append(dict(self.rows[0], id="extra-lu", name=self.name))
        self.films[self.name] = {
            "title": self.name, "author": "测试", "cover": "assets/dishes/lu21.webp",
            "bvid": "BV1234567890", "url": "https://www.bilibili.com/video/BV1234567890/",
        }

    def _save(self) -> None:
        """Persist the two mutable fixtures in the temporary directory."""
        for filename, data in (("lu.json", self.rows), ("films.json", self.films)):
            (self.content / filename).write_text(json.dumps(data), encoding="utf-8")

    def test_append_preserves_keys_and_images(self) -> None:
        """An 81st dish should not change existing favorites, ratings or covers."""
        before, original = load_collection(ROOT / "content")
        self._save()
        output = io.StringIO()
        with redirect_stdout(output):
            build(self.root)
        self.assertIn("81 道菜", output.getvalue())
        self.assertIn("鲁菜 21 道", output.getvalue())
        after, films = load_collection(self.content)
        ids = {row["name"]: row["id"] for row in after}
        self.assertEqual(len(ids), 81)
        self.assertEqual(len(set(ids.values())), 81)
        self.assertEqual(ids[self.name], "lu21")
        for row in before:
            self.assertEqual(ids[row["name"]], row["id"])
            self.assertEqual(films[row["name"]]["cover"], original[row["name"]]["cover"])

    def test_wrong_cover_and_missing_film(self) -> None:
        """An extra record still requires its own matching film and image path."""
        self.films[self.name]["cover"] = "assets/dishes/lu20.webp"
        self._save()
        with self.assertRaisesRegex(ValueError, "封面"):
            load_collection(self.content)
        del self.films[self.name]
        self._save()
        with self.assertRaisesRegex(ValueError, "菜名不匹配"):
            load_collection(self.content)

    def test_per_cuisine_minimum(self) -> None:
        """Extra Lu dishes must not compensate for fewer than 20 Su recipes."""
        # Remove the final Su dish, so all earlier cover numbers remain valid.
        yue = self.content / "yue.json"
        rows = json.loads(yue.read_text(encoding="utf-8"))
        self.assertEqual(rows[-1]["cuisine"], "苏菜")
        del self.films[rows.pop()["name"]]
        yue.write_text(json.dumps(rows), encoding="utf-8")
        self._save()
        with self.assertRaisesRegex(ValueError, "至少"):
            load_collection(self.content)
