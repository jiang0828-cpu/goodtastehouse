"""Validate the four regional collections and build the offline website's data."""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
CUISINES = {"鲁菜": "lu", "川菜": "chuan", "粤菜": "yue", "苏菜": "su"}
FEATURED = ("麻婆豆腐", "清蒸鲈鱼", "扬州炒饭", "糖醋里脊", "广式肠粉", "清炖狮子头")
MEALS = {"早餐", "午餐", "晚餐"}


def _unique(pairs: list[tuple[str, object]]) -> dict:
    """Reject repeated JSON keys rather than silently overwriting a film."""
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("JSON 有重复字段或同名视频")
    return data


def _read(path: Path) -> object:
    """Read UTF-8 JSON without writing anything under content/."""
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_unique)


def _text(value: object) -> bool:
    """Return whether a string has visible content."""
    return isinstance(value, str) and bool(value.strip())


def _positive(value: object) -> bool:
    """Amounts must be positive finite numbers, excluding booleans."""
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def _check_recipe(row: dict) -> None:
    """Validate the recipe before handing it to the browser."""
    if not isinstance(row, dict):
        raise ValueError("菜谱必须是对象")
    name = row.get("name")
    for key in ("id", "name", "region", "difficulty", "tip", "origin", "pairing", "source"):
        if not _text(row.get(key)):
            raise ValueError(f"{name} 缺少 {key}")
    ref = urlsplit(row["source"])
    if ref.scheme != "https" or not ref.hostname:
        raise ValueError(f"{name} 参考资料地址无效")
    for key, minimum in (("aliases", 0), ("steps", 4), ("meals", 1)):
        seq = row.get(key)
        if not isinstance(seq, list) or len(seq) < minimum or not all(map(_text, seq)):
            raise ValueError(f"{name} 的 {key} 不完整")
    if row.get("cuisine") not in CUISINES or not set(row["meals"]) <= MEALS:
        raise ValueError(f"{name} 菜系或餐次无效")
    for key in ("minutes", "servings"):
        if not _positive(row.get(key)) or type(row[key]) is not int:
            raise ValueError(f"{name} 的 {key} 无效")
    ingredients = row.get("ingredients")
    if not isinstance(ingredients, list) or not ingredients:
        raise ValueError(f"{name} 缺少配料")
    for entry in ingredients:
        if (not isinstance(entry, list) or len(entry) != 3 or not _text(entry[0])
                or not _positive(entry[1]) or not _text(entry[2])):
            raise ValueError(f"{name} 配料无效 {entry!r}")


def _check_film(name: str, film: dict, dish_id: str) -> None:
    """Check cover mapping and canonical original video URLs without network I/O."""
    if not isinstance(film, dict) or not all(_text(film.get(k)) for k in ("title", "url", "author")):
        raise ValueError(f"{name} 缺少视频资料")
    if film.get("cover") != f"assets/dishes/{dish_id}.webp":
        raise ValueError(f"{name} 封面与菜品编号不符")
    bv = film.get("bvid")
    url = film["url"]
    if bv == "":
        if not re.fullmatch(r"https://tv\.cctv\.com/\d{4}/\d{2}/\d{2}/VIDE\w+\.shtml", url):
            raise ValueError(f"{name} 央视网地址无效")
    elif not _text(bv) or not re.fullmatch(r"BV\w{10}", bv, re.ASCII) or url != f"https://www.bilibili.com/video/{bv}/":
        raise ValueError(f"{name} 的 BV 号与地址不符")


def _arrange(ordered: list[dict]) -> list[dict]:
    """Feature six dishes, then rotate cuisines and breakfast slots in source order."""
    dishes = {r["name"]: r for r in ordered}
    display = [dishes[name] for name in FEATURED]
    pools = {c: [r for r in ordered if r["cuisine"] == c and r["name"] not in FEATURED]
             for c in CUISINES}
    while any(pools.values()):
        for pool in pools.values():
            if pool:
                breakfast = len(display) % 3 == 1
                index = next((i for i, r in enumerate(pool) if ("早餐" in r["meals"]) == breakfast), 0)
                display.append(pool.pop(index))
    return display


def load_collection(content: Path) -> tuple[list[dict], dict]:
    """Join unique names across three batches and return presentation-ready data."""
    dishes = {}
    ids = set()
    for batch in ("lu", "chuan", "yue"):
        rows = _read(content / f"{batch}.json")
        if not isinstance(rows, list):
            raise ValueError(f"{batch} 必须是菜谱数组")
        for row in rows:
            _check_recipe(row)
            name = row["name"]
            if name in dishes or row["id"] in ids:
                raise ValueError(f"{name} 菜名或原始编号重复")
            dishes[name] = row
            ids.add(row["id"])
    films = _read(content / "films.json")
    if not isinstance(films, dict) or set(films) != set(dishes) or not set(FEATURED) <= set(dishes):
        raise ValueError("菜谱、推荐清单与视频菜名不匹配")
    ordered = []
    counts = Counter()
    urls = set()
    for name, film in films.items():
        recipe = dishes[name]
        cuisine = recipe["cuisine"]
        counts[cuisine] += 1
        # The source batch name is not the cuisine, e.g. Su dishes span all three batches.
        dish_id = f"{CUISINES[cuisine]}{counts[cuisine]:02}"
        _check_film(name, film, dish_id)
        if film["url"] in urls:
            raise ValueError(f"{name} 重复使用视频")
        urls.add(film["url"])
        ordered.append(dict(recipe, id=dish_id))
    if any(counts[c] < 20 for c in CUISINES):
        raise ValueError(f"每个菜系至少须有 20 道，当前为 {counts}")
    return _arrange(ordered), films


def build(root: Path = ROOT) -> None:
    """Build both JS globals after all validation has passed."""
    recipes, films = load_collection(root / "content")
    output = root / "data"
    output.mkdir(exist_ok=True)
    for filename, value in (("recipes", recipes), ("videos", films)):
        data = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        script = f"window.{filename.upper()} = {data};\n"
        (output / f"{filename}.js").write_text(script, encoding="utf-8", newline="\n")
    counts = Counter(row["cuisine"] for row in recipes)
    breakdown = "、".join(f"{c} {counts[c]} 道" for c in CUISINES)
    print(f"已构建 {len(recipes)} 道菜、{len(films)} 部视频，{breakdown}。")


if __name__ == "__main__":
    build()
