"""Cross-check source batches, shared data and negative inputs for dish culture."""

from __future__ import annotations

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.build import ROOT, load_collection


class CultureTests(unittest.TestCase):
    """Check for partial migrations and unsafe or mismatched cultural references."""

    def test_current_collection(self) -> None:
        """The shipped collection has a sourced cultural entry for each recipe."""
        dishes, _ = load_collection(ROOT / "content")
        self.assertEqual(len(dishes), 80)
        for dish in dishes:
            with self.subTest(dish=dish["name"]):
                self.assertTrue(dish["culture"]["sources"])
                for key in ("history", "story", "tasting"):
                    self.assertTrue(dish["culture"][key].strip())

    def test_legacy_partial_and_invalid(self) -> None:
        """Only a complete set or a fully legacy input folder may be built."""
        with TemporaryDirectory() as temporary:
            folder = Path(temporary)
            for filename in ("films.json", "chuan.json", "lu.json", "yue.json"):
                (folder / filename).write_bytes((ROOT / "content" / filename).read_bytes())
            dishes, _ = load_collection(folder)
            self.assertTrue(all("culture" not in dish for dish in dishes))
            for filename in ("stories-chuan.json", "stories-lu.json"):
                (folder / filename).write_bytes((ROOT / "content" / filename).read_bytes())
            with self.assertRaisesRegex(ValueError, "批次"):
                load_collection(folder)

            target = folder / "stories-yue.json"
            original = (ROOT / "content" / target.name).read_text(encoding="utf-8")
            for case in ("missing", "extra", "text", "duplicate", "repeated", "unsafe", "credentials"):
                with self.subTest(case=case):
                    current = json.loads(original)
                    name = next(iter(current))
                    entry = current[name]
                    if case == "missing":
                        del current[name]
                    elif case == "extra":
                        current["无对应菜谱"] = entry
                    elif case == "text":
                        entry["tasting"] = " "
                    elif case == "repeated":
                        entry["sources"] = [entry["sources"][0]] * 2
                    elif case == "unsafe":
                        entry["sources"][0]["url"] = "javascript:alert(1)"
                    elif case == "credentials":
                        entry["sources"][0]["url"] = "https://user@host/path"
                    payload = json.dumps(current)
                    if case == "duplicate":
                        payload = "{" + json.dumps(name) + ": {}," + payload[1:]
                    target.write_text(payload, encoding="utf-8")
                    with self.assertRaises(ValueError):
                        load_collection(folder)
