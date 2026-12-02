/* Pop Out look-ahead for the Perfect level: alpha-beta with iterative deepening, a
 * transposition table and a fixed node budget (so a move costs the same work every time).
 * Pop Out is not solved, so this is the strongest practical player, not an exact one.
 * Rules as in game.js: drop a disc, or pop one of YOUR discs from the bottom row; a pop
 * that makes four for both players wins for the popper; a move that makes four only for
 * the other player loses; with a full board the player to move may call a draw. */

const WIN = 100000;
const cache = {};

function setup(W, H) {
  const k = W + "x" + H;
  if (cache[k]) return cache[k];
  const wins = []; // windows of four cells
  for (let c = 0; c < W; c++) for (let r = 0; r < H; r++) for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const ec = c + 3 * dc, er = r + 3 * dr;
    if (ec < 0 || ec >= W || er < 0 || er >= H) continue;
    wins.push([0, 1, 2, 3].map((i) => (c + i * dc) * H + (r + i * dr)));
  }
  const byCell = Array.from({ length: W * H }, () => []);
  wins.forEach((w, i) => w.forEach((x) => byCell[x].push(i)));
  let seed = 0x9e3779b9;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; };
  const Z = new Int32Array(W * H * 3 * 2);
  for (let i = 0; i < Z.length; i++) Z[i] = rnd();
  const ZS = [rnd(), rnd()];
  const order = [...Array(W).keys()].sort((a, b) => Math.abs(a - (W - 1) / 2) - Math.abs(b - (W - 1) / 2) || a - b);
  const bits = 18, size = 1 << bits;
  const T = { k1: new Int32Array(size), k2: new Int32Array(size), v: new Int32Array(size), d: new Int8Array(size), f: new Uint8Array(size), m: new Int8Array(size) };
  return (cache[k] = { W, H, wins: wins.map((w) => Int32Array.from(w)), flat: Int32Array.from(wins.flat()), byCell, Z, ZS, order, T, mask: size - 1 });
}

/** Look-ahead from the side to move `me` (1 or 2). Returns { move: {c, p?} | {draw:true}, value, depth, nodes }. */
export function popDeep(cells0, W, H, me, { maxNodes = 3e5, maxDepth = 40, ew = [1, 4, 32, 3, 9] } = {}) {
  const G = setup(W, H);
  const { wins, byCell, Z, order, T, mask } = G;
  const cells = Int8Array.from(cells0);
  const WH = W * H;
  let nodes = 0, stop = false;

  const hashOf = (side) => {
    let h1 = side === 1 ? G.ZS[0] : G.ZS[1], h2 = side === 1 ? 0x5bd1e995 : 0x1b873593;
    for (let i = 0; i < WH; i++) if (cells[i]) { h1 ^= Z[(i * 3 + cells[i]) * 2]; h2 ^= Z[(i * 3 + cells[i]) * 2 + 1]; }
    return [h1, h2];
  };
  // four in a row for `v` using any of the cells in column c (after a pop the whole column moved)
  const lineInCol = (c, v) => {
    for (let r = 0; r < H; r++) {
      if (cells[c * H + r] !== v) continue;
      for (const wi of byCell[c * H + r]) { const w = wins[wi]; if (cells[w[0]] === v && cells[w[1]] === v && cells[w[2]] === v && cells[w[3]] === v) return true; }
    }
    return false;
  };
  const lineAt = (i, v) => {
    for (const wi of byCell[i]) { const w = wins[wi]; if (cells[w[0]] === v && cells[w[1]] === v && cells[w[2]] === v && cells[w[3]] === v) return true; }
    return false;
  };
  const height = (c) => { let r = 0; while (r < H && cells[c * H + r]) r++; return r; };
  const full = () => { for (let c = 0; c < W; c++) if (!cells[c * H + H - 1]) return false; return true; };

  // evaluation from `side`'s view: open windows weighted by how full they are, extra for a
  // threat (three and a hole) that is playable now or sits on the right row parity, centre.
  const heights = new Int8Array(W), flat = G.flat, nw = flat.length >> 2;
  const evaluate = (side) => {
    let s = 0;
    for (let c = 0; c < W; c++) heights[c] = height(c);
    for (let k = 0, o = 0; k < nw; k++, o += 4) {
      let a = 0, b = 0, hole = -1;
      for (let j = o; j < o + 4; j++) { const x = flat[j], v = cells[x]; if (v === side) a++; else if (v) b++; else hole = x; }
      if (a && b) continue;
      const n = a || b, sgn = a ? 1 : -1;
      if (n === 1) s += sgn * ew[0];
      else if (n === 2) s += sgn * ew[1];
      else if (n === 3) {
        const hc = (hole / H) | 0, hr = hole % H;
        s += sgn * (ew[2] + (hr === heights[hc] ? ew[4] : 0));
      }
    }
    const mid = (W - 1) / 2;
    for (let c = 0; c < W; c++) if (Math.abs(c - mid) < 1) for (let r = 0; r < H; r++) { const v = cells[c * H + r]; if (v === side) s += ew[3]; else if (v) s -= ew[3]; }
    return s;
  };

  // moves: drops (c) as c, pops as c + 16
  function gen(side, out) {
    let n = 0;
    for (const c of order) if (!cells[c * H + H - 1]) out[n++] = c;
    for (const c of order) if (cells[c * H] === side) out[n++] = c + 16;
    return n;
  }
  const moveBuf = Array.from({ length: 64 }, () => new Int32Array(2 * W));

  function search(side, depth, alpha, beta, ply, h1, h2) {
    if (++nodes > maxNodes) { stop = true; return 0; }
    const moves = moveBuf[ply];
    const n = gen(side, moves);
    if (!n) return 0;
    const isFull = moves[0] >= 16; // drops come first: none means the board is full
    if (depth <= 0) return evaluate(side);
    const idx = h1 & mask;
    let ttm = -1;
    const a0 = alpha;
    if (T.f[idx] && T.k1[idx] === h1 && T.k2[idx] === h2) {
      ttm = T.m[idx];
      if (T.d[idx] >= depth) {
        const v = T.v[idx], f = T.f[idx];
        if (f === 1) return v;
        if (f === 2) { if (v > alpha) alpha = v; } else if (v < beta) beta = v;
        if (alpha >= beta) return v;
      }
    }
    if (ttm >= 0) for (let i = 0; i < n; i++) if (moves[i] === ttm) { moves[i] = moves[0]; moves[0] = ttm; break; }
    let best = isFull ? 0 : -Infinity, bm = -1;
    if (isFull && best > alpha) alpha = best;
    const other = 3 - side;
    for (let i = 0; i < n; i++) {
      const m = moves[i];
      let v, nh1 = h1 ^ G.ZS[0] ^ G.ZS[1], nh2 = h2 ^ 0x5bd1e995 ^ 0x1b873593;
      if (m < 16) {
        const c = m, r = height(c), x = c * H + r;
        cells[x] = side; nh1 ^= Z[(x * 3 + side) * 2]; nh2 ^= Z[(x * 3 + side) * 2 + 1];
        if (lineAt(x, side)) v = WIN - ply;
        else v = -search(other, depth - 1, -beta, -alpha, ply + 1, nh1, nh2);
        cells[x] = 0;
      } else {
        const c = m - 16, base = c * H;
        const col = cells.slice(base, base + H);
        for (let r = 0; r < H; r++) { const v0 = cells[base + r]; if (v0) { nh1 ^= Z[((base + r) * 3 + v0) * 2]; nh2 ^= Z[((base + r) * 3 + v0) * 2 + 1]; } }
        for (let r = 0; r < H - 1; r++) cells[base + r] = cells[base + r + 1];
        cells[base + H - 1] = 0;
        for (let r = 0; r < H; r++) { const v0 = cells[base + r]; if (v0) { nh1 ^= Z[((base + r) * 3 + v0) * 2]; nh2 ^= Z[((base + r) * 3 + v0) * 2 + 1]; } }
        // any new four must use a cell of column c (nothing else moved)
        if (lineInCol(c, side)) v = WIN - ply;
        else if (lineInCol(c, other)) v = -(WIN - ply);
        else v = -search(other, depth - 1, -beta, -alpha, ply + 1, nh1, nh2);
        cells.set(col, base);
      }
      if (stop) return 0;
      if (v > best) { best = v; bm = m; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    T.k1[idx] = h1; T.k2[idx] = h2; T.v[idx] = best; T.d[idx] = depth; T.m[idx] = bm;
    T.f[idx] = best <= a0 ? 3 : best >= beta ? 2 : 1;
    return best;
  }
  // root
  const root = new Int32Array(2 * W);
  const n = gen(me, root);
  const isFull = full();
  if (!n) return { move: { draw: true }, value: 0, depth: 0, nodes };
  let rootOrder = Array.from(root.subarray(0, n));
  const [h1, h2] = hashOf(me);
  let bestMove = rootOrder[0], bestV = -Infinity, depthDone = 0;
  for (let d = 1; d <= maxDepth; d++) {
    let alpha = -Infinity, cur = -1, curV = -Infinity;
    const vals = new Map();
    for (const m of rootOrder) {
      let v;
      const other = 3 - me;
      let nh1 = h1 ^ G.ZS[0] ^ G.ZS[1], nh2 = h2 ^ 0x5bd1e995 ^ 0x1b873593;
      if (m < 16) {
        const c = m, r = height(c), x = c * H + r;
        cells[x] = me; nh1 ^= Z[(x * 3 + me) * 2]; nh2 ^= Z[(x * 3 + me) * 2 + 1];
        v = lineAt(x, me) ? WIN : -search(other, d - 1, -Infinity, -alpha + 0, 1, nh1, nh2);
        cells[x] = 0;
      } else {
        const c = m - 16, base = c * H, col = cells.slice(base, base + H);
        for (let r = 0; r < H; r++) { const v0 = cells[base + r]; if (v0) { nh1 ^= Z[((base + r) * 3 + v0) * 2]; nh2 ^= Z[((base + r) * 3 + v0) * 2 + 1]; } }
        for (let r = 0; r < H - 1; r++) cells[base + r] = cells[base + r + 1];
        cells[base + H - 1] = 0;
        for (let r = 0; r < H; r++) { const v0 = cells[base + r]; if (v0) { nh1 ^= Z[((base + r) * 3 + v0) * 2]; nh2 ^= Z[((base + r) * 3 + v0) * 2 + 1]; } }
        if (lineInCol(c, me)) v = WIN;
        else if (lineInCol(c, other)) v = -WIN;
        else v = -search(other, d - 1, -Infinity, -alpha, 1, nh1, nh2);
        cells.set(col, base);
      }
      if (stop) break;
      vals.set(m, v);
      if (v > curV) { curV = v; cur = m; }
      if (v > alpha) alpha = v;
    }
    if (stop) break;
    bestMove = cur; bestV = curV; depthDone = d;
    rootOrder = [cur, ...rootOrder.filter((m) => m !== cur)];
    if (Math.abs(curV) >= WIN - 100) break;
  }
  if (isFull && bestV < 0 && depthDone) return { move: { draw: true }, value: 0, depth: depthDone, nodes };
  const move = bestMove >= 16 ? { c: bestMove - 16, p: true } : { c: bestMove };
  return { move, value: bestV, depth: depthDone, nodes };
}
