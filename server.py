import json
import math
import os
import queue
import random
import re
import string
import subprocess
import sys
import threading
import time
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import db as chess_db

chess_db.init_db()

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ROOT_DIR, "web")
ENGINE_EXE = os.path.join(ROOT_DIR, "blood-chess.exe")
DEFAULT_NNUE = os.path.join(ROOT_DIR, "nets", "blood-v1.nnue")

UCI_INFO_RE = re.compile(
    r"info\s+depth\s+(\d+)\s+score\s+(cp|mate)\s+(-?\d+)\s+nodes\s+(\d+)(?:\s+pv\s+(.*))?"
)
UCI_BEST_RE = re.compile(r"bestmove\s+([a-h1-8qrbn]+)")
PERFT_RE = re.compile(r"perft\((\d+)\)\s*=\s*(\d+)\s*nodes")


def parse_info_line(line: str) -> dict | None:
    m = UCI_INFO_RE.search(line)
    if not m:
        return None
    depth = int(m.group(1))
    kind = m.group(2)
    val = int(m.group(3))
    nodes = int(m.group(4))
    pv = (m.group(5) or "").strip()
    if kind == "mate":
        mate = val
        score_cp = (30000 - abs(val) * 100) * (1 if val >= 0 else -1)
        score_raw = f"M{'+' if val >= 0 else '-'}{abs(val)}"
    else:
        mate = None
        score_cp = val
        score_raw = f"{'+' if val >= 0 else ''}{val} cp"
    return {
        "depth": depth,
        "score": score_raw,
        "scoreCp": score_cp,
        "mate": mate,
        "nodes": nodes,
        "pv": pv,
    }


class UciWorker:
    """Persistent warm blood-chess.exe UCI process keeping TT alive across moves."""

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.threads = 1
        self.hash_mb = 16
        self.use_nnue = False
        self.nnue_loaded = False

    def _start_locked(self):
        if self.proc and self.proc.poll() is None:
            return
        self.proc = subprocess.Popen(
            [ENGINE_EXE],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
            cwd=ROOT_DIR,
        )
        self._send_locked("uci")
        self._read_until_locked("uciok")
        self.nnue_loaded = False
        self._apply_options_locked(self.threads, self.hash_mb, self.use_nnue)

    def _send_locked(self, cmd: str):
        self.proc.stdin.write(cmd + "\n")
        self.proc.stdin.flush()

    def _read_until_locked(self, token: str):
        lines = []
        while True:
            line = self.proc.stdout.readline()
            if not line:
                break
            s = line.strip()
            lines.append(s)
            if s.startswith(token):
                break
        return lines

    def _apply_options_locked(self, threads: int, hash_mb: int, use_nnue: bool):
        t = max(1, min(8, int(threads)))
        h = max(1, min(128, int(hash_mb)))
        if t != self.threads:
            self._send_locked(f"setoption name Threads value {t}")
            self.threads = t
        if h != self.hash_mb:
            self._send_locked(f"setoption name Hash value {h}")
            self.hash_mb = h
        if use_nnue and os.path.isfile(DEFAULT_NNUE) and not self.nnue_loaded:
            self._send_locked(f"setoption name EvalFile value nets/blood-v1.nnue")
            self.nnue_loaded = True
        if use_nnue != self.use_nnue:
            self._send_locked(f"setoption name UseNNUE value {'true' if (use_nnue and self.nnue_loaded) else 'false'}")
            self.use_nnue = bool(use_nnue and self.nnue_loaded)
        self._send_locked("isready")
        self._read_until_locked("readyok")

    def search(self, fen: str, depth: int = 5, threads: int = 2, hash_mb: int = 16, use_nnue: bool = False, on_info=None) -> dict:
        d = max(1, min(12, int(depth)))
        fen_clean = fen.strip().replace("\r", "").replace("\n", "")
        with self.lock:
            try:
                self._start_locked()
                self._apply_options_locked(threads, hash_mb, use_nnue)
                self._send_locked(f"position fen {fen_clean}")
                self._send_locked(f"go depth {d}")
                last_info = None
                best_move = None
                while True:
                    line = self.proc.stdout.readline()
                    if not line:
                        break
                    s = line.strip()
                    info = parse_info_line(s)
                    if info:
                        last_info = info
                        if on_info:
                            on_info(info)
                    bm = UCI_BEST_RE.search(s)
                    if bm:
                        best_move = bm.group(1)
                        break
                if not best_move:
                    raise RuntimeError("Engine did not return bestmove")
                res = last_info or {"depth": d, "score": "0 cp", "scoreCp": 0, "mate": None, "nodes": 0, "pv": best_move}
                res["bestMove"] = best_move
                res["threads"] = self.threads
                res["useNnue"] = self.use_nnue
                return res
            except Exception:
                try:
                    if self.proc:
                        self.proc.kill()
                except Exception:
                    pass
                self.proc = None
                raise


UCI_WORKER = UciWorker()


def win_prob(cp: int) -> float:
    return 1.0 / (1.0 + math.exp(-0.00368208 * max(-4000, min(4000, cp))))


def material_from_fen(fen: str, color: str) -> int:
    vals = {"p": 1, "n": 3, "b": 3, "r": 5, "q": 9}
    board_part = fen.split()[0]
    total = 0
    for ch in board_part:
        low = ch.lower()
        if low in vals:
            if (color == "w" and ch.isupper()) or (color == "b" and ch.islower()):
                total += vals[low]
    return total


def classify_move_v2(
    drop_ep: float,
    is_best: bool,
    is_book: bool,
    is_sacrifice: bool,
    prev_drop_ep: float,
    after_ep_mover: float,
) -> str:
    if is_book:
        return "book"
    if is_sacrifice and drop_ep <= 0.02 and after_ep_mover >= 0.45:
        return "brilliant"
    if is_best and prev_drop_ep >= 0.12 and after_ep_mover >= 0.65:
        return "great"
    if is_best:
        return "best"
    # Miss: opponent just blundered/mistook and we failed to punish (lost a big winning chance)
    if prev_drop_ep >= 0.15 and drop_ep >= 0.12 and after_ep_mover >= 0.35:
        return "miss"
    if drop_ep <= 0.02:
        return "excellent"
    if drop_ep <= 0.05:
        return "good"
    if drop_ep <= 0.10:
        return "inaccuracy"
    if drop_ep <= 0.20:
        return "mistake"
    return "blunder"


def move_accuracy_caps2(drop_ep: float) -> float:
    # CAPS2-inspired expected-points accuracy curve (drop_ep in 0..1)
    acc = 103.1668 * math.exp(-4.354 * max(0.0, drop_ep)) - 3.1669
    return max(0.0, min(100.0, acc))


# Common opening book prefixes (UCI) for Book move classification
BOOK_PREFIXES = [
    ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"],
    ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6"],
    ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4", "g8f6"],
    ["e2e4", "e7e6", "d2d4", "d7d5", "b1c3", "g8f6"],
    ["e2e4", "c7c6", "d2d4", "d7d5", "b1c3", "d5e4", "c3e4", "c8f5"],
    ["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6"],
    ["d2d4", "d7d5", "c1f4", "g8f6", "e2e3", "e7e6"],
    ["d2d4", "g8f6", "c2c4", "g7g6", "b1c3", "f8g7"],
    ["e2e4", "d7d5", "e4d5", "d8d5", "b1c3", "d5a5"],
    ["c2c4", "e7e5", "b1c3", "g8f6", "g1f3", "b8c6"],
]


def is_book_ply(uci_moves: list[str], ply: int) -> bool:
    if ply >= 8:
        return False
    prefix = uci_moves[: ply + 1]
    for line in BOOK_PREFIXES:
        if len(line) >= len(prefix) and line[: len(prefix)] == prefix:
            return True
    return False


def review_game(fens: list[str], uci_moves: list[str], depth: int = 3) -> dict:
    if len(fens) < 2 or len(uci_moves) < 1:
        return {"error": "Need at least 1 move to review"}
    evals_white = []
    best_moves = []
    for idx in range(len(fens)):
        fen = fens[idx]
        stm = "w" if fen.split()[1] == "w" else "b"
        r = UCI_WORKER.search(fen, depth=max(1, min(4, depth)), threads=1, hash_mb=16)
        cp_w = r["scoreCp"] if stm == "w" else -r["scoreCp"]
        evals_white.append(cp_w)
        best_moves.append(r["bestMove"])

    items = []
    w_accs = []
    b_accs = []
    counts = {"w": {}, "b": {}}
    prev_drop_ep = 0.0
    for i, uci in enumerate(uci_moves):
        mover = "w" if fens[i].split()[1] == "w" else "b"
        before_w = evals_white[i]
        after_w = evals_white[i + 1]
        ep_before = win_prob(before_w if mover == "w" else -before_w)
        ep_after = win_prob(after_w if mover == "w" else -after_w)
        drop_ep = max(0.0, ep_before - ep_after)
        is_book = is_book_ply(uci_moves, i)
        is_best = (uci == best_moves[i]) or drop_ep <= 0.005
        # Check material sacrifice (mover loses >= 2 points vs before AND opponent stayed >= same)
        mat_before = material_from_fen(fens[i], mover)
        mat_after = material_from_fen(fens[i + 1], mover)
        is_sacrifice = (mat_before - mat_after) >= 2
        cls = classify_move_v2(drop_ep, is_best, is_book, is_sacrifice, prev_drop_ep, ep_after)
        acc = 100.0 if (is_best or is_book) else move_accuracy_caps2(drop_ep)
        if not is_book:
            if mover == "w":
                w_accs.append(acc)
            else:
                b_accs.append(acc)
        counts[mover][cls] = counts[mover].get(cls, 0) + 1
        items.append({
            "ply": i,
            "move": uci,
            "best": best_moves[i],
            "evalWhite": after_w,
            "drop": round(drop_ep * 100.0, 1),
            "label": cls,
            "accuracy": round(acc, 1),
        })
        prev_drop_ep = drop_ep

    return {
        "evals": evals_white,
        "moves": items,
        "whiteAccuracy": round(sum(w_accs) / len(w_accs), 1) if w_accs else 100.0,
        "blackAccuracy": round(sum(b_accs) / len(b_accs), 1) if b_accs else 100.0,
        "counts": counts,
    }


# ----- In-Memory Multiplayer Room Manager (pure stdlib SSE) -----
ROOMS_LOCK = threading.Lock()
ROOMS = {}


def make_code() -> str:
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=6))


def broadcast_room(room: dict, event_type: str, payload: dict):
    msg = json.dumps({"type": event_type, **payload})
    dead = []
    for q in room["clients"]:
        try:
            q.put_nowait(msg)
        except Exception:
            dead.append(q)
    for q in dead:
        try:
            room["clients"].remove(q)
        except ValueError:
            pass


def run_blood_perft(fen: str, depth: int) -> dict:
    d = max(1, min(4, int(depth)))
    fen_clean = fen.strip().replace("\r", "").replace("\n", "")
    cmds = f"set {fen_clean}\nperft {d}\nquit\n"
    proc = subprocess.run([ENGINE_EXE], input=cmds, text=True, capture_output=True, timeout=30, cwd=ROOT_DIR)
    m = PERFT_RE.search(proc.stdout or "")
    if not m:
        return {"error": "Perft failed"}
    return {"depth": int(m.group(1)), "nodes": int(m.group(2))}


class ChessHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_DIR, **kwargs)

    def _send_json(self, code: int, payload: dict):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 262144:
            return None
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/health":
            return self._send_json(200, {
                "ok": True,
                "engine": "Blood Chess 0.3",
                "binary": os.path.isfile(ENGINE_EXE),
                "nnueAvailable": os.path.isfile(DEFAULT_NNUE),
                "nnuePath": "nets/blood-v1.nnue",
            })

        if path == "/api/games":
            return self._send_json(200, {"games": chess_db.list_games()})

        if path == "/api/ratings":
            return self._send_json(200, chess_db.get_ratings())

        if path == "/api/engine/stream":
            fen = qs.get("fen", [""])[0]
            depth = int(qs.get("depth", ["5"])[0])
            threads = int(qs.get("threads", ["2"])[0])
            hash_mb = int(qs.get("hash", ["16"])[0])
            use_nnue = qs.get("nnue", ["0"])[0] in ("1", "true")
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            def emit(evt_type: str, data: dict):
                payload = json.dumps({"type": evt_type, **data})
                self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
                self.wfile.flush()

            try:
                res = UCI_WORKER.search(fen, depth, threads, hash_mb, use_nnue, on_info=lambda info: emit("info", info))
                emit("bestmove", res)
            except Exception as e:
                try:
                    emit("error", {"error": str(e)})
                except Exception:
                    pass
            return

        m_evt = re.match(r"^/api/rooms/([A-Z0-9]{6})/events$", path)
        if m_evt:
            code = m_evt.group(1)
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self._send_json(404, {"error": "Room not found"})
                q = queue.Queue(maxsize=64)
                room["clients"].append(q)
                snapshot = {
                    "type": "snapshot",
                    "code": code,
                    "moves": room["moves"],
                    "players": room["players"],
                    "timeControl": room["timeControl"],
                    "result": room["result"],
                }
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            try:
                self.wfile.write(f"data: {json.dumps(snapshot)}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=15)
                        self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                with ROOMS_LOCK:
                    if room and q in room["clients"]:
                        room["clients"].remove(q)
            return

        if path == "/" or path == "":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        try:
            body = self._read_json()
        except Exception:
            return self._send_json(400, {"error": "Invalid JSON"})
        if body is None:
            return self._send_json(413, {"error": "Payload too large"})

        if self.path == "/api/games":
            return self._send_json(200, chess_db.save_game(body))

        if self.path == "/api/games/clear":
            return self._send_json(200, chess_db.clear_games())

        if self.path == "/api/ratings":
            return self._send_json(
                200,
                chess_db.update_rating(body.get("pool", "rapid"), body.get("rating", 1200), body.get("outcome", "")),
            )

        if self.path == "/api/engine":
            try:
                res = UCI_WORKER.search(
                    body.get("fen", ""),
                    body.get("depth", 5),
                    body.get("threads", 2),
                    body.get("hash", 16),
                    bool(body.get("useNnue", False)),
                )
                return self._send_json(200, res)
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if self.path == "/api/review":
            try:
                res = review_game(body.get("fens", []), body.get("moves", []), body.get("depth", 3))
                return self._send_json(200 if "moves" in res else 400, res)
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if self.path == "/api/multipv":
            try:
                fen = body.get("fen", "")
                depth = max(1, min(6, int(body.get("depth", 3))))
                candidates = body.get("candidates", [])
                # Evaluate top moves passed from client legal moves
                lines = []
                for item in candidates[:8]:
                    uci = item.get("uci", "")
                    after_fen = item.get("fen", "")
                    if not uci or not after_fen:
                        continue
                    stm_after = "w" if after_fen.split()[1] == "w" else "b"
                    r = UCI_WORKER.search(after_fen, depth=depth, threads=1, hash_mb=16)
                    cp_white = r["scoreCp"] if stm_after == "w" else -r["scoreCp"]
                    lines.append({
                        "uci": uci,
                        "san": item.get("san", uci),
                        "scoreCpWhite": cp_white,
                        "mate": r.get("mate"),
                        "pv": (uci + " " + r.get("pv", "")).strip(),
                        "nodes": r.get("nodes", 0),
                    })
                stm_now = "w" if fen.split()[1] == "w" else "b"
                lines.sort(key=lambda x: x["scoreCpWhite"], reverse=(stm_now == "w"))
                return self._send_json(200, {"lines": lines[:3], "stm": stm_now})
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if self.path == "/api/perft":
            try:
                return self._send_json(200, run_blood_perft(body.get("fen", ""), body.get("depth", 2)))
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if self.path == "/api/rooms":
            color = body.get("color", "w")
            if color not in ("w", "b"):
                color = random.choice(["w", "b"])
            tc = body.get("timeControl", "300|0")
            with ROOMS_LOCK:
                code = make_code()
                while code in ROOMS:
                    code = make_code()
                token = make_code() + make_code()
                ROOMS[code] = {
                    "code": code,
                    "created": time.time(),
                    "timeControl": tc,
                    "moves": [],
                    "players": {color: token},
                    "result": None,
                    "clients": [],
                }
            return self._send_json(200, {"code": code, "color": color, "token": token, "timeControl": tc})

        m_join = re.match(r"^/api/rooms/([A-Z0-9]{6})/join$", self.path)
        if m_join:
            code = m_join.group(1)
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self._send_json(404, {"error": "Room not found"})
                role = "spectator"
                token = None
                if "w" not in room["players"]:
                    role = "w"
                    token = make_code() + make_code()
                    room["players"]["w"] = token
                elif "b" not in room["players"]:
                    role = "b"
                    token = make_code() + make_code()
                    room["players"]["b"] = token
                broadcast_room(room, "joined", {"role": role, "players": list(room["players"].keys())})
                return self._send_json(200, {
                    "code": code,
                    "role": role,
                    "token": token,
                    "moves": room["moves"],
                    "timeControl": room["timeControl"],
                    "result": room["result"],
                })

        m_move = re.match(r"^/api/rooms/([A-Z0-9]{6})/move$", self.path)
        if m_move:
            code = m_move.group(1)
            uci = body.get("move", "")
            token = body.get("token", "")
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self._send_json(404, {"error": "Room not found"})
                turn = "w" if (len(room["moves"]) % 2 == 0) else "b"
                if room["players"].get(turn) != token:
                    return self._send_json(403, {"error": "Not your turn"})
                room["moves"].append(uci)
                broadcast_room(room, "move", {"move": uci, "ply": len(room["moves"]) - 1})
            return self._send_json(200, {"ok": True})

        m_act = re.match(r"^/api/rooms/([A-Z0-9]{6})/action$", self.path)
        if m_act:
            code = m_act.group(1)
            action = body.get("action", "")
            token = body.get("token", "")
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self._send_json(404, {"error": "Room not found"})
                side = "w" if room["players"].get("w") == token else ("b" if room["players"].get("b") == token else None)
                if not side:
                    return self._send_json(403, {"error": "Unauthorized"})
                if action == "resign":
                    winner = "Black" if side == "w" else "White"
                    room["result"] = {"title": "Resigned", "subtitle": f"{winner} wins by resignation"}
                    broadcast_room(room, "gameover", room["result"])
                elif action == "draw_accept":
                    room["result"] = {"title": "Draw", "subtitle": "Draw by agreement"}
                    broadcast_room(room, "gameover", room["result"])
                elif action == "draw_offer":
                    broadcast_room(room, "draw_offer", {"from": side})
                elif action == "rematch":
                    room["moves"] = []
                    room["result"] = None
                    broadcast_room(room, "rematch", {})
            return self._send_json(200, {"ok": True})

        return self._send_json(404, {"error": "Not found"})

    def log_message(self, format, *args):
        sys.stderr.write(f"[blood-chess] {format % args}\n")


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), ChessHandler)
    print(f"Blood Chess 0.3 Platform running at http://127.0.0.1:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
