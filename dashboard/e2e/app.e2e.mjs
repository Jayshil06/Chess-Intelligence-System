// End-to-end check of the running app in the installed Chrome.
// Usage: start the API (it serves the built dashboard), then `npm run e2e`.
// E2E_URL picks the server (default http://127.0.0.1:8000); E2E_SCREENSHOTS saves screenshots to that folder.
import { chromium } from 'playwright-core';
const base = process.env.E2E_URL ?? 'http://127.0.0.1:8000', out = process.env.E2E_SCREENSHOTS;
const browser = await chromium.launch({ channel: 'chrome' });
// ignoreHTTPSErrors: lets the suite run against a local HTTPS proxy with a self-signed certificate
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], ignoreHTTPSErrors: true });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !page.url().includes('999999') && problems.push(`console ${page.url()} ${m.text()}`));
page.on('response', (r) => r.status() >= 500 && problems.push(`HTTP ${r.status()} ${r.url()}`));
const sq = (s) => page.locator(`[data-square="${s}"]`);
const plies = () => page.locator('.move-list .move:not(.placeholder)').count();
const waitPlies = (n) => page.waitForFunction((n) => document.querySelectorAll('.move-list .move:not(.placeholder)').length === n, n, { timeout: 15000 }).catch(() => {});
let step = '';
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${step}: ${what}`); if (!ok) problems.push(`${step}: ${what}`); };
const shot = (name) => out && page.screenshot({ path: `${out}/${name}.png` });

step = 'new game';
await page.goto(base + '/play');
await page.getByRole('button', { name: 'Black' }).click();
await shot('new_game_black');
await page.getByRole('button', { name: 'White' }).click();
await page.getByRole('button', { name: /Beginner/ }).click();
check(await page.getByRole('button', { name: /Beginner/ }).getAttribute('aria-pressed') === 'true', 'level 1 selected');
await page.getByRole('button', { name: 'Start game' }).click();
await page.waitForURL(/\/play\/\d+/);
await page.waitForSelector('.player-bar');
check(/Game vs Beginner · Chess Intelligence/.test(await page.title()), `title "${await page.title()}"`);
check(await page.locator('.player-bar').count() === 2, 'two player bars');
check(await page.locator('.player-bar.to-move').innerText().then((t) => t.includes('You')), 'player bar marks your turn');

step = 'click move';
await sq('e2').click(); await sq('e4').click();
await waitPlies(2);
check(await plies() === 2, 'engine replied after e4');

step = 'drag move';
{
  const a = await sq('g1').boundingBox(), b = await sq('f3').boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); await page.mouse.up();
}
await waitPlies(4);
check(await plies() === 4, `drag-and-drop Nf3 played and engine replied (${await plies()})`);

step = 'illegal move';
await sq('e1').click(); await sq('e3').click();
await page.waitForTimeout(400);
check(await plies() === 4, 'illegal king move ignored');

step = 'browse moves';
const liveFen = await page.evaluate(() => [...document.querySelectorAll('[data-piece]')].map((e) => e.id).sort().join());
await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(500);
check(await page.getByText('Viewing move 2 of 4').isVisible(), 'arrow keys step back to move 2');
check(await page.locator('[data-square="f3"] [data-piece]').count() === 0, 'board shows the earlier position');
await shot('browse_moves');
await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
await page.waitForTimeout(500);
const backFen = await page.evaluate(() => [...document.querySelectorAll('[data-piece]')].map((e) => e.id).sort().join());
check(backFen === liveFen && !(await page.getByText(/Viewing move/).count()), 'arrow right returns to live position');

step = 'hint';
await page.getByRole('button', { name: 'Hint' }).click();
await page.waitForTimeout(1500);
check(await page.evaluate(() => [...document.querySelectorAll('.board-wrap svg')].some((s) => !s.closest('[data-piece]'))), 'hint arrow drawn');

step = 'undo';
await page.getByRole('button', { name: 'Undo' }).click();
await waitPlies(2);
check(await plies() === 2, 'undo took back move and reply');

step = 'pgn copy';
await page.getByRole('button', { name: /PGN/ }).click();
await page.waitForTimeout(300);
check((await page.evaluate(() => navigator.clipboard.readText())).includes('1. e4'), 'PGN copied to clipboard');

step = 'sound toggle';
await page.getByRole('button', { name: 'Sound' }).click();
check(await page.evaluate(() => localStorage.getItem('chess-sound')) === 'off', 'sound muted and remembered');
await page.getByRole('button', { name: 'Sound' }).click();

step = 'resign';
await page.getByRole('button', { name: 'Resign' }).click();
check(await page.getByRole('button', { name: 'Confirm resign' }).isVisible(), 'resign asks for confirmation');
await page.waitForTimeout(300);
check(await plies() === 2 && /Your move/.test(await page.locator('.turn').innerText()), 'first click does not resign');
await page.getByRole('button', { name: 'Confirm resign' }).click();
await page.waitForSelector('.result-dialog', { timeout: 5000 }).catch(() => {});
check((await page.locator('#result-title').innerText().catch(() => '')) === 'Engine won', 'result dialog: Engine won');
await shot('resigned_dialog');
await page.keyboard.press('Escape');
check(await page.locator('.result-dialog').count() === 0, 'Escape closes the dialog');
const gameUrl = page.url();

step = 'reload keeps game';
await page.reload(); await page.waitForTimeout(800);
check(await plies() === 2 && /resigned/i.test(await page.locator('.turn').innerText()), 'game state after reload');

step = 'promotion';
await page.goto(base + '/analysis?fen=' + encodeURIComponent('7k/P7/8/8/8/8/6PP/6K1 w - - 0 1'));
await page.waitForTimeout(500);
await sq('a7').click(); await sq('a8').click();
await page.waitForTimeout(300);
check(await page.getByRole('dialog', { name: /promotion/i }).isVisible(), 'promotion picker shown');
await page.getByRole('button', { name: 'Queen' }).click();
await page.waitForTimeout(300);
check((await page.locator('.move-list').innerText()).includes('a8=Q'), 'promoted to queen');

step = 'analysis';
await page.waitForSelector('.analysis-result .score', { timeout: 10000 }).catch(() => {});
check(await page.locator('.analysis-result .score').count() === 1, 'auto analysis shows a score');
await shot('analysis');
await page.locator('input[placeholder^="rnbqkbnr"]').fill('not a fen');
await page.getByRole('button', { name: 'Load' }).click();
check(await page.locator('.error').isVisible(), 'invalid FEN error shown');
await page.locator('input[placeholder^="rnbqkbnr"]').fill('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
await page.getByRole('button', { name: 'Load' }).click();
await page.waitForSelector('.analysis-result .score', { timeout: 10000 }).catch(() => {});
check((await page.locator('.analysis-result').innerText()).includes('Rd8'), 'mate in one found: Rd8');

step = 'play from here + win';
await page.getByRole('button', { name: 'Play from here' }).click();
await page.waitForURL(/\/play\/\d+/);
await sq('d1').click(); await sq('d8').click();
await page.waitForSelector('.result-dialog', { timeout: 5000 }).catch(() => {});
check((await page.locator('#result-title').innerText().catch(() => '')) === 'You won!', 'result dialog: You won!');
check(/checkmate.*you win/i.test(await page.locator('.turn').innerText()), 'status shows checkmate win');
await shot('won_dialog');
const mateUrl = page.url();
await page.getByRole('button', { name: 'Rematch' }).click();
await page.waitForURL((u) => /\/play\/\d+$/.test(u.pathname) && u.href !== mateUrl);
await page.waitForFunction(() => /Your move/.test(document.querySelector('.turn')?.textContent ?? ''));
check((await page.locator('[data-square="d1"] [data-piece]').count()) === 1, 'rematch starts from the same position');

step = 'captures';
await page.goto(base + '/analysis?fen=' + encodeURIComponent('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'));
await page.getByRole('button', { name: 'Play from here' }).click();
await page.waitForURL(/\/play\/\d+/);
await sq('e4').click(); await sq('d5').click();
await waitPlies(2);
const bottom = await page.locator('.player-bar').last().locator('.captured').getAttribute('aria-label');
check(bottom === 'Captured pawn' || (await page.locator('.player-bar .captured').first().getAttribute('aria-label')).startsWith('Captured'), `captured pieces shown (${bottom})`);
await shot('captures');

step = 'games replay';
await page.goto(base + '/games');
await page.waitForTimeout(500);
check(/Games · /.test(await page.title()), 'games title');
const lost = page.locator('.game-list button', { hasText: 'Lost' }).first();
check(await page.locator('.result.win').count() >= 1 && await page.locator('.result.loss').count() >= 1, 'win/loss badges');
await lost.click();
await page.waitForTimeout(400);
await page.keyboard.press('ArrowLeft');
check((await page.locator('.ply-counter').innerText()).trim() === '1 / 2', `arrow key steps back (${(await page.locator('.ply-counter').innerText()).trim()})`);
const dl = await page.locator('a[download]').getAttribute('href');
check((await (await page.request.get(base + dl)).text()).includes('[Result "0-1"]'), 'PGN download link works');
await shot('games');

step = 'missing game';
await page.goto(base + '/play/999999'); await page.waitForTimeout(500);
check((await page.locator('.error').innerText()).includes('not found'), 'unknown game shows error');

step = 'swagger';
await page.goto(base + '/docs'); await page.waitForSelector('.opblock', { timeout: 15000 }).catch(() => {});
check(await page.locator('.opblock-tag').count() === 3, `swagger shows 3 tags (${await page.locator('.opblock-tag').count()})`);
await shot('swagger');

step = 'mobile';
const m = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ignoreHTTPSErrors: true });
await m.goto(base + '/play');
const navRows = await m.evaluate(() => new Set([...document.querySelectorAll('nav a')].map((a) => a.getBoundingClientRect().top)).size);
check(navRows === 1, `nav on one row (${navRows})`);
await m.getByRole('button', { name: 'Start game' }).tap();
await m.waitForURL(/\/play\/\d+/);
await m.locator('[data-square="d2"]').tap(); await m.locator('[data-square="d4"]').tap();
await m.waitForTimeout(2000);
check(await m.locator('.move-list .move:not(.placeholder)').count() === 2, 'tap-to-move on mobile');
check(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
if (out) await m.screenshot({ path: `${out}/mobile_play.png`, fullPage: true });

console.log(problems.length ? `\nPROBLEMS:\n${problems.join('\n')}` : '\nALL GOOD');
await browser.close();
process.exitCode = problems.length ? 1 : 0;
