# Blood Chess

A full Chess.com-style web chess platform powered by a native **Blood** (`v0.0.25`) chess engine with UCI support, Magic Bitboards, Incremental PeSTO/NNUE evaluation, and Lazy SMP multi-threading.

## Features

### Native Blood Engine (`blood-chess.exe`)
- **Board & Rules:** 64-bit Magic Bitboards (O(1) sliding lookups), Zobrist hashing, full FIDE legality verified by perft (Start, Kiwipete, Position 3 en passant pin, Position 4 promotions/castling, Position 5), 50-move rule, threefold repetition, insufficient material.
- **Evaluation:** Incremental PeSTO tapered evaluation + endgame mop-up heuristic + optional quantized 2-perspective **NNUE** inference (`768 -> 64x2 -> 1`, `SCReLU`, `BLNN` v1 binary format).
- **Search:** PVS / Alpha-Beta, iterative deepening with aspiration windows, Transposition Table (resizable 1–256 MB), quiescence search + delta/SEE pruning, Static Exchange Evaluation (SEE) with x-ray discovery, Null Move Pruning, Reverse Futility Pruning, Futility Pruning, Late Move Pruning (LMP), Late Move Reductions (LMR), Internal Iterative Reductions (IIR), ProbCut, Singular Extensions, killer moves, history gravity, and **Lazy SMP** OS multi-threading.
- **Protocols:** Interactive CLI, standard **UCI** (`cutechess-cli` / `fastchess` compatible), and `selfplay <games> <depth> <out_path>` dataset generator.

### Web Platform (`http://127.0.0.1:8080`)
- **Play:** 6 Blood bot personalities (400–2400), Local 2-Player, Fischer increment clocks, multi-premoves (right-click clears), multi-color arrows (`default` orange/red, `Ctrl` red/yellow, `Alt` blue, `Shift` green), live Opening detection (18+ ECO openings), Bot quips, Offer Draw, Resign.
- **Game Review:** Expected Points / CAPS2-inspired Accuracy %, move classifications (`!!`, `!`, `★`, `✓`, `•`, `B`, `?!`, `?`, `×`, `??`), floating board badges, Coach bubble, interactive clickable SVG eval graph, side-by-side summary table.
- **Analysis:** Live SSE streaming engine telemetry, **Multi-PV Top 3 Lines**, Threat Map overlay, PGN import/export, FEN load/copy.
- **Training:** Puzzles, **Puzzle Rush** (3m / 3 strikes), **Endgame Drills** (KQ, KR, Ladder, Opposition, Lucena, Philidor), **Vision Trainer** (30s coordinate drill).
- **Online Rooms:** Pure-stdlib SSE multiplayer rooms with 6-character codes, invite links (`?room=CODE`), spectator mode, resign, and rematch.
- **Persistence:** SQLite (`blood_chess.db`) storing saved games and Elo rating history.

## Commands

```powershell
# Run Blood engine checks, 24 unit tests, and build native binary
blood check
blood test
blood build -o blood-chess.exe

# Run engine NPS & tactical benchmark
python tools/bench.py --depth 5

# Generate self-play data & train BLNN v1 NNUE weights
python tools/train_nnue.py --games 50 --depth 2 --epochs 15 --out nets/blood-v1.nnue

# Start the web platform (http://127.0.0.1:8080)
python server.py
```

## Benchmarking vs Stockfish 19

```powershell
fastchess -engine cmd=blood-chess.exe name="Blood Chess" option.Threads=2 option.Hash=32 `
          -engine cmd=path\to\stockfish-19.exe name="Stockfish 19" option.Threads=2 option.Hash=32 `
          -each tc=10+0.1 -rounds 20 -repeat
```
