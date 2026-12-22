const fs = require('fs');
const path = require('path');
const { app } = require('../../app');
const { loginAsPlayer, loginAsAdmin, joinAsNewPlayer } = require('../helpers');

describe('join-buzzer', () => {
    test('JOIN-1: creates a new player with a unique buzzer id, served from the single shared buzzer.html', async () => {
        const agent = await loginAsPlayer(app);
        const res = await agent.post('/join-buzzer').send({ name: 'Alice' });
        expect(res.status).toBe(200);
        expect(res.body.buzzer).toBe('/buzzer.html');
        expect(res.body.buzzerId).toMatch(/^buzzer\d+$/);
    });

    test('BUG-6 regression: resubmitting the join form on the same session reuses the existing player', async () => {
        const agent = await loginAsPlayer(app);
        const first = await agent.post('/join-buzzer').send({ name: 'Bob' });
        const second = await agent.post('/join-buzzer').send({ name: 'Bob' });

        // If this ever creates a second player, the buzzer id would differ.
        expect(second.body.buzzerId).toBe(first.body.buzzerId);
    });

    // Regression coverage for the "one file per player" bug: joining used to
    // write out a byte-identical copy of the buzzer template named after the
    // new player's buzzer id (e.g. public/buzzer7.html), even though nothing
    // in the file actually varied by id - the id was only ever read back out
    // of the URL client-side. Every player now shares public/buzzer.html and
    // resolves their identity from session cookies instead, so join-buzzer
    // must never touch the filesystem.
    test('JOIN-3: join-buzzer never writes a per-player buzzer HTML file', async () => {
        const { buzzerId } = await joinAsNewPlayer(app, 'Carol');
        const filePath = path.join(__dirname, '../../public', `${buzzerId}.html`);
        expect(fs.existsSync(filePath)).toBe(false);
    });

    test('JOIN-4: two different players are both served from the same buzzer.html URL', async () => {
        const dave = await joinAsNewPlayer(app, 'Dave');
        const eve = await joinAsNewPlayer(app, 'Eve');

        expect(dave.buzzerId).not.toBe(eve.buzzerId);

        const daveSession = await dave.agent.get('/check-session');
        const eveSession = await eve.agent.get('/check-session');
        expect(daveSession.body.buzzer).toBe('/buzzer.html');
        expect(eveSession.body.buzzer).toBe('/buzzer.html');
    });

    test('JOIN-5: check-session recovers an existing player from cookies', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Erin');
        const res = await agent.get('/check-session');
        expect(res.body).toMatchObject({ exists: true, buzzer: '/buzzer.html', buzzerId, name: 'Erin' });
    });

    test('JOIN-6: check-session returns exists:false once the player has been reset away', async () => {
        const { agent } = await joinAsNewPlayer(app, 'Frank');
        const admin = await loginAsAdmin(app);
        await admin.post('/control/reset-game');

        const res = await agent.get('/check-session');
        expect(res.body.exists).toBe(false);
    });

    test('RACE-5: two concurrent joins with the same requested name get distinct buzzer ids', async () => {
        const agentA = await loginAsPlayer(app);
        const agentB = await loginAsPlayer(app);

        const [resA, resB] = await Promise.all([
            agentA.post('/join-buzzer').send({ name: 'Twin' }),
            agentB.post('/join-buzzer').send({ name: 'Twin' })
        ]);

        expect(resA.body.buzzerId).not.toBe(resB.body.buzzerId);
    });
});
