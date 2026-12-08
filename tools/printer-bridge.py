#!/usr/bin/env python3
"""Local bridge: the Command Center page asks http://localhost:8765/ for the printer's status.
Only listens on this Mac (127.0.0.1). Caches each reading for 5 seconds."""
import json, sys, os, time
from http.server import BaseHTTPRequestHandler, HTTPServer
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from printer_status import read_printer, control_printer

PORT = int(os.environ.get('CC_PRINTER_PORT', '8765'))
# cc-sec-2026-12-05: only the Command Center page may talk to this bridge.
ALLOWED_ORIGINS = {'https://commandcenter12.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'}
ALLOWED_ORIGINS |= {o.strip() for o in os.environ.get('CC_PRINTER_ORIGINS', '').split(',') if o.strip()}
_cache = {'t': 0, 'body': None}

class H(BaseHTTPRequestHandler):
    def _origin_ok(self):
        o = self.headers.get('Origin')
        return o is None or o in ALLOWED_ORIGINS   # no Origin = same machine (curl, scripts)

    def _deny(self):
        self.send_response(403); self.send_header('Content-Type', 'application/json'); self.send_header('Vary', 'Origin'); self.end_headers()
        self.wfile.write(b'{"error":"origin not allowed"}')

    def _cors(self):
        o = self.headers.get('Origin')
        if o in ALLOWED_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', o)
            self.send_header('Access-Control-Allow-Private-Network', 'true')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Allow-Headers', 'X-CC, Content-Type')
        self.send_header('Vary', 'Origin')

    def do_OPTIONS(self):
        if not self._origin_ok(): return self._deny()
        self.send_response(204); self._cors(); self.end_headers()

    def do_POST(self):
        # A custom header forces browsers to ask first (preflight), so other sites cannot fire a plain form POST.
        if not self._origin_ok() or self.headers.get('X-CC') != '1': return self._deny()
        action = self.path.strip('/').split('?')[0]
        query = self.path.split('?', 1)[1] if '?' in self.path else ''
        if action == 'cancel' and query != 'confirm=yes':
            self.send_response(400); self._cors(); self.end_headers()
            self.wfile.write(b'{"error":"cancel needs ?confirm=yes"}'); return
        try:
            reply = control_printer(action)
            code, body = 200, {'ok': True, 'action': action, 'reply': reply.strip()}
        except Exception as e:
            code, body = 503, {'ok': False, 'action': action, 'error': str(e)}
        _cache.update(t=0, body=None)
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self._cors(); self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def do_GET(self):
        if not self._origin_ok(): return self._deny()
        if time.time() - _cache['t'] > 5 or _cache['body'] is None:
            try:
                body = json.dumps(read_printer())
                _cache.update(t=time.time(), body=body)
            except Exception as e:
                body = json.dumps({'error': f'printer did not answer: {e}'})
                self.send_response(503); self.send_header('Content-Type', 'application/json'); self._cors(); self.end_headers()
                self.wfile.write(body.encode()); return
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self._cors(); self.end_headers()
        self.wfile.write(_cache['body'].encode())

    def log_message(self, *a):
        pass

if __name__ == '__main__':
    HTTPServer(('127.0.0.1', PORT), H).serve_forever()
