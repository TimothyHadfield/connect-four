// New-user bugs, 2026-12-30. WebKit at 393 x 659 (Safari's engine); this folder is served on a random port.
//   node tests/newuser-ui.mjs [--online] [--shots dir] [--wide]
// Back: with a sheet open on the first screen, the phone's Back closes it and the site stays.
// --online: two guests in one real room (Firebase): Leave asks first, no "Only the host can do that.", and the
//           winner's name stays the same after they leave. The room is closed at the end.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pw = createRequire(join(homedir(), ".claude/tools/") + "x.js")("playwright");
const args = process.argv.slice(2);
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/start.html") { res.writeHead(200, { "content-type": "text/html" }); res.end("<title>before</title>"); return; }
  if (p.endsWith("/")) p += "index.html";
  try { const b = await readFile(join(ROOT, p)); res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" }); res.end(b); } catch (e) { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = "http://127.0.0.1:" + server.address().port + "/";
const wide = args.includes("--wide");
const view = wide ? { width: 1440, height: 900 } : { width: 393, height: 659 };
const br = await pw[wide ? "chromium" : "webkit"].launch();
let bad = 0;
const check = async (name, f) => { try { await f(); console.log("PASS " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const errs = [];
const open = async () => {
  const c = await br.newContext({ viewport: view, hasTouch: !wide, isMobile: !wide, serviceWorkers: "block" });
  await c.addInitScript(() => {
    window.__toasts = [];
    addEventListener("DOMContentLoaded", () => { const t = document.querySelector("#toast"); if (t) new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true }); });
  });
  const p = await c.newPage();
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "start.html"); await p.goto(BASE);
  await p.waitForSelector("#pboard svg"); await p.waitForTimeout(500);
  const no = await p.$(".coach-offer button:has-text('No thanks')"); if (no) await no.click();
  return p;
};
const shot = async (p, n) => { if (shots) await p.screenshot({ path: `${shots}/c4-${wide ? "wide-" : ""}${n}.png` }); };
const back = async (p) => { await p.waitForTimeout(150); await p.evaluate(() => history.back()).catch(() => {}); await p.waitForTimeout(500); };
const here = (p) => new URL(p.url()).pathname === "/";
const shown = (p) => p.evaluate(() => document.querySelector("#overlay").classList.contains("show"));

const p = await open();
await check("Back with the New game sheet open closes it and stays", async () => {
  await p.click("#bNew"); await back(p);
  assert.ok(here(p), "left the site: " + p.url()); assert.equal(await shown(p), false);
});
if (!here(p)) { await p.goto(BASE); await p.waitForSelector("#pboard svg"); }
await check("Back with a ? open inside the sheet goes back to the sheet, then closes it", async () => {
  await p.click("#bNew"); await p.click("#overlay [data-help=levels]"); await back(p);
  assert.ok(here(p) && (await p.$("#ngMode")), "sheet gone"); await back(p);
  assert.ok(here(p)); assert.equal(await shown(p), false);
});
if (!here(p)) { await p.goto(BASE); await p.waitForSelector("#pboard svg"); }
await check("after Cancel, one Back leaves (no dead step)", async () => {
  await p.click("#bNew"); await p.click("#overlay [data-x]"); await back(p);
  assert.ok(p.url().endsWith("start.html"), p.url());
});

if (args.includes("--online")) {
  const [A, B] = [await open(), await open()];
  const online = async (x, name) => { await x.click("#bNew"); await x.click("#ngMode [data-k=online]"); await x.click("[data-go]"); await x.fill("#oName", name); };
  const status = (x) => x.evaluate(() => document.querySelector("#pstatus").textContent.trim());
  const hostMsg = (x) => x.evaluate(() => window.__toasts.filter((t) => /Only the host/.test(t)).length);
  const room = async () => {
    await online(A, "TestAnna"); await online(B, "TestBen");
    await A.click("#oCreate"); await A.waitForSelector("#code", { timeout: 30000 });
    await B.fill("#oCode", (await A.textContent("#code")).trim()); await B.click("#oJoin");
    await A.waitForFunction(() => /TestBen/.test(document.querySelector("#seats").textContent), null, { timeout: 30000 });
    await A.click("#oStart");
    for (const x of [A, B]) await x.waitForFunction(() => window.__c4.P.snap && window.__c4.P.snap.status === "playing" && !document.querySelector("#pstage").hidden, null, { timeout: 30000 });
  };
  const drop = async (x, c) => { await x.waitForFunction(() => /Your turn/.test(document.querySelector("#pstatus").textContent), null, { timeout: 30000 }); await x.waitForTimeout(700); await x.click(`#pboard .hit[data-col='${c}']`); };
  await room();
  // Ben (the guest) wins with a tower on column 1; Anna spreads out
  let ben = 0, anna = 0;
  const first = await A.evaluate(() => window.__c4.P.snap.pub.first);
  const annaCols = [1, 2, 4, 5];
  for (let i = 0; ben < 4; i++) { if ((i + first) % 2) { await drop(B, 0); ben++; } else await drop(A, annaCols[anna++]); if (i === 2) {
    await check("Leave in a running game asks first; Back and Cancel keep the game", async () => {
      await B.click("#bLeave"); await B.waitForTimeout(400); await shot(B, "leavebox");
      assert.match(await B.textContent("#overlay"), /Leave this room\?\s*A computer takes your seat\./);
      await back(B); assert.ok(here(B)); assert.equal(await shown(B), false);
      await B.click("#bLeave"); await B.click("#overlay [data-x]");
      assert.equal(await B.evaluate(() => window.__c4.P.mode), "online");
    });
    if (await B.evaluate(() => window.__c4.P.mode) !== "online") { ben = 9; } // old code: the guest is already out
  } }
  if (ben < 9) {
    await A.waitForFunction(() => /TestBen wins/.test(document.querySelector("#pstatus").textContent), null, { timeout: 30000 });
    await check("the winner leaves after the end: no question, no host message, and the loser still reads TestBen wins", async () => {
      await B.waitForTimeout(1500); await B.click("#bLeave"); await B.waitForFunction(() => window.__c4.P.mode === "computer", null, { timeout: 15000 });
      await A.waitForFunction(() => !window.__c4.P.snap.seats[1].online || window.__c4.P.snap.seats[1].kind === "computer", null, { timeout: 30000 });
      await A.waitForTimeout(500); await shot(A, "winner-left");
      assert.equal(await status(A), "TestBen wins"); assert.equal(await hostMsg(B), 0, "Only the host can do that.");
    });
  }
  await check("the host leaves: no host message", async () => {
    await A.click("#bLeave"); await A.waitForTimeout(400); if (await shown(A)) await A.click("#overlay [data-go]");
    await A.waitForFunction(() => window.__c4.P.mode === "computer", null, { timeout: 15000 }); await A.waitForTimeout(800);
    assert.equal(await hostMsg(A), 0, "Only the host can do that."); await shot(A, "after-leave");
  });
  await check("Leave confirmed in the middle: out of the room, and a new room opens from there", async () => {
    await room(); const C = first ? B : A; await drop((await A.evaluate(() => window.__c4.P.snap.pub.first)) ? B : A, 3);
    await B.click("#bLeave"); await B.click("#overlay [data-go]");
    await B.waitForFunction(() => window.__c4.P.mode === "computer", null, { timeout: 15000 });
    await A.waitForFunction(() => window.__c4.P.snap.seats[1].name === "TestBen (computer)", null, { timeout: 30000 });
    assert.equal(await hostMsg(B), 0); assert.ok(C);
  });
  // close the room
  await A.click("#bLeave"); await A.waitForTimeout(300); if (await shown(A)) await A.click("#overlay [data-go]");
  await A.waitForFunction(() => window.__c4.P.mode === "computer", null, { timeout: 15000 }).catch(() => {});
}
await check("no page errors", async () => assert.deepEqual(errs, []));
await br.close(); server.close();
console.log(bad ? bad + " FAILED" : "all passed");
process.exit(bad ? 1 : 0);
