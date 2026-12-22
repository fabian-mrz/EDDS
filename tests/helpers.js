const request = require('supertest');

const fs = require('fs');
const path = require('path');
const ini = require('ini');

// Same file the app reads, so the tests always use the configured logins.
const { auth } = ini.parse(fs.readFileSync(path.join(__dirname, '../config.ini'), 'utf-8'));
const ADMIN_CREDS = { username: auth.adminUser, password: auth.adminPassword };
const PLAYER_CREDS = { username: auth.playerUser, password: auth.playerPassword };

async function loginAsAdmin(app) {
    const agent = request.agent(app);
    await agent.post('/login').send(ADMIN_CREDS);
    return agent;
}

async function loginAsPlayer(app) {
    const agent = request.agent(app);
    await agent.post('/login').send(PLAYER_CREDS);
    return agent;
}

async function joinAsNewPlayer(app, name) {
    const agent = await loginAsPlayer(app);
    const res = await agent.post('/join-buzzer').send({ name });
    return { agent, buzzerId: res.body.buzzerId };
}

module.exports = { ADMIN_CREDS, PLAYER_CREDS, loginAsAdmin, loginAsPlayer, joinAsNewPlayer };
