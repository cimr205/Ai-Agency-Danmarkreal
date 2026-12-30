// Runs supabase/tests/*.test.sql (pgTAP) without Docker, on PGlite with the
// Supabase stand-ins from pglite_supabase.ts. Each test file gets a fresh copy of
// the migrated database. CI stays the reference (`supabase test db`).
//
// Run: deno run --no-lock --node-modules-dir=none -A supabase/tests/pglite_pgtap_runner.ts [filter...]
import { migratedDb, migratedSnapshot } from "./pglite_supabase.ts";

const root = new URL("../", import.meta.url);
const filters = Deno.args;
const testDir = new URL("tests/", root);
const tests = [...Deno.readDirSync(testDir)].map((e) => e.name).filter((n) => n.endsWith(".test.sql"))
  .filter((n) => !filters.length || filters.some((f) => n.includes(f))).sort();

const base = await migratedSnapshot();
let passedFiles = 0, failedFiles = 0, okCount = 0, notOkCount = 0;
for (const t of tests) {
  const db = await migratedDb(base);
  let out: string[] = [];
  let error: string | null = null;
  try {
    const results = await db.exec(await Deno.readTextFile(new URL(t, testDir)));
    out = results.flatMap((r) => r.rows.flatMap((row) => Object.values(row as Record<string, unknown>).map(String)));
  } catch (e) {
    error = (e as Error).message;
  }
  const tap = out.flatMap((s) => s.split("\n")).filter((l) => /^(not )?ok \d+|^\d+\.\.\d+|^# /.test(l));
  const ok = tap.filter((l) => l.startsWith("ok ")).length;
  const notOk = tap.filter((l) => l.startsWith("not ok")).length;
  const plan = tap.find((l) => /^\d+\.\.\d+/.test(l));
  const planned = plan ? Number(plan.split("..")[1]) : NaN;
  const failedPlan = tap.some((l) => /Looks like you (planned|failed)/.test(l));
  const good = !error && notOk === 0 && !failedPlan && ok === planned;
  okCount += ok; notOkCount += notOk;
  if (good) passedFiles++; else failedFiles++;
  console.log(`${good ? "PASS" : "FAIL"} ${t} (${ok}/${Number.isNaN(planned) ? "?" : planned})`);
  if (!good) {
    for (const l of tap.filter((l) => l.startsWith("not ok") || l.startsWith("# "))) console.log(`    ${l}`);
    if (error) console.log(`    error: ${error.slice(0, 1500)}`);
  }
  await db.close();
}
console.log(`\n${passedFiles} files passed, ${failedFiles} failed; ${okCount} assertions ok, ${notOkCount} not ok`);
if (failedFiles) Deno.exit(1);
