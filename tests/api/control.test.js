const { app } = require('../../app');
const { loginAsAdmin, joinAsNewPlayer } = require('../helpers');

// A "right" answer's full resolution takes ~500ms (scoring delay) + ~2000ms
// (the reveal delay inside getCurrentTrackInfo) before it finishes and clears
// buzzerPressed/roundResolving. Tests must wait this long, not just past the
// scoring delay, or the next test starts against a still-resolving round -
// and a shorter wait leaves a dangling timer that logs after this file's
// Jest environment has already torn down.
const RIGHT_ANSWER_RESOLUTION_MS = 2700;

// /control/start-game schedules its "first song" setup 4000ms out, which
// itself awaits getCurrentTrackInfo's internal 2000ms delay before calling
// jumpToRandomPosition - ~6000ms total. Same dangling-timer hazard as above:
// tests calling start-game must wait this long before finishing, or that
// chain fires after Jest has already torn the environment down.
const START_GAME_SETUP_MS = 6300;

describe('control routes', () => {
    // Keep this first: it depends on no players having joined yet in this test file.
    test('BUG-4 regression: GET /get-winner does not crash with no players', async () => {
        // /get-winner is admin-gated ahead of its handler (see app.js's
        // `app.get('/get-winner', requireAdmin)` registered earlier in the file).
        const admin = await loginAsAdmin(app);
        const res = await admin.get('/get-winner');
        expect(res.status).toBe(404);
        expect(res.body.error).toBeTruthy();
    });

    test('BUG-4 regression: POST /control/get-winner does not crash with no players', async () => {
        const admin = await loginAsAdmin(app);
        const res = await admin.post('/control/get-winner');
        expect(res.status).toBe(404);
    });

    test('CTRL-2: /control/right with nobody currently pressed does not error', async () => {
        const admin = await loginAsAdmin(app);
        const res = await admin.post('/control/right');
        expect(res.status).toBe(200);
    });

    test('CTRL-4: /control/wrong with nobody currently pressed does not error', async () => {
        const admin = await loginAsAdmin(app);
        const res = await admin.post('/control/wrong');
        expect(res.status).toBe(200);
    });

    test('CTRL-6: /update-score for an unknown name is rejected, not silently ignored', async () => {
        const admin = await loginAsAdmin(app);
        const res = await admin.post('/update-score').send({ name: 'NobodyHome', score: 5 });
        expect(res.status).toBe(400);
    });

    test('CTRL-1: a correct answer scores the pressed player once the delay elapses', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Grace');
        const press = await agent.post(`/buzzer-pressed/${buzzerId}`);
        expect(press.body.success).toBe(true);

        const admin = await loginAsAdmin(app);
        await admin.post('/control/right');

        await new Promise(resolve => setTimeout(resolve, RIGHT_ANSWER_RESOLUTION_MS));

        const top3 = await agent.get('/get-top3');
        const grace = top3.body.top3.find(p => p.name === 'Grace');
        expect(grace.score).toBe(1);
    });

    test('BUG-3 regression: double-clicking "Right" inside the scoring delay only scores once', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Heidi');
        const press = await agent.post(`/buzzer-pressed/${buzzerId}`);
        expect(press.body.success).toBe(true);

        const admin = await loginAsAdmin(app);
        const [first, second] = await Promise.all([
            admin.post('/control/right'),
            admin.post('/control/right')
        ]);
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);

        await new Promise(resolve => setTimeout(resolve, RIGHT_ANSWER_RESOLUTION_MS));

        const top3 = await agent.get('/get-top3');
        const heidi = top3.body.top3.find(p => p.name === 'Heidi');
        expect(heidi.score).toBe(1);
    });

    test('BUG-5 regression: "wrong" is ignored while a "right" answer is still resolving', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Ivan');
        await agent.post(`/buzzer-pressed/${buzzerId}`);

        const admin = await loginAsAdmin(app);
        await admin.post('/control/right'); // starts the 500ms resolution window
        const wrongRes = await admin.post('/control/wrong'); // a second admin clicking "wrong" mid-flight
        expect(wrongRes.status).toBe(200);

        await new Promise(resolve => setTimeout(resolve, RIGHT_ANSWER_RESOLUTION_MS));

        const top3 = await agent.get('/get-top3');
        const ivan = top3.body.top3.find(p => p.name === 'Ivan');
        expect(ivan.score).toBe(1); // the "right" outcome must win, not get clobbered by "wrong"
    });

    test('CTRL-7: pause-game is rejected while no game is running', async () => {
        const admin = await loginAsAdmin(app);
        // Make sure we start from a clean slate regardless of test order.
        await admin.post('/control/stop-game');

        const res = await admin.post('/control/pause-game');
        expect(res.status).toBe(409);
    });

    test('CTRL-8: pause-game freezes a player who could otherwise press, and resume-game restores it', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Judy');
        const admin = await loginAsAdmin(app);

        await admin.post('/control/start-game');
        await new Promise(resolve => setTimeout(resolve, START_GAME_SETUP_MS));

        const pauseRes = await admin.post('/control/pause-game');
        expect(pauseRes.status).toBe(200);

        const pressedWhilePaused = await agent.post(`/buzzer-pressed/${buzzerId}`);
        expect(pressedWhilePaused.body.success).toBe(false);

        const resumeRes = await admin.post('/control/resume-game');
        expect(resumeRes.status).toBe(200);

        const pressedAfterResume = await agent.post(`/buzzer-pressed/${buzzerId}`);
        expect(pressedAfterResume.body.success).toBe(true);

        await admin.post('/control/stop-game');
    });

    test('CTRL-9: resume-game is rejected when the game is not paused', async () => {
        const admin = await loginAsAdmin(app);
        await admin.post('/control/stop-game');
        await admin.post('/control/start-game');
        await new Promise(resolve => setTimeout(resolve, START_GAME_SETUP_MS));

        const res = await admin.post('/control/resume-game');
        expect(res.status).toBe(409);

        await admin.post('/control/stop-game');
    });

    test('CTRL-10: pause-game and resume-game are admin-only', async () => {
        const { agent } = await joinAsNewPlayer(app, 'Ken');

        const pauseRes = await agent.post('/control/pause-game');
        expect(pauseRes.status).toBe(302); // requireAdmin redirects non-admins to login

        const resumeRes = await agent.post('/control/resume-game');
        expect(resumeRes.status).toBe(302);
    });
});
