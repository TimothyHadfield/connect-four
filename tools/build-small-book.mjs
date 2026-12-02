// Builds an opening book (win / draw / loss for the first player) for a smaller board:
// every position with 0..D discs that nobody has won yet, solved exactly by our wasm
// solver at depth D and minimaxed back to the empty board.
//   node tools/build-small-book.mjs 6x5 6      -> data/book6x5.bin
// Same file format as data/book7x6.bin (js/book.js), keys from bookKeyWH.
import { readFileSync, writeFileSync } from "node:fs";
import { makeFast } from "../js/fast.js";
import { bookKeyWH, encodeBook, decodeBook } from "../js/book.js";
import { winsAt } from "../js/rules.js";

const [W, H] = (process.argv[2] || "6x5").split("x").map(Number);
const D = +(process.argv[3] || 6);
const F = await makeFast(readFileSync(new URL("../js/solver.wasm", import.meta.url)), W, H, 24);
const memo = new Map();
let solved = 0;
const t0 = performance.now();

function value(cells, depth) {
  const k = bookKeyWH(cells, W, H);
  if (memo.has(k)) return memo.get(k);
  const toMove = depth % 2 === 0 ? 1 : 2;
  let v;
  if (depth === D) {
    const s = F.solve(cells, toMove, { weak: true });
    if (++solved % 1000 === 0) console.log("solved", solved, "in", ((performance.now() - t0) / 1000).toFixed(0), "s");
    const mine = s > 0 ? 2 : s === 0 ? 1 : 0; // side to move's view
    v = toMove === 1 ? mine : 2 - mine;
  } else {
    let best = toMove === 1 ? -1 : 3;
    let full = true;
    for (let c = 0; c < W; c++) {
      let r = 0; while (r < H && cells[c * H + r]) r++;
      if (r >= H) continue;
      full = false;
      cells[c * H + r] = toMove;
      const cv = winsAt(cells, W, H, c, r, toMove) ? (toMove === 1 ? 2 : 0) : value(cells, depth + 1);
      cells[c * H + r] = 0;
      best = toMove === 1 ? Math.max(best, cv) : Math.min(best, cv);
    }
    v = full ? 1 : best;
  }
  memo.set(k, v);
  return v;
}

const root = value(new Array(W * H).fill(0), 0);
const bytes = encodeBook(memo);
const back = decodeBook(bytes);
for (const [k, v] of memo) if (back.get(k) !== v) throw new Error("round trip failed");
writeFileSync(new URL(`../data/book${W}x${H}.bin`, import.meta.url), bytes);
console.log(`${W}x${H}: empty board = ${["second player wins", "draw", "first player wins"][root]}; ${memo.size} positions, ${bytes.length} bytes, ${solved} solved, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
