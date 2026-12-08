"""Spektras: participants pick a little human and move between lanes during the talk.

Run:  python server.py            (port 8000)
      python server.py 8080       (other port)

  Participants:  http://<this-computer-ip>:8000/
  Results:       http://<this-computer-ip>:8000/results
  CSV export:    http://<this-computer-ip>:8000/api/export.csv

Every move is appended to data.json (written atomically after each change).
Delete data.json to start a fresh session.
"""
import csv
import io
import json
import os
import socket
import sys
import threading
import time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = ROOT
DATA = os.path.join(ROOT, "data.json")

CONFIG = {
    "question": "Ar savižudiškumas visada yra patologiškas?",
    "lanes": ["Visiškai nesutinku", "Nesutinku", "Labiau nesutinku negu sutinku", "Neutralu",
              "Labiau sutinku negu nesutinku", "Sutinku", "Visiškai sutinku"],
}

lock = threading.Lock()


def now_ms():
    return int(time.time() * 1000)


def load():
    if os.path.exists(DATA):
        with open(DATA, encoding="utf-8") as f:
            return json.load(f)
    return {"participants": {}, "moves": [], "stage": {"n": 1, "label": "Pradžia"},
            "stages": [{"n": 1, "label": "Pradžia", "t": now_ms()}]}


state = load()


def save():
    tmp = DATA + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, DATA)


def lane_of(x):
    n = len(CONFIG["lanes"])
    return min(n - 1, max(0, int(x * n)))


def clean_str(v, n):
    return str(v or "")[:n].strip()


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False)
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def static(self, name, ctype):
        path = os.path.join(STATIC, name)
        with open(path, "rb") as f:
            self.send(200, f.read(), ctype)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 100_000:
            return {}
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return {}

    def do_GET(self):
        u = urlparse(self.path)
        p = u.path.rstrip("/") or "/"
        if p == "/":
            return self.static("index.html", "text/html; charset=utf-8")
        if p in ("/results", "/results.html"):
            return self.static("results.html", "text/html; charset=utf-8")
        if p == "/index.html":
            return self.static("index.html", "text/html; charset=utf-8")
        if p in ("/avatar.js", "/config.js"):
            return self.static(p[1:], "text/javascript; charset=utf-8")
        if p == "/api":  # same shape as the Google Apps Script backend: ?action=...
            q = parse_qs(u.query)
            a = q.get("action", ["state"])[0]
            if a == "stage":
                with lock:
                    return self.send(200, {"ok": True, "stage": state["stage"]})
            if a == "me":
                self.path = "/api/me?id=" + q.get("id", [""])[0]
                u = urlparse(self.path)
                p = "/api/me"
            else:
                p = "/api/state"
        if p == "/api/config":
            return self.send(200, CONFIG)
        if p == "/api/state":
            with lock:
                return self.send(200, {"ok": True, "config": CONFIG, "now": now_ms(), **state})
        if p == "/api/me":
            pid = parse_qs(u.query).get("id", [""])[0]
            with lock:
                me = state["participants"].get(pid)
                moves = [m for m in state["moves"] if m["pid"] == pid]
                return self.send(200, {"ok": True, "me": me, "moves": moves, "stage": state["stage"]})
        if p == "/api/export.csv":
            out = io.StringIO()
            w = csv.writer(out)
            w.writerow(["laikas", "dalyvis", "x", "pozicija", "etapas", "etapo_pavadinimas"])
            with lock:
                for m in sorted(state["moves"], key=lambda m: m["t"]):
                    who = state["participants"].get(m["pid"], {}).get("name", m["pid"])
                    w.writerow([time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(m["t"] / 1000)),
                                who, round(m["x"], 3), CONFIG["lanes"][m["lane"]],
                                m.get("stage", ""), m.get("stageLabel", "")])
            return self.send(200, "﻿" + out.getvalue(), "text/csv; charset=utf-8",
                             {"Content-Disposition": 'attachment; filename="spektras.csv"'})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        p = urlparse(self.path).path.rstrip("/")
        b = self.body()
        if p == "/api":  # Apps Script style: {"action": "join" | "move" | "stage", ...}
            p = "/api/" + str(b.get("action", ""))
        with lock:
            if p == "/api/join":
                pid = clean_str(b.get("id"), 64)
                if not pid:
                    return self.send(400, {"error": "id"})
                a = b.get("avatar") or {}
                old = state["participants"].get(pid, {})
                state["participants"][pid] = {
                    "id": pid,
                    "name": clean_str(b.get("name"), 24) or "Dalyvis",
                    "avatar": {k: clean_str(a.get(k), 16) for k in ("color", "hat")},
                    "joined": old.get("joined", now_ms()),
                    "x": old.get("x"),
                }
                save()
                return self.send(200, {"ok": True, "me": state["participants"][pid]})
            if p in ("/api/move", "/api/moves"):
                pid = clean_str(b.get("id"), 64)
                me = state["participants"].get(pid)
                if not me:
                    return self.send(200, {"ok": False, "error": "unknown participant"})
                batch = b.get("moves") if p == "/api/moves" else [b]
                if not isinstance(batch, list):
                    return self.send(200, {"ok": False, "error": "moves"})
                known = {m.get("mid") for m in state["moves"][-2000:] if m["pid"] == pid}
                saved = 0
                for mv in batch[:100]:
                    mid = clean_str(mv.get("mid"), 64)
                    if mid and mid in known:
                        continue
                    try:
                        x = max(0.0, min(1.0, float(mv.get("x"))))
                    except (TypeError, ValueError):
                        continue
                    st = now_ms()
                    ct = mv.get("t")
                    # client time is kept when a move was queued offline, but never in the future
                    t = int(ct) if isinstance(ct, (int, float)) and st - 6 * 3600_000 < ct <= st else st
                    state["moves"].append({"mid": mid, "pid": pid, "x": x, "lane": lane_of(x), "t": t, "serverT": st})
                    known.add(mid)
                    me["x"] = x
                    saved += 1
                save()
                return self.send(200, {"ok": True, "saved": saved})
            if p == "/api/stage":
                n = int(b.get("n") or 1)
                label = clean_str(b.get("label"), 60) or f"Etapas {n}"
                state["stage"] = {"n": n, "label": label}
                state["stages"].append({"n": n, "label": label, "t": now_ms()})
                save()
                return self.send(200, {"ok": True, "stage": state["stage"]})
        self.send(404, {"error": "not found"})


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    ip = lan_ip()
    print(f"Dalyviams:   http://{ip}:{port}/")
    print(f"Rezultatai:  http://{ip}:{port}/results")
    print(f"Duomenys:    {DATA}")
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
