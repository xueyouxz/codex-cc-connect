import { randomUUID } from "node:crypto";

export class PostgresJobStore {
  constructor(database, idFactory = () => `job-${randomUUID()}`) {
    this.database = database;
    this.idFactory = idFactory;
  }

  async create({
    inboundEventId,
    conversationId,
    projectId,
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
SELECT id, inbound_event_id, conversation_id, project_id, prompt,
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
          if (Number.parseInt(queued.rows[0]?.count ?? "0", 10) >= maxQueuedJobs) {
            throw Object.assign(new Error("MAX_QUEUED_JOBS_REACHED"), {
              errorCode: "MAX_QUEUED_JOBS_REACHED",
            });
          }
        }
        const result = await connection.query(
          `
INSERT INTO jobs (
  id, inbound_event_id, conversation_id, project_id, prompt,
  destination_hash, destination_ref, status, timeout_seconds
) VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued', $8)
ON CONFLICT (inbound_event_id) DO NOTHING
RETURNING id, inbound_event_id, conversation_id, project_id, prompt,
          destination_hash, destination_ref, status, timeout_seconds
`,
          [
            this.idFactory(), inboundEventId, conversationId, projectId, prompt,
            destinationHash, destinationRef, timeoutSeconds,
          ],
        );
        await connection.query("COMMIT");
        return Object.freeze({ created: true, job: normalizeJob(result.rows[0]) });
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => undefined);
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
RETURNING id, inbound_event_id, conversation_id, project_id, prompt,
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
        await connection.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
  }

  async markRunning(jobId) {
    await this.transition(jobId, "starting", "running");
  }

  async finish(jobId, status, { result = null, errorCode = null } = {}) {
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
        await connection.query("COMMIT");
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => undefined);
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

  async recoverInterrupted() {
    await this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const result = await connection.query(
          `
UPDATE jobs
SET status = 'uncertain', error_code = 'JOB_INTERRUPTED', finished_at = now()
WHERE status IN ('starting', 'running')
RETURNING id, status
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
        }
        await connection.query("COMMIT");
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => undefined);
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
        await connection.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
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
    prompt: row.prompt,
    destinationHash: row.destination_hash ?? row.destinationHash ?? null,
    destinationRef: row.destination_ref ?? row.destinationRef ?? null,
    status: row.status,
    timeoutSeconds: Number.parseInt(row.timeout_seconds ?? row.timeoutSeconds, 10),
  });
}
