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
    "docs/REQUIREMENTS.md",
    "docs/CURRENT_STATE.md",
    "docs/ARCHITECTURE.md",
    "docs/EXTENSIBILITY.md",
    "docs/UPLOAD_AND_HANDOFF.md",
    "plans/feishu-multi-user-agent-mvp.md",
    "plans/feishu-multi-user-agent-mvp.html",
    "deploy/inventory.example.toml",
    "deploy/versions.example.toml",
    "deploy/stack.env.example",
    "deploy/agent-gateway.env.example",
    "deploy/codex-runtime.env.example",
    "deploy/postgres.env.example",
    "deploy/compose.example.yaml",
    "containers/README.md",
    "src/README.md",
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
CONFIG_REQUIRED_SNIPPETS = {
    "deploy/inventory.example.toml": (
        'user = "aiagent"',
        'test_project_name = "codex-cc-connect-test"',
        'production_project_name = "codex-cc-connect"',
        "maintain_gateway_allowlist = false",
        "public_network = true",
        "project_read_write_delete = true",
        "max_concurrent_jobs = 4",
    ),
    "deploy/versions.example.toml": (
        'update_policy = "independent"',
        'requested_version = "latest"',
        "keep_previous_runtime_image = true",
    ),
    "deploy/agent-gateway.env.example": (
        "DATABASE_USER=aiagent",
        "RUNTIME_URL=http://codex-runtime:8090",
        "GATEWAY_MAINTAIN_ALLOWLIST=false",
    ),
    "deploy/codex-runtime.env.example": (
        "RUNTIME_PUBLIC_NETWORK=true",
    ),
    "deploy/postgres.env.example": (
        "POSTGRES_USER=aiagent",
        "POSTGRES_PASSWORD=replace-me",
    ),
    "deploy/stack.env.example": (
        "COMPOSE_PROJECT_NAME=codex-cc-connect-test",
        "GATEWAY_ENV_FILE=",
        "RUNTIME_ENV_FILE=",
        "POSTGRES_ENV_FILE=",
        "MAX_CONCURRENT_JOBS=4",
    ),
    "deploy/compose.example.yaml": (
        "${COMPOSE_PROJECT_NAME:?set COMPOSE_PROJECT_NAME}",
        "agent-gateway:",
        "codex-runtime:",
        "postgres:",
        "${GATEWAY_ENV_FILE:?set GATEWAY_ENV_FILE}",
        "${RUNTIME_ENV_FILE:?set RUNTIME_ENV_FILE}",
        "${POSTGRES_ENV_FILE:?set POSTGRES_ENV_FILE}",
        "${DATA_ROOT}/users:/data/users:rw",
        "${DATA_ROOT}/papers:/data/papers:ro",
        "internal: true",
        "egress: {}",
    ),
}
CONFIG_FORBIDDEN_SNIPPETS = {
    "deploy/agent-gateway.env.example": (
        "FEISHU_ALLOWED_USER",
        "FEISHU_ALLOWED_CHAT",
        "CODEX_PROVIDER_CONFIG",
        "MODEL_PROXY",
    ),
    "deploy/codex-runtime.env.example": (
        "CODEX_VERSION=",
        "FEISHU_APP_ID",
        "FEISHU_APP_SECRET",
        "DATABASE_PASSWORD",
        "POSTGRES_PASSWORD",
    ),
    "deploy/postgres.env.example": (
        "FEISHU_APP_ID",
        "FEISHU_APP_SECRET",
        "CODEX_PROVIDER_CONFIG",
    ),
    "deploy/stack.env.example": (
        "FEISHU_APP_SECRET",
        "DATABASE_PASSWORD",
        "POSTGRES_PASSWORD",
        "CODEX_PROVIDER_CONFIG",
    ),
    "deploy/compose.example.yaml": (
        "STACK_ENV_FILE",
        "docker.sock",
        "podman.sock",
        "network_mode: host",
        "privileged: true",
    ),
}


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


def configuration_errors(relative: str, text: str) -> list[str]:
    errors = []
    for snippet in CONFIG_REQUIRED_SNIPPETS.get(relative, ()):
        if snippet not in text:
            errors.append(f"missing required configuration marker: {relative}")
    for snippet in CONFIG_FORBIDDEN_SNIPPETS.get(relative, ()):
        if snippet in text:
            errors.append(f"forbidden configuration marker: {relative}")
    return errors


def main() -> int:
    failures = 0
    for relative in REQUIRED:
        if not (ROOT / relative).is_file():
            fail(f"missing required file: {relative}")
            failures += 1

    for relative in CONFIG_REQUIRED_SNIPPETS:
        path = ROOT / relative
        if not path.is_file():
            continue
        for error in configuration_errors(relative, path.read_text(encoding="utf-8")):
            fail(error)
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
