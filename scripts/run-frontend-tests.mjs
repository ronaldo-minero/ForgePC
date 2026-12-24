import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..");
const entryFile = path.join(workspaceRoot, "tests", "verifiedOptimizations.test.ts");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "forgepc-fe-tests-"));
const outFile = path.join(tmpDir, "verifiedOptimizations.test.mjs");

let exitCode = 1;

try {
  await build({
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    jsx: "automatic",
    absWorkingDir: workspaceRoot,
    external: ["node:*"],
    banner: {
      js: [
        'import { createRequire as __forgeCreateRequire } from "node:module";',
        "const require = __forgeCreateRequire(import.meta.url);",
      ].join("\n"),
    },
    logLevel: "silent",
  });

  const result = spawnSync(process.execPath, ["--test", outFile], {
    cwd: workspaceRoot,
    stdio: "inherit",
  });

  exitCode = result.status ?? (result.error ? 1 : 0);
  if (result.error) {
    console.error(result.error);
  }
} catch (error) {
  console.error("Failed to build or run frontend tests:", error);
  exitCode = 1;
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

process.exit(exitCode);
