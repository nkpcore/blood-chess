"""
Self-play NNUE trainer for Blood Chess (BLNN v1 binary format).
Architecture matches nnue.blood exactly: 768 -> 64x2 -> 1 (SCReLU, QA=255, QB=64, SCALE=400).
Uses pure Python stdlib so it runs anywhere with zero pip dependencies.

Usage:
  python tools/train_nnue.py --games 25 --depth 2 --epochs 12 --out nets/blood-v1.nnue
"""
import argparse
import math
import os
import random
import struct
import subprocess

NNUE_INPUTS = 768
NNUE_HIDDEN = 64
NNUE_QA = 255
NNUE_QB = 64
NNUE_SCALE = 400
NNUE_MAGIC = 0x424C4E4E

PIECE_MAP = {
    "P": (0, 0), "N": (0, 1), "B": (0, 2), "R": (0, 3), "Q": (0, 4), "K": (0, 5),
    "p": (1, 0), "n": (1, 1), "b": (1, 2), "r": (1, 3), "q": (1, 4), "k": (1, 5),
}


def feature_idx(perspective: int, color: int, kind: int, sq: int) -> int:
    rel_col = 0 if color == perspective else 1
    rel_sq = sq if perspective == 0 else (sq ^ 56)
    return rel_col * 384 + kind * 64 + rel_sq


def parse_fen_features(fen: str):
    parts = fen.strip().split()
    ranks = parts[0].split("/")
    stm = 0 if parts[1] == "w" else 1
    w_feats = []
    b_feats = []
    for ri, rank_str in enumerate(ranks):
        rank = 7 - ri
        file_idx = 0
        for ch in rank_str:
            if "1" <= ch <= "8":
                file_idx += int(ch)
            else:
                color, kind = PIECE_MAP[ch]
                sq = rank * 8 + file_idx
                w_feats.append(feature_idx(0, color, kind, sq))
                b_feats.append(feature_idx(1, color, kind, sq))
                file_idx += 1
    return stm, w_feats, b_feats


def generate_selfplay(engine_exe: str, dataset_path: str, games: int, depth: int):
    os.makedirs(os.path.dirname(dataset_path) or ".", exist_ok=True)
    cmds = f"uci\nselfplay {games} {depth} {dataset_path}\nquit\n"
    proc = subprocess.run(
        [engine_exe],
        input=cmds,
        text=True,
        capture_output=True,
        timeout=180,
        cwd=os.path.dirname(os.path.abspath(engine_exe)),
    )
    for line in (proc.stdout or "").splitlines():
        if "selfplay" in line:
            print(line)


def load_dataset(path: str):
    samples = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or "|" not in line:
                continue
            fen, score_str = line.split("|", 1)
            try:
                score_cp = int(score_str)
            except ValueError:
                continue
            stm, wf, bf = parse_fen_features(fen)
            # Sigmoid target in (0, 1) matching cp->WDL scaling
            target = 1.0 / (1.0 + math.exp(-score_cp / 400.0))
            samples.append((stm, wf, bf, target, score_cp))
    return samples


def clamp_i16(x: float) -> int:
    v = int(round(x))
    return max(-32767, min(32767, v))


def train_and_export(samples, out_path: str, epochs: int, lr: float):
    rng = random.Random(42)
    # Initialize float weights (small symmetric random values)
    ft_w = [[rng.uniform(-0.08, 0.08) for _ in range(NNUE_HIDDEN)] for _ in range(NNUE_INPUTS)]
    ft_b = [rng.uniform(-0.05, 0.05) for _ in range(NNUE_HIDDEN)]
    out_w = [rng.uniform(-0.15, 0.15) for _ in range(NNUE_HIDDEN * 2)]
    out_b = 0.0

    for ep in range(1, epochs + 1):
        rng.shuffle(samples)
        loss_sum = 0.0
        for stm, wf, bf, target, _ in samples:
            stm_f = wf if stm == 0 else bf
            ntm_f = bf if stm == 0 else wf

            # Forward pass (clipped ReLU squared approximation -> smooth ReLU in [0, 1])
            acc_s = ft_b[:]
            for f in stm_f:
                row = ft_w[f]
                for i in range(NNUE_HIDDEN):
                    acc_s[i] += row[i]
            acc_n = ft_b[:]
            for f in ntm_f:
                row = ft_w[f]
                for i in range(NNUE_HIDDEN):
                    acc_n[i] += row[i]

            act_s = [0.0] * NNUE_HIDDEN
            act_n = [0.0] * NNUE_HIDDEN
            raw = out_b
            for i in range(NNUE_HIDDEN):
                xs = min(1.0, max(0.0, acc_s[i]))
                xn = min(1.0, max(0.0, acc_n[i]))
                act_s[i] = xs * xs
                act_n[i] = xn * xn
                raw += act_s[i] * out_w[i] + act_n[i] * out_w[NNUE_HIDDEN + i]

            pred = 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, raw))))
            diff = pred - target
            loss_sum += diff * diff
            d_raw = 2.0 * diff * pred * (1.0 - pred)

            # Backward pass
            for i in range(NNUE_HIDDEN):
                xs = min(1.0, max(0.0, acc_s[i]))
                xn = min(1.0, max(0.0, acc_n[i]))
                gs = d_raw * out_w[i] * (2.0 * xs if 0.0 < acc_s[i] < 1.0 else 0.0)
                gn = d_raw * out_w[NNUE_HIDDEN + i] * (2.0 * xn if 0.0 < acc_n[i] < 1.0 else 0.0)
                out_w[i] -= lr * d_raw * act_s[i]
                out_w[NNUE_HIDDEN + i] -= lr * d_raw * act_n[i]
                ft_b[i] -= lr * (gs + gn)
                for f in stm_f:
                    ft_w[f][i] -= lr * gs
                for f in ntm_f:
                    ft_w[f][i] -= lr * gn
            out_b -= lr * d_raw

        mse = loss_sum / max(1, len(samples))
        print(f"epoch {ep:2d}/{epochs}  mse={mse:.5f}  samples={len(samples)}")

    # Quantize to BLNN v1 (i16/i32 little-endian)
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(struct.pack("<III", NNUE_MAGIC, 1, NNUE_HIDDEN))
        for r in range(NNUE_INPUTS):
            f.write(struct.pack("<" + "h" * NNUE_HIDDEN, *(clamp_i16(v * NNUE_QA) for v in ft_w[r])))
        f.write(struct.pack("<" + "h" * NNUE_HIDDEN, *(clamp_i16(v * NNUE_QA) for v in ft_b)))
        f.write(struct.pack("<" + "h" * (NNUE_HIDDEN * 2), *(clamp_i16(v * NNUE_QB) for v in out_w)))
        # Match nnue.blood: (sum / QA) * SCALE / (QA * QB)
        q_bias = int(round(out_b * NNUE_QA * NNUE_QB))
        f.write(struct.pack("<i", q_bias))
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"Exported BLNN v1 weights to {out_path} ({size_kb:.1f} KB)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", default="blood-chess.exe")
    parser.add_argument("--dataset", default="nets/selfplay.txt")
    parser.add_argument("--games", type=int, default=20)
    parser.add_argument("--depth", type=int, default=2)
    parser.add_argument("--epochs", type=int, default=10)
    parser.add_argument("--lr", type=float, default=0.05)
    parser.add_argument("--out", default="nets/blood-v1.nnue")
    args = parser.parse_args()

    if args.games > 0:
        print(f"Generating {args.games} self-play games at depth {args.depth}...")
        generate_selfplay(args.engine, args.dataset, args.games, args.depth)
    samples = load_dataset(args.dataset)
    if not samples:
        raise RuntimeError("No training samples found in " + args.dataset)
    print(f"Training NNUE (768 -> 64x2 -> 1 SCReLU) on {len(samples)} positions...")
    train_and_export(samples, args.out, args.epochs, args.lr)


if __name__ == "__main__":
    main()
