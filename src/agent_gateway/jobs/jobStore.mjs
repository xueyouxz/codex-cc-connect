import { randomUUID } from "node:crypto";
import { recordCleanupFailure } from "../errors/errorCodes.mjs";

export class PostgresJobStore {
  constructor(
    database,
    idFactory = () => `job-${randomUUID()}`,
    { outboxStore = null } = {},
  ) {
    this.database = database;
    this.idFactory = idFactory;
    this.outboxStore = outboxStore;
  }

  async create({
    inboundEventId,
    conversationId,
    projectId,
    parentJobId = null,
    prompt,
    destinationHash = null,
    destinationRef = null,
    timeoutSeconds = 300,
    maxQueuedJobs = null,
  }) {
    return this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        await connection.query("SELECT pg_advisory_xact_lock(1172002)");
        const existing = await connection.query(
          `
SELECT id, inbound_event_id, conversation_id, project_id, parent_job_id, prompt,
       destination_hash, destination_ref, status, timeout_seconds
FROM jobs
WHERE inbound_event_id = $1
LIMIT 1
`,
          [inboundEventId],
        );
        if (existing.rows[0]) {
          await connection.query("COMMIT");
          return Object.freeze({
            created: false,
            job: normalizeJob(existing.rows[0]),
          });
        }
        if (maxQueuedJobs !== null) {
          const queued = await connection.query(
            "SELECT count(*) AS count FROM jobs WHERE status = 'queued'",
          );
          if (
            Number.parseInt(queued.rows[0]?.count ?? "0", 10) >= maxQueuedJobs
          ) {
            throw Object.assign(new Error("MAX_QUEUED_JOBS_REACHED"), {
              errorCode: "MAX_QUEUED_JOBS_REACHED",
            });
          }
        }
        const result = await connection.query(
          `
INSERT INTO jobs (
  id, inbound_event_id, conversation_id, project_id, parent_job_id, prompt,
  destination_hash, destination_ref, status, timeout_seconds
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9)
ON CONFLICT (inbound_event_id) DO NOTHING
RETURNING id, inbound_event_id, conversation_id, project_id, parent_job_id, prompt,
          destination_hash, destination_ref, status, timeout_seconds
`,
          [
            this.idFactory(),
            inboundEventId,
            conversationId,
            projectId,
            parentJobId,
            prompt,
            destinationHash,
            destinationRef,
            timeoutSeconds,
          ],
        );
        await connection.query("COMMIT");
        return Object.freeze({
          created: true,
          job: normalizeJob(result.rows[0]),
        });
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure("job_store.create.rollback", cleanupError),
          );
        throw error;
      }
    });
  }

  async findLatestForUser(userId, { retryable = false } = {}) {
    const statuses = retryable
      ? "AND jobs.status IN ('failed', 'canceled', 'uncertain')"
      : "";
    const result = await this.database.query(
      `
SELECT jobs.id, jobs.inbound_event_id, jobs.conversation_id, jobs.project_id,
       jobs.parent_job_id, jobs.prompt, jobs.destination_hash,
       jobs.destination_ref, jobs.status, jobs.timeout_seconds,
       jobs.error_code, jobs.result
FROM jobs
JOIN conversations ON conversations.id = jobs.conversation_id
WHERE conversations.user_id = $1
${statuses}
ORDER BY jobs.created_at DESC
LIMIT 1
`,
      [userId],
    );
    return result.rows[0] ? normalizeJob(result.rows[0]) : null;
  }

  async metricsSnapshot() {
    const result = await this.database.query(`
SELECT
  count(*) FILTER (WHERE status = 'queued') AS queued,
  count(*) FILTER (WHERE status IN ('starting', 'running')) AS active,
  count(*) FILTER (WHERE status = 'completed') AS completed,
  count(*) FILTER (WHERE status = 'failed') AS failed,
  count(*) FILTER (WHERE status = 'canceled') AS canceled,
  count(*) FILTER (WHERE status = 'uncertain') AS uncertain,
  count(*) FILTER (WHERE error_code = 'JOB_TIMEOUT') AS timed_out,
  coalesce(avg(extract(epoch FROM (started_at - created_at)))
    FILTER (WHERE started_at IS NOT NULL), 0) AS average_wait_seconds,
  coalesce(max(extract(epoch FROM (started_at - created_at)))
    FILTER (WHERE started_at IS NOT NULL), 0) AS maximum_wait_seconds,
  coalesce(avg(extract(epoch FROM (finished_at - started_at)))
    FILTER (WHERE finished_at IS NOT NULL AND started_at IS NOT NULL), 0) AS average_run_seconds
FROM jobs
`);
    const row = result.rows[0] ?? {};
    return Object.freeze({
      queued: Number(row.queued ?? 0),
      active: Number(row.active ?? 0),
      completed: Number(row.completed ?? 0),
      failed: Number(row.failed ?? 0),
      canceled: Number(row.canceled ?? 0),
      uncertain: Number(row.uncertain ?? 0),
      timedOut: Number(row.timed_out ?? 0),
      averageWaitSeconds: Number(row.average_wait_seconds ?? 0),
      maximumWaitSeconds: Number(row.maximum_wait_seconds ?? 0),
      averageRunSeconds: Number(row.average_run_seconds ?? 0),
    });
  }

  async cancelQueued(jobId, { outbox = null } = {}) {
    return this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const result = await connection.query(
          `
UPDATE jobs
SET status = 'canceled', error_code = 'JOB_CANCELED', finished_at = now()
WHERE id = $1 AND status = 'queued'
RETURNING id
`,
          [jobId],
        );
        if (result.rows.length === 1) {
          await connection.query(
            "INSERT INTO job_history (job_id, from_status, to_status, error_code) VALUES ($1, 'queued', 'canceled', 'JOB_CANCELED')",
            [jobId],
          );
          await this.enqueueOutbox(connection, outbox);
        }
        await connection.query("COMMIT");
        return result.rows.length === 1;
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure("job_store.cancel.rollback", cleanupError),
          );
        throw error;
      }
    });
  }

  async claimNext() {
    return this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const result = await connection.query(
          `
WITH candidate AS (
  SELECT queued.id
  FROM jobs AS queued
  WHERE queued.status = 'queued'
    AND NOT EXISTS (
      SELECT 1
      FROM jobs AS active
      WHERE active.conversation_id = queued.conversation_id
        AND active.status IN ('starting', 'running')
    )
  ORDER BY queued.created_at, queued.id
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
UPDATE jobs
SET status = 'starting', started_at = now()
WHERE id IN (SELECT id FROM candidate)
RETURNING id, inbound_event_id, conversation_id, project_id, parent_job_id, prompt,
          destination_hash, destination_ref, status, timeout_seconds
`,
        );
        if (result.rows[0]) {
          await connection.query(
            "INSERT INTO job_history (job_id, from_status, to_status) VALUES ($1, 'queued', 'starting')",
            [result.rows[0].id],
          );
        }
        await connection.query("COMMIT");
        return result.rows[0] ? normalizeJob(result.rows[0]) : null;
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure("job_store.claim.rollback", cleanupError),
          );
        throw error;
      }
    });
  }

  async markRunning(jobId) {
    await this.transition(jobId, "starting", "running");
  }

  async finish(
    jobId,
    status,
    { result = null, errorCode = null, outbox = null } = {},
  ) {
    await this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const current = await connection.query(
          "SELECT status FROM jobs WHERE id = $1 FOR UPDATE",
          [jobId],
        );
        const fromStatus = current.rows[0]?.status;
        await connection.query(
          `
UPDATE jobs
SET status = $2, result = $3, error_code = $4, finished_at = now()
WHERE id = $1
`,
          [jobId, status, result, errorCode],
        );
        await connection.query(
          "INSERT INTO job_history (job_id, from_status, to_status, error_code) VALUES ($1, $2, $3, $4)",
          [jobId, fromStatus, status, errorCode],
        );
        await this.enqueueOutbox(connection, outbox);
        await connection.query("COMMIT");
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure("job_store.finish.rollback", cleanupError),
          );
        throw error;
      }
    });
  }

  async count(status = "queued") {
    const result = await this.database.query(
      "SELECT count(*) AS count FROM jobs WHERE status = $1",
      [status],
    );
    return Number.parseInt(result.rows[0]?.count ?? "0", 10);
  }

  async recoverInterrupted({ outboxForJob = null } = {}) {
    return this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const result = await connection.query(
          `
UPDATE jobs
SET status = 'uncertain', error_code = 'JOB_INTERRUPTED', finished_at = now()
WHERE status IN ('starting', 'running')
RETURNING id, inbound_event_id, conversation_id, project_id, parent_job_id, prompt,
          destination_hash, destination_ref, status, timeout_seconds
`,
        );
        for (const row of result.rows) {
          await connection.query(
            `
INSERT INTO job_history (job_id, from_status, to_status, error_code)
VALUES ($1, NULL, 'uncertain', 'JOB_INTERRUPTED')
`,
            [row.id],
          );
          await this.enqueueOutbox(
            connection,
            outboxForJob ? outboxForJob(normalizeJob(row)) : null,
          );
        }
        await connection.query("COMMIT");
        return result.rows.map((row) => normalizeJob(row));
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure("job_store.recover.rollback", cleanupError),
          );
        throw error;
      }
    });
  }

  async transition(jobId, fromStatus, toStatus) {
    await this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const result = await connection.query(
          "UPDATE jobs SET status = $3 WHERE id = $1 AND status = $2 RETURNING id",
          [jobId, fromStatus, toStatus],
        );
        if (result.rows.length !== 1) {
          throw Object.assign(new Error("JOB_STATE_CONFLICT"), {
            errorCode: "JOB_STATE_CONFLICT",
          });
        }
        await connection.query(
          "INSERT INTO job_history (job_id, from_status, to_status) VALUES ($1, $2, $3)",
          [jobId, fromStatus, toStatus],
        );
        await connection.query("COMMIT");
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure("job_store.transition.rollback", cleanupError),
          );
        throw error;
      }
    });
  }

  async enqueueOutbox(connection, outbox) {
    if (!outbox) {
      return null;
    }
    if (!this.outboxStore?.enqueueWithConnection) {
      throw Object.assign(new Error("JOB_OUTBOX_STORE_UNAVAILABLE"), {
        errorCode: "JOB_OUTBOX_STORE_UNAVAILABLE",
      });
    }
    return this.outboxStore.enqueueWithConnection(connection, outbox);
  }
}

function normalizeJob(row) {
  if (!row) {
    throw new Error("JOB_NOT_FOUND");
  }
  return Object.freeze({
    id: row.id,
    inboundEventId: row.inbound_event_id ?? row.inboundEventId,
    conversationId: row.conversation_id ?? row.conversationId,
    projectId: row.project_id ?? row.projectId,
    parentJobId: row.parent_job_id ?? row.parentJobId ?? null,
    prompt: row.prompt,
    destinationHash: row.destination_hash ?? row.destinationHash ?? null,
    destinationRef: row.destination_ref ?? row.destinationRef ?? null,
    status: row.status,
    timeoutSeconds: Number.parseInt(
      row.timeout_seconds ?? row.timeoutSeconds,
      10,
    ),
    errorCode: row.error_code ?? row.errorCode ?? null,
    result: row.result ?? null,
  });
}
