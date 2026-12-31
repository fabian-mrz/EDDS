(() => {
    const root = document.documentElement;
    const enter = root.requestFullscreen || root.webkitRequestFullscreen;
    const leave = document.exitFullscreen || document.webkitExitFullscreen;
    if (!enter || !leave || document.fullscreenEnabled === false) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'game-fullscreen';
    button.style.cssText = [
        'all:initial', 'position:fixed', 'z-index:2147483647', 'display:grid',
        'right:calc(12px + env(safe-area-inset-right,0px))',
        'bottom:calc(12px + env(safe-area-inset-bottom,0px))',
        'place-items:center', 'width:42px', 'height:42px', 'border-radius:50%',
        'border:1px solid #ffffff66', 'background:#101525d9', 'color:white',
        'cursor:pointer', 'transition:opacity .2s', 'touch-action:manipulation'
    ].join(';');
    const active = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
    let timer;
    function reveal() {
        clearTimeout(timer);
        button.style.opacity = '1';
        if (active()) timer = setTimeout(() => {
            if (!button.matches(':focus-visible')) button.style.opacity = '0';
        }, 2400);
    }
    function sync() {
        const label = active() ? 'Vollbild verlassen' : 'Vollbild';
        button.title = label + ' (F)';
        button.setAttribute('aria-label', label);
        const path = active() ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6'
            : 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6';
        button.innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="' + path + '"/></svg>';
        reveal();
    }
    async function toggle() {
        try {
            if (active()) await leave.call(document);
            else await enter.call(root);
        } catch (error) {
            console.warn('Fullscreen unavailable', error);
        }
    }
    button.addEventListener('click', event => {
        event.stopPropagation();
        toggle();
    });
    button.addEventListener('focus', reveal);
    button.addEventListener('blur', reveal);
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey ||
            event.metaKey || event.key.toLowerCase() !== 'f' ||
            event.target.isContentEditable || event.target.closest?.('input,select,textarea')) return;
        event.preventDefault();
        toggle();
    });
    for (const name of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(name, sync);
    for (const name of ['pointermove', 'pointerdown']) document.addEventListener(name, reveal, {passive:true});
    document.body.append(button);
    sync();
})();
