"""Serve Pixel at http://pixel.localhost:4321/ and open it in the browser.

Run start.cmd (or `python serve.py`). If the server is already running,
this just opens the browser.
"""
import functools
import http.server
import os
import webbrowser

PORT = 4321
URL = f"http://pixel.localhost:{PORT}/"
ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Always revalidate, so edits show up on a normal reload.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    # On Windows, address reuse lets a second copy bind the same port.
    allow_reuse_address = False


def main():
    try:
        server = Server(("127.0.0.1", PORT), functools.partial(Handler, directory=ROOT))
    except OSError:
        webbrowser.open(URL)  # already running
        return
    webbrowser.open(URL)
    server.serve_forever()


if __name__ == "__main__":
    main()
