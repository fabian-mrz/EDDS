const request = require('supertest');
const { app } = require('../../app');
const { ADMIN_CREDS, PLAYER_CREDS, loginAsPlayer } = require('../helpers');

describe('authentication', () => {
    test('AUTH-1: valid admin credentials authenticate as admin', async () => {
        const res = await request(app).post('/login').send(ADMIN_CREDS);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, role: 'admin' });
    });

    test('AUTH-2: valid player credentials authenticate as player', async () => {
        const res = await request(app).post('/login').send(PLAYER_CREDS);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, role: 'player' });
    });

    test('AUTH-3: invalid credentials are rejected', async () => {
        const res = await request(app).post('/login').send({ username: 'nope', password: 'nope' });
        expect(res.body.success).toBe(false);
    });

    test('AUTH-4: protected page redirects to login when unauthenticated', async () => {
        const res = await request(app).get('/controll.html').redirects(0);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/login.html');
    });

    test('AUTH-5: a player session cannot reach the admin control panel', async () => {
        const agent = await loginAsPlayer(app);
        const res = await agent.get('/controll.html').redirects(0);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/login.html');
    });

    test('AUTH-6: a player session cannot call admin-only control routes', async () => {
        const agent = await loginAsPlayer(app);
        const res = await agent.post('/control/next').redirects(0);
        expect(res.status).toBe(302);
    });

    test('AUTH-7: auto-login redirects players and admins to the buzzer game pages', async () => {
        const playerRes = await request(app).get('/auto-login').query({ user: PLAYER_CREDS.username, pass: PLAYER_CREDS.password }).redirects(0);
        expect(playerRes.status).toBe(302);
        expect(playerRes.headers.location).toBe('/index.html');

        const adminRes = await request(app).get('/auto-login').query({ user: ADMIN_CREDS.username, pass: ADMIN_CREDS.password }).redirects(0);
        expect(adminRes.status).toBe(302);
        expect(adminRes.headers.location).toBe('/controll.html');
    });

    test('AUTH-8: logout clears the session', async () => {
        const agent = await loginAsPlayer(app);
        const logoutRes = await agent.post('/logout');
        expect(logoutRes.status).toBe(200);

        const res = await agent.get('/index.html').redirects(0);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/login.html');
    });
});
