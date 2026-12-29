// Blood Chess Platform — Full chess.com-style client powered by Blood Chess 0.2 UCI engine
(() => {
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const FILES = "abcdefgh";
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const STORAGE_HISTORY = "blood_chess_history_v1";
  const STORAGE_PUZZLES = "blood_chess_puzzles_v1";
  const STORAGE_SETTINGS = "blood_chess_settings_v1";
  const STORAGE_PROFILE = "blood_chess_profile_v1";

  let profile = Object.assign(
    { rapid: 1200, blitz: 1200, bullet: 1200, puzzle: 1200, w: 0, l: 0, d: 0 },
    safeJsonParse(localStorage.getItem(STORAGE_PROFILE), {})
  );
  function saveProfile() { try { localStorage.setItem(STORAGE_PROFILE, JSON.stringify(profile)); } catch (_) {} }
  function updateElo(pool, oppElo, score) {
    const cur = profile[pool] || 1200;
    const expected = 1 / (1 + Math.pow(10, (oppElo - cur) / 400));
    profile[pool] = Math.max(200, Math.round(cur + 32 * (score - expected)));
    saveProfile();
    renderProfileUI();
    const outcome = score === 1 ? "w" : (score === 0 ? "l" : "d");
    fetch("/api/ratings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pool, rating: profile[pool], outcome }) }).catch(() => {});
  }
  function renderProfileUI() {
    document.getElementById("rt-rapid").textContent = profile.rapid;
    document.getElementById("rt-blitz").textContent = profile.blitz;
    document.getElementById("rt-bullet").textContent = profile.bullet;
    document.getElementById("rt-puzzle").textContent = profile.puzzle;
    document.getElementById("profile-record").textContent = `${profile.w}W / ${profile.l}L / ${profile.d}D`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  let quipTimer = null;
  function showBotQuip(category) {
    if (activeView !== "play" || playMode !== "engine") return;
    const list = BOT_QUIPS[category];
    if (!list || !list.length) return;
    const el = document.getElementById("bot-bubble");
    if (!el) return;
    el.textContent = list[Math.floor(Math.random() * list.length)];
    el.classList.remove("hidden");
    if (quipTimer) clearTimeout(quipTimer);
    quipTimer = setTimeout(() => el.classList.add("hidden"), 3400);
  }

  function updateOpeningBanner() {
    const ucis = history.map((h) => moveToUci(h.mv));
    let matched = null;
    let bestLen = 0;
    for (const op of OPENINGS) {
      let n = 0;
      while (n < op.moves.length && n < ucis.length && op.moves[n] === ucis[n]) n++;
      if (n >= 2 && n > bestLen) { bestLen = n; matched = op; }
    }
    const nameEl = document.getElementById("opening-name");
    const ecoEl = document.getElementById("opening-eco");
    if (nameEl && ecoEl) {
      nameEl.textContent = matched ? matched.name : (ucis.length === 0 ? "Starting Position" : "Custom Position");
      ecoEl.textContent = matched ? matched.eco : "—";
    }
  }

  let reviewDataMap = new Map(); // ply -> review item
  let showThreats = false;
  let visionActive = false;
  let visionTargetSq = -1;
  let visionTimer = null;
  let visionSecLeft = 30;
  let visionHits = 0;
  let visionMisses = 0;
  const STORAGE_VISION = "blood_chess_vision_v1";
  let visionBest = parseInt(localStorage.getItem(STORAGE_VISION) || "0", 10) || 0;

  // ----- Settings Persistence -----
  let settings = Object.assign(
    { theme: "green", sound: true, soundTheme: "wood", coords: true, autoQueen: false, threads: 2, hash: 16, useNnue: false },
    safeJsonParse(localStorage.getItem(STORAGE_SETTINGS), {})
  );
  function safeJsonParse(raw, fallback) {
    try { return raw ? JSON.parse(raw) : fallback; } catch (_) { return fallback; }
  }
  function saveSettings() {
    try { localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings)); } catch (_) {}
  }

  function applyTheme(themeKey) {
    const t = BOARD_THEMES[themeKey] || BOARD_THEMES.green;
    const r = document.documentElement.style;
    r.setProperty("--sq-light", t.light);
    r.setProperty("--sq-dark", t.dark);
    r.setProperty("--sq-highlight-light", t.hiLight);
    r.setProperty("--sq-highlight-dark", t.hiDark);
  }

  // ----- Web Audio Sounds -----
  let audioCtx = null;
  function playSound(type) {
    if (!settings.sound) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (type === "capture") {
        osc.type = "triangle"; osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(90, now + 0.09);
        gain.gain.setValueAtTime(0.22, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.start(now); osc.stop(now + 0.12);
      } else if (type === "check") {
        osc.type = "sine"; osc.frequency.setValueAtTime(660, now);
        osc.frequency.exponentialRampToValueAtTime(440, now + 0.12);
        gain.gain.setValueAtTime(0.18, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.start(now); osc.stop(now + 0.15);
      } else if (type === "castle") {
        osc.type = "triangle"; osc.frequency.setValueAtTime(300, now); osc.frequency.setValueAtTime(390, now + 0.055);
        gain.gain.setValueAtTime(0.14, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
        osc.start(now); osc.stop(now + 0.14);
      } else if (type === "gameover" || type === "success") {
        osc.type = "sine"; osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(type === "success" ? 659.25 : 392.0, now + 0.12);
        gain.gain.setValueAtTime(0.18, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now); osc.stop(now + 0.36);
      } else if (type === "wrong") {
        osc.type = "sawtooth"; osc.frequency.setValueAtTime(180, now);
        osc.frequency.linearRampToValueAtTime(130, now + 0.15);
        gain.gain.setValueAtTime(0.12, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now); osc.stop(now + 0.2);
      } else if (type === "tick") {
        osc.type = "sine"; osc.frequency.setValueAtTime(880, now);
        gain.gain.setValueAtTime(0.08, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        osc.start(now); osc.stop(now + 0.045);
      } else {
        osc.type = "triangle"; osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(160, now + 0.06);
        gain.gain.setValueAtTime(0.14, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
        osc.start(now); osc.stop(now + 0.08);
      }
    } catch (_) {}
  }

  // ----- FIDE Rules Engine (0=a8 .. 63=h1) -----
  const isWhite = (p) => p && p === p.toUpperCase();
  const pieceColor = (p) => (isWhite(p) ? "w" : "b");
  const opp = (c) => (c === "w" ? "b" : "w");
  const rcToSq = (r, c) => r * 8 + c;
  const sqToRC = (sq) => [Math.floor(sq / 8), sq % 8];
  const sqToAlg = (sq) => FILES[sq % 8] + (8 - Math.floor(sq / 8));
  function algToSq(s) {
    if (!s || s.length < 2) return -1;
    const c = FILES.indexOf(s[0]);
    const r = 8 - parseInt(s[1], 10);
    if (c < 0 || c > 7 || r < 0 || r > 7) return -1;
    return rcToSq(r, c);
  }

  function parseFen(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error("Invalid FEN");
    const board = new Array(64).fill(null);
    const ranks = parts[0].split("/");
    if (ranks.length !== 8) throw new Error("FEN needs 8 ranks");
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of ranks[r]) {
        if (ch >= "1" && ch <= "8") c += parseInt(ch, 10);
        else if ("PNBRQKpnbrqk".includes(ch)) { board[rcToSq(r, c)] = ch; c++; }
        else throw new Error("Invalid FEN piece: " + ch);
      }
      if (c !== 8) throw new Error("Invalid rank width");
    }
    return {
      board,
      turn: parts[1] === "b" ? "b" : "w",
      castling: { K: parts[2].includes("K"), Q: parts[2].includes("Q"), k: parts[2].includes("k"), q: parts[2].includes("q") },
      ep: parts[3] === "-" ? -1 : algToSq(parts[3]),
      halfmove: parts[4] ? parseInt(parts[4], 10) || 0 : 0,
      fullmove: parts[5] ? Math.max(1, parseInt(parts[5], 10) || 1) : 1,
    };
  }

  function posKey(pos) {
    let s = "";
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = pos.board[rcToSq(r, c)];
        if (!p) empty++;
        else { if (empty) { s += empty; empty = 0; } s += p; }
      }
      if (empty) s += empty;
      if (r < 7) s += "/";
    }
    const cast = (pos.castling.K ? "K" : "") + (pos.castling.Q ? "Q" : "") + (pos.castling.k ? "k" : "") + (pos.castling.q ? "q" : "") || "-";
    return `${s} ${pos.turn} ${cast} ${pos.ep >= 0 ? sqToAlg(pos.ep) : "-"}`;
  }
  const toFen = (pos) => `${posKey(pos)} ${pos.halfmove} ${pos.fullmove}`;
  const clonePos = (pos) => ({ board: pos.board.slice(), turn: pos.turn, castling: { ...pos.castling }, ep: pos.ep, halfmove: pos.halfmove, fullmove: pos.fullmove });

  function isSquareAttacked(pos, sq, byColor) {
    const [r, c] = sqToRC(sq);
    const pr = byColor === "w" ? r + 1 : r - 1;
    const pawn = byColor === "w" ? "P" : "p";
    if (pr >= 0 && pr < 8) {
      if (c > 0 && pos.board[rcToSq(pr, c - 1)] === pawn) return true;
      if (c < 7 && pos.board[rcToSq(pr, c + 1)] === pawn) return true;
    }
    const knight = byColor === "w" ? "N" : "n";
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && pos.board[rcToSq(nr, nc)] === knight) return true;
    }
    const king = byColor === "w" ? "K" : "k";
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && pos.board[rcToSq(nr, nc)] === king) return true;
    }
    const bishop = byColor === "w" ? "B" : "b", queen = byColor === "w" ? "Q" : "q", rook = byColor === "w" ? "R" : "r";
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = pos.board[rcToSq(nr, nc)];
        if (p) { if (p === bishop || p === queen) return true; break; }
        nr += dr; nc += dc;
      }
    }
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = pos.board[rcToSq(nr, nc)];
        if (p) { if (p === rook || p === queen) return true; break; }
        nr += dr; nc += dc;
      }
    }
    return false;
  }

  const kingSq = (pos, color) => pos.board.indexOf(color === "w" ? "K" : "k");
  const inCheck = (pos, color) => { const k = kingSq(pos, color); return k >= 0 && isSquareAttacked(pos, k, opp(color)); };

  function applyMove(pos, mv) {
    const np = clonePos(pos);
    const p = np.board[mv.from], target = np.board[mv.to];
    np.board[mv.from] = null;
    np.ep = -1;
    if (mv.ep) np.board[mv.to + (pos.turn === "w" ? 8 : -8)] = null;
    np.board[mv.to] = mv.promo ? (pos.turn === "w" ? mv.promo.toUpperCase() : mv.promo) : p;
    if (mv.castle === "K") { np.board[61] = "R"; np.board[63] = null; }
    if (mv.castle === "Q") { np.board[59] = "R"; np.board[56] = null; }
    if (mv.castle === "k") { np.board[5] = "r"; np.board[7] = null; }
    if (mv.castle === "q") { np.board[3] = "r"; np.board[0] = null; }
    if (mv.doublePush) np.ep = (mv.from + mv.to) / 2;
    if (mv.from === 60 || mv.to === 60) { np.castling.K = false; np.castling.Q = false; }
    if (mv.from === 63 || mv.to === 63) np.castling.K = false;
    if (mv.from === 56 || mv.to === 56) np.castling.Q = false;
    if (mv.from === 4 || mv.to === 4) { np.castling.k = false; np.castling.q = false; }
    if (mv.from === 7 || mv.to === 7) np.castling.k = false;
    if (mv.from === 0 || mv.to === 0) np.castling.q = false;
    np.halfmove = (p.toLowerCase() === "p" || target || mv.ep) ? 0 : np.halfmove + 1;
    if (pos.turn === "b") np.fullmove++;
    np.turn = opp(pos.turn);
    return np;
  }

  function genLegalMoves(pos) {
    const moves = [], us = pos.turn, them = opp(us);
    for (let sq = 0; sq < 64; sq++) {
      const p = pos.board[sq];
      if (!p || pieceColor(p) !== us) continue;
      const [r, c] = sqToRC(sq), kind = p.toLowerCase();
      if (kind === "p") {
        const dir = us === "w" ? -1 : 1, startRank = us === "w" ? 6 : 1, promoRank = us === "w" ? 0 : 7;
        const r1 = r + dir;
        if (r1 >= 0 && r1 < 8) {
          const to1 = rcToSq(r1, c);
          if (!pos.board[to1]) {
            if (r1 === promoRank) ["q","r","b","n"].forEach((pr) => moves.push({ from: sq, to: to1, promo: pr }));
            else {
              moves.push({ from: sq, to: to1 });
              if (r === startRank) { const to2 = rcToSq(r + dir * 2, c); if (!pos.board[to2]) moves.push({ from: sq, to: to2, doublePush: true }); }
            }
          }
          for (const dc of [-1, 1]) {
            const nc = c + dc; if (nc < 0 || nc > 7) continue;
            const to = rcToSq(r1, nc), t = pos.board[to];
            if (t && pieceColor(t) === them) {
              if (r1 === promoRank) ["q","r","b","n"].forEach((pr) => moves.push({ from: sq, to, promo: pr, capture: t }));
              else moves.push({ from: sq, to, capture: t });
            } else if (to === pos.ep) moves.push({ from: sq, to, ep: true, capture: us === "w" ? "p" : "P" });
          }
        }
      } else if (kind === "n") {
        for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
          const nr = r + dr, nc = c + dc; if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const to = rcToSq(nr, nc), t = pos.board[to];
          if (!t || pieceColor(t) === them) moves.push({ from: sq, to, capture: t || null });
        }
      } else if (kind === "b" || kind === "r" || kind === "q") {
        const dirs = [];
        if (kind === "b" || kind === "q") dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
        if (kind === "r" || kind === "q") dirs.push([-1,0],[1,0],[0,-1],[0,1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr, nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const to = rcToSq(nr, nc), t = pos.board[to];
            if (!t) moves.push({ from: sq, to });
            else { if (pieceColor(t) === them) moves.push({ from: sq, to, capture: t }); break; }
            nr += dr; nc += dc;
          }
        }
      } else if (kind === "k") {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const nr = r + dr, nc = c + dc; if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const to = rcToSq(nr, nc), t = pos.board[to];
          if (!t || pieceColor(t) === them) moves.push({ from: sq, to, capture: t || null });
        }
        if (!isSquareAttacked(pos, sq, them)) {
          if (us === "w" && sq === 60) {
            if (pos.castling.K && !pos.board[61] && !pos.board[62] && pos.board[63] === "R" && !isSquareAttacked(pos, 61, "b") && !isSquareAttacked(pos, 62, "b")) moves.push({ from: 60, to: 62, castle: "K" });
            if (pos.castling.Q && !pos.board[59] && !pos.board[58] && !pos.board[57] && pos.board[56] === "R" && !isSquareAttacked(pos, 59, "b") && !isSquareAttacked(pos, 58, "b")) moves.push({ from: 60, to: 58, castle: "Q" });
          } else if (us === "b" && sq === 4) {
            if (pos.castling.k && !pos.board[5] && !pos.board[6] && pos.board[7] === "r" && !isSquareAttacked(pos, 5, "w") && !isSquareAttacked(pos, 6, "w")) moves.push({ from: 4, to: 6, castle: "k" });
            if (pos.castling.q && !pos.board[3] && !pos.board[2] && !pos.board[1] && pos.board[0] === "r" && !isSquareAttacked(pos, 3, "w") && !isSquareAttacked(pos, 2, "w")) moves.push({ from: 4, to: 2, castle: "q" });
          }
        }
      }
    }
    return moves.filter((mv) => !inCheck(applyMove(pos, mv), us));
  }

  function isInsufficientMaterial(pos) {
    const minors = [];
    for (let i = 0; i < 64; i++) {
      const p = pos.board[i]; if (!p) continue;
      const k = p.toLowerCase();
      if (k === "p" || k === "r" || k === "q") return false;
      if (k === "b" || k === "n") minors.push({ p, sq: i });
    }
    if (minors.length <= 1) return true;
    if (minors.length === 2 && minors[0].p.toLowerCase() === "b" && minors[1].p.toLowerCase() === "b" && pieceColor(minors[0].p) !== pieceColor(minors[1].p)) {
      return ((Math.floor(minors[0].sq / 8) + (minors[0].sq % 8)) & 1) === ((Math.floor(minors[1].sq / 8) + (minors[1].sq % 8)) & 1);
    }
    return false;
  }

  const moveToUci = (mv) => sqToAlg(mv.from) + sqToAlg(mv.to) + (mv.promo || "");

  function moveToSan(pos, mv, nextPos) {
    const suf = inCheck(nextPos, nextPos.turn) ? (genLegalMoves(nextPos).length === 0 ? "#" : "+") : "";
    if (mv.castle === "K" || mv.castle === "k") return "O-O" + suf;
    if (mv.castle === "Q" || mv.castle === "q") return "O-O-O" + suf;
    const p = pos.board[mv.from], kind = p.toLowerCase();
    let s = "";
    if (kind === "p") { if (mv.capture) s += FILES[mv.from % 8] + "x"; }
    else {
      s += kind.toUpperCase();
      const others = genLegalMoves(pos).filter((m) => m.to === mv.to && m.from !== mv.from && pos.board[m.from] === p);
      if (others.length) {
        if (!others.some((m) => m.from % 8 === mv.from % 8)) s += FILES[mv.from % 8];
        else if (!others.some((m) => Math.floor(m.from / 8) === Math.floor(mv.from / 8))) s += (8 - Math.floor(mv.from / 8));
        else s += sqToAlg(mv.from);
      }
      if (mv.capture) s += "x";
    }
    return s + sqToAlg(mv.to) + (mv.promo ? "=" + mv.promo.toUpperCase() : "") + suf;
  }

  function buildPgn(result = "*") {
    let out = `[Event "Blood Chess Game"]\n[Site "Local"]\n[Date "${new Date().toISOString().slice(0,10)}"]\n[White "${humanSide === "w" ? "You" : activeBot.name}"]\n[Black "${humanSide === "b" ? "You" : activeBot.name}"]\n[Result "${result}"]\n\n`;
    for (let i = 0; i < history.length; i += 2) {
      out += `${Math.floor(i / 2) + 1}. ${history[i].san}`;
      if (history[i + 1]) out += ` ${history[i + 1].san}`;
      out += " ";
    }
    return out + result;
  }

  // ----- Platform State -----
  let activeView = "play";
  let playMode = "engine"; // "engine" | "local"
  let activeBot = BOTS[4]; // Sable (Master)
  let pos = parseFen(START_FEN);
  let history = [];
  let viewIndex = -1; // -1 = live position, 0..history.length-1 = inspecting past move
  let keyCounts = new Map();
  let legalMoves = [];
  let selectedSq = -1;
  let lastMove = null;
  let humanSide = "w";
  let flipped = false;
  let engineThinking = false;
  let gameOver = false;
  let pendingPromo = null;
  let lastEvalCpWhite = 0;
  let bestEngineMoveUci = null;

  // Arrows & highlights (Chess.com right-click modifier colors)
  let userArrows = [];      // [{from, to, color}]
  let userMarks = new Map(); // sq -> "red"|"yellow"|"blue"|"green"
  let rightDragFrom = -1;
  let lastLowTickSec = -1;

  // Clocks (ms) + increment (ms)
  let baseClockSec = 0;
  let incSec = 0;
  let clocks = { w: 0, b: 0 };
  let clockTimer = null;
  let lastTick = 0;

  // Puzzles state + Puzzle Rush
  let puzzleState = Object.assign({ idx: 0, streak: 0, solvedIds: [], rushBest: 0 }, safeJsonParse(localStorage.getItem(STORAGE_PUZZLES), {}));
  let puzzleStep = 0;
  let puzzleMode = "classic";
  let rushTimer = null;
  let rushSecLeft = 180;
  let rushScore = 0;
  let rushStrikes = 0;
  let savedPlaySnapshot = null;

  // Multi-premove queue + SSE + Online state
  let premoveQueue = []; // [{ from, to }]
  let activeStream = null;
  let onlineRoom = null; // { code, role, token, es }

  // History storage
  let savedGames = safeJsonParse(localStorage.getItem(STORAGE_HISTORY), []);
  function saveGameRecord(result, reason) {
    if (history.length === 0) return;
    const rec = {
      id: Date.now(),
      date: new Date().toLocaleString(),
      white: playMode === "local" ? "White" : (humanSide === "w" ? "You" : activeBot.name),
      black: playMode === "local" ? "Black" : (humanSide === "b" ? "You" : activeBot.name),
      result,
      reason,
      moves: history.length,
      timeControl: baseClockSec === 0 ? "Unlimited" : `${Math.round(baseClockSec / 60)}+${incSec}`,
      pgn: buildPgn(result),
      uciMoves: history.map((h) => moveToUci(h.mv)),
    };
    savedGames.unshift(rec);
    savedGames = savedGames.slice(0, 50);
    try { localStorage.setItem(STORAGE_HISTORY, JSON.stringify(savedGames)); } catch (_) {}
    fetch("/api/games", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rec) }).catch(() => {});
    renderHistoryList();
  }

  // DOM refs
  const boardEl = document.getElementById("board");
  const arrowLayerEl = document.getElementById("arrow-layer");
  const evalWhiteEl = document.getElementById("eval-white");
  const evalLabelEl = document.getElementById("eval-label");
  const engineStatusEl = document.getElementById("engine-status");
  const statScoreEl = document.getElementById("stat-score");
  const statDepthEl = document.getElementById("stat-depth");
  const statNodesEl = document.getElementById("stat-nodes");
  const statPvEl = document.getElementById("stat-pv");
  const movesListEl = document.getElementById("moves-list");
  const abMovesListEl = document.getElementById("analysis-moves-list");
  const fenInputEl = document.getElementById("fen-input");
  const promoOverlayEl = document.getElementById("promo-overlay");
  const promoDialogEl = document.getElementById("promo-dialog");
  const gameoverOverlayEl = document.getElementById("gameover-overlay");

  function displayPos() {
    if (viewIndex >= 0 && viewIndex < history.length) return history[viewIndex].afterPos;
    return pos;
  }

  function recordKey(p) { const k = posKey(p); keyCounts.set(k, (keyCounts.get(k) || 0) + 1); }
  function unrecordKey(p) { const k = posKey(p); const n = (keyCounts.get(k) || 1) - 1; if (n <= 0) keyCounts.delete(k); else keyCounts.set(k, n); }

  function formatClock(ms) {
    if (baseClockSec === 0) return "--:--";
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${s % 60 < 10 ? "0" : ""}${s % 60}`;
  }
  function stopClock() { if (clockTimer) { clearInterval(clockTimer); clockTimer = null; } }
  function startClock() {
    stopClock();
    if (baseClockSec === 0 || gameOver || activeView !== "play") return;
    lastTick = Date.now();
    clockTimer = setInterval(() => {
      const now = Date.now(), dt = now - lastTick; lastTick = now;
      if (gameOver || activeView !== "play") { stopClock(); return; }
      clocks[pos.turn] = Math.max(0, clocks[pos.turn] - dt);
      const secLeft = Math.ceil(clocks[pos.turn] / 1000);
      if (secLeft > 0 && secLeft <= 10 && secLeft !== lastLowTickSec) {
        lastLowTickSec = secLeft;
        playSound("tick");
      }
      updateClocksUI();
      if (clocks[pos.turn] === 0) {
        stopClock();
        const winner = pos.turn === "w" ? "Black" : "White";
        endGame("Time Out", `${winner} wins on time`, pos.turn === "w" ? "0-1" : "1-0");
      }
    }, 100);
  }
  function updateClocksUI() {
    const topSide = flipped ? "w" : "b", botSide = flipped ? "b" : "w";
    const topEl = document.getElementById("top-clock"), botEl = document.getElementById("bottom-clock");
    topEl.textContent = formatClock(clocks[topSide]);
    botEl.textContent = formatClock(clocks[botSide]);
    topEl.className = "clock-box" + (baseClockSec > 0 && pos.turn === topSide && !gameOver ? " active" : "") + (baseClockSec > 0 && clocks[topSide] < 15000 ? " low" : "");
    botEl.className = "clock-box" + (baseClockSec > 0 && pos.turn === botSide && !gameOver ? " active" : "") + (baseClockSec > 0 && clocks[botSide] < 15000 ? " low" : "");
  }

  function updatePlayerBars() {
    const topSide = flipped ? "w" : "b", botSide = flipped ? "b" : "w";
    const setBar = (prefix, side) => {
      const isEng = activeView === "play" && playMode === "engine" && side !== humanSide;
      const name = activeView === "puzzles"
        ? (side === pos.turn ? "Puzzle to Move" : "Opponent")
        : activeView === "analysis"
          ? (side === "w" ? "White" : "Black")
          : playMode === "local"
            ? (side === "w" ? "Player 1 (White)" : "Player 2 (Black)")
            : (isEng ? activeBot.name : "You");
      document.getElementById(`${prefix}-name`).textContent = name;
      const av = document.getElementById(`${prefix}-avatar`);
      av.textContent = isEng ? activeBot.avatar : (side === "w" ? "W" : "B");
      av.style.background = isEng ? activeBot.color : "";
      av.className = "avatar " + (isEng ? "engine-avatar" : "human-avatar");
      const badge = document.getElementById(`${prefix}-badge`);
      badge.textContent = isEng ? `${activeBot.elo}` : (side === "w" ? "White" : "Black");
      badge.className = "badge" + (isEng ? "" : " badge-muted");
    };
    setBar("top", topSide);
    setBar("bottom", botSide);

    const dp = displayPos();
    const startCounts = { P: 8, N: 2, B: 2, R: 2, Q: 1, p: 8, n: 2, b: 2, r: 2, q: 1 };
    const curCounts = {};
    let wMat = 0, bMat = 0;
    for (const pc of dp.board) {
      if (!pc) continue;
      curCounts[pc] = (curCounts[pc] || 0) + 1;
      if (isWhite(pc)) wMat += PIECE_VALUES[pc.toLowerCase()]; else bMat += PIECE_VALUES[pc];
    }
    const renderCaps = (side) => {
      const order = opp(side) === "w" ? ["Q","R","B","N","P"] : ["q","r","b","n","p"];
      let html = "";
      for (const ch of order) {
        for (let i = 0; i < Math.max(0, (startCounts[ch] || 0) - (curCounts[ch] || 0)); i++) {
          html += `<span class="cap-piece">${PIECE_SVGS[ch]}</span>`;
        }
      }
      const adv = side === "w" ? wMat - bMat : bMat - wMat;
      if (adv > 0) html += `<span class="mat-adv">+${adv}</span>`;
      return html;
    };
    document.getElementById("top-captured").innerHTML = renderCaps(topSide);
    document.getElementById("bottom-captured").innerHTML = renderCaps(botSide);
  }

  function updateEvalBar(cpWhite, mateWhite = null) {
    lastEvalCpWhite = cpWhite;
    let pct = 50, label = "0.0";
    if (mateWhite !== null && mateWhite !== undefined) {
      pct = mateWhite > 0 ? 100 : 0;
      label = `M${Math.abs(mateWhite)}`;
    } else {
      pct = Math.max(2, Math.min(98, 50 + 50 * (2 / (1 + Math.exp(-0.0038 * cpWhite)) - 1)));
      label = (cpWhite >= 0 ? "+" : "") + (cpWhite / 100).toFixed(1);
    }
    evalWhiteEl.style.height = `${pct}%`;
    if (flipped) { evalWhiteEl.style.top = "0"; evalWhiteEl.style.bottom = "auto"; }
    else { evalWhiteEl.style.bottom = "0"; evalWhiteEl.style.top = "auto"; }
    evalLabelEl.textContent = label;
    const putBottom = flipped ? cpWhite < 0 : cpWhite >= 0;
    evalLabelEl.className = "eval-label " + (putBottom ? "eval-label-bottom" : "eval-label-top");
  }

  function sqCenter(sq) {
    const [r, c] = sqToRC(sq);
    const vr = flipped ? 7 - r : r, vc = flipped ? 7 - c : c;
    return [vc * 100 + 50, vr * 100 + 50];
  }

  function renderArrows() {
    let svg = `<defs>
      <marker id="ah-green" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto"><polygon points="0 0, 4 2, 0 4" fill="rgba(129,182,76,0.92)"/></marker>
      <marker id="ah-orange" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto"><polygon points="0 0, 4 2, 0 4" fill="rgba(245,158,11,0.90)"/></marker>
      <marker id="ah-red" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto"><polygon points="0 0, 4 2, 0 4" fill="rgba(235,97,80,0.90)"/></marker>
      <marker id="ah-blue" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto"><polygon points="0 0, 4 2, 0 4" fill="rgba(56,189,248,0.90)"/></marker>
    </defs>`;
    const draw = (from, to, color, markerId, width = 18) => {
      const [x1, y1] = sqCenter(from), [x2, y2] = sqCenter(to);
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
      if (len < 10) return;
      const ex = x2 - (dx / len) * 24, ey = y2 - (dy / len) * 24;
      svg += `<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" marker-end="url(#${markerId})"/>`;
    };
    if (bestEngineMoveUci && (activeView === "analysis" || activeView === "play" || activeView === "review")) {
      const f = algToSq(bestEngineMoveUci.slice(0, 2)), t = algToSq(bestEngineMoveUci.slice(2, 4));
      if (f >= 0 && t >= 0) draw(f, t, "rgba(129,182,76,0.82)", "ah-green", 20);
    }
    const palette = {
      orange: ["rgba(245,158,11,0.85)", "ah-orange"],
      red: ["rgba(235,97,80,0.85)", "ah-red"],
      blue: ["rgba(56,189,248,0.85)", "ah-blue"],
      green: ["rgba(129,182,76,0.88)", "ah-green"],
    };
    for (const a of userArrows) {
      const [col, mid] = palette[a.color] || palette.orange;
      draw(a.from, a.to, col, mid, 18);
    }
    arrowLayerEl.innerHTML = svg;
  }

  function renderBoard() {
    const dp = displayPos();
    boardEl.innerHTML = "";
    const chkSq = inCheck(dp, dp.turn) ? kingSq(dp, dp.turn) : -1;
    const isLive = viewIndex === -1;
    const selMoves = (isLive && selectedSq >= 0) ? legalMoves.filter((m) => m.from === selectedSq) : [];
    const targetMap = new Map(selMoves.map((m) => [m.to, m]));
    const showLast = isLive ? lastMove : (history[viewIndex] ? history[viewIndex].mv : null);

    for (let vr = 0; vr < 8; vr++) for (let vc = 0; vc < 8; vc++) {
      const r = flipped ? 7 - vr : vr, c = flipped ? 7 - vc : vc, sq = rcToSq(r, c);
      const sqEl = document.createElement("div");
      sqEl.className = "square " + ((r + c) % 2 === 0 ? "light" : "dark");
      sqEl.dataset.sq = sq;
      if (showLast && (showLast.from === sq || showLast.to === sq)) sqEl.classList.add("last-move");
      if (isLive && selectedSq === sq) sqEl.classList.add("selected");
      if (premoveQueue.some((pm) => pm.from === sq || pm.to === sq)) sqEl.classList.add("premove");
      if (userMarks.has(sq)) sqEl.classList.add(`marked-${userMarks.get(sq)}`);
      if (chkSq === sq) sqEl.classList.add("in-check");
      if (showThreats && dp.board[sq] && pieceColor(dp.board[sq]) === dp.turn && isSquareAttacked(dp, sq, opp(dp.turn))) {
        sqEl.classList.add("threat-weak");
      }
      if (targetMap.has(sq)) sqEl.classList.add(targetMap.get(sq).capture || dp.board[sq] ? "legal-capture" : "legal-dot");

      if (settings.coords) {
        if (vc === 0) { const rl = document.createElement("span"); rl.className = "coord coord-rank"; rl.textContent = 8 - r; sqEl.appendChild(rl); }
        if (vr === 7) { const fl = document.createElement("span"); fl.className = "coord coord-file"; fl.textContent = FILES[c]; sqEl.appendChild(fl); }
      }
      const p = dp.board[sq];
      if (p) {
        const pEl = document.createElement("div");
        pEl.className = "piece";
        pEl.innerHTML = PIECE_SVGS[p];
        pEl.addEventListener("pointerdown", (e) => onPiecePointerDown(e, sq));
        sqEl.appendChild(pEl);
      }
      // Show floating classification badge on destination square during Game Review
      if (activeView === "review" && showLast && showLast.to === sq) {
        const plyIdx = viewIndex === -1 ? history.length - 1 : viewIndex;
        const rItem = reviewDataMap.get(plyIdx);
        if (rItem && CLS_META[rItem.label]) {
          const meta = CLS_META[rItem.label];
          const b = document.createElement("span");
          b.className = "sq-cls-badge";
          b.style.background = meta.color;
          b.title = meta.title;
          b.textContent = meta.symbol;
          sqEl.appendChild(b);
        }
      }
      sqEl.addEventListener("click", () => onSquareClick(sq));
      sqEl.addEventListener("contextmenu", (e) => e.preventDefault());
      sqEl.addEventListener("mousedown", (e) => { if (e.button === 2) rightDragFrom = sq; });
      sqEl.addEventListener("mouseup", (e) => {
        if (e.button === 2 && rightDragFrom >= 0) {
          if (premoveQueue.length > 0 && rightDragFrom === sq) {
            premoveQueue = [];
            showToast("Premoves cleared");
            rightDragFrom = -1;
            renderBoard();
            return;
          }
          // Chess.com modifier colors:
          // default: orange arrow / red square | Ctrl: red / yellow | Alt: blue / blue | Shift: green / green
          const arrowCol = e.shiftKey ? "green" : (e.altKey ? "blue" : (e.ctrlKey ? "red" : "orange"));
          const markCol = e.shiftKey ? "green" : (e.altKey ? "blue" : (e.ctrlKey ? "yellow" : "red"));
          if (rightDragFrom === sq) {
            if (userMarks.get(sq) === markCol) userMarks.delete(sq);
            else userMarks.set(sq, markCol);
          } else {
            const idx = userArrows.findIndex((a) => a.from === rightDragFrom && a.to === sq && a.color === arrowCol);
            if (idx >= 0) userArrows.splice(idx, 1);
            else userArrows.push({ from: rightDragFrom, to: sq, color: arrowCol });
          }
          rightDragFrom = -1;
          renderBoard();
        }
      });
      boardEl.appendChild(sqEl);
    }

    fenInputEl.value = toFen(dp);
    renderArrows();
    updatePlayerBars();
    updateClocksUI();
    updateOpeningBanner();
    renderMovesInto(movesListEl);
    renderMovesInto(abMovesListEl);
  }

  function renderMovesInto(container) {
    if (!container) return;
    container.innerHTML = "";
    const activeIdx = viewIndex === -1 ? history.length - 1 : viewIndex;
    for (let i = 0; i < history.length; i += 2) {
      const row = document.createElement("div");
      row.className = "move-row";
      row.innerHTML = `<span class="move-num">${Math.floor(i / 2) + 1}.</span>`;
      const makeCell = (idx) => {
        const cell = document.createElement("span");
        cell.className = "move-cell" + (idx === activeIdx ? " latest" : "");
        cell.textContent = history[idx] ? history[idx].san : "";
        if (history[idx]) cell.onclick = () => { viewIndex = idx === history.length - 1 ? -1 : idx; renderBoard(); };
        return cell;
      };
      row.appendChild(makeCell(i));
      row.appendChild(makeCell(i + 1));
      container.appendChild(row);
    }
    container.scrollTop = container.scrollHeight;
  }

  function endGame(title, subtitle, pgnResult = "*") {
    gameOver = true;
    stopClock();
    document.getElementById("gameover-title").textContent = title;
    document.getElementById("gameover-subtitle").textContent = subtitle;
    gameoverOverlayEl.classList.remove("hidden");
    playSound("gameover");
    saveGameRecord(pgnResult, `${title} — ${subtitle}`);
    // Update Elo rating when playing vs Blood bot
    if (activeView === "play" && playMode === "engine" && history.length >= 2) {
      const pool = baseClockSec > 0 && baseClockSec <= 120 ? "bullet" : (baseClockSec > 0 && baseClockSec <= 300 ? "blitz" : "rapid");
      let score = 0.5;
      if (pgnResult === "1-0") score = humanSide === "w" ? 1 : 0;
      else if (pgnResult === "0-1") score = humanSide === "b" ? 1 : 0;
      if (score === 1) { profile.w++; showBotQuip("lose"); }
      else if (score === 0) { profile.l++; showBotQuip("win"); }
      else profile.d++;
      updateElo(pool, activeBot.elo, score);
    }
    updateClocksUI();
  }

  function checkGameOver() {
    legalMoves = genLegalMoves(pos);
    if (activeView === "puzzles") return false;
    if (legalMoves.length === 0) {
      if (inCheck(pos, pos.turn)) {
        const w = pos.turn === "w" ? "Black" : "White";
        endGame("Checkmate!", `${w} wins`, pos.turn === "w" ? "0-1" : "1-0");
      } else {
        endGame("Stalemate", "Game drawn", "1/2-1/2");
      }
      return true;
    }
    if (pos.halfmove >= 100) { endGame("Draw", "50-move rule", "1/2-1/2"); return true; }
    if ((keyCounts.get(posKey(pos)) || 0) >= 3) { endGame("Draw", "Threefold repetition", "1/2-1/2"); return true; }
    if (isInsufficientMaterial(pos)) { endGame("Draw", "Insufficient material", "1/2-1/2"); return true; }
    return false;
  }

  function canHumanMove() {
    if (gameOver || viewIndex !== -1) return false;
    if (activeView === "analysis" || activeView === "puzzles" || activeView === "openings") return true;
    if (activeView === "online") return onlineRoom && (onlineRoom.role === pos.turn);
    if (engineThinking) return false;
    return playMode === "local" || pos.turn === humanSide;
  }

  function executeMove(mv, isEngineMove = false) {
    userArrows = [];
    userMarks.clear();
    bestEngineMoveUci = null;

    if (activeView === "puzzles") {
      handlePuzzleMove(mv);
      return;
    }

    if (activeView === "online" && !isEngineMove && onlineRoom && onlineRoom.token) {
      fetch(`/api/rooms/${onlineRoom.code}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ move: moveToUci(mv), token: onlineRoom.token }),
      }).catch(() => {});
    }

    const prevPos = pos;
    const nextPos = applyMove(pos, mv);
    const san = moveToSan(prevPos, mv, nextPos);
    if (!isEngineMove && baseClockSec > 0 && incSec > 0 && activeView === "play") {
      clocks[prevPos.turn] += incSec * 1000;
    }
    history.push({ pos: prevPos, afterPos: nextPos, mv, san });
    pos = nextPos;
    viewIndex = -1;
    recordKey(pos);
    lastMove = mv;
    selectedSq = -1;

    if (inCheck(pos, pos.turn)) { playSound("check"); if (isEngineMove) showBotQuip("check"); }
    else if (mv.castle) playSound("castle");
    else if (mv.capture) { playSound("capture"); if (isEngineMove) showBotQuip("capture"); }
    else playSound("move");

    renderBoard();
    if (activeView === "analysis") {
      legalMoves = genLegalMoves(pos);
      if (document.getElementById("toggle-auto-analyze").checked) {
        requestEngine(false, parseInt(document.getElementById("analysis-depth").value, 10));
      }
      return;
    }
    if (activeView === "online") {
      legalMoves = genLegalMoves(pos);
      renderMovesInto(document.getElementById("online-moves-list"));
      checkGameOver();
      return;
    }

    if (!checkGameOver()) {
      startClock();
      // Execute next queued premove if turn returned to human
      if (isEngineMove && premoveQueue.length > 0 && pos.turn === humanSide) {
        const pm = premoveQueue.shift();
        const cand = legalMoves.find((m) => m.from === pm.from && m.to === pm.to);
        if (cand) {
          setTimeout(() => executeMove(cand, false), 30);
          return;
        } else {
          premoveQueue = [];
        }
      }
      if (!isEngineMove && activeView === "play" && playMode === "engine" && pos.turn !== humanSide) {
        requestEngine(true, activeBot.depth, activeBot.threads);
      }
    }
  }

  function tryMove(from, to) {
    const candidates = legalMoves.filter((m) => m.from === from && m.to === to);
    if (!candidates.length) return false;
    if (candidates.length > 1) {
      if (settings.autoQueen) {
        executeMove(candidates.find((m) => m.promo === "q") || candidates[0]);
        return true;
      }
      pendingPromo = { candidates };
      promoDialogEl.innerHTML = "";
      (pos.turn === "w" ? ["Q","R","B","N"] : ["q","r","b","n"]).forEach((pc) => {
        const btn = document.createElement("button");
        btn.className = "promo-choice";
        btn.innerHTML = PIECE_SVGS[pc];
        btn.onclick = () => {
          promoOverlayEl.classList.add("hidden");
          const mv = pendingPromo && pendingPromo.candidates.find((m) => m.promo === pc.toLowerCase());
          pendingPromo = null;
          if (mv) executeMove(mv);
        };
        promoDialogEl.appendChild(btn);
      });
      promoOverlayEl.classList.remove("hidden");
      return true;
    }
    executeMove(candidates[0]);
    return true;
  }

  function onSquareClick(sq) {
    // Vision Trainer click handler
    if (activeView === "learn" && visionActive) {
      const fb = document.getElementById("vision-feedback");
      if (sq === visionTargetSq) {
        visionHits++;
        playSound("success");
        fb.textContent = `Hit! ${sqToAlg(sq)}`;
        fb.className = "puzzle-feedback correct";
        pickNextVisionSquare();
      } else {
        visionMisses++;
        playSound("wrong");
        fb.textContent = `Clicked ${sqToAlg(sq)} — find ${sqToAlg(visionTargetSq)}!`;
        fb.className = "puzzle-feedback wrong";
      }
      document.getElementById("vision-hits").textContent = String(visionHits);
      document.getElementById("vision-misses").textContent = String(visionMisses);
      return;
    }
    userArrows = []; userMarks.clear();
    // Multi-premove queueing while engine is thinking during Play
    if (activeView === "play" && playMode === "engine" && engineThinking && !gameOver) {
      if (selectedSq >= 0 && selectedSq !== sq) {
        premoveQueue.push({ from: selectedSq, to: sq });
        selectedSq = -1;
        renderBoard();
        return;
      }
      const p = pos.board[sq];
      if (p && pieceColor(p) === humanSide) { selectedSq = sq; }
      else { selectedSq = -1; premoveQueue = []; }
      renderBoard();
      return;
    }
    if (!canHumanMove()) { renderBoard(); return; }
    if (selectedSq >= 0) {
      if (selectedSq === sq) { selectedSq = -1; renderBoard(); return; }
      if (tryMove(selectedSq, sq)) return;
    }
    const p = pos.board[sq];
    selectedSq = (p && pieceColor(p) === pos.turn) ? sq : -1;
    renderBoard();
  }

  function onPiecePointerDown(e, sq) {
    if (e.button !== 0 || !canHumanMove()) return;
    const p = pos.board[sq];
    if (!p || pieceColor(p) !== pos.turn) return;
    e.preventDefault();
    userArrows = []; userMarks.clear();
    selectedSq = sq;
    renderBoard();
    const ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.innerHTML = PIECE_SVGS[p];
    ghost.style.left = `${e.clientX}px`; ghost.style.top = `${e.clientY}px`;
    document.body.appendChild(ghost);
    const onMove = (ev) => { ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`; };
    const onUp = (ev) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      ghost.remove();
      const sqEl = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".square");
      if (sqEl) {
        const to = parseInt(sqEl.dataset.sq, 10);
        if (to !== sq) tryMove(sq, to);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function requestEngine(autoPlay, depth, threads = settings.threads) {
    if (activeStream) { try { activeStream.close(); } catch (_) {} activeStream = null; }
    engineThinking = true;
    engineStatusEl.textContent = "Thinking...";
    engineStatusEl.classList.add("thinking");
    const targetPos = displayPos();
    const stm = targetPos.turn;
    const qs = new URLSearchParams({
      fen: toFen(targetPos),
      depth: String(depth),
      threads: String(threads),
      hash: String(settings.hash),
      nnue: settings.useNnue ? "1" : "0",
    });
    const es = new EventSource(`/api/engine/stream?${qs.toString()}`);
    activeStream = es;
    const applyInfo = (data) => {
      const cpWhite = stm === "w" ? data.scoreCp : -data.scoreCp;
      const mateWhite = data.mate === null || data.mate === undefined ? null : (stm === "w" ? data.mate : -data.mate);
      statScoreEl.textContent = mateWhite !== null ? (mateWhite > 0 ? `M+${mateWhite}` : `M-${Math.abs(mateWhite)}`) : `${cpWhite >= 0 ? "+" : ""}${(cpWhite / 100).toFixed(2)}`;
      statDepthEl.textContent = `${data.depth} (${threads}T${settings.useNnue ? " N" : ""})`;
      statNodesEl.textContent = (data.nodes || 0).toLocaleString();
      if (data.pv) statPvEl.textContent = `PV: ${data.pv}`;
      updateEvalBar(cpWhite, mateWhite);
    };
    es.onmessage = (ev) => {
      const data = safeJsonParse(ev.data, {});
      if (data.type === "info") {
        applyInfo(data);
      } else if (data.type === "bestmove") {
        applyInfo(data);
        es.close();
        activeStream = null;
        engineThinking = false;
        engineStatusEl.textContent = "Ready";
        engineStatusEl.classList.remove("thinking");
        bestEngineMoveUci = data.bestMove;
        if (autoPlay && !gameOver && viewIndex === -1 && pos.turn === stm) {
          const mv = legalMoves.find((m) => moveToUci(m) === data.bestMove);
          if (mv) executeMove(mv, true);
        } else {
          renderArrows();
        }
      } else if (data.type === "error") {
        es.close(); activeStream = null;
        engineThinking = false;
        engineStatusEl.textContent = "Error";
        engineStatusEl.classList.remove("thinking");
      }
    };
    es.onerror = () => {
      es.close(); activeStream = null;
      engineThinking = false;
      engineStatusEl.textContent = "Ready";
      engineStatusEl.classList.remove("thinking");
    };
  }

  // ----- Puzzles -----
  function loadPuzzle(idx) {
    puzzleState.idx = (idx + PUZZLES.length) % PUZZLES.length;
    const pz = PUZZLES[puzzleState.idx];
    puzzleStep = 0;
    pos = parseFen(pz.fen);
    history = []; viewIndex = -1; lastMove = null; selectedSq = -1;
    bestEngineMoveUci = null; userArrows = []; userMarks.clear();
    flipped = pos.turn === "b";
    legalMoves = genLegalMoves(pos);
    document.getElementById("puzzle-theme").textContent = pz.theme;
    document.getElementById("puzzle-rating").textContent = `Rating ${pz.rating}`;
    document.getElementById("puzzle-title").textContent = pz.title;
    const fb = document.getElementById("puzzle-feedback");
    fb.textContent = "Find the best move!";
    fb.className = "puzzle-feedback";
    updatePuzzleStatsUI();
    renderPuzzleList();
    renderBoard();
  }

  function updateRushHud() {
    const m = Math.floor(Math.max(0, rushSecLeft) / 60);
    const s = Math.max(0, rushSecLeft) % 60;
    document.getElementById("rush-timer").textContent = `${m}:${s < 10 ? "0" : ""}${s}`;
    document.getElementById("rush-score").textContent = String(rushScore);
    document.getElementById("rush-best").textContent = String(puzzleState.rushBest || 0);
    document.getElementById("rush-strikes").textContent = "✖".repeat(rushStrikes) + "○".repeat(Math.max(0, 3 - rushStrikes));
  }

  function stopRush() {
    if (rushTimer) { clearInterval(rushTimer); rushTimer = null; }
  }

  function startRush() {
    stopRush();
    rushSecLeft = 180; rushScore = 0; rushStrikes = 0;
    document.getElementById("rush-hud").classList.remove("hidden");
    updateRushHud();
    loadPuzzle(0);
    rushTimer = setInterval(() => {
      rushSecLeft--;
      updateRushHud();
      if (rushSecLeft <= 0) {
        stopRush();
        document.getElementById("puzzle-feedback").textContent = `Time's up! Final Rush Score: ${rushScore}`;
      }
    }, 1000);
  }

  function handlePuzzleMove(mv) {
    const pz = PUZZLES[puzzleState.idx];
    const uci = moveToUci(mv);
    const expected = pz.solution[puzzleStep];
    const fb = document.getElementById("puzzle-feedback");
    if (uci === expected) {
      const next = applyMove(pos, mv);
      const san = moveToSan(pos, mv, next);
      history.push({ pos, afterPos: next, mv, san });
      pos = next; lastMove = mv; selectedSq = -1; puzzleStep++;
      legalMoves = genLegalMoves(pos);
      if (puzzleStep >= pz.solution.length) {
        playSound("success");
        updateElo("puzzle", pz.rating, 1);
        fb.textContent = "Brilliant! Puzzle solved.";
        fb.className = "puzzle-feedback correct";
        puzzleState.streak++;
        if (!puzzleState.solvedIds.includes(pz.id)) puzzleState.solvedIds.push(pz.id);
        if (puzzleMode === "rush") {
          rushScore++;
          if (rushScore > (puzzleState.rushBest || 0)) puzzleState.rushBest = rushScore;
          updateRushHud();
          setTimeout(() => { if (activeView === "puzzles" && puzzleMode === "rush") loadPuzzle(puzzleState.idx + 1); }, 550);
        }
        try { localStorage.setItem(STORAGE_PUZZLES, JSON.stringify(puzzleState)); } catch (_) {}
        updatePuzzleStatsUI(); renderPuzzleList();
      } else {
        playSound("move");
        fb.textContent = "Correct! Keep going...";
        fb.className = "puzzle-feedback correct";
        const replyUci = pz.solution[puzzleStep];
        const reply = legalMoves.find((m) => moveToUci(m) === replyUci);
        if (reply) {
          setTimeout(() => {
            const rn = applyMove(pos, reply);
            history.push({ pos, afterPos: rn, mv: reply, san: moveToSan(pos, reply, rn) });
            pos = rn; lastMove = reply; puzzleStep++;
            legalMoves = genLegalMoves(pos);
            renderBoard();
          }, 350);
        }
      }
      renderBoard();
    } else {
      playSound("wrong");
      updateElo("puzzle", pz.rating, 0);
      puzzleState.streak = 0;
      if (puzzleMode === "rush") {
        rushStrikes++;
        updateRushHud();
        if (rushStrikes >= 3) {
          stopRush();
          fb.textContent = `3 strikes! Rush over — Score: ${rushScore}`;
          fb.className = "puzzle-feedback wrong";
          return;
        }
      }
      try { localStorage.setItem(STORAGE_PUZZLES, JSON.stringify(puzzleState)); } catch (_) {}
      fb.textContent = `Not quite — try again!`;
      fb.className = "puzzle-feedback wrong";
      selectedSq = -1;
      updatePuzzleStatsUI();
      renderBoard();
    }
  }

  function updatePuzzleStatsUI() {
    document.getElementById("puzzle-streak").textContent = puzzleState.streak;
    document.getElementById("puzzle-solved").textContent = `${puzzleState.solvedIds.length}/${PUZZLES.length}`;
  }

  function renderPuzzleList() {
    const el = document.getElementById("puzzle-list");
    el.innerHTML = "";
    PUZZLES.forEach((pz, i) => {
      const item = document.createElement("div");
      item.className = "list-item" + (i === puzzleState.idx ? " active" : "");
      const solved = puzzleState.solvedIds.includes(pz.id);
      item.innerHTML = `<div class="list-item-top"><span>${pz.title}</span><span>${solved ? "✓" : pz.rating}</span></div><div class="list-item-sub">${pz.theme}</div>`;
      item.onclick = () => loadPuzzle(i);
      el.appendChild(item);
    });
  }

  // ----- Openings -----
  function renderOpeningsList() {
    const el = document.getElementById("openings-list");
    el.innerHTML = "";
    OPENINGS.forEach((op) => {
      const item = document.createElement("div");
      item.className = "list-item";
      item.innerHTML = `<div class="list-item-top"><span>${op.name}</span><span class="badge badge-muted">${op.eco}</span></div><div class="list-item-sub">${op.desc}</div>`;
      item.onclick = () => {
        switchView("analysis");
        newGame(START_FEN);
        for (const uci of op.moves) {
          const mv = genLegalMoves(pos).find((m) => moveToUci(m) === uci);
          if (!mv) break;
          const np = applyMove(pos, mv);
          history.push({ pos, afterPos: np, mv, san: moveToSan(pos, mv, np) });
          pos = np; lastMove = mv; recordKey(pos);
        }
        legalMoves = genLegalMoves(pos);
        renderBoard();
        requestEngine(false, parseInt(document.getElementById("analysis-depth").value, 10));
      };
      el.appendChild(item);
    });
  }

  // ----- History -----
  function renderHistoryList() {
    const el = document.getElementById("history-list");
    el.innerHTML = "";
    if (!savedGames.length) {
      el.innerHTML = `<div class="panel-hint">No saved games yet. Finish a game to review it here!</div>`;
      return;
    }
    savedGames.forEach((g) => {
      const item = document.createElement("div");
      item.className = "list-item";
      item.innerHTML = `<div class="list-item-top"><span>${g.white} vs ${g.black}</span><span class="badge">${g.result}</span></div><div class="list-item-sub">${g.reason} • ${g.moves} plies • ${g.timeControl}</div>`;
      item.onclick = () => {
        switchView("analysis");
        newGame(START_FEN);
        for (const uci of g.uciMoves || []) {
          const mv = genLegalMoves(pos).find((m) => moveToUci(m) === uci);
          if (!mv) break;
          const np = applyMove(pos, mv);
          history.push({ pos, afterPos: np, mv, san: moveToSan(pos, mv, np) });
          pos = np; lastMove = mv; recordKey(pos);
        }
        legalMoves = genLegalMoves(pos);
        renderBoard();
      };
      el.appendChild(item);
    });
  }

  // ----- Game Review -----
  async function runGameReview() {
    const statusEl = document.getElementById("review-status");
    if (!history.length) {
      statusEl.textContent = "No moves to review yet! Play a game or import PGN first.";
      return;
    }
    statusEl.textContent = `Reviewing ${history.length} moves with Blood Chess 0.3...`;
    const fens = [toFen(history[0].pos), ...history.map((h) => toFen(h.afterPos))];
    const ucis = history.map((h) => moveToUci(h.mv));
    try {
      const resp = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fens, moves: ucis, depth: 3 }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.moves) { statusEl.textContent = data.error || "Review failed"; return; }
      document.getElementById("review-w-acc").textContent = `${data.whiteAccuracy}%`;
      document.getElementById("review-b-acc").textContent = `${data.blackAccuracy}%`;
      statusEl.textContent = "Review complete! Click any move or graph point to jump.";

      // Render SVG Eval Graph (clickable to jump to any move!)
      reviewDataMap = new Map(data.moves.map((m) => [m.ply, m]));
      const svgEl = document.getElementById("eval-graph");
      const n = data.evals.length;
      const pts = data.evals.map((cp, i) => {
        const x = (i / Math.max(1, n - 1)) * 316 + 2;
        const clamped = Math.max(-800, Math.min(800, cp));
        const y = 45 - (clamped / 800) * 40;
        return [x, y];
      });
      const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const area = `2,45 ${poly} ${pts[pts.length - 1][0].toFixed(1)},45`;
      let g = `<line x1="0" y1="45" x2="320" y2="45" stroke="rgba(255,255,255,0.2)" stroke-dasharray="3 3"/>`;
      g += `<polygon points="${area}" fill="rgba(241,241,241,0.18)"/>`;
      g += `<polyline points="${poly}" fill="none" stroke="#81b64c" stroke-width="2"/>`;
      data.moves.forEach((m, idx) => {
        const [cx, cy] = pts[idx + 1] || pts[pts.length - 1];
        const col = (CLS_META[m.label] && CLS_META[m.label].color) || "#81b64c";
        g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="${col}" data-ply="${m.ply}" style="cursor:pointer"/>`;
      });
      svgEl.innerHTML = g;
      svgEl.querySelectorAll("circle[data-ply]").forEach((c) => {
        c.onclick = () => {
          const ply = parseInt(c.getAttribute("data-ply"), 10);
          selectReviewPly(ply);
        };
      });

      // Render side-by-side White vs Black Classification V2 summary table
      const sumEl = document.getElementById("cls-summary-table");
      if (sumEl && data.counts) {
        let html = "";
        for (const key of CLS_ORDER) {
          const wc = (data.counts.w && data.counts.w[key]) || 0;
          const bc = (data.counts.b && data.counts.b[key]) || 0;
          if (wc === 0 && bc === 0) continue;
          const meta = CLS_META[key] || { symbol: "", title: key, color: "#94a3b8" };
          html += `<div class="cls-summary-row"><span class="num">${wc}</span><span class="mid" style="color:${meta.color}">${meta.symbol} ${meta.title}</span><span class="num">${bc}</span></div>`;
        }
        sumEl.innerHTML = html;
        sumEl.classList.toggle("hidden", html.length === 0);
      }

      const listEl = document.getElementById("review-moves-list");
      listEl.innerHTML = "";
      data.moves.forEach((m) => {
        const h = history[m.ply];
        const meta = CLS_META[m.label] || CLS_META.good;
        const row = document.createElement("div");
        row.className = "list-item";
        row.innerHTML = `<div class="list-item-top"><span>${Math.floor(m.ply / 2) + 1}${m.ply % 2 === 0 ? "." : "..."} ${h ? h.san : m.move}</span><span class="cls-badge cls-${m.label}">${meta.symbol} ${m.label}</span></div><div class="list-item-sub">Eval: ${(m.evalWhite / 100).toFixed(2)} • Best: ${m.best} • Drop: ${m.drop}%</div>`;
        row.onclick = () => selectReviewPly(m.ply);
        listEl.appendChild(row);
      });
      if (data.moves.length) selectReviewPly(data.moves.length - 1);
    } catch (err) {
      statusEl.textContent = "Review error: " + String(err);
    }
  }

  function selectReviewPly(ply) {
    viewIndex = ply;
    const m = reviewDataMap.get(ply);
    const coachEl = document.getElementById("coach-bubble");
    if (m && coachEl) {
      const meta = CLS_META[m.label] || CLS_META.good;
      const h = history[ply];
      const extra = m.move !== m.best ? ` Best was <strong>${m.best}</strong>.` : "";
      coachEl.innerHTML = `<strong>${meta.symbol} ${h ? h.san : m.move}:</strong> ${meta.msg}${extra}`;
      coachEl.style.borderLeftColor = meta.color;
      coachEl.classList.remove("hidden");
      bestEngineMoveUci = m.best;
    }
    renderBoard();
  }

  function pickNextVisionSquare() {
    visionTargetSq = Math.floor(Math.random() * 64);
    document.getElementById("vision-target").textContent = sqToAlg(visionTargetSq);
  }

  function stopVision() {
    visionActive = false;
    if (visionTimer) { clearInterval(visionTimer); visionTimer = null; }
  }

  function startVision() {
    stopVision();
    visionActive = true;
    visionSecLeft = 30;
    visionHits = 0;
    visionMisses = 0;
    document.getElementById("vision-hits").textContent = "0";
    document.getElementById("vision-misses").textContent = "0";
    document.getElementById("vision-timer").textContent = "30s";
    document.getElementById("vision-best").textContent = String(visionBest);
    pickNextVisionSquare();
    visionTimer = setInterval(() => {
      visionSecLeft--;
      document.getElementById("vision-timer").textContent = `${Math.max(0, visionSecLeft)}s`;
      if (visionSecLeft <= 0) {
        stopVision();
        if (visionHits > visionBest) {
          visionBest = visionHits;
          try { localStorage.setItem(STORAGE_VISION, String(visionBest)); } catch (_) {}
        }
        document.getElementById("vision-best").textContent = String(visionBest);
        document.getElementById("vision-feedback").textContent = `Time's up! Score: ${visionHits} hits / ${visionMisses} misses.`;
        playSound("gameover");
      }
    }, 1000);
  }

  async function runMultiPv() {
    const box = document.getElementById("multipv-box");
    box.classList.remove("hidden");
    box.innerHTML = `<div class="panel-hint">Calculating top 3 lines...</div>`;
    const dp = displayPos();
    const legal = genLegalMoves(dp);
    const candidates = legal.slice(0, 8).map((mv) => {
      const np = applyMove(dp, mv);
      return { uci: moveToUci(mv), san: moveToSan(dp, mv, np), fen: toFen(np) };
    });
    const depth = Math.min(4, parseInt(document.getElementById("analysis-depth").value, 10));
    try {
      const resp = await fetch("/api/multipv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fen: toFen(dp), depth, candidates }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.lines) { box.innerHTML = `<div class="panel-hint">Multi-PV failed</div>`; return; }
      box.innerHTML = "";
      data.lines.forEach((ln) => {
        const row = document.createElement("div");
        row.className = "multipv-row";
        const scStr = (ln.scoreCpWhite >= 0 ? "+" : "") + (ln.scoreCpWhite / 100).toFixed(2);
        row.innerHTML = `<span class="multipv-score">${scStr}</span><span class="multipv-pv">${ln.san} • ${ln.pv}</span>`;
        row.onclick = () => { bestEngineMoveUci = ln.uci; renderArrows(); };
        box.appendChild(row);
      });
    } catch (err) {
      box.innerHTML = `<div class="panel-hint">Error: ${String(err)}</div>`;
    }
  }

  function renderDrillsList() {
    const el = document.getElementById("drills-list");
    if (!el) return;
    el.innerHTML = "";
    ENDGAME_DRILLS.forEach((d) => {
      const item = document.createElement("div");
      item.className = "list-item";
      item.innerHTML = `<div class="list-item-top"><span>${d.title}</span><span class="badge badge-muted">${d.level}</span></div><div class="list-item-sub">${d.goal}</div>`;
      item.onclick = () => {
        switchView("play");
        playMode = "engine";
        humanSide = d.fen.split(" ")[1] === "b" ? "b" : "w";
        flipped = humanSide === "b";
        newGame(d.fen);
        showToast(`Drill loaded: ${d.title}`);
      };
      el.appendChild(item);
    });
  }

  // ----- PGN Import -----
  function importPgnText(text) {
    const cleaned = text.replace(/\[[^\]]*\]/g, " ").replace(/\{[^}]*\}/g, " ").replace(/\d+\.+/g, " ");
    const tokens = cleaned.split(/\s+/).filter((t) => t && !["1-0","0-1","1/2-1/2","*"].includes(t));
    if (!tokens.length) return;
    newGame(START_FEN);
    for (const san of tokens) {
      const target = san.replace(/[+#!?]+$/g, "");
      const legal = genLegalMoves(pos);
      const found = legal.find((mv) => {
        const np = applyMove(pos, mv);
        return moveToSan(pos, mv, np).replace(/[+#]+$/g, "") === target || moveToUci(mv) === target;
      });
      if (!found) break;
      const np = applyMove(pos, found);
      history.push({ pos, afterPos: np, mv: found, san: moveToSan(pos, found, np) });
      pos = np; lastMove = found; recordKey(pos);
    }
    legalMoves = genLegalMoves(pos);
    renderBoard();
  }

  // ----- Online Multiplayer Rooms -----
  function connectRoomEvents(code) {
    if (onlineRoom && onlineRoom.es) { try { onlineRoom.es.close(); } catch (_) {} }
    const es = new EventSource(`/api/rooms/${code}/events`);
    onlineRoom.es = es;
    es.onmessage = (ev) => {
      const data = safeJsonParse(ev.data, {});
      const statusEl = document.getElementById("online-status");
      if (data.type === "snapshot") {
        newGame(START_FEN);
        for (const uci of data.moves || []) {
          const mv = genLegalMoves(pos).find((m) => moveToUci(m) === uci);
          if (mv) { const np = applyMove(pos, mv); history.push({ pos, afterPos: np, mv, san: moveToSan(pos, mv, np) }); pos = np; lastMove = mv; recordKey(pos); }
        }
        legalMoves = genLegalMoves(pos);
        renderBoard();
        renderMovesInto(document.getElementById("online-moves-list"));
      } else if (data.type === "joined") {
        statusEl.textContent = data.players.length >= 2 ? "Opponent connected! Game on." : "Waiting for opponent...";
      } else if (data.type === "move") {
        if (history.length <= data.ply) {
          const mv = genLegalMoves(pos).find((m) => moveToUci(m) === data.move);
          if (mv) executeMove(mv, true);
        }
      } else if (data.type === "gameover") {
        endGame(data.title, data.subtitle);
      } else if (data.type === "rematch") {
        newGame(START_FEN);
      }
    };
  }

  function showOnlineRoomUI() {
    document.getElementById("online-lobby").classList.add("hidden");
    document.getElementById("online-active-card").classList.remove("hidden");
    document.getElementById("online-room-badge").textContent = `ROOM ${onlineRoom.code}`;
    document.getElementById("online-role-label").textContent = onlineRoom.role === "w" ? "White" : (onlineRoom.role === "b" ? "Black" : "Spectator");
    flipped = onlineRoom.role === "b";
  }

  async function createOnlineRoom() {
    const color = document.getElementById("online-color").value;
    const resp = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ color }) });
    const data = await resp.json();
    onlineRoom = { code: data.code, role: data.color, token: data.token, es: null };
    showOnlineRoomUI();
    connectRoomEvents(data.code);
  }

  async function joinOnlineRoom(code) {
    const clean = (code || "").trim().toUpperCase();
    if (clean.length !== 6) return;
    const resp = await fetch(`/api/rooms/${clean}/join`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (!resp.ok) { alert("Room not found: " + clean); return; }
    const data = await resp.json();
    onlineRoom = { code: clean, role: data.role, token: data.token, es: null };
    showOnlineRoomUI();
    connectRoomEvents(clean);
  }

  // ----- New Game / Navigation -----
  function newGame(fen = START_FEN) {
    stopClock();
    try { pos = parseFen(fen); } catch (e) { alert("Invalid FEN: " + e.message); return; }
    history = []; viewIndex = -1; keyCounts = new Map(); recordKey(pos);
    selectedSq = -1; lastMove = null; bestEngineMoveUci = null;
    userArrows = []; userMarks.clear();
    gameOver = false; pendingPromo = null;
    gameoverOverlayEl.classList.add("hidden");
    promoOverlayEl.classList.add("hidden");
    const [b, inc] = document.getElementById("select-clock").value.split("|").map(Number);
    baseClockSec = b || 0; incSec = inc || 0;
    clocks = { w: baseClockSec * 1000, b: baseClockSec * 1000 };
    statScoreEl.textContent = "0.00"; statDepthEl.textContent = "—"; statNodesEl.textContent = "—";
    statPvEl.textContent = "Blood Chess 0.2 • Magic BB + SEE + IIR + ProbCut + SE + SMP";
    updateEvalBar(0, null);
    legalMoves = genLegalMoves(pos);
    renderBoard();
    if (activeView === "play") {
      checkGameOver();
      if (!gameOver && playMode === "engine" && pos.turn !== humanSide) {
        requestEngine(true, activeBot.depth, activeBot.threads);
      }
    }
  }

  const FULL_PAGE_VIEWS = new Set(["home", "openings", "history", "settings"]);
  const BOARD_VIEWS = new Set(["play", "online", "puzzles", "learn", "review", "analysis"]);
  const viewStates = {}; // view -> isolated board state snapshot

  function saveCurrentBoardState() {
    if (!BOARD_VIEWS.has(activeView)) return;
    viewStates[activeView] = {
      pos: clonePos(pos),
      history: history.slice(),
      viewIndex,
      keyCounts: new Map(keyCounts),
      lastMove,
      flipped,
      gameOver,
      lastEvalCpWhite,
      bestEngineMoveUci,
    };
  }

  function restoreBoardState(view, fallbackFen = START_FEN) {
    const snap = viewStates[view];
    if (snap) {
      pos = clonePos(snap.pos);
      history = snap.history.slice();
      viewIndex = snap.viewIndex;
      keyCounts = new Map(snap.keyCounts);
      lastMove = snap.lastMove;
      flipped = snap.flipped;
      gameOver = snap.gameOver;
      lastEvalCpWhite = snap.lastEvalCpWhite;
      bestEngineMoveUci = snap.bestEngineMoveUci;
    } else {
      pos = parseFen(fallbackFen);
      history = [];
      viewIndex = -1;
      keyCounts = new Map();
      recordKey(pos);
      lastMove = null;
      flipped = (view === "play" && humanSide === "b");
      gameOver = false;
      lastEvalCpWhite = 0;
      bestEngineMoveUci = null;
    }
    selectedSq = -1;
    userArrows = [];
    userMarks.clear();
    legalMoves = genLegalMoves(pos);
    updateEvalBar(lastEvalCpWhite);
    gameoverOverlayEl.classList.add("hidden");
    promoOverlayEl.classList.add("hidden");
    renderBoard();
  }

  function miniBoardHtml(fenStr) {
    let p;
    try { p = parseFen(fenStr); } catch (_) { p = parseFen(START_FEN); }
    let html = `<div class="fp-mini-board">`;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const pc = p.board[rcToSq(r, c)];
        const cls = (r + c) % 2 === 0 ? "light" : "dark";
        html += `<div class="fp-mini-sq ${cls}">${pc ? PIECE_SVGS[pc] : ""}</div>`;
      }
    }
    html += `</div>`;
    return html;
  }

  function openingToFen(op) {
    let p = parseFen(START_FEN);
    for (const uci of op.moves) {
      const mv = genLegalMoves(p).find((m) => moveToUci(m) === uci);
      if (!mv) break;
      p = applyMove(p, mv);
    }
    return toFen(p);
  }

  function renderFullPage(view) {
    const fp = document.getElementById("fullpage-container");
    if (!fp) return;

    if (view === "home") {
      const dp = PUZZLES[Math.floor(Date.now() / 86400000) % PUZZLES.length];
      fp.innerHTML = `
        <div class="fp-header">
          <div>
            <h1>Blood Chess</h1>
            <p class="fp-subtitle">Powered by Blood Chess 0.3 — Magic Bitboards, Incremental PeSTO/NNUE, Lazy SMP</p>
          </div>
          <span class="badge">Engine Ready</span>
        </div>
        <div class="fp-home-grid">
          <div class="fp-hero-card">
            ${miniBoardHtml(START_FEN)}
            <div class="profile-top">
              <div class="avatar human-avatar">Y</div>
              <div>
                <div class="player-name">Your Profile</div>
                <div class="list-item-sub">${profile.w}W / ${profile.l}L / ${profile.d}D</div>
              </div>
            </div>
            <div class="rating-grid">
              <div class="rating-tile"><span class="rt-label">Rapid</span><span class="rt-val">${profile.rapid}</span></div>
              <div class="rating-tile"><span class="rt-label">Blitz</span><span class="rt-val">${profile.blitz}</span></div>
              <div class="rating-tile"><span class="rt-label">Bullet</span><span class="rt-val">${profile.bullet}</span></div>
              <div class="rating-tile"><span class="rt-label">Puzzle</span><span class="rt-val">${profile.puzzle}</span></div>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:14px">
            <div class="fp-cta-grid">
              <button class="fp-cta primary" id="fp-play-rapid"><span class="fp-cta-icon">&#9201;</span><span><span class="fp-cta-title">Play 10 min Rapid</span><span class="fp-cta-sub">Play vs Blood Engine</span></span></button>
              <button class="fp-cta" id="fp-play-bots"><span class="fp-cta-icon">&#129302;</span><span><span class="fp-cta-title">Play Bots</span><span class="fp-cta-sub">400 to 2400 Elo</span></span></button>
              <button class="fp-cta" id="fp-puzzles"><span class="fp-cta-icon">&#129513;</span><span><span class="fp-cta-title">Puzzles</span><span class="fp-cta-sub">Classic &amp; 3m Rush</span></span></button>
              <button class="fp-cta" id="fp-online"><span class="fp-cta-icon">&#127760;</span><span><span class="fp-cta-title">Play Online</span><span class="fp-cta-sub">Rooms &amp; Invite Links</span></span></button>
              <button class="fp-cta" id="fp-review"><span class="fp-cta-icon">&#128202;</span><span><span class="fp-cta-title">Game Review</span><span class="fp-cta-sub">CAPS2 Accuracy &amp; Coach</span></span></button>
              <button class="fp-cta" id="fp-learn"><span class="fp-cta-icon">&#127891;</span><span><span class="fp-cta-title">Learn &amp; Drills</span><span class="fp-cta-sub">Endgames &amp; Vision</span></span></button>
            </div>
            <div class="fp-card" id="fp-daily-card" style="flex-direction:row;align-items:center;gap:16px">
              <div style="width:96px;flex-shrink:0">${miniBoardHtml(dp.fen)}</div>
              <div style="flex:1">
                <span class="badge">Daily Puzzle</span>
                <h3 style="margin:6px 0 4px">${dp.title}</h3>
                <p class="fp-card-desc">${dp.theme} • Rating ${dp.rating}</p>
              </div>
              <button class="btn btn-primary" id="fp-daily-btn">Solve</button>
            </div>
          </div>
        </div>`;
      fp.querySelector("#fp-play-rapid").onclick = () => { document.getElementById("select-clock").value = "600|0"; switchView("play"); newGame(START_FEN); showBotQuip("start"); };
      fp.querySelector("#fp-play-bots").onclick = () => { switchView("play"); showBotQuip("start"); };
      fp.querySelector("#fp-puzzles").onclick = () => switchView("puzzles");
      fp.querySelector("#fp-online").onclick = () => switchView("online");
      fp.querySelector("#fp-review").onclick = () => switchView("review");
      fp.querySelector("#fp-learn").onclick = () => switchView("learn");
      fp.querySelector("#fp-daily-btn").onclick = () => { switchView("puzzles"); loadPuzzle(Math.floor(Date.now() / 86400000) % PUZZLES.length); };
      return;
    }

    if (view === "openings") {
      fp.innerHTML = `
        <div class="fp-header">
          <div><h1>Opening Explorer</h1><p class="fp-subtitle">${OPENINGS.length} classic lines — click any opening to open it on the Analysis board</p></div>
        </div>
        <div class="fp-card-grid" id="fp-openings-grid"></div>`;
      const grid = fp.querySelector("#fp-openings-grid");
      OPENINGS.forEach((op) => {
        const card = document.createElement("div");
        card.className = "fp-card";
        card.innerHTML = `${miniBoardHtml(openingToFen(op))}<div class="fp-card-top"><span>${op.name}</span><span class="badge badge-muted">${op.eco}</span></div><div class="fp-card-desc">${op.desc}</div>`;
        card.onclick = () => {
          switchView("analysis");
          newGame(START_FEN);
          for (const uci of op.moves) {
            const mv = genLegalMoves(pos).find((m) => moveToUci(m) === uci);
            if (!mv) break;
            const np = applyMove(pos, mv);
            history.push({ pos, afterPos: np, mv, san: moveToSan(pos, mv, np) });
            pos = np; lastMove = mv; recordKey(pos);
          }
          legalMoves = genLegalMoves(pos);
          renderBoard();
          requestEngine(false, parseInt(document.getElementById("analysis-depth").value, 10));
        };
        grid.appendChild(card);
      });
      return;
    }

    if (view === "history") {
      let rows = savedGames.length
        ? savedGames.map((g, i) => `
            <tr>
              <td>${g.date || ""}</td>
              <td><strong>${g.white}</strong> vs <strong>${g.black}</strong></td>
              <td><span class="badge">${g.result}</span></td>
              <td>${g.timeControl || "—"}</td>
              <td>${g.moves || 0}</td>
              <td>
                <button class="btn btn-secondary btn-sm" data-act="analyze" data-idx="${i}">Analyze</button>
                <button class="btn btn-primary btn-sm" data-act="review" data-idx="${i}">Review</button>
              </td>
            </tr>`).join("")
        : `<tr><td colspan="6" style="color:var(--muted);text-align:center;padding:28px">No games played yet. Finish a game to see it archived here!</td></tr>`;
      fp.innerHTML = `
        <div class="fp-header">
          <div><h1>Game Archive</h1><p class="fp-subtitle">Saved locally in SQLite (blood_chess.db)</p></div>
          <button class="btn btn-danger btn-sm" id="fp-clear-hist">Clear Archive</button>
        </div>
        <div class="fp-table-wrap"><table class="fp-table"><thead><tr><th>Date</th><th>Players</th><th>Result</th><th>Time</th><th>Plies</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      fp.querySelector("#fp-clear-hist").onclick = () => {
        savedGames = [];
        try { localStorage.removeItem(STORAGE_HISTORY); } catch (_) {}
        fetch("/api/games/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
        renderFullPage("history");
      };
      fp.querySelectorAll("button[data-act]").forEach((btn) => {
        btn.onclick = () => {
          const g = savedGames[parseInt(btn.dataset.idx, 10)];
          const act = btn.dataset.act;
          if (!g) return;
          switchView(act === "review" ? "review" : "analysis");
          newGame(START_FEN);
          for (const uci of g.uciMoves || []) {
            const mv = genLegalMoves(pos).find((m) => moveToUci(m) === uci);
            if (!mv) break;
            const np = applyMove(pos, mv);
            history.push({ pos, afterPos: np, mv, san: moveToSan(pos, mv, np) });
            pos = np; lastMove = mv; recordKey(pos);
          }
          legalMoves = genLegalMoves(pos);
          renderBoard();
          if (act === "review") runGameReview();
        };
      });
      return;
    }

    if (view === "settings") {
      const swatches = Object.entries(BOARD_THEMES).map(([k, t]) =>
        `<button class="theme-swatch${k === settings.theme ? " active" : ""}" data-theme="${k}" title="${t.name}"><span style="background:${t.light}"></span><span style="background:${t.dark}"></span></button>`
      ).join("");
      fp.innerHTML = `
        <div class="fp-header"><div><h1>Settings</h1><p class="fp-subtitle">Customize your board, sounds, and Blood Chess 0.3 engine</p></div></div>
        <div class="fp-settings-grid">
          <div class="fp-hero-card">
            <h3>Board &amp; Visuals</h3>
            <div class="list-item-sub">Board Theme</div>
            <div class="theme-swatches">${swatches}</div>
            <div class="setting-row"><label>Show Coordinates</label><input type="checkbox" id="fps-coords" ${settings.coords ? "checked" : ""}></div>
            <div class="setting-row"><label>Auto-Queen Promotion</label><input type="checkbox" id="fps-aq" ${settings.autoQueen ? "checked" : ""}></div>
            <div class="setting-row"><label>Board Size</label><input type="range" id="fps-size" min="420" max="760" step="10" value="600"></div>
          </div>
          <div class="fp-hero-card">
            <h3>Audio &amp; Engine</h3>
            <div class="setting-row"><label>Sound Effects</label><input type="checkbox" id="fps-sound" ${settings.sound ? "checked" : ""}></div>
            <div class="setting-row"><label>Sound Theme</label><select id="fps-st"><option value="wood"${settings.soundTheme === "wood" ? " selected" : ""}>Classic Wood</option><option value="digital"${settings.soundTheme === "digital" ? " selected" : ""}>Digital Click</option><option value="soft"${settings.soundTheme === "soft" ? " selected" : ""}>Subtle Soft</option></select></div>
            <div class="setting-row"><label>Lazy SMP Threads</label><select id="fps-threads"><option value="1"${settings.threads == 1 ? " selected" : ""}>1</option><option value="2"${settings.threads == 2 ? " selected" : ""}>2</option><option value="4"${settings.threads == 4 ? " selected" : ""}>4</option></select></div>
            <div class="setting-row"><label>Hash Size (MB)</label><select id="fps-hash"><option value="8"${settings.hash == 8 ? " selected" : ""}>8 MB</option><option value="16"${settings.hash == 16 ? " selected" : ""}>16 MB</option><option value="32"${settings.hash == 32 ? " selected" : ""}>32 MB</option><option value="64"${settings.hash == 64 ? " selected" : ""}>64 MB</option></select></div>
            <div class="setting-row"><label>Use NNUE (blood-v1.nnue)</label><input type="checkbox" id="fps-nnue" ${settings.useNnue ? "checked" : ""}></div>
            <button class="btn btn-secondary btn-sm" id="fps-test-sound">Test Sound</button>
          </div>
        </div>`;
      fp.querySelectorAll(".theme-swatch").forEach((b) => {
        b.onclick = () => {
          settings.theme = b.dataset.theme; applyTheme(settings.theme); saveSettings();
          fp.querySelectorAll(".theme-swatch").forEach((x) => x.classList.toggle("active", x === b));
          showToast(`Theme: ${BOARD_THEMES[settings.theme].name}`);
        };
      });
      fp.querySelector("#fps-coords").onchange = (e) => { settings.coords = e.target.checked; saveSettings(); };
      fp.querySelector("#fps-aq").onchange = (e) => { settings.autoQueen = e.target.checked; saveSettings(); };
      fp.querySelector("#fps-size").oninput = (e) => { document.documentElement.style.setProperty("--board-size", `${e.target.value}px`); };
      fp.querySelector("#fps-sound").onchange = (e) => { settings.sound = e.target.checked; saveSettings(); };
      fp.querySelector("#fps-st").onchange = (e) => { settings.soundTheme = e.target.value; saveSettings(); playSound("move"); };
      fp.querySelector("#fps-threads").onchange = (e) => { settings.threads = parseInt(e.target.value, 10); saveSettings(); };
      fp.querySelector("#fps-hash").onchange = (e) => { settings.hash = parseInt(e.target.value, 10); saveSettings(); };
      fp.querySelector("#fps-nnue").onchange = (e) => { settings.useNnue = e.target.checked; saveSettings(); showToast(settings.useNnue ? "NNUE Enabled" : "PeSTO Enabled"); };
      fp.querySelector("#fps-test-sound").onclick = () => playSound("capture");
    }
  }

  function switchView(view) {
    // 1. Save outgoing board view state cleanly so views never leak into each other
    if (activeView !== view) {
      saveCurrentBoardState();
    }
    if (activeStream) { try { activeStream.close(); } catch (_) {} activeStream = null; engineThinking = false; engineStatusEl.textContent = "Ready"; engineStatusEl.classList.remove("thinking"); }

    activeView = view;
    const shell = document.querySelector(".platform-shell");
    const isFullPage = FULL_PAGE_VIEWS.has(view);
    shell.classList.toggle("full-page", isFullPage);
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));

    if (isFullPage) {
      renderFullPage(view);
      return;
    }

    // 2. Board view switch: show correct right-side pane
    document.querySelectorAll(".view-pane").forEach((p) => p.classList.add("hidden"));
    const pane = document.getElementById(`view-${view}`);
    if (pane) pane.classList.remove("hidden");
    const titles = { play: "Play", online: "Online", puzzles: "Puzzles", learn: "Learn & Drills", review: "Game Review", analysis: "Analysis" };
    document.getElementById("panel-title").textContent = titles[view] || view;
    document.getElementById("engine-card").classList.toggle("hidden", ["puzzles", "learn", "online", "review"].includes(view));

    // 3. Load that view's own isolated board state & refresh board immediately
    if (view === "puzzles") {
      loadPuzzle(puzzleState.idx);
    } else if (view === "learn") {
      renderDrillsList();
      restoreBoardState("learn", ENDGAME_DRILLS[0].fen);
    } else if (view === "online") {
      restoreBoardState("online", START_FEN);
    } else if (view === "review") {
      // Review displays the latest Play/Analysis game if it has moves
      if (viewStates.play && viewStates.play.history && viewStates.play.history.length > 0 && (!viewStates.review || !viewStates.review.history.length)) {
        viewStates.review = viewStates.play;
      }
      restoreBoardState("review", START_FEN);
    } else {
      restoreBoardState(view, START_FEN);
    }
  }

  // ----- Populate Selects & Wire Events -----
  const botSel = document.getElementById("select-bot");
  BOTS.forEach((b) => {
    const opt = document.createElement("option");
    opt.value = b.id; opt.textContent = `${b.name} (${b.elo})`;
    if (b.id === activeBot.id) opt.selected = true;
    botSel.appendChild(opt);
  });
  botSel.onchange = (e) => { activeBot = BOTS.find((b) => b.id === e.target.value) || BOTS[4]; updatePlayerBars(); };

  const themeSel = document.getElementById("select-theme");
  Object.entries(BOARD_THEMES).forEach(([k, t]) => {
    const opt = document.createElement("option"); opt.value = k; opt.textContent = t.name;
    if (k === settings.theme) opt.selected = true;
    themeSel.appendChild(opt);
  });
  themeSel.onchange = (e) => { settings.theme = e.target.value; applyTheme(settings.theme); saveSettings(); };

  document.getElementById("toggle-sound").checked = settings.sound;
  document.getElementById("toggle-sound").onchange = (e) => { settings.sound = e.target.checked; saveSettings(); };
  document.getElementById("toggle-coords").checked = settings.coords;
  document.getElementById("toggle-coords").onchange = (e) => { settings.coords = e.target.checked; saveSettings(); renderBoard(); };
  document.getElementById("toggle-auto-queen").checked = settings.autoQueen;
  document.getElementById("toggle-auto-queen").onchange = (e) => { settings.autoQueen = e.target.checked; saveSettings(); };
  document.getElementById("select-threads").value = String(settings.threads);
  document.getElementById("select-threads").onchange = (e) => { settings.threads = parseInt(e.target.value, 10); saveSettings(); };
  document.getElementById("select-hash").value = String(settings.hash);
  document.getElementById("select-hash").onchange = (e) => { settings.hash = parseInt(e.target.value, 10); saveSettings(); };
  document.getElementById("toggle-nnue").checked = !!settings.useNnue;
  document.getElementById("toggle-nnue").onchange = (e) => { settings.useNnue = e.target.checked; saveSettings(); };

  // Puzzle mode tabs (Classic / Rush)
  document.querySelectorAll("[data-pmode]").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll("[data-pmode]").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      puzzleMode = btn.dataset.pmode;
      if (puzzleMode === "rush") startRush();
      else { stopRush(); document.getElementById("rush-hud").classList.add("hidden"); loadPuzzle(puzzleState.idx); }
    };
  });

  // Learn mode tabs (Drills / Vision)
  document.querySelectorAll("[data-lmode]").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll("[data-lmode]").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      const mode = btn.dataset.lmode;
      document.getElementById("learn-drills-pane").classList.toggle("hidden", mode !== "drills");
      document.getElementById("learn-vision-pane").classList.toggle("hidden", mode !== "vision");
      if (mode !== "vision") stopVision();
      else document.getElementById("vision-best").textContent = String(visionBest);
    };
  });
  document.getElementById("btn-vision-start").onclick = startVision;
  document.getElementById("btn-multipv").onclick = runMultiPv;
  document.getElementById("btn-toggle-threats").onclick = () => {
    showThreats = !showThreats;
    showToast(showThreats ? "Threat map ON" : "Threat map OFF");
    renderBoard();
  };
  document.getElementById("range-board-size").oninput = (e) => {
    document.documentElement.style.setProperty("--board-size", `${e.target.value}px`);
  };

  // Review, PGN Import, Online wiring
  document.getElementById("btn-run-review").onclick = runGameReview;
  document.getElementById("btn-import-pgn").onclick = () => importPgnText(document.getElementById("pgn-import-input").value);
  document.getElementById("btn-create-room").onclick = createOnlineRoom;
  document.getElementById("btn-join-room").onclick = () => joinOnlineRoom(document.getElementById("online-code-input").value);
  document.getElementById("btn-copy-invite").onclick = async () => {
    if (!onlineRoom) return;
    try { await navigator.clipboard.writeText(`${location.origin}/?room=${onlineRoom.code}`); } catch (_) {}
  };
  document.getElementById("btn-online-resign").onclick = () => {
    if (onlineRoom && onlineRoom.token) fetch(`/api/rooms/${onlineRoom.code}/action`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resign", token: onlineRoom.token }) });
  };
  document.getElementById("btn-online-rematch").onclick = () => {
    if (onlineRoom && onlineRoom.token) fetch(`/api/rooms/${onlineRoom.code}/action`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rematch", token: onlineRoom.token }) });
  };
  document.getElementById("btn-leave-room").onclick = () => {
    if (onlineRoom && onlineRoom.es) { try { onlineRoom.es.close(); } catch (_) {} }
    onlineRoom = null;
    document.getElementById("online-lobby").classList.remove("hidden");
    document.getElementById("online-active-card").classList.add("hidden");
    newGame(START_FEN);
  };

  // Daily puzzle (date-seeded)
  const dailyIdx = Math.floor(Date.now() / 86400000) % PUZZLES.length;
  const dailyTitleEl = document.getElementById("daily-puzzle-title");
  const dailyRatingEl = document.getElementById("daily-puzzle-rating");
  if (dailyTitleEl && dailyRatingEl) {
    dailyTitleEl.textContent = PUZZLES[dailyIdx].title;
    dailyRatingEl.textContent = `Rating ${PUZZLES[dailyIdx].rating}`;
  }
  const dailyBtn = document.getElementById("btn-daily-puzzle");
  if (dailyBtn) dailyBtn.onclick = () => { switchView("puzzles"); loadPuzzle(dailyIdx); };

  // Next Mistake / Blunder button in Game Review
  const nextMistakeBtn = document.getElementById("btn-next-mistake");
  if (nextMistakeBtn) {
    nextMistakeBtn.onclick = () => {
      const bad = [...reviewDataMap.values()].filter((m) => ["inaccuracy", "mistake", "miss", "blunder"].includes(m.label));
      if (!bad.length) { showToast("No mistakes found!"); return; }
      const cur = viewIndex === -1 ? -1 : viewIndex;
      const next = bad.find((m) => m.ply > cur) || bad[0];
      selectReviewPly(next.ply);
    };
  }

  // Sound theme & Zen Mode
  const stSel = document.getElementById("select-sound-theme");
  if (stSel) {
    stSel.value = settings.soundTheme || "wood";
    stSel.onchange = (e) => { settings.soundTheme = e.target.value; saveSettings(); playSound("move"); };
  }
  const zenToggle = document.getElementById("toggle-zen");
  if (zenToggle) {
    zenToggle.onchange = (e) => { document.body.classList.toggle("zen-mode", e.target.checked); };
  }

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    if (e.key === "ArrowLeft") jumpMove((viewIndex === -1 ? history.length - 1 : viewIndex) - 1);
    else if (e.key === "ArrowRight") { if (viewIndex >= 0) jumpMove(viewIndex + 1); }
    else if (e.key === "ArrowUp") { if (history.length) { viewIndex = 0; renderBoard(); } }
    else if (e.key === "ArrowDown") { viewIndex = -1; renderBoard(); }
    else if (e.key === "f" || e.key === "F") { flipped = !flipped; updateEvalBar(lastEvalCpWhite); renderBoard(); }
    else if (e.key === "z" || e.key === "Z") {
      const on = document.body.classList.toggle("zen-mode");
      if (zenToggle) zenToggle.checked = on;
      showToast(on ? "Zen Mode ON (press Z to exit)" : "Zen Mode OFF");
    }
  });

  // Auto-join room from invite URL (?room=CODE)
  const roomParam = new URLSearchParams(location.search).get("room");
  if (roomParam) { switchView("online"); joinOnlineRoom(roomParam); }

  document.querySelectorAll(".nav-item").forEach((b) => { b.onclick = () => switchView(b.dataset.view); });
  document.querySelectorAll(".mode-tab").forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll(".mode-tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      playMode = t.dataset.mode;
      document.getElementById("row-bot").classList.toggle("hidden", playMode === "local");
      newGame(START_FEN);
    };
  });

  // Move navigation
  const jumpMove = (idx) => { viewIndex = Math.max(-1, Math.min(history.length - 1, idx)); if (viewIndex === history.length - 1) viewIndex = -1; renderBoard(); };
  document.getElementById("btn-first").onclick = () => { if (history.length) { viewIndex = 0; renderBoard(); } };
  document.getElementById("btn-prev").onclick = () => jumpMove((viewIndex === -1 ? history.length - 1 : viewIndex) - 1);
  document.getElementById("btn-next").onclick = () => { if (viewIndex >= 0) jumpMove(viewIndex + 1); };
  document.getElementById("btn-last").onclick = () => { viewIndex = -1; renderBoard(); };
  document.getElementById("ab-first").onclick = document.getElementById("btn-first").onclick;
  document.getElementById("ab-prev").onclick = document.getElementById("btn-prev").onclick;
  document.getElementById("ab-next").onclick = document.getElementById("btn-next").onclick;
  document.getElementById("ab-last").onclick = document.getElementById("btn-last").onclick;

  // Game actions
  document.getElementById("btn-new").onclick = () => newGame(START_FEN);
  document.getElementById("btn-rematch").onclick = () => newGame(START_FEN);
  document.getElementById("btn-review").onclick = () => gameoverOverlayEl.classList.add("hidden");
  document.getElementById("btn-analyze-game").onclick = () => { gameoverOverlayEl.classList.add("hidden"); switchView("review"); runGameReview(); };
  document.getElementById("btn-undo").onclick = () => {
    if (engineThinking || !history.length) return;
    const steps = (playMode === "engine" && history.length >= 2 && pos.turn === humanSide) ? 2 : 1;
    for (let i = 0; i < steps && history.length; i++) { unrecordKey(pos); pos = history.pop().pos; }
    viewIndex = -1; lastMove = history.length ? history[history.length - 1].mv : null;
    gameOver = false; gameoverOverlayEl.classList.add("hidden");
    legalMoves = genLegalMoves(pos); renderBoard();
  };
  document.getElementById("btn-hint").onclick = () => { if (!gameOver && !engineThinking) requestEngine(false, activeBot.depth, activeBot.threads); };
  document.getElementById("btn-flip").onclick = () => { flipped = !flipped; updateEvalBar(lastEvalCpWhite); renderBoard(); };
  document.getElementById("btn-resign").onclick = () => {
    if (gameOver) return;
    const winner = pos.turn === "w" ? "Black" : "White";
    endGame("Resigned", `${winner} wins by resignation`, pos.turn === "w" ? "0-1" : "1-0");
  };
  document.getElementById("btn-draw").onclick = () => {
    if (gameOver) return;
    if (playMode === "local" || Math.abs(lastEvalCpWhite) <= 40) {
      endGame("Draw", "Draw by agreement", "1/2-1/2");
    } else {
      statPvEl.textContent = "Blood Engine declined the draw offer.";
    }
  };
  document.getElementById("select-side").onchange = (e) => {
    const v = e.target.value;
    humanSide = v === "r" ? (Math.random() < 0.5 ? "w" : "b") : v;
    flipped = humanSide === "b";
    newGame(START_FEN);
  };
  document.getElementById("select-clock").onchange = () => newGame(START_FEN);

  // Puzzles controls
  document.getElementById("btn-puzzle-next").onclick = () => loadPuzzle(puzzleState.idx + 1);
  document.getElementById("btn-puzzle-retry").onclick = () => loadPuzzle(puzzleState.idx);
  document.getElementById("btn-puzzle-hint").onclick = () => {
    const pz = PUZZLES[puzzleState.idx];
    const fb = document.getElementById("puzzle-feedback");
    fb.textContent = "Hint: " + pz.hint;
    fb.className = "puzzle-feedback";
  };
  document.getElementById("btn-puzzle-solve").onclick = () => {
    const pz = PUZZLES[puzzleState.idx];
    const uci = pz.solution[puzzleStep];
    if (uci) { bestEngineMoveUci = uci; renderArrows(); }
  };

  // Analysis controls
  document.getElementById("btn-analyze-now").onclick = () => requestEngine(false, parseInt(document.getElementById("analysis-depth").value, 10));
  document.getElementById("btn-analysis-play").onclick = () => {
    if (bestEngineMoveUci) {
      const mv = legalMoves.find((m) => moveToUci(m) === bestEngineMoveUci);
      if (mv) executeMove(mv, false);
    } else {
      requestEngine(true, parseInt(document.getElementById("analysis-depth").value, 10));
    }
  };
  document.getElementById("btn-analysis-flip").onclick = document.getElementById("btn-flip").onclick;
  document.getElementById("btn-analysis-reset").onclick = () => newGame(START_FEN);
  document.getElementById("btn-load-fen").onclick = () => { newGame(fenInputEl.value); showToast("FEN loaded"); };
  document.getElementById("btn-copy-fen").onclick = async () => { try { await navigator.clipboard.writeText(toFen(displayPos())); showToast("FEN copied!"); } catch (_) {} };
  document.getElementById("btn-export-pgn").onclick = async () => { try { await navigator.clipboard.writeText(buildPgn()); showToast("PGN copied!"); } catch (_) {} };

  // Home dashboard quick-play cards
  document.getElementById("hc-rapid").onclick = () => { document.getElementById("select-clock").value = "600|0"; switchView("play"); newGame(START_FEN); showBotQuip("start"); };
  document.getElementById("hc-bots").onclick = () => { switchView("play"); showBotQuip("start"); };
  document.getElementById("hc-puzzles").onclick = () => switchView("puzzles");
  document.getElementById("hc-online").onclick = () => switchView("online");
  document.getElementById("hc-review").onclick = () => { switchView("review"); if (history.length) runGameReview(); };
  document.getElementById("hc-learn").onclick = () => switchView("learn");

  // History controls
  document.getElementById("btn-clear-history").onclick = () => {
    savedGames = [];
    try { localStorage.removeItem(STORAGE_HISTORY); } catch (_) {}
    renderHistoryList();
  };

  // Boot
  applyTheme(settings.theme);
  renderProfileUI();
  newGame(START_FEN);
  showBotQuip("start");
})();
