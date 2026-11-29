"""Serve Pixel at http://pixel.localhost:4321/ and open it in the browser.

Run start.cmd (or `python serve.py`). If the server is already running,
this just opens the browser. `--no-browser` skips opening it.

/__file?path=C:/... returns a local image file, so images dragged in from
apps like VS Code (which hand over a path rather than the file) can be
opened. It only serves image and Pixlr files, only to requests that carry
the X-Pixel-Local header (other sites can't send it without a CORS
preflight, which this server never approves), and only for this host.

/__fetch?url=https://... downloads a web image for the app, for images
dragged in from sites that don't allow pages to download them. Same checks,
and only image responses are passed on.
"""
import functools
import http.server
import mimetypes
import os
import sys
import urllib.parse
import urllib.request
import webbrowser

PORT = 4321
URL = f"http://pixel.localhost:{PORT}/"
ROOT = os.path.dirname(os.path.abspath(__file__))
HOSTS = {f"pixel.localhost:{PORT}", f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
LOCAL_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".bmp": "image/bmp", ".avif": "image/avif", ".ico": "image/x-icon",
    ".pxz": "application/octet-stream",
}
MAX_LOCAL = 200 * 1024 * 1024


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Always revalidate, so edits show up on a normal reload.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path.startswith("/__file"):
            self.serve_local()
        elif self.path.startswith("/__fetch"):
            self.serve_remote()
        else:
            super().do_GET()

    def allowed(self):
        if self.headers.get("Host") not in HOSTS or self.headers.get("X-Pixel-Local") != "1":
            self.send_error(403)
            return False
        return True

    def serve_remote(self):
        if not self.allowed():
            return
        url = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("url", [""])[0]
        if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
            self.send_error(400, "Only http(s) links")
            return
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Pixel image editor)", "Accept": "image/*"})
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                ctype = res.headers.get("Content-Type", "").split(";")[0].strip()
                if not ctype.startswith("image/"):
                    self.send_error(415, "That link is not an image")
                    return
                data = res.read(MAX_LOCAL + 1)
        except Exception as err:
            self.send_error(502, f"Download failed: {err}"[:200])
            return
        if len(data) > MAX_LOCAL:
            self.send_error(413)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def serve_local(self):
        if not self.allowed():
            return
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        path = os.path.abspath(query.get("path", [""])[0])
        ctype = LOCAL_TYPES.get(os.path.splitext(path)[1].lower())
        if not ctype:
            self.send_error(415, "Not an image file")
            return
        if not os.path.isfile(path):
            self.send_error(404)
            return
        size = os.path.getsize(path)
        if size > MAX_LOCAL:
            self.send_error(413)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(size))
        self.end_headers()
        with open(path, "rb") as f:
            while chunk := f.read(1 << 20):
                self.wfile.write(chunk)


class Server(http.server.ThreadingHTTPServer):
    # On Windows, address reuse lets a second copy bind the same port.
    allow_reuse_address = False


def main():
    open_browser = "--no-browser" not in sys.argv
    try:
        server = Server(("127.0.0.1", PORT), functools.partial(Handler, directory=ROOT))
    except OSError:
        if open_browser:
            webbrowser.open(URL)  # already running
        return
    if open_browser:
        webbrowser.open(URL)
    server.serve_forever()


if __name__ == "__main__":
    mimetypes.add_type("text/javascript", ".js")
    main()
