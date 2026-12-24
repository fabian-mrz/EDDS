const { app } = require('../../app');
const { loginAsAdmin, loginAsPlayer, joinAsNewPlayer } = require('../helpers');

describe('player mode (admin-managed players)', () => {
    let admin;

    beforeEach(async () => {
        admin = await loginAsAdmin(app);
        await admin.post('/control/reset-game');
    });

    const add = name => admin.post('/control/players').send({ name });
    const names = async () => (await admin.get('/get-top3')).body.top3.map(p => p.name);

    test('MANAGED-1: the admin can add a player and buzz for them', async () => {
        const res = await add('  Oma  ');
        expect(res.status).toBe(201);
        expect(res.body.name).toBe('Oma');

        const press = await admin.post(`/buzzer-pressed/${res.body.buzzerId}`);
        expect(press.body.success).toBe(true);
    });

    test('MANAGED-2: a managed player locks out phone players, and vice versa after "wrong"', async () => {
        const managed = (await add('Opa')).body;
        const phone = await joinAsNewPlayer(app, 'Lena');

        await admin.post(`/buzzer-pressed/${managed.buzzerId}`);
        expect((await phone.agent.post(`/buzzer-pressed/${phone.buzzerId}`)).body.success).toBe(false);

        await admin.post('/control/wrong');
        expect((await phone.agent.post(`/buzzer-pressed/${phone.buzzerId}`)).body.success).toBe(true);
        expect((await admin.post(`/buzzer-pressed/${managed.buzzerId}`)).body.success).toBe(false);
    });

    test('MANAGED-3: invalid names are rejected', async () => {
        for (const name of ['', '   ', 'x'.repeat(31), undefined, 5]) {
            expect((await add(name)).status).toBe(400);
        }
    });

    test('MANAGED-4: removing a player never leads to a reused buzzer id', async () => {
        const a = (await add('A')).body;
        const b = (await add('B')).body;
        expect((await admin.delete(`/control/players/${a.buzzerId}`)).status).toBe(204);
        expect(await names()).toEqual(['B']);

        const c = (await add('C')).body;
        expect([a.buzzerId, b.buzzerId]).not.toContain(c.buzzerId);
    });

    test('MANAGED-5: a player who has buzzed cannot be removed until judged', async () => {
        const { buzzerId } = (await add('Pressed')).body;
        await admin.post(`/buzzer-pressed/${buzzerId}`);
        expect((await admin.delete(`/control/players/${buzzerId}`)).status).toBe(409);

        await admin.post('/control/wrong');
        expect((await admin.delete(`/control/players/${buzzerId}`)).status).toBe(204);
    });

    test('MANAGED-6: phone players cannot be removed through player mode', async () => {
        const { buzzerId } = await joinAsNewPlayer(app, 'Phone');
        expect((await admin.delete(`/control/players/${buzzerId}`)).status).toBe(404);
    });

    test('MANAGED-7: adding and removing is admin-only', async () => {
        const { buzzerId } = (await add('Safe')).body;
        const player = await loginAsPlayer(app);
        expect((await player.post('/control/players').send({ name: 'Nope' })).status).toBe(302);
        expect((await player.delete(`/control/players/${buzzerId}`)).status).toBe(302);
        expect(await names()).toEqual(['Safe']);
    });

    test('MANAGED-8: a player added while paused stays frozen until resume', async () => {
        await admin.post('/control/start-game');
        await admin.post('/control/pause-game');
        const { buzzerId } = (await add('Late')).body;
        expect((await admin.post(`/buzzer-pressed/${buzzerId}`)).body.success).toBe(false);

        await admin.post('/control/resume-game');
        expect((await admin.post(`/buzzer-pressed/${buzzerId}`)).body.success).toBe(true);

        // start-game finishes its first-song setup ~6s later; let it run out
        // before Jest tears the environment down (see control.test.js).
        await new Promise(resolve => setTimeout(resolve, 6300));
        await admin.post('/control/stop-game');
    });
});
