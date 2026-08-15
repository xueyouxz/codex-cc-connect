import { randomUUID } from "node:crypto";

export class PostgresConversationStore {
  constructor(database, idFactory = () => `conversation-${randomUUID()}`) {
    this.database = database;
    this.idFactory = idFactory;
  }

  async create({ userId, projectId }) {
    const result = await this.database.query(
      `
INSERT INTO conversations (id, user_id, project_id, process_state)
VALUES ($1, $2, $3, 'stopped')
RETURNING id, user_id, project_id, codex_thread_id, codex_version, process_state
`,
      [this.idFactory(), userId, projectId],
    );
    return normalizeConversation(result.rows[0]);
  }

  async findLatestForUser(userId) {
    const result = await this.database.query(
      `
SELECT id, user_id, project_id, codex_thread_id, codex_version, process_state
FROM conversations
WHERE user_id = $1
ORDER BY created_at DESC
LIMIT 1
`,
      [userId],
    );
    return result.rows[0] ? normalizeConversation(result.rows[0]) : null;
  }

  async findById(conversationId) {
    const result = await this.database.query(
      `
SELECT id, user_id, project_id, codex_thread_id, codex_version, process_state
FROM conversations
WHERE id = $1
LIMIT 1
`,
      [conversationId],
    );
    return result.rows[0] ? normalizeConversation(result.rows[0]) : null;
  }

  async findLatestForProject(userId, projectId) {
    const result = await this.database.query(
      `
SELECT id, user_id, project_id, codex_thread_id, codex_version, process_state
FROM conversations
WHERE user_id = $1 AND project_id = $2
ORDER BY created_at DESC
LIMIT 1
`,
      [userId, projectId],
    );
    return result.rows[0] ? normalizeConversation(result.rows[0]) : null;
  }

  async markRunning(conversationId, { threadId, codexVersion }) {
    await this.database.query(
      `
UPDATE conversations
SET codex_thread_id = $2,
    codex_version = $3,
    process_state = 'running',
    updated_at = now()
WHERE id = $1
`,
      [conversationId, threadId, codexVersion],
    );
  }

  async markStopped(conversationId) {
    await this.database.query(
      `
UPDATE conversations
SET process_state = 'stopped', updated_at = now()
WHERE id = $1
`,
      [conversationId],
    );
  }

  async markFailed(conversationId) {
    await this.database.query(
      `
UPDATE conversations
SET process_state = 'failed', updated_at = now()
WHERE id = $1
`,
      [conversationId],
    );
  }

  async recoverInterrupted() {
    const result = await this.database.query(
      `
UPDATE conversations
SET process_state = 'stopped', updated_at = now()
WHERE process_state IN ('starting', 'running')
RETURNING id
`,
    );
    return result.rows.map((row) => row.id);
  }
}

function normalizeConversation(row) {
  return Object.freeze({
    id: row.id,
    userId: row.user_id ?? row.userId,
    projectId: row.project_id ?? row.projectId,
    threadId: row.codex_thread_id ?? row.threadId ?? null,
    codexVersion: row.codex_version ?? row.codexVersion ?? null,
    processState: row.process_state ?? row.processState,
  });
}
