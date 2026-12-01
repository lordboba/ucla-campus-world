"""Tiny localhost receiver for sv_browser.js: the Maps tab POSTs stitched panoramas here.

    python procgen/streetview/sv_receiver.py OUT_DIR [--port 8765]

POST /save?name=pano_<id>_z3.jpg  (body = file bytes) -> OUT_DIR/<name>. Answers CORS and Chrome's
private-network preflight so an https://www.google.com page may post to 127.0.0.1. Only plain file
names are accepted; nothing else is served.
"""

import argparse
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

OUT = None


class H(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Private-Network', 'true')

    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()

    def do_POST(self):
        q = parse_qs(urlparse(self.path).query)
        name = (q.get('name') or [''])[0]
        if not re.fullmatch(r'[A-Za-z0-9_\-.]{1,120}', name) or '..' in name:
            self.send_response(400); self._cors(); self.end_headers(); return
        n = int(self.headers.get('Content-Length', 0))
        data = self.rfile.read(n)
        with open(os.path.join(OUT, name), 'wb') as f:
            f.write(data)
        self.send_response(200); self._cors(); self.end_headers()
        self.wfile.write(b'ok')
        print('saved', name, len(data), flush=True)

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--port', type=int, default=8765)
    a = ap.parse_args()
    OUT = os.path.abspath(a.out)
    os.makedirs(OUT, exist_ok=True)
    ThreadingHTTPServer(('127.0.0.1', a.port), H).serve_forever()
