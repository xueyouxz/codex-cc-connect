const COMMANDS = new Set(["new", "projects", "status", "cancel", "retry"]);

export function parseCommand(text) {
  const normalized = text.trim();
  if (!normalized.startsWith("/")) {
    return null;
  }
  const parts = normalized.split(/\s+/);
  const name = parts[0].slice(1).toLowerCase();
  if (!COMMANDS.has(name)) {
    return Object.freeze({ name: "unknown", arguments: [] });
  }
  return Object.freeze({ name, arguments: parts.slice(1) });
}

export function commandUsage(name) {
  if (name === "new") return "/new [project-id]";
  return `/${name}`;
}
