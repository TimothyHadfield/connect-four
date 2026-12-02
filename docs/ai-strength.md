# Computer strength — Connect Four (2026-12-01)

Tim (2026-12-01): "could you also deploy a bunch of agents to work on making the computers a lot better at the board and card games? I eventually want to make them all basically perfect, but let's just start with very very good for now, unless you think there's a better path to perfect."

## 1. What "perfect" means here, and whether a phone can reach it

Connect Four is a game of perfect information, so "perfect" has an exact meaning: **never make a move that changes the game's true result** (win → draw, win → loss, draw → loss), as judged by an exact solver. Among moves that keep the result, a good computer for people also picks the one that is hardest to answer.

| Board | Solved? (Tromp's table) | Reachable on a phone? |
|---|---|---|
| 5×4 | yes, draw | yes: the solver proves every move in milliseconds |
| 6×5 | yes, draw | yes, with an opening book: positions up to 8 discs are now in `data/book6x5.bin` (80 KB, built by `tools/build-small-book.mjs`); after that the live solver is fast |
| 7×6 | yes, first player wins (Allis / Allen 1988) | almost: the 8-disc book (`data/book7x6.bin`) covers the opening; positions with 9–11 discs can need 10–25 million solver nodes per decision (5–10 s on this laptop, more on a phone). The new Perfect proves a safe move in most of them within its budget; a few can still slip |
| 8×7 | yes, first player wins, but only with very large computations | no: early positions are far beyond a phone; it plays by deep look-ahead until about 20 discs, then proves moves exactly |
| 9×7 | **unsolved** | no: deep look-ahead, exact once the board fills up |
| Pop Out (7×6) | no published exact solution that fits a website (docs/ideas.md #12) | no: deep look-ahead |

Fair play: Connect Four has no hidden information, so the computer cannot "peek"; there is nothing hidden to test.

## 2. Method chosen, and why

How strong programs work: the Pascal Pons solver (bitboards, negamax with alpha-beta, a transposition table, null-window searches, "don't hand the other player a win" move filtering, threat-count move ordering, opening book) is the standard way to play 7×6 perfectly; this site already had it in WebAssembly. Strong non-exact players use deep alpha-beta with iterative deepening, a transposition table and an evaluation built on Allis's odd/even threat rule (the first player wants threats on odd rows, the second on even rows).

What changed in the Perfect level (js/ai.js `choosePerfect`, js/solver.js `deepRoot`, js/popdeep.js, wasm `above`):
- **A fixed work budget per move** (search nodes, `PERFECT` in ai.js) instead of 4 million nodes per column plus a look-ahead (the old one could take 10–18 s on the laptop).
- **Prove the right thing first.** A short exact try on every column; then, in the look-ahead's order of preference, a single null-window test "does this move at least draw?" (new wasm export `above`, about half the cost of a full win/draw/loss solve), then "does any move win?". A proven draw is never swapped for an unproven move; a proven loss is never played while anything else is left.
- **Hardest problems for a person among equal moves:** won → fastest win; drawn → the move that leaves the other player the most replies that lose; lost → the move that leaves the fewest winning replies, then the slowest loss (when the budget allows; otherwise a look-ahead picks).
- **Deep look-ahead** where proof is impossible (big boards early on): iterative deepening alpha-beta with its own transposition table and an odd/even threat evaluation (js/solver.js `dsearch`).
- **6×5 opening book** (positions up to 8 discs) so 6×5 is exact and instant from the first move.
- **Pop Out:** iterative deepening alpha-beta with a transposition table and a threat evaluation (js/popdeep.js), fixed node budget, replacing a plain depth-7 search.

## 3. Sources
- John Tromp, Connect Four playground (solved board sizes): https://tromp.github.io/c4/c4.html
- Pascal Pons, Solving Connect 4 (tutorial the solver follows): http://blog.gamesolver.org/
- Victor Allis, A Knowledge-based Approach of Connect-Four (1988, odd/even threats): https://www.semanticscholar.org/search?q=A%20Knowledge-based%20Approach%20of%20Connect-Four
- Connect Four (Wikipedia; Pop Out rules, solved status): https://en.wikipedia.org/wiki/Connect_Four
- Strong solution of 7×6 Connect Four (2025, markus7800/Connect4-Strong-Solver): https://arxiv.org/abs/2507.05267

## 4. Measured results
Arena: `node tests/arena.mjs --a new:perfect --b base:perfect --size 7x6 --games 40 --seed 1 --oracle --progress` (add `--popout` for Pop Out). Every 2-disc opening is played twice with colours swapped. "base" is the Perfect level frozen on 2026-12-01 in `tests/baseline-ai/`. The oracle is the frozen solver plus the 7×6 book. Times are on this laptop, measured 2026-12-01 with two arenas running at once; a phone is assumed to be about 3× slower.

| Board | New Perfect vs old Perfect | Result-changing moves (oracle) | Time per move |
|---|---|---|---|
| 5×4 | all games drawn (20 games), both sides perfect | 0 for both | instant |
| 6×5 | 20 games, both sides perfect (it is a draw) | new 0, old 0 | slowest 0.61 s CPU (old 2.3 s) |
| 7×6 | 40 games, mostly draws and first-player wins as the openings dictate | **new 0 in 645 checked moves**; old 1 (0.075 per game per side over earlier runs) | slowest 2.3 s CPU (old 3.9 s); slowest wall time 5.0 s under load (old 18.5 s) |
| 8×7 | 36 games over 3 seeds: W 22 D 3 L 11 = **about 65%** (runs: 75% ±25.6, 62.5% ±27.3, 54.2% ±28.2) | not checkable (too big for the oracle) | mean 0.4 s (old about 5 s), slowest 2.2–4.7 s (old about 30 s) |
| 9×7 | 16 games: **93.8% ±12.3** | not checkable | mean 0.58 s, slowest 2.9 s under load |
| Pop Out | 100 games over 2 seeds: **about 63.5%** (62.5% ±14.8 over 40; 64.2% ±11.9 over 60) | not checkable (no Pop Out solver) | slowest 1.84 s CPU (old 3.25 s) |

The new tests (`tests/perfect.test.js`) hold the four 7×6 positions where the old Perfect turned a draw into a loss; the new Perfect keeps the draw in all four.

## 5. Next step toward perfect
- **7×6, the last gap:** a move book for positions with 9–10 discs (one proven-best move per position, about 50 KB). It would take roughly a day of offline solver time on this laptop, and then 7×6 would be perfect at phone speed from start to finish.
- **8×7 and 9×7:** exact play from the start is out of reach for a website (8×7 needed very large computations to solve; 9×7 is unsolved). Gains from here come from a better evaluation tuned by self-play and larger node budgets on fast devices.
- **Pop Out:** tune the look-ahead's evaluation weights by self-play in the arena; an exact Pop Out database is not practical in a web page.
