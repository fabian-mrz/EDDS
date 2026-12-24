// Christmas mode: snow, fairy lights and a festive theme on every page.
// The admin switches it on controll.html; the server holds the state.
// Loaded in <head> so the last known state applies before first paint.
(function () {
    const root = document.documentElement;
    const SNOWFLAKES = 36;
    const BULBS = 70; // enough for a wide TV; the overflow is clipped

    function createSnow() {
        const snow = document.createElement('div');
        snow.className = 'xmas-snow';
        snow.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < SNOWFLAKES; i++) {
            const flake = document.createElement('i');
            const size = 3 + Math.random() * 7;
            const duration = 9 + Math.random() * 10;
            flake.style.cssText = `left:${Math.random() * 100}%;width:${size}px;height:${size}px;` +
                `opacity:${0.4 + Math.random() * 0.5};--drift:${Math.random() * 120 - 60}px;` +
                `animation-duration:${duration}s;animation-delay:${-Math.random() * duration}s`;
            snow.appendChild(flake);
        }
        return snow;
    }

    function decorate() {
        if (!document.body || document.querySelector('.xmas-lights')) return;

        // Behind the page content, but in front of the buzzer page's backdrop.
        const backdrop = document.getElementById('randomBg');
        if (backdrop) backdrop.after(createSnow());
        else document.body.prepend(createSnow());

        // The overview's join screen covers the page, so it gets its own snow.
        const qrOverlay = document.getElementById('qrOverlay');
        if (qrOverlay) qrOverlay.prepend(createSnow());

        const lights = document.createElement('div');
        lights.className = 'xmas-lights';
        lights.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < BULBS; i++) lights.appendChild(document.createElement('i'));
        document.body.appendChild(lights);
    }

    function apply(enabled) {
        root.classList.toggle('christmas', enabled);
        if (enabled) decorate();
        else document.querySelectorAll('.xmas-snow, .xmas-lights').forEach(el => el.remove());
    }

    // Called with every WebSocket message by the pages that have a socket.
    // Messages without the flag are ignored.
    window.syncChristmasMode = function (data) {
        if (typeof data.christmasMode !== 'boolean') return;
        localStorage.setItem('christmasMode', data.christmasMode);
        apply(data.christmasMode);
        document.dispatchEvent(new CustomEvent('christmas-mode', { detail: data.christmasMode }));
    };

    apply(localStorage.getItem('christmasMode') === 'true');
    document.addEventListener('DOMContentLoaded', () => {
        apply(root.classList.contains('christmas'));
        fetch('/christmas-mode')
            .then(response => response.json())
            .then(window.syncChristmasMode)
            .catch(error => console.error('Error loading Christmas mode:', error));
    });
})();
