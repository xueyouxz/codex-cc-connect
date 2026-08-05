export class PostgresProjectStore {
  constructor(database) {
    this.database = database;
  }

  async userExists(userId) {
    const result = await this.database.query(
      "SELECT 1 AS found FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    return result.rows.length === 1;
  }

  async reserve(project) {
    await this.database.query(
      `
INSERT INTO projects (
  id, user_id, display_name, relative_path, initialization_status
) VALUES ($1, $2, $3, $4, 'creating')
`,
      [project.id, project.userId, project.displayName, project.relativePath],
    );
  }

  async markReady(projectId) {
    await this.database.query(
      `
UPDATE projects
SET initialization_status = 'ready', updated_at = now()
WHERE id = $1
`,
      [projectId],
    );
  }

  async markFailed(projectId) {
    await this.database.query(
      `
UPDATE projects
SET initialization_status = 'failed', updated_at = now()
WHERE id = $1
`,
      [projectId],
    );
  }

  async resolve(userId, projectId) {
    const result = await this.database.query(
      `
SELECT id, user_id, display_name, relative_path, initialization_status
FROM projects
WHERE user_id = $1 AND id = $2
LIMIT 1
`,
      [userId, projectId],
    );
    return result.rows[0] ?? null;
  }

  async list(userId) {
    const result = await this.database.query(
      `
SELECT id, user_id, display_name, relative_path, initialization_status
FROM projects
WHERE user_id = $1 AND initialization_status = 'ready'
ORDER BY created_at, id
`,
      [userId],
    );
    return result.rows;
  }
}
