// Arena: plays complete games between two computer versions with the real rules
// engine (js/game.js) and prints the score with a 95% interval, the time per move,
// and (with --oracle) how many moves changed the game's true result according to
// the exact solver.
//
//   node tests/arena.mjs --a new:perfect --b base:perfect [--size 7x6] [--popout]
//        [--games 200] [--open 2] [--seed 1] [--oracle] [--oracle-nodes 3e8] [--ms 0]
//
// A player is <version>:<level>. Versions: "new" = js/ai.js as it is now,
// "base" = tests/baseline-ai/ (the computer as it was on 2026-12-01, frozen),
// "random" = any legal move. Levels: perfect strong medium easy beginner.
// Every opening (random --open discs) is played twice with the colours swapped,
// and the same seed always gives the same games. --ms sets the thinking time the
// new computer is allowed per move (0 = its own default).
// The oracle is the frozen baseline solver (and the 7x6 book), so it does not
// depend on the code being measured.
import { readFileSync } from "node:fs";
import { game, SIZES } from "../js/game.js";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf("--" + k); return i < 0 ? d : args[i + 1]; };
const flag = (k) => args.includes("--" + k);
const specA = opt("a", "new:perfect"), specB = opt("b", "base:perfect");
const size = opt("size", "7x6"), popout = flag("popout");
const games = +opt("games", 100), openN = +opt("open", 2), seed0 = +opt("seed", 1);
const useOracle = flag("oracle"), oracleNodes = +opt("oracle-nodes", 3e8), ms = +opt("ms", 0);
const [W, H] = SIZES[size];
const here = (p) => new URL(p, import.meta.url);

async function loadVersion(ver, copy = "") {
  if (ver === "random") return { botMove: null };
  const dir = ver === "base" ? "./baseline-ai/" : "../js/";
  const ai = await import(here(dir + "ai.js") + copy);
  const fast = await import(here(dir + "fast.js"));
  const book = await import(here(dir + "book.js"));
  if (fast.fitsWasm(W, H)) ai.useFast(await fast.makeFast(readFileSync(here(dir + "solver.wasm")), W, H, 22));
  if (W === 7 && H === 6) ai.useBook(book.decodeBook(new Uint8Array(readFileSync(here("../data/book7x6.bin")))));
  else if (ver !== "base" && ai.BOOK_DEPTH && ai.BOOK_DEPTH[size]) ai.useBook(book.decodeBook(new Uint8Array(readFileSync(here(`../data/book${size}.bin`)))), W, H);
  if (ms && ai.setThinkMs) ai.setThinkMs(ms);
  return ai;
}
const [verA, lvlA] = specA.split(":"), [verB, lvlB] = specB.split(":");
// --aset / --bset '{"deep":1e6}': change the new Perfect's work budget for one side only
// (a second copy of the module is loaded so the two sides don't share settings)
const aset = opt("aset", ""), bset = opt("bset", "");
const aiA = await loadVersion(verA);
const aiB = verB === verA && !aset && !bset ? aiA : await loadVersion(verB, verB === verA ? "?b" : "");
if (aset) aiA.setPerfectBudget(JSON.parse(aset));
if (bset) aiB.setPerfectBudget(JSON.parse(bset));

/* ---- oracle: true win/draw/loss of a drop position for the side to move ---- */
let oracle = null;
if (useOracle && !popout) {
  const fast = await import(here("./baseline-ai/fast.js"));
  const bai = await import(here("./baseline-ai/ai.js"));
  const bookMod = await import(here("./baseline-ai/book.js"));
  const book = W === 7 && H === 6 ? bookMod.decodeBook(new Uint8Array(readFileSync(here("../data/book7x6.bin")))) : null;
  let solveWeak;
  if (fast.fitsWasm(W, H)) {
    const F = await fast.makeFast(readFileSync(here("./baseline-ai/solver.wasm")), W, H, 23);
    solveWeak = (cells, toMove) => { const s = F.solve(cells, toMove, { weak: true, maxNodes: oracleNodes }); return s === fast.ABORTED ? null : s; };
  } else {
    const { makeSolver } = await import(here("./baseline-ai/solver.js"));
    const S = makeSolver(W, H, { ttBits: 22 });
    solveWeak = (cells, toMove) => {
      const p = S.empty();
      for (let c = 0; c < W; c++) for (let r = 0; r < H; r++) {
        const v = cells[c * H + r]; if (!v) break;
        const w = c >> 2, b = 1 << ((c & 3) * 8 + r);
        p.m[w] |= b; if (v === toMove) p.c[w] |= b; p.h[c]++; p.moves++;
      }
      return S.solvePos(p, { weak: true, maxNodes: oracleNodes / 4 });
    };
  }
  const memo = new Map();
  /** 2 win / 1 draw / 0 loss for the side to move, or null when it could not be solved. */
  oracle = (cells, toMove, firstDisc) => {
    const key = toMove + ":" + cells.join("");
    if (memo.has(key)) return memo.get(key);
    let n = 0; for (const v of cells) if (v) n++;
    let cat = null;
    if (book && n <= 8) {
      const norm = firstDisc === 1 ? cells : cells.map((v) => (v ? 3 - v : 0));
      const v = book.get(bookMod.bookKey(norm));
      if (v !== undefined) cat = toMove === firstDisc ? v : 2 - v;
    }
    if (cat === null) { const s = solveWeak(cells, toMove); cat = s === null ? null : s > 0 ? 2 : s < 0 ? 0 : 1; }
    memo.set(key, cat);
    return cat;
  };
  void bai;
}

/* ---------------------------------------------------------------- playing */
function rngOf(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296); }
function randomMove(s, rng) { const m = []; for (let c = 0; c < W; c++) if (!s.cells[c * H + H - 1]) m.push({ c }); return m[Math.floor(rng() * m.length)]; }

const side = () => ({ moves: 0, ms: 0, maxMs: 0, times: [], scored: 0, bad: 0, wd: 0, wl: 0, dl: 0, badGames: 0, byPhase: {} });
const st = { a: side(), b: side(), w: 0, d: 0, l: 0, scores: [], openVal: { known: 0, better: 0, worse: 0, same: 0 }, unknown: 0, plies: 0 };

function playGame(open, aSeat, seed) {
  const rng = rngOf(seed);
  let s = game.setup(2, { size, popout, first: 0 });
  for (const c of open) s = game.apply(s, s.turn, { c });
  if (s.result) return null;
  let openCat = null;
  if (oracle) { const c = oracle(s.cells, s.turn === 0 ? 1 : 2, 1); openCat = c === null ? null : s.turn === aSeat ? c : 2 - c; }
  const badIn = { a: 0, b: 0 };
  let plies = 0;
  while (!s.result && plies < 400) {
    const who = s.turn === aSeat ? "a" : "b";
    const ai = who === "a" ? aiA : aiB, lvl = who === "a" ? lvlA : lvlB;
    const me = s.turn === 0 ? 1 : 2;
    const before = oracle ? oracle(s.cells, me, 1) : null;
    const t0 = performance.now();
    const m = ai.botMove ? ai.botMove(game.publicView(s), s.turn, lvl, rng) : randomMove(s, rng);
    const dt = performance.now() - t0;
    const x = st[who];
    x.moves++; x.ms += dt; x.times.push(dt); if (dt > x.maxMs) x.maxMs = dt;
    let discs = 0; for (const v of s.cells) if (v) discs++;
    s = game.apply(s, s.turn, m);
    plies++;
    if (oracle) {
      let after = null;
      if (s.result) after = s.result.winner < 0 ? 1 : s.result.winner === (me === 1 ? 0 : 1) ? 2 : 0;
      else { const c = oracle(s.cells, 3 - me, 1); after = c === null ? null : 2 - c; }
      if (before === null || after === null) st.unknown++;
      else {
        x.scored++;
        if (after < before) {
          x.bad++; badIn[who]++;
          if (before === 2 && after === 1) x.wd++; else if (before === 2) x.wl++; else x.dl++;
          const ph = Math.floor(discs / 6) * 6;
          x.byPhase[ph] = (x.byPhase[ph] || 0) + 1;
          if (flag("show")) console.log(`  result-changing move by ${who} (${before}->${after}) at ${discs} discs: ${s.moves.map((q) => q.c + 1).join("")}`);
        }
      }
    }
  }
  st.plies += plies;
  if (badIn.a) st.a.badGames++;
  if (badIn.b) st.b.badGames++;
  const w = s.result ? s.result.winner : -1;
  const res = w < 0 ? 0.5 : w === aSeat ? 1 : 0;
  if (openCat !== null) { st.openVal.known++; const got = res * 2; if (got > openCat) st.openVal.better++; else if (got < openCat) st.openVal.worse++; else st.openVal.same++; }
  return res;
}

const t0 = Date.now();
const rnd = rngOf(seed0 * 7919 + 17);
let played = 0;
while (played < games) {
  // a random opening: openN legal discs, none of them winning
  const open = [];
  { let s = game.setup(2, { size, popout, first: 0 }); let ok = true;
    for (let i = 0; i < openN && ok; i++) { const legal = []; for (let c = 0; c < W; c++) if (!s.cells[c * H + H - 1]) legal.push(c); const c = legal[Math.floor(rnd() * legal.length)]; s = game.apply(s, s.turn, { c }); open.push(c); if (s.result) ok = false; }
    if (!ok) continue; }
  const seed = Math.floor(rnd() * 1e9);
  for (const aSeat of [0, 1]) {
    if (played >= games) break;
    const res = playGame(open, aSeat, seed + aSeat);
    if (res === null) continue;
    played++;
    st.scores.push(res);
    if (res === 1) st.w++; else if (res === 0) st.l++; else st.d++;
    if (flag("progress")) process.stderr.write(`game ${played}: A W ${st.w} D ${st.d} L ${st.l}  (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
  }
}

/* ---------------------------------------------------------------- report */
const n = st.scores.length;
const mean = st.scores.reduce((a, b) => a + b, 0) / n;
const sd = Math.sqrt(st.scores.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
const ci = 1.96 * sd / Math.sqrt(n);
const pct = (x) => (100 * x).toFixed(1) + "%";
const q = (arr, f) => { const s = arr.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(f * s.length))] : 0; };
console.log(`${specA} vs ${specB} | ${size}${popout ? " Pop Out" : ""} | ${n} games, ${openN}-disc openings each played twice (colours swapped), seed ${seed0}`);
console.log(`A score ${pct(mean)} +-${pct(ci)} (95%)   W ${st.w}  D ${st.d}  L ${st.l}   mean game ${(st.plies / n).toFixed(1)} moves`);
for (const k of ["a", "b"]) {
  const x = st[k];
  console.log(`${k.toUpperCase()} ${k === "a" ? specA : specB}: ${x.moves} moves, mean ${(x.ms / Math.max(1, x.moves)).toFixed(1)} ms, p95 ${q(x.times, 0.95).toFixed(0)} ms, p99 ${q(x.times, 0.99).toFixed(0)} ms, slowest ${x.maxMs.toFixed(0)} ms`);
}
if (oracle) {
  for (const k of ["a", "b"]) {
    const x = st[k];
    console.log(`${k.toUpperCase()} result-changing moves: ${x.bad} in ${x.scored} checked moves = ${(x.bad / n).toFixed(3)} per game (win->draw ${x.wd}, win->loss ${x.wl}, draw->loss ${x.dl}); games with one or more: ${x.badGames}/${n}; by discs on the board: ${JSON.stringify(x.byPhase)}`);
  }
  console.log(`moves the oracle could not check: ${st.unknown}; A's result vs the opening's true value (${st.openVal.known} known): better ${st.openVal.better}, same ${st.openVal.same}, worse ${st.openVal.worse}`);
}
console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
