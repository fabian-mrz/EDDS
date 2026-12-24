const request = require('supertest');
const { app, buildStatusUpdatePayload } = require('../../app');
const { loginAsAdmin, loginAsPlayer } = require('../helpers');

describe('christmas mode', () => {
    const current = async () => (await request(app).get('/christmas-mode')).body.christmasMode;

    test('XMAS-1: off by default, readable without login (for the login page)', async () => {
        expect(await current()).toBe(false);
    });

    test('XMAS-2: the admin can switch it, it reaches the heartbeat and survives a game reset', async () => {
        const admin = await loginAsAdmin(app);
        expect((await admin.post('/control/christmas').send({ enabled: true })).body.christmasMode).toBe(true);
        await admin.post('/control/reset-game');
        expect(await current()).toBe(true);
        expect(buildStatusUpdatePayload().christmasMode).toBe(true);

        await admin.post('/control/christmas').send({ enabled: false });
        expect(await current()).toBe(false);
    });

    test('XMAS-3: players cannot switch it and non-boolean values are rejected', async () => {
        const player = await loginAsPlayer(app);
        expect((await player.post('/control/christmas').send({ enabled: true })).status).toBe(302);

        const admin = await loginAsAdmin(app);
        expect((await admin.post('/control/christmas').send({ enabled: 'yes' })).status).toBe(400);
        expect(await current()).toBe(false);
    });
});
