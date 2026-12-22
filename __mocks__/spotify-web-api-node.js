// Manual Jest mock for spotify-web-api-node.
//
// app.js talks to a real Spotify account and a real playback device. Without
// this mock, requiring app.js in a test process would make real network
// calls on every test run - including pausing/skipping whatever is actually
// playing on the connected Spotify device. Jest auto-loads this file for any
// `require('spotify-web-api-node')` because it sits in a root __mocks__
// directory next to node_modules (see the Jest manual mocks docs) - no
// jest.mock() call needed in individual test files.

const MOCK_TRACK_1 = {
    id: 'mock-track-1',
    uri: 'spotify:track:mock-track-1',
    name: 'Mock Song One',
    artists: [{ name: 'Mock Artist' }],
    album: { name: 'Mock Album', images: [{ url: 'https://example.com/cover1.jpg' }] },
    duration_ms: 200000
};

const MOCK_TRACK_2 = {
    id: 'mock-track-2',
    uri: 'spotify:track:mock-track-2',
    name: 'Mock Song Two',
    artists: [{ name: 'Mock Artist Two' }],
    album: { name: 'Mock Album Two', images: [{ url: 'https://example.com/cover2.jpg' }] },
    duration_ms: 180000
};

const MOCK_PLAYLIST_URI = 'spotify:playlist:mock-playlist-1';

const MOCK_PLAYLIST_SUMMARY = {
    id: 'mock-playlist-1',
    uri: MOCK_PLAYLIST_URI,
    name: 'Mock Playlist',
    owner: { display_name: 'Mock Owner' },
    images: [{ url: 'https://example.com/playlist.jpg' }],
    tracks: { total: 2 }
};

class SpotifyWebApiMock {
    constructor(options) {
        this.options = options;
        // Tracks Spotify-side playlist-context playback (play({context_uri})
        // then skipToNext()) so getMyCurrentPlaybackState() can report a
        // real, changing "current track" the same way the real API would -
        // needed to test the sing-along game's playlist mode.
        this._contextTracks = [MOCK_TRACK_1, MOCK_TRACK_2];
        this._contextIndex = -1;
    }

    setAccessToken() {}
    setRefreshToken() {}

    createAuthorizeURL() {
        return 'https://accounts.spotify.com/authorize?mock=1';
    }

    getMe() {
        return Promise.resolve({ body: {} });
    }

    getMyCurrentPlaybackState() {
        if (this._contextIndex >= 0) {
            const item = this._contextTracks[this._contextIndex];
            return Promise.resolve({ body: { item, progress_ms: 0, is_playing: true } });
        }
        // No `item` -> app.js's playback helpers all take their
        // "nothing to do" branch instead of calling play/pause/seek.
        return Promise.resolve({ body: {} });
    }

    pause() {
        return Promise.resolve({});
    }

    play(options) {
        if (options && options.context_uri) {
            this._contextTracks = [MOCK_TRACK_1, MOCK_TRACK_2];
            this._contextIndex = 0;
        } else if (options && options.uris) {
            // Real Spotify: playing an explicit URI list replaces whatever
            // was queued with just those URIs - there's nothing left for a
            // later skipToNext() to advance to. Modeled here so a
            // regression (playlist mode calling play({uris}) instead of
            // seek()+play()) actually fails a test instead of passing by
            // accident.
            this._contextTracks = options.uris.map(uri =>
                [MOCK_TRACK_1, MOCK_TRACK_2].find(t => t.uri === uri) || { id: uri, uri, name: 'Ad-hoc track', artists: [], album: {}, duration_ms: 200000 }
            );
            this._contextIndex = 0;
        }
        // Bare play() / play({position_ms}) with neither context_uri nor
        // uris = resume in place, no change to the current queue.
        return Promise.resolve({});
    }

    skipToNext() {
        if (this._contextIndex >= 0 && this._contextIndex + 1 < this._contextTracks.length) {
            this._contextIndex += 1;
        }
        // else: no next item in the current queue - matches real Spotify
        // behavior of staying put rather than wrapping/erroring.
        return Promise.resolve({});
    }

    seek() {
        return Promise.resolve({});
    }

    refreshAccessToken() {
        return Promise.resolve({ body: { access_token: 'mock-access-token', expires_in: 3600 } });
    }

    // --- Sing-along additions: search + playlist + device lookups, all
    // returning fixed fixtures so tests never touch the real Spotify API. ---
    search() {
        return Promise.resolve({
            body: {
                tracks: { items: [MOCK_TRACK_1, MOCK_TRACK_2] },
                playlists: { items: [MOCK_PLAYLIST_SUMMARY] }
            }
        });
    }

    searchTracks() {
        return Promise.resolve({ body: { tracks: { items: [MOCK_TRACK_1, MOCK_TRACK_2] } } });
    }

    searchPlaylists() {
        return Promise.resolve({ body: { playlists: { items: [MOCK_PLAYLIST_SUMMARY] } } });
    }

    getPlaylist() {
        return Promise.resolve({
            body: { id: 'mock-playlist-1', uri: MOCK_PLAYLIST_URI, name: 'Mock Playlist', tracks: { total: 2 } }
        });
    }

    getPlaylistTracks(playlistId, options = {}) {
        const offset = options.offset || 0;
        if (offset > 0) {
            return Promise.resolve({ body: { total: 2, items: [] } });
        }
        return Promise.resolve({
            body: {
                total: 2,
                items: [{ track: MOCK_TRACK_1 }, { track: MOCK_TRACK_2 }]
            }
        });
    }

    getMyDevices() {
        return Promise.resolve({ body: { devices: [{ id: 'mock-device-1', name: 'Mock Device', is_active: true }] } });
    }

    authorizationCodeGrant() {
        return Promise.resolve({
            body: {
                access_token: 'mock-access-token',
                refresh_token: 'mock-refresh-token',
                expires_in: 3600
            }
        });
    }
}

module.exports = SpotifyWebApiMock;
