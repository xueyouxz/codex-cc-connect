import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { mapFileError, recordCleanupFailure } from "../errors/errorCodes.mjs";

const SAFE_ID = /^[a-z][a-z0-9-]{2,63}$/;
const EMPTY_PAPER_REFS = Object.freeze({ schema_version: 1, papers: [] });

export class ProjectError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "ProjectError";
    this.errorCode = errorCode;
  }
}

export function assertSafeInternalId(value, kind) {
  if (!SAFE_ID.test(value)) {
    throw new ProjectError(`PROJECT_${kind}_ID_INVALID`);
  }
  return value;
}

function containedPath(root, ...segments) {
  const resolvedRoot = path.resolve(root);
  const resolvedPath = path.resolve(resolvedRoot, ...segments);
  if (!resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new ProjectError("PROJECT_PATH_ESCAPE");
  }
  return resolvedPath;
}

export async function initializeProjectTree(projectPath) {
  const refsPath = path.join(projectPath, "refs");
  const papersPath = path.join(refsPath, "papers.json");
  await mkdir(refsPath, { recursive: true, mode: 0o750 });
  try {
    await writeFile(
      papersPath,
      `${JSON.stringify(EMPTY_PAPER_REFS, null, 2)}\n`,
      { encoding: "utf8", flag: "wx", mode: 0o640 },
    );
  } catch (error) {
    if (error?.code !== "EEXIST") {
      throw mapFileError(error);
    }
  }
  try {
    JSON.parse(await readFile(papersPath, "utf8"));
  } catch {
    throw new ProjectError("PROJECT_PAPER_REFS_INVALID");
  }
}

export async function initializeProjectMetadata(projectPath, project) {
  const metadataPath = path.join(projectPath, "workspace.yaml");
  const body = [
    "schema_version: 1",
    `project_id: ${JSON.stringify(project.id)}`,
    `display_name: ${JSON.stringify(project.displayName ?? project.id)}`,
    "managed_by: agent-gateway",
    "",
  ].join("\n");
  try {
    await writeFile(metadataPath, body, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o640,
    });
  } catch (error) {
    if (error?.code !== "EEXIST") throw mapFileError(error);
  }
}

async function validateProjectTree(projectPath) {
  try {
    const papers = JSON.parse(
      await readFile(path.join(projectPath, "refs", "papers.json"), "utf8"),
    );
    if (
      !papers ||
      typeof papers !== "object" ||
      !Array.isArray(papers.papers)
    ) {
      throw new Error("invalid papers");
    }
  } catch {
    throw new ProjectError("PROJECT_NOT_READY");
  }
}

function normalizeStoredProject(row, projectsRoot) {
  const userId = row.user_id ?? row.userId;
  const projectId = row.id;
  const relativePath = row.relative_path ?? row.relativePath;
  if (relativePath !== path.join(userId, projectId)) {
    throw new ProjectError("PROJECT_STORED_PATH_INVALID");
  }
  return Object.freeze({
    id: projectId,
    userId,
    displayName: row.display_name ?? row.displayName ?? null,
    relativePath,
    path: containedPath(projectsRoot, relativePath),
    initializationStatus: row.initialization_status ?? row.initializationStatus,
  });
}

export class ProjectResolver {
  constructor({ projectsRoot, store, idFactory } = {}) {
    if (!projectsRoot || !store) {
      throw new ProjectError("PROJECT_RESOLVER_CONFIGURATION_INVALID");
    }
    this.projectsRoot = path.resolve(projectsRoot);
    this.store = store;
    this.idFactory = idFactory ?? (() => `project-${randomUUID()}`);
  }

  async create(userId, displayName = null) {
    assertSafeInternalId(userId, "USER");
    if (!(await this.store.userExists(userId))) {
      throw new ProjectError("PROJECT_USER_NOT_FOUND");
    }
    const projectId = assertSafeInternalId(this.idFactory(), "PROJECT");
    const relativePath = path.join(userId, projectId);
    const userPath = containedPath(this.projectsRoot, userId);
    const projectPath = containedPath(this.projectsRoot, relativePath);
    const project = Object.freeze({
      id: projectId,
      userId,
      displayName: displayName?.trim() || null,
      relativePath,
      path: projectPath,
      initializationStatus: "creating",
    });

    await this.store.reserve(project);
    try {
      await mkdir(userPath, { recursive: true, mode: 0o750 });
      await mkdir(projectPath, { recursive: false, mode: 0o750 });
      await initializeProjectTree(projectPath);
      await initializeProjectMetadata(projectPath, project);
      await this.store.markReady(projectId);
      return Object.freeze({ ...project, initializationStatus: "ready" });
    } catch (error) {
      await this.store
        .markFailed(projectId)
        .catch((cleanupError) =>
          recordCleanupFailure("project.create.mark_failed", cleanupError),
        );
      throw error instanceof ProjectError
        ? error
        : new ProjectError("PROJECT_INITIALIZATION_FAILED");
    }
  }

  async importExisting(userId, projectId, sourcePath, displayName = null) {
    assertSafeInternalId(userId, "USER");
    assertSafeInternalId(projectId, "PROJECT");
    if (!(await this.store.userExists(userId))) {
      throw new ProjectError("PROJECT_USER_NOT_FOUND");
    }
    await validateProjectTree(path.resolve(sourcePath));
    const relativePath = path.join(userId, projectId);
    const project = Object.freeze({
      id: projectId,
      userId,
      displayName: displayName?.trim() || null,
      relativePath,
      path: containedPath(this.projectsRoot, relativePath),
      initializationStatus: "creating",
    });
    await this.store.reserve(project);
    try {
      await mkdir(containedPath(this.projectsRoot, userId), {
        recursive: true,
        mode: 0o750,
      });
      await cp(path.resolve(sourcePath), project.path, {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
      await validateProjectTree(project.path);
      await initializeProjectMetadata(project.path, project);
      await this.store.markReady(projectId);
      return Object.freeze({ ...project, initializationStatus: "ready" });
    } catch (error) {
      await this.store
        .markFailed(projectId)
        .catch((cleanupError) =>
          recordCleanupFailure("project.import.mark_failed", cleanupError),
        );
      throw error instanceof ProjectError
        ? error
        : new ProjectError("PROJECT_MIGRATION_FAILED");
    }
  }

  async resolve(userId, projectId) {
    assertSafeInternalId(userId, "USER");
    assertSafeInternalId(projectId, "PROJECT");
    const row = await this.store.resolve(userId, projectId);
    if (!row) {
      throw new ProjectError("PROJECT_NOT_FOUND");
    }
    const project = normalizeStoredProject(row, this.projectsRoot);
    if (project.initializationStatus !== "ready") {
      throw new ProjectError("PROJECT_NOT_READY");
    }
    await validateProjectTree(project.path);
    return project;
  }

  async list(userId) {
    assertSafeInternalId(userId, "USER");
    const rows = await this.store.list(userId);
    const projects = [];
    for (const row of rows) {
      try {
        projects.push(normalizeStoredProject(row, this.projectsRoot));
      } catch {
        continue;
      }
    }
    return Object.freeze(projects);
  }

  scholarAioEnvironment(project, baseEnvironment = {}) {
    return Object.freeze({
      ...baseEnvironment,
      SCHOLARAIO_WORKSPACE_DIR: containedPath(
        this.projectsRoot,
        assertSafeInternalId(project.userId, "USER"),
      ),
    });
  }
}
