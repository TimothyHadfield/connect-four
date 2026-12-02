// The Perfect level (2026-12-01 strength pass): positions where the old Perfect played a
// losing move (found by tests/arena.mjs --oracle), the 6x5 opening book against the solver,
// and the Pop Out look-ahead on simple must-win / must-block positions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeFast } from "../js/fast.js";
import { decodeBook, bookKeyWH } from "../js/book.js";
import * as ai from "../js/ai.js";
import { popDeep } from "../js/popdeep.js";

const wasm = readFileSync(new URL("../js/solver.wasm", import.meta.url));
const book76 = decodeBook(new Uint8Array(readFileSync(new URL("../data/book7x6.bin", import.meta.url))));

function cellsOf(seq, W, H) {
  const cells = new Array(W * H).fill(0);
  let p = 1;
  for (const ch of seq) { const c = +ch - 1; let r = 0; while (cells[c * H + r]) r++; cells[c * H + r] = p; p = 3 - p; }
  return { cells, toMove: p };
}

test("Perfect keeps the draw where the old Perfect lost (7x6, 8-9 discs)", async () => {
  const W = 7, H = 6;
  const F = await makeFast(wasm, W, H, 22);
  ai.useFast(F); ai.useBook(book76, W, H);
  // drawn positions; the old Perfect played the column after the "/" (a loss)
  for (const [seq, old] of [["55465566", 7], ["54444124", 5], ["334223366", 3], ["33423322", 1]]) {
    const { cells, toMove } = cellsOf(seq, W, H);
    const c = ai.choosePerfect(cells.slice(), W, H, toMove, 1, () => 0.5);
    let r = 0; while (cells[c * H + r]) r++;
    cells[c * H + r] = toMove;
    const s = F.solve(cells, 3 - toMove, { weak: true }); // other player's view
    assert.ok(s <= 0, `${seq}: column ${c + 1} loses (old Perfect played ${old})`);
  }
});

test("6x5 opening book agrees with the solver", async () => {
  const W = 6, H = 5;
  const book = decodeBook(new Uint8Array(readFileSync(new URL("../data/book6x5.bin", import.meta.url))));
  assert.ok(book.size > 5000);
  const F = await makeFast(wasm, W, H, 22);
  let seed = 7, checked = 0;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  while (checked < 40) {
    const n = 1 + Math.floor(rnd() * ai.BOOK_DEPTH["6x5"]);
    const cells = new Array(W * H).fill(0);
    let p = 1, ok = true;
    for (let i = 0; i < n && ok; i++) {
      const c = Math.floor(rnd() * W); let r = 0; while (r < H && cells[c * H + r]) r++;
      if (r >= H) { ok = false; break; }
      cells[c * H + r] = p; p = 3 - p;
    }
    if (!ok) continue;
    const v = book.get(bookKeyWH(cells, W, H));
    if (v === undefined) continue; // someone already has four
    const s = F.solve(cells, p, { weak: true });
    const first = p === 1 ? (s > 0 ? 2 : s === 0 ? 1 : 0) : (s > 0 ? 0 : s === 0 ? 1 : 2);
    assert.equal(v, first, cells.join(""));
    checked++;
  }
});

test("Pop Out look-ahead takes a win, blocks a loss, and pops to win", () => {
  const W = 7, H = 6;
  const at = (c, r) => c * H + r;
  // red three on the bottom row: red drops the fourth
  let cells = new Array(W * H).fill(0);
  for (const c of [0, 1, 2]) { cells[at(c, 0)] = 1; cells[at(c, 1)] = 2; }
  assert.deepEqual(popDeep(cells, W, H, 1, { maxNodes: 2e4 }).move, { c: 3 });
  // yellow to move must block column 4 (red would win there)
  cells = new Array(W * H).fill(0);
  for (const c of [0, 1, 2]) cells[at(c, 0)] = 1;
  cells[at(6, 0)] = 2; cells[at(6, 1)] = 2;
  assert.deepEqual(popDeep(cells, W, H, 2, { maxNodes: 2e4 }).move, { c: 3 });
  // red wins only by popping column 1: it holds red, yellow, red; row 2 has red in columns
  // 2-4, so the pop slides that top red into row 2 next to them
  cells = new Array(W * H).fill(0);
  cells[at(0, 0)] = 1; cells[at(0, 1)] = 2; cells[at(0, 2)] = 1;
  cells[at(1, 0)] = 2; cells[at(2, 0)] = 2; cells[at(3, 0)] = 1;
  cells[at(1, 1)] = 1; cells[at(2, 1)] = 1; cells[at(3, 1)] = 1;
  assert.deepEqual(popDeep(cells, W, H, 1, { maxNodes: 2e4 }).move, { c: 0, p: true });
});
