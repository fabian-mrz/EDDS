const express = require('express');
const path = require('path');
const fs = require('fs');
const ini = require('ini');
const SpotifyWebApi = require('spotify-web-api-node');
const WebSocket = require('ws');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const QRCode = require('qrcode');

const port = 3001;
const hostname = "0.0.0.0";

const ADMIN_HOME = '/controll.html';
const PLAYER_HOME = '/index.html';

const app = express(); // <-- nur einmal
app.set('trust proxy', 1); // trust reverse proxy

const http = require('http');
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Middleware
app.use(express.json());
app.use(cookieParser());
app.use(session({
    secret: 'your-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 24 * 60 * 60 * 1000,
        secure: process.env.NODE_ENV === 'production', // must be true in prod
        sameSite: 'lax'
    }
}));

// Public paths
app.use((req, res, next) => {
    const publicPaths = [
        '/login.html',
        '/login',
        '/auto-login',
        '/christmas-mode', // the login page is decorated too
        '/favicon.ico'
    ];

    const isPublic = publicPaths.some(path => req.path.startsWith(path)) ||
                     req.path.startsWith('/css/') ||
                     req.path.startsWith('/js/') ||
                     req.path.startsWith('/images/');

    if (isPublic || (req.session && req.session.authenticated)) {
        return next();
    }

    res.redirect('/login.html');
});




// Add authentication middleware
function requireAdmin(req, res, next) {
    if (req.session && req.session.authenticated && req.session.role === 'admin') {
        next();
    } else {
        res.redirect('/login.html');
    }
}


// Broadcast function to send a message to all connected clients
async function broadcast(data) {
    try {
        wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(JSON.stringify(data));
            }
        });
    } catch (error) {
        console.error("Error broadcasting message:", error);
    }
}


// Lese die Konfigurationsdatei
let config, config2;
try {
    config = ini.parse(fs.readFileSync('./config.ini', 'utf-8'));
    config2 = ini.parse(fs.readFileSync('./config2.ini', 'utf-8'));
} catch (error) {
    console.error("Error reading config files:", error);
    process.exit(1); // Exit if config files are unreadable
}

// Refuse to start with missing settings: an undefined password would
// otherwise match a login request that simply omits the field.
const missingSettings = [
    ['spotify', 'redirectUri'],
    ['auth', 'adminUser'],
    ['auth', 'adminPassword'],
    ['auth', 'playerUser'],
    ['auth', 'playerPassword']
].filter(([section, key]) => !config[section]?.[key]);
if (missingSettings.length > 0) {
    console.error('Missing settings in config.ini:', missingSettings.map(([section, key]) => `[${section}] ${key}`).join(', '));
    process.exit(1);
}

const validAdmin = { username: config.auth.adminUser, password: config.auth.adminPassword };
const validPlayer = { username: config.auth.playerUser, password: config.auth.playerPassword }; // shared by all players

// Spielerdaten
let players = []

let buzzerPressed = false; // Wurde ein Buzzer bereits gedrückt?
let roundResolving = false; // Ist gerade eine Antwort (richtig/falsch) in Bearbeitung?
let gameRunning = false; // Wurde das Spiel gestartet?
let gamePaused = false; // Ist das Spiel pausiert?
let christmasMode = false; // Festive theme on all pages, switched by the admin
let pausedCanPress = null; // Snapshot of each player's canPress, taken on pause so resume can restore it

// The most recently broadcast trackInfo (hidden or revealed, whichever was
// sent last), included in every periodic heartbeat below so a client that
// just connected/reconnected (e.g. controll.html reloaded mid-round) can
// resync the song name from the next heartbeat tick instead of waiting on
// a one-off event it may have missed entirely.
let latestTrackInfo = null;

//authentification spotify
var scopes = ['user-read-playback-state', 'user-modify-playback-state'],
    state = 'your_state';

const spotifyApi = new SpotifyWebApi({
    clientId: config.spotify.clientId,
    clientSecret: config.spotify.clientSecret,
    redirectUri: config.spotify.redirectUri
});

app.get('/spotify-login', (req, res) => {
    var authorizeURL = spotifyApi.createAuthorizeURL(scopes, state);
    console.log('Authorize URL:', authorizeURL);
    res.redirect(authorizeURL);
});

try {
    spotifyApi.setAccessToken(config2.spotify.access_token);
    spotifyApi.setRefreshToken(config2.spotify.refresh_token);
} catch (error) {
    console.error("Error setting access token:", error);
}

// Check token validity and start refresh cycle
spotifyApi.getMe()
    .then(() => {
        console.log('Initial token is valid');
        // Start refresh cycle 1 minute before token expires
        setTimeout(refreshAccessToken, 3540 * 1000).unref(); // 3600 - 60 seconds
    })
    .catch(() => {
        console.log('Initial token expired, refreshing now...');
        refreshAccessToken();
    });

function refreshAccessToken() {
    spotifyApi.refreshAccessToken()
        .then(data => {
            const access_token = data.body['access_token'];
            console.log('Access token has been refreshed!');

            spotifyApi.setAccessToken(access_token);

            // Update config2.ini with new access token
            try {
                const currentConfig = ini.parse(fs.readFileSync('./config2.ini', 'utf-8'));
                currentConfig.spotify.access_token = access_token;
                fs.writeFileSync('./config2.ini', ini.stringify(currentConfig));
            } catch (error) {
                console.error("Error updating config2.ini:", error);
            }

            // Schedule next refresh before token expires (subtract 1 minute for safety)
            setTimeout(refreshAccessToken, (data.body['expires_in'] - 60) * 1000).unref();
        })
        .catch(error => {
            console.error('Could not refresh access token:', error);
            console.log('Please re-authenticate at spotfiy-login');
        });
}

//routes






// buzzer.html

app.post('/buzzer-pressed/:buzzer', async (req, res) => {
    try {
        let buzzer = req.params.buzzer;
        let player = players.find(player => player.buzzer === buzzer);

        if (player) {
            if (player && player.canPress && !buzzerPressed) {
                buzzerPressed = true;
                player.pressed = true;
                player.canPress = false;
                res.json({ success: true });
                console.log(`${player.name} hat den Buzzer gedrückt.`);
                broadcast({ type: 'buzzer-pressed', buzzer: player.buzzer, pressed: "pressed" }); // Send the buzzer that was pressed and true to all connected clients
                pausePlayback(spotifyApi);
            } else {
                res.json({ success: false, message: 'Dieser Spieler kann den Buzzer nicht drücken.' });
            }
        } else {
            res.json({ success: false, message: 'Kein Spieler gefunden.' });
        }
    } catch (error) {
        console.error("Error processing buzzer press:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});


// A running counter rather than players.length + 1: players can be removed
// again, and a reused id would make two players share one buzzer.
let lastBuzzerNumber = 0;

function generateBuzzerId() {
    lastBuzzerNumber++;
    return `buzzer${lastBuzzerNumber}`;
}

function getUniquePlayerName(baseName) {
    let name = baseName;
    let counter = 1;

    while (players.some(player => player.name === name)) {
        name = `${baseName}${counter}`;
        counter++;
    }

    return name;
}

// Creates a player and adds it to the game. `managed` players have no phone of
// their own - the admin buzzes for them from controll.html.
function addPlayer(requestedName, managed = false) {
    const player = {
        name: getUniquePlayerName(requestedName),
        buzzer: generateBuzzerId(),
        canPress: true,
        pressed: false,
        score: 0,
        managed
    };

    if (gamePaused && pausedCanPress) {
        // Joining mid-pause: stay frozen like everyone else until resume.
        pausedCanPress[player.buzzer] = true;
        player.canPress = false;
    }

    players.push(player);
    console.log(`${player.name} has joined as ${player.buzzer}${managed ? ' (managed by admin)' : ''}`);
    return player;
}

// Update the join-buzzer route
//
// Every player shares the single static /buzzer.html page (see public/buzzer.html).
// Which buzzer a given browser controls is resolved client-side from its session
// cookies via /check-session, not from a per-player URL - so joining never writes
// anything to disk. (Previously this wrote out a byte-identical copy of the buzzer
// template per player, named after their buzzer id - pure waste, since nothing in
// the file actually varied by id.)
app.post('/join-buzzer', (req, res) => {
    try {
        // If this browser already has a live player (e.g. a double-submitted join
        // form, or the back button then resubmit), reuse it instead of minting a
        // duplicate ghost player.
        const existingPlayer = players.find(
            p => p.buzzer === req.cookies.playerId && p.name === req.cookies.playerName
        );
        if (existingPlayer) {
            return res.json({ buzzer: '/buzzer.html', buzzerId: existingPlayer.buzzer });
        }

        let requestedName = req.body.name;

        // Always create a new player with a unique name
        const { name: uniqueName, buzzer: buzzerId } = addPlayer(requestedName);

        res.cookie('playerId', buzzerId, {
            maxAge: 24 * 60 * 60 * 1000,
            httpOnly: true
        });
        res.cookie('playerName', uniqueName, {
            maxAge: 24 * 60 * 60 * 1000,
            httpOnly: true
        });

        res.json({ buzzer: '/buzzer.html', buzzerId });
        broadcast({ type: 'players-updated', players });
    } catch (error) {
        console.error("Error joining buzzer:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Check for existing sesstion
app.get('/check-session', (req, res) => {
    try {
        const playerId = req.cookies.playerId;
        const playerName = req.cookies.playerName;

        if (playerId && playerName) {
            const player = players.find(p => p.buzzer === playerId && p.name === playerName);
            if (player) {
                res.json({
                    exists: true,
                    buzzer: '/buzzer.html',
                    buzzerId: player.buzzer,
                    name: player.name
                });

                return;
            }
        }
        // Clear invalid cookies
        res.clearCookie('playerId');
        res.clearCookie('playerName');
        res.json({ exists: false });
    } catch (error) {
        console.error("Error checking session:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});


//controll.html
// Protect all control routes
app.post('/control/*', requireAdmin);
app.get('/controll.html', requireAdmin);
app.get('/get-winner', requireAdmin);

// Christmas mode: a purely visual theme, independent of the game state (so a
// game reset leaves it alone).
app.get('/christmas-mode', (req, res) => {
    res.json({ christmasMode });
});

app.post('/control/christmas', (req, res) => {
    if (typeof req.body.enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be true or false' });
    }
    christmasMode = req.body.enabled;
    broadcast({ type: 'christmas-mode', christmasMode });
    res.json({ christmasMode });
});

// Player mode: the admin adds players who have no phone and buzzes for them
// (through the regular /buzzer-pressed route, so the same race rules apply).
const MAX_PLAYER_NAME_LENGTH = 30;

app.post('/control/players', (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > MAX_PLAYER_NAME_LENGTH) {
        return res.status(400).json({ error: `Enter a name with 1 to ${MAX_PLAYER_NAME_LENGTH} characters.` });
    }

    const player = addPlayer(name, true);
    broadcast({ type: 'players-updated', players });
    res.status(201).json({ name: player.name, buzzerId: player.buzzer });
});

app.delete('/control/players/:buzzer', requireAdmin, (req, res) => {
    const player = players.find(p => p.buzzer === req.params.buzzer && p.managed);
    if (!player) {
        return res.status(404).json({ error: 'This player is not managed by the admin.' });
    }
    if (player.pressed) {
        // Removing them now would leave the round locked with nobody to judge.
        return res.status(409).json({ error: `${player.name} has buzzed. Mark the answer right or wrong first.` });
    }

    players = players.filter(p => p !== player);
    console.log(`${player.name} was removed by the admin`);
    broadcast({ type: 'players-updated', players });
    res.sendStatus(204);
});

// QR code for the shared player login, shown on the overview screen so
// everyone can scan it and join before the host hits "Start Game".
// Any authenticated session may view it (not just admins) - overview.html
// is also reached by player-role sessions via the "Overview" link.
app.get('/player-qr', async (req, res) => {
    try {
        const loginUrl = `${req.protocol}://${req.get('host')}/auto-login?user=${encodeURIComponent(validPlayer.username)}&pass=${encodeURIComponent(validPlayer.password)}`;
        const dataUrl = await QRCode.toDataURL(loginUrl, { margin: 1, width: 260 });
        res.json({ url: loginUrl, dataUrl });
    } catch (error) {
        console.error("Error generating player QR code:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Extracted so tests can assert on its exact shape without depending on the
// live 5s interval below, which only runs when this file is the actual
// server process (see the require.main guard) - a require()'d test instance
// shouldn't have a background timer outliving its own test file's teardown.
function buildStatusUpdatePayload() {
    return {
        type: 'status-update',
        buzzerPressed,
        gameRunning,
        gamePaused,
        christmasMode,
        currentTrack: latestTrackInfo,
        players: players.map(p => ({
            name: p.name,
            buzzer: p.buzzer,
            score: p.score,
            canPress: p.canPress,
            pressed: p.pressed,
            managed: p.managed
        }))
    };
}

// Broadcast current buzzer status and players every 5 seconds.
if (require.main === module) {
    setInterval(() => {
        broadcast(buildStatusUpdatePayload());
        console.log('Status update broadcasted.');
    }, 5000).unref();
}

function signalLed(result) {
    if (require.main !== module) return;
    const url = 'http://192.168.183.49:8082/set/0_userdata.0.Haus.LEDs.State?value=' + result;
    require('child_process').execFile('curl', ['-fsS', '--max-time', '2', '-o', '/dev/null', url],
        err => { if (err) console.warn('LED request failed:', err.message); });
}

app.post('/control/right', (req, res) => {
    try {
        if (roundResolving) {
            // Already processing this answer (e.g. a rapid double-click) - ignore the repeat.
            return res.sendStatus(200);
        }
        console.log(players);
        let player = players.find(player => player.pressed === true);
        if (player) {
            roundResolving = true;
            signalLed('correct');
            player.pressed = false; // clear immediately so a repeat click can't find this player again
            setTimeout(async () => {
                try {
                    player.score++;
                    console.log(`${player.name} hat einen Punkt erhalten. Gesamtpunktzahl: ${player.score}`);

                    // Get and broadcast the revealed track info
                    try {
                        const trackInfo = await getCurrentTrackInfo(spotifyApi, true);
                        latestTrackInfo = trackInfo;
                        broadcast({
                            songGuessed: true,
                            buzzer: player.buzzer,
                            trackInfo: trackInfo
                        });
                    } catch (error) {
                        console.error("Error getting track info:", error);
                    }

                    broadcast({ type: 'players-updated', players });

                    // Disable all other players' buzzers
                    players.forEach(p => {
                        p.canPress = false;
                        if (p.buzzer !== player.buzzer) {
                            broadcast({ type: 'disable-buzzer', buzzer: p.buzzer });
                        }
                    });

                    // Wait for the drop animation
                    try {
                        jumpToDrop(spotifyApi);
                        startPlayback(spotifyApi);
                    } catch (error) {
                        console.error("Error controlling playback or external device:", error);
                    }
                    console.log('Alle anderen Spieler können nicht mehr drücken.');
                    buzzerPressed = false;
                } finally {
                    roundResolving = false;
                }
            }, 500);
        }
        res.sendStatus(200);
    } catch (error) {
        console.error("Error handling correct answer:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

//Has to be updated to use authentication
app.post('/update-score', (req, res) => {
    try {
        console.log(req.body.name, req.body.score);
        let player = players.find(player => player.name === req.body.name);
        if (player) {
            player.score = parseInt(req.body.score);
            broadcast({ type: 'players-updated', players });
            res.status(200).json({ message: 'Score updated successfully' });
        } else {
            res.status(400).json({ error: 'No player found with the provided name.' });
        }
    } catch (error) {
        console.error("Error updating score:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Add this new route with other control routes
app.post('/control/get-winner', async (req, res) => {
    try {
        if (players.length === 0) {
            return res.status(404).json({ error: 'No players yet' });
        }

        // Find player with highest score
        const winner = players.reduce((prev, current) => {
            return (prev.score > current.score) ? prev : current;
        });

        // stop spotify playback
        pausePlayback(spotifyApi);


        // Broadcast winner info to all clients
        broadcast({
            type: 'game-winner',
            winner: {
                name: winner.name,
                score: winner.score,
                buzzer: winner.buzzer
            }
        });

        res.sendStatus(200);
    } catch (error) {
        console.error("Error announcing winner:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.post('/control/reveal', async (req, res) => {
    try {
        // Get and broadcast the revealed track info without checking for pressed players
        const trackInfo = await getCurrentTrackInfo(spotifyApi, true);
        if (trackInfo) {
            latestTrackInfo = trackInfo;

            // Disable all buzzers
            players.forEach(p => {
                p.canPress = false;
                broadcast({ type: 'disable-buzzer', buzzer: p.buzzer });
            });

            // Broadcast the revealed track info
            broadcast({
                type: 'track-revealed',
                trackInfo: trackInfo
            });

            res.sendStatus(200);
        } else {
            res.status(500).json({ error: 'Could not get track info' });
        }
    } catch (error) {
        console.error('Error in reveal route:', error);
        res.status(500).json({ error: 'Server error' });
    }
});

app.post('/control/wrong', (req, res) => {
    try {
        if (roundResolving) {
            // A "right" answer is still being processed for this buzz - ignore the conflicting click.
            return res.sendStatus(200);
        }
        let player = players.find(player => player.pressed === true);
        if (player) {
            signalLed('wrong');
            // Only disable the player who guessed wrong
            player.canPress = false;
            player.pressed = false;
            broadcast({ songGuessed: false, buzzer: player.buzzer }); // Send to wrong guesser

            console.log(`${player.name} hat falsch geraten und kann nicht mehr drücken.`);

            // Enable all other players to buzz again
            players.forEach(p => {
                if (p.buzzer !== player.buzzer) {
                    p.canPress = true;
                    broadcast({ type: 'can-press-again', buzzer: p.buzzer });
                }
            });

            startPlayback(spotifyApi);
            buzzerPressed = false;
            // after 3 seconds fetch http://192.168.179.3/win&PL=1

        }
        res.sendStatus(200);
    } catch (error) {
        console.error("Error handling wrong answer:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.post('/control/next', async (req, res) => {
    try {
        players.forEach(player => {
            player.canPress = true;
            player.pressed = false;
        });
        buzzerPressed = false;
        roundResolving = false; // let "Next" unstick a round even if right/wrong never finished resolving


        // Get and broadcast the hidden track info
        const trackInfo = await getCurrentTrackInfo(spotifyApi, false);
        latestTrackInfo = trackInfo;
        broadcast({ type: 'new-song', trackInfo: trackInfo });

        players.forEach(player => {
            broadcast({ type: 'round-end', buzzer: player.buzzer });
        });


        // Start playback and jump to a random position

        console.log('Alle Spieler können wieder drücken.');
        jumpToRandomPosition(spotifyApi);
        res.sendStatus(200);
    } catch (error) {
        console.error("Error proceeding to next song:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});


// route for start-game that striggers broadcast Not used?
app.post('/control/start-game', (req, res) => {
    try {
        // Reset game state for new round
        buzzerPressed = false;
        gameRunning = true;
        gamePaused = false;
        pausedCanPress = null;

        // Reset all players' states
        players.forEach(player => {
            player.canPress = true;
            player.pressed = false;
        });

        // Broadcast start-game event to all clients
        broadcast({
            type: 'start-game',
            message: 'Game is starting'
        });

        // Get initial track info and broadcast it after a delay
        setTimeout(async () => {
            try {
                const trackInfo = await getCurrentTrackInfo(spotifyApi, false);
                latestTrackInfo = trackInfo;
                broadcast({ type: 'new-song', trackInfo: trackInfo });

                // Jump to random position in song
                jumpToRandomPosition(spotifyApi);

                // Notify all players they can press again
                players.forEach(player => {
                    broadcast({ type: 'round-end', buzzer: player.buzzer });
                });


            } catch (error) {
                console.error("Error setting up first song:", error);
            }
        }, 4000); // Wait for intro animation to finish

        res.sendStatus(200);
    } catch (error) {
        console.error("Error starting game:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});


app.post('/control/stop-game', (req, res) => {
    try {
        gameRunning = false;
        gamePaused = false;
        pausedCanPress = null;
        buzzerPressed = false;

        // Freeze all buzzers so nobody can press while the game is stopped
        players.forEach(player => {
            player.canPress = false;
            player.pressed = false;
        });

        pausePlayback(spotifyApi);

        latestTrackInfo = null;
        broadcast({
            type: 'game-stopped',
            message: 'Game has been stopped'
        });
        broadcast({ type: 'players-updated', players });

        res.sendStatus(200);
    } catch (error) {
        console.error("Error stopping game:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Pause the game mid-round: freezes every buzzer and pauses Spotify playback,
// but (unlike stop-game) remembers who was allowed to press so resume-game
// can put the round back exactly how it was.
app.post('/control/pause-game', (req, res) => {
    try {
        if (!gameRunning) {
            return res.status(409).json({ error: 'Game is not running' });
        }
        if (gamePaused) {
            return res.sendStatus(200); // already paused - idempotent
        }

        gamePaused = true;
        pausedCanPress = {};
        players.forEach(player => {
            pausedCanPress[player.buzzer] = player.canPress;
            player.canPress = false;
        });

        pausePlayback(spotifyApi);

        broadcast({ type: 'game-paused', players });
        res.sendStatus(200);
    } catch (error) {
        console.error("Error pausing game:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.post('/control/resume-game', (req, res) => {
    try {
        if (!gameRunning || !gamePaused) {
            return res.status(409).json({ error: 'Game is not paused' });
        }

        gamePaused = false;
        if (pausedCanPress) {
            players.forEach(player => {
                if (player.buzzer in pausedCanPress) {
                    player.canPress = pausedCanPress[player.buzzer];
                }
            });
        }
        pausedCanPress = null;

        startPlayback(spotifyApi);

        broadcast({ type: 'game-resumed', players });
        res.sendStatus(200);
    } catch (error) {
        console.error("Error resuming game:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});


app.post('/control/reset-game', (req, res) => {
    try {
        // Reset all player scores and states
        players.forEach(player => {
            player.score = 0;
            player.pressed = false;
            player.canPress = true;
        });

        // Clear the players array
        players = [];
        buzzerPressed = false;
        gameRunning = false;
        gamePaused = false;
        pausedCanPress = null;
        latestTrackInfo = null;

        // Notify all clients about the reset
        broadcast({ type: 'players-updated', players });
        broadcast({ type: 'game-reset', message: 'Game has been reset' });

        // Notify all clients to clear their cookies and redirect
        wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(JSON.stringify({
                    type: 'clear-session',
                    redirect: '/index.html'
                }));
            }
        });

        console.log('Game has been reset');
        res.sendStatus(200);
    } catch (error) {
        console.error("Error resetting game:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});




// Overview.html

app.get('/get-winner', (req, res) => {
    try {
        if (players.length === 0) {
            return res.status(404).json({ error: 'No players yet' });
        }

        const winner = players.reduce((prev, current) => {
            return (prev.score > current.score) ? prev : current;
        });

        res.json({
            name: winner.name,
            score: winner.score,
            buzzer: winner.buzzer
        });
    } catch (error) {
        console.error("Error getting winner:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// get top 3 players
app.get('/get-top3', (req, res) => {
    try {
        const top3 = [...players]
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
            .map(player => ({
                name: player.name,
                score: player.score,
                buzzer: player.buzzer
            }));

        res.json({ top3: top3 });
    }
    catch (error) {
        console.error("Error getting top 3 players:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
}
);



const bodyParser = require('body-parser');
const { start } = require('repl');
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));



//Spotify

app.get('/callback', (req, res) => {
    const error = req.query.error;
    const code = req.query.code;
    const state = req.query.state;

    if (error) {
        console.error('Callback Error:', error);
        res.send(`Callback Error: ${error}`);
        return;
    }

    spotifyApi.authorizationCodeGrant(code).then(data => {
        const access_token = data.body['access_token'];
        const refresh_token = data.body['refresh_token'];
        const expires_in = data.body['expires_in'];

        spotifyApi.setAccessToken(access_token);
        spotifyApi.setRefreshToken(refresh_token);

        console.log('access_token:', access_token);
        console.log('refresh_token:', refresh_token);

        // Write tokens to config2.ini
        const config = {
            spotify: {
                access_token: access_token,
                refresh_token: refresh_token
            }
        };
        try {
            fs.writeFileSync('./config2.ini', ini.stringify(config));
        } catch (error) {
            console.error("Error writing to config2.ini:", error);
        }

        console.log(`Sucessfully retreived access token. Expires in ${expires_in} s.`);
        res.send('Success! You can now close the window.');

    }).catch(error => {
        console.error('Error getting Tokens:', error);
        res.send(`Error getting Tokens: ${error}`);
    });
});



//functions

//get current track info
async function getCurrentTrackInfo(spotifyApi, revealed = false) {
    try {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const data = await spotifyApi.getMyCurrentPlaybackState();
        if (data.body && data.body.item) {
            const actualTrackName = data.body.item.name;
            const actualArtistName = data.body.item.artists[0].name;
            const actualAlbumCoverUrl = data.body.item.album.images[0].url;

            const trackInfo = {
                trackName: revealed ? actualTrackName : '???',
                artistName: revealed ? actualArtistName : '???',
                albumCoverUrl: revealed ? actualAlbumCoverUrl : '/cover.png',
                // Unredacted regardless of `revealed` - the overview screen
                // (spectator/TV display) always shows the real song, even
                // mid-round, while buzzer.html/controll.html keep using the
                // redacted trackName/artistName/albumCoverUrl above.
                actualTrackName,
                actualArtistName,
                actualAlbumCoverUrl,
                durationMs: data.body.item.duration_ms,
                progressMs: data.body.progress_ms || 0,
                fetchedAt: Date.now(),
                revealed: revealed
            };

            console.log('Track info:', trackInfo);
            return trackInfo;
        }
        return null;
    } catch (err) {
        console.log('Something went wrong!', err);
        return null;
    }
}

//pause playback
function pausePlayback(spotifyApi) {
    spotifyApi.getMyCurrentPlaybackState()
        .then((response) => {
            if (response.body && response.body.is_playing) {
                spotifyApi.pause()
                    .then(() => {
                        console.log('Playback paused');
                    })
                    .catch((error) => {
                        console.error('Failed to pause playback:', error);
                    });
            } else {
                console.log('No playback to pause');
            }
        })
        .catch((error) => {
            console.error('Failed to get current playback state:', error);
        });
}

//start playback
function startPlayback(spotifyApi) {
    spotifyApi.getMyCurrentPlaybackState()
        .then((response) => {
            if (response.body && !response.body.is_playing) {
                spotifyApi.play()
                    .then(() => {
                        console.log('Playback started');
                    })
                    .catch((error) => {
                        console.error('Failed to start playback:', error);
                    });
            } else {
                console.log('Playback is already running');
            }
        })
        .catch((error) => {
            console.error('Failed to get current playback state:', error);
        });
}

//jump to a random position in the song
function jumpToRandomPosition(spotifyApi) {
    let randomPositionMs; // Declare the variable outside the Promise flow

    spotifyApi.skipToNext()
        .then(() => {
            console.log('Skipped to next track');
            return spotifyApi.getMyCurrentPlaybackState();
        })
        .then((response) => {
            if (response.body && response.body.item) {
                const durationMs = response.body.item.duration_ms;
                randomPositionMs = Math.random() * durationMs * 0.9; // Assign the variable inside the second .then() block

                return spotifyApi.seek(Math.floor(randomPositionMs));
            } else {
                console.log('No song is currently playing');
            }
        })
        .then(() => {
            console.log(`Jumped to position: ${randomPositionMs} ms`); // Now you can access the variable here
        })
        .catch((error) => {
            console.error('Failed to jump to position:', error);
        });
}

//jump to a set position in the song
function jumpToDrop(spotifyApi) {
    spotifyApi.getMyCurrentPlaybackState()
        .then((response) => {
            if (response.body && response.body.item) {
                const durationMs = response.body.item.duration_ms;
                const dropPosition = durationMs * 0.28; // Jump to the drop of the song

                spotifyApi.seek(Math.floor(dropPosition))
                    .then(() => {
                        console.log(`Jumped to position: ${dropPosition} ms`);
                    })
                    .catch((error) => {
                        console.error('Failed to jump to position:', error);
                    });
            } else {
                console.log('No song is currently playing');
            }
        })
        .catch((error) => {
            console.error('Failed to get current playback state:', error);
        });
}


// Legacy per-player buzzer links (e.g. an old /buzzer3.html bookmark or QR
// code from before every player shared a single /buzzer.html) send the
// player back to the join screen instead of a bare 404. Real static files
// are already served by express.static above, so this only ever matches a
// .html path that doesn't exist on disk.
app.get('/:buzzerId.html', (req, res) => {
    res.redirect('/index.html');
});

//auth
// Add this with your other routes
app.post('/login', (req, res) => {
    const { username, password } = req.body;

    if (username === validAdmin.username && password === validAdmin.password) {
        req.session.authenticated = true;
        req.session.role = 'admin';
        res.json({ success: true, role: 'admin' });
    } else if (username === validPlayer.username && password === validPlayer.password) {
        req.session.authenticated = true;
        req.session.role = 'player';
        res.json({ success: true, role: 'player' });
    } else {
        res.json({
            success: false,
            message: 'Invalid username or password'
        });
    }
});


app.post('/logout', (req, res) => {
    req.session.destroy(() => {
        res.clearCookie('connect.sid');
        res.sendStatus(200);
    });
});

// Add logout route
app.get('/auto-login', (req, res) => {
    const { user, pass } = req.query;

    if (user === validAdmin.username && pass === validAdmin.password) {
        req.session.authenticated = true;
        req.session.role = 'admin';
        return res.redirect(ADMIN_HOME);
    } else if (user === validPlayer.username && pass === validPlayer.password) {
        req.session.authenticated = true;
        req.session.role = 'player';
        return res.redirect(PLAYER_HOME);
    } else {
        return res.redirect('/login.html?error=invalid');
    }
});




// Centralized error handling middleware
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).send('Something broke!');
});

if (require.main === module) {
    server.listen(port, hostname, () => {
        console.log(`Server running at http://${hostname}:${port}`);
    });
}

module.exports = { app, server, wss, buildStatusUpdatePayload };