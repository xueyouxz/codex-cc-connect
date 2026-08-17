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
    "docs/CODEX_PROVIDER_TRANSPORT_TROUBLESHOOTING.md",
    "docs/CORE_INTERFACES.md",
    "docs/DATA_DICTIONARY.md",
    "docs/BACKUP_INVENTORY.md",
    "docs/HOST_REBOOT_ACCEPTANCE.md",
    "docs/DEVELOPMENT_WORKFLOW.md",
    "docs/FEISHU_PRODUCTION_SETUP.md",
    "docs/LESSONS_LEARNED.md",
    "docs/OPERATIONS.md",
    "docs/SERVER_REVALIDATION.md",
    "docs/ARCHITECTURE.md",
    "docs/EXTENSIBILITY.md",
    "docs/UPLOAD_AND_HANDOFF.md",
    "docs/USER_OPERATIONS.md",
    "plans/feishu-multi-user-agent-mvp.md",
    "plans/feishu-multi-user-agent-mvp.html",
    "plans/post-mvp-cleanup-checklist.md",
    "plans/post-mvp-cleanup-plan.md",
    "scripts/prepare-stage0-artifacts.sh",
    "scripts/validate-stage0-compose.sh",
    "scripts/validate-stage1-contracts.sh",
    "scripts/accept-stage6-host-reboot.sh",
    "deploy/inventory.example.toml",
    "deploy/versions.example.toml",
    "deploy/stack.env.example",
    "deploy/agent-gateway.env.example",
    "deploy/provider.env.example",
    "deploy/codex-config.example.toml",
    "deploy/scholaraio-config.example.yaml",
    "deploy/postgres.env.example",
    "deploy/compose.example.yaml",
    "containers/README.md",
    "containers/stage0-probe.Containerfile",
    "containers/stage0-probe/server.mjs",
    "containers/stage0-probe/gateway-healthcheck",
    "containers/gateway.Containerfile",
    "containers/gateway/gateway-healthcheck",
    "package.json",
    "src/agent_gateway/config.mjs",
    "src/agent_gateway/health.mjs",
    "src/agent_gateway/server.mjs",
    "src/agent_gateway/index.mjs",
    "src/agent_gateway/persistence/postgres.mjs",
    "src/agent_gateway/persistence/migrations.mjs",
    "src/agent_gateway/persistence/migrator.mjs",
    "src/agent_gateway/projects/projectStore.mjs",
    "src/agent_gateway/projects/projectResolver.mjs",
    "src/agent_gateway/processes/jsonRpc.mjs",
    "src/agent_gateway/processes/codexEvents.mjs",
    "src/agent_gateway/processes/spawnCodex.mjs",
    "src/agent_gateway/processes/conversationStore.mjs",
    "src/agent_gateway/processes/conversationProcessManager.mjs",
    "src/agent_gateway/contracts/codexCapabilities.mjs",
    "src/agent_gateway/contracts/run.mjs",
    "src/README.md",
    "execution/status.yaml",
)
CURRENT_MARKDOWN_FILES = frozenset(
    {
        "AGENTS.md",
        "README.md",
        "containers/README.md",
        "deploy/README.md",
        "docs/ARCHITECTURE.md",
        "docs/CODEX_PROVIDER_TRANSPORT_TROUBLESHOOTING.md",
        "docs/CORE_INTERFACES.md",
        "docs/DATA_DICTIONARY.md",
        "docs/BACKUP_INVENTORY.md",
        "docs/HOST_REBOOT_ACCEPTANCE.md",
        "docs/DEVELOPMENT_WORKFLOW.md",
        "docs/FEISHU_PRODUCTION_SETUP.md",
        "docs/LESSONS_LEARNED.md",
        "docs/OPERATIONS.md",
        "docs/EXTENSIBILITY.md",
        "docs/REQUIREMENTS.md",
        "docs/SCHOLARAIO_INTEGRATION.md",
        "docs/SERVER_REVALIDATION.md",
        "docs/UPLOAD_AND_HANDOFF.md",
        "docs/USER_OPERATIONS.md",
        "execution/README.md",
        "plans/feishu-multi-user-agent-mvp.md",
        "plans/post-mvp-cleanup-checklist.md",
        "plans/post-mvp-cleanup-plan.md",
        "scripts/README.md",
        "src/README.md",
    }
)
MVP_PLAN_TASK_RE = re.compile(
    r"^\|\s*(-?\d+\.\d+)\s*\|\s*(?:用户操作|Agent 操作)\s*\|",
    re.MULTILINE,
)
MVP_PLAN_PATH = ROOT / "plans/feishu-multi-user-agent-mvp.md"
CLEANUP_PLAN_TASK_RE = re.compile(r"^\|\s*`([A-Z]+-\d+)`\s*\|", re.MULTILINE)
CLEANUP_PLAN_PATH = ROOT / "plans/post-mvp-cleanup-plan.md"
MVP_TASK_IDS = (
    frozenset(MVP_PLAN_TASK_RE.findall(MVP_PLAN_PATH.read_text(encoding="utf-8")))
    if MVP_PLAN_PATH.is_file()
    else frozenset()
)
CLEANUP_TASK_IDS = (
    frozenset(CLEANUP_PLAN_TASK_RE.findall(CLEANUP_PLAN_PATH.read_text(encoding="utf-8")))
    if CLEANUP_PLAN_PATH.is_file()
    else frozenset()
)
MVP_EVIDENCE_TASK_RE = re.compile(r"execution/evidence/(-?\d+\.\d+)(?:-blocker)?\.md")
CLEANUP_EVIDENCE_TASK_RE = re.compile(r"execution/evidence/cleanup/([A-Z]+-\d+)\.md")
FORBIDDEN_NAMES = {".env", "agent.env"}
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
        "feishu_connection_enabled = false",
        "max_concurrent_codex_processes = 2",
        'host_cpu_control = "user-1036.slice"',
        'host_cpu_quota = "800%"',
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
        "FEISHU_CONNECTION_ENABLED=false",
        "DATABASE_USER=aiagent",
        "CODEX_BIN=/opt/codex/bin/codex",
        "CODEX_HOME=/data/codex-home",
        "SCHOLARAIO_ROOT=/srv/scholaraio",
        "SCHOLARAIO_CONFIG=/etc/agent-gateway/scholaraio.yaml",
        "CODEX_PROVIDER_BRIDGE_ENABLED=false",
        "CODEX_PROVIDER_ID=zjutvis",
        "CODEX_PROVIDER_UPSTREAM_URL=https://api.zjutvis.cn/v1",
        "CODEX_PROVIDER_BRIDGE_PORT=18081",
    ),
    "deploy/provider.env.example": ("ZJUTVIS_API_KEY=replace-me",),
    "deploy/codex-config.example.toml": (
        'model_provider = "zjutvis"',
        'env_key = "ZJUTVIS_API_KEY"',
        'wire_api = "responses"',
    ),
    "deploy/scholaraio-config.example.yaml": (
        "data_dir: /srv/scholaraio/data",
        "workspace_dir: /srv/scholaraio/projects",
    ),
    "deploy/postgres.env.example": (
        "POSTGRES_USER=aiagent",
        "POSTGRES_PASSWORD=replace-me",
    ),
    "deploy/stack.env.example": (
        "COMPOSE_PROJECT_NAME=codex-cc-connect-test",
        "GATEWAY_ENV_FILE=",
        "POSTGRES_ENV_FILE=",
        "PROVIDER_ENV_FILE=",
        "POSTGRES_IMAGE=docker.io/library/postgres:17",
        "POSTGRES_DATA_ROOT=/lv_home/ai-agent/postgres-test",
        "SCHOLARAIO_ROOT=/lv_home/ai-agent/scholaraio",
        "CODEX_NPM_ROOT=/lv_home/ai-agent/codex-npm",
        "CODEX_HOME_ROOT=/lv_home/ai-agent/codex-home",
        "MAX_CONCURRENT_CODEX_PROCESSES=2",
        "MAX_QUEUED_JOBS=20",
    ),
    "deploy/compose.example.yaml": (
        "${COMPOSE_PROJECT_NAME:?set COMPOSE_PROJECT_NAME}",
        "agent-gateway:",
        "postgres:",
        "${GATEWAY_ENV_FILE:?set GATEWAY_ENV_FILE}",
        "${POSTGRES_ENV_FILE:?set POSTGRES_ENV_FILE}",
        "${PROVIDER_ENV_FILE:?set PROVIDER_ENV_FILE}",
        "${POSTGRES_DATA_ROOT:?set POSTGRES_DATA_ROOT}:/var/lib/postgresql/data",
        "${CODEX_NPM_ROOT}:/opt/codex:ro",
        "${CODEX_HOME_ROOT}:/data/codex-home:rw",
        "${CODEX_CONFIG_FILE:?set CODEX_CONFIG_FILE}:/data/codex-home/config.toml:ro",
        "${SCHOLARAIO_ROOT}:/srv/scholaraio:ro",
        "${SCHOLARAIO_ROOT}/data:/srv/scholaraio/data:rw",
        "${SCHOLARAIO_ROOT}/data/libraries/papers:/srv/scholaraio/data/libraries/papers:ro",
        "${SCHOLARAIO_ROOT}/projects:/srv/scholaraio/projects:rw",
        "${SCHOLARAIO_CONFIG_FILE:?set SCHOLARAIO_CONFIG_FILE}:/etc/agent-gateway/scholaraio.yaml:ro",
        "${MAX_CONCURRENT_CODEX_PROCESSES:-2}",
        "${MAX_QUEUED_JOBS:-20}",
        "mem_limit:",
        "pids_limit:",
        "internal: true",
        "egress: {}",
    ),
}
PROBE_REQUIRED_SNIPPETS = {
    "containers/stage0-probe.Containerfile": (
        "ARG NODE_IMAGE=docker.io/library/node:22-bookworm-slim",
        "FROM ${NODE_IMAGE}",
        "COPY stage0-probe/server.mjs /app/server.mjs",
        "COPY stage0-probe/gateway-healthcheck /app/bin/gateway-healthcheck",
        'CMD ["node", "/app/server.mjs"]',
    ),
    "containers/stage0-probe/server.mjs": (
        'request.url === "/healthz"',
        'process.env.FEISHU_CONNECTION_ENABLED === "false"',
        'server.listen(8080, "0.0.0.0")',
    ),
    "containers/stage0-probe/gateway-healthcheck": (
        "http://127.0.0.1:8080/healthz",
        "response.statusCode === 200",
    ),
}
GATEWAY_REQUIRED_SNIPPETS = {
    "containers/gateway.Containerfile": (
        "ARG NODE_IMAGE=docker.io/library/node:22-bookworm-slim",
        "COPY src/agent_gateway /app/src/agent_gateway",
        "COPY containers/gateway/gateway-healthcheck /app/bin/gateway-healthcheck",
        "COPY scripts/validate-stage1-contracts.sh /app/bin/gateway-contracts",
        'CMD ["node", "/app/src/agent_gateway/index.mjs"]',
    ),
    "containers/gateway/gateway-healthcheck": (
        "http://127.0.0.1:8080/health/ready",
        "response.statusCode === 200",
    ),
    "src/agent_gateway/config.mjs": (
        '"FEISHU_CONNECTION_ENABLED"',
        '"CONFIG_INGRESS_MODES_CONFLICT"',
        '"FEISHU_APP_ID"',
        '"FEISHU_APP_SECRET"',
        "FEISHU_ROUTING_KEY",
        "MAX_CONCURRENT_CODEX_PROCESSES",
        "MAX_QUEUED_JOBS",
    ),
    "src/agent_gateway/health.mjs": (
        '"DATABASE_UNREACHABLE"',
        '"RUNTIME_PATHS_UNAVAILABLE"',
        '"libraries"',
        '"papers"',
        '"projects"',
    ),
    "src/agent_gateway/server.mjs": (
        'url.pathname === "/health/live"',
        'url.pathname === "/health/ready"',
        'url.pathname === "/version"',
        '"HEALTH_CHECK_FAILED"',
    ),
    "src/agent_gateway/persistence/migrations.mjs": (
        "CREATE TABLE inbound_events",
        "CREATE TABLE users",
        "CREATE TABLE projects",
        "CREATE TABLE conversations",
        "CREATE TABLE jobs",
        "CREATE TABLE job_history",
        "CREATE TABLE outbox",
    ),
    "src/agent_gateway/persistence/migrator.mjs": (
        "pg_advisory_lock",
        "schema_migrations",
        'connection.query("BEGIN")',
        'connection.query("COMMIT")',
        'connection.query("ROLLBACK")',
    ),
    "src/agent_gateway/projects/projectResolver.mjs": (
        "class ProjectResolver",
        "initializeProjectTree",
        '"papers.json"',
        "SCHOLARAIO_WORKSPACE_DIR",
        "PROJECT_PATH_ESCAPE",
    ),
    "src/agent_gateway/processes/conversationProcessManager.mjs": (
        "class ConversationProcessManager",
        'client.request("thread/start"',
        'client.request("thread/resume"',
        'session.client.request("turn/start"',
        'session.client.request("turn/interrupt"',
        "SCHOLARAIO_WORKSPACE_DIR",
        "ZJUTVIS_API_KEY",
    ),
    "src/agent_gateway/processes/codexEvents.mjs": (
        '"thread/started"',
        '"turn/started"',
        '"turn/completed"',
        '"item/agentMessage/delta"',
    ),
    "src/agent_gateway/processes/providerBridge.mjs": (
        'const LOOPBACK_HOST = "127.0.0.1"',
        'upstream.protocol !== "https:"',
        "enable_request_compression",
        "model_providers.${providerId}.base_url",
    ),
    "src/agent_gateway/contracts/codexCapabilities.mjs": (
        "CONTRACT_PAPER_RESULT",
        "CONTRACT_WEB_RESULT",
        "CONTRACT_FILE_CREATE_FAILED",
        "CONTRACT_FILE_MODIFY_FAILED",
        "CONTRACT_FILE_DELETE_FAILED",
    ),
    "src/agent_gateway/contracts/run.mjs": (
        "CONTRACT_PROJECT_ROOT",
        "SCHOLARAIO_WORKSPACE_DIR",
        'conversationId: "contract-conversation"',
        "values-not-printed",
    ),
}
TOML_ALLOWED_LEAF_PATHS = {
    "deploy/inventory.example.toml": frozenset(
        {
            "schema_version",
            "environment",
            "operator.user",
            "operator.source_dir",
            "service.user",
            "service.group",
            "current_consumer.unit",
            "current_consumer.config_dir",
            "current_consumer.state_dir",
            "stack.test_project_name",
            "stack.production_project_name",
            "stack.compose_file",
            "stack.test_unit",
            "stack.production_unit",
            "stack.config_root",
            "storage.data_root",
            "storage.scholaraio_root",
            "storage.projects",
            "storage.papers",
            "storage.codex_npm",
            "storage.codex_home",
            "storage.postgres_test",
            "storage.postgres_production",
            "storage.backups",
            "scholaraio.repository",
            "scholaraio.ref",
            "database.database",
            "database.test_database",
            "database.role",
            "access.use_feishu_app_availability_scope",
            "access.auto_provision_users",
            "access.feishu_connection_enabled",
            "limits.max_concurrent_codex_processes",
            "limits.max_queued_jobs",
            "limits.max_turn_seconds",
            "limits.gateway_memory_limit_gib",
            "limits.gateway_pids_limit",
            "limits.host_cpu_control",
            "limits.host_cpu_quota",
            "observability.health_bind",
            "observability.health_port_test",
            "observability.health_port_production",
            "observability.log_message_body",
            "observability.log_external_identity",
            "backup.retention_days",
            "backup.independent_copy",
        }
    ),
    "deploy/versions.example.toml": frozenset(
        {
            "schema_version",
            "codex.npm_package",
            "codex.requested_version",
            "codex.npm_prefix",
            "codex.record_resolved_version",
            "codex.restart_conversation_processes",
            "codex.require_contract_smoke",
            "codex.contract.checks",
            "scholaraio.repository",
            "scholaraio.commit",
            "scholaraio.require_setup_check",
            "scholaraio.require_workspace_contract",
            "gateway.python",
            "gateway.dependency_lock",
            "images.gateway",
            "images.postgres",
        }
    ),
}
ENV_ALLOWED_KEYS = {
    "deploy/agent-gateway.env.example": frozenset(
        {
            "FEISHU_CONNECTION_ENABLED",
            "TEST_INGRESS_ENABLED",
            "DATABASE_HOST",
            "DATABASE_PORT",
            "DATABASE_NAME",
            "DATABASE_USER",
            "DATABASE_PASSWORD",
            "CODEX_BIN",
            "CODEX_HOME",
            "SCHOLARAIO_ROOT",
            "SCHOLARAIO_CONFIG",
            "CODEX_PROVIDER_BRIDGE_ENABLED",
            "CODEX_PROVIDER_ID",
            "CODEX_PROVIDER_UPSTREAM_URL",
            "CODEX_PROVIDER_BRIDGE_PORT",
            "JOB_TIMEOUT_SECONDS",
            "MAX_MESSAGE_CHARACTERS",
        }
    ),
    "deploy/provider.env.example": frozenset({"ZJUTVIS_API_KEY"}),
    "deploy/postgres.env.example": frozenset(
        {"POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"}
    ),
    "deploy/stack.env.example": frozenset(
        {
            "COMPOSE_PROJECT_NAME",
            "GATEWAY_ENV_FILE",
            "POSTGRES_ENV_FILE",
            "PROVIDER_ENV_FILE",
            "GATEWAY_IMAGE",
            "POSTGRES_IMAGE",
            "POSTGRES_DATA_ROOT",
            "SCHOLARAIO_ROOT",
            "CODEX_NPM_ROOT",
            "CODEX_HOME_ROOT",
            "SCHOLARAIO_CONFIG_FILE",
            "CODEX_CONFIG_FILE",
            "MAX_CONCURRENT_CODEX_PROCESSES",
            "MAX_QUEUED_JOBS",
            "GATEWAY_HEALTH_PORT",
            "GATEWAY_MEMORY_LIMIT",
            "GATEWAY_PIDS_LIMIT",
        }
    ),
}
COMPOSE_EXPECTED_SERVICES = frozenset({"agent-gateway", "postgres"})
CONFIG_FORBIDDEN_SNIPPETS = {
    "deploy/agent-gateway.env.example": (
        "FEISHU_APP_ID",
        "FEISHU_APP_SECRET",
        "FEISHU_ALLOWED_USER",
        "FEISHU_ALLOWED_CHAT",
    ),
    "deploy/postgres.env.example": (
        "FEISHU_APP_ID",
        "FEISHU_APP_SECRET",
    ),
    "deploy/stack.env.example": (
        "FEISHU_APP_SECRET",
        "DATABASE_PASSWORD",
        "POSTGRES_PASSWORD",
    ),
    "deploy/compose.example.yaml": (
        "cpus:",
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


def is_current_markdown_path(relative: str) -> bool:
    if relative in CURRENT_MARKDOWN_FILES or relative == "execution/evidence/TEMPLATE.md":
        return True
    mvp_evidence_match = MVP_EVIDENCE_TASK_RE.fullmatch(relative)
    if mvp_evidence_match and mvp_evidence_match.group(1) in MVP_TASK_IDS:
        return True
    cleanup_evidence_match = CLEANUP_EVIDENCE_TASK_RE.fullmatch(relative)
    return bool(
        cleanup_evidence_match
        and cleanup_evidence_match.group(1) in CLEANUP_TASK_IDS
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


def toml_declared_leaf_paths(text: str) -> set[str]:
    section = ""
    paths: set[str] = set()
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        section_match = re.fullmatch(r"\[([A-Za-z0-9_.-]+)\]", stripped)
        if section_match:
            section = section_match.group(1)
            continue
        key_match = re.match(r"^([A-Za-z0-9_-]+)\s*=", stripped)
        if key_match:
            key = key_match.group(1)
            paths.add(f"{section}.{key}" if section else key)
    return paths


def env_keys(text: str) -> set[str]:
    keys = set()
    for line in text.splitlines():
        match = re.match(r"^([A-Z][A-Z0-9_]*)=", line.strip())
        if match:
            keys.add(match.group(1))
    return keys


def compose_service_names(text: str) -> set[str]:
    names = set()
    in_services = False
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if indent == 0:
            in_services = stripped == "services:"
            continue
        if in_services and indent == 2:
            match = re.fullmatch(r"([A-Za-z0-9_-]+):", stripped)
            if match:
                names.add(match.group(1))
    return names


def configuration_errors(relative: str, text: str) -> list[str]:
    errors = []
    for snippet in CONFIG_REQUIRED_SNIPPETS.get(relative, ()):
        if snippet not in text:
            errors.append(f"missing required configuration marker: {relative}")
    for snippet in CONFIG_FORBIDDEN_SNIPPETS.get(relative, ()):
        if snippet in text:
            errors.append(f"forbidden configuration marker: {relative}")

    allowed_env = ENV_ALLOWED_KEYS.get(relative)
    if allowed_env is not None and env_keys(text) != allowed_env:
        errors.append(f"configuration schema mismatch: {relative}")

    allowed_toml = TOML_ALLOWED_LEAF_PATHS.get(relative)
    if allowed_toml is not None:
        if toml_declared_leaf_paths(text) != allowed_toml:
            errors.append(f"configuration schema mismatch: {relative}")

    if relative == "deploy/compose.example.yaml":
        if compose_service_names(text) != COMPOSE_EXPECTED_SERVICES:
            errors.append(f"compose service set mismatch: {relative}")
    return errors


def probe_errors(relative: str, text: str) -> list[str]:
    return [
        f"missing required stage-0 probe marker: {relative}"
        for snippet in PROBE_REQUIRED_SNIPPETS.get(relative, ())
        if snippet not in text
    ]


def gateway_errors(relative: str, text: str) -> list[str]:
    errors = [
        f"missing required gateway marker: {relative}"
        for snippet in GATEWAY_REQUIRED_SNIPPETS.get(relative, ())
        if snippet not in text
    ]
    if relative == "containers/gateway.Containerfile":
        for forbidden in ("apt-get", "npm install", "FEISHU_APP_SECRET", "ZJUTVIS_API_KEY"):
            if forbidden in text:
                errors.append(f"forbidden gateway image marker: {relative}")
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

    for relative in PROBE_REQUIRED_SNIPPETS:
        path = ROOT / relative
        if not path.is_file():
            continue
        for error in probe_errors(relative, path.read_text(encoding="utf-8")):
            fail(error)
            failures += 1

    for relative in GATEWAY_REQUIRED_SNIPPETS:
        path = ROOT / relative
        if not path.is_file():
            continue
        for error in gateway_errors(relative, path.read_text(encoding="utf-8")):
            fail(error)
            failures += 1

    for path in ROOT.rglob("*"):
        if "node_modules" in path.parts:
            continue
        if path.is_file() and is_forbidden_sensitive_name(path.name):
            fail(f"forbidden sensitive filename present: {path.relative_to(ROOT)}")
            failures += 1

    for path in ROOT.rglob("*"):
        if not path.is_file() or ".git" in path.parts or "node_modules" in path.parts:
            continue
        relative = str(path.relative_to(ROOT))
        if path.suffix == ".md" and not is_current_markdown_path(relative):
            fail(f"unexpected markdown outside current document set: {relative}")
            failures += 1
        data = path.read_bytes()
        if b"\x00" in data:
            continue
        text = data.decode("utf-8", errors="replace")
        if has_real_external_identifier(text):
            fail(f"possible real external identifier: {relative}")
            failures += 1
        if has_populated_secret(text):
            fail(f"possible populated secret value: {relative}")
            failures += 1
        if path.suffix == ".md":
            for target in MARKDOWN_LINK_RE.findall(text):
                clean = target.split("#", 1)[0]
                if not clean or clean.startswith("/") or "<" in clean:
                    continue
                if not (path.parent / clean).resolve().exists():
                    fail(
                        "broken local link: "
                        f"{relative} -> {target}"
                    )
                    failures += 1

    if failures:
        print(f"RESULT: {failures} handoff validation failure(s)")
        return 1
    print("PASS: required files, text-file sensitive patterns, and local links")
    return 0


if __name__ == "__main__":
    sys.exit(main())
