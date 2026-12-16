"""Local-only debounced watcher that atomically refreshes docs/export/<stem>_最新.html on save.

Design rules (per 00-交接顺序.md):
- Watches ONLY the single formal *说明书.md under docs/.
- Coalesces rapid consecutive saves (debounce), then atomically refreshes ONLY <stem>_最新.html.
- On format/header error, preserves the last successful <stem>_最新.html and reports the reason.
- Never overwrites versioned historical snapshots (<stem>_vX.Y_YYYY-MM-DD.html).
- Exits cleanly when stopped; starts no system daemon and exposes nothing to external networks.
"""

from __future__ import annotations

import argparse
import html as html_lib
import os
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
OUT_DIR = DOCS / "export"

try:
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from scripts.export_docs import find_source, read_field, render  # type: ignore
except ModuleNotFoundError:
    def find_source(docs: Path) -> Path:
        found = sorted(docs.glob("*说明书.md")) if docs.is_dir() else []
        if len(found) != 1:
            raise ValueError(f"{docs} 下应恰好有 1 个 *说明书.md，实际 {len(found)} 个")
        return found[0]

    def read_field(text: str, label: str, pattern: str) -> str:
        m = re.search(rf"\|\s*{label}\s*\|\s*({pattern})\s*\|", text)
        if not m:
            raise ValueError(f"说明书表头缺少“| {label} | … |”行或格式不对")
        return m.group(1)

    def render(text: str, title: str, version: str, date: str) -> str:
        escaped = html_lib.escape(text)
        return (
            "<!DOCTYPE html>\n<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
            f"<title>{html_lib.escape(title)} {version}</title></head>"
            f"<body><main><pre>{escaped}</pre><p class=\"meta\">导出版本 {version} · {date}</p></main></body></html>\n"
        )


def refresh_latest_preview(docs: Path = DOCS, out_dir: Path = OUT_DIR) -> tuple[bool, str, Path | None]:
    """Render and atomically update <stem>_最新.html without touching versioned snapshots."""
    try:
        src = find_source(docs)
        text = src.read_text(encoding="utf-8")
        version = read_field(text, "文档版本", r"v[\d.]+")
        date = read_field(text, "最后更新", r"\d{4}-\d{2}-\d{2}")
        title = src.stem
        for line in text.splitlines():
            if line.startswith("# "):
                title = line[2:].strip() or src.stem
                break
        html = render(text, title, version, date)
    except Exception as exc:
        return False, f"预览导出失败（已保留最后成功版）：{exc}", None

    out_dir.mkdir(parents=True, exist_ok=True)
    latest_path = out_dir / f"{src.stem}_最新.html"
    tmp_path = out_dir / f".{src.stem}_最新.html.tmp.{os.getpid()}"
    tmp_path.write_text(html, encoding="utf-8", newline="\n")
    os.replace(tmp_path, latest_path)
    return True, f"已原子刷新预览：{latest_path.name} ({version})", latest_path


class DocPreviewWatcher:
    """Debounced file-modification watcher for local Markdown manual preview."""

    def __init__(
        self,
        docs: Path = DOCS,
        out_dir: Path = OUT_DIR,
        debounce_sec: float = 0.25,
        poll_sec: float = 0.1,
    ) -> None:
        self.docs = docs
        self.out_dir = out_dir
        self.debounce_sec = max(0.02, float(debounce_sec))
        self.poll_sec = max(0.01, float(poll_sec))
        self._stopped = False
        self._last_mtime_ns: int | None = None
        self._pending_since: float | None = None
        self.refresh_count = 0
        self.last_status = ""

    def stop(self) -> None:
        """Stop watching immediately."""
        self._stopped = True

    @property
    def stopped(self) -> bool:
        """Return whether watcher has stopped."""
        return self._stopped

    def step(self, now: float | None = None) -> tuple[bool, str] | None:
        """Execute one non-blocking check cycle; returns (ok, msg) only when a debounced build runs."""
        if self._stopped:
            return None
        ts = time.monotonic() if now is None else now
        try:
            src = find_source(self.docs)
            mtime_ns = src.stat().st_mtime_ns
        except Exception as exc:
            self.last_status = f"预览导出失败（已保留最后成功版）：{exc}"
            return False, self.last_status

        if self._last_mtime_ns is None:
            self._last_mtime_ns = mtime_ns
            ok, msg, _ = refresh_latest_preview(self.docs, self.out_dir)
            if ok:
                self.refresh_count += 1
            self.last_status = msg
            return ok, msg

        if mtime_ns != self._last_mtime_ns:
            self._last_mtime_ns = mtime_ns
            self._pending_since = ts
            return None

        if self._pending_since is not None and (ts - self._pending_since) >= self.debounce_sec:
            self._pending_since = None
            ok, msg, _ = refresh_latest_preview(self.docs, self.out_dir)
            if ok:
                self.refresh_count += 1
            self.last_status = msg
            return ok, msg

        return None

    def run(self, max_cycles: int | None = None) -> int:
        """Run polling loop until Ctrl+C, stop(), or max_cycles."""
        cycles = 0
        try:
            while not self._stopped:
                res = self.step()
                if res is not None:
                    stream = sys.stdout if res[0] else sys.stderr
                    print(res[1], file=stream, flush=True)
                cycles += 1
                if max_cycles is not None and cycles >= max_cycles:
                    self.stop()
                    break
                time.sleep(self.poll_sec)
        except KeyboardInterrupt:
            self.stop()
        return 0


def main() -> int:
    """CLI entry point supporting --once or bounded local watch."""
    parser = argparse.ArgumentParser(description="说明书本地保存自动预览刷新器（仅本地，无常驻后台）")
    parser.add_argument("--once", action="store_true", help="单次原子刷新 _最新.html 后立即退出")
    parser.add_argument("--debounce", type=float, default=0.3, help="连续保存合并防抖秒数")
    args = parser.parse_args()

    if args.once:
        ok, msg, _ = refresh_latest_preview()
        print(msg, file=sys.stdout if ok else sys.stderr)
        return 0 if ok else 1

    watcher = DocPreviewWatcher(debounce_sec=args.debounce)
    print("开始监听 docs/*说明书.md 本地保存（按 Ctrl+C 立即停止）……")
    return watcher.run()


if __name__ == "__main__":
    sys.exit(main())
