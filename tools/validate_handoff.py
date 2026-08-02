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
    "docs/SCHOLARAIO_INTEGRATION.md",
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
    "deploy/postgres.env.example",
    "deploy/compose.example.yaml",
    "containers/README.md",
    "src/README.md",
    "execution/status.yaml",
)
FORBIDDEN_PATHS = ("deploy/codex-runtime.env.example",)
FORBIDDEN_NAMES = {"部署服务器状态-a6000", ".env", "agent.env"}
PRIVATE_ID_RE = re.compile(r"\b(?:ou|oc|on|om|cli)_[A-Za-z0-9]{16,}\b")
SECRET_ASSIGNMENT_RE = re.compile(
    r"(?im)^\s*(?:"
    r"[A-Z0-9_]*(?:APP_SECRET|API_KEY|SIGNING_KEY|PASSWORD|TOKEN)|"
    r"DATABASE_DSN|IDENTITY_HASH_KEY"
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
        'scholaraio_root = "/lv_home/ai-agent/scholaraio"',
        'projects = "/lv_home/ai-agent/scholaraio/projects"',
        'papers = "/lv_home/ai-agent/scholaraio/data/libraries/papers"',
        'codex_npm = "/lv_home/ai-agent/codex-npm"',
        'repository = "https://github.com/ZimoLiao/scholaraio.git"',
        "use_feishu_app_availability_scope = true",
        "max_concurrent_codex_processes = 4",
    ),
    "deploy/versions.example.toml": (
        'npm_package = "@openai/codex"',
        'requested_version = "latest"',
        'npm_prefix = "/lv_home/ai-agent/codex-npm"',
        "restart_conversation_processes = true",
        'repository = "https://github.com/ZimoLiao/scholaraio.git"',
        '"project-create-modify-delete"',
    ),
    "deploy/agent-gateway.env.example": (
        "DATABASE_USER=aiagent",
        "CODEX_BIN=/opt/codex/bin/codex",
        "CODEX_HOME=/data/codex-home",
        "SCHOLARAIO_ROOT=/srv/scholaraio",
        "SCHOLARAIO_CONFIG=/srv/scholaraio/config.yaml",
    ),
    "deploy/postgres.env.example": (
        "POSTGRES_USER=aiagent",
        "POSTGRES_PASSWORD=replace-me",
    ),
    "deploy/stack.env.example": (
        "COMPOSE_PROJECT_NAME=codex-cc-connect-test",
        "GATEWAY_ENV_FILE=",
        "POSTGRES_ENV_FILE=",
        "SCHOLARAIO_ROOT=/lv_home/ai-agent/scholaraio",
        "CODEX_NPM_ROOT=/lv_home/ai-agent/codex-npm",
        "MAX_CONCURRENT_CODEX_PROCESSES=4",
    ),
    "deploy/compose.example.yaml": (
        "${COMPOSE_PROJECT_NAME:?set COMPOSE_PROJECT_NAME}",
        "agent-gateway:",
        "postgres:",
        "${GATEWAY_ENV_FILE:?set GATEWAY_ENV_FILE}",
        "${POSTGRES_ENV_FILE:?set POSTGRES_ENV_FILE}",
        "${CODEX_NPM_ROOT}:/opt/codex:ro",
        "${DATA_ROOT}/codex-home:/data/codex-home:rw",
        "${SCHOLARAIO_ROOT}:/srv/scholaraio:ro",
        "${SCHOLARAIO_ROOT}/data:/srv/scholaraio/data:rw",
        "${SCHOLARAIO_ROOT}/data/libraries/papers:/srv/scholaraio/data/libraries/papers:ro",
        "${SCHOLARAIO_ROOT}/projects:/srv/scholaraio/projects:rw",
        "internal: true",
        "egress: {}",
    ),
}
CONFIG_FORBIDDEN_SNIPPETS = {
    "deploy/agent-gateway.env.example": (
        "FEISHU_ALLOWED_USER",
        "FEISHU_ALLOWED_CHAT",
        "RUNTIME_URL",
        "CODEX_PROVIDER_CONFIG",
        "MODEL_PROXY",
    ),
    "deploy/inventory.example.toml": (
        "maintain_gateway_allowlist",
        "per_job_container",
        "agentgw",
        'users = "/lv_home/ai-agent/users"',
        "max_concurrent_jobs",
    ),
    "deploy/versions.example.toml": ("codex_runtime", "runtime_image"),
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
        "RUNTIME_ENV_FILE",
        "CODEX_RUNTIME_IMAGE",
    ),
    "deploy/compose.example.yaml": (
        "STACK_ENV_FILE",
        "codex-runtime:",
        "RUNTIME_ENV_FILE",
        "CODEX_RUNTIME_IMAGE",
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

    for relative in FORBIDDEN_PATHS:
        if (ROOT / relative).exists():
            fail(f"obsolete file present: {relative}")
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
