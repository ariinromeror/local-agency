/**
 * Pre-commit hook entrypoint (simple-git-hooks).
 * 1) gitleaks on staged changes (external binary required)
 * 2) structural migration check
 *
 * Usage: node ops/pre-commit.mjs
 */

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");

/**
 * @param {string} command
 * @param {string[]} args
 * @returns {{ status: number | null, error: Error | undefined, stdout: string, stderr: string }}
 */
function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
  });
  return {
    status: result.status,
    error: result.error,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

/**
 * @returns {boolean}
 */
function gitleaksOnPath() {
  const probe =
    process.platform === "win32"
      ? run("where.exe", ["gitleaks"])
      : run("which", ["gitleaks"]);
  return probe.status === 0;
}

function failMissingGitleaks() {
  console.error(
    `
pre-commit blocked: gitleaks is not installed (or not on PATH).

Gitleaks is an external binary (not an npm package). Install it, then retry the commit.

Windows (pick one):
  scoop install gitleaks
  choco install gitleaks

macOS:
  brew install gitleaks

Linux (download the release for your CPU, then put the binary on your PATH):
  https://github.com/gitleaks/gitleaks/releases
  e.g. tar -xzf gitleaks_<version>_linux_x64.tar.gz gitleaks && sudo mv gitleaks /usr/local/bin/

Or download any release from:
  https://github.com/gitleaks/gitleaks/releases

After install, verify:
  gitleaks version

Then commit again.
`.trim(),
  );
  process.exit(1);
}

function runGitleaks() {
  if (!gitleaksOnPath()) {
    failMissingGitleaks();
  }

  // Prefer current CLI; fall back to deprecated protect --staged only on usage errors
  let result = run("gitleaks", ["git", "--pre-commit", "--staged"]);
  if (result.status !== 0) {
    const combined = `${result.stderr}\n${result.stdout}`;
    const looksLikeLeak = /leaks? (found|detected)|WRN|CRT/i.test(combined);
    const isUsageError =
      !looksLikeLeak &&
      /unknown|invalid command|flag provided but not defined|no help topic/i.test(
        combined,
      );

    if (isUsageError) {
      result = run("gitleaks", ["protect", "--staged", "--verbose"]);
    }
  }

  if (result.stdout.trim()) process.stdout.write(result.stdout);
  if (result.stderr.trim()) process.stderr.write(result.stderr);

  if (result.error) {
    console.error(
      `pre-commit blocked: failed to run gitleaks: ${result.error.message}`,
    );
    process.exit(1);
  }

  if (result.status !== 0) {
    console.error(
      "pre-commit blocked: gitleaks found secrets (or exited with an error).",
    );
    process.exit(result.status ?? 1);
  }

  console.log("OK: gitleaks (staged)");
}

function runMigrationsCheck() {
  const result = run(process.execPath, [
    join(ROOT, "ops", "check-migrations.mjs"),
  ]);
  if (result.stdout.trim()) process.stdout.write(result.stdout);
  if (result.stderr.trim()) process.stderr.write(result.stderr);
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

runGitleaks();
runMigrationsCheck();
process.exitCode = 0;
