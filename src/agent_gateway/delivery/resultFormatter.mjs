import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { mapFileError } from "../errors/errorCodes.mjs";

export async function formatJobResult({
  jobId,
  output,
  projectPath,
  maxMessageCharacters,
}) {
  const normalized = output.trim();
  if (normalized.length <= maxMessageCharacters) {
    return Object.freeze({
      storedResult: normalized,
      deliveryResult: normalized,
    });
  }
  const outputsPath = path.join(projectPath, "outputs");
  const relativePath = path.join("outputs", `${jobId}.md`);
  try {
    await mkdir(outputsPath, { recursive: true, mode: 0o750 });
  } catch (error) {
    throw mapFileError(error);
  }
  try {
    await writeFile(path.join(projectPath, relativePath), `${normalized}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o640,
    });
  } catch (error) {
    throw mapFileError(error);
  }
  const previewLength = Math.max(0, maxMessageCharacters - 80);
  const preview = normalized.slice(0, previewLength).trimEnd();
  return Object.freeze({
    storedResult: `RESULT_FILE:${relativePath}`,
    deliveryResult: `${preview}\n\n结果较长，完整内容已保存到当前项目的 ${relativePath}。`,
  });
}
