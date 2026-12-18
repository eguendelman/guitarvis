"""Fetch pinned public assets, then serve just the web directory on loopback."""

import argparse
import base64
import hashlib
import io
import tarfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen

WEB = Path(__file__).resolve().parent / "web"
VENDOR = WEB / "vendor"
PACKAGE = "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.22-rc.20250304.tgz"
INTEGRITY = "dElxVXMFGthshfIj+qAVm8KE2jmNo2p8oXFib8WzEjb7GNaX/ClWBc8UJfoSZwjEMVrdHJ4YUfa7P3ifl6MIWw=="
MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
FILES = {
    "vision_bundle.mjs": "3252b10e0fd26c4095e4b6ee545c1c898120b3a3813388ecd4876abe6f1399a9",
    "wasm/vision_wasm_internal.js": "4a97e2520ba506c680ecd6ba6acfb146888afa0e2746d57f205352bc6ebb82eb",
    "wasm/vision_wasm_internal.wasm": "f00ec4731faa23b3e714d00e88d4d10e2df5c0a427d3a2b4ae6e3526fdd14ef7",
    "hand_landmarker.task": "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
}


def fetch(url):
    print("Downloading", url, flush=True)
    with urlopen(url, timeout=60) as response:
        return response.read()


def prepare():
    missing = {
        name
        for name, digest in FILES.items()
        if not (VENDOR / name).is_file()
        or hashlib.sha256((VENDOR / name).read_bytes()).hexdigest() != digest
    }
    if not missing:
        return
    files = {}
    if "hand_landmarker.task" in missing:
        files["hand_landmarker.task"] = fetch(MODEL)
    if missing - files.keys():
        package = fetch(PACKAGE)
        if hashlib.sha512(package).digest() != base64.b64decode(INTEGRITY):
            raise ValueError("MediaPipe archive integrity mismatch")
        with tarfile.open(fileobj=io.BytesIO(package), mode="r:gz") as archive:
            for name in missing - files.keys():
                files[name] = archive.extractfile("package/" + name).read()
    for name, data in files.items():
        if hashlib.sha256(data).hexdigest() != FILES[name]:
            raise ValueError(f"Integrity mismatch: {name}")
        target = VENDOR / name
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_suffix(".part")
        temp.write_bytes(data)
        temp.replace(target)


class WebHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".wasm": "application/wasm",
    }

    def end_headers(self):
        self.send_header("Permissions-Policy", "camera=(self), microphone=(self)")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; connect-src 'self' blob:; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    prepare()
    if args.prepare_only:
        print("Verified all four assets.")
        return
    with ThreadingHTTPServer(
        ("127.0.0.1", args.port), partial(WebHandler, directory=str(WEB))
    ) as server:
        print(
            f"Guitarvis: http://127.0.0.1:{server.server_port}/  (Ctrl+C to stop)",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
