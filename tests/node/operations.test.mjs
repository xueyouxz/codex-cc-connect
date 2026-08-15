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

test("compose wrappers default to the current user's rootless Podman socket", async () => {
  for (const file of ["scripts/stack.sh", "scripts/compose-pg-dump.sh", "scripts/compose-psql.sh", "scripts/compose-pg-restore.sh"]) {
    const content = await readFile(path.join(repositoryRoot, file), "utf8");
    assert.match(content, /XDG_RUNTIME_DIR=.*\/run\/user\/\$\(id -u\)/);
    assert.match(content, /DOCKER_HOST=.*podman\/podman\.sock/);
  }
});
