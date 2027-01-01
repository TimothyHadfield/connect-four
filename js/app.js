/* Connect Four: page controller (tabs, Play, online rooms, Settings). */
import "./fx.js?v=1";
import { defineSounds, react, refuse, release, scoreBump, boardAnim } from "./sfx.js?v=1";
import { game, SIZES, setBot, sizeOf, variantOf, VARIANT_NAMES, POWER_NAMES, actOf } from "./game.js?v=1";
import { createLocal, createOnline, findPlayers, readInvite, shareInvite } from "./online.js?v=e980ca45";
import { Board } from "./board.js?v=1";
import { Analyst, BotClient, chipsFor, bestLine, popChips, colList } from "./analysis.js?v=1";
import { LEVELS, LEVEL_NAMES, botMove, useFast, useBook } from "./ai.js?v=1";
import { makeFast, fitsWasm } from "./fast.js?v=1";
import { decodeBook } from "./book.js?v=1";
import { S, save, $, $$, esc, toast, sheet, closeSheet, help, q, discIcon, ordinal, hooks, today } from "./ui.js?v=1";
import { HELP } from "./help.js?v=1";
import { initStudy, showStudy, studyGame } from "./study.js?v=1";
import { initTable, showTable } from "./table.js?v=1";
import { renderSettings, SIZE_LIST, RULE_LIST } from "./settings.js?v=1";
import { seatHTML, discsLeft, discsEach, liftOff } from "./seats.js?v=1";
import "./profile.js?v=2.5.2";
import { C4_LEVELS, C4_ACHIEVEMENTS, C4_LOG, c4Details, dailyOpening, profileResult, quitResult, seedFromHistory } from "./profile-c4.js?v=1";
import { rules as tutRules, steps as tutSteps } from "./tutorial.js?v=1";

const COLOR = ["Red", "Yellow"];
let tour = null; // the guided first game (js/tutorial.js + shared js/coach.js)
const disc = (seat) => (seat === 0 ? 1 : 2);

/* ------------------------------------------------------------------ tabs */
let curTab = "play";
export function goTab(name, push = true) {
  if (!["play", "study", "table", "settings"].includes(name)) name = "play";
  curTab = name;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + name));
  $$("nav.tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (push && location.hash !== "#" + name) history.pushState({ tab: name }, "", "#" + name);
  if (name === "study") showStudy();
  if (name === "table") showTable();
  if (name === "settings") renderSettings();
  if (name === "play") refreshAnalysis();
}
$$("nav.tabs button").forEach((b) => (b.onclick = () => goTab(b.dataset.tab)));
window.addEventListener("popstate", () => {
  // Back with a sheet open closes the sheet and stays on this screen
  if ($("#overlay").classList.contains("show")) { closeSheet(); history.pushState({ tab: curTab }, "", "#" + curTab); return; }
  if (window.COACH && COACH.rulesOpen()) { COACH.closeRules(); history.pushState({ tab: curTab }, "", "#" + curTab); return; }
  if (joining) leaveOnline(false, true);
  goTab((location.hash || "#play").slice(1), false);
});
document.addEventListener("click", (e) => {
  const h = e.target.closest("[data-help]");
  if (h) { e.preventDefault(); e.stopPropagation(); const [t, b] = HELP[h.dataset.help] || ["Help", ""]; help(t, b); }
});

/* ------------------------------------------------------------------ play */
const analyst = new Analyst(21);
const bot = new BotClient(22);
setBot(botMove);

const P = {
  mode: "computer",     // computer | friends | online
  room: null, snap: null,
  human: 0, comp: 1,    // seats in computer mode
  level: S.level,
  gen: 0,               // bumps on every new game: late computer moves / analysis are dropped
  botGen: -1,           // the game number the computer is thinking for (a new game frees it)
  gameId: 0,            // one id per game, kept through Undo: the record counts each game once
  counted: 0,           // gameId whose result is already in the record
  resuming: false,      // true while a saved online room reconnects after a reload
  popMode: false,
  cols: null, pop: null, hint: false,
  animUntil: 0,
  saved: false,
  daily: false,         // this game is today's Daily game (no hints, no undo, counts once a day)
  options: null,
  onlineView: "home",   // home | lobby | joining (when mode online and not playing)
};

const root = $("#tab-play");
root.innerHTML = `
<div class="play-grid">
  <div class="play-main">
    <div class="tabletop tbl-surface tbl-wood-dark" id="ptable">
      <a class="hub" href="../" aria-label="All games"><img src="icon.svg" alt=""></a>
      <button type="button" class="pf-open c4-me" id="bMe" aria-label="My stats"></button>
      <div class="players" id="pl"></div>
      <div class="stage" id="pstage"><div class="board-host" id="pboard"></div></div>
      <div id="ponline" class="online-wrap" hidden></div>
      <div class="status" id="pstatus"></div>
      <div class="verdict" id="pverdict"></div>
    </div>
    <div class="actions" id="pactions">
      <button class="btn" id="bHint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>Hint</button>
      <button class="btn" id="bUndo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>Undo</button>
      <button class="btn" id="bPop" hidden>Pop</button>
      <button class="btn" id="bPower" hidden>Power</button>
      <button class="btn" id="bDraw" hidden>Draw</button>
      <button class="btn" id="bLeave" hidden>Leave</button>
      <button class="btn primary" id="bNew">New game</button>
    </div>
  </div>
  <aside class="side"><div class="ctrl" id="pctrl"></div><div class="side-body" id="pside"></div></aside>
</div>`;

FX.init({ game: "connect-four", accent: "#6ea8fe" });
defineSounds();
FX.onChange(() => settingsChanged("fx"));

/* ------------------------------------------------- player profile (My stats) */
Profile.init({
  game: "connect-four", levels: C4_LEVELS, achievements: C4_ACHIEVEMENTS, name: S.name, log: C4_LOG,
  modes: { help: { name: "Computer, with help" }, friends: { name: "2 players" }, online: { name: "Online" } },
  daily: { title: "Daily game", onPlay: () => startDaily() },
  onChange: (what) => { if (what === "match") { matchChanged(); return; } if (what === "me" || what === "import") { if (Profile.name && Profile.name !== S.name) { S.name = Profile.name; save(); } paintMe(); } },
});
seedFromHistory(Profile, S.history);
function paintMe() { $("#bMe").innerHTML = `${Profile.avatarSVG(Profile.avatar, 28)}<span>My stats</span>`; }
paintMe();
$("#bMe").onclick = () => Profile.openPanel();

/** Today's Daily game: the day's opening (same for everyone) against Strong, 7 × 6, you are Red. */
async function startDaily() {
  if (dailyOn()) { goTab("play"); toast("Your Daily game is on the table"); return; }
  if (Profile.daily.played()) { Profile.openPanel({ tab: "daily" }); return; }
  if (!(await (P.mode === "online" ? askLeave() : Profile.confirmQuit("g")))) return;
  if (P.mode === "online") { abandonDaily(); if (online) await online.leave(); Profile.abandon("online"); $("#ponline").hidden = true; $("#pstage").hidden = false; }
  abandonDaily(); // a game vs the computer you'd started counts as a loss
  const day = Profile.daily.date();
  const moves = dailyOpening(Profile.daily.rng(day));
  newLocalGame("computer", { level: "strong", daily: true, dailyDate: day, fresh: true, resume: {
    id: Date.now(), options: { size: "7x6", popout: false, first: 0, level: "strong" }, names: [S.name || "You", "Computer"], moves } });
  toast("Daily game: today's opening vs Strong");
}
/** A Daily game is on the table and not finished. */
function dailyOn() { return P.daily && P.mode === "computer" && !!(P.snap && P.snap.pub && !P.snap.pub.result); }
/** Leaving an unfinished Daily (new game, online, board size) counts it as lost, so it can't be retried.
 *  Any other game vs the computer left after your first disc counts as a loss too (not a guided game). */
function abandonDaily() {
  if (dailyOn()) {
    Profile.recordResult({ mode: "computer", level: "strong", won: false, daily: true, date: P.dailyDate, log: { abort: true, ...c4Details(P.snap.pub, P.human) } });
    P.daily = false;
    toast("Daily game left: counted as a loss");
    return;
  }
  const res = quitPending();
  if (!res) return;
  P.counted = P.gameId;
  Profile.recordResult({ ...res, log: { abort: true, ...c4Details(P.snap.pub, P.human) } });
  const k = recKey(P.level, P.snap.pub);
  const r = S.record[k] || { w: 0, d: 0, l: 0 };
  r.l++; S.record[k] = r; save();
  toast("Game left: counted as a loss");
}
/** The loss that leaving the game on the table now would record (null: leaving is free). */
/** A challenge game: no hints, undo or chips (the Daily has the same rule, and an online game against a friend). */
const strict = () => P.daily || (P.mode === "online" ? Profile.match.locked() : Profile.isChallenge());
const challengeOpen = () => { const g = Profile.openGame(); return !!(g && g.c); };
/** The local game on the table, for the log. Called again after a reload it carries on the same record. */
function logStart(fresh) {
  if (P.guided) { Profile.settle(false); return; }   // the guided game is never counted
  const o = P.options, comp = P.mode === "computer";
  Profile.begin({ key: P.gameId, mode: P.mode, level: comp ? P.level : null, players: 2, seat: comp ? ((o.first || 0) === P.human ? 1 : 2) : null, opp: comp ? [P.level] : null,
    variant: variantName(o), daily: P.daily, challenge: fresh && P.mode === "computer" ? undefined : false });
}
function variantName(o) { const v = variantOf(o); return (o.five ? "9 × 6" : String(o.size || "7x6").replace("x", " × ")) + (v ? ", " + VARIANT_NAMES[v] : ""); }
function quitPending() {
  if (P.mode !== "computer" || P.daily || P.counted === P.gameId || !P.snap || !P.snap.pub) return null;
  return quitResult({ mode: "computer", level: P.level, pub: P.snap.pub, you: P.human, helped: P.helped, guided: P.guided });
}

const board = new Board($("#pboard"), { onColumn: (c) => onColumn(c), ghost: (c) => ghostDisc(c) });
/** The disc a finger on column c would play (0: none — not your turn, a pop/bomb pick, or a full column). */
function ghostDisc(c) {
  const pub = P.snap && P.snap.pub;
  if (!pub || pub.result || !isMyTurn() || P.popMode || P.pwMode === "b" || P.resuming) return 0;
  if (pub.cells[c * pub.H + pub.H - 1]) return 0;
  return P.pwMode === "w" ? 3 : disc(pub.turn);
}
board.anim = boardAnim(S.anim);

function curOptions() {
  const v = variantOf(S);
  return { size: S.size, popout: v === "popout", ...(v === "five" ? { five: true } : v === "power" ? { power: true } : {}), level: P.level };
}
/** Record key "level:size" plus ":pop" / ":five" / ":power" for the rule set (o = options or a public view). */
function recKey(level, o) {
  const v = variantOf(o);
  return level + ":" + (o.five ? "9x6" : o.size) + (v === "popout" ? ":pop" : v ? ":" + v : "");
}
/** " · Pop Out" / " · Five in a row" / " · Power discs" (or nothing for the classic rules). */
function variantLabel(o) { const v = variantOf(o || {}); return v ? " · " + VARIANT_NAMES[v] : ""; }
/** Five / Power flags to keep with a saved or online game. */
function vFlags(o) { return { ...(o.five ? { five: true } : {}), ...(o.power ? { power: true } : {}) }; }

export function newLocalGame(mode = P.mode, opts = {}) {
  if (!opts.daily) abandonDaily();
  P.gen++;
  if (P.room && P.room.close && P.mode !== "online") P.room.close();
  const resume = opts.resume || null;
  P.mode = mode;
  P.level = opts.level || S.level;
  P.popMode = false; P.pwMode = ""; P.hint = false; P.cols = null; P.pop = null; P.saved = false;
  P.daily = !!opts.daily && mode === "computer";
  P.dailyDate = P.daily ? opts.dailyDate || today() : "";
  P.helped = !!opts.helped;   // solver chips, a hint or undo were used: counted, not rated
  P.guided = !!opts.guided && mode === "computer"; // the guided first game: never counted
  if (!P.guided && tour) tour.stop();
  P.gameId = resume ? resume.id : Date.now();
  let first = 0;
  if (resume) first = resume.options.first;
  else if (mode === "computer") {
    const st = opts.starts || S.starts;
    const youFirst = st === "you" ? true : st === "computer" ? false : S.nextStart === 0;
    if (st === "alternate") { S.nextStart = 1 - S.nextStart; save(); }
    first = youFirst ? P.human : P.comp;
  } else if (mode === "friends") {
    first = S.nextStart === 1 ? 1 : 0;
  }
  P.options = resume ? { ...resume.options, level: P.level } : { ...curOptions(), first };
  logStart(!!opts.fresh);
  let names = mode === "computer" ? [S.name || "You", "Computer"] : ["Red", "Yellow"];
  if (mode === "computer" && P.human === 1) names.reverse();
  if (resume && resume.names && resume.names.every((n) => n)) names = resume.names;
  P.room = createLocal({ game, seats: ["human", "human"], options: P.options, names });
  P.room.on("change", (s) => { if (!P.silent) render(s); });
  P.room.on("error", (e) => toast(e.message || String(e)));
  const [W, H] = sizeOf(P.options);
  const old = { cells: board.cells.slice(), W: board.W, H: board.H };
  P.fxPrev = null;
  board.build(W, H);
  if (!resume) release(board, old.cells, old.W, old.H);
  bot.warm(W, H);
  if (!resume) { P.room.start(); return; }
  P.silent = true;
  P.room.start();
  for (const m of resume.moves) P.room.act(actOf(m), m.s);
  P.silent = false;
  render(P.room.view(P.room.state.turn), { animate: false });
}

/** Keeps the unfinished local game in storage so a reload brings it back. */
function saveCurrent(pub) {
  if (P.mode === "online") return;
  const cur = pub && !pub.result && (pub.moves.length || challengeOpen())
    ? { mode: P.mode, id: P.gameId, level: P.level, options: { size: pub.size, popout: pub.popout, ...vFlags(pub), first: pub.first, level: P.level }, names: P.snap.seats.map((x) => x.name), moves: pub.moves, ...(P.daily ? { daily: P.dailyDate } : {}), ...(P.helped ? { helped: true } : {}), ...(P.guided ? { guided: true } : {}) }
    : null;
  if (JSON.stringify(cur) === JSON.stringify(S.current)) return;
  S.current = cur;
  save();
}

function replayTo(moves) {
  // Undo: rebuild the local room and replay the remaining moves without animation.
  const gen = ++P.gen;
  const opts = P.options;
  P.room.close && P.room.close();
  const names = P.snap.seats.map((s) => s.name);
  P.room = createLocal({ game, seats: ["human", "human"], options: opts, names });
  P.room.on("change", (s) => { if (!P.silent && gen === P.gen) render(s); });
  P.room.on("error", (e) => toast(e.message || String(e)));
  P.silent = true;
  P.room.start();
  for (const m of moves) P.room.act(actOf(m), m.s);
  P.silent = false;
  P.saved = false;
  P.popMode = false; P.pwMode = "";
  P.fxPrev = null;
  render(P.room.view(P.room.state.turn), { animate: false });
}

function mySeatNow() {
  const s = P.snap;
  if (!s) return -1;
  if (P.mode === "computer") return P.human;
  if (P.mode === "friends") return s.pub ? s.pub.turn : 0;
  return s.mySeat;
}
function isMyTurn() {
  const s = P.snap;
  if (!s || !s.pub || s.pub.result) return false;
  if (s.status && s.status !== "playing") return false;
  if (P.resuming) return false;
  if (P.mode === "online") return s.myTurn;
  if (P.mode === "computer") return s.pub.turn === P.human;
  return true;
}

function onColumn(c) {
  const s = P.snap;
  if (!s || !s.pub) return;
  if (s.pub.result) { refuse(null); toast("Game over. Tap New game."); return; }
  if (P.resuming) { toast("Reconnecting to your room…"); return; }
  if (!isMyTurn()) { refuse(null); toast(P.mode === "computer" ? "Wait for the computer." : "Not your turn."); return; }
  // two players on one phone: a double tap would also play the other player's disc
  const now = performance.now();
  if (P.mode === "friends" && now - (P.lastTap || 0) < 350) return;
  P.lastTap = now;
  const wait = P.animUntil - 120 - performance.now();
  if (wait > 0) {
    // the last disc is still falling: play this tap as soon as it lands
    const gen = P.gen, moves = s.pub.moves.length;
    clearTimeout(P.queued);
    P.queued = setTimeout(() => { if (gen === P.gen && P.snap && P.snap.pub.moves.length === moves) { P.lastTap = 0; onColumn(c); } }, wait + 10);
    return;
  }
  const seat = s.pub.turn;
  const { W, H, cells } = s.pub;
  let a;
  if (P.pwMode) {
    const k = P.pwMode;
    if (k === "b" && cells[c * H] !== 3 - disc(seat)) { refuse($("#pboard")); toast("The Bomb takes one of the other player's bottom discs."); return; }
    if (k !== "b" && cells[c * H + H - 1]) { refuse($("#pboard")); toast("That column is full."); return; }
    a = { c, w: k };
  } else if (P.popMode) {
    if (cells[c * H] !== disc(seat)) { refuse($("#pboard")); toast("Pop only your own bottom disc."); return; }
    a = { c, p: true };
  } else {
    if (cells[c * H + H - 1]) { refuse($("#pboard")); toast("That column is full."); return; }
    a = { c };
  }
  P.popMode = false; P.pwMode = "";
  act(a, seat);
}

async function act(a, seat) {
  P.hint = false;
  // A refused move is reported once, by the room's "error" event.
  if (P.mode === "online") await P.room.act(a);
  else P.room.act(a, seat);
}

function render(snap, { animate = true } = {}) {
  P.snap = snap;
  if (P.mode === "online" && snap.status !== "playing" && snap.status !== "finished") { renderOnline(snap); return; }
  $("#ponline").hidden = true; $("#pstage").hidden = false;
  const pub = snap.pub;
  if (!pub) return;
  if (board.W !== pub.W || board.H !== pub.H) { board.build(pub.W, pub.H); animate = false; }
  const fxPrev = P.fxPrev;
  P.fxPrev = pub;
  const ms = board.set(pub.cells, { animate: animate && S.anim });
  P.animUntil = performance.now() + ms;
  board.line(pub.result ? pub.result.line : null);
  const last = lastCell(pub);
  board.last(pub.result ? -1 : last);
  board.popMarks(P.popMode ? popCols(pub) : P.pwMode === "b" ? popCols(pub, true) : null);
  // matchId, not the room code: codes 10-99 come back, and a second game on one would not be counted
  if (P.mode === "online" && !pub.result && snap.mySeat >= 0 && snap.matchId) Profile.begin({ slot: "online", key: snap.matchId, mode: "online", players: 2, seat: (pub.first || 0) === snap.mySeat ? 1 : 2, variant: variantName(pub) });
  friendMatch(snap);
  renderPlayers(snap);
  renderStatus(snap);
  renderActions(snap);
  // sounds + effects for the move that just happened (online: the other player's moves too)
  const gen = P.gen;
  react(fxPrev, pub, {
    mode: P.mode, me: P.mode === "computer" ? P.human : P.mode === "online" ? snap.mySeat : -1,
    level: P.level, animMs: ms, board, status: $("#pstatus"), players: $$("#pl .pl"), alive: () => gen === P.gen,
  });
  board.setChips(null);
  P.cols = null; P.pop = null;
  if (!(pub.result && P.saved)) $("#pverdict").textContent = ""; // the end line stays when the other player leaves
  if (P.mode !== "online") saveCurrent(pub);
  if (pub.result) onFinished(snap);
  else {
    if (P.mode === "online") P.saved = false; // a new online game: its result gets saved when it ends
    maybeBot(snap, ms);
    refreshAnalysis();
    paintMatch();
  }
  renderSide();
  if (P.guided && window.COACH) COACH.update();
  // the disc just played came off its player's stacks
  const m = pub.moves[pub.moves.length - 1];
  if (animate && S.anim && fxPrev && m && !m.p && !m.d && pub.moves.length === fxPrev.moves.length + 1) {
    const near = nearSeat(snap);
    if (!m.w || m.w === "a") liftOff($$("#pl .pl")[m.s], disc(m.s), leftOf(pub, disc(m.s)), totalOf(pub), "c4:" + m.s, m.s === near ? "up" : "down");
  }
}

/** An online game between two people: signed-in friends keep a head-to-head record (Profile.match, shared kit).
 *  Both pages say how it ended; it counts when they agree. A computer in a seat = no result from this page.
 *  Plain 7 × 6 also moves the friend rating. */
function friendMatch(snap) {
  const pub = snap.pub;
  if (P.mode !== "online" || !snap.matchId || snap.mySeat < 0) return;
  if (snap.seats.every((x) => x.kind === "human")) {
    const v = variantName(pub), them = snap.seats[1 - snap.mySeat];
    P.friend = them.name;
    Profile.match.open({ id: snap.matchId, seat: snap.mySeat, v, std: v === "7 × 6", early: !pub.result && pub.moves.length < 5, away: !them.online });
    if (pub.result) Profile.match.finish(snap.matchId, pub.result.winner < 0 ? "d" : pub.result.winner === snap.mySeat ? "w" : "l");
  }
  if (online) online.noTakeover(Profile.match.live()); // no computer finishes a game that counts
}
/** "You 1–0 Sam · Rating 1220 (+20)" / "Waiting for Sam": next to Review once the game is over, or alone when Sam left. */
function paintMatch() {
  const line = P.mode === "online" ? Profile.match.line(P.friend || "") : "";
  let el = $("#pmatch");
  if (!el && line && !$("#pstage").hidden) { $("#pverdict").innerHTML = `<span id="pmatch"></span>`; el = $("#pmatch"); }
  if (el) el.textContent = line;
  const msg = $("#oMsg");
  if (msg && line && P.lastOnline && P.lastOnline.status === "closed") msg.textContent = "The room was closed. " + line;
}
/** The match began, ended or turned out not to be one: help goes away or comes back, the mark and the line follow. */
function matchChanged() {
  const s = P.snap;
  if (P.mode !== "online" || !s) return;
  if (online) online.noTakeover(Profile.match.live());
  if (s.pub && !s.pub.result && !$("#pstage").hidden) {
    renderStatus(s); renderActions(s);
    board.setChips(null); P.cols = null; P.pop = null; $("#pverdict").textContent = "";
    refreshAnalysis();
  }
  paintMatch();
}

/** The seat at the near edge of the table (yours). */
function nearSeat(snap) {
  if (P.mode === "computer") return P.human;
  if (P.mode === "online") return snap.mySeat >= 0 ? snap.mySeat : 0;
  return 0;
}

function lastCell(pub) {
  const m = pub.moves[pub.moves.length - 1];
  if (!m || m.p || m.d || m.w === "b") return -1;
  const { H, cells } = pub;
  for (let r = H - 1; r >= 0; r--) if (cells[m.c * H + r]) return m.c * H + r;
  return -1;
}
function popCols(pub, them = false) {
  const me = them ? 3 - disc(pub.turn) : disc(pub.turn), out = [];
  for (let c = 0; c < pub.W; c++) if (pub.cells[c * pub.H] === me) out.push(c);
  return out;
}

function renderPlayers(snap) {
  const pub = snap.pub;
  const rec = matchScore();
  const wide = matchMedia("(min-width: 900px)").matches;
  $("#pl").innerHTML = [0, 1].map((i) => {
    const seat = snap.seats[i] || {};
    let sub = COLOR[i];
    if (P.mode === "computer") sub = i === P.comp ? LEVEL_NAMES[P.level] : COLOR[i] + myElo();
    if (P.mode === "online") sub = seat.kind === "computer" ? "Computer" : seat.online ? (i === snap.mySeat ? "You" : "Online") : "Away";
    if (sub === (seat.name || COLOR[i])) sub = ""; // two players are named Red / Yellow: say the colour once
    const turn = !pub.result && pub.turn === i;
    const near = i === nearSeat(snap);
    return seatHTML({ v: disc(i), left: leftOf(pub, disc(i)), total: totalOf(pub), name: seat.name || COLOR[i], sub,
      score: rec ? (i === P.human ? rec.w : rec.l) : null, turn, near, h: wide ? (near ? 60 : 44) : near ? 46 : 32, seed: "c4:" + i });
  }).join("");
}

/** Discs a player holds: Five in a row's 12 starting discs in the outer columns aren't anyone's supply. */
function totalOf(pub) { return pub.five ? 21 : discsEach(pub.W, pub.H); }
function leftOf(pub, v) { return pub.five ? Math.max(0, 27 - countOf(pub.cells, v)) : discsLeft(pub.cells, v, pub.W, pub.H); }
function countOf(cells, v) { let n = 0; for (const x of cells) if (x === v) n++; return n; }

/** " · Elo 1238" on your plate once you have a rated game (local Elo vs the computer levels, My stats). */
function myElo() {
  try { const e = Profile.stats().elo; return e && e.games > 0 ? ` · Elo ${e.rating}` : ""; } catch (e) { return ""; }
}

function matchScore() {
  if (P.mode !== "computer") return null;
  const o = P.options || curOptions();
  return S.record[recKey(P.level, o)] || { w: 0, d: 0, l: 0 };
}

function renderStatus(snap) {
  const pub = snap.pub, el = $("#pstatus");
  el.className = "status";
  if (pub.result) {
    el.classList.add("over");
    const w = pub.result.winner;
    if (w < 0) { setTimeout(mark); el.textContent = pub.result.why === "repeat" ? "Draw: same position 3 times" : pub.result.why === "called" ? "Draw called" : "Draw: the board is full"; return; }
    const name = snap.seats[w] ? snap.seats[w].name : COLOR[w];
    if (P.mode === "computer") { el.classList.add(w === P.human ? "win" : "loss"); el.innerHTML = w === P.human ? "You win!" : "The computer wins"; }
    else if (P.mode === "online") { el.classList.add(w === snap.mySeat ? "win" : "loss"); el.innerHTML = `${discIcon(disc(w))} ${esc(name)} wins`; }
    else el.innerHTML = `${discIcon(disc(w))} ${esc(name)} wins!`;
    mark();
    return;
  }
  const t = pub.turn;
  const pickMsg = P.popMode ? ": pick a disc to pop" : P.pwMode === "b" ? ": pick a disc to bomb" : P.pwMode ? `: pick a column for the ${POWER_NAMES[P.pwMode]}` : "";
  if (P.resuming) el.innerHTML = `<span class="thinking">Reconnecting to your room</span>`;
  else if (P.mode === "computer") el.innerHTML = (t === P.human ? `${discIcon(disc(t))} Your turn${pickMsg}` : `<span class="thinking">Computer is thinking</span>`) + (P.daily ? " · Daily" : "");
  else if (P.mode === "online") el.innerHTML = snap.myTurn ? `${discIcon(disc(t))} Your turn${pickMsg}` : `${discIcon(disc(t))} <span class="thinking">${esc(snap.seats[t].name)} is playing</span>${snap.hostAway ? " · host offline" : ""}`;
  else el.innerHTML = `${discIcon(disc(t))} ${esc(snap.seats[t].name)}'s turn${pickMsg}`;
  mark();
  function mark() { const h = Profile.markHTML(P.mode === "online" ? "online" : "g"); if (h && !el.querySelector(".pf-mark")) el.insertAdjacentHTML("beforeend", " " + h); }
}

function renderActions(snap) {
  const pub = snap.pub;
  const online = P.mode === "online";
  $("#bUndo").hidden = online || strict();
  $("#bLeave").hidden = !online;
  $("#bHint").hidden = strict();
  $("#bUndo").disabled = !pub.moves.length || (P.mode === "computer" && !pub.moves.some((m) => m.s === P.human));
  const canPop = pub.popout && !pub.result && isMyTurn() && popCols(pub).length > 0;
  $("#bPop").hidden = !pub.popout;
  $("#bPop").disabled = !canPop;
  $("#bPop").classList.toggle("on", P.popMode);
  const pw = pub.power && pub.pw ? pub.pw[pub.turn] : null;
  $("#bPower").hidden = !pub.power;
  $("#bPower").disabled = !pw || !!pub.result || !isMyTurn() || !(pw.a || pw.b || pw.w);
  $("#bPower").classList.toggle("on", !!P.pwMode);
  $("#bPower").textContent = P.pwMode ? POWER_NAMES[P.pwMode] : "Power";
  const full = pub.cells.every((v) => v);
  $("#bDraw").hidden = !(pub.popout && full && !pub.result);
  $("#bNew").hidden = online && !pub.result;
  $("#bNew").textContent = online ? "New room" : "New game";
  $("#bHint").disabled = !!pub.result || !isMyTurn();
}

$("#bHint").onclick = () => {
  P.hint = true; P.helped = true; Profile.used("hint");
  const known = P.pop || (P.cols && P.cols.every((x) => !x || (x.cat !== null && x.cat !== undefined)));
  if (!known) { P.hintShown = -1; if (!P.cols && !P.pop) refreshAnalysis(true); toast("Thinking…", 900); return; }
  showHint();
};
function showHint(quiet = false) {
  const pub = P.snap.pub;
  const say = (t) => { if (!quiet) toast(t); };
  // the hint shows just the best column (all the chips stay a setting: Show the solver)
  const only = (chips, keep) => (S.showSolver ? chips : chips.map((ch, c) => (keep.includes(c) ? ch : null)));
  if (P.pop) {
    const { chips, best } = popChips(P.pop, pub.W);
    if (best && (best.p || best.w === "b")) { say(`Best: ${best.p ? "pop" : "Bomb"} column ${best.c + 1}`); board.popMarks([best.c]); }
    else if (best && best.w) { say(`Best: ${POWER_NAMES[best.w]} in column ${best.c + 1}`); board.setChips(only(chips, [])); board.popMarks([best.c]); }
    else if (best) { chips[best.c] = { ...chips[best.c], cls: (chips[best.c].cls || "") + " pick" }; board.setChips(only(chips, [best.c])); say(`Best: column ${best.c + 1}`); }
    if (best) $("#pverdict").innerHTML = verdictPop(best);
    return;
  }
  const b = bestLine(P.cols, count(pub.cells), pub.W, pub.H);
  if (!b) return;
  const chips = chipsFor(P.cols, count(pub.cells), pub.W, pub.H);
  for (const c of b.cols) if (chips[c]) chips[c].cls += " pick";
  board.setChips(only(chips, b.cols));
  $("#pverdict").innerHTML = verdictText(b);
  say(`Best: ${colList(b.cols)}${b.d ? (b.d.result === "win" ? `, win in ${b.d.turns}` : b.d.result === "loss" ? `, still lose in ${b.d.turns}` : ", draw") : ""}`);
}
$("#bUndo").onclick = () => {
  const pub = P.snap.pub;
  P.helped = true; Profile.used("undo");
  let moves = pub.moves.slice();
  if (P.mode === "computer") {
    // back to your previous turn
    while (moves.length && moves[moves.length - 1].s !== P.human) moves.pop();
    if (moves.length) moves.pop();
  } else moves.pop();
  replayTo(moves);
};
$("#bPop").onclick = () => { P.popMode = !P.popMode; render(P.snap, { animate: false }); };
// Power discs: pick one (or tap again to put it back), then tap a column
$("#bPower").onclick = () => {
  if (P.pwMode) { P.pwMode = ""; render(P.snap, { animate: false }); return; }
  const pub = P.snap.pub, pw = pub.pw[pub.turn];
  const opp = popCols(pub, true).length > 0;
  const rows = [["a", "Clears the column, lands on the bottom"], ["b", "Pops out a bottom disc of theirs"], ["w", "Grey disc: counts for nobody"]];
  sheet("", (el) => {
    el.innerHTML = `<h3>Power disc ${q("power")}</h3><div style="display:flex;flex-direction:column;gap:6px">${rows.map(([k, t]) =>
      `<button class="btn" data-k="${k}" style="justify-content:space-between" ${pw[k] && (k !== "b" || opp) ? "" : "disabled"}><b>${POWER_NAMES[k]}</b><span class="muted" style="font-size:13px">${pw[k] ? t : "used"}</span></button>`).join("")}</div>
      <div class="row end"><button class="btn" data-x>Cancel</button></div>`;
    el.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { closeSheet(); P.pwMode = b.dataset.k; render(P.snap, { animate: false }); }));
    el.querySelector("[data-x]").onclick = closeSheet;
  });
};
$("#bDraw").onclick = () => act({ draw: true }, P.snap.pub.turn);
$("#bNew").onclick = () => (P.mode === "online" ? leaveOnline(true) : newGameSheet());
$("#bLeave").onclick = () => leaveOnline(false);

function count(cells) { let n = 0; for (const v of cells) if (v) n++; return n; }

/* --------------------------------------------------------- the computer */
function maybeBot(snap, animMs) {
  if (P.mode !== "computer") return;
  const pub = snap.pub;
  if (pub.result || pub.turn !== P.comp || P.botGen === P.gen) return;
  const gen = P.gen;
  P.botGen = gen;
  const t0 = performance.now();
  bot.move(pub, P.comp, P.level).then((m) => {
    // Settings › Computer speed: the shortest time before its disc drops
    const min = { slow: 1100, normal: 450, fast: 120 }[S.speed] ?? 450;
    const wait = Math.max(0, Math.max(animMs + (S.speed === "fast" ? 40 : 150), min) - (performance.now() - t0));
    setTimeout(() => {
      if (P.botGen === gen) P.botGen = -1;
      if (gen !== P.gen || !P.room) return;
      const s = P.room.state;
      if (s.result || s.turn !== P.comp) return;
      P.room.act(m, P.comp);
    }, wait);
  }).catch((e) => { if (P.botGen === gen) P.botGen = -1; toast("Computer error: " + e.message); });
}

/* ----------------------------------------------------------- the solver */
function refreshAnalysis(force = false) {
  const s = P.snap;
  if (!s || !s.pub || s.pub.result || curTab !== "play") return;
  if (!isMyTurn() || strict()) { analyst.cancel(); return; }
  if (!S.showSolver && !force && !P.hint && !P.guided) return;
  const pub = s.pub;
  const gen = P.gen, moves = pub.moves.length;
  analyst.analyze({ cells: pub.cells, W: pub.W, H: pub.H, toMove: disc(pub.turn), firstDisc: disc(pub.first), popout: pub.popout, five: !!pub.five, power: !!pub.power, pw: pub.pw, depth: 5,
    weakBudget: 4e7, strongBudget: 8e6 }, (m) => {
    if (gen !== P.gen || !P.snap || P.snap.pub.moves.length !== moves) return;
    if (m.error) return;
    if (m.pop) { P.pop = m.pop; }
    else P.cols = m.cols;
    if (S.showSolver || P.guided) drawChips(); // a Hint alone shows just its column (showHint)
    // a hint needs only win / draw / lose for every column, not the exact distances
    const ready = m.done || (!m.pop && m.cols && m.cols.every((x) => !x || (x.cat !== null && x.cat !== undefined)));
    if (P.hint && ready) { showHint(P.hintShown === moves); P.hintShown = moves; }
  });
}
function drawChips() {
  const pub = P.snap.pub;
  P.helped = true; Profile.used("chips"); // the solver's answers were on screen during this game
  if (P.pop) {
    const { chips, best } = popChips(P.pop, pub.W);
    board.setChips(chips);
    $("#pverdict").innerHTML = best ? verdictPop(best) : "";
    return;
  }
  const n = count(pub.cells);
  board.setChips(chipsFor(P.cols, n, pub.W, pub.H));
  const b = bestLine(P.cols, n, pub.W, pub.H);
  $("#pverdict").innerHTML = b ? verdictText(b) : "";
}
function verdictText(b) {
  const cols = colList(b.cols);
  if (b.cat === 2) return `Best: <b>${cols}</b> · you can win${b.d ? ` on your ${ordinal(b.d.turns)} turn` : ""} ${q("chips")}`;
  if (b.cat === 1) return `Best: <b>${cols}</b> · a draw with best play ${q("chips")}`;
  return `Best: <b>${cols}</b> · lost with best play${b.d ? `, holds out ${b.d.turns} turns` : ""} ${q("chips")}`;
}
function verdictPop(best) {
  return `Best: <b>${best.p ? "pop" : best.w ? POWER_NAMES[best.w] + " in" : "drop in"} column ${best.c + 1}</b> ${q("popchips")}`;
}

/* ------------------------------------------------------------- finish */
function onFinished(snap) {
  analyst.cancel();
  if (P.saved || P.mode === "online" && !snap.pub) return;
  P.saved = true;
  const pub = snap.pub;
  const w = pub.result.winner;
  const firstTime = P.counted !== P.gameId;
  P.counted = P.gameId;
  if (P.mode === "computer" && firstTime && !P.guided) {
    const k = recKey(P.level, pub);
    const r = S.record[k] || { w: 0, d: 0, l: 0 };
    if (w < 0) r.d++; else if (w === P.human) r.w++; else r.l++;
    S.record[k] = r;
    renderPlayers(snap);
    if (w >= 0) {
      // the score counts up once the last disc has landed
      const sc = $$("#pl .pl")[w] && $$("#pl .pl")[w].querySelector(".sc");
      const to = w === P.human ? r.w : r.l, gen = P.gen;
      if (sc) { sc.textContent = to - 1; setTimeout(() => { if (gen === P.gen) scoreBump(sc, to - 1, to, w === P.human ? "var(--good)" : "var(--bad)"); }, Math.max(0, P.animUntil - performance.now()) + 80); }
    }
  }
  // an online game seen finished again after a reload is not counted a second time
  const onlineSeen = P.mode === "online" && seenOnline(snap);
  // the player profile (My stats): each game once
  let elo = null;
  if ((firstTime && P.mode !== "online" && !P.guided) || (P.mode === "online" && !onlineSeen)) {
    const you = P.mode === "computer" ? P.human : P.mode === "online" ? snap.mySeat : -1;
    const res = profileResult({ mode: P.mode, level: P.level, pub, you, daily: P.daily, helped: P.helped && !P.daily });
    res.log = you >= 0 ? c4Details(pub, you) : { players: 2, rounds: pub.moves.length };
    if (P.mode === "online") res.log.slot = "online";
    elo = Profile.recordResult(P.daily ? { ...res, date: P.dailyDate } : res).elo;
    // your plate shows the new Elo (just the caption: the score count-up keeps running)
    const sm = P.mode === "computer" && $$("#pl .pl")[P.human] && $$("#pl .pl")[P.human].querySelector(".nm small");
    if (sm) sm.textContent = COLOR[P.human] + myElo();
  }
  // two players: the loser starts the next game (after a draw, the other player starts)
  if (P.mode === "friends" && firstTime) S.nextStart = w >= 0 ? 1 - w : 1 - (pub.first || 0);
  if (!onlineSeen) {
    const id = P.mode === "online" ? Date.now() : P.gameId;
    S.history = S.history.filter((g) => g.id !== id);
    S.history.unshift({
      id, date: today(), mode: P.mode, level: P.mode === "computer" ? P.level : null,
      opts: { size: pub.size, popout: pub.popout, first: pub.first, ...vFlags(pub) }, names: snap.seats.map((s) => s.name),
      you: P.mode === "computer" ? P.human : P.mode === "online" ? snap.mySeat : -1,
      moves: pub.moves, winner: w, why: pub.result.why,
    });
    S.history = S.history.slice(0, 40);
    save();
  }
  const eloTxt = elo ? ` <span class="elo-ch" style="color:var(--${elo.change >= 0 ? "good" : "bad"})">Elo ${elo.change >= 0 ? "+" : "−"}${Math.abs(elo.change)}</span>` : "";
  // one tap to play the same setup again (vs the computer or a friend; online has its own New room)
  const again = P.mode !== "online" && !P.guided && !P.daily;
  $("#pverdict").innerHTML = `${again ? `<button class="btn small primary" id="bAgain">Play again</button> ` : ""}<button class="btn small" id="bReview">Review this game</button>${eloTxt}${P.mode === "online" ? ` <span id="pmatch"></span>` : ""}`;
  paintMatch();
  $("#bReview").onclick = () => { studyGame(S.history[0]); goTab("study"); };
  if (again) $("#bAgain").onclick = () => newLocalGame(P.mode, { level: P.level, fresh: true });
}

/** true if this finished online game was already counted on this device. */
function seenOnline(snap) {
  const old = (snap.code || "") + "|" + snap.pub.moves.map((m) => (m.d ? "d" : (m.p ? "p" : "") + m.c)).join(","); // written before build 23
  const key = snap.matchId || old;
  let last = null;
  try { last = localStorage.getItem("c4:onlineDone"); } catch (e) { /* blocked */ }
  if (last === key || last === old) return true;
  try { localStorage.setItem("c4:onlineDone", key); } catch (e) { /* blocked */ }
  return false;
}

/* --------------------------------------------------------- side panel */
function renderSide() {
  const el = $("#pside");
  const pub = P.snap && P.snap.pub;
  if (!pub) { el.innerHTML = ""; return; }
  const rec = matchScore();
  const list = pub.moves.map((m, i) => `<span class="mv">${discIcon(disc(m.s), 12)}${i + 1}. ${m.d ? "draw" : (m.p ? "pop " : m.w ? POWER_NAMES[m.w].toLowerCase() + " " : "") + (m.c + 1)}</span>`).join("");
  el.innerHTML = `
    <div class="panel"><h2>Game</h2>
      <div class="muted" style="font-size:13.5px">${esc(pub.size.replace("x", " × "))}${variantLabel(pub)} · ${P.mode === "computer" ? (P.daily ? "Daily game · " : "") + "vs computer (" + LEVEL_NAMES[P.level] + ")" : P.mode === "friends" ? "2 players, one device" : "online"}</div>
      ${rec ? `<div style="margin-top:6px;font-size:14px">Record: <b>${rec.w}</b> won · <b>${rec.d}</b> drawn · <b>${rec.l}</b> lost</div>` : ""}
    </div>
    <div class="panel"><h2>How to read the chips ${q("chips")}</h2>
      <div class="muted" style="font-size:13.5px">Above each column: what happens if you drop there and both sides then play perfectly. "Win in 5" = your winning disc is your 5th turn from now.</div>
    </div>
    <div class="panel" style="flex:1;min-height:120px;display:flex;flex-direction:column"><h2>Moves</h2><div class="moves">${list || '<span class="muted">No moves yet.</span>'}</div></div>`;
}

/* ------------------------------------------------------------ new game */
function dailyWord() {
  if (dailyOn()) return "In progress";
  const r = Profile.daily.result();
  return r ? { w: "Won", l: "Lost", d: "Drawn", p: "Played" }[r.r] + " · next one tomorrow" : "Not played";
}
export function newGameSheet() {
  let mode = P.mode === "online" ? "computer" : P.mode, level = S.level, starts = S.starts, size = S.size, rule = variantOf(S);
  const draw = (el) => {
    el.innerHTML = `
      <h3>New game</h3>
      <div class="field"><span class="label">Opponent</span>
        <div class="seg" id="ngMode">${[["computer", "Computer"], ["friends", "Friend"], ["online", "Online"], ["daily", "Daily"]].map(([k, t]) => `<button data-k="${k}" class="${mode === k ? "on" : ""}">${t}</button>`).join("")}</div></div>
      ${mode === "computer" ? `
      <div class="field"><span class="label">Level ${q("levels")}</span>
        <div class="seg" id="ngLevel">${LEVELS.map((k) => `<button data-k="${k}" class="${level === k ? "on" : ""}" style="font-size:12.5px">${LEVEL_NAMES[k]}</button>`).join("")}</div></div>
      <div class="field"><span class="label">Who starts</span>
        <div class="seg" id="ngStart">${[["you", "You"], ["computer", "Computer"], ["alternate", "Take turns"]].map(([k, t]) => `<button data-k="${k}" class="${starts === k ? "on" : ""}">${t}</button>`).join("")}</div></div>` : ""}
      ${mode === "friends" ? `<p>Pass the phone. Red and Yellow take turns; the loser of each game starts the next.</p>` : ""}
      ${mode === "online" ? `<p>Make a room and send the code, or join a friend's room.</p>` : ""}
      ${mode === "daily" ? `<p>Today's opening against Strong, the same for everyone. No hints or undo.</p>
      <div class="muted" style="font-size:13.5px">Today: <b style="color:var(--text)">${dailyWord()}</b> · streak <b style="color:var(--text)">${Profile.daily.streak().cur}</b></div>
      ${!dailyOn() && !Profile.daily.played() && quitPending() ? `<div style="font-size:13.5px;color:var(--warm)">The game on the table will count as a loss.</div>` : ""}`
      : `<div class="field"><span class="label">Board</span>
        <div class="seg" id="ngSize">${SIZE_LIST.map(([k, t]) => `<button data-k="${k}" class="${rule !== "five" && size === k ? "on" : ""}" ${rule === "five" ? "disabled" : ""}>${t}</button>`).join("")}</div></div>
      <div class="field"><span class="label">Rules ${q("variants")}</span>
        <div class="seg" id="ngRule">${RULE_LIST.map(([k, t]) => `<button data-k="${k}" class="${rule === k ? "on" : ""}">${t}</button>`).join("")}</div></div>
      ${dailyOn() ? `<div style="font-size:13.5px;color:var(--warm)">Your Daily game will count as a loss.</div>` : quitPending() ? `<div style="font-size:13.5px;color:var(--warm)">The game on the table will count as a loss.</div>` : ""}`}
      ${mode === "computer" || (mode === "daily" && !dailyOn() && !Profile.daily.played()) ? Profile.challengeHTML() : ""}
      <div class="row end"><button class="btn" data-x>Cancel</button><button class="btn primary" data-go ${mode === "daily" && Profile.daily.played() && !dailyOn() ? "disabled" : ""}>${mode === "online" ? "Continue" : mode === "daily" && dailyOn() ? "Back to it" : "Start"}</button></div>`;
    el.querySelectorAll("#ngMode button").forEach((b) => (b.onclick = () => { mode = b.dataset.k; draw(el); }));
    el.querySelectorAll("#ngLevel button").forEach((b) => (b.onclick = () => { level = b.dataset.k; draw(el); }));
    el.querySelectorAll("#ngStart button").forEach((b) => (b.onclick = () => { starts = b.dataset.k; draw(el); }));
    el.querySelectorAll("#ngSize button").forEach((b) => (b.onclick = () => { size = b.dataset.k; draw(el); }));
    el.querySelectorAll("#ngRule button").forEach((b) => (b.onclick = () => { rule = b.dataset.k; draw(el); }));
    el.querySelector("[data-x]").onclick = closeSheet;
    el.querySelector("[data-go]").onclick = async () => {
      if (mode !== "daily" && !(await Profile.confirmQuit())) return;
      closeSheet();
      if (mode !== "daily") { S.size = size; S.popout = rule === "popout"; S.five = rule === "five"; S.power = rule === "power"; save(); }
      if (mode === "online") { openOnline(); return; }
      if (mode === "daily") { startDaily(); return; }
      S.level = level; S.starts = starts; save();
      newLocalGame(mode, { level, starts, fresh: true });
    };
  };
  sheet("", draw);
}

/* -------------------------------------------------------------- online */
let online = null, joining = false; // joining: a friend's host has been asked for a seat and hasn't answered yet
function getOnline() {
  if (!online) {
    online = createOnline({ game, gameId: "connect-four", botDelayMs: 700 });
    online.on("change", (s) => { P.lastOnline = s; if (P.mode === "online") render(s); });
    online.on("error", (m) => toast(m));
  }
  return online;
}
async function loadMainThreadSolver(W, H) {
  // Computer seats in an online room run in the host's page (online.js calls game.bot directly).
  try {
    if (fitsWasm(W, H)) useFast(await makeFast(await (await fetch("js/solver.wasm")).arrayBuffer(), W, H, 20));
    if ((W === 7 && H === 6) || (W === 6 && H === 5)) useBook(decodeBook(new Uint8Array(await (await fetch(`data/book${W}x${H}.bin`)).arrayBuffer())), W, H);
  } catch (e) { /* computer falls back to look-ahead */ }
}
function openOnline() {
  abandonDaily(); Profile.match.close();
  Profile.abandon(); S.current = null; save(); // the local game is over: a reload must not bring it back
  P.gen++;
  if (P.room && P.mode !== "online" && P.room.close) P.room.close();
  P.mode = "online";
  P.room = getOnline();
  P.fxPrev = null;
  P.onlineView = "home";
  renderOnline({ status: "none" });
}
function renderOnline(snap) {
  if (snap.status === "closed") Profile.cancel("online"); // the host closed it: not your loss
  if (window.COACH) COACH.closeOffer(); // the first-visit card must not cover the online form or the room code
  $("#pstage").hidden = true;
  const box = $("#ponline");
  box.hidden = false;
  $("#pl").innerHTML = ""; $("#pstatus").textContent = ""; $("#pverdict").textContent = "";
  $$("#pactions .btn").forEach((b) => (b.hidden = true));
  const st = snap.status;
  if (st === "lobby") {
    const host = snap.isHost;
    box.innerHTML = `<div class="panel" style="display:flex;flex-direction:column;gap:10px">
      <div class="muted" style="text-align:center">Room code ${q("roomcode")}</div>
      <div class="code" id="code">${esc(snap.code)}</div>
      <button class="btn" id="oInvite">Invite</button>
      <div id="seats">${snap.seats.map((x, i) => `<div class="seat"><span>${discIcon(disc(i))} <span class="on-dot ${x.online ? "on" : ""}"></span>${esc(x.kind === "empty" ? "Open seat" : x.name)}${i === snap.mySeat ? " (you)" : ""}${x.isHost ? " · host" : ""}</span>
        ${host && i !== snap.mySeat ? `<button class="btn small" data-seat="${i}" data-kind="${x.kind === "computer" ? "empty" : "computer"}">${x.kind === "computer" ? "Open seat" : "Computer"}</button>` : `<span class="muted">${x.kind === "computer" ? "computer" : ""}</span>`}</div>`).join("")}</div>
      <div class="muted" style="font-size:13.5px">${esc(snap.options.five ? "9 × 6" : (snap.options.size || "7x6").replace("x", " × "))}${variantLabel(snap.options)} · ${snap.options.first === 1 ? "Yellow" : "Red"} starts</div>
      <div class="row">${host ? `<button class="btn primary grow" id="oStart">Start</button>` : `<span class="muted grow">Waiting for the host to start…</span>`}<button class="btn" id="oLeave">Leave</button></div></div>`;
    box.querySelectorAll("[data-seat]").forEach((b) => (b.onclick = () => online.setSeat(+b.dataset.seat, b.dataset.kind)));
    if (host) $("#oStart").onclick = async () => {
      const r = await online.start();
      if (!r.ok) toast(r.message);
    };
    $("#oInvite").onclick = (e) => shareInvite(snap, "Connect Four", e.currentTarget);
    $("#oLeave").onclick = () => leaveOnline(false);
    return;
  }
  const waiting = st === "joining";
  box.innerHTML = `<div class="panel" style="display:flex;flex-direction:column;gap:10px">
    <h2>Play online ${q("online")}</h2>
    <input type="text" id="oName" maxlength="20" placeholder="Your name" autocomplete="nickname" value="${esc(S.name)}">
    <button class="btn primary" id="oCreate">Create room</button>
    ${waiting ? "" : Profile.challengeHTML()}
    <div class="row"><input type="text" id="oCode" placeholder="Room code" autocapitalize="characters" style="text-transform:uppercase"><button class="btn" id="oJoin">Join</button></div>
    <div class="muted" style="font-size:13.5px;min-height:18px" id="oMsg">${waiting ? "Waiting for the host to let you in…" : st === "closed" ? "The room was closed." : ""}</div>
    <button class="btn" id="oBack">Back to the computer</button></div>`;
  const name = () => { const n = $("#oName").value.trim() || "Player"; S.name = n; save(); return n; };
  $("#oCreate").onclick = async () => {
    $("#oMsg").textContent = "Making a room…";
    const o = curOptions();
    const [W, H] = sizeOf(o);
    loadMainThreadSolver(W, H);
    const r = await online.createRoom({ name: name(), seats: ["human", "empty"], options: { size: o.size, popout: o.popout, ...vFlags(o), first: Math.random() < 0.5 ? 0 : 1, level: S.level } }); // random starter, like a real table (Tim 2026-11-25)
    if (!r.ok) $("#oMsg").textContent = r.message;
  };
  // codes are 5 letters/digits: drop spaces and dashes people paste, then limit the length
  $("#oCode").oninput = (e) => { const v = e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5); if (v !== e.target.value) e.target.value = v; };
  $("#oJoin").onclick = async () => {
    const code = $("#oCode").value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5);
    if (!code) { $("#oMsg").textContent = "Type the room code first."; return; }
    $("#oMsg").textContent = "Joining…";
    const inv = P.invite && P.invite.code === code ? P.invite : null;
    P.invite = null; // one try: a code typed by hand afterwards means whatever room has it now
    joining = true;
    const r = await online.joinRoom(code, name(), { made: inv ? inv.made : 0 });
    joining = false;
    if (r.ok || r.left) return; // left = Back while the host was still asked: the form is gone, or a new one
    $("#oMsg").textContent = r.message;
    if (inv) $("#oCode").value = "";
  };
  $("#oBack").onclick = () => leaveOnline(false, true);
  paintMatch();
}
// "Find players" (shared online.js): lists waiting rooms; a tap types the code and presses Join.
findPlayers({ online: () => getOnline(), code: "#oCode", join: "#oJoin", create: "#oCreate" });
/** The page was opened from a friend's invite link: into that room (or say why not). */
async function acceptInvite(inv, confirmed = false) {
  goTab("play");
  const s = P.mode === "online" ? P.lastOnline : null;
  if (s && s.code === inv.code && s.createdAt === inv.made) return; // already in it
  if (s && (s.status === "playing" || s.status === "lobby")) { toast("Leave this room first, then open the invite again."); return; }
  if (!confirmed && (dailyOn() || quitPending() || challengeOpen())) {
    sheet(`<h3>Join your friend's game</h3><p style="margin:0">${dailyOn() ? "Your Daily game" : "The game on the table"} will count as a loss.</p>
      <div class="row end"><button class="btn" data-x>Cancel</button><button class="btn primary" data-go>Join</button></div>`, (el) => {
      el.querySelector("[data-x]").onclick = closeSheet;
      el.querySelector("[data-go]").onclick = () => { closeSheet(); acceptInvite(inv, true); };
    });
    return;
  }
  if (s && online) await online.leave();
  openOnline();
  P.invite = inv;
  $("#oCode").value = inv.code;
  if (S.name) $("#oJoin").click();
  else { $("#oMsg").textContent = "Type your name, then tap Join."; $("#oName").focus({ preventScroll: true }); }
}
/** Leaving a game that is still going: "Leave this room?" (the other games' words). Resolves true at once when there
 *  is nothing to lose, or when the kit's own box asks (a rated or challenge game): never two boxes. */
function askLeave() {
  const s = P.lastOnline;
  if (!s || s.status !== "playing" || !s.pub || s.pub.result || Profile.match.leaving() || Profile.isChallenge("online")) return Profile.confirmQuit("online");
  return new Promise((done) => {
    sheet(`<h3>Leave this room?</h3><p style="margin:0">A computer takes your seat.</p>
      <div class="row end"><button class="btn" data-x>Cancel</button><button class="btn primary" data-go>Leave</button></div>`, (el) => {
      el.querySelector("[data-x]").onclick = closeSheet;
      el.querySelector("[data-go]").onclick = () => { closeSheet(); Profile.confirmQuit("online").then(done); };
    });
  });
}
async function leaveOnline(newRoom, toComputer) {
  if (!(await askLeave())) return;
  const gone = online && online.leave(); // up to 3 s with the host away
  if (!toComputer) await gone;          // from the form: back at once, or the form opened again meanwhile would close
  P.room = null; // the room is left: the next local game must not try to close it ("Only the host can do that.")
  Profile.abandon("online"); // nothing open any more = nothing happens
  Profile.match.close();
  if (newRoom) { openOnline(); return; }
  P.mode = "computer";
  $("#ponline").hidden = true; $("#pstage").hidden = false;
  newLocalGame("computer");
}

/* --------------------------------------------------------------- boot */
initStudy({ ordinal });
initTable();
const invite = readInvite();
const startTab = invite ? "play" : (location.hash || "#play").slice(1);
history.replaceState({ tab: startTab }, "", "#" + startTab);
let hadRoom = false;
try { hadRoom = !!JSON.parse(localStorage.getItem("online.connect-four") || "null"); } catch (e) {}
P.resuming = hadRoom;
if (S.current) newLocalGame(S.current.mode, { level: S.current.level, resume: S.current, helped: !!S.current.helped, guided: !!S.current.guided,
  daily: !!S.current.daily && !Profile.daily.played(S.current.daily), dailyDate: S.current.daily });
else newLocalGame("computer");
goTab(startTab, false);
getOnline().resume().then((back) => {
  P.resuming = false;
  let roomKept = false; try { roomKept = !!localStorage.getItem("online.connect-four"); } catch (e) {}
  Profile.settle(roomKept, "online");
  if (!back) { if (hadRoom && P.snap && P.snap.pub) render(P.snap, { animate: false }); return; }
  P.gen++;
  if (P.room && P.room.close && P.mode !== "online") P.room.close();
  P.mode = "online"; P.room = online; P.fxPrev = null;
  const s = P.lastOnline || { status: "none" };
  if (s.options) { const [W, H] = sizeOf(s.options); loadMainThreadSolver(W, H); }
  render(s);
}).catch(() => { P.resuming = false; if (P.snap && P.snap.pub) render(P.snap, { animate: false }); })
  .then(() => { if (invite) acceptInvite(invite); });

/* ---------------------------------------------- rules + guided first game */
function openRules() { if (window.COACH) { closeSheet(); COACH.rules({ ...tutRules(), onClose: Profile.backStep(() => COACH.closeRules()) }); } }
/** The guided first game: you (Red, first) against Beginner on 7 × 6, chips on, never counted. */
async function startGuided(confirmed = false) {
  if (!window.COACH || !tour) return;
  if (P.mode === "online" && !(await askLeave())) return;
  if (!confirmed && (dailyOn() || quitPending() || challengeOpen())) {
    sheet(`<h3>Guided game</h3><p style="margin:0">${dailyOn() ? "Your Daily game" : "The game on the table"} will count as a loss.</p>
      <div class="row end"><button class="btn" data-x>Cancel</button><button class="btn primary" data-go>Start</button></div>`, (el) => {
      el.querySelector("[data-x]").onclick = closeSheet;
      el.querySelector("[data-go]").onclick = () => { closeSheet(); startGuided(true); };
    });
    return;
  }
  if (P.mode === "online") { if (online) online.leave(); $("#ponline").hidden = true; $("#pstage").hidden = false; }
  tour.reset();
  newLocalGame("computer", { level: "beginner", starts: "you", guided: true, resume: {
    id: Date.now(), options: { size: "7x6", popout: false, first: 0, level: "beginner" }, names: [S.name || "You", "Computer"], moves: [] } });
  goTab("play");
  tour.start();
}
if (window.COACH) {
  tour = COACH.tour({
    id: "c4-first",
    steps: tutSteps({ pub: () => (P.guided && P.mode === "computer" && P.snap ? P.snap.pub : null), you: 0 }),
    pauseIf: () => curTab !== "play" || !P.guided || P.mode !== "computer" || $("#overlay").classList.contains("show") || !!(window.Profile && Profile.isOpen && Profile.isOpen()),
  });
  if (P.guided && P.snap && P.snap.pub && !P.snap.pub.result) tour.resume(); // carry on after a reload
  // offered once, to a new player only
  else if (!invite && !S.current && !S.history.length &&!Profile.stats().games && !tour.seen() && startTab === "play")
    COACH.offer({ id: "c4-first", title: "New to Connect Four?", text: "A guided first game against the Beginner computer, one step at a time.", yes: "Teach me", no: "No thanks", onYes: () => startGuided(), place: "auto", avoid: ["#bNew"] });
}
hooks.openRules = openRules;
hooks.startGuided = () => startGuided();

// Laptop: the board takes the whole table column; the status, verdict and buttons sit at the top
// of the side column. Phone: they go back on the table / under it. Same elements, just moved.
// Phone on its side: the buttons go onto the table under the other player's seat (CSS area "act").
const SIDEWAYS = matchMedia("(max-width: 899px) and (max-height: 500px) and (orientation: landscape)");
function placeControls(wide) {
  const ctrl = $("#pctrl"), main = $("#ptable").parentElement;
  if (wide) ctrl.append($("#pstatus"), $("#pverdict"), $("#pactions"));
  else { $("#ptable").append($("#pstatus"), $("#pverdict")); (SIDEWAYS.matches ? $("#ptable") : main).append($("#pactions")); }
}
placeControls(matchMedia("(min-width: 900px)").matches);
// laptop window dragged across the 900 px layout change: move the controls, redraw the seats at the new size
try { matchMedia("(min-width: 900px)").addEventListener("change", (e) => { placeControls(e.matches); if (P.snap && P.snap.pub && !$("#pstage").hidden) renderPlayers(P.snap); }); } catch (e) { /* old browser */ }
try { SIDEWAYS.addEventListener("change", () => placeControls(matchMedia("(min-width: 900px)").matches)); } catch (e) { /* old browser */ }

// home-screen app (shared _pwa kit): a new version reloads itself only at a quiet moment — no room, no
// sheet or panel open, not typing, the computer not thinking, and the game over / not started (or on Settings,
// where the unfinished game is saved and comes back after the reload)
if (window.PWA) window.PWA.safeToReload = () => {
  if (P.mode === "online" || P.resuming || $("#overlay").classList.contains("show")) return false;
  if (window.Profile && Profile.isOpen && Profile.isOpen()) return false;
  if (window.COACH && (COACH.rulesOpen() || (tour && tour.current && tour.current() >= 0 && P.guided))) return false;
  const a = document.activeElement;
  if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return false;
  if (P.botGen !== -1 || performance.now() < P.animUntil) return false;
  const pub = P.snap && P.snap.pub;
  return !pub || !!pub.result || !pub.moves.length || curTab === "settings";
};

// Laptop keyboard: 1–9 drops a disc in that column on the Play tab (same path as a tap)
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key) || curTab !== "play") return;
  const a = document.activeElement;
  if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
  if ($("#overlay").classList.contains("show") || (window.Profile && Profile.isOpen && Profile.isOpen()) || (window.COACH && COACH.rulesOpen())) return;
  const pub = P.snap && P.snap.pub;
  if (!pub || $("#pstage").hidden) return;
  const c = +e.key - 1;
  if (c >= pub.W) return;
  e.preventDefault();
  onColumn(c);
});

// The solver (.wasm), opening book (.bin) and puzzles are fetched later by script: index.html lists them in
// pwa.js's data-extra, so the game-pwa kit (1.3.0+) keeps them for offline play.

hooks.settingsChanged = settingsChanged;
function settingsChanged(what) {
  board.anim = boardAnim(S.anim);
  if (what === "board" && P.mode !== "online") {
    // a game that would count as a loss (or today's Daily) stays on the table; the new board comes with the next game
    if (dailyOn() || quitPending() || challengeOpen()) toast("The new board starts with your next game");
    else newLocalGame(P.mode === "friends" ? "friends" : "computer");
  }
  if (what === "solver" && P.snap && P.snap.pub && !P.snap.pub.result) { if (!S.showSolver) { board.setChips(null); $("#pverdict").textContent = ""; analyst.cancel(); } else refreshAnalysis(); }
}
export { P };
window.__c4 = { P }; // for headless checks (tools/pwa-check.mjs)
