import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..");
const testsDir = path.join(workspaceRoot, "tests");

const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => path.join(testsDir, f));

if (testFiles.length === 0) {
  console.error("No *.test.ts files found in tests/");
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "forgepc-fe-tests-"));
let exitCode = 1;

try {
  const outFiles = [];
  for (const entryFile of testFiles) {
    const base = path.basename(entryFile, ".ts");
    const outFile = path.join(tmpDir, `${base}.mjs`);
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
    outFiles.push(outFile);
  }

  const result = spawnSync(process.execPath, ["--test", ...outFiles], {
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
