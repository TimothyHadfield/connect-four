// Challenge games + game log, headless: node tests/challenge-ui.mjs <url> [shotDir]
import { check } from '../../_profile/tools/challenge-check.mjs';
const sheet = (p) => p.locator('#ngMode');
await check({
  game: 'connect-four', url: process.argv[2], out: process.argv[3],
  init: () => { try { if (!localStorage.getItem('coach:seen')) localStorage.setItem('coach:seen', '1'); } catch (e) {} },
  ready: async (p) => { const no = p.getByText('No thanks', { exact: true }); if (await no.isVisible().catch(() => false)) await no.click(); await p.waitForTimeout(200); },
  setup: async (p) => { if (!(await sheet(p).isVisible().catch(() => false))) { await p.click('#bNew'); await p.waitForTimeout(250); } await p.click('#ngLevel [data-k="beginner"]'); await p.click('#ngStart [data-k="you"]'); await p.waitForTimeout(400); },
  start: async (p) => { await p.click('[data-go]'); const q = p.locator('.pf-dlg [data-a="1"]'); if (await q.isVisible().catch(() => false)) await q.click(); },
  off: (p) => p.evaluate(() => document.querySelector('#bUndo').hidden && document.querySelector('#bHint').hidden),
  move: async (p) => { await p.evaluate(() => __c4.P.room.act({ c: 3 }, __c4.P.human)); await p.waitForTimeout(1200); },
  resume: () => {},
  leave: async (p) => { if (!(await sheet(p).isVisible().catch(() => false))) { await p.click('#bNew'); await p.waitForTimeout(250); } await p.click('[data-go]'); },
  lost: () => { const k = Object.keys(localStorage).find((x) => { try { return !!JSON.parse(localStorage[x]).current; } catch (e) { return false; } }); const s = JSON.parse(localStorage[k]); s.current = null; localStorage[k] = JSON.stringify(s); },
  finish: async (p) => { for (let i = 0; i < 80; i++) { const done = await p.evaluate(() => { const { P } = __c4, u = P.snap.pub; if (u.result) return true; if (u.turn === P.human) { const open = [3, 2, 4, 1, 5, 0, 6].filter((c) => !u.cells[c * u.H + u.H - 1]); P.room.act({ c: open[Math.floor(Math.random() * Math.min(3, open.length))] }, P.human); } return false; }); if (done) return; await p.waitForTimeout(250); } },
  need: ['n', 'f', 'k', 'l', 'v', 'o'], x: ['cen', 'thr', 'mw', 'mb', 'how'],
});
