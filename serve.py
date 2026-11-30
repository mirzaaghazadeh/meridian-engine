"""Local dev server for Meridian. The stock `python -m http.server` has a listen
backlog of 5 and drops connections when the browser fetches ~25 ES modules at once."""
import http.server
import os
import sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8123


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")  # always serve fresh code while developing
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


print(f"Meridian running at http://localhost:{port}  (Ctrl+C or close this window to stop)")
Server(("127.0.0.1", port), Handler).serve_forever()
