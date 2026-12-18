"""Exercise Guitarvis with simulated inputs on both root and subpath deployments."""

import argparse
import os
import secrets
import shutil
import subprocess
import tempfile
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

from serve import prepare, WEB, WebHandler


class TestHandler(WebHandler):
    def do_GET(self):
        if not self.path.startswith(self.server.prefix + "/"):
            self.send_error(404)
            return
        self.path = self.path.removeprefix(self.server.prefix)
        mime = "text/javascript"
        if self.path in ("/live/", "/player/", "/editor/"):
            mime = "text/html; charset=utf-8"
            html = (WEB / self.path.strip("/") / "index.html").read_text(
                encoding="utf-8"
            )
            tag = '<script type="module" src="../smoke.js"></script>'
            content = html.replace("</head>", tag + "</head>").encode()
        elif self.path in ("/smoke.js", "/studio.test.js"):
            content = Path(__file__).with_name(self.path[1:]).read_bytes()
        elif self.path in self.server.fixtures:
            content = self.server.fixtures[self.path].read_bytes()
            mime = "application/octet-stream"
        else:
            return super().do_GET()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self):
        if self.path != "/result":
            self.send_error(404)
            return
        self.server.result = self.rfile.read(
            min(int(self.headers["Content-Length"]), 4096)
        ).decode()
        self.send_response(204)
        self.end_headers()
        self.server.done.set()


def find_browser():
    for name in ("google-chrome", "chromium", "chrome", "msedge"):
        if exe := shutil.which(name):
            return exe
    for base in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        for path in (
            "Google/Chrome/Application/chrome.exe",
            "Microsoft/Edge/Application/msedge.exe",
        ):
            exe = Path(os.getenv(base, "")) / path
            if exe.is_file():
                return str(exe)
    return None


def check(args, prefix, page):
    with ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(TestHandler, directory=str(WEB))
    ) as server, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        server.prefix = prefix
        server.done = threading.Event()
        server.result = "Timed out waiting for the browser"
        server.fixtures = {}
        token = ""
        if args.video and page != "live":
            token = secrets.token_hex(16)
            server.fixtures = {
                f"/{token}.mp4": args.video,
                f"/{token}.json": args.tracks,
            }
        threading.Thread(target=server.serve_forever, daemon=True).start()
        command = [
            args.browser,
            "--headless",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--use-fake-device-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
            "--window-size=1400,960",
            f"--user-data-dir={profile}",
            f"http://127.0.0.1:{server.server_port}{prefix}/{page}/#{token}",
        ]
        with subprocess.Popen(command) as browser:
            try:
                server.done.wait(100)
            finally:
                server.shutdown()
                if browser.poll() is None:
                    browser.terminate()
        if not server.result.startswith("PASS:"):
            raise SystemExit(server.result)
        print(f"{prefix}/{page}/ {server.result}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", default=find_browser())
    parser.add_argument(
        "--video", type=Path, help="Optional short local H.264 MP4 for real-clip tests"
    )
    parser.add_argument("--tracks", type=Path, help="Matching annotations for --video")
    args = parser.parse_args()
    if not args.browser:
        parser.error("Specify --browser with a Chrome or Edge executable")
    if bool(args.video) != bool(args.tracks):
        parser.error("Provide both --video and --tracks or neither")
    prepare()
    for prefix, page in [
        ("", "player"),
        ("/guitarvis", "editor"),
        ("", "live"),
        ("/guitarvis", "live"),
    ]:
        check(args, prefix, page)


if __name__ == "__main__":
    main()
