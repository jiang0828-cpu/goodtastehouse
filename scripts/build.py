"""Validate the regional baseline and incremental expansion batches to build offline JS bundles."""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from urllib.parse import quote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
CUISINES = {"鲁菜": "lu", "川菜": "chuan", "粤菜": "yue", "苏菜": "su"}
ALL_CUISINES = {"鲁菜", "川菜", "粤菜", "苏菜", "浙菜", "闽菜", "湘菜", "徽菜", "家常", "西餐", "日韩料理", "素菜", ""}
VALID_CATEGORIES = {"家常菜", "主食", "汤羹", "点心", "饮品", "地方菜", "素菜"}
VALID_SUGAR_STATES = {"无额外加糖", "少糖可调", "含额外加糖", "未知"}
VALID_CAFFEINE_STATES = {"无咖啡因", "低咖啡因", "含咖啡因", "未知"}
VALID_MATCH_LEVELS = {"与本菜一致", "相关技法", "待核验"}
FEATURED = ("麻婆豆腐", "清蒸鲈鱼", "扬州炒饭", "糖醋里脊", "广式肠粉", "清炖狮子头")
MEALS = {"早餐", "午餐", "晚餐"}
BATCHES = ("lu", "chuan", "yue")
EXPANSION_BATCHES = ("a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11")


def _unique(pairs: list[tuple[str, object]]) -> dict:
    """Reject repeated JSON keys rather than silently overwriting a record."""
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


def _check_safe_web_url(url: object, label: str, https_only: bool = False) -> None:
    """Validate that an external reference URL uses http(s) and has no unsafe tokens."""
    if not _text(url):
        raise ValueError(f"{label} 网址为空")
    text = str(url)
    parsed = urlsplit(text)
    allowed = {"https"} if https_only else {"http", "https"}
    if (
        parsed.scheme not in allowed
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.port == 0
        or re.search(r"[\s\\\x00-\x1f\x7f]", text)
    ):
        raise ValueError(f"{label} 网址无效: {text!r}")


def _check_recipe(row: dict) -> None:
    """Validate a baseline recipe before handing it to the browser."""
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
        if (
            not isinstance(entry, list)
            or len(entry) != 3
            or not _text(entry[0])
            or not _positive(entry[1])
            or not _text(entry[2])
        ):
            raise ValueError(f"{name} 配料无效 {entry!r}")


def _check_culture(name: str, entry: dict) -> None:
    """Require three distinct passages and one to three named, safe web references."""
    fields = ("history", "story", "tasting")
    if not isinstance(entry, dict) or set(entry) != {*fields, "sources"}:
        raise ValueError(f"{name} 文化资料字段不完整")
    if not all(_text(entry[key]) for key in fields) or len({entry[k].strip() for k in fields}) != 3:
        raise ValueError(f"{name} 文化资料段落缺失或重复")
    sources = entry["sources"]
    if not isinstance(sources, list) or not 1 <= len(sources) <= 3:
        raise ValueError(f"{name} 文化资料须附一至三个出处")
    seen = set()
    for source in sources:
        if (
            not isinstance(source, dict)
            or set(source) != {"title", "url"}
            or not _text(source["title"])
            or not _text(source["url"])
        ):
            raise ValueError(f"{name} 出处标题或网址不完整")
        url = source["url"]
        _check_safe_web_url(url, f"{name} 出处")
        if url in seen:
            raise ValueError(f"{name} 出处地址无效或重复")
        seen.add(url)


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


def check_expansion_recipe(row: dict) -> None:
    """Validate an incremental recipe record including heat, doneness, remedy, and type metadata."""
    if not isinstance(row, dict):
        raise ValueError("增量菜谱必须是对象")
    name = row.get("name")
    required_texts = (
        "id", "batch", "name", "region", "difficulty",
        "heat", "doneness", "remedy", "origin", "pairing", "tip", "source", "verifiedDate",
    )
    for key in required_texts:
        if not _text(row.get(key)):
            raise ValueError(f"{name} 缺少必填字段 {key}")
    if not re.fullmatch(r"(?:a[1-4]|zhe|min|xiang|hui|west|jk|veg)\d{2}", str(row["id"])):
        raise ValueError(f"{name} 编号格式不合法: {row['id']!r}")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(row["verifiedDate"])):
        raise ValueError(f"{name} 核对日期格式无效: {row['verifiedDate']!r}")
    _check_safe_web_url(row["source"], f"{name} 参考资料")

    cuisine = row.get("cuisine", "")
    if not isinstance(cuisine, str) or cuisine not in ALL_CUISINES:
        raise ValueError(f"{name} 菜系无效: {cuisine!r}")

    categories = row.get("categories")
    if (
        not isinstance(categories, list)
        or not categories
        or not all(_text(c) and c in VALID_CATEGORIES for c in categories)
    ):
        raise ValueError(f"{name} 类型分类无效: {categories!r}")
    if "饮品" in categories and cuisine != "":
        raise ValueError(f"{name} 为饮品，不应强挂地方菜系")

    for key, minimum in (("aliases", 0), ("steps", 4), ("meals", 1)):
        seq = row.get(key)
        if not isinstance(seq, list) or len(seq) < minimum or not all(map(_text, seq)):
            raise ValueError(f"{name} 的 {key} 不完整")
    if not set(row["meals"]) <= MEALS:
        raise ValueError(f"{name} 餐次无效")
    for key in ("minutes", "servings"):
        if not _positive(row.get(key)) or type(row[key]) is not int:
            raise ValueError(f"{name} 的 {key} 无效")

    ingredients = row.get("ingredients")
    if not isinstance(ingredients, list) or not ingredients:
        raise ValueError(f"{name} 缺少配料")
    for entry in ingredients:
        if (
            not isinstance(entry, list)
            or len(entry) != 3
            or not _text(entry[0])
            or not _positive(entry[1])
            or not _text(entry[2])
        ):
            raise ValueError(f"{name} 配料无效 {entry!r}")

    if "饮品" in categories:
        dm = row.get("drinkMeta")
        if not isinstance(dm, dict):
            raise ValueError(f"{name} 饮品缺少 drinkMeta")
        if type(dm.get("volumeMl")) is not int or dm["volumeMl"] <= 0:
            raise ValueError(f"{name} 饮品成品毫升无效")
        if type(dm.get("cups")) is not int or dm["cups"] <= 0:
            raise ValueError(f"{name} 饮品杯数无效")
        if not _text(dm.get("temperature")):
            raise ValueError(f"{name} 饮品冷热状态缺失")
        if dm.get("addedSugar") not in VALID_SUGAR_STATES:
            raise ValueError(f"{name} 饮品额外加糖状态无效")
        if dm.get("caffeine") not in VALID_CAFFEINE_STATES:
            raise ValueError(f"{name} 饮品咖啡因状态无效")

    if "点心" in categories:
        pm = row.get("pastryMeta")
        if not isinstance(pm, dict):
            raise ValueError(f"{name} 点心缺少 pastryMeta")
        if type(pm.get("pieces")) is not int or pm["pieces"] <= 0:
            raise ValueError(f"{name} 点心件数无效")
        if type(pm.get("usesOven")) is not bool:
            raise ValueError(f"{name} 点心 usesOven 须为布尔值")
        for p_key in ("equipment", "proofing", "baking"):
            if not _text(pm.get(p_key)):
                raise ValueError(f"{name} 点心缺少 {p_key}")


def check_expansion_film(name: str, film: dict, dish_id: str, root: Path) -> dict:
    """Validate incremental video record, distinguishing exact match, related technique, and pending."""
    if not isinstance(film, dict):
        raise ValueError(f"{name} 视频记录必须是对象")
    expected_cover = f"assets/dishes/{dish_id}.webp"
    if film.get("cover") != expected_cover:
        raise ValueError(f"{name} 封面路径须为 {expected_cover}")
    if not (root / expected_cover).is_file():
        raise ValueError(f"{name} 本地示意图不存在: {expected_cover}")

    match_level = film.get("matchLevel")
    if match_level not in VALID_MATCH_LEVELS:
        raise ValueError(f"{name} 视频匹配级别无效: {match_level!r}")
    title_verified = film.get("titleVerified")
    playback_verified = film.get("playbackVerified")
    if type(title_verified) is not bool or type(playback_verified) is not bool:
        raise ValueError(f"{name} 视频核验布尔标记缺失")

    bv = str(film.get("bvid", "")).strip()
    url = str(film.get("url", "")).strip()
    title = str(film.get("title", "")).strip()
    author = str(film.get("author", "")).strip()

    if url and ("search.bilibili.com" in url or "/search" in url):
        raise ValueError(f"{name} 禁止用搜索结果页冒充视频地址: {url}")

    if match_level in {"与本菜一致", "相关技法"}:
        if not title or not author or not url:
            raise ValueError(f"{name} 已关联视频须包含完整标题、作者与原站作品地址")
        if bv:
            if not re.fullmatch(r"BV[0-9A-Za-z]{10}", bv) or url != f"https://www.bilibili.com/video/{bv}/":
                raise ValueError(f"{name} 的 BV 号与原站链接格式不符: {bv} / {url}")
        else:
            if not re.fullmatch(r"https://tv\.cctv\.com/\d{4}/\d{2}/\d{2}/VIDE\w+\.shtml", url):
                raise ValueError(f"{name} 无 BV 号视频须为合法央视网作品页: {url}")
    else:
        # 待核验条目允许留空原站地址并依靠备用检索，若有候选地址也须符合原站格式
        if url:
            _check_safe_web_url(url, f"{name} 待核验视频", https_only=True)

    backup = str(film.get("backupSearchUrl") or f"https://search.bilibili.com/all?keyword={quote(name + ' 做法')}").strip()
    _check_safe_web_url(backup, f"{name} 备用检索", https_only=True)

    return {
        "bvid": bv,
        "title": title,
        "author": author,
        "cover": expected_cover,
        "url": url,
        "matchLevel": match_level,
        "titleVerified": title_verified,
        "playbackVerified": playback_verified,
        "backupSearchUrl": backup,
    }


def _arrange(ordered: list[dict]) -> list[dict]:
    """Feature six dishes, then rotate cuisines and breakfast slots in source order."""
    dishes = {r["name"]: r for r in ordered}
    display = [dishes[name] for name in FEATURED]
    pools = {
        c: [r for r in ordered if r["cuisine"] == c and r["name"] not in FEATURED]
        for c in CUISINES
    }
    while any(pools.values()):
        for pool in pools.values():
            if pool:
                breakfast = len(display) % 3 == 1
                index = next((i for i, r in enumerate(pool) if ("早餐" in r["meals"]) == breakfast), 0)
                display.append(pool.pop(index))
    return display


def load_collection(content: Path) -> tuple[list[dict], dict]:
    """Join unique names across three baseline batches and return presentation-ready 80 dishes."""
    dishes = {}
    ids = set()
    files = {p.name for p in content.glob("stories-*.json")}
    if files or content.resolve() == (ROOT / "content").resolve():
        if files != {f"stories-{batch}.json" for batch in BATCHES}:
            raise ValueError("文化资料批次不完整或含未知批次")
    for batch in BATCHES:
        rows = _read(content / f"{batch}.json")
        if not isinstance(rows, list):
            raise ValueError(f"{batch} 必须是菜谱数组")
        culture = _read(content / f"stories-{batch}.json") if files else {}
        if not isinstance(culture, dict):
            raise ValueError(f"{batch} 文化资料须按菜名索引")
        names = set()
        for row in rows:
            _check_recipe(row)
            name = row["name"]
            if name in dishes or row["id"] in ids:
                raise ValueError(f"{name} 菜名或原始编号重复")
            names.add(name)
            if files:
                _check_culture(name, culture.get(name))
                row["culture"] = culture[name]
            dishes[name] = row
            ids.add(row["id"])
        if files and names != set(culture):
            raise ValueError(f"{batch} 菜谱与文化资料菜名不匹配")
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
        dish_id = f"{CUISINES[cuisine]}{counts[cuisine]:02}"
        _check_film(name, film, dish_id)
        if film["url"] in urls:
            raise ValueError(f"{name} 重复使用视频")
        urls.add(film["url"])
        ordered.append(dict(recipe, id=dish_id))
    if any(counts[c] < 20 for c in CUISINES):
        raise ValueError(f"每个菜系至少须有 20 道，当前为 {counts}")
    return _arrange(ordered), films


def load_expansion(
    root: Path = ROOT,
    base_recipes: list[dict] | None = None,
    base_films: dict | None = None,
) -> dict:
    """Load and cross-validate all incremental expansion batches against the frozen 80-dish baseline."""
    if base_recipes is None or base_films is None:
        base_recipes, base_films = load_collection(root / "content")

    batches_dir = root / "content" / "batches"
    if not batches_dir.is_dir():
        return {
            "recipes_extra": [],
            "videos_extra": {},
            "base_enrichments": {},
            "child_guides": {},
            "summary": {
                "baseline_count": len(base_recipes),
                "expansion_count": 0,
                "total_recipes": len(base_recipes),
            },
        }

    seen_ids = {r["id"] for r in base_recipes}
    seen_names = {r["name"] for r in base_recipes}
    seen_urls = {v["url"] for v in base_films.values() if v.get("url")}

    films_extra_path = batches_dir / "films-extra.json"
    raw_films_extra = _read(films_extra_path) if films_extra_path.is_file() else {}
    if not isinstance(raw_films_extra, dict):
        raise ValueError("films-extra.json 必须是按菜名索引的对象")

    recipes_extra: list[dict] = []
    videos_extra: dict[str, dict] = {}
    batch_counts: dict[str, int] = {}

    for batch_key in EXPANSION_BATCHES:
        recipe_file = batches_dir / f"{batch_key}.json"
        if not recipe_file.is_file():
            continue
        story_file = batches_dir / f"stories-{batch_key}.json"
        if not story_file.is_file():
            raise ValueError(f"增量批次 {batch_key} 缺少配套文化资料 stories-{batch_key}.json")

        rows = _read(recipe_file)
        stories = _read(story_file)
        if not isinstance(rows, list) or not isinstance(stories, dict):
            raise ValueError(f"增量批次 {batch_key} 文件结构无效")

        batch_names: set[str] = set()
        for row in rows:
            check_expansion_recipe(row)
            dish_id = row["id"]
            name = row["name"]
            if dish_id in seen_ids:
                raise ValueError(f"增量菜谱编号冲突: {dish_id} ({name})")
            if name in seen_names:
                raise ValueError(f"增量菜谱名称重复: {name}")
            _check_culture(name, stories.get(name))

            if name not in raw_films_extra:
                raise ValueError(f"增量菜谱 {name} 缺少 films-extra.json 视频记录")
            clean_film = check_expansion_film(name, raw_films_extra[name], dish_id, root)
            if clean_film["url"]:
                if clean_film["url"] in seen_urls:
                    raise ValueError(f"{name} 视频链接与既有菜谱重复: {clean_film['url']}")
                seen_urls.add(clean_film["url"])

            enriched_row = dict(row, culture=stories[name])
            recipes_extra.append(enriched_row)
            videos_extra[name] = clean_film
            seen_ids.add(dish_id)
            seen_names.add(name)
            batch_names.add(name)

        if batch_names != set(stories):
            diff = batch_names ^ set(stories)
            raise ValueError(f"增量批次 {batch_key} 菜名与文化资料不一致: {diff}")
        batch_counts[batch_key.upper()] = len(rows)

    extra_film_orphans = set(raw_films_extra) - set(videos_extra)
    if extra_film_orphans:
        raise ValueError(f"films-extra.json 存在未关联菜谱的条目: {extra_film_orphans}")

    # Cross-check aliases do not collide with any canonical dish name across all dishes
    for row in base_recipes + recipes_extra:
        for alias in row.get("aliases", []):
            if alias in seen_names and alias != row["name"]:
                raise ValueError(f"{row['name']} 的别名 {alias!r} 与另一道正式菜名冲突")

    enrich_path = batches_dir / "base-enrichments.json"
    base_enrichments: dict[str, dict] = {}
    if enrich_path.is_file():
        raw_enrich = _read(enrich_path)
        if not isinstance(raw_enrich, dict):
            raise ValueError("base-enrichments.json 必须是对象")
        base_id_set = {r["id"] for r in base_recipes}
        for bid, meta in raw_enrich.items():
            if bid not in base_id_set or not isinstance(meta, dict):
                raise ValueError(f"base-enrichments 含未知基线编号: {bid}")
            base_enrichments[bid] = meta

    child_path = batches_dir / "child-guides.json"
    child_guides: dict[str, dict] = {}
    if child_path.is_file():
        raw_child = _read(child_path)
        if not isinstance(raw_child, dict):
            raise ValueError("child-guides.json 必须是对象")
        for cid, guide in raw_child.items():
            if cid not in seen_ids or not isinstance(guide, dict):
                raise ValueError(f"child-guides 含未知菜谱编号: {cid}")
            for req in ("minStage", "splitStep", "deboneNote", "textureNote", "seasoningNote", "sourceTitle", "sourceUrl"):
                if not _text(guide.get(req)):
                    raise ValueError(f"儿童分餐指引 {cid} 缺少 {req}")
            _check_safe_web_url(guide["sourceUrl"], f"儿童分餐指引 {cid}")
            child_guides[cid] = guide

    # Compute transparent verification statistics across baseline + expansion
    all_recipes = base_recipes + recipes_extra
    missing_images = []
    for r in base_recipes:
        cov = base_films[r["name"]]["cover"]
        if not (root / cov).is_file():
            missing_images.append(r["id"])
    for r in recipes_extra:
        cov = videos_extra[r["name"]]["cover"]
        if not (root / cov).is_file():
            missing_images.append(r["id"])

    work_url_count = sum(1 for v in base_films.values() if v.get("url")) + sum(
        1 for v in videos_extra.values() if v.get("url") and v.get("matchLevel") != "待核验"
    )
    exact_match_count = len(base_films) + sum(
        1 for v in videos_extra.values() if v.get("matchLevel") == "与本菜一致"
    )
    related_tech_count = sum(
        1 for v in videos_extra.values() if v.get("matchLevel") == "相关技法"
    )
    title_verified_count = len(base_films) + sum(
        1 for v in videos_extra.values() if v.get("titleVerified")
    )
    playback_verified_count = sum(
        1 for v in videos_extra.values() if v.get("playbackVerified")
    )
    pending_items = [
        {"name": name, "cover": v["cover"], "backupSearchUrl": v["backupSearchUrl"]}
        for name, v in videos_extra.items()
        if v.get("matchLevel") == "待核验" or not v.get("url")
    ]

    cuisine_counter = Counter((r.get("cuisine") or "未挂菜系（饮品）") for r in all_recipes)
    category_counter: Counter[str] = Counter()
    for r in base_recipes:
        cats = (base_enrichments.get(r["id"]) or {}).get("categories") or ["地方菜"]
        for c in cats:
            category_counter[c] += 1
    for r in recipes_extra:
        for c in r.get("categories", []):
            category_counter[c] += 1

    summary = {
        "baseline_count": len(base_recipes),
        "expansion_count": len(recipes_extra),
        "total_recipes": len(all_recipes),
        "batches": batch_counts,
        "by_cuisine": dict(cuisine_counter),
        "by_category": dict(category_counter),
        "missing_image_count": len(missing_images),
        "missing_images": missing_images,
        "child_guide_count": len(child_guides),
        "video_stats": {
            "total_entries": len(base_films) + len(videos_extra),
            "work_url_count": work_url_count,
            "exact_match_count": exact_match_count,
            "related_technique_count": related_tech_count,
            "title_verified_count": title_verified_count,
            "playback_verified_count": playback_verified_count,
            "pending_review_count": len(pending_items),
        },
        "pending_items": pending_items,
    }

    return {
        "recipes_extra": recipes_extra,
        "videos_extra": videos_extra,
        "base_enrichments": base_enrichments,
        "child_guides": child_guides,
        "summary": summary,
    }


def _write_data(output: Path, filename: str, value: list | dict) -> None:
    """Write one validated external script for browsers without a local server."""
    data = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    script = f"window.{filename.upper()} = {data};\n"
    (output / f"{filename}.js").write_text(script, encoding="utf-8", newline="\n")


def build_expansion(
    root: Path = ROOT,
    base_recipes: list[dict] | None = None,
    base_films: dict | None = None,
) -> dict:
    """Build data/catalog-extra.js and verification manifests under .handoff/out/."""
    bundle = load_expansion(root, base_recipes, base_films)
    output = root / "data"
    output.mkdir(exist_ok=True)

    lines = [
        "window.RECIPES_EXTRA = "
        + json.dumps(bundle["recipes_extra"], ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        + ";",
        "window.VIDEOS_EXTRA = "
        + json.dumps(bundle["videos_extra"], ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        + ";",
        "window.BASE_ENRICHMENTS = "
        + json.dumps(bundle["base_enrichments"], ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        + ";",
        "window.CHILD_GUIDES = "
        + json.dumps(bundle["child_guides"], ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        + ";",
    ]
    (output / "catalog-extra.js").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")

    handoff_out = root / ".handoff" / "out"
    if handoff_out.is_dir() or root.resolve() == ROOT.resolve():
        handoff_out.mkdir(parents=True, exist_ok=True)
        (handoff_out / "catalog-verification.json").write_text(
            json.dumps(bundle["summary"], ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )
        (handoff_out / "pending-verification.json").write_text(
            json.dumps(bundle["summary"]["pending_items"], ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )

    s = bundle["summary"]
    if s["expansion_count"] > 0:
        print(
            f"增量包已构建：新增 {s['expansion_count']} 道（总计 {s['total_recipes']} 道），"
            f"作品链接 {s['video_stats']['work_url_count']} 条，"
            f"待核验 {s['video_stats']['pending_review_count']} 条，"
            f"缺图 {s['missing_image_count']} 张。"
        )
    return bundle


def build(root: Path = ROOT) -> None:
    """Build baseline JS globals and, when batches/ exists, the incremental expansion bundle."""
    recipes, films = load_collection(root / "content")
    output = root / "data"
    output.mkdir(exist_ok=True)
    _write_data(output, "recipes", recipes)
    _write_data(output, "videos", films)
    counts = Counter(row["cuisine"] for row in recipes)
    breakdown = "、".join(f"{c} {counts[c]} 道" for c in CUISINES)
    print(f"已构建 {len(recipes)} 道菜、{len(films)} 部视频，{breakdown}。")
    if (root / "content" / "batches").is_dir():
        build_expansion(root, recipes, films)


if __name__ == "__main__":
    build()
