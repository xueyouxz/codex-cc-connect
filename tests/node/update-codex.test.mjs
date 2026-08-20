import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const updateScript = path.join(repositoryRoot, "scripts/update-codex.sh");
const candidateTestScript = path.join(
  repositoryRoot,
  "scripts/test-codex-update-candidate.sh",
);

async function executable(filePath, content) {
  await writeFile(filePath, content, "utf8");
  await chmod(filePath, 0o755);
}

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-update-test-"));
  const bin = path.join(root, "bin");
  const prefix = path.join(root, "codex-npm");
  const updates = path.join(root, "updates");
  const stackEnv = path.join(root, "stack.env");
  const composeFile = path.join(root, "compose.yaml");
  const composeLog = path.join(root, "compose.log");
  await mkdir(bin, { recursive: true });
  await mkdir(path.join(prefix, "bin"), { recursive: true });
  await executable(
    path.join(prefix, "bin/codex"),
    "#!/usr/bin/env bash\necho 'codex-cli 0.1.0'\n",
  );
  await writeFile(
    stackEnv,
    `COMPOSE_PROJECT_NAME=codex-update-test\nCODEX_NPM_ROOT=${prefix}\n`,
  );
  await writeFile(composeFile, "services: {}\n");
  await executable(
    path.join(bin, "npm"),
    `#!/usr/bin/env bash
set -euo pipefail
if [[ $1 == view ]]; then echo '"0.2.0"'; exit 0; fi
prefix=''
while (($#)); do
  if [[ $1 == --prefix ]]; then prefix=$2; shift 2; else shift; fi
done
mkdir -p "$prefix/bin"
cat >"$prefix/bin/codex" <<'EOF'
#!/usr/bin/env bash
echo 'codex-cli 0.2.0'
EOF
chmod +x "$prefix/bin/codex"
`,
  );
  await executable(
    path.join(bin, "compose"),
    `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >>"${composeLog}"
if [[ " $* " == *" exec "* ]]; then
  version=$("${prefix}/bin/codex" --version)
  if [[ -n \${FAIL_RUNNING_VERSION_FILE:-} && -f \$FAIL_RUNNING_VERSION_FILE && \$version == 'codex-cli 0.2.0' ]]; then
    exit 1
  fi
  printf '%s\\n' "\$version"
fi
`,
  );
  await executable(path.join(bin, "curl"), "#!/usr/bin/env bash\nexit 0\n");
  const contract = path.join(bin, "contract");
  await executable(
    contract,
    "#!/usr/bin/env bash\nset -euo pipefail\n[[ $CODEX_CANDIDATE_VERSION == 0.2.0 ]]\n[[ $($CODEX_CANDIDATE_BIN --version) == 'codex-cli 0.2.0' ]]\n",
  );
  return {
    root,
    prefix,
    updates,
    stackEnv,
    composeFile,
    composeLog,
    contract,
    environment: {
      ...process.env,
      NPM_BIN: path.join(bin, "npm"),
      COMPOSE_BIN: path.join(bin, "compose"),
      CURL_BIN: path.join(bin, "curl"),
      CODEX_NPM_PREFIX: prefix,
      CODEX_UPDATE_ROOT: updates,
      CODEX_UPDATE_TEST_COMMAND: contract,
      STACK_ENV: stackEnv,
      COMPOSE_FILE: composeFile,
      EXPECTED_COMPOSE_PROJECT: "codex-update-test",
      HEALTH_ATTEMPTS: "1",
      HEALTH_INTERVAL_SECONDS: "0",
    },
  };
}

async function run(arguments_, environment) {
  return execFileAsync("bash", [updateScript, ...arguments_], {
    cwd: repositoryRoot,
    env: environment,
  });
}

test("Codex update stages, tests, applies and rolls back a release", async () => {
  const state = await fixture();
  assert.match(
    (await run(["check", "latest"], state.environment)).stdout,
    /resolved_version=0\.2\.0/,
  );
  await run(["install", "latest"], state.environment);
  await run(["test", "latest"], state.environment);
  assert.match(
    await readFile(
      path.join(state.updates, "releases/0.2.0/.contract-passed"),
      "utf8",
    ),
    /checksum=/,
  );

  await run(["apply", "latest"], state.environment);
  assert.equal(
    (await execFileAsync(path.join(state.prefix, "bin/codex"))).stdout.trim(),
    "codex-cli 0.2.0",
  );
  assert.match(
    await readFile(path.join(state.updates, "current.env"), "utf8"),
    /PREVIOUS_VERSION=0\.1\.0/,
  );

  await run(["rollback"], state.environment);
  assert.equal(
    (await execFileAsync(path.join(state.prefix, "bin/codex"))).stdout.trim(),
    "codex-cli 0.1.0",
  );
  assert.match(await readFile(state.composeLog, "utf8"), /stop agent-gateway/);
  assert.match(
    await readFile(state.composeLog, "utf8"),
    /force-recreate agent-gateway/,
  );
});

test("Codex apply rejects candidates without a contract marker", async () => {
  const state = await fixture();
  await run(["install", "0.2.0"], state.environment);
  await assert.rejects(run(["apply", "0.2.0"], state.environment), (error) =>
    error.stderr.includes("CODEX_RELEASE_NOT_TESTED"),
  );
  assert.equal(
    (await execFileAsync(path.join(state.prefix, "bin/codex"))).stdout.trim(),
    "codex-cli 0.1.0",
  );
});

test("Codex apply automatically restores the previous prefix on verification failure", async () => {
  const state = await fixture();
  await run(["install", "0.2.0"], state.environment);
  await run(["test", "0.2.0"], state.environment);
  const failureMarker = path.join(state.root, "fail-running-version");
  await writeFile(failureMarker, "fail\n");
  await assert.rejects(
    run(["apply", "0.2.0"], {
      ...state.environment,
      FAIL_RUNNING_VERSION_FILE: failureMarker,
    }),
    (error) => error.stderr.includes("CODEX_APPLY_FAILED_ROLLED_BACK"),
  );
  assert.equal(
    (await execFileAsync(path.join(state.prefix, "bin/codex"))).stdout.trim(),
    "codex-cli 0.1.0",
  );
});

test("Codex test removes a stale marker when the contract fails", async () => {
  const state = await fixture();
  await run(["install", "0.2.0"], state.environment);
  const release = path.join(state.updates, "releases/0.2.0");
  await writeFile(path.join(release, ".contract-passed"), "stale\n");
  const failingContract = path.join(state.root, "failing-contract");
  await executable(failingContract, "#!/usr/bin/env bash\nexit 1\n");
  await assert.rejects(
    run(["test", "0.2.0"], {
      ...state.environment,
      CODEX_UPDATE_TEST_COMMAND: failingContract,
    }),
  );
  await assert.rejects(
    readFile(path.join(release, ".contract-passed"), "utf8"),
  );
});

test("Candidate runner rejects a FAIL line even when Compose returns zero", async () => {
  const state = await fixture();
  const candidate = path.join(state.root, "candidate");
  const gatewayEnv = path.join(state.root, "gateway.env");
  await mkdir(path.join(candidate, "bin"), { recursive: true });
  await executable(
    path.join(candidate, "bin/codex"),
    "#!/usr/bin/env bash\necho 'codex-cli 0.2.0'\n",
  );
  await writeFile(gatewayEnv, "FEISHU_CONNECTION_ENABLED=false\n");
  await writeFile(
    state.stackEnv,
    `COMPOSE_PROJECT_NAME=codex-update-test\nCODEX_NPM_ROOT=${state.prefix}\nGATEWAY_ENV_FILE=${gatewayEnv}\n`,
  );
  const falsePositiveCompose = path.join(state.root, "false-positive-compose");
  await executable(
    falsePositiveCompose,
    `#!/usr/bin/env bash
if [[ " $* " == *" /opt/codex/bin/codex "* ]]; then
  echo 'codex-cli 0.2.0'
else
  echo 'FAIL CONTRACT_CODEX_TURN_FAILED'
fi
exit 0
`,
  );
  await assert.rejects(
    execFileAsync("bash", [candidateTestScript], {
      cwd: repositoryRoot,
      env: {
        ...process.env,
        CODEX_CANDIDATE_PREFIX: candidate,
        CODEX_CANDIDATE_VERSION: "0.2.0",
        STACK_ENV: state.stackEnv,
        COMPOSE_FILE: state.composeFile,
        EXPECTED_COMPOSE_PROJECT: "codex-update-test",
        COMPOSE_BIN: falsePositiveCompose,
        CONTRACT_PROJECT_ROOT: "/srv/scholaraio/projects/user/project",
        SCHOLARAIO_WORKSPACE_DIR: "/srv/scholaraio/projects/user",
        CONTRACT_PAPER_QUERY: "paper",
        CONTRACT_WEB_QUERY: "web",
      },
    }),
    (error) => error.stderr.includes("CODEX_CANDIDATE_CONTRACT_FAILED"),
  );
});

test("Candidate runner can reuse the running Gateway network namespace", async () => {
  const state = await fixture();
  const candidate = path.join(state.root, "candidate-running");
  const gatewayEnv = path.join(state.root, "gateway-running.env");
  await mkdir(path.join(candidate, "bin"), { recursive: true });
  await executable(
    path.join(candidate, "bin/codex"),
    "#!/usr/bin/env bash\necho 'codex-cli 0.2.0'\n",
  );
  await writeFile(gatewayEnv, "FEISHU_CONNECTION_ENABLED=false\n");
  await writeFile(
    state.stackEnv,
    `COMPOSE_PROJECT_NAME=codex-update-test\nCODEX_NPM_ROOT=${state.prefix}\nGATEWAY_ENV_FILE=${gatewayEnv}\n`,
  );
  const runningCompose = path.join(state.root, "running-compose");
  await executable(
    runningCompose,
    '#!/usr/bin/env bash\n[[ " $* " == *" ps -q agent-gateway "* ]] && echo gateway-container\n',
  );
  const podman = path.join(state.root, "podman");
  await executable(
    podman,
    `#!/usr/bin/env bash
if [[ $1 == inspect ]]; then echo running; exit 0; fi
if [[ $1 == cp ]]; then exit 0; fi
if [[ $1 == exec && " $* " == *" /tmp/codex-update-candidate-0.2.0/bin/codex --version "* ]]; then
  echo 'codex-cli 0.2.0'
  exit 0
fi
if [[ $1 == exec && " $* " == *" node /app/tests/acceptance/run.mjs "* ]]; then
  printf '%s\\n' 'PASS paper_search' 'PASS web_search' 'PASS project_file_create_modify_delete'
  exit 0
fi
exit 0
`,
  );
  const result = await execFileAsync("bash", [candidateTestScript], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      CODEX_CANDIDATE_PREFIX: candidate,
      CODEX_CANDIDATE_VERSION: "0.2.0",
      CODEX_CANDIDATE_EXECUTION_MODE: "running-gateway",
      STACK_ENV: state.stackEnv,
      COMPOSE_FILE: state.composeFile,
      EXPECTED_COMPOSE_PROJECT: "codex-update-test",
      COMPOSE_BIN: runningCompose,
      PODMAN_BIN: podman,
      CONTRACT_PROJECT_ROOT: "/srv/scholaraio/projects/user/project",
      SCHOLARAIO_WORKSPACE_DIR: "/srv/scholaraio/projects/user",
      CONTRACT_PAPER_QUERY: "paper",
      CONTRACT_WEB_QUERY: "web",
    },
  });
  assert.match(result.stdout, /PASS codex_candidate_contract version=0\.2\.0/);
});
