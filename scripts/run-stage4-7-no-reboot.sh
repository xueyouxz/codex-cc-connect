#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

REPO=/home/zhangxueyou/codex-cc-connect
STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
COMPOSE_OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
PROJECT=codex-cc-connect-test
LIBEXEC=/usr/local/libexec/agent-gateway-stage4-test
OPERATIONS_ENV=/etc/agent-gateway/operations-stage4-test.env
UNIT_PREFIX=agent-gateway-stage4-test
RESTORE_DATABASE_NAME=stage4_restore_acceptance
RESTORE_ROOT=/lv_home/ai-agent/restore-stage4-acceptance
LOG_ROOT=/lv_home/ai-agent/logs

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

stack_value() {
  local key=$1
  sudo sed -n "s/^${key}=//p" "$STACK_ENV" | tail -n 1
}

compose_as_aiagent() {
  local script=$1
  sudo -u aiagent /bin/bash -c 'cd /tmp && export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 DOCKER_HOST=unix:///run/user/1036/podman/podman.sock && exec /bin/bash "$1"' bash "$script"
}

if [[ $(id -un) != zhangxueyou ]]; then fail MAINTAINER_IDENTITY_REQUIRED; fi
cd "$REPO"
if [[ $mode == --run ]]; then sudo -v; else sudo -n true 2>/dev/null || fail SUDO_TIMESTAMP_REQUIRED; fi

[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_NOT_ACTIVE
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_NOT_ENABLED
production_restarts_before=$(systemctl show ai-agent.service -p NRestarts --value)

[[ $(stack_value COMPOSE_PROJECT_NAME) == "$PROJECT" ]] || fail COMPOSE_PROJECT_MISMATCH
[[ $(stack_value POSTGRES_DATA_ROOT) == /lv_home/ai-agent/postgres-test ]] || fail POSTGRES_TEST_ROOT_MISMATCH
[[ $(stack_value GATEWAY_HEALTH_PORT) == 18080 ]] || fail TEST_GATEWAY_PORT_MISMATCH
[[ $(stack_value MAX_CONCURRENT_CODEX_PROCESSES) == 2 ]] || fail CODEX_PROCESS_LIMIT_NOT_APPROVED
[[ $(stack_value MAX_QUEUED_JOBS) == 20 ]] || fail QUEUE_LIMIT_NOT_APPROVED
gateway_env=$(stack_value GATEWAY_ENV_FILE)
[[ $(sudo sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$gateway_env" | tail -n 1) == false ]] || fail TEST_FEISHU_CONNECTION_ENABLED
for file in "$COMPOSE_FILE" "$COMPOSE_OVERRIDE"; do sudo test -r "$file" || fail REQUIRED_COMPOSE_FILE_UNAVAILABLE; done

printf '%s\n' 'PASS stage4_7_preflight'
if [[ $mode == --check ]]; then exit 0; fi
if [[ $mode == --plan ]]; then
  cat <<EOF
target_project=$PROJECT
approved_process_limit=2
approved_queue_limit=20
install_root=$LIBEXEC
operations_env=$OPERATIONS_ENV
unit_prefix=$UNIT_PREFIX
restore_database=$RESTORE_DATABASE_NAME
restore_root=$RESTORE_ROOT
host_reboot=false
production_consumer_action=none
EOF
  exit 0
fi

scholaraio_root=$(stack_value SCHOLARAIO_ROOT)
codex_home=$(stack_value CODEX_HOME_ROOT)
codex_npm=$(stack_value CODEX_NPM_ROOT)

printf '%s\n' 'stage=install_test_operations'
sudo install -d -o root -g aiagent -m 0750 "$LIBEXEC"
sudo install -o root -g aiagent -m 0750 \
  scripts/stack.sh scripts/compose-pg-dump.sh scripts/compose-psql.sh scripts/compose-pg-restore.sh \
  scripts/backup-stage3.sh scripts/restore-stage3.sh scripts/update-codex.sh "$LIBEXEC/"
operations_tmp=$(mktemp /tmp/stage4-operations.XXXXXX)
cat >"$operations_tmp" <<EOF
STACK_ENV=$STACK_ENV
COMPOSE_FILE=$COMPOSE_FILE
COMPOSE_OVERRIDE=$COMPOSE_OVERRIDE
EXPECTED_COMPOSE_PROJECT=$PROJECT
EXPECTED_FEISHU_CONNECTION_ENABLED=false
GATEWAY_HEALTH_URL=http://127.0.0.1:18080
COMPOSE_BIN=/usr/bin/docker
CURL_BIN=/usr/bin/curl
BACKUP_ROOT=/lv_home/ai-agent/backups
SCHOLARAIO_ROOT=$scholaraio_root
CODEX_HOME=$codex_home
CODEX_NPM_PREFIX=$codex_npm
CONFIG_ROOT=/etc/agent-gateway
PGHOST=compose-internal
PGDATABASE=compose-internal
PGUSER=compose-internal
PG_DUMP_BIN=$LIBEXEC/compose-pg-dump.sh
PSQL_BIN=$LIBEXEC/compose-psql.sh
PG_RESTORE_BIN=$LIBEXEC/compose-pg-restore.sh
RETENTION_DAYS=14
EOF
sudo install -o root -g aiagent -m 0640 "$operations_tmp" "$OPERATIONS_ENV"
rm -f "$operations_tmp"
sudo install -d -o aiagent -g aiagent -m 0750 "$LOG_ROOT"

unit_tmp=$(mktemp -d /tmp/stage4-units.XXXXXX)
trap 'rm -rf "$unit_tmp"' EXIT
sed -e "s#/usr/local/libexec/agent-gateway#$LIBEXEC#g" -e "s#/etc/agent-gateway/operations.env#$OPERATIONS_ENV#g" deploy/systemd/agent-gateway-compose.service >"$unit_tmp/$UNIT_PREFIX-compose.service"
sed -e "s/agent-gateway-compose.service/$UNIT_PREFIX-compose.service/g" -e "s#/usr/local/libexec/agent-gateway#$LIBEXEC#g" -e "s#/etc/agent-gateway/operations.env#$OPERATIONS_ENV#g" deploy/systemd/agent-gateway-health.service >"$unit_tmp/$UNIT_PREFIX-health.service"
cp deploy/systemd/agent-gateway-health.timer "$unit_tmp/$UNIT_PREFIX-health.timer"
sed -e "s/agent-gateway-compose.service/$UNIT_PREFIX-compose.service/g" -e "s#/usr/local/libexec/agent-gateway#$LIBEXEC#g" -e "s#/etc/agent-gateway/operations.env#$OPERATIONS_ENV#g" deploy/systemd/agent-gateway-backup.service >"$unit_tmp/$UNIT_PREFIX-backup.service"
cp deploy/systemd/agent-gateway-backup.timer "$unit_tmp/$UNIT_PREFIX-backup.timer"
sudo install -o root -g root -m 0644 "$unit_tmp"/* /etc/systemd/system/
sudo install -o root -g root -m 0644 deploy/logrotate/agent-gateway /etc/logrotate.d/agent-gateway-stage4-test
sudo systemctl daemon-reload
sudo systemd-analyze verify "$unit_tmp"/*.service "$unit_tmp"/*.timer
sudo logrotate --debug --state /tmp/stage4-logrotate.state /etc/logrotate.d/agent-gateway-stage4-test >/tmp/stage4-logrotate-debug.log 2>&1

printf '%s\n' 'stage=netavark_test_stack_migration'
bash scripts/rebuild-stage2-test-stack.sh --run

printf '%s\n' 'stage=systemd_health_probe'
sudo systemctl start "$UNIT_PREFIX-health.service"
[[ $(sudo systemctl show "$UNIT_PREFIX-health.service" -p Result --value) == success ]] || fail SYSTEMD_HEALTH_PROBE_FAILED

printf '%s\n' 'stage=codex_update_failure'
codex_before=$(sudo -u aiagent "$codex_npm/bin/codex" --version)
candidate_failure_log=/tmp/stage4-codex-update-failure.log
if sudo -u aiagent /bin/bash -c 'cd /tmp; set -a; . "$1"; set +a; export CODEX_NPM_PREFIX="$2" CODEX_UPDATE_ROOT=/lv_home/ai-agent/codex-updates-test; exec "$3/update-codex.sh" apply 99.99.99' bash "$OPERATIONS_ENV" "$codex_npm" "$LIBEXEC" >"$candidate_failure_log" 2>&1; then
  fail CODEX_UPDATE_FAILURE_DRILL_DID_NOT_FAIL
fi
codex_after=$(sudo -u aiagent "$codex_npm/bin/codex" --version)
[[ $codex_before == "$codex_after" ]] || fail CODEX_VERSION_CHANGED_AFTER_FAILED_UPDATE
printf '%s\n' 'PASS codex_update_failure_preserved_version'

printf '%s\n' 'stage=disk_failure'
if sudo -u aiagent /bin/bash -c 'cd /tmp; set -a; . "$1"; set +a; export BACKUP_ROOT=/proc/agent-gateway-stage4-disk-failure; exec "$2/backup-stage3.sh" --run' bash "$OPERATIONS_ENV" "$LIBEXEC" >/tmp/stage4-disk-failure.log 2>&1; then
  fail DISK_FAILURE_DRILL_DID_NOT_FAIL
fi
printf '%s\n' 'PASS disk_failure_nonzero'

printf '%s\n' 'stage=scheduled_backup'
backup_before=$(sudo find /lv_home/ai-agent/backups -mindepth 1 -maxdepth 1 -type d -name 'gateway-*' -printf '%f\n' | sort | tail -n 1)
sudo systemctl start "$UNIT_PREFIX-backup.service"
[[ $(sudo systemctl show "$UNIT_PREFIX-backup.service" -p Result --value) == success ]] || fail SYSTEMD_BACKUP_FAILED
backup_after=$(sudo find /lv_home/ai-agent/backups -mindepth 1 -maxdepth 1 -type d -name 'gateway-*' -printf '%f\n' | sort | tail -n 1)
[[ -n $backup_after && $backup_after != "$backup_before" ]] || fail NEW_BACKUP_NOT_FOUND
backup_dir=/lv_home/ai-agent/backups/$backup_after
sudo -u aiagent /bin/bash -c 'cd "$1" && sha256sum --check SHA256SUMS >/dev/null' bash "$backup_dir"
printf 'PASS scheduled_backup id=%s\n' "$backup_after"

printf '%s\n' 'stage=empty_restore'
database_script=$(mktemp /tmp/stage4-create-restore-db.XXXXXX)
cat >"$database_script" <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
/usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$COMPOSE_OVERRIDE" exec -T postgres sh -c 'psql --username="\$POSTGRES_USER" --dbname=postgres --command="DROP DATABASE IF EXISTS $RESTORE_DATABASE_NAME" && psql --username="\$POSTGRES_USER" --dbname=postgres --command="CREATE DATABASE $RESTORE_DATABASE_NAME"'
EOF
sudo chown aiagent:aiagent "$database_script"
sudo chmod 0700 "$database_script"
compose_as_aiagent "$database_script"
sudo rm -f "$database_script"
if sudo test -e "$RESTORE_ROOT"; then
  sudo test -d "$RESTORE_ROOT" || fail RESTORE_ROOT_NOT_DIRECTORY
  [[ $(sudo stat -c '%U:%G' "$RESTORE_ROOT") == aiagent:aiagent ]] || fail RESTORE_ROOT_OWNER_MISMATCH
  [[ -z $(sudo find "$RESTORE_ROOT" -mindepth 1 -maxdepth 1 -print -quit) ]] || fail RESTORE_ROOT_NOT_EMPTY
else
  sudo install -d -o aiagent -g aiagent -m 0750 "$RESTORE_ROOT"
fi
sudo -u aiagent /bin/bash -c 'cd /tmp; set -a; . "$1"; set +a; export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/$(id -u) DOCKER_HOST=unix:///run/user/$(id -u)/podman/podman.sock BACKUP_DIR="$2" RESTORE_DATABASE_NAME="$3" RESTORE_SCHOLARAIO_ROOT="$4/scholaraio" RESTORE_CODEX_HOME="$4/codex-home" RESTORE_CODEX_NPM_PREFIX="$4/codex-npm" RESTORE_CONFIG_ROOT="$4/agent-gateway" PGDATABASE="$3"; exec "$5/restore-stage3.sh" --run' bash "$OPERATIONS_ENV" "$backup_dir" "$RESTORE_DATABASE_NAME" "$RESTORE_ROOT" "$LIBEXEC"
sudo test -d "$RESTORE_ROOT/scholaraio/data"
sudo test -d "$RESTORE_ROOT/scholaraio/projects"
sudo test -f "$RESTORE_ROOT/agent-gateway/stack-test.env"
verify_db=$(mktemp /tmp/stage4-verify-restore-db.XXXXXX)
cat >"$verify_db" <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
/usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$COMPOSE_OVERRIDE" exec -T postgres sh -c 'test "\$(psql --tuples-only --no-align --username="\$POSTGRES_USER" --dbname="$RESTORE_DATABASE_NAME" --command="SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = '\''public'\''")" -gt 0'
EOF
sudo chown aiagent:aiagent "$verify_db"
sudo chmod 0700 "$verify_db"
compose_as_aiagent "$verify_db"
sudo rm -f "$verify_db"
printf '%s\n' 'PASS empty_restore'

printf '%s\n' 'stage=restore_cleanup'
cleanup_db=$(mktemp /tmp/stage4-cleanup-restore-db.XXXXXX)
cat >"$cleanup_db" <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
/usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$COMPOSE_OVERRIDE" exec -T postgres sh -c 'psql --username="\$POSTGRES_USER" --dbname=postgres --command="DROP DATABASE IF EXISTS $RESTORE_DATABASE_NAME WITH (FORCE)"'
EOF
sudo chown aiagent:aiagent "$cleanup_db"
sudo chmod 0700 "$cleanup_db"
compose_as_aiagent "$cleanup_db"
sudo rm -f "$cleanup_db"
sudo rm -rf --one-file-system "$RESTORE_ROOT"

printf '%s\n' 'stage=restart_recovery_acceptance'
./scripts/accept-stage3.sh --run

[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_CHANGED
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_ENABLEMENT_CHANGED
[[ $(systemctl show ai-agent.service -p NRestarts --value) == "$production_restarts_before" ]] || fail PRODUCTION_CONSUMER_RESTARTED
[[ $(stack_value MAX_CONCURRENT_CODEX_PROCESSES) == 2 ]] || fail CODEX_PROCESS_LIMIT_NOT_RESTORED
[[ $(stack_value MAX_QUEUED_JOBS) == 20 ]] || fail QUEUE_LIMIT_NOT_RESTORED
curl --fail --silent --show-error http://127.0.0.1:18080/health/ready >/dev/null
printf '%s\n' 'PASS stage4_7_no_reboot_acceptance'
