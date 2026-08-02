#!/usr/bin/env python3
"""Validate the documentation handoff without printing sensitive matches."""

from __future__ import annotations

import re
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REQUIRED = (
    "README.md",
    "AGENTS.md",
    "docs/CURRENT_STATE.md",
    "docs/ARCHITECTURE.md",
    "docs/UPLOAD_AND_HANDOFF.md",
    "plans/feishu-multi-user-agent-mvp.md",
    "plans/feishu-multi-user-agent-mvp.html",
    "deploy/inventory.example.toml",
    "deploy/versions.lock.toml",
    "execution/status.yaml",
)
FORBIDDEN_NAMES = {"部署服务器状态-a6000", ".env", "agent.env"}
PRIVATE_ID_RE = re.compile(r"\b(?:ou|oc|on|om|cli)_[A-Za-z0-9]{16,}\b")
SECRET_ASSIGNMENT_RE = re.compile(
    r"(?im)^\s*(?:"
    r"FEISHU_APP_ID|FEISHU_APP_SECRET|ZJUTVIS_API_KEY|DATABASE_DSN|"
    r"DATABASE_PASSWORD|POSTGRES_PASSWORD|IDENTITY_HASH_KEY|"
    r"MODEL_PROXY_SIGNING_KEY|APP_SECRET|API_KEY"
    r")\s*[:=]\s*(.*)$"
)
SECRET_PLACEHOLDER_RE = re.compile(
    r"(?:replace[-_]me|<[^>\r\n]+>|\$\{[^}\r\n]+\}|"
    r"(?:ou|oc|on|om|cli)_[xX0]+|[xX0]+)?"
)
MARKDOWN_LINK_RE = re.compile(r"\[[^\]]+\]\((?!https?://|#)([^)]+)\)")


def fail(message: str) -> None:
    print(f"FAIL: {message}")


def is_forbidden_sensitive_name(name: str) -> bool:
    lower = name.lower()
    if name in FORBIDDEN_NAMES:
        return True
    if lower.endswith(".env.example"):
        return False
    return (
        lower.endswith(".env")
        or ".env." in lower
        or lower.endswith(".secret")
        or lower.endswith(".secrets")
    )


def has_real_external_identifier(text: str) -> bool:
    for match in PRIVATE_ID_RE.finditer(text):
        suffix = match.group(0).split("_", 1)[1]
        if set(suffix.lower()) <= {"x", "0"}:
            continue
        return True
    return False


def has_populated_secret(text: str) -> bool:
    for match in SECRET_ASSIGNMENT_RE.finditer(text):
        value = match.group(1).strip().strip("'\"")
        if "填写" in value or "替换" in value:
            continue
        if not SECRET_PLACEHOLDER_RE.fullmatch(value):
            return True
    return False


def main() -> int:
    failures = 0
    for relative in REQUIRED:
        if not (ROOT / relative).is_file():
            fail(f"missing required file: {relative}")
            failures += 1

    for path in ROOT.rglob("*"):
        if path.is_file() and is_forbidden_sensitive_name(path.name):
            fail(f"forbidden sensitive filename present: {path.relative_to(ROOT)}")
            failures += 1

    for path in ROOT.rglob("*"):
        if not path.is_file() or ".git" in path.parts:
            continue
        data = path.read_bytes()
        if b"\x00" in data:
            continue
        text = data.decode("utf-8", errors="replace")
        if has_real_external_identifier(text):
            fail(f"possible real external identifier: {path.relative_to(ROOT)}")
            failures += 1
        if has_populated_secret(text):
            fail(f"possible populated secret value: {path.relative_to(ROOT)}")
            failures += 1
        if path.suffix == ".md":
            for target in MARKDOWN_LINK_RE.findall(text):
                clean = target.split("#", 1)[0]
                if not clean or clean.startswith("/") or "<" in clean:
                    continue
                if not (path.parent / clean).resolve().exists():
                    fail(
                        "broken local link: "
                        f"{path.relative_to(ROOT)} -> {target}"
                    )
                    failures += 1

    if failures:
        print(f"RESULT: {failures} handoff validation failure(s)")
        return 1
    print("PASS: required files, text-file sensitive patterns, and local links")
    return 0


if __name__ == "__main__":
    sys.exit(main())
