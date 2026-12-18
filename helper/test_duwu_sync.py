"""End to end: a real anki-sync-server, a "phone" that uploads a collection,
and duwu's helper downloading and reading it. Run by the flake check."""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from anki.collection import Collection, SyncAuth

HERE = Path(__file__).parent


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def helper(req):
    out = subprocess.run([sys.executable, str(HERE / "duwu_sync.py")], input=json.dumps(req), capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def main():
    tmp = Path(tempfile.mkdtemp())
    port = free_port()
    endpoint = f"http://127.0.0.1:{port}/"
    env = dict(os.environ, SYNC_USER1="phone:secret", SYNC_BASE=str(tmp / "server"), SYNC_HOST="127.0.0.1", SYNC_PORT=str(port))
    server = subprocess.Popen(["anki-sync-server"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
                break
            except OSError:
                time.sleep(0.1)

        # An empty server: no cards, and nothing uploaded.
        login = helper({"op": "login", "endpoint": endpoint, "username": "phone", "password": "secret"})
        assert "hkey" in login, login
        empty = helper({"op": "cards", "endpoint": endpoint, "hkey": login["hkey"], "collection": str(tmp / "duwu-empty.anki2"), "decks": ["Chinese"]})
        assert empty.get("cards") == [] or empty.get("kind") == "empty", empty

        # The "phone": a collection with Chinese cards, uploaded to the server.
        phone = Collection(str(tmp / "phone.anki2"))
        deck = phone.decks.id("Chinese::HSK 4")
        basic = phone.models.by_name("Basic")
        for front, back in [("辣椒", "chili"), ("面馆", "noodle shop")]:
            note = phone.new_note(basic)
            note["Front"], note["Back"] = front, back
            phone.add_note(note, deck)
        auth = phone.sync_login("phone", "secret", endpoint)
        out = phone.sync_collection(auth, sync_media=False)
        # Had duwu uploaded anything, the phone would face a conflict instead.
        from anki.sync_pb2 import SyncCollectionResponse as R
        assert out.required == R.FULL_UPLOAD, out.required
        phone.close_for_full_sync()
        phone.full_upload_or_download(auth=auth, server_usn=None, upload=True)
        phone.reopen(after_full_sync=True)

        # duwu downloads and reads.
        info = helper({"op": "inspect", "endpoint": endpoint, "hkey": login["hkey"], "collection": str(tmp / "duwu.anki2")})
        assert any(d["name"] == "Chinese::HSK 4" and d["cards"] == 2 for d in info["decks"]), info
        assert info["fields"] == ["Front", "Back"], info
        got = helper({"op": "cards", "endpoint": endpoint, "hkey": login["hkey"], "collection": str(tmp / "duwu.anki2"), "decks": ["Chinese"]})
        words = sorted(c["fields"]["Front"] for c in got["cards"])
        assert words == ["辣椒", "面馆"], got

        # A later change on the phone arrives with an incremental sync.
        note = phone.new_note(basic)
        note["Front"], note["Back"] = "排队", "to queue"
        phone.add_note(note, deck)
        phone.sync_collection(auth, sync_media=False)
        got = helper({"op": "cards", "endpoint": endpoint, "hkey": login["hkey"], "collection": str(tmp / "duwu.anki2"), "decks": ["Chinese"]})
        assert sorted(c["fields"]["Front"] for c in got["cards"]) == ["排队", "辣椒", "面馆"], got

        # Wrong password.
        bad = helper({"op": "login", "endpoint": endpoint, "username": "phone", "password": "nope"})
        assert bad.get("kind") == "auth", bad
        phone.close()
        print("duwu_sync: ok")
    finally:
        server.terminate()
        server.wait()


if __name__ == "__main__":
    main()
