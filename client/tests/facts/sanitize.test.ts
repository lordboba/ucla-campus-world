import { describe, expect, it } from 'vitest';
import { escapeHtml, factBadges, isLegend, linkHost, normaliseText, safeHttpUrl, safeLink } from '../../src/facts/sanitize.ts';

describe('link sanitising', () => {
  it('accepts absolute http(s) URLs and normalises them', () => {
    expect(safeHttpUrl('https://en.wikipedia.org/wiki/Royce_Hall')).toBe('https://en.wikipedia.org/wiki/Royce_Hall');
    expect(safeHttpUrl('  http://www.ucla.edu/about  ')).toBe('http://www.ucla.edu/about');
    expect(safeHttpUrl('HTTPS://Newsroom.UCLA.edu/a?b=1#c')).toBe('https://newsroom.ucla.edu/a?b=1#c');
    expect(safeHttpUrl('https://en.wikipedia.org/wiki/Drake_Stadium_(UCLA)')).toBe('https://en.wikipedia.org/wiki/Drake_Stadium_(UCLA)');
  });

  it('rejects everything that is not a plain http(s) link', () => {
    const bad: unknown[] = [
      'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', 'file:///etc/passwd',
      'ftp://example.org/x', 'blob:https://example.org/1', '//example.org/x', '/relative/path', 'example.org', 'https://', 'http:///x',
      'https://user:pass@example.org/', 'https://example.org/a b', 'https://exa\nmple.org/', 'java\tscript:alert(1)', 'https://localhost/x',
      'https:example.org', 'http:/example.org', '', '   ', null, undefined, 42, {}, 'https://example.org/' + 'a'.repeat(2100),
    ];
    for (const b of bad) expect(safeHttpUrl(b), String(b)).toBeNull();
  });

  it('shows the hostname without www, and nothing for unsafe links', () => {
    expect(linkHost('https://www.library.ucla.edu/visit/locations/powell-library')).toBe('library.ucla.edu');
    expect(linkHost('https://en.wikipedia.org/wiki/ARPANET')).toBe('en.wikipedia.org');
    expect(linkHost('javascript:alert(1)')).toBe('');
    expect(safeLink('https://www.rosebowlstadium.com/history')).toEqual({ href: 'https://www.rosebowlstadium.com/history', host: 'rosebowlstadium.com' });
    expect(safeLink('javascript:void(0)')).toBeNull();
    expect(safeLink('')).toBeNull();
  });
});

describe('text escaping', () => {
  it('escapes all HTML-significant characters', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(escapeHtml("Founders' Rock & <b>")).toBe('Founders&#39; Rock &amp; &lt;b&gt;');
    expect(escapeHtml('plain')).toBe('plain');
    expect(escapeHtml(escapeHtml('&'))).toBe('&amp;amp;');
  });

  it('normaliseText folds case, accents and whitespace for search', () => {
    expect(normaliseText('  Café   DE  Neve\n')).toBe('cafe de neve');
  });
});

describe('legend badge logic', () => {
  it('the badge shows when legend is true or the category is legend', () => {
    expect(isLegend({ legend: true, category: 'history' })).toBe(true);
    expect(isLegend({ category: 'legend' })).toBe(true);
    expect(isLegend({ legend: false, category: 'history' })).toBe(false);
    expect(isLegend({ category: 'sports' })).toBe(false);
    expect(isLegend({ legend: 'yes' as unknown as boolean, category: 'sports' })).toBe(false); // only a real boolean true counts
  });

  it('a legend keeps its category chip unless the category is itself "legend"', () => {
    expect(factBadges({ category: 'history' })).toEqual({ chip: 'history', legend: false });
    expect(factBadges({ category: 'history', legend: true })).toEqual({ chip: 'history', legend: true });
    expect(factBadges({ category: 'legend', legend: true })).toEqual({ chip: null, legend: true });
    expect(factBadges({ category: 'legend' })).toEqual({ chip: null, legend: true });
  });
});
