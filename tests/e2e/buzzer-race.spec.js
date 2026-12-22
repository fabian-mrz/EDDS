// RACE-7 from the test plan: the regression test for the "multiple players saw
// the buzz confirmation" bug. Two real browser contexts join, then tap within
// the same tick. We record every class the #buzzerButton ever wears (not just
// its final state) so a confirmation that flashes for one frame and then
// self-corrects still fails the test - that flash is exactly what players saw.
//
// This runs against a live dev server (npm start), not the Jest suite - it
// needs a real browser and real network round-trips to reproduce the timing
// the bug depended on. Requires `npx playwright install chromium` once.

const { test, expect } = require('@playwright/test');

const { PLAYER_CREDS } = require('../helpers');

async function loginAndJoin(context, name) {
    const page = await context.newPage();

    await page.goto('/login.html');
    await page.fill('#username', PLAYER_CREDS.username);
    await page.fill('#password', PLAYER_CREDS.password);
    await page.click('#loginButton');

    await page.waitForURL('**/index.html');
    await page.fill('#name', name);
    await page.click('button:has-text("Join Game")');

    await page.waitForURL(/\/buzzer\.html/);

    // Record the full history of classes applied to the button, not just the
    // end state, so a one-frame false confirmation still shows up.
    await page.evaluate(() => {
        window.__classLog = [];
        const btn = document.getElementById('buzzerButton');
        window.__classLog.push(btn.className);
        new MutationObserver(() => window.__classLog.push(btn.className))
            .observe(btn, { attributes: true, attributeFilter: ['class'] });
    });

    return page;
}

test('only the actual winner ever shows the confirmed "waiting" state', async ({ browser }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();

    const pageA = await loginAndJoin(contextA, `PWA-${Date.now()}`);
    const pageB = await loginAndJoin(contextB, `PWB-${Date.now()}`);

    // Simulate a shaky connection for one of the two players, which is what
    // widened the false-confirmation window in the original bug.
    await pageB.route('**/buzzer-pressed/*', async route => {
        await new Promise(resolve => setTimeout(resolve, 400));
        await route.continue();
    });

    await Promise.all([
        pageA.click('#buzzerButton'),
        pageB.click('#buzzerButton')
    ]);

    // Let both round-trips and any WebSocket broadcasts fully settle.
    await pageA.waitForTimeout(1500);
    await pageB.waitForTimeout(1500);

    const [logA, logB] = await Promise.all([
        pageA.evaluate(() => window.__classLog),
        pageB.evaluate(() => window.__classLog)
    ]);

    const wonA = logA.some(c => c.includes('waiting'));
    const wonB = logB.some(c => c.includes('waiting'));

    // Exactly one of the two players ever wears the confirmed "waiting" class -
    // never both, not even momentarily.
    expect([wonA, wonB].filter(Boolean)).toHaveLength(1);

    await contextA.close();
    await contextB.close();
});
