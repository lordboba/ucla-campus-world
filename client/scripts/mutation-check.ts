// Mutation spot-check: proves that the (pruned) vitest suites still notice when real behaviour breaks.
//
//   cd client
//   npx vite-node scripts/mutation-check.ts -- scripts/mutations/traversal.json [more.json ...]
//   npx vite-node scripts/mutation-check.ts -- --restore        # undo a mutation left by an interrupted run
//   options: --only <substring of name>   run only matching mutations
//            --log <file>                 also append MUTATING/RESTORED lines to this file (progress log)
//            --timeout <seconds>          per-mutation vitest timeout (default 120)
//            --force-dirty                mutate files that have uncommitted changes (default: skip them)
//
// A table is a JSON array of { name, file, find, replace, tests, note? }:
//   file     path relative to the repository root (e.g. "client/src/traversal/glide.ts")
//   find     exact source text that must occur exactly ONCE in the file
//   replace  the broken text put in its place
//   tests    vitest files (relative to client/) that are expected to fail with the mutation applied
//   note     optional; for a documented equivalent mutant set "expect": "survive"
//
// One mutation at a time. Before a file is touched a journal entry (file, backup path, sha of the original)
// is written to scripts/mutations/.journal.json and the original is copied to the backup directory; the
// file is restored in a finally block (also on SIGINT/SIGTERM) and the journal entry removed only after the
// restored bytes have been verified. If the process is killed hard (container restart) the journal entry
// stays behind: `--restore` puts every journalled file back and refuses to start new work until it is clean.
// Result: KILLED (a listed test failed, or its suite threw while loading = good; a mutant that does not
// compile is reported as ERROR, never as killed), SURVIVED (tests passed = coverage gap or equivalent mutant),
// SKIPPED (find text not unique / file dirty), ERROR (vitest could not run).
/* eslint-disable no-console */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Mutation { name: string; file: string; find: string; replace: string; tests: string[]; note?: string; expect?: 'kill' | 'survive' }
interface JournalEntry { file: string; backup: string; sha: string; name: string; at: string }
interface Result { table: string; name: string; file: string; outcome: 'KILLED' | 'SURVIVED' | 'SKIPPED' | 'ERROR'; detail: string; seconds: number; expected: boolean }

const CLIENT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(CLIENT, '..');
const MUT_DIR = resolve(CLIENT, 'scripts/mutations');
const JOURNAL = resolve(MUT_DIR, '.journal.json');
const BACKUPS = resolve(MUT_DIR, '.backup');

const sha = (buf: Buffer | string): string => createHash('sha256').update(buf).digest('hex');
const readJournal = (): JournalEntry[] => (existsSync(JOURNAL) ? (JSON.parse(readFileSync(JOURNAL, 'utf8')) as JournalEntry[]) : []);
const writeJournal = (entries: JournalEntry[]): void => {
  if (entries.length === 0) { if (existsSync(JOURNAL)) unlinkSync(JOURNAL); return; }
  writeFileSync(JOURNAL, JSON.stringify(entries, null, 1));
};

let logFile: string | undefined;
const log = (line: string): void => { if (logFile) appendFileSync(logFile, line + '\n'); };

/** Put one journalled file back and drop its journal entry once the bytes are verified. */
function restoreEntry(entry: JournalEntry): boolean {
  const abs = resolve(REPO, entry.file);
  if (!existsSync(entry.backup)) { console.error(`!!! backup missing for ${entry.file}: ${entry.backup}`); return false; }
  copyFileSync(entry.backup, abs);
  const ok = sha(readFileSync(abs)) === entry.sha;
  if (!ok) { console.error(`!!! restore of ${entry.file} does not match the journalled checksum`); return false; }
  writeJournal(readJournal().filter((e) => !(e.file === entry.file && e.backup === entry.backup)));
  unlinkSync(entry.backup);
  log(`RESTORED ${entry.file}`);
  return true;
}

function restoreAll(): boolean {
  const open = readJournal();
  if (open.length === 0) { console.log('journal clean: nothing to restore'); return true; }
  let ok = true;
  for (const e of open) {
    const done = restoreEntry(e);
    console.log(`${done ? 'restored' : 'FAILED to restore'} ${e.file} (mutation "${e.name}" from ${e.at})`);
    ok = ok && done;
  }
  return ok;
}

const isDirty = (file: string): boolean => {
  try { return execFileSync('git', ['status', '--porcelain', '--', file], { cwd: REPO, encoding: 'utf8' }).trim() !== ''; }
  catch { return false; }
};

function runOne(table: string, m: Mutation, timeoutS: number, forceDirty: boolean): Result {
  const base = { table, name: m.name, file: m.file, expected: true };
  const abs = resolve(REPO, m.file);
  const t0 = Date.now();
  const secs = (): number => Math.round((Date.now() - t0) / 100) / 10;
  if (!existsSync(abs)) return { ...base, outcome: 'SKIPPED', detail: 'file not found', seconds: 0, expected: false };
  const wasDirty = isDirty(m.file);
  if (wasDirty && !forceDirty) return { ...base, outcome: 'SKIPPED', detail: 'file has uncommitted changes', seconds: 0, expected: false };
  const original = readFileSync(abs);
  const text = original.toString('utf8');
  const count = text.split(m.find).length - 1;
  if (count !== 1) return { ...base, outcome: 'SKIPPED', detail: `find text occurs ${count} times (need exactly 1)`, seconds: 0, expected: false };
  if (m.find === m.replace) return { ...base, outcome: 'SKIPPED', detail: 'find equals replace', seconds: 0, expected: false };

  mkdirSync(BACKUPS, { recursive: true });
  const entry: JournalEntry = { file: m.file, backup: resolve(BACKUPS, `${m.file.replace(/[\\/]/g, '_')}.${Date.now()}`), sha: sha(original), name: m.name, at: new Date().toISOString() };
  // Journal and backup FIRST, mutation second: a kill between the two leaves an (idempotent) restore.
  copyFileSync(abs, entry.backup);
  writeJournal([...readJournal(), entry]);
  log(`MUTATING ${m.file} : ${m.name} : backup ${entry.backup}`);
  let outcome: Result['outcome'] = 'ERROR';
  let detail = '';
  try {
    writeFileSync(abs, text.replace(m.find, () => m.replace));
    const run = spawnSync('npx', ['vitest', 'run', ...m.tests], { cwd: CLIENT, encoding: 'utf8', timeout: timeoutS * 1000, env: { ...process.env, CI: '1', NO_COLOR: '1' } });
    const out = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
    const summary = /Tests\s+(.*)/.exec(out)?.[1]?.trim() ?? '';
    if (run.error) { outcome = 'ERROR'; detail = String(run.error.message); }
    else if (run.status === 0) { outcome = 'SURVIVED'; detail = summary; }
    else if (/\b\d+ failed\b/.test(summary)) {
      outcome = 'KILLED';
      const first = /(?:×|✗|FAIL)\s+(.*)/.exec(out)?.[1]?.trim() ?? summary;
      detail = first.slice(0, 110);
    } else if (/Transform failed|SyntaxError|Unexpected token|Expected ".*" but found/.test(out)) {
      // the mutated file does not compile: that proves nothing about the tests
      outcome = 'ERROR'; detail = 'mutant does not compile: ' + (/(?:Transform failed|SyntaxError|Unexpected token)[^\n]*/.exec(out)?.[0] ?? '').slice(0, 80);
    } else if (/Failed Suites|FAIL /.test(out)) {
      // a suite threw while collecting (module-level fixture code hit the broken behaviour)
      outcome = 'KILLED'; detail = 'suite failed while loading: ' + (/Error: [^\n]*/.exec(out)?.[0] ?? '').slice(0, 80);
    } else { outcome = 'ERROR'; detail = (out.trim().split('\n').pop() ?? '').slice(0, 110); }
  } finally {
    if (!restoreEntry(entry)) { console.error(`!!! ${m.file} could not be restored — run with --restore`); process.exitCode = 3; }
    else if (!wasDirty && isDirty(m.file)) { console.error(`!!! ${m.file} differs from git after restore`); process.exitCode = 3; }
  }
  const expected = m.expect === 'survive' ? outcome === 'SURVIVED' : outcome === 'KILLED';
  return { ...base, outcome, detail, seconds: secs(), expected };
}

function main(): void {
  const argv = process.argv.slice(2).filter((a) => a !== '--');
  const tables: string[] = [];
  let only: string | undefined;
  let timeoutS = 120;
  let restoreOnly = false;
  let forceDirty = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--restore') restoreOnly = true;
    else if (a === '--force-dirty') forceDirty = true;
    else if (a === '--only') only = argv[++i];
    else if (a === '--log') logFile = resolve(process.cwd(), argv[++i]!);
    else if (a === '--timeout') timeoutS = Number(argv[++i]);
    else tables.push(a);
  }
  if (restoreOnly) { process.exitCode = restoreAll() ? 0 : 3; return; }
  if (readJournal().length > 0) {
    console.error('an earlier run left a mutation behind — restoring it first');
    if (!restoreAll()) { process.exitCode = 3; return; }
  }
  if (tables.length === 0) { console.error('usage: vite-node scripts/mutation-check.ts -- <table.json>... [--only s] [--log f] | --restore'); process.exitCode = 2; return; }

  // Restore on Ctrl-C / polite termination too (finally blocks do not run on signals).
  const onSignal = (): void => { restoreAll(); process.exit(130); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const results: Result[] = [];
  for (const t of tables) {
    const muts = JSON.parse(readFileSync(resolve(process.cwd(), t), 'utf8')) as Mutation[];
    const label = t.replace(/^.*[\\/]/, '').replace(/\.json$/, '');
    for (const m of muts) {
      if (only && !m.name.includes(only)) continue;
      const r = runOne(label, m, timeoutS, forceDirty);
      results.push(r);
      console.log(`${r.outcome.padEnd(8)} ${label} | ${m.name} | ${r.detail}`);
      if (process.exitCode === 3) break;
    }
    if (process.exitCode === 3) break;
  }

  const w = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n));
  console.log('\n' + [w('table', 18), w('mutation', 58), w('file', 44), w('result', 9), 's'].join(' | '));
  console.log('-'.repeat(140));
  for (const r of results) console.log([w(r.table, 18), w(r.name, 58), w(r.file.replace(/^client\/src\//, ''), 44), w(r.outcome + (r.expected ? '' : ' !'), 9), r.seconds.toFixed(1)].join(' | '));
  const n = (o: Result['outcome']): number => results.filter((r) => r.outcome === o).length;
  console.log(`\n${results.length} mutations: ${n('KILLED')} killed, ${n('SURVIVED')} survived, ${n('SKIPPED')} skipped, ${n('ERROR')} errors`);
  const unexpected = results.filter((r) => !r.expected);
  if (unexpected.length > 0) {
    console.log('needs attention (not the expected outcome):');
    for (const r of unexpected) console.log(`  ${r.outcome} ${r.table} | ${r.name} | ${r.detail}`);
    if (!process.exitCode) process.exitCode = 1;
  }
}

main();
