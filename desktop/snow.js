// Snow over the menus from 1 December to 6 January (desktop/README.md, "Snow"). Never over a film: it sits below
// Lampa's player (z-index 50) and is taken off the page while the player is open. Only where desktop.js is.
// Made to cost next to nothing: a few small elements that move by transform/translate alone, which the browser's
// compositor animates without running any script, layout or paint. No full-screen canvas or layer (glass.js's
// orbs showed what those cost in Safari), and it stops while a sheet with a blurred background is open, because
// that blur is worked out again whenever something moves behind it. What is left is the screen being redrawn at all
// (measured 2026-12-25; the number of flakes hardly counts), so it also stops after a minute without a touch, a key
// or the mouse, and while another window is in front.
(function () {
    var FLAKES = 32, FLAKES_SMALL = 16;   // SMALL: phones
    var REST_MS = 60000;
    var CSS = [
        '.ruby-snow{position:fixed;top:0;left:0;right:0;bottom:0;z-index:45;overflow:hidden;pointer-events:none;contain:strict;transition:opacity 1s}',
        '.ruby-snow--rest{opacity:0}.ruby-snow--rest i{animation-play-state:paused!important}',
        'body.selectbox--open .ruby-snow,body.settings--open .ruby-snow,body.menu--open .ruby-snow{display:none}',
        '.ruby-snow i{position:absolute;top:-24px;display:block;border-radius:50%;background:#fff;will-change:transform;' +
            'animation:ruby-snow-fall 12s linear infinite,ruby-snow-sway 5s ease-in-out infinite alternate}',
        '.ruby-snow i.ruby-snow__star{border-radius:0;background:none center/contain no-repeat}',
        '@keyframes ruby-snow-fall{from{transform:translate3d(0,0,0) rotate(0deg)}to{transform:translate3d(0,calc(100vh + 48px),0) rotate(200deg)}}',
        // a property of its own, so it adds to the fall; browsers without it (before 2022) get a straight fall
        '@keyframes ruby-snow-sway{from{translate:-14px 0}to{translate:14px 0}}',
        '@media (prefers-reduced-motion:reduce){.ruby-snow{display:none}}'
    ].join('\n');
    // a six-armed crystal: one arm, turned
    var ARM = 'M12 12V2M12 5.5L9.6 3.4M12 5.5l2.4-2.1M12 8.6L10 6.9M12 8.6l2-1.7';
    var STAR = 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round">' +
        [0, 60, 120, 180, 240, 300].map(function (a) { return '<path d="' + ARM + '" transform="rotate(' + a + ' 12 12)"/>'; }).join('') + '</svg>') + '")';

    var box = null;

    function season(d) { return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6); }
    function between(a, b) { return a + Math.random() * (b - a); }

    function build() {
        var small = window.innerWidth <= 600, n = small ? FLAKES_SMALL : FLAKES;
        var el = document.createElement('div');
        el.className = 'ruby-snow';
        el.setAttribute('aria-hidden', 'true');
        for (var i = 0; i < n; i++) {
            // near ones are larger, brighter and faster; one in four is a crystal
            var near = Math.random(), star = i % 4 === 0, f = document.createElement('i');
            var size = star ? 10 + near * 8 : 2 + near * 4, fall = 20 - near * 9 + between(0, 3), sway = between(3.5, 7);
            f.style.left = (i + Math.random()) * 100 / n + '%';
            f.style.width = f.style.height = size.toFixed(1) + 'px';
            f.style.opacity = (0.3 + near * 0.45).toFixed(2);
            // negative delays: already falling everywhere at the start
            f.style.animationDuration = fall.toFixed(1) + 's,' + sway.toFixed(1) + 's';
            f.style.animationDelay = (-fall * Math.random()).toFixed(1) + 's,' + (-sway * Math.random()).toFixed(1) + 's';
            if (star) { f.className = 'ruby-snow__star'; f.style.backgroundImage = STAR; }
            el.appendChild(f);
        }
        return el;
    }

    function show() {
        if (!Lampa.Player.opened() && !box.parentNode) document.body.appendChild(box);
    }
    function hide() { if (box.parentNode) box.parentNode.removeChild(box); }

    // nobody there: faded out and stopped
    function rest() {
        var used = Date.now();
        function check() { box.classList.toggle('ruby-snow--rest', Date.now() - used > REST_MS || !document.hasFocus()); }
        function wake() { used = Date.now(); if (box.classList.contains('ruby-snow--rest')) check(); }
        ['mousemove', 'mousedown', 'wheel', 'keydown', 'touchstart'].forEach(function (e) { window.addEventListener(e, wake, { capture: true, passive: true }); });
        window.addEventListener('focus', wake);
        window.addEventListener('blur', check);
        setInterval(check, 5000);
    }

    function start() {
        if (!rubyDesktop.active() || !season(new Date())) return;
        var style = document.createElement('style');
        style.id = 'ruby-snow';
        style.textContent = CSS;
        document.head.appendChild(style);
        box = build();
        rest();
        Lampa.Player.listener.follow('create', hide);
        Lampa.Player.listener.follow('start', hide);
        // the next episode's start closes and opens the player in one go: only a player that stayed closed counts
        Lampa.Player.listener.follow('destroy', function () { setTimeout(show, 300); });
        rubyDesktop.settled(show);   // the page's start stays the page's
    }

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Player || !Lampa.Player.listener || !window.rubyDesktop || !rubyDesktop.active || !rubyDesktop.settled) return;
        clearInterval(t);
        start();
    }, 200);
})();
