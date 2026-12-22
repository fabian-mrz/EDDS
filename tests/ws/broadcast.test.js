const WebSocket = require('ws');
const { app, server } = require('../../app');
const { loginAsPlayer, loginAsAdmin } = require('../helpers');

let port;
let openSockets = [];

beforeAll(async () => {
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
});

afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
});

beforeEach(async () => {
    // Force a clean slate: buzzerPressed/roundResolving only clear ~2.5s after a
    // previous test's "right" answer (see the reveal delay in getCurrentTrackInfo).
    const admin = await loginAsAdmin(app);
    await admin.post('/control/next');
});

afterEach(() => {
    // Close whatever sockets a test opened even if it failed mid-assertion -
    // an open socket left dangling here is what makes server.close() hang in afterAll.
    openSockets.forEach(ws => ws.close());
    openSockets = [];
});

function connect() {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
        openSockets.push(ws);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    });
}

function nextMessage(ws, predicate, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.removeListener('message', onMessage);
            reject(new Error('Timed out waiting for a matching WebSocket message'));
        }, timeoutMs);

        function onMessage(raw) {
            const data = JSON.parse(raw.toString());
            if (!predicate || predicate(data)) {
                clearTimeout(timer);
                ws.removeListener('message', onMessage);
                resolve(data);
            }
        }
        ws.on('message', onMessage);
    });
}

describe('WebSocket broadcasts', () => {
    test('WS-1/WS-2: a winning buzz fans out buzzer-pressed with the winner id to every connected client', async () => {
        const player = await loginAsPlayer(app);
        const join = await player.post('/join-buzzer').send({ name: 'Watcher' });
        const buzzerId = join.body.buzzerId;

        const observers = await Promise.all([connect(), connect(), connect()]);

        const [msgA, msgB, msgC] = await Promise.all([
            nextMessage(observers[0], d => d.type === 'buzzer-pressed'),
            nextMessage(observers[1], d => d.type === 'buzzer-pressed'),
            nextMessage(observers[2], d => d.type === 'buzzer-pressed'),
            player.post(`/buzzer-pressed/${buzzerId}`)
        ]);

        for (const msg of [msgA, msgB, msgC]) {
            expect(msg.buzzer).toBe(buzzerId);
            expect(msg.pressed).toBe('pressed');
        }
    });

    test('WS-3: a socket closed just before a broadcast does not break delivery to the others', async () => {
        const player = await loginAsPlayer(app);
        const join = await player.post('/join-buzzer').send({ name: 'Watcher2' });
        const buzzerId = join.body.buzzerId;

        const doomed = await connect();
        const survivor = await connect();
        doomed.close();
        // Give the close a moment to register server-side before broadcasting.
        await new Promise(resolve => setTimeout(resolve, 100));

        const [msg] = await Promise.all([
            nextMessage(survivor, d => d.type === 'buzzer-pressed'),
            player.post(`/buzzer-pressed/${buzzerId}`)
        ]);

        expect(msg.buzzer).toBe(buzzerId);
    });
});
