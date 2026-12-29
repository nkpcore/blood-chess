"""
Automated NPS / nodes / tactical benchmark suite for Blood Chess.
Usage:
  python tools/bench.py
  python tools/bench.py --depth 5
"""
import argparse
import os
import re
import subprocess
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENGINE = os.path.join(ROOT, "blood-chess.exe")

BENCH_FENS = [
    ("Start position", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", None),
    ("Kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", None),
    ("Sicilian Najdorf", "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6", None),
    ("Endgame KRP vs KR", "8/5k2/4R3/8/4P3/4K3/r7/8 w - - 0 1", None),
    ("Back-rank Mate-in-1", "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "a1a8"),
    ("Queen Capture", "4k3/8/8/3q4/8/2N5/P7/4K3 w - - 0 1", "c3d5"),
]

INFO_RE = re.compile(r"info\s+depth\s+(\d+)\s+score\s+(cp|mate)\s+(-?\d+)\s+nodes\s+(\d+)")
BEST_RE = re.compile(r"bestmove\s+([a-h1-8qrbn]+)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--depth", type=int, default=5)
    parser.add_argument("--threads", type=int, default=1)
    args = parser.parse_args()

    total_nodes = 0
    t0 = time.perf_counter()
    tactics_ok = 0
    tactics_total = 0

    print(f"Blood Chess Benchmark (depth={args.depth}, threads={args.threads})")
    print("-" * 68)
    for name, fen, expected in BENCH_FENS:
        cmds = (
            "uci\n"
            f"setoption name Threads value {args.threads}\n"
            "isready\n"
            f"position fen {fen}\n"
            f"go depth {args.depth}\n"
            "quit\n"
        )
        ts = time.perf_counter()
        proc = subprocess.run([ENGINE], input=cmds, text=True, capture_output=True, timeout=60, cwd=ROOT)
        dt = max(0.001, time.perf_counter() - ts)
        infos = list(INFO_RE.finditer(proc.stdout or ""))
        bm = BEST_RE.search(proc.stdout or "")
        move = bm.group(1) if bm else "????"
        nodes = int(infos[-1].group(4)) if infos else 0
        score = f"{infos[-1].group(2)} {infos[-1].group(3)}" if infos else "n/a"
        total_nodes += nodes
        status = ""
        if expected:
            tactics_total += 1
            if move == expected:
                tactics_ok += 1
                status = " [PASS]"
            else:
                status = f" [FAIL exp={expected}]"
        print(f"{name:<22} best={move:<6} {score:<10} nodes={nodes:>7} nps={int(nodes/dt):>7}{status}")

    elapsed = max(0.001, time.perf_counter() - t0)
    print("-" * 68)
    print(f"Total nodes: {total_nodes:,} | Elapsed: {elapsed:.2f}s | Avg NPS: {int(total_nodes/elapsed):,} | Tactics: {tactics_ok}/{tactics_total}")


if __name__ == "__main__":
    main()
