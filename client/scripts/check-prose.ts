/**
 * No em dashes (—) in text the player can read.
 *
 * Why: the game's text kept picking up em dashes and the mannered style that comes with them ("X — Y"). Player text
 * should be plain sentences. Use a period, a comma, a colon or parentheses instead.
 *
 * Checks every string and template literal under client/src (comments are fine), the published fun facts and the
 * credits page. Run: npm --prefix client run check:prose
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EM_DASH = '—';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && !name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

const problems: string[] = [];

for (const file of walk(join(root, 'src'))) {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(EM_DASH)) continue;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    const isText = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
    if (isText && node.getText(sf).includes(EM_DASH)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      problems.push(`${relative(root, file)}:${line}: ${node.getText(sf).slice(0, 120)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const facts = JSON.parse(readFileSync(join(root, 'public/world/facts.json'), 'utf8')) as { facts: { id: string; text: string }[] };
for (const f of facts.facts) if (f.text.includes(EM_DASH)) problems.push(`public/world/facts.json fact ${f.id}: ${f.text.slice(0, 120)}`);

for (const page of ['index.html', 'public/credits.html']) {
  readFileSync(join(root, page), 'utf8').split('\n').forEach((l, i) => {
    if (l.includes(EM_DASH)) problems.push(`${page}:${i + 1}: ${l.trim().slice(0, 120)}`);
  });
}

if (problems.length) {
  console.error(`[check:prose] ${problems.length} player-facing text(s) use an em dash (—). Rewrite with a period, comma, colon or parentheses:`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log('[check:prose] no em dashes in player-facing text');
