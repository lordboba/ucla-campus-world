"""Aggregate reviewer scores for a benchmark round.

    python procgen/eval_report.py ROUND        # data/procgen/eval/<ROUND>/scores/*.json -> report
"""

import collections
import glob
import json
import os
import statistics as st
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
EVAL = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'data', 'procgen', 'eval')


def main(rnd):
    d = os.path.join(EVAL, rnd)
    rows = []
    for f in sorted(glob.glob(os.path.join(d, 'scores', '*.json'))):
        try:
            rows += json.load(open(f))
        except Exception as e:  # noqa: BLE001
            print('bad', f, e)
    tiles = [r for r in rows if r['id'].startswith('tile_')]
    views = [r for r in rows if not r['id'].startswith('tile_')]
    print('%s: %d sheets | mean %.1f | views %.1f (%d) | tiles %.1f (%d)' % (
        rnd, len(rows), st.mean(r['score'] for r in rows), st.mean(r['score'] for r in views) if views else 0, len(views),
        st.mean(r['score'] for r in tiles) if tiles else 0, len(tiles)))
    sub = collections.defaultdict(list)
    for r in rows:
        for k, v in (r.get('sub') or {}).items():
            sub[k].append(v)
    print('parts (of 35/25/25/15):', {k: round(st.mean(v), 1) for k, v in sub.items()})
    cat, sev = collections.Counter(), collections.Counter()
    for r in rows:
        for i in r.get('issues', []):
            cat[i.get('category')] += 1; sev[i.get('category')] += i.get('severity', 1)
    print('issues by category (count, severity-weighted):')
    for c, _ in sev.most_common():
        print('  %-14s %4d %4d' % (c, cat[c], sev[c]))
    print('worst views:', [(r['id'], r['score']) for r in sorted(views, key=lambda r: r['score'])[:12]])
    by_slug = collections.defaultdict(list)
    for r in views:
        by_slug[r['id'].split('__')[0]].append(r['score'])
    json.dump(dict(rows=rows, by_slug={k: st.mean(v) for k, v in by_slug.items()}), open(os.path.join(d, 'report.json'), 'w'), indent=1)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'r0')
