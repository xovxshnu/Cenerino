#!/usr/bin/env python3
"""Serve only Cenerino's browser assets on loopback for local use."""
from __future__ import annotations

import argparse
import errno
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# run.sh builds the public site into www/ first (pages get their shared header and footer there),
# so serve that folder and nothing else from the project.
PUBLIC = ROOT / "www"


class CenerinoHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def list_directory(self, path):
        self.send_error(404, "Not found")
        return None

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        print(f"[Cenerino] {self.address_string()} - {format % args}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Cenerino on localhost")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    parser.add_argument("--port-attempts", type=int, default=20)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if args.port_attempts < 1:
        parser.error("--port-attempts must be at least 1")

    if not (PUBLIC / "index.html").exists():
        raise SystemExit("www/ is missing. Run: npm run build:www")

    server = None
    selected_port = None
    for port in range(args.port, min(args.port + args.port_attempts, 65536)):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), CenerinoHandler)
            selected_port = port
            break
        except OSError as error:
            if error.errno != errno.EADDRINUSE:
                raise

    if server is None:
        raise SystemExit(
            f"Could not find a free localhost port in {args.port}-"
            f"{min(args.port + args.port_attempts - 1, 65535)}. "
            "Stop another server or set PORT to a free port."
        )

    server.daemon_threads = True
    print(f"Cenerino is running at http://127.0.0.1:{selected_port}", flush=True)
    print("This server is bound to this computer only. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Cenerino server…", flush=True)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
