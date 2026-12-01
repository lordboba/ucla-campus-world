/**
 * Every module under client/src must be reachable from the game (src/main.ts).
 *
 * Why: agents kept building feature modules beside the game and never wiring them in (669a0c2 deleted 67 files /
 * 11,477 lines nothing imported; 8b5fece, ffcc6ad, dc73c9c, 7517efb were "wire X into the real game" catch-ups).
 * A module only a harness page or a test imports is not in the game.
 *
 * Fix a failure by importing the module from the game (usually its client/src/app/features/<name>.ts register()),
 * or delete it. Modules already outside the game when this check landed are in scripts/reachable-baseline.txt (it may
 * only shrink). A new exception goes in the module's own header (see EXC below). Run: npm --prefix client run check:reachable
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const ENTRY = join(src, 'main.ts');
const BASELINE = join(root, 'scripts', 'reachable-baseline.txt');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|js)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const SPEC = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g;

function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  for (const p of [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

// import.meta.glob('./dir/*.ts') / (['./a/*.ts', '!./a/x.ts']): Vite's lazy module lists count as imports.
const GLOB = /import\.meta\.glob(?:<[^(]*>)?\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*")/g;
function globFiles(from: string, arg: string): string[] {
  const pats = [...arg.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]!);
  const toRe = (p: string): RegExp => new RegExp(`^${resolve(dirname(from), p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.*/)?').replace(/\*/g, '[^/]*')}$`);
  const inc = pats.filter((p) => !p.startsWith('!') && /\.(ts|js)$/.test(p)).map(toRe);
  const exc = pats.filter((p) => p.startsWith('!')).map((p) => toRe(p.slice(1)));
  if (!inc.length) return [];
  return walk(src).filter((f) => inc.some((r) => r.test(f)) && !exc.some((r) => r.test(f)));
}

const seen = new Set<string>();
const stack = [ENTRY];
while (stack.length) {
  const f = stack.pop()!;
  if (seen.has(f)) continue;
  seen.add(f);
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(SPEC)) {
    const r = resolveSpec(f, (m[1] ?? m[2] ?? m[3] ?? m[4])!);
    if (r && r.startsWith(src)) stack.push(r);
  }
  for (const m of text.matchAll(GLOB)) stack.push(...globFiles(f, m[1]!));
}

// Pages under harness/*.html are their own entries: their entry file may sit outside the game, but everything it
// imports is still checked from src/main.ts.
const harnessEntries = new Set(readdirSync(join(root, 'harness')).filter((n) => n.endsWith('.html'))
  .flatMap((n) => [...readFileSync(join(root, 'harness', n), 'utf8').matchAll(/src="\/(src\/[^"]+\.ts)"/g)].map((m) => m[1]!)));

// Modules that were already outside the game when this check landed. The list may only shrink.
const baseline = new Set(readFileSync(BASELINE, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean));

// A new exception goes on the module's own first lines:
//   // reachable-exception: <reason>; expires YYYY-MM-DD; approved-by <human>
const EXC = /reachable-exception:\s*(.+?);\s*expires\s+(\d{4}-\d{2}-\d{2});\s*approved-by\s+(\S+)/;

const today = new Date().toISOString().slice(0, 10);
const unreached = walk(src).map((f) => relative(root, f)).filter((f) => !seen.has(join(root, f)) && !harnessEntries.has(f)).sort();
const problems: string[] = [];
for (const f of unreached) {
  if (baseline.has(f)) continue;
  const exc = EXC.exec(readFileSync(join(root, f), 'utf8').split('\n').slice(0, 12).join('\n'));
  if (!exc) problems.push(`${f}: not imported by the game (src/main.ts). Wire it in from src/app/features/<feature>.ts, or delete it.`);
  else if (exc[2]! < today) problems.push(`${f}: reachable-exception expired ${exc[2]}. Wire it in or delete it.`);
}
for (const f of baseline) {
  if (!unreached.includes(f)) problems.push(`scripts/reachable-baseline.txt: ${f} is in the game or gone now; delete its line.`);
}

if (problems.length) {
  console.error(`check:reachable: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`check:reachable: ${seen.size} modules reachable from src/main.ts; ${baseline.size} baseline, ${harnessEntries.size} harness entries`);
