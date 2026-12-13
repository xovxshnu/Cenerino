#!/usr/bin/env python3
"""Serve only Cenerino's browser assets on loopback for local use."""
from __future__ import annotations

import argparse
import errno
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PUBLIC_FILES = {
    "index.html",
    "styles.css",
    "app.js",
    "native-save.js",
    "video-remux.js",
    "www/video-remux.js",
    "www/native-save.js",
    "audio-processing.js",
    "audio-worker.mjs",
    "audio-alignment.mjs",
    "realtime-processor.js",
    "realtime-worklet.js",
    "realtime-worker.mjs",
    "vendor/gtcrn/index.mjs",
    "vendor/gtcrn/gtcrn.wasm",
    "vendor/gtcrn/LICENSE",
    "vendor/gtcrn/NOTICE.txt",
    "vendor/deepfilternet3/df.mjs",
    "vendor/deepfilternet3/df_bg.wasm",
    "vendor/deepfilternet3/DeepFilterNet3_onnx.model",
    "vendor/deepfilternet3/LICENSE-MIT",
    "vendor/deepfilternet3/LICENSE-APACHE",
    "vendor/deepfilternet3/NOTICE.txt",
    "favicon.svg",
    "assets/cenerino-emblem.png",
    "assets/cenerino-mark.png",
    "demo-compare.js",
    "assets/demo/before.mp3",
    "assets/demo/after.mp3",
    "assets/demo/demo.json",
    "assets/demo/ATTRIBUTION.txt",
}


class CenerinoHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _is_public_asset(self) -> bool:
        path = unquote(urlsplit(self.path).path).lstrip("/")
        return path in PUBLIC_FILES or path == ""

    def do_GET(self):
        requested = unquote(urlsplit(self.path).path).lstrip("/")
        if requested == "native-save.js":
            self.path = "/www/native-save.js"
        if requested == "video-remux.js":
            self.path = "/www/video-remux.js"
        if not self._is_public_asset():
            self.send_error(404, "Not found")
            return
        super().do_GET()

    def do_HEAD(self):
        requested = unquote(urlsplit(self.path).path).lstrip("/")
        if requested == "native-save.js":
            self.path = "/www/native-save.js"
        if requested == "video-remux.js":
            self.path = "/www/video-remux.js"
        if not self._is_public_asset():
            self.send_error(404, "Not found")
            return
        super().do_HEAD()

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
