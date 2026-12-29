"""
Zero-dependency SQLite persistence for Blood Chess (games, ratings, rating history).
"""
import json
import os
import sqlite3
import threading
import time

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(ROOT_DIR, "blood_chess.db")
_LOCK = threading.Lock()


def _conn():
    c = sqlite3.connect(DB_PATH, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def init_db():
    with _LOCK:
        c = _conn()
        try:
            c.executescript(
                """
                CREATE TABLE IF NOT EXISTS games (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at REAL NOT NULL,
                    date_str TEXT NOT NULL,
                    white TEXT NOT NULL,
                    black TEXT NOT NULL,
                    result TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    moves_count INTEGER NOT NULL,
                    time_control TEXT NOT NULL,
                    pgn TEXT NOT NULL,
                    uci_moves_json TEXT NOT NULL,
                    white_accuracy REAL,
                    black_accuracy REAL
                );
                CREATE TABLE IF NOT EXISTS ratings (
                    pool TEXT PRIMARY KEY,
                    rating INTEGER NOT NULL,
                    wins INTEGER NOT NULL DEFAULT 0,
                    losses INTEGER NOT NULL DEFAULT 0,
                    draws INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS rating_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at REAL NOT NULL,
                    pool TEXT NOT NULL,
                    rating INTEGER NOT NULL
                );
                """
            )
            for pool in ("rapid", "blitz", "bullet", "puzzle"):
                c.execute(
                    "INSERT OR IGNORE INTO ratings(pool, rating, wins, losses, draws) VALUES(?, 1200, 0, 0, 0)",
                    (pool,),
                )
            c.commit()
        finally:
            c.close()


def list_games(limit: int = 50) -> list[dict]:
    with _LOCK:
        c = _conn()
        try:
            rows = c.execute(
                "SELECT * FROM games ORDER BY id DESC LIMIT ?", (max(1, min(200, limit)),)
            ).fetchall()
            out = []
            for r in rows:
                out.append({
                    "id": r["id"],
                    "date": r["date_str"],
                    "white": r["white"],
                    "black": r["black"],
                    "result": r["result"],
                    "reason": r["reason"],
                    "moves": r["moves_count"],
                    "timeControl": r["time_control"],
                    "pgn": r["pgn"],
                    "uciMoves": json.loads(r["uci_moves_json"] or "[]"),
                    "whiteAccuracy": r["white_accuracy"],
                    "blackAccuracy": r["black_accuracy"],
                })
            return out
        finally:
            c.close()


def save_game(g: dict) -> dict:
    with _LOCK:
        c = _conn()
        try:
            cur = c.execute(
                """
                INSERT INTO games(created_at, date_str, white, black, result, reason, moves_count, time_control, pgn, uci_moves_json, white_accuracy, black_accuracy)
                VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    time.time(),
                    g.get("date", time.strftime("%Y-%m-%d %H:%M")),
                    g.get("white", "White"),
                    g.get("black", "Black"),
                    g.get("result", "*"),
                    g.get("reason", ""),
                    int(g.get("moves", 0)),
                    g.get("timeControl", "Unlimited"),
                    g.get("pgn", ""),
                    json.dumps(g.get("uciMoves", [])),
                    g.get("whiteAccuracy"),
                    g.get("blackAccuracy"),
                ),
            )
            c.commit()
            return {"ok": True, "id": cur.lastrowid}
        finally:
            c.close()


def clear_games():
    with _LOCK:
        c = _conn()
        try:
            c.execute("DELETE FROM games")
            c.commit()
            return {"ok": True}
        finally:
            c.close()


def get_ratings() -> dict:
    with _LOCK:
        c = _conn()
        try:
            rows = c.execute("SELECT * FROM ratings").fetchall()
            ratings = {}
            for r in rows:
                ratings[r["pool"]] = {
                    "rating": r["rating"],
                    "wins": r["wins"],
                    "losses": r["losses"],
                    "draws": r["draws"],
                }
            hist_rows = c.execute(
                "SELECT pool, rating, created_at FROM rating_history ORDER BY id DESC LIMIT 40"
            ).fetchall()
            history = [{"pool": h["pool"], "rating": h["rating"], "ts": h["created_at"]} for h in reversed(hist_rows)]
            return {"ratings": ratings, "history": history}
        finally:
            c.close()


def update_rating(pool: str, rating: int, outcome: str = ""):
    if pool not in ("rapid", "blitz", "bullet", "puzzle"):
        return {"ok": False}
    with _LOCK:
        c = _conn()
        try:
            w_inc = 1 if outcome == "w" else 0
            l_inc = 1 if outcome == "l" else 0
            d_inc = 1 if outcome == "d" else 0
            c.execute(
                "UPDATE ratings SET rating = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE pool = ?",
                (int(rating), w_inc, l_inc, d_inc, pool),
            )
            c.execute(
                "INSERT INTO rating_history(created_at, pool, rating) VALUES(?, ?, ?)",
                (time.time(), pool, int(rating)),
            )
            c.commit()
            return {"ok": True}
        finally:
            c.close()
