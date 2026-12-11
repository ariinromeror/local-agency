/**
 * Reading and judging the output of the SQL test files in supabase/tests/ (audit DB-07).
 * Each file ends with `select test_id, passed, detail from ... order by test_id;`.
 * Pure functions, no database access, so they can be tested.
 */

const isTestRow = (r) =>
  r !== null && typeof r === "object" && "test_id" in r && "passed" in r;

/**
 * The test rows (`test_id`, `passed`, `detail`) out of whatever node-pg returned for a
 * multi-statement script: one Result or an array of them, mixed with unrelated result sets.
 */
export function collectRows(result) {
  const batches = Array.isArray(result) ? result : [result];
  const rows = [];
  for (const batch of batches) {
    for (const r of batch?.rows ?? []) if (isTestRow(r)) rows.push(r);
  }
  return rows;
}

/**
 * @param {{ file: string, rows: { test_id: string, passed: unknown, detail?: string }[], error?: string }[]} files
 * Fails (ok = false) on: any row whose `passed` is not strictly `true`, a file that raised an
 * error, a file that returned no test rows (it proved nothing), or no files at all.
 */
export function summarize(files) {
  const failed = [];
  const errors = [];
  let total = 0;
  for (const f of files) {
    if (f.error) {
      errors.push({ file: f.file, error: f.error });
      continue;
    }
    if (f.rows.length === 0) {
      errors.push({ file: f.file, error: "no test rows returned" });
      continue;
    }
    for (const r of f.rows) {
      total += 1;
      if (r.passed !== true) {
        failed.push({
          file: f.file,
          test_id: r.test_id,
          detail: r.detail ?? "",
        });
      }
    }
  }
  return {
    total,
    failed,
    errors,
    ok: files.length > 0 && failed.length === 0 && errors.length === 0,
  };
}
