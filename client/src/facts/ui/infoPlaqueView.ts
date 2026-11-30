// DOM version of the building / dorm info plaque (the canvas version for 3D walls is drawInfoPlaque).

import type { InfoPlaqueModel } from '../infoPlaque.ts';
import { el, sourceLink } from './dom.ts';
import { injectFactsStyles } from './styles.ts';

export function renderInfoPlaque(model: InfoPlaqueModel): HTMLDivElement {
  injectFactsStyles();
  const dl = el('dl');
  for (const r of model.rows) dl.append(el('dt', '', r.label), el('dd', '', r.value));
  const root = el('div', 'fx-root fx-plaque', el('h3', '', model.title), el('div', 'fx-plaque-sub', model.subtitle), dl);
  if (model.note) root.append(el('div', 'fx-plaque-note', model.note));
  if (model.source) root.append(sourceLink(model.source, 'fx-plaque-src'));
  return root;
}
