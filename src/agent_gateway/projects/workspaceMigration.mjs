import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export async function workspaceManifest(root) {
  const files = [];
  await walk(path.resolve(root), "", files);
  return Object.freeze(files);
}

async function walk(root, relativePath, files) {
  const entries = await readdir(path.join(root, relativePath), {
    withFileTypes: true,
  });
  for (const entry of entries.sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    const child = path.join(relativePath, entry.name);
    if (entry.isDirectory()) {
      await walk(root, child, files);
    } else if (entry.isFile()) {
      const body = await readFile(path.join(root, child));
      files.push(
        Object.freeze({
          path: child,
          size: (await stat(path.join(root, child))).size,
          sha256: createHash("sha256").update(body).digest("hex"),
        }),
      );
    }
  }
}

export async function migrateWorkspace({
  resolver,
  userId,
  projectId,
  sourcePath,
  displayName,
}) {
  const sourceManifest = await workspaceManifest(sourcePath);
  const project = await resolver.importExisting(
    userId,
    projectId,
    sourcePath,
    displayName,
  );
  const targetManifest = await workspaceManifest(project.path);
  const targetByPath = new Map(targetManifest.map((item) => [item.path, item]));
  const copiedFilesMatch = sourceManifest.every((source) => {
    const target = targetByPath.get(source.path);
    return (
      target && target.size === source.size && target.sha256 === source.sha256
    );
  });
  if (!copiedFilesMatch) {
    throw Object.assign(new Error("WORKSPACE_MIGRATION_CHECKSUM_MISMATCH"), {
      errorCode: "WORKSPACE_MIGRATION_CHECKSUM_MISMATCH",
    });
  }
  return Object.freeze({ project, sourceManifest, targetManifest });
}
