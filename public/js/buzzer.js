const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
const ws = new WebSocket(`${wsProtocol}://${window.location.host}/`);

let buzzerId;
let canPress = true;
let healthTimeout;

// Connectivity indicator - the buzzer is useless if a press silently never
// reaches the server, so make the connection state visible instead of
// leaving the player to guess why nothing happened.
function setConnected(isConnected) {
    const connectionStatus = document.getElementById('connectionStatus');
    const connectionStatusText = document.getElementById('connectionStatusText');
    if (!connectionStatus || !connectionStatusText) return;
    connectionStatus.classList.toggle('connected', isConnected);
    connectionStatusText.textContent = isConnected ? 'Live' : 'Reconnecting…';
}

ws.onopen = function () {
    setConnected(true);
};

ws.onclose = function () {
    setConnected(false);
};

ws.onerror = function () {
    setConnected(false);
};

ws.onmessage = function (event) {
    const data = JSON.parse(event.data);
    syncChristmasMode(data);
    const buzzerButton = document.getElementById('buzzerButton');

    if (data.type === 'clear-session') {
        document.cookie = 'playerId=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
        document.cookie = 'playerName=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
        window.location.href = data.redirect;
    }
    else if (data.type === 'status-update') {
        setConnected(true);
        clearTimeout(healthTimeout);
        healthTimeout = setTimeout(() => {
            setConnected(false);
            location.reload();
        }, 12000);

        applyCanPress(data.players);
        updateScoreboard(data.players);
    }

    // Pause/resume freeze or restore this buzzer immediately, rather than
    // waiting for the next 5s status-update tick.
    else if (data.type === 'game-paused' || data.type === 'game-resumed') {
        applyCanPress(data.players);
        updateScoreboard(data.players);
    }

    else if (data.type === 'buzzer-pressed') {
        if (data.buzzer === buzzerId) {
            // This is the confirmed winner - show waiting state
            buzzerButton.classList.remove('sending', 'disabled');
            buzzerButton.classList.add('waiting');
            canPress = false;
        } else {
            // Other players - clear any optimistic/pending state and show disabled
            buzzerButton.classList.remove('waiting', 'sending');
            buzzerButton.classList.add('disabled');
            canPress = false;
        }
    }
    // When a wrong answer is given, enable buttons for others
    else if (data.songGuessed === false) {
        if (data.buzzer === buzzerId) {
            // Wrong answer - show red first, then fade to disabled
            buzzerButton.classList.remove('waiting');
            buzzerButton.classList.add('wrong');
            canPress = false;

            setTimeout(() => {
                buzzerButton.classList.remove('wrong');
                buzzerButton.classList.add('disabled');
            }, 5000);
        } else {
            // Other players can press again
            buzzerButton.classList.remove('disabled');
            canPress = true;
        }
    }
    else if (data.type === 'track-revealed' && data.trackInfo) {
        document.getElementById('albumCover').src = data.trackInfo.albumCoverUrl;
        document.getElementById('trackName').textContent = data.trackInfo.trackName;
        document.getElementById('artistName').textContent = data.trackInfo.artistName;
    }
    else if (data.type === 'new-song' && data.trackInfo) {
        // Update track info with hidden values
        document.getElementById('albumCover').src = data.trackInfo.albumCoverUrl;
        document.getElementById('trackName').textContent = data.trackInfo.trackName;
        document.getElementById('artistName').textContent = data.trackInfo.artistName;
    }
    else if (data.songGuessed === true && data.trackInfo) {
        // Reveal track info for everyone
        document.getElementById('albumCover').src = data.trackInfo.albumCoverUrl;
        document.getElementById('trackName').textContent = data.trackInfo.trackName;
        document.getElementById('artistName').textContent = data.trackInfo.artistName;

        if (data.buzzer === buzzerId) {
            buzzerButton.classList.remove('waiting');
            buzzerButton.classList.add('right');
        }
    }
    else if (data.songGuessed === false && data.buzzer === buzzerId) {
        // Wrong answer - show red first, then fade to disabled
        buzzerButton.classList.remove('waiting');
        buzzerButton.classList.add('wrong');
        canPress = false; // This player can't press anymore

        // Wait 5 seconds, then switch to disabled state
        setTimeout(() => {
            buzzerButton.classList.remove('wrong');
            buzzerButton.classList.add('disabled');
        }, 5000);
    }
    else if (data.type === 'disable-buzzer' && data.buzzer === buzzerId) {
        // Disable buzzer when someone else got it right
        buzzerButton.classList.remove('waiting');
        buzzerButton.classList.add('disabled');
        canPress = false;
    }
    else if (data.type === 'can-press-again' && data.buzzer === buzzerId) {
        // Other players can press again after someone guessed wrong
        buzzerButton.classList.remove('waiting', 'right', 'wrong', 'disabled');
        canPress = true;
    }
    // Update the ws.onmessage function's round-end handling
    else if (data.type === 'round-end') {
        // New round - reset button state completely
        buzzerButton.classList.remove('waiting', 'right', 'wrong', 'disabled');
        canPress = true;

        // Add a subtle animation to indicate the buzzer is ready
        buzzerButton.animate([
            { transform: 'scale(0.95)', opacity: '0.7' },
            { transform: 'scale(1)', opacity: '1' }
        ], {
            duration: 300,
            easing: 'ease-out'
        });
    }
    // Add this condition to handle player updates
    else if (data.type === 'players-updated') {
        updateScoreboard(data.players);
    }
};


// Every player shares this one static buzzer.html page, so which buzzer this
// browser controls isn't in the URL - it's resolved from session cookies via
// /check-session. No session means no player (e.g. a stale bookmark after a
// game reset), so send them back to the join screen.
window.onload = function () {
    const buzzerButton = document.getElementById('buzzerButton');
    buzzerButton.classList.add('disabled');
    canPress = false;

    fetch('/check-session')
        .then(response => response.json())
        .then(data => {
            if (!data.exists) {
                console.log('No active player session. Redirecting to home.');
                window.location.href = '/index.html';
                return;
            }
            buzzerId = data.buzzerId;
            console.log("Resolved buzzerId from session:", buzzerId);
        })
        .catch(error => {
            console.error('Error:', error);
            window.location.href = '/index.html';
        });
};

// Buzzer button press handler

function buzzerPressed() {
    if (!canPress) {
        console.log("Buzzer press ignored: canPress is false");
        return;
    }

    const buzzerButton = document.getElementById('buzzerButton');
    // Don't claim "you buzzed" yet - only the server knows who actually won.
    // Show a neutral pending state so taps still feel responsive.
    canPress = false;
    buzzerButton.classList.remove('disabled', 'waiting');
    buzzerButton.classList.add('sending');

    console.log("Buzzer pressed, sending POST to /buzzer-pressed/" + buzzerId);

    fetch(`/buzzer-pressed/${buzzerId}`, {
        method: 'POST',
    })
        .then(response => response.json())
        .then(data => {
            console.log("Buzzer press response:", data);
            buzzerButton.classList.remove('sending');
            if (data.success) {
                // Confirmed by the server - this client actually won the race.
                buzzerButton.classList.add('waiting');
            } else {
                buzzerButton.classList.add('disabled');
                console.log("Buzzer press failed: someone else was faster");
            }
        })
        .catch((error) => {
            console.error('Error during buzzer press:', error);
            buzzerButton.classList.remove('sending');
            canPress = true;
        });
}

// Shared by status-update and game-paused/game-resumed: sync this buzzer's
// canPress/disabled state from the latest player list, unless it's mid a
// special animation state (waiting/right/wrong) that shouldn't be interrupted.
function applyCanPress(players) {
    const buzzerButton = document.getElementById('buzzerButton');
    const playerStatus = players.find(p => p.buzzer === buzzerId);
    if (!playerStatus) return;

    canPress = playerStatus.canPress;

    if (
        !buzzerButton.classList.contains('waiting') &&
        !buzzerButton.classList.contains('right') &&
        !buzzerButton.classList.contains('wrong')
    ) {
        if (canPress) {
            buzzerButton.classList.remove('disabled');
        } else {
            buzzerButton.classList.add('disabled');
        }
    }
}

// Update scoreboard with top 3 players
function updateScoreboard(players) {
    const scoreList = document.getElementById('scoreList');

    // Sort players by score in descending order
    const topPlayers = [...players]
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);  // Get top 3

    // Clear current list
    scoreList.innerHTML = '';

    // Add top 3 players
    topPlayers.forEach(player => {
        const li = document.createElement('li');
        li.className = 'score-item' + (player.buzzer === buzzerId ? ' highlight' : '');
        li.innerHTML = `
                <span>${player.name}</span>
                <span>${player.score}</span>
            `;
        scoreList.appendChild(li);
    });
}

function randomColor() {
    // Generate a random pastel color
    const hue = Math.floor(Math.random() * 360);
    return `hsl(${hue}, 70%, 80%)`;
}

function setRandomGradient() {
    const color1 = randomColor();
    const color2 = randomColor();
    const color3 = randomColor();
    document.getElementById('randomBg').style.background =
        `radial-gradient(circle at ${Math.random() * 100}% ${Math.random() * 100}%, ${color1} 0%, ${color2} 60%, ${color3} 100%)`;
}

window.addEventListener('beforeunload', () => {
    clearTimeout(healthTimeout);
});

// iOS Safari (and mobile browsers generally) suspend timers and can silently
// drop the WebSocket while the tab is backgrounded or the screen is locked —
// common when a player's phone sits untouched between rounds. The 12s health
// timeout above can't save us if it was itself frozen the whole time, so also
// check right when the page becomes visible or is restored again.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ws.readyState !== WebSocket.OPEN) {
        location.reload();
    }
});

window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
        // Restored from the back/forward cache (common on iOS Safari when
        // switching apps and coming back) — the old WebSocket object is
        // stale even though the page never fully reloaded.
        location.reload();
    }
});

addEventListener('DOMContentLoaded', (event) => {
    setRandomGradient();
}

);