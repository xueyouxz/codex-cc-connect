export class PostgresTestStateStore {
  constructor(database) {
    this.database = database;
  }

  async userId(externalIdentityHash) {
    const result = await this.database.query(
      "SELECT id FROM users WHERE external_identity_hash = $1 LIMIT 1",
      [externalIdentityHash],
    );
    return result.rows[0]?.id ?? null;
  }

  async snapshot(externalIdentityHash) {
    const userId = await this.userId(externalIdentityHash);
    if (!userId) {
      return Object.freeze({
        userExists: false,
        projects: [],
        conversations: [],
        jobs: [],
        outbox: [],
      });
    }

    const [projects, conversations, jobs, outbox] = await Promise.all([
      this.database.query(
        `
SELECT id, initialization_status
FROM projects
WHERE user_id = $1
ORDER BY created_at, id
`,
        [userId],
      ),
      this.database.query(
        `
SELECT id, project_id, process_state
FROM conversations
WHERE user_id = $1
ORDER BY created_at, id
`,
        [userId],
      ),
      this.database.query(
        `
SELECT jobs.id, jobs.conversation_id, jobs.project_id, jobs.parent_job_id,
       jobs.status, jobs.error_code
FROM jobs
JOIN conversations ON conversations.id = jobs.conversation_id
WHERE conversations.user_id = $1
ORDER BY jobs.created_at, jobs.id
`,
        [userId],
      ),
      this.database.query(
        `
SELECT outbox.job_id, outbox.status, outbox.idempotency_key, outbox.attempts,
       outbox.last_error_code
FROM outbox
LEFT JOIN jobs ON jobs.id = outbox.job_id
LEFT JOIN conversations ON conversations.id = jobs.conversation_id
WHERE conversations.user_id = $1
ORDER BY outbox.created_at, outbox.id
`,
        [userId],
      ),
    ]);

    return Object.freeze({
      userExists: true,
      projects: projects.rows.map((row) =>
        Object.freeze({
          id: row.id,
          status: row.initialization_status,
        }),
      ),
      conversations: conversations.rows.map((row) =>
        Object.freeze({
          id: row.id,
          projectId: row.project_id,
          processState: row.process_state,
        }),
      ),
      jobs: jobs.rows.map((row) =>
        Object.freeze({
          id: row.id,
          conversationId: row.conversation_id,
          projectId: row.project_id,
          parentJobId: row.parent_job_id ?? null,
          status: row.status,
          errorCode: row.error_code ?? null,
        }),
      ),
      outbox: outbox.rows.map((row) =>
        Object.freeze({
          jobId: row.job_id ?? null,
          status: row.status,
          idempotencyKey: row.idempotency_key,
          attempts: Number.parseInt(row.attempts ?? "0", 10),
          errorCode: row.last_error_code ?? null,
        }),
      ),
    });
  }
}
