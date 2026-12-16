"""Slice a multi-cell generated food photography grid into 343x226 WebP dish covers."""

from __future__ import annotations

import sys
from pathlib import Path
from PIL import Image, ImageOps


def _find_dividers(values: list[float], splits: int, total: int) -> list[int]:
    """Locate bright divider lines near expected equal grid intervals."""
    cuts = [0]
    window = max(12, total // (splits * 8))
    for idx in range(1, splits):
        expected = round(total * idx / splits)
        lo = max(0, expected - window)
        hi = min(total - 1, expected + window)
        best = max(range(lo, hi + 1), key=lambda pos: values[pos])
        cuts.append(best)
    cuts.append(total)
    return cuts


def slice_grid(
    image_path: Path,
    dish_ids: list[str],
    cols: int,
    rows: int,
    out_dir: Path,
    target_size: tuple[int, int] = (343, 226),
) -> list[Path]:
    """Slice a cols x rows grid image into individual WebP dish illustrations."""
    if len(dish_ids) > cols * rows:
        raise ValueError(f"dish_ids ({len(dish_ids)}) exceeds grid capacity ({cols * rows})")

    img = Image.open(image_path).convert("RGB")
    width, height = img.size
    gray = img.convert("L")
    px = gray.load()

    col_means = [sum(px[x, y] for y in range(height)) / height for x in range(width)]
    row_means = [sum(px[x, y] for x in range(width)) / width for y in range(height)]

    x_cuts = _find_dividers(col_means, cols, width)
    y_cuts = _find_dividers(row_means, rows, height)

    out_dir.mkdir(parents=True, exist_ok=True)
    saved: list[Path] = []
    inset = 6

    for idx, dish_id in enumerate(dish_ids):
        r = idx // cols
        c = idx % cols
        left = x_cuts[c] + (inset if c > 0 else 2)
        right = x_cuts[c + 1] - (inset if c + 1 < cols else 2)
        top = y_cuts[r] + (inset if r > 0 else 2)
        bottom = y_cuts[r + 1] - (inset if r + 1 < rows else 2)

        cell = img.crop((left, top, right, bottom))
        fitted = ImageOps.fit(cell, target_size, method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
        dest = out_dir / f"{dish_id}.webp"
        fitted.save(dest, format="WEBP", quality=86, method=6)
        saved.append(dest)

    return saved


if __name__ == "__main__":
    src = Path(sys.argv[1])
    cols_arg = int(sys.argv[2])
    rows_arg = int(sys.argv[3])
    dest_dir = Path(sys.argv[4])
    ids_arg = sys.argv[5:]
    paths = slice_grid(src, ids_arg, cols_arg, rows_arg, dest_dir)
    print(f"Sliced {len(paths)} WebP covers into {dest_dir}")
