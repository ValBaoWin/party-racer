#!/usr/bin/env python3
"""Party Racer server: serves the game files and runs private race parties over WebSockets.

Zero dependencies (standard library only). Run:  python3 server.py   then open http://localhost:3000
"""
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import re
import struct

PORT = int(os.environ.get("PORT", "3000"))
HOST = os.environ.get("HOST", "0.0.0.0")
PUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public")
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_PLAYERS = 8

# map id -> number of item-box rows (3 boxes per row). Must match public/maps.js
MAPS = {"meadow": 3, "forest": 4, "neon": 4, "desert": 4, "frost": 3, "candy": 4, "volcano": 4, "bay": 3}
MODES = ("race", "fun")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"

rooms = {}
_next_id = 0


def new_id():
    global _next_id
    _next_id += 1
    return str(_next_id)


# ---------------------------------------------------------------- websocket plumbing

def ws_frame(data: bytes, op: int = 1) -> bytes:
    n = len(data)
    if n < 126:
        head = bytes([0x80 | op, n])
    elif n < 65536:
        head = bytes([0x80 | op, 126]) + struct.pack("!H", n)
    else:
        head = bytes([0x80 | op, 127]) + struct.pack("!Q", n)
    return head + data


async def ws_read(reader):
    """Returns (opcode, payload) for one complete message (handles fragmentation)."""
    buf = b""
    first_op = None
    while True:
        b1, b2 = await reader.readexactly(2)
        fin, op = b1 & 0x80, b1 & 0x0F
        ln = b2 & 0x7F
        if ln == 126:
            ln = struct.unpack("!H", await reader.readexactly(2))[0]
        elif ln == 127:
            ln = struct.unpack("!Q", await reader.readexactly(8))[0]
        if ln > 1 << 16:
            raise ConnectionError("frame too large")
        mask = await reader.readexactly(4) if b2 & 0x80 else None
        data = await reader.readexactly(ln)
        if mask and ln:
            m = (mask * (ln // 4 + 1))[:ln]
            data = (int.from_bytes(data, "big") ^ int.from_bytes(m, "big")).to_bytes(ln, "big")
        if op >= 8:  # control frames can arrive mid-message
            return op, data
        if first_op is None:
            first_op = op
        buf += data
        if fin:
            return first_op, buf


class Player:
    def __init__(self, writer):
        self.writer = writer
        self.id = new_id()
        self.name = "Racer"
        self.color = "#ff4757"
        self.room = None
        self.item = None
        self.tp = -1e9
        self.finished = False
        self.time = None
        self.closed = False

    def send(self, obj):
        if self.closed:
            return
        try:
            if self.writer.transport.get_write_buffer_size() > 2_000_000:
                self.writer.close()
                self.closed = True
                return
            data = obj if isinstance(obj, bytes) else json.dumps(obj, separators=(",", ":")).encode()
            self.writer.write(ws_frame(data))
        except Exception:
            self.closed = True


# ---------------------------------------------------------------- rooms

def make_code():
    while True:
        c = "".join(random.choice(CODE_CHARS) for _ in range(4))
        if c not in rooms:
            return c


def snapshot(room):
    snap = {
        "code": room["code"],
        "hostId": room["host"],
        "state": room["state"],
        "settings": room["settings"],
        "players": [{"id": p.id, "name": p.name, "color": p.color} for p in room["players"].values()],
    }
    if room["state"] == "racing" and room.get("race"):
        snap["race"] = {**room["race"], "boxes": room["boxes"]}
    return snap


def broadcast(room, obj, skip=None):
    data = json.dumps(obj, separators=(",", ":")).encode()
    for p in list(room["players"].values()):
        if p is not skip:
            p.send(data)


def broadcast_room(room):
    broadcast(room, {"t": "room", "room": snapshot(room)})


def clean_profile(p, m):
    name = str(m.get("name") or "").strip()[:16]
    p.name = name or "Racer"
    color = str(m.get("color") or "")
    if COLOR_RE.match(color):
        p.color = color


def roll_item(room, p):
    racers = [room["players"][i] for i in room["racers"] if i in room["players"]]
    racers.sort(key=lambda q: -q.tp)
    n = len(racers)
    rank = racers.index(p) if p in racers else 0
    frac = rank / (n - 1) if n > 1 else 0
    if frac < 0.34:
        table = {"oil": 35, "shield": 25, "boost": 25, "bomb": 15}
    elif frac < 0.67:
        table = {"boost": 30, "bomb": 30, "oil": 20, "shield": 10, "zap": 10}
    else:
        table = {"boost": 35, "zap": 25, "bomb": 25, "shield": 15}
    return random.choices(list(table), weights=list(table.values()))[0]


def start_race(room):
    s = room["settings"]
    room["race_id"] += 1
    room["state"] = "racing"
    racers = list(room["players"].values())
    random.shuffle(racers)
    room["racers"] = [p.id for p in racers]
    for p in racers:
        p.item, p.tp, p.finished, p.time = None, -1e9, False, None
    room["boxes"] = [True] * (MAPS[s["map"]] * 3) if s["mode"] == "fun" else []
    room["hazards"] = {}
    room["finish_order"] = []
    if room.get("end_timer"):
        room["end_timer"].cancel()
        room["end_timer"] = None
    room["race"] = {"map": s["map"], "mode": s["mode"], "laps": s["laps"], "grid": room["racers"]}
    broadcast(room, {"t": "start", **room["race"], "delay": 4000})
    broadcast_room(room)


def end_race(room, race_id):
    if room["state"] != "racing" or room["race_id"] != race_id:
        return
    if room.get("end_timer"):
        room["end_timer"].cancel()
        room["end_timer"] = None
    room["state"] = "results"
    order = []
    for pid in room["finish_order"]:
        p = room["players"].get(pid)
        if p:
            order.append({"id": p.id, "name": p.name, "color": p.color, "time": p.time})
    rest = [room["players"][i] for i in room["racers"] if i in room["players"] and i not in room["finish_order"]]
    rest.sort(key=lambda q: -q.tp)
    for p in rest:
        order.append({"id": p.id, "name": p.name, "color": p.color, "time": None})
    broadcast(room, {"t": "results", "order": order})
    broadcast_room(room)


def check_end(room):
    if room["state"] != "racing":
        return
    active = [i for i in room["racers"] if i in room["players"]]
    if not active or all(room["players"][i].finished for i in active):
        rid = room["race_id"]
        asyncio.get_event_loop().call_later(1.5, end_race, room, rid)


def leave(p):
    room = p.room
    if not room:
        return
    p.room = None
    room["players"].pop(p.id, None)
    if not room["players"]:
        if room.get("end_timer"):
            room["end_timer"].cancel()
        rooms.pop(room["code"], None)
        return
    if room["host"] == p.id:
        room["host"] = next(iter(room["players"]))
    broadcast(room, {"t": "left", "id": p.id})
    broadcast_room(room)
    check_end(room)


def num(v, default=0.0):
    try:
        f = float(v)
        return f if f == f and abs(f) < 1e7 else default
    except (TypeError, ValueError):
        return default


def handle(p, m):
    t = m.get("t")
    room = p.room

    if t == "create":
        if room:
            return
        clean_profile(p, m)
        code = make_code()
        room = {
            "code": code, "host": p.id, "players": {p.id: p}, "state": "lobby",
            "settings": {"map": "meadow", "mode": "fun", "laps": 3},
            "boxes": [], "hazards": {}, "hid": 0, "racers": [], "finish_order": [],
            "race_id": 0, "end_timer": None, "race": None,
        }
        rooms[code] = room
        p.room = room
        p.send({"t": "joined", "you": p.id, "room": snapshot(room)})
        return

    if t == "join":
        if room:
            return
        code = str(m.get("code") or "").strip().upper()
        room = rooms.get(code)
        if not room:
            p.send({"t": "error", "msg": f"No party found with code {code or '?'}"})
            return
        if len(room["players"]) >= MAX_PLAYERS:
            p.send({"t": "error", "msg": "That party is full (8 racers max)"})
            return
        clean_profile(p, m)
        room["players"][p.id] = p
        p.room = room
        p.send({"t": "joined", "you": p.id, "room": snapshot(room)})
        broadcast_room(room)
        return

    if not room:
        return
    is_host = room["host"] == p.id

    if t == "profile":
        clean_profile(p, m)
        broadcast_room(room)
    elif t == "settings" and is_host and room["state"] != "racing":
        s = room["settings"]
        if m.get("map") in MAPS:
            s["map"] = m["map"]
        if m.get("mode") in MODES:
            s["mode"] = m["mode"]
        laps = int(num(m.get("laps"), s["laps"]))
        if 1 <= laps <= 5:
            s["laps"] = laps
        broadcast_room(room)
    elif t == "start" and is_host and room["state"] != "racing":
        start_race(room)
    elif t == "lobby" and is_host and room["state"] == "results":
        room["state"] = "lobby"
        broadcast_room(room)
    elif room["state"] != "racing":
        return
    elif t == "s":
        p.tp = num(m.get("tp"), p.tp)
        out = {"t": "s", "id": p.id}
        for k in ("x", "y", "a", "vx", "vy", "tp"):
            out[k] = num(m.get(k))
        out["f"] = int(num(m.get("f")))
        broadcast(room, out, skip=p)
    elif t == "pickup":
        bid = int(num(m.get("bid"), -1))
        boxes = room["boxes"]
        if 0 <= bid < len(boxes) and boxes[bid] and p.item is None and not p.finished:
            boxes[bid] = False
            p.item = roll_item(room, p)
            p.send({"t": "item", "kind": p.item})
            broadcast(room, {"t": "box", "bid": bid, "on": False})
            rid = room["race_id"]

            def respawn():
                if room["race_id"] == rid and room["state"] == "racing":
                    boxes[bid] = True
                    broadcast(room, {"t": "box", "bid": bid, "on": True})
            asyncio.get_event_loop().call_later(5, respawn)
        else:
            p.send({"t": "box", "bid": bid, "on": bool(0 <= bid < len(boxes) and boxes[bid])})
    elif t == "use":
        kind = m.get("kind")
        if not kind or kind != p.item:
            return
        p.item = None
        out = {"t": "used", "id": p.id, "kind": kind}
        for k in ("x", "y", "vx", "vy"):
            out[k] = num(m.get(k))
        if kind == "oil":
            room["hid"] += 1
            hid = room["hid"]
            room["hazards"][hid] = (out["x"], out["y"])
            if len(room["hazards"]) > 24:
                oldest = next(iter(room["hazards"]))
                room["hazards"].pop(oldest)
                broadcast(room, {"t": "gone", "hid": oldest})
            out["hid"] = hid
        broadcast(room, out)
    elif t == "hit":
        hid = int(num(m.get("hid"), -1))
        if room["hazards"].pop(hid, None) is not None:
            broadcast(room, {"t": "gone", "hid": hid})
    elif t == "finish":
        if p.finished or p.id not in room["racers"]:
            return
        p.finished = True
        p.time = round(num(m.get("time")), 3)
        room["finish_order"].append(p.id)
        place = len(room["finish_order"])
        broadcast(room, {"t": "finished", "id": p.id, "place": place, "time": p.time})
        if place == 1:
            rid = room["race_id"]
            room["end_timer"] = asyncio.get_event_loop().call_later(30, end_race, room, rid)
            broadcast(room, {"t": "endsIn", "secs": 30})
        check_end(room)


# ---------------------------------------------------------------- http + upgrade

async def serve_ws(p, reader, writer):
    async def pinger():
        while not p.closed:
            await asyncio.sleep(25)
            try:
                writer.write(ws_frame(b"", 9))
            except Exception:
                return
    ping_task = asyncio.ensure_future(pinger())
    try:
        while True:
            op, data = await ws_read(reader)
            if op == 8:
                break
            if op == 9:
                writer.write(ws_frame(data, 10))
                continue
            if op != 1:
                continue
            try:
                m = json.loads(data)
            except ValueError:
                continue
            if isinstance(m, dict):
                handle(p, m)
    finally:
        ping_task.cancel()


def http_response(writer, status, body=b"", ctype="text/plain; charset=utf-8", head_only=False):
    writer.write(
        f"HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
        f"Cache-Control: no-cache\r\nConnection: close\r\n\r\n".encode()
    )
    if not head_only:
        writer.write(body)


async def handle_conn(reader, writer):
    p = None
    try:
        raw = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)
        lines = raw.decode("latin-1").split("\r\n")
        method, target, _ = (lines[0].split(" ") + ["", "", ""])[:3]
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        path = target.split("?", 1)[0]

        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            key = headers.get("sec-websocket-key", "")
            accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
            writer.write(
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {accept}\r\n\r\n".encode()
            )
            p = Player(writer)
            await serve_ws(p, reader, writer)
            return

        if method not in ("GET", "HEAD"):
            http_response(writer, "405 Method Not Allowed", b"Method not allowed")
            return
        if path in ("/", ""):
            path = "/index.html"
        file = os.path.normpath(os.path.join(PUB, path.lstrip("/")))
        if not file.startswith(PUB + os.sep) or not os.path.isfile(file):
            http_response(writer, "404 Not Found", b"Not found", head_only=method == "HEAD")
            return
        with open(file, "rb") as f:
            body = f.read()
        ctype = mimetypes.guess_type(file)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        http_response(writer, "200 OK", body, ctype, head_only=method == "HEAD")
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError,
            ConnectionError, ValueError):
        pass
    finally:
        if p:
            p.closed = True
            leave(p)
        try:
            await writer.drain()
            writer.close()
        except Exception:
            pass


async def main():
    mimetypes.add_type("text/javascript", ".js")
    server = await asyncio.start_server(handle_conn, HOST, PORT, limit=65536)
    print(f"Party Racer running on http://localhost:{PORT}")
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
