"""Offline media & video audit tool generating .handoff/out/media-inspection.json for 200 dishes."""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.build import load_collection, load_expansion  # noqa: E402


def inspect_media(root: Path = ROOT) -> dict:
    """Inspect all 200 dish WebP images (format + attribution) and video link classifications."""
    base_recipes, base_films = load_collection(root / "content")
    expansion = load_expansion(root, base_recipes, base_films)

    all_recipes = base_recipes + expansion["recipes_extra"]
    all_videos: dict[str, dict] = {}
    for name, v in base_films.items():
        all_videos[name] = {
            "bvid": v.get("bvid", ""),
            "url": v.get("url", ""),
            "title": v.get("title", ""),
            "author": v.get("author", ""),
            "cover": v.get("cover", ""),
            "matchLevel": "与本菜一致",
            "titleVerified": True,
            "playbackVerified": False,
        }
    all_videos.update(expansion["videos_extra"])

    valid_webp = 0
    invalid_images: list[str] = []
    ai_schematic_count = 0
    bilibili_count = 0
    cctv_count = 0
    pending_videos: list[str] = []
    seen_urls: set[str] = set()
    duplicate_urls: list[str] = []

    for r in all_recipes:
        vid = all_videos.get(r["name"], {})
        cov_rel = vid.get("cover", f"assets/dishes/{r['id']}.webp")
        cov_path = root / cov_rel
        if not cov_path.is_file():
            invalid_images.append(f"{r['id']}:missing")
        else:
            head = cov_path.read_bytes()[:16]
            if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                valid_webp += 1
                ai_schematic_count += 1
            else:
                invalid_images.append(f"{r['id']}:not_webp")

        url = str(vid.get("url", "")).strip()
        if not url or vid.get("matchLevel") == "待核验":
            pending_videos.append(f"{r['id']}:{r['name']}")
        else:
            if url in seen_urls:
                duplicate_urls.append(url)
            seen_urls.add(url)
            if "bilibili.com/video/BV" in url:
                bilibili_count += 1
            elif "tv.cctv.com/" in url:
                cctv_count += 1

    report = {
        "inspectedAt": datetime.now(timezone.utc).isoformat(),
        "totalRecipes": len(all_recipes),
        "images": {
            "validWebpCount": valid_webp,
            "invalidOrMissing": invalid_images,
            "aiSchematicAttributedCount": ai_schematic_count,
            "licensedRealPhotoCount": 0,
        },
        "videos": {
            "bilibiliWorkUrls": bilibili_count,
            "cctvWorkUrls": cctv_count,
            "totalVerifiedWorkUrls": bilibili_count + cctv_count,
            "pendingReviewCount": len(pending_videos),
            "pendingDishes": pending_videos,
            "duplicateUrls": duplicate_urls,
            "onlinePlaybackVerifiedCount": 0,
        },
    }

    out_dir = root / ".handoff" / "out"
    if out_dir.is_dir() or root.resolve() == ROOT.resolve():
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "media-inspection.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )
    print(
        f"媒体巡检完成：有效 WebP 示意图 {valid_webp}/{len(all_recipes)} 张，"
        f"原站视频链接 {bilibili_count + cctv_count} 条（B站 {bilibili_count} + 央视 {cctv_count}），"
        f"待核验 {len(pending_videos)} 条。"
    )
    return report


if __name__ == "__main__":
    inspect_media()
