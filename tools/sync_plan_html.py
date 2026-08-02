#!/usr/bin/env python3
"""Synchronize the canonical Markdown plan into the standalone HTML viewer."""

from __future__ import annotations

import argparse
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MARKDOWN = ROOT / "plans" / "feishu-multi-user-agent-mvp.md"
HTML = ROOT / "plans" / "feishu-multi-user-agent-mvp.html"

SOURCE_RE = re.compile(
    r'(<script id="plan-source" type="text/plain">\n)(.*?)(\n  </script>)',
    re.DOTALL,
)
COUNTS_RE = re.compile(
    r"const PLAN_COUNTS = Object\.freeze\(\{ phases: \d+, tasks: \d+, agent: \d+, user: \d+ \}\);"
)
PHASE_RE = re.compile(r"^## 阶段 (-?\d+)：", re.MULTILINE)
TASK_RE = re.compile(
    r"^\|\s*(-?\d+\.\d+)\s*\|\s*(用户操作|Agent 操作)\s*\|",
    re.MULTILINE,
)
GUIDES_RE = re.compile(r"const USER_GUIDES = \{(.*?)\n    \};", re.DOTALL)
GUIDE_KEY_RE = re.compile(r'^\s+"(-?\d+\.\d+)":\s+\{', re.MULTILINE)


def user_guide_mismatches(markdown: str, html: str) -> tuple[set[str], set[str]]:
    expected = {task_id for task_id, actor in TASK_RE.findall(markdown) if actor == "用户操作"}
    guides_match = GUIDES_RE.search(html)
    if not guides_match:
        return expected, set()
    actual = set(GUIDE_KEY_RE.findall(guides_match.group(1)))
    return expected - actual, actual - expected


def expected_html(markdown: str, html: str) -> str:
    tasks = TASK_RE.findall(markdown)
    phases = PHASE_RE.findall(markdown)
    agent = sum(actor == "Agent 操作" for _, actor in tasks)
    user = sum(actor == "用户操作" for _, actor in tasks)
    counts = (
        "const PLAN_COUNTS = Object.freeze({ "
        f"phases: {len(phases)}, tasks: {len(tasks)}, agent: {agent}, user: {user} "
        "});"
    )

    updated, source_count = SOURCE_RE.subn(
        lambda match: f"{match.group(1)}{markdown.rstrip()}{match.group(3)}",
        html,
        count=1,
    )
    if source_count != 1:
        raise SystemExit("plan-source block not found exactly once")
    updated, counts_count = COUNTS_RE.subn(counts, updated, count=1)
    if counts_count != 1:
        raise SystemExit("PLAN_COUNTS declaration not found exactly once")
    return updated


def main() -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()

    markdown = MARKDOWN.read_text(encoding="utf-8")
    html = HTML.read_text(encoding="utf-8")
    missing_guides, extra_guides = user_guide_mismatches(markdown, html)
    if missing_guides or extra_guides:
        if missing_guides:
            print("FAIL: missing USER_GUIDES entries: " + ", ".join(sorted(missing_guides)))
        if extra_guides:
            print("FAIL: extra USER_GUIDES entries: " + ", ".join(sorted(extra_guides)))
        return 1
    expected = expected_html(markdown, html)

    if args.check:
        if html != expected:
            print("FAIL: HTML plan source or counts are out of sync")
            return 1
        print("PASS: HTML plan source and counts match canonical Markdown")
        return 0

    HTML.write_text(expected, encoding="utf-8")
    print("UPDATED: HTML plan source and counts")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
