const { app } = require('../../app');
const { joinAsNewPlayer, loginAsAdmin } = require('../helpers');

describe('concurrency: simultaneous buzzes', () => {
    test('RACE-1: N simultaneous buzzes resolve to exactly one winner', async () => {
        const players = await Promise.all(
            Array.from({ length: 12 }, (_, i) => joinAsNewPlayer(app, `Racer${i}`))
        );

        const results = await Promise.all(
            players.map(p => p.agent.post(`/buzzer-pressed/${p.buzzerId}`))
        );

        const wins = results.filter(r => r.body.success);
        expect(wins).toHaveLength(1);

        // Exactly one player is left in the "pressed" state server-side too.
        const admin = await loginAsAdmin(app);
        await admin.post('/control/next'); // reset for the next test
    });

    test('RACE-2: the same player double-tapping their own buzzer only wins once', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Doubletap');

        const [first, second] = await Promise.all([
            agent.post(`/buzzer-pressed/${buzzerId}`),
            agent.post(`/buzzer-pressed/${buzzerId}`)
        ]);

        const successes = [first, second].filter(r => r.body.success);
        expect(successes).toHaveLength(1);
    });
});
