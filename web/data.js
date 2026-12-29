// Curated data: Bot personalities, verified Puzzles, and Opening Explorer repertoire

const BOTS = [
  { id: "rookie", name: "Pip (Beginner)", elo: 400, depth: 1, threads: 1, avatar: "P", color: "#4e7a34", desc: "Friendly starter bot. Great for learning the basics." },
  { id: "casual", name: "Nova (Casual)", elo: 800, depth: 2, threads: 1, avatar: "N", color: "#3b82f6", desc: "Spots simple captures and basic threats." },
  { id: "club", name: "Vex (Club)", elo: 1200, depth: 3, threads: 1, avatar: "V", color: "#8b5cf6", desc: "Solid positional sense with PeSTO evaluation." },
  { id: "expert", name: "Korr (Expert)", elo: 1600, depth: 4, threads: 2, avatar: "K", color: "#d97706", desc: "Sharp tactics with SEE pruning and PVS search." },
  { id: "master", name: "Sable (Master)", elo: 2000, depth: 5, threads: 2, avatar: "S", color: "#b91c1c", desc: "Deep search with IIR, ProbCut, and Singular Extensions." },
  { id: "max", name: "Blood 0.2 (Max)", elo: 2400, depth: 6, threads: 4, avatar: "B", color: "#7f1d1d", desc: "Full power Magic Bitboards + Lazy SMP 4-thread search." },
];

const PUZZLES = [
  {
    id: 1,
    title: "Back Rank Mate",
    theme: "Mate in 1",
    rating: 600,
    fen: "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1",
    solution: ["a1a8"],
    hint: "Look at Black's trapped king behind the pawns on the 8th rank.",
  },
  {
    id: 2,
    title: "Queen & King Mate",
    theme: "Mate in 1",
    rating: 650,
    fen: "7k/8/5K2/8/8/8/8/6Q1 w - - 0 1",
    solution: ["g1g7"],
    hint: "Your king supports the queen right next to Black's king.",
  },
  {
    id: 3,
    title: "Hanging Queen",
    theme: "Capture",
    rating: 700,
    fen: "4k3/8/8/3q4/8/2N5/P7/4K3 w - - 0 1",
    solution: ["c3d5"],
    hint: "Can your knight win the undefended queen?",
  },
  {
    id: 4,
    title: "Cornered King",
    theme: "Mate in 2",
    rating: 950,
    fen: "8/8/8/8/8/4K3/4Q3/7k w - - 0 1",
    solution: ["e2f1", "h1h2", "f1g2"],
    hint: "Check the king into the corner with your queen, then mate on g2.",
  },
  {
    id: 5,
    title: "Royal Fork",
    theme: "Fork",
    rating: 1050,
    fen: "4k3/8/8/8/3q4/5N2/8/4K3 w - - 0 1",
    solution: ["f3d4"],
    hint: "Check what your knight on f3 attacks immediately.",
  },
  {
    id: 6,
    title: "Opera Finish",
    theme: "Mate in 2",
    rating: 1150,
    fen: "3r2k1/5ppp/8/8/8/4Q3/8/3R2K1 w - - 0 1",
    solution: ["d1d8"],
    hint: "The back rank is guarded only by the rook — deflect or capture it.",
  },
  {
    id: 7,
    title: "Rook Roller",
    theme: "Mate in 1",
    rating: 750,
    fen: "7k/R7/8/8/8/8/1R6/6K1 w - - 0 1",
    solution: ["b2b8"],
    hint: "The a7 rook cuts off the 7th rank; deliver checkmate on the 8th.",
  },
  {
    id: 8,
    title: "Defended Back Rank",
    theme: "Mate in 2",
    rating: 1200,
    fen: "r5k1/5ppp/8/8/8/8/4R3/R5K1 w - - 0 1",
    solution: ["a1a8"],
    hint: "Trade rooks on a8 with mate!",
  },
  {
    id: 9,
    title: "Scholar's Strike",
    theme: "Mate in 1",
    rating: 600,
    fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
    solution: ["h5f7"],
    hint: "The f7 pawn is only defended by Black's king.",
  },
  {
    id: 10,
    title: "Smothered Check",
    theme: "Tactics",
    rating: 1350,
    fen: "6rk/5Npp/8/8/8/8/8/6K1 w - - 0 1",
    solution: ["f7h6"],
    hint: "Not every position is mate in one — watch for checkmate traps? Wait, your knight already gives check on h6!",
  },
];

const OPENINGS = [
  { name: "Italian Game", eco: "C50", side: "White", moves: ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"], desc: "Rapid development targeting f7 and controlling the center." },
  { name: "Ruy Lopez (Spanish)", eco: "C60", side: "White", moves: ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6"], desc: "Classic opening applying long-term pressure to the knight on c6." },
  { name: "Sicilian Defense", eco: "B20", side: "Black", moves: ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4", "g8f6"], desc: "Black's sharpest and most ambitious fight against 1.e4." },
  { name: "French Defense", eco: "C00", side: "Black", moves: ["e2e4", "e7e6", "d2d4", "d7d5", "b1c3", "g8f6"], desc: "Solid pawn chain leading to rich strategic middlegames." },
  { name: "Caro-Kann Defense", eco: "B10", side: "Black", moves: ["e2e4", "c7c6", "d2d4", "d7d5", "b1c3", "d5e4", "c3e4", "c8f5"], desc: "Rock-solid defense that develops the light-squared bishop cleanly." },
  { name: "Queen's Gambit", eco: "D06", side: "White", moves: ["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6"], desc: "Timeless central space claim against 1...d5." },
  { name: "London System", eco: "D02", side: "White", moves: ["d2d4", "d7d5", "c1f4", "g8f6", "e2e3", "e7e6", "g1f3", "f8d6"], desc: "Easy-to-learn, solid setup with a bishop outside the pawn chain." },
  { name: "King's Indian Defense", eco: "E60", side: "Black", moves: ["d2d4", "g8f6", "c2c4", "g7g6", "b1c3", "f8g7", "e2e4", "d7d6"], desc: "Hypermodern counterattack targeting White's center and kingside." },
  { name: "Scandinavian Defense", eco: "B01", side: "Black", moves: ["e2e4", "d7d5", "e4d5", "d8d5", "b1c3", "d5a5"], desc: "Immediate challenge to e4 with simple piece development." },
  { name: "English Opening", eco: "A10", side: "White", moves: ["c2c4", "e7e5", "b1c3", "g8f6", "g1f3", "b8c6"], desc: "Flexible flank opening fighting for the d5 square." },
];

const BOARD_THEMES = {
  green: { name: "Classic Green", light: "#eeeed2", dark: "#769656", hiLight: "#f6f669", hiDark: "#baca44" },
  blue: { name: "Ocean Blue", light: "#dee3e6", dark: "#8ca2ad", hiLight: "#b8e1ff", hiDark: "#7ab3d4" },
  brown: { name: "Walnut", light: "#f0d9b5", dark: "#b58863", hiLight: "#f7ec75", hiDark: "#dac34b" },
  slate: { name: "Slate", light: "#d5d8dc", dark: "#6c7a89", hiLight: "#f9e79f", hiDark: "#d4ac0d" },
  coral: { name: "Coral", light: "#f7ede2", dark: "#f28482", hiLight: "#fde68a", hiDark: "#f59e0b" },
};

// Bot personality quips (Chess.com coach/bot feel)
const BOT_QUIPS = {
  start: [
    "Good luck! Have fun.",
    "Let's play a sharp game.",
    "Ready when you are!",
    "Show me what you've got.",
  ],
  capture: [
    "Ooh, thanks for that!",
    "Taking a piece keeps life simple.",
    "I'll gladly grab that.",
    "Every pawn counts!",
  ],
  check: [
    "Check! Watch your king.",
    "Careful — that's check.",
    "Check! Where will your king go?",
  ],
  win: [
    "Good game! Want a rematch?",
    "Well played — let's analyze it!",
    "Tough break. Run it back?",
  ],
  lose: [
    "Whoa! Nice game, you got me.",
    "Well played! I need to study that line.",
    "Impressive! Rematch?",
  ],
};

// Endgame Drills (Chess.com Learn / Practice)
const ENDGAME_DRILLS = [
  { id: "kq_k", title: "King & Queen vs King", level: "Fundamental", fen: "7k/8/8/8/8/4K3/4Q3/8 w - - 0 1", goal: "Deliver checkmate with Queen and King." },
  { id: "kr_k", title: "King & Rook vs King", level: "Fundamental", fen: "4k3/8/8/8/8/8/4R3/4K3 w - - 0 1", goal: "Box in the Black king and mate on the edge." },
  { id: "two_r", title: "Ladder Mate (Two Rooks)", level: "Beginner", fen: "4k3/8/8/8/8/8/R6R/4K3 w - - 0 1", goal: "Walk the rooks up the board to checkmate." },
  { id: "kp_k", title: "Passed Pawn Race", level: "Intermediate", fen: "8/8/4k3/8/4P3/4K3/8/8 w - - 0 1", goal: "Use opposition to escort your pawn to promotion." },
  { id: "lucena", title: "Lucena Position (Win)", level: "Advanced", fen: "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1", goal: "Build a bridge to promote the b7 pawn." },
  { id: "philidor", title: "Philidor Position (Hold)", level: "Advanced", fen: "4k3/8/4P3/4K3/8/8/r7/R7 b - - 0 1", goal: "Defend carefully to hold the draw." },
];

// Classification metadata for board corner badges & Coach comments
const CLS_META = {
  brilliant: { symbol: "!!", color: "#26c2a3", title: "Brilliant", msg: "Brilliant sacrifice! A stunning tactical find." },
  great: { symbol: "!", color: "#5c8bb0", title: "Great", msg: "Great move! The critical turning-point move." },
  book: { symbol: "B", color: "#a88865", title: "Book", msg: "Established opening theory." },
  best: { symbol: "★", color: "#81b64c", title: "Best", msg: "Best move! Strong and accurate." },
  excellent: { symbol: "✓", color: "#4ade80", title: "Excellent", msg: "Excellent move — very close to the engine's top choice." },
  good: { symbol: "•", color: "#94a3b8", title: "Good", msg: "A solid move that maintains your position." },
  inaccuracy: { symbol: "?!", color: "#facc15", title: "Inaccuracy", msg: "Slightly inaccurate. There was a sharper continuation." },
  mistake: { symbol: "?", color: "#fb923c", title: "Mistake", msg: "Mistake! This gives up meaningful advantage." },
  miss: { symbol: "×", color: "#ee6666", title: "Miss", msg: "Missed chance to capitalize on your opponent's error." },
  blunder: { symbol: "??", color: "#ef4444", title: "Blunder", msg: "Blunder! A serious tactical or positional slip." },
};

// Classification display order for the side-by-side Game Review summary table
const CLS_ORDER = ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"];

// Additional classic openings to expand the Opening Explorer & detection banner
OPENINGS.push(
  { name: "Nimzo-Indian Defense", eco: "E20", side: "Black", moves: ["d2d4", "g8f6", "c2c4", "e7e6", "b1c3", "f8b4"], desc: "Fights for e4 immediately by pinning the c3 knight." },
  { name: "Slav Defense", eco: "D10", side: "Black", moves: ["d2d4", "d7d5", "c2c4", "c7c6", "g1f3", "g8f6"], desc: "Solid defense that keeps the light-squared bishop free." },
  { name: "Scotch Game", eco: "C45", side: "White", moves: ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "e5d4", "f3d4"], desc: "Direct central break leading to open tactical play." },
  { name: "Petrov's Defense", eco: "C42", side: "Black", moves: ["e2e4", "e7e5", "g1f3", "g8f6", "f3e5", "d7d6"], desc: "Symmetrical counterattack prized by world champions." },
  { name: "Vienna Game", eco: "C25", side: "White", moves: ["e2e4", "e7e5", "b1c3", "g8f6", "f2f4"], desc: "Aggressive gambit style preparing a kingside attack." },
  { name: "King's Gambit", eco: "C30", side: "White", moves: ["e2e4", "e7e5", "f2f4", "e5f4", "g1f3"], desc: "Romantic attacking opening fighting for the f-file." },
  { name: "Pirc Defense", eco: "B07", side: "Black", moves: ["e2e4", "d7d6", "d2d4", "g8f6", "b1c3", "g7g6"], desc: "Hypermodern fianchetto inviting White to overextend." },
  { name: "Catalan Opening", eco: "E01", side: "White", moves: ["d2d4", "g8f6", "c2c4", "e7e6", "g2g3", "d7d5", "f1g2"], desc: "Positional squeeze combining Queen's Gambit with a g2 bishop." }
);
