"""duwu's read-only client for a user's own Anki sync server.

Reads one JSON request on stdin and writes one JSON answer on stdout.

  {"op": "login", "endpoint": URL, "username": ..., "password": ...}
      -> {"hkey": ...}                       (the password is never kept)
  {"op": "inspect", "endpoint": URL, "hkey": ..., "collection": PATH}
      -> {"decks": [{"name", "cards"}], "fields": [...]}
  {"op": "cards", "endpoint": URL, "hkey": ..., "collection": PATH, "decks": [...]}
      -> {"cards": [{"fields": {name: value}, "type", "queue", "interval", "lapses", "fails"}]}

Errors: {"error": message, "kind": "auth" | "network" | "empty" | "other"}.

Syncing is read-only: an incremental sync (duwu makes no changes, so nothing
goes up), a full download when the server asks for one, and never an upload.
Media is not synced. The collection path is duwu's own copy, one per user.
"""

import json
import time
import sys

from anki.collection import Collection, SyncAuth
from anki.errors import NetworkError, SyncError, SyncErrorKind
from anki.sync_pb2 import SyncCollectionResponse

R = SyncCollectionResponse


class Empty(Exception):
    pass


def login(req):
    from anki._backend import RustBackend
    from anki.sync_pb2 import SyncLoginRequest

    auth = RustBackend().sync_login(
        SyncLoginRequest(username=req["username"], password=req["password"], endpoint=req["endpoint"])
    )
    return {"hkey": auth.hkey}


def pull(col, req):
    """Brings duwu's copy up to date with the server, downloading only."""
    auth = SyncAuth(hkey=req["hkey"], endpoint=req["endpoint"])
    out = col.sync_collection(auth, sync_media=False)
    # The server moved this user (AnkiWeb does): use the new address from now on.
    moved = out.new_endpoint or None
    if moved:
        auth = SyncAuth(hkey=req["hkey"], endpoint=moved)
    if out.required in (R.FULL_DOWNLOAD, R.FULL_SYNC):
        col.close_for_full_sync()
        try:
            col.full_upload_or_download(auth=auth, server_usn=None, upload=False)
        finally:
            col.reopen(after_full_sync=True)
    elif out.required == R.FULL_UPLOAD:
        # The server is empty (or reset); duwu never uploads.
        raise Empty("the sync server has no collection yet: sync from one of your Anki apps first")
    return moved


def deck_ids(col, names):
    ids = set()
    for d in col.decks.all_names_and_ids():
        if any(d.name == n or d.name.startswith(n + "::") for n in names):
            ids.add(d.id)
    return ids


def with_endpoint(answer, moved):
    if moved:
        answer["endpoint"] = moved
    return answer


def inspect(col, req):
    moved = pull(col, req)
    names = {d.id: d.name for d in col.decks.all_names_and_ids()}
    counts = col.db.all("SELECT did, COUNT(*) FROM cards GROUP BY did")
    decks = sorted(({"name": names.get(did, f"Deck {did}"), "cards": n} for did, n in counts), key=lambda d: d["name"])
    used = {mid for (mid,) in col.db.all("SELECT DISTINCT mid FROM notes")}
    fields = []
    for m in col.models.all():
        if m["id"] in used:
            for f in sorted(m["flds"], key=lambda f: f["ord"]):
                if f["name"] not in fields:
                    fields.append(f["name"])
    return with_endpoint({"decks": decks, "fields": fields}, moved)


def cards(col, req):
    moved = pull(col, req)
    wanted = deck_ids(col, req["decks"])
    field_names = {m["id"]: [f["name"] for f in sorted(m["flds"], key=lambda f: f["ord"])] for m in col.models.all()}
    # "Again" presses per card in the last 30 days.
    since = (int(time.time()) - 30 * 86400) * 1000
    fails = dict(col.db.all(
        "SELECT cid, COUNT(*) FROM revlog WHERE ease = 1 AND type IN (0, 1, 2, 3) AND id > ? GROUP BY cid", since
    ))
    out = []
    for cid, did, ctype, queue, ivl, lapses, mid, flds in col.db.all(
        "SELECT c.id, c.did, c.type, c.queue, c.ivl, c.lapses, n.mid, n.flds FROM cards c JOIN notes n ON n.id = c.nid"
    ):
        if did not in wanted:
            continue
        names = field_names.get(mid, [])
        values = flds.split("\x1f")
        out.append({
            "fields": {n: values[i] if i < len(values) else "" for i, n in enumerate(names)},
            "type": ctype,
            "queue": queue,
            "interval": max(0, ivl),
            "lapses": lapses,
            "fails": fails.get(cid, 0),
        })
    return with_endpoint({"cards": out}, moved)


NOT_A_SYNC_SERVER = (
    "Something answered at this address, but not an Anki sync server: its reply has none of the sync server's headers. "
    "Use the same address as in Anki's Preferences > Syncing > Self-hosted sync server (the server's root, e.g. https://anki.example.com/). "
    "A login page, a proxy rule or another site in front of the sync server causes this too."
)


def explain(e, fallback):
    """Anki's own messages, made understandable where they aren't."""
    text = str(e)
    # The client reads this header from every reply; a real sync server always sends it.
    if "missing original size" in text:
        return NOT_A_SYNC_SERVER, "network"
    return text or fallback, None


def main():
    req = json.load(sys.stdin)
    try:
        if req["op"] == "login":
            answer = login(req)
        else:
            col = Collection(req["collection"])
            try:
                answer = {"inspect": inspect, "cards": cards}[req["op"]](col, req)
            finally:
                col.close()
    except SyncError as e:
        message, kind = explain(e, "sync failed")
        answer = {"error": message, "kind": kind or ("auth" if e.kind == SyncErrorKind.AUTH else "other")}
    except NetworkError as e:
        message, _ = explain(e, "the sync server is unreachable")
        answer = {"error": message, "kind": "network"}
    except Empty as e:
        answer = {"error": str(e), "kind": "empty"}
    except Exception as e:  # noqa: BLE001 - report anything else to the app
        message, kind = explain(e, type(e).__name__)
        answer = {"error": message if kind else f"{type(e).__name__}: {e}", "kind": kind or "other"}
    json.dump(answer, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
