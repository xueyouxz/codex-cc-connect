import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");

async function fixture(context) {
  const root = await mkdtemp(path.join(os.tmpdir(), "operations-test-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const gatewayEnv = path.join(root, "gateway.env");
  const stackEnv = path.join(root, "stack.env");
  const composeFile = path.join(root, "compose.yaml");
  const fakeDocker = path.join(root, "docker");
  const fakeCurl = path.join(root, "curl");
  await writeFile(gatewayEnv, "FEISHU_CONNECTION_ENABLED=false\n");
  await writeFile(stackEnv, `COMPOSE_PROJECT_NAME=operations-test\nGATEWAY_ENV_FILE=${gatewayEnv}\n`);
  await writeFile(composeFile, "services: {}\n");
  await writeFile(fakeDocker, "#!/usr/bin/env bash\nif [[ $* == *' exec '* ]]; then printf 'fixture-dump'; fi\n");
  await writeFile(fakeCurl, "#!/usr/bin/env bash\nexit 0\n");
  await chmod(fakeDocker, 0o755);
  await chmod(fakeCurl, 0o755);
  return { root, gatewayEnv, stackEnv, composeFile, fakeDocker, fakeCurl };
}

test("stack wrapper validates exact project and disabled Feishu mode", async (context) => {
  const files = await fixture(context);
  const result = spawnSync("bash", ["scripts/stack.sh", "--check", "status"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      STACK_ENV: files.stackEnv,
      COMPOSE_FILE: files.composeFile,
      EXPECTED_COMPOSE_PROJECT: "operations-test",
      EXPECTED_FEISHU_CONNECTION_ENABLED: "false",
      GATEWAY_HEALTH_URL: "http://127.0.0.1:18080",
      COMPOSE_BIN: files.fakeDocker,
      CURL_BIN: files.fakeCurl,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS stack_check/);
});

test("stack wrapper rejects non-loopback health endpoints", async (context) => {
  const files = await fixture(context);
  const result = spawnSync("bash", ["scripts/stack.sh", "--check", "health"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      STACK_ENV: files.stackEnv,
      COMPOSE_FILE: files.composeFile,
      EXPECTED_COMPOSE_PROJECT: "operations-test",
      GATEWAY_HEALTH_URL: "http://0.0.0.0:18080",
      COMPOSE_BIN: files.fakeDocker,
      CURL_BIN: files.fakeCurl,
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GATEWAY_HEALTH_URL_NOT_LOOPBACK/);
});

test("compose pg dump writes through a temporary host file", async (context) => {
  const files = await fixture(context);
  const output = path.join(files.root, "postgres.dump");
  const result = spawnSync("bash", ["scripts/compose-pg-dump.sh", "--format=custom", `--file=${output}`], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      STACK_ENV: files.stackEnv,
      COMPOSE_FILE: files.composeFile,
      EXPECTED_COMPOSE_PROJECT: "operations-test",
      COMPOSE_BIN: files.fakeDocker,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(output, "utf8"), "fixture-dump");
});

test("compose pg dump streams stdout instead of creating a dash file", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/compose-pg-dump.sh"), "utf8");
  assert.doesNotMatch(content, /pg_dump[^\n]*--file=-/);
  assert.match(content, /rm -f -- "\$PGDATA\/-"/);
});

test("compose pg restore reads stdin without treating dash as a file", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/compose-pg-restore.sh"), "utf8");
  assert.match(content, /pg_restore --exit-on-error/);
  assert.match(content, /<"\$backup_file"/);
  assert.doesNotMatch(content, /pg_restore[^\n]*\s-['"]?\s*</);
});

test("compose restore wrappers reject unscoped database names", async (context) => {
  const files = await fixture(context);
  const result = spawnSync("bash", ["scripts/compose-psql.sh", "--command=SELECT 1"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      STACK_ENV: files.stackEnv,
      COMPOSE_FILE: files.composeFile,
      EXPECTED_COMPOSE_PROJECT: "operations-test",
      RESTORE_DATABASE_NAME: "postgres",
      COMPOSE_BIN: files.fakeDocker,
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RESTORE_DATABASE_NAME_INVALID/);
});

test("operations templates contain no credential values", async () => {
  const files = [
    "deploy/operations.env.example",
    "deploy/systemd/agent-gateway-compose.service",
    "deploy/systemd/agent-gateway-health.service",
    "deploy/systemd/agent-gateway-backup.service",
  ];
  for (const file of files) {
    const content = await readFile(path.join(repositoryRoot, file), "utf8");
    assert.doesNotMatch(content, /(?:SECRET|TOKEN|API_KEY|PASSWORD)=\S+/);
  }
});

test("Codex wrapper loads the provider credential from a restricted file", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-provider-test-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const providerEnv = path.join(root, "provider.env");
  const fakeCodex = path.join(root, "codex");
  await writeFile(providerEnv, "ZJUTVIS_API_KEY=<REDACTED>\n");
  await chmod(providerEnv, 0o640);
  await writeFile(fakeCodex, "#!/usr/bin/env bash\n[[ \${ZJUTVIS_API_KEY:-} == '<REDACTED>' ]]\nprintf 'codex-wrapper-ok'\n");
  await chmod(fakeCodex, 0o755);

  const result = spawnSync("bash", ["scripts/codex-with-provider.sh", "--version"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      PROVIDER_ENV_FILE: providerEnv,
      CODEX_REAL_BIN: fakeCodex,
      ZJUTVIS_API_KEY: "<OLD_REDACTED>"
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "codex-wrapper-ok");
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /REDACTED/);
});

test("Codex wrapper rejects writable or incomplete provider files", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-provider-invalid-test-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const providerEnv = path.join(root, "provider.env");
  const fakeCodex = path.join(root, "codex");
  await writeFile(fakeCodex, "#!/usr/bin/env bash\nexit 0\n");
  await chmod(fakeCodex, 0o755);
  await writeFile(providerEnv, "ZJUTVIS_API_KEY=<REDACTED>\n");
  await chmod(providerEnv, 0o660);

  const writableResult = spawnSync("bash", ["scripts/codex-with-provider.sh"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: { PATH: process.env.PATH, PROVIDER_ENV_FILE: providerEnv, CODEX_REAL_BIN: fakeCodex },
  });
  assert.notEqual(writableResult.status, 0);
  assert.match(writableResult.stderr, /CODEX_PROVIDER_ENV_FILE_PERMISSIONS_INVALID/);

  await writeFile(providerEnv, "OTHER_KEY=value\n");
  await chmod(providerEnv, 0o640);
  const missingResult = spawnSync("bash", ["scripts/codex-with-provider.sh"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: { PATH: process.env.PATH, PROVIDER_ENV_FILE: providerEnv, CODEX_REAL_BIN: fakeCodex },
  });
  assert.notEqual(missingResult.status, 0);
  assert.match(missingResult.stderr, /CODEX_PROVIDER_CREDENTIAL_INVALID/);
});

test("provider persistence installer exposes safe check and plan modes", () => {
  const environment = {
    PATH: process.env.PATH,
    EXPECTED_OPERATOR: os.userInfo().username,
  };
  const checkResult = spawnSync("bash", ["scripts/install-provider-persistence.sh", "--check"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: environment,
  });
  assert.equal(checkResult.status, 0, checkResult.stderr);
  assert.match(checkResult.stdout, /PASS provider_persistence_check/);

  const planResult = spawnSync("bash", ["scripts/install-provider-persistence.sh", "--plan"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: environment,
  });
  assert.equal(planResult.status, 0, planResult.stderr);
  assert.match(planResult.stdout, /provider_env=\/etc\/agent-gateway\/provider\.env/);
  assert.match(planResult.stdout, /production_consumer_action=none/);
  assert.doesNotMatch(`${planResult.stdout}${planResult.stderr}`, /ZJUTVIS_API_KEY=/);
});

test("provider persistence validation exposes safe check and plan modes", () => {
  const environment = {
    PATH: process.env.PATH,
    EXPECTED_OPERATOR: os.userInfo().username,
  };
  const checkResult = spawnSync("bash", ["scripts/validate-provider-persistence.sh", "--check"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: environment,
  });
  assert.equal(checkResult.status, 0, checkResult.stderr);
  assert.match(checkResult.stdout, /PASS provider_persistence_validation_check/);

  const planResult = spawnSync("bash", ["scripts/validate-provider-persistence.sh", "--plan"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: environment,
  });
  assert.equal(planResult.status, 0, planResult.stderr);
  assert.match(planResult.stdout, /compose_project=codex-cc-connect-test/);
  assert.match(planResult.stdout, /production_consumer_action=none/);
  assert.match(planResult.stdout, /feishu_connection_expected=false/);
  assert.doesNotMatch(`${planResult.stdout}${planResult.stderr}`, /ZJUTVIS_API_KEY=/);
});

test("stage 5 Provider diagnostic changes cwd before aiagent commands", async () => {
  const content = await readFile(
    path.join(repositoryRoot, "scripts/diagnose-stage5-provider.sh"),
    "utf8",
  );
  const aiagentCommands = content.match(/sudo -u aiagent/g) ?? [];
  const temporaryDirectories = content.match(/cd \/tmp/g) ?? [];
  assert.equal(aiagentCommands.length, 2);
  assert.equal(temporaryDirectories.length, aiagentCommands.length);
  assert.match(content, /\(\n  cd \/tmp\n  sudo -u aiagent env[\s\S]*podman exec -i/);
  assert.match(content, /path\.join\(codexHome, "config\.toml"\)/);
  assert.doesNotMatch(content, /readFileSync\("\/etc\/agent-gateway\/codex\.toml"/);
});

test("Podman Netavark install pins versions and protects production consumer", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/install-podman-netavark.sh"), "utf8");
  assert.match(content, /--check\|--plan\|--run/);
  assert.match(content, /PODMAN_VERSION=4:4\.6\.2/);
  assert.match(content, /NETAVARK_VERSION=1\.3\.0/);
  assert.match(content, /AARDVARK_VERSION=1\.6\.0/);
  assert.match(content, /SOURCE_FINGERPRINT=2472D6D0D2F66AF87ABA8DA34D64390375060AA4/);
  assert.match(content, /network_backend = \"netavark\"/);
  assert.match(content, /production_consumer_action=none/);
  assert.match(content, /host_reboot_action=none/);
  assert.doesNotMatch(content, /systemctl (?:stop|restart) ai-agent\.service/);
});

test("Podman Netavark validation covers the production network contract", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/validate-podman-netavark.sh"), "utf8");
  assert.match(content, /PROJECT=codex-cc-connect-netavark/);
  assert.match(content, /\.Host\.NetworkBackend/);
  assert.match(content, /service_dns=ok/);
  assert.match(content, /postgres_external_route=none/);
  assert.match(content, /postgres_host_port=none/);
  assert.match(content, /PASS podman_netavark_stack_restart/);
  assert.match(content, /PASS podman_netavark_exact_cleanup/);
  assert.match(content, /FEISHU_CONNECTION_ENABLED=false/);
  assert.doesNotMatch(content, /systemctl (?:stop|restart) ai-agent\.service/);
});

test("stage acceptance rebuild uses Netavark instead of CNI route workarounds", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/rebuild-stage2-test-stack.sh"), "utf8");
  assert.match(content, /NetworkBackend.*netavark/);
  assert.match(content, /DATABASE_HOST=postgres/);
  assert.match(content, /printf '\{\}\\n' >"\$OVERRIDE"/);
  assert.match(content, /dns_enabled/);
  assert.doesNotMatch(content, /route replace default/);
  assert.doesNotMatch(content, /external: true/);
});

test("stage restore resume cleans only the fixed disposable restore root", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/resume-stage4-7-restore.sh"), "utf8");
  assert.match(content, /stage=partial_restore_cleanup/);
  assert.match(content, /test "\$RESTORE_ROOT" = \/lv_home\/ai-agent\/restore-stage4-acceptance/);
  assert.match(content, /rm -rf --one-file-system "\$RESTORE_ROOT"/);
  assert.doesNotMatch(content, /rm -rf[^\n]*scholaraio\/projects/);
});

test("stage 5 acceptance resume skips completed backup restore", async () => {
  const content = await readFile(path.join(repositoryRoot, "scripts/resume-stage5-3-acceptance.sh"), "utf8");
  assert.match(content, /accept-stage3\.sh --run/);
  assert.match(content, /PASS stage5_3_preproduction_acceptance/);
  assert.match(content, /MAX_QUEUED_JOBS=20/);
  assert.match(content, /TEST_DELIVERY_RETRY_SECONDS=5/);
  assert.doesNotMatch(content, /restore-stage3\.sh/);
  assert.doesNotMatch(content, /systemctl (?:stop|restart) ai-agent\.service/);
});

test("stage 5 production scripts separate preparation, cutover and rollback", async () => {
  const prepare = await readFile(
    path.join(repositoryRoot, "scripts/prepare-stage5-production.sh"),
    "utf8",
  );
  const cutover = await readFile(
    path.join(repositoryRoot, "scripts/cutover-stage5-production.sh"),
    "utf8",
  );

  assert.match(prepare, /production_consumer_action=none/);
  assert.match(prepare, /production_feishu_connection_action=none/);
  assert.match(prepare, /FEISHU_CONNECTION_ENABLED=true/);
  assert.match(prepare, /podman build --pull=false/);
  assert.doesNotMatch(prepare, /systemctl stop ai-agent\.service/);

  assert.doesNotMatch(cutover, /HOST_REBOOT_ACCEPTED=true/);
  assert.match(cutover, /host_reboot_acceptance=deferred to project closeout task 6\.5/);
  assert.match(cutover, /systemctl stop ai-agent\.service/);
  assert.match(cutover, /systemctl disable ai-agent\.service/);
  assert.match(cutover, /systemctl enable agent-gateway-compose\.service/);
  assert.match(cutover, /systemctl start agent-gateway-compose\.service/);
  assert.match(cutover, /systemctl stop agent-gateway-compose\.service/);
  assert.match(cutover, /systemctl disable agent-gateway-compose\.service/);
  assert.match(cutover, /systemctl enable ai-agent\.service/);
  assert.match(cutover, /systemctl start ai-agent\.service/);
  assert.match(cutover, /CONSUMER_OVERLAP_DETECTED/);
});

test("stage 6 reboot acceptance fixes boot ownership before reboot", async () => {
  const content = await readFile(
    path.join(repositoryRoot, "scripts/accept-stage6-host-reboot.sh"),
    "utf8",
  );
  assert.match(content, /--check\|--plan\|--run pre\|post/);
  assert.match(content, /systemctl disable "\$OLD_CONSUMER"/);
  assert.match(content, /systemctl enable "\$NEW_CONSUMER"/);
  assert.match(content, /systemctl enable --now "\$HEALTH_TIMER" "\$BACKUP_TIMER"/);
  assert.match(content, /AIAGENT_LINGER_NOT_ENABLED/);
  assert.match(content, /PODMAN_SOCKET_NOT_ENABLED/);
  assert.match(content, /sudo test -S \/run\/user\/1036\/podman\/podman\.sock/);
  assert.match(content, /ACTIVE_JOBS_MUST_BE_ZERO/);
  assert.match(content, /FROM outbox GROUP BY status/);
  assert.match(content, /systemctl start agent-gateway-backup\.service/);
  assert.match(content, /sha256sum --check SHA256SUMS/);
  assert.match(content, /NEXT sudo systemctl reboot/);
  assert.match(content, /real_feishu_smoke=\/status and one read-only Codex task/);
  assert.doesNotMatch(content, /^\s*sudo systemctl reboot\s*$/m);
});

test("stage 5 Gateway hotfix rebuild preserves credentials and database", async () => {
  const content = await readFile(
    path.join(repositoryRoot, "scripts/rebuild-stage5-production-gateway.sh"),
    "utf8",
  );
  assert.match(content, /credential_action=none/);
  assert.match(content, /database_action=none/);
  assert.match(content, /--no-deps --force-recreate agent-gateway/);
  assert.match(content, /stack_backup=\$STACK_ENV\.hotfix-/);
  assert.match(content, /stage5_gateway_hotfix_prepared/);
  assert.match(content, /CONSUMER_OVERLAP_DETECTED/);
  assert.doesNotMatch(content, /FEISHU_APP_SECRET:/);
  assert.doesNotMatch(content, /POSTGRES_PASSWORD=/);
  assert.doesNotMatch(content, /systemctl stop ai-agent\.service/);
  assert.match(content, /find "\$ROOT\/src\/agent_gateway" -type f/);
});

test("stage 5 Codex config fix rejects placeholder without rotating credentials", async () => {
  const content = await readFile(
    path.join(repositoryRoot, "scripts/fix-stage5-production-codex-config.sh"),
    "utf8",
  );
  assert.match(content, /model_state=placeholder/);
  assert.match(content, /CODEX_MODEL_PLACEHOLDER_REJECTED/);
  assert.match(content, /credential_action=none/);
  assert.match(content, /--no-deps --force-recreate agent-gateway/);
  assert.doesNotMatch(content, /FEISHU_APP_SECRET:/);
  assert.doesNotMatch(content, /POSTGRES_PASSWORD=/);
});

test("stage 5 production preparation renders an approved Codex model", async () => {
  const content = await readFile(
    path.join(repositoryRoot, "scripts/prepare-stage5-production.sh"),
    "utf8",
  );
  assert.match(content, /CODEX_MODEL \[gpt-5\.6-terra\]/);
  assert.match(content, /CODEX_MODEL_PLACEHOLDER_REJECTED/);
  assert.doesNotMatch(content, /install[^\n]*codex-config\.example\.toml[^\n]*codex\.toml/);
});

test("compose wrappers default to the current user's rootless Podman socket", async () => {
  for (const file of ["scripts/stack.sh", "scripts/compose-pg-dump.sh", "scripts/compose-psql.sh", "scripts/compose-pg-restore.sh"]) {
    const content = await readFile(path.join(repositoryRoot, file), "utf8");
    assert.match(content, /XDG_RUNTIME_DIR=.*\/run\/user\/\$\(id -u\)/);
    assert.match(content, /DOCKER_HOST=.*podman\/podman\.sock/);
  }
});
