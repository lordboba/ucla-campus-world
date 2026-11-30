// Text and link hygiene. Everything the module shows comes from data files, but it is still treated as
// untrusted: text only ever reaches the DOM through textContent (or escapeHtml when a string is required),
// and links are restricted to absolute http(s) URLs.

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ESC[c]);
}

/**
 * Returns a normalised absolute http(s) URL, or null for anything else (javascript:, data:, relative paths,
 * protocol-relative URLs, URLs with credentials, control characters, garbage).
 */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 2048) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname || !u.hostname.includes('.')) return null;
  return u.href;
}

/** Hostname to display for a link ("www." stripped), or '' when the URL is not a safe http(s) URL. */
export function linkHost(raw: unknown): string {
  const safe = safeHttpUrl(raw);
  if (!safe) return '';
  return new URL(safe).hostname.replace(/^www\./i, '');
}

export interface SafeLink { href: string; host: string; }

export function safeLink(raw: unknown): SafeLink | null {
  const href = safeHttpUrl(raw);
  return href ? { href, host: linkHost(href) } : null;
}

/** Whether a fact should carry the "Campus legend" badge. */
export function isLegend(fact: { legend?: boolean; category?: string }): boolean {
  return fact.legend === true || fact.category === 'legend';
}

/** Collapses whitespace and trims; used for search matching. */
export function normaliseText(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * What a card / almanac row shows above the title: the category chip and/or the "Campus legend" badge.
 * A fact whose category is itself 'legend' gets only the badge (the chip would just repeat it).
 */
export function factBadges(fact: { legend?: boolean; category: string }): { chip: string | null; legend: boolean } {
  const legend = isLegend(fact);
  return { chip: legend && fact.category === 'legend' ? null : fact.category, legend };
}
