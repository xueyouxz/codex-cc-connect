from __future__ import annotations

import unittest

from tools.sync_plan_html import expected_html, user_guide_mismatches
from tools.summarize_compose_config import summary_lines
from tools.validate_handoff import (
    CONFIG_REQUIRED_SNIPPETS,
    GATEWAY_REQUIRED_SNIPPETS,
    PROBE_REQUIRED_SNIPPETS,
    ROOT,
    configuration_errors,
    gateway_errors,
    has_populated_secret,
    has_real_external_identifier,
    is_current_markdown_path,
    is_forbidden_sensitive_name,
    probe_errors,
)


class SyncPlanHtmlTests(unittest.TestCase):
    def test_negative_phase_and_actor_counts_are_synchronized(self) -> None:
        markdown = """# Plan
## 阶段 -1：handoff
| 顺序 | 操作主体 | 任务 |
|---:|---|---|
| -1.1 | Agent 操作 | audit |
## 阶段 0：setup
| 顺序 | 操作主体 | 任务 |
|---:|---|---|
| 0.1 | 用户操作 | approve |
"""
        html = """<script id="plan-source" type="text/plain">
old
  </script>
const PLAN_COUNTS = Object.freeze({ phases: 1, tasks: 1, agent: 1, user: 0 });
"""

        result = expected_html(markdown, html)

        self.assertIn(
            "PLAN_COUNTS = Object.freeze({ phases: 2, tasks: 2, agent: 1, user: 1 })",
            result,
        )
        self.assertIn("## 阶段 -1：handoff", result)

    def test_user_guides_match_user_tasks(self) -> None:
        markdown = """| 顺序 | 操作主体 | 任务 |
|---:|---|---|
| -1.1 | Agent 操作 | audit |
| -1.2 | 用户操作 | upload |
| 0.1 | 用户操作 | approve |
"""
        html = """const USER_GUIDES = {
      "-1.2": {},
      "0.1": {},
    };"""

        self.assertEqual(user_guide_mismatches(markdown, html), (set(), set()))

    def test_user_guide_mismatches_are_reported(self) -> None:
        markdown = """| 顺序 | 操作主体 | 任务 |
|---:|---|---|
| 0.1 | 用户操作 | approve |
"""
        html = """const USER_GUIDES = {
      "9.9": {},
    };"""

        self.assertEqual(user_guide_mismatches(markdown, html), ({"0.1"}, {"9.9"}))


class HandoffValidationTests(unittest.TestCase):
    def test_explicit_secret_placeholders_are_allowed(self) -> None:
        text = "\n".join(
            (
                "FEISHU_APP_SECRET=replace-me",
                "ZJUTVIS_API_KEY=<REDACTED>",
                "SERVICE_SIGNING_KEY=replace-me",
                "DATABASE_DSN=${DATABASE_DSN}",
                "IDENTITY_HASH_KEY=replace-me",
                "FEISHU_APP_ID=cli_xxxxxxxxxxxxxxxx",
                'app_secret = "${FEISHU_APP_SECRET}"',
                "ZJUTVIS_API_KEY=请填写部署时使用的密钥",
            )
        )

        self.assertFalse(has_populated_secret(text))

    def test_populated_secret_is_rejected_without_returning_the_value(self) -> None:
        self.assertTrue(has_populated_secret("FEISHU_APP_SECRET=actual-secret-value"))
        self.assertTrue(has_populated_secret("SERVICE_SIGNING_KEY=actual-secret-value"))
        self.assertTrue(has_populated_secret('identity_hash_key = "actual-secret-value"'))

    def test_placeholder_external_identifier_is_allowed(self) -> None:
        self.assertFalse(has_real_external_identifier("ou_xxxxxxxxxxxxxxxx"))

    def test_non_placeholder_external_identifier_is_rejected(self) -> None:
        identifier = "ou_" + "0123456789abcdef"
        self.assertTrue(has_real_external_identifier(identifier))

    def test_environment_file_names_are_rejected_except_examples(self) -> None:
        self.assertTrue(is_forbidden_sensitive_name("agent-gateway.env"))
        self.assertTrue(is_forbidden_sensitive_name("agent-gateway.env.local"))
        self.assertFalse(is_forbidden_sensitive_name("agent-gateway.env.example"))
        self.assertFalse(is_forbidden_sensitive_name("stack.env.example"))
        self.assertFalse(is_forbidden_sensitive_name("postgres.env.example"))

    def test_only_current_markdown_paths_are_allowed(self) -> None:
        self.assertTrue(is_current_markdown_path("docs/REQUIREMENTS.md"))
        self.assertTrue(is_current_markdown_path("docs/CORE_INTERFACES.md"))
        self.assertTrue(is_current_markdown_path("docs/DATA_DICTIONARY.md"))
        self.assertTrue(is_current_markdown_path("docs/BACKUP_INVENTORY.md"))
        self.assertTrue(is_current_markdown_path("docs/HOST_REBOOT_ACCEPTANCE.md"))
        self.assertTrue(is_current_markdown_path("plans/post-mvp-cleanup-checklist.md"))
        self.assertTrue(is_current_markdown_path("plans/post-mvp-cleanup-plan.md"))
        self.assertTrue(
            is_current_markdown_path(
                "docs/CODEX_PROVIDER_TRANSPORT_TROUBLESHOOTING.md"
            )
        )
        self.assertTrue(is_current_markdown_path("execution/evidence/-1.2.md"))
        self.assertTrue(is_current_markdown_path("execution/evidence/0.1.md"))
        self.assertTrue(is_current_markdown_path("execution/evidence/5.1-blocker.md"))
        self.assertTrue(is_current_markdown_path("execution/evidence/cleanup/BL-1.md"))
        self.assertFalse(is_current_markdown_path("docs/unrelated.md"))
        self.assertFalse(is_current_markdown_path("execution/evidence/9.9.md"))
        self.assertFalse(is_current_markdown_path("execution/evidence/cleanup/UNKNOWN-1.md"))
        self.assertFalse(is_current_markdown_path("execution/evidence/1.md"))

    def test_current_deployment_templates_match_required_architecture(self) -> None:
        for relative in CONFIG_REQUIRED_SNIPPETS:
            text = (ROOT / relative).read_text(encoding="utf-8")
            self.assertEqual(configuration_errors(relative, text), [], relative)

    def test_test_gateway_does_not_require_feishu_credentials(self) -> None:
        text = (ROOT / "deploy/agent-gateway.env.example").read_text(encoding="utf-8")

        self.assertIn("FEISHU_CONNECTION_ENABLED=false", text)
        self.assertNotIn("FEISHU_APP_ID", text)
        self.assertNotIn("FEISHU_APP_SECRET", text)

    def test_compose_uses_host_cpu_quota_instead_of_cpus(self) -> None:
        text = (ROOT / "deploy/compose.example.yaml").read_text(encoding="utf-8")

        self.assertNotIn("cpus:", text)
        self.assertIn("mem_limit:", text)
        self.assertIn("pids_limit:", text)

    def test_test_and_production_postgres_paths_are_distinct(self) -> None:
        text = (ROOT / "deploy/inventory.example.toml").read_text(encoding="utf-8")

        self.assertIn('postgres_test = "/lv_home/ai-agent/postgres-test"', text)
        self.assertIn('postgres_production = "/lv_home/ai-agent/postgres"', text)

    def test_extra_compose_service_is_rejected(self) -> None:
        text = """services:
  agent-gateway:
  postgres:
  unrelated-service:
"""

        errors = configuration_errors("deploy/compose.example.yaml", text)

        self.assertTrue(any("service set mismatch" in error for error in errors))

    def test_extra_environment_key_is_rejected(self) -> None:
        relative = "deploy/agent-gateway.env.example"
        text = (ROOT / relative).read_text(encoding="utf-8")

        errors = configuration_errors(relative, text + "\nUNRELATED_SETTING=true\n")

        self.assertTrue(any("schema mismatch" in error for error in errors))

    def test_extra_toml_path_is_rejected(self) -> None:
        relative = "deploy/inventory.example.toml"
        text = (ROOT / relative).read_text(encoding="utf-8")

        errors = configuration_errors(relative, text + "\n[unrelated]\nenabled = true\n")

        self.assertTrue(any("schema mismatch" in error for error in errors))


class ComposeSummaryTests(unittest.TestCase):
    def test_summary_reports_structure_without_environment_values(self) -> None:
        configuration = {
            "name": "codex-cc-connect-test",
            "networks": {"control": {"internal": True}, "egress": {}},
            "services": {
                "postgres": {
                    "environment": {"POSTGRES_PASSWORD": "secret-value"},
                    "networks": {"control": None},
                    "volumes": [
                        {
                            "source": "/lv_home/ai-agent/postgres-test",
                            "target": "/var/lib/postgresql/data",
                            "read_only": False,
                        }
                    ],
                    "healthcheck": {"test": ["CMD", "check"]},
                },
                "agent-gateway": {
                    "environment": {"ZJUTVIS_API_KEY": "secret-value"},
                    "networks": {"control": None, "egress": None},
                    "ports": [
                        {
                            "host_ip": "127.0.0.1",
                            "published": "18080",
                            "target": 8080,
                        }
                    ],
                    "volumes": [],
                    "mem_limit": 34359738368,
                    "pids_limit": 2048,
                    "healthcheck": {"test": ["CMD", "check"]},
                },
            },
        }

        output = "\n".join(summary_lines(configuration))

        self.assertIn("project=codex-cc-connect-test", output)
        self.assertIn("control_internal=true", output)
        self.assertIn("postgres_ports=0", output)
        self.assertIn("gateway_cpus_present=false", output)
        self.assertNotIn("secret-value", output)
        self.assertNotIn("POSTGRES_PASSWORD", output)
        self.assertNotIn("ZJUTVIS_API_KEY", output)


class Stage0ProbeTests(unittest.TestCase):
    def test_probe_files_match_required_contract(self) -> None:
        for relative in PROBE_REQUIRED_SNIPPETS:
            text = (ROOT / relative).read_text(encoding="utf-8")
            self.assertEqual(probe_errors(relative, text), [], relative)

    def test_probe_containerfile_does_not_embed_runtime_configuration(self) -> None:
        text = (ROOT / "containers/stage0-probe.Containerfile").read_text(
            encoding="utf-8"
        )

        self.assertNotIn("FEISHU_APP_ID", text)
        self.assertNotIn("FEISHU_APP_SECRET", text)
        self.assertNotIn("ZJUTVIS_API_KEY", text)
        self.assertIn("ARG NODE_IMAGE=docker.io/library/node:22-bookworm-slim", text)
        self.assertIn("FROM ${NODE_IMAGE}", text)

    def test_prepare_script_does_not_start_compose(self) -> None:
        text = (ROOT / "scripts/prepare-stage0-artifacts.sh").read_text(
            encoding="utf-8"
        )

        self.assertIn("config -q", text)
        self.assertIn('find "$SCHOLARAIO_TARGET" -mindepth 1', text)
        self.assertIn("BLOCKED: PRELOAD_POSTGRES_IMAGE", text)
        self.assertIn("BLOCKED: PRELOAD_NODE_IMAGE", text)
        self.assertIn("podman build --pull=false", text)
        self.assertNotIn("podman pull", text)
        self.assertNotIn(" compose up", text)
        self.assertNotIn("npm install", text)
        self.assertNotIn("FEISHU_APP_SECRET", text)

    def test_stage0_validation_has_dry_run_and_safety_guards(self) -> None:
        text = (ROOT / "scripts/validate-stage0-compose.sh").read_text(
            encoding="utf-8"
        )

        self.assertIn("--dry-run", text)
        self.assertIn("--diagnose-network", text)
        self.assertIn("EXPECTED_PROJECT=codex-cc-connect-test", text)
        self.assertIn("EXPECTED_USER=aiagent", text)
        self.assertIn("DOCKER_HOST=unix://$PODMAN_SOCKET", text)
        self.assertIn("FEISHU_CONNECTION_ENABLED=false", text)
        self.assertIn("trap cleanup EXIT INT TERM", text)
        self.assertIn("compose down --remove-orphans", text)
        self.assertIn('podman network create --internal "$CONTROL_NETWORK"', text)
        self.assertIn("external: true", text)
        self.assertIn('config["cniVersion"] = "0.4.0"', text)
        self.assertIn('podman network inspect "$CONTROL_NETWORK"', text)
        self.assertIn('podman healthcheck run "$container_id"', text)
        self.assertNotIn(".State.Health", text)
        self.assertIn('if "dnsname" in control_plugins:', text)
        self.assertIn('if "dnsname" not in egress_plugins:', text)
        self.assertIn("FAIL Codex exec category=%s exit=%s", text)
        self.assertIn("rm -f /tmp/stage0-codex-exec.log", text)
        self.assertIn("PASS runtime mount access", text)
        self.assertIn("PASS restricted Codex provider config", text)
        self.assertIn("BLOCKED: CODEX_PROVIDER_PLACEHOLDER", text)
        self.assertIn("echo sandbox-runtime", text)
        self.assertNotIn("systemctl stop ai-agent.service", text)
        self.assertNotIn("systemctl restart ai-agent.service", text)


class Stage1GatewayTests(unittest.TestCase):
    def test_gateway_files_match_required_contract(self) -> None:
        for relative in GATEWAY_REQUIRED_SNIPPETS:
            text = (ROOT / relative).read_text(encoding="utf-8")
            self.assertEqual(gateway_errors(relative, text), [], relative)

    def test_gateway_image_is_offline_and_configuration_free(self) -> None:
        text = (ROOT / "containers/gateway.Containerfile").read_text(
            encoding="utf-8"
        )

        self.assertNotIn("apt-get", text)
        self.assertNotIn("npm install", text)
        self.assertNotIn("FEISHU_APP_SECRET", text)
        self.assertNotIn("ZJUTVIS_API_KEY", text)
        self.assertIn("FROM ${NODE_IMAGE}", text)

    def test_gateway_package_allows_only_locked_feishu_sdk_dependency(self) -> None:
        package = __import__("json").loads(
            (ROOT / "package.json").read_text(encoding="utf-8")
        )
        lock = __import__("json").loads(
            (ROOT / "package-lock.json").read_text(encoding="utf-8")
        )

        self.assertEqual(
            package.get("dependencies"),
            {"@larksuiteoapi/node-sdk": "^1.73.0"},
        )
        self.assertNotIn("devDependencies", package)
        self.assertEqual(package["engines"]["node"], ">=22")
        self.assertEqual(
            lock["packages"]["node_modules/@larksuiteoapi/node-sdk"]["version"],
            "1.73.0",
        )

    def test_initial_migration_contains_seven_domain_tables(self) -> None:
        text = (ROOT / "src/agent_gateway/persistence/migrations.mjs").read_text(
            encoding="utf-8"
        )
        tables = (
            "inbound_events",
            "users",
            "projects",
            "conversations",
            "jobs",
            "job_history",
            "outbox",
        )

        for table in tables:
            self.assertIn(f"CREATE TABLE {table}", text)
        self.assertEqual(text.count("CREATE TABLE "), 7)

    def test_project_resolver_enforces_workspace_contract(self) -> None:
        text = (ROOT / "src/agent_gateway/projects/projectResolver.mjs").read_text(
            encoding="utf-8"
        )

        self.assertIn('"papers.json"', text)
        self.assertIn('flag: "wx"', text)
        self.assertIn("SCHOLARAIO_WORKSPACE_DIR", text)
        self.assertIn("PROJECT_PATH_ESCAPE", text)

    def test_process_manager_uses_codex_app_server_contract(self) -> None:
        text = (
            ROOT / "src/agent_gateway/processes/conversationProcessManager.mjs"
        ).read_text(encoding="utf-8")

        self.assertIn('client.request("thread/start"', text)
        self.assertIn('client.request("thread/resume"', text)
        self.assertIn('session.client.request("turn/start"', text)
        self.assertIn('session.client.request("turn/interrupt"', text)
        self.assertIn("SCHOLARAIO_WORKSPACE_DIR", text)
        self.assertIn("ZJUTVIS_API_KEY", text)

    def test_codex_capability_contracts_cover_three_required_areas(self) -> None:
        text = (
            ROOT / "src/agent_gateway/contracts/codexCapabilities.mjs"
        ).read_text(encoding="utf-8")

        self.assertIn("CONTRACT_PAPER_RESULT", text)
        self.assertIn("CONTRACT_WEB_RESULT", text)
        self.assertIn("CONTRACT_FILE_CREATE_FAILED", text)
        self.assertIn("CONTRACT_FILE_MODIFY_FAILED", text)
        self.assertIn("CONTRACT_FILE_DELETE_FAILED", text)

    def test_stage1_contract_script_has_safe_modes(self) -> None:
        text = (ROOT / "scripts/validate-stage1-contracts.sh").read_text(
            encoding="utf-8"
        )

        self.assertIn("--dry-run", text)
        self.assertIn("--check", text)
        self.assertIn("--run", text)
        self.assertIn("BLOCKED: RUN_INSIDE_GATEWAY_CONTAINER", text)
        self.assertNotIn("sudo", text)


if __name__ == "__main__":
    unittest.main()
