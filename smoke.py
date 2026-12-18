"""Check both a custom domain's root and a project site's subdirectory in Chrome."""

import argparse
import os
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
        if self.path == "/":
            html = (WEB / "index.html").read_text(encoding="utf-8")
            content = html.replace(
                "</head>", '<script type="module" src="./smoke.js"></script></head>'
            ).encode()
        elif self.path == "/smoke.js":
            content = Path(__file__).with_name("smoke.js").read_bytes()
        else:
            return super().do_GET()
        self.send_response(200)
        self.send_header(
            "Content-Type",
            "text/html; charset=utf-8" if self.path == "/" else "text/javascript",
        )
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


def check(executable, prefix):
    with ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(TestHandler, directory=str(WEB))
    ) as server, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        server.prefix = prefix
        server.done = threading.Event()
        server.result = "Timed out waiting for the browser"
        threading.Thread(target=server.serve_forever, daemon=True).start()
        command = [
            executable,
            "--headless",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--use-fake-device-for-media-stream",
            # The simulated button click has no physical user gesture to start Web Audio.
            "--autoplay-policy=no-user-gesture-required",
            f"--user-data-dir={profile}",
            f"http://127.0.0.1:{server.server_port}{prefix}/",
        ]
        with subprocess.Popen(command) as browser:
            try:
                server.done.wait(40)
            finally:
                server.shutdown()
                if browser.poll() is None:
                    browser.terminate()
        if not server.result.startswith("PASS:"):
            raise SystemExit(server.result)
        print(f"{prefix}/ {server.result}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", default=find_browser())
    args = parser.parse_args()
    if not args.browser:
        parser.error("Specify --browser with a Chrome or Edge executable")
    prepare()
    for prefix in ("", "/guitarvis"):
        check(args.browser, prefix)


if __name__ == "__main__":
    main()
