/**
 * Pure helpers for ops/check-migrations.mjs (testable without touching git).
 */
import { spawnSync } from "node:child_process";

/** @type {RegExp} */
export const MIGRATION_NAME = /^(\d{14})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;

/**
 * @typedef {{ status: number | null, stdout: string, stderr: string, error?: Error }} GitResult
 */

/**
 * Runs git in `cwd`. Never throws: the caller decides what a failure means.
 * @param {string} cwd
 * @returns {(args: string[]) => GitResult}
 */
export function makeGit(cwd) {
  return (args) => {
    const result = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      windowsHide: true,
    });
    return {
      status: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      ...(result.error ? { error: result.error } : {}),
    };
  };
}

/**
 * @param {string} line
 * @returns {{ status: string, path: string } | null}
 */
export function parseNameStatus(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\t/);
  if (parts.length < 2) return null;
  const status = parts[0];
  // Rename: R100\told\tnew — treat as change to versioned files
  if (status.startsWith("R") || status.startsWith("C")) {
    const from = parts[1];
    const to = parts[2] ?? parts[1];
    return { status: status[0], path: `${from} -> ${to}` };
  }
  return { status: status[0], path: parts[1] };
}

/**
 * Lists forbidden changes (anything but "added") to .sql files in a git diff.
 * Throws if git did not succeed — for ANY reason, with or without stderr — so a broken git
 * can never look like "no changes" (audit L-05).
 *
 * @param {string} label
 * @param {string[]} gitArgs
 * @param {(args: string[]) => GitResult} git
 * @returns {string[]}
 */
export function collectForbiddenChanges(label, gitArgs, git) {
  const result = git(gitArgs);
  if (result.error || result.status !== 0) {
    const reason =
      result.error?.message ||
      result.stderr.trim() ||
      `exit status ${result.status}`;
    throw new Error(`git failed (${label}): ${reason}`);
  }

  const forbidden = [];
  for (const line of result.stdout.split("\n")) {
    const parsed = parseNameStatus(line);
    if (!parsed) continue;
    if (!parsed.path.includes(".sql")) continue;
    if (parsed.status === "A") continue;
    forbidden.push(`${label}: ${parsed.status} ${parsed.path}`);
  }
  return forbidden;
}
