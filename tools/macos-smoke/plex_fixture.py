"""A loopback Plex protocol fixture for testing direct play without a Plex account."""
import json
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        token = self.headers.get("X-Plex-Token") or parse_qs(url.query).get("X-Plex-Token", [""])[0]
        if token != "fixture-token":
            self.send_error(403)
            return
        movie = {"ratingKey": "1", "title": "Plex fixture", "type": "movie", "duration": 14000}
        if url.path == "/library/sections":
            container = {"Directory": [{"key": "1", "title": "Plex test library", "type": "movie"}]}
        elif url.path == "/library/sections/1/all":
            container = {"Metadata": [movie]}
        elif url.path == "/library/metadata/1":
            movie["Media"] = [{"Part": [{
                "key": "/Second%20video.mkv",
                "file": "/server/films/Second video.mkv",
                "Stream": [
                    {"id": 1, "index": 1, "streamType": 2, "languageCode": "eng"},
                    {"id": 2, "index": 2, "streamType": 3, "languageCode": "fra", "codec": "srt"},
                    {"id": 3, "index": 3, "streamType": 3, "languageCode": "eng", "codec": "srt"},
                ],
            }]}]
            container = {"Metadata": [movie]}
        elif url.path == "/Second%20video.mkv":
            try:
                super().do_GET()
            except (BrokenPipeError, ConnectionResetError):
                pass  # FFmpeg closes its initial probe as soon as it has the stream headers.
            return
        else:
            self.send_error(404)
            return

        body = json.dumps({"MediaContainer": container}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", len(body))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=sys.argv[1])) as server:
        Path(sys.argv[2]).write_text(f"http://127.0.0.1:{server.server_port}")
        server.serve_forever()
