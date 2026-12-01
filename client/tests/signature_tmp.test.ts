import { it } from 'vitest';
import demo, { DEMO_CLASSROOMS } from '../src/interior/signature/buildings/_demo.ts';
import { compileSignature } from '../src/interior/signature/author.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';
it('demo', () => {
  const t = Date.now();
  const L = compileSignature(demo, { classrooms: DEMO_CLASSROOMS });
  const r = validateSignature(L);
  console.log(Date.now() - t, 'ms', JSON.stringify(r, null, 1));
});
