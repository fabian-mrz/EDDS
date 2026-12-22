// Regression test for the 5s heartbeat (status-update): it now carries
// enough state (currentTrack + each player's `pressed` flag) for a
// reconnecting client to self-heal its song-name/who-buzzed display instead
// of waiting on a one-off event it may have missed.
const { app, buildStatusUpdatePayload } = require('../../app');
const { loginAsAdmin, joinAsNewPlayer } = require('../helpers');

beforeEach(async () => {
    const admin = await loginAsAdmin(app);
    await admin.post('/control/next'); // clean slate, same as tests/ws/broadcast.test.js
});

describe('heartbeat payload', () => {
    // The live 5s interval that broadcasts this only runs when app.js is the
    // actual server process (see the require.main guard next to it) - not
    // under Jest, by design, so this exercises the exact payload-building
    // function that interval calls rather than waiting on a timer that
    // deliberately doesn't exist here.
    test('status-update includes currentTrack and each player\'s pressed flag, so a reconnecting client can self-heal', async () => {
        const { agent, buzzerId } = await joinAsNewPlayer(app, 'Heartbeater');
        await agent.post(`/buzzer-pressed/${buzzerId}`);

        const status = buildStatusUpdatePayload();
        expect(status).toHaveProperty('currentTrack');
        const me = status.players.find(p => p.buzzer === buzzerId);
        expect(me).toBeTruthy();
        expect(me.pressed).toBe(true);

        const admin = await loginAsAdmin(app);
        await admin.post('/control/next');
    });
});
