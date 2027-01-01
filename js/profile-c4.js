/* Connect Four's part of the player profile (shared kit: js/profile.js, never edit that one here).
 * Level ratings, the achievement list, the daily opening and turning a finished game into a result. */

/* Elo of each computer level, from js/strength-data.js (3,700 measured games, 2026-10-20):
 * score of the stronger level against the next one down -> gap = 400·log10(p / (1 − p)).
 * easy > beginner 90.7% (+394), medium > easy 86.6% (+324), strong > medium 76.4% (+204),
 * perfect > strong 89.5% (+372). Beginner anchored at 800, rounded to 50. */
import { winsAt, heights, drop } from "./rules.js?v=1";

export const C4_LEVELS = [
  { id: "beginner", name: "Beginner", rating: 800 },
  { id: "easy", name: "Easy", rating: 1200 },
  { id: "medium", name: "Medium", rating: 1500 },
  { id: "strong", name: "Strong", rating: 1700 },
  { id: "perfect", name: "Perfect", rating: 2100 },
];
const RANK = Object.fromEntries(C4_LEVELS.map((l, i) => [l.id, i]));
const beatAtLeast = (id) => (c) => !!(c.last && c.last.won && c.last.level && RANK[c.last.level] >= RANK[id]);

export const C4_ACHIEVEMENTS = [
  { id: "first", title: "First win", desc: "Win a game", test: (c) => c.stats.wins >= 1 },
  { id: "medium", title: "Getting good", desc: "Beat Medium", test: beatAtLeast("medium") },
  { id: "strong", title: "Strong arm", desc: "Beat Strong", test: beatAtLeast("strong") },
  { id: "perfect", title: "Giant killer", desc: "Beat Perfect", test: beatAtLeast("perfect") },
  { id: "hold", title: "Hold the line", desc: "Draw against Perfect", test: (c) => !!(c.last && c.last.draw && c.last.level === "perfect") },
  { id: "streak", title: "Hat trick", desc: "Win 3 in a row", test: (c) => c.stats.bestStreak >= 3 },
  { id: "fast", title: "Fast four", desc: "Win with 5 discs or fewer", test: (c) => !!(c.last && c.last.won && c.last.extra.discs <= 5) },
  { id: "daily", title: "Daily habit", desc: "3-day Daily streak", test: (c) => c.daily.streak >= 3 },
];

/** Names for the Stats tab (the game log, kit 2.0). */
export const C4_LOG = {
  roundsName: "Your moves", seatTitle: "Turn order", seats: { 1: "You went first", 2: "They went first" },
  par: () => 0.5, note: "No undo, hints or chips. Quitting is a loss.",
  x: { cen: { name: "Center column", pct: true }, thr: { name: "Threats made" }, mw: { name: "Missed wins", dp: 2 }, mb: { name: "Missed blocks", dp: 2 },
    how: { name: "Winning line", words: { row: "Across", up: "Upright", dia: "Diagonal", none: "Draw" } } },
};
/** One game's numbers for the log. Threats, missed wins and missed blocks only where discs are just dropped
 *  (not Pop Out or Power discs): a missed win = you could finish a line and didn't; a missed block = they could
 *  next turn, you could stop it by taking that column, and didn't. */
export function c4Details(pub, you) {
  const [W, H] = [pub.W, pub.H], n = pub.n || 4, mine = pub.moves.filter((m) => m.s === you && !m.d), drops = mine.filter((m) => !m.p && m.w !== "b");
  const x = { cen: drops.length ? drops.filter((m) => m.c === (W - 1) / 2).length / drops.length : null };
  const line = pub.result && pub.result.line ? [...pub.result.line] : [];
  if (pub.result) x.how = pub.result.winner < 0 ? "none" : new Set(line.map((i) => i % H)).size === 1 ? "row" : new Set(line.map((i) => Math.floor(i / H))).size === 1 ? "up" : "dia";
  if (!pub.popout && !pub.power) {
    const cells = new Array(W * H).fill(0);
    if (pub.five) for (let r = 0; r < H; r++) { cells[r] = r % 2 ? 2 : 1; cells[(W - 1) * H + r] = r % 2 ? 1 : 2; }
    const wins = (p) => { const h = heights(cells, W, H), out = []; for (let c = 0; c < W; c++) if (h[c] < H) { const i = c * H + h[c]; cells[i] = p; if (winsAt(cells, W, H, c, h[c], p, n)) out.push(c); cells[i] = 0; } return out; };
    x.thr = 0; x.mw = 0; x.mb = 0;
    for (const m of pub.moves) {
      if (m.d) continue;
      const me = m.s + 1, my = m.s === you;
      const w = my ? wins(me) : [], b = my ? wins(3 - me) : [], had = w.length;
      if (my) { if (w.length && !w.includes(m.c)) x.mw++; else if (!w.length && b.length && !b.includes(m.c)) x.mb++; }
      drop(cells, W, H, m.c, me);
      if (my && !w.includes(m.c) && wins(me).length > had) x.thr++;
    }
  }
  return { rounds: mine.length, players: 2, seat: (pub.first || 0) === you ? 1 : 2, x };
}

/** Today's opening for the Daily game: two Red and two Yellow discs (2,401 possible), from the day's
 *  seeded rng. Two discs a side can never make four, so the game is always still open. */
export function dailyOpening(rng) {
  return [0, 1, 0, 1].map((s) => ({ c: Math.floor(rng() * 7) % 7, s }));
}

/** A finished game -> Profile.recordResult input. you = your seat (-1: two players on one device).
 *  helped: the solver's chips, a hint or undo were used -> counted under "With help", not rated. */
export function profileResult({ mode, level, pub, you, daily = false, helped = false }) {
  const w = pub.result ? pub.result.winner : -1;
  const discs = you >= 0 ? pub.moves.filter((m) => m.s === you && !m.d && !m.p).length : 0;
  const extra = { discs, size: pub.size, popout: !!pub.popout };
  if (mode === "friends" || you < 0) return { mode, won: null, extra };
  const m = mode === "computer" && helped ? "help" : mode;
  return { mode: m, level: m === "computer" ? level : null, won: w >= 0 ? w === you : false, draw: w < 0, daily, extra };
}

/** Leaving an unfinished game vs the computer (new game, online, board change) after your first disc:
 *  a loss. Before your first disc, a guided game, two players or the Daily (own rule): null. */
export function quitResult({ mode, level, pub, you, helped = false, guided = false, daily = false }) {
  if (mode !== "computer" || guided || daily || you < 0 || !pub || pub.result) return null;
  const discs = pub.moves.filter((m) => m.s === you && !m.d).length;
  if (!discs) return null;
  const m = helped ? "help" : "computer";
  return { mode: m, level: m === "computer" ? level : null, won: false, draw: false, quit: true, extra: { discs, size: pub.size, popout: !!pub.popout } };
}

/** First time the profile is used: bring in the games already in Study's history (newest first there). */
export function seedFromHistory(Profile, history) {
  if (!Array.isArray(history) || !history.length || Profile.stats().games > 0) return 0;
  let n = 0;
  for (const g of history.slice().reverse()) {
    const pub = { result: { winner: g.winner }, moves: g.moves || [], size: g.opts && g.opts.size, popout: g.opts && g.opts.popout };
    Profile.recordResult({ ...profileResult({ mode: g.mode, level: g.level, pub, you: g.mode === "friends" ? -1 : g.you }), date: g.date, quiet: true });
    n++;
  }
  return n;
}
