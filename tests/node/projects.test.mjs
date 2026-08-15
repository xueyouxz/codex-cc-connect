import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  initializeProjectTree,
  ProjectError,
  ProjectResolver,
} from "../../src/agent_gateway/projects/projectResolver.mjs";

class MemoryProjectStore {
  constructor(userIds) {
    this.userIds = new Set(userIds);
    this.projects = new Map();
  }

  async userExists(userId) {
    return this.userIds.has(userId);
  }

  async reserve(project) {
    this.projects.set(project.id, { ...project });
  }

  async markReady(projectId) {
    this.projects.get(projectId).initializationStatus = "ready";
  }

  async markFailed(projectId) {
    this.projects.get(projectId).initializationStatus = "failed";
  }

  async resolve(userId, projectId) {
    const project = this.projects.get(projectId);
    return project?.userId === userId ? project : null;
  }

  async list(userId) {
    return [...this.projects.values()].filter(
      (project) => project.userId === userId,
    );
  }
}

async function projectFixture(context) {
  const root = await mkdtemp(path.join(os.tmpdir(), "project-resolver-test-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("one user can create multiple independent projects", async (context) => {
  const projectsRoot = await projectFixture(context);
  const store = new MemoryProjectStore(["user-alpha"]);
  const ids = ["project-one", "project-two"];
  const resolver = new ProjectResolver({
    projectsRoot,
    store,
    idFactory: () => ids.shift(),
  });

  const first = await resolver.create("user-alpha", "First");
  const second = await resolver.create("user-alpha", "Second");

  assert.notEqual(first.path, second.path);
  assert.equal((await resolver.list("user-alpha")).length, 2);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(first.path, "refs", "papers.json"))),
    { schema_version: 1, papers: [] },
  );
});

test("project resolution is scoped to the owning user", async (context) => {
  const projectsRoot = await projectFixture(context);
  const store = new MemoryProjectStore(["user-alpha", "user-beta"]);
  const resolver = new ProjectResolver({
    projectsRoot,
    store,
    idFactory: () => "project-private",
  });
  await resolver.create("user-alpha");

  await assert.rejects(
    resolver.resolve("user-beta", "project-private"),
    (error) =>
      error instanceof ProjectError && error.errorCode === "PROJECT_NOT_FOUND",
  );
});

test("workspace environment points only at the current user root", async (context) => {
  const projectsRoot = await projectFixture(context);
  const store = new MemoryProjectStore(["user-alpha"]);
  const resolver = new ProjectResolver({
    projectsRoot,
    store,
    idFactory: () => "project-one",
  });
  const project = await resolver.create("user-alpha");

  const environment = resolver.scholarAioEnvironment(project, {
    SCHOLARAIO_CONFIG: "/etc/agent-gateway/scholaraio.yaml",
  });

  assert.equal(
    environment.SCHOLARAIO_WORKSPACE_DIR,
    path.join(projectsRoot, "user-alpha"),
  );
  assert.equal(
    environment.SCHOLARAIO_CONFIG,
    "/etc/agent-gateway/scholaraio.yaml",
  );
});

test("project initialization never overwrites existing paper refs", async (context) => {
  const projectsRoot = await projectFixture(context);
  const projectPath = path.join(projectsRoot, "user-alpha", "project-one");
  await initializeProjectTree(projectPath);
  const papersPath = path.join(projectPath, "refs", "papers.json");
  await writeFile(papersPath, '{"papers":["existing"]}\n');

  await initializeProjectTree(projectPath);

  assert.equal(await readFile(papersPath, "utf8"), '{"papers":["existing"]}\n');
});

test("resolve rejects damaged paper refs", async (context) => {
  const projectsRoot = await projectFixture(context);
  const store = new MemoryProjectStore(["user-alpha"]);
  const resolver = new ProjectResolver({
    projectsRoot,
    store,
    idFactory: () => "project-one",
  });
  const project = await resolver.create("user-alpha");
  await writeFile(path.join(project.path, "refs", "papers.json"), "not-json\n");

  await assert.rejects(
    resolver.resolve("user-alpha", "project-one"),
    (error) =>
      error instanceof ProjectError && error.errorCode === "PROJECT_NOT_READY",
  );
});

test("list omits stored paths that do not match project ownership", async (context) => {
  const projectsRoot = await projectFixture(context);
  const store = new MemoryProjectStore(["user-alpha"]);
  store.projects.set("project-invalid", {
    id: "project-invalid",
    userId: "user-alpha",
    relativePath: path.join("user-other", "project-invalid"),
    initializationStatus: "ready",
  });
  const resolver = new ProjectResolver({ projectsRoot, store });

  assert.deepEqual(await resolver.list("user-alpha"), []);
});

test("unsafe identifiers are rejected before filesystem access", async (context) => {
  const projectsRoot = await projectFixture(context);
  const resolver = new ProjectResolver({
    projectsRoot,
    store: new MemoryProjectStore([]),
    idFactory: () => "project-one",
  });

  await assert.rejects(
    resolver.create("../escape"),
    (error) =>
      error instanceof ProjectError &&
      error.errorCode === "PROJECT_USER_ID_INVALID",
  );
});
