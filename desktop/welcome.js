// The welcome guide (desktop/README.md, "Welcome guide"): a new profile's first page says in a few steps what
// this is and what to expect. The words are the host's: window.lampa_welcome, set by its init script like
// lampa_brand; without it nothing shows. {name} is the profile's name.
//   { since: '2026-12-25', steps: [{ icon: 'film', title: 'Hi, {name}!', text: '…', button: 'Next' }, …] }
// Only profiles made after `since` get it (a profile's id holds when it was made), until the last step's button:
// ruby_welcomed is the profile's own (profiles.js), so a second device doesn't show it again.
(function () {
    var KEY = 'ruby_welcomed';
    var TV = /Tizen|Web0S|webOS|SMART-TV|SmartTV|NetCast|Android TV|BRAVIA|AFT[BMST]/i.test(navigator.userAgent);
    var CSS = [
        '.ruby-welcome{position:fixed;top:0;left:0;right:0;bottom:0;z-index:9000;display:flex;padding:20px;box-sizing:border-box;overflow:auto;background:rgba(0,0,0,.8);color:#fff;' +
            'font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Helvetica,Arial,sans-serif;transition:opacity .25s}',
        '.ruby-welcome.bye{opacity:0;pointer-events:none}',
        '.ruby-welcome__card{position:relative;margin:auto;width:100%;max-width:400px;box-sizing:border-box;padding:44px 28px 28px;border-radius:16px;background:#1c1c1e;font-size:17px;line-height:1.5;text-align:center}',
        // every step in the same place: the card is as tall as the longest one, so the button doesn't move
        '.ruby-welcome__steps{display:grid;align-items:center}',
        '.ruby-welcome__step{grid-area:1/1;visibility:hidden;opacity:0;transform:translateX(24px)}',
        '.ruby-welcome__step.past{transform:translateX(-24px)}',
        '.ruby-welcome__step.on{visibility:visible;opacity:1;transform:none;transition:opacity .25s,transform .25s}',
        '.ruby-welcome__step>.ruby-icon{font-size:44px;color:#e50914}',
        '.ruby-welcome h1{margin:18px 0 10px;font-size:26px;font-weight:600;letter-spacing:-.01em;line-height:1.2;overflow-wrap:anywhere}',
        '.ruby-welcome p{margin:0;color:#b3b3b3;white-space:pre-line;overflow-wrap:anywhere}',
        '.ruby-welcome__dots{display:flex;justify-content:center;margin:28px 0 20px}',
        '.ruby-welcome__dots i{width:7px;height:7px;margin:0 4px;border-radius:50%;background:#58585c;transition:background .25s}',
        '.ruby-welcome__dots i.on{background:#fff}',
        '.ruby-welcome button{border:0;font:inherit;cursor:pointer}',
        '.ruby-welcome__btn{display:block;width:100%;padding:13px;border-radius:8px;background:#fff;color:#141414;font-weight:600!important}',
        '.ruby-welcome__back{position:absolute;top:10px;left:10px;width:44px;height:44px;padding:0;border-radius:50%;background:none;color:#b3b3b3;font-size:24px!important;line-height:1}',
        // a phone keeps :hover after a tap: the button stayed grey
        '@media (hover:hover){.ruby-welcome__btn:hover{background:#e6e6e6}.ruby-welcome__back:hover{color:#fff}}',
        '.ruby-welcome__back[hidden]{display:none}',
        '.ruby-welcome button:focus-visible{outline:2px solid #fff;outline-offset:3px}',
        '@media (prefers-reduced-motion:reduce){.ruby-welcome__step{transform:none!important}}'
    ].join('\n');

    function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
    function madeAt(id) { return parseInt(String(id).slice(1, 9), 36) || 0; }   // 'p' + Date.now() in base 36 + 4 random

    function due(guide, me) {
        return !!(guide && guide.steps && guide.steps.length && me && !rubyProfiles.picking() && madeAt(me.id) >= Date.parse(guide.since) && !localStorage.getItem(KEY));
    }

    function show(guide, me) {
        var style = document.createElement('style');
        style.id = 'ruby-welcome';
        style.textContent = CSS;
        document.head.appendChild(style);
        var root = document.createElement('div');
        root.className = 'ruby-welcome';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        var words = function (t) { return esc(String(t || '').replace('{name}', function () { return me.name; })); };
        root.innerHTML = '<div class="ruby-welcome__card"><button class="ruby-welcome__back" aria-label="Back">' + rubyIcons.svg('back') + '</button>' +
            '<div class="ruby-welcome__steps" aria-live="polite">' + guide.steps.map(function (s) {
                return '<div class="ruby-welcome__step">' + rubyIcons.svg(s.icon) + '<h1>' + words(s.title) + '</h1><p>' + words(s.text) + '</p></div>';
            }).join('') + '</div><div class="ruby-welcome__dots">' + guide.steps.map(function () { return '<i></i>'; }).join('') + '</div>' +
            '<button class="ruby-welcome__btn"></button></div>';
        var button = root.querySelector('.ruby-welcome__btn'), back = root.querySelector('.ruby-welcome__back');
        var steps = root.querySelectorAll('.ruby-welcome__step'), dots = root.querySelectorAll('.ruby-welcome__dots i'), at = 0;
        function go(n) {
            if (n >= steps.length) return done();
            at = Math.max(n, 0);
            [].forEach.call(steps, function (el, i) {
                el.classList.toggle('on', i === at);
                el.classList.toggle('past', i < at);
                dots[i].classList.toggle('on', i === at);
            });
            button.textContent = guide.steps[at].button;
            back.hidden = !at;
            if (!at && document.activeElement !== button) button.focus({ preventScroll: true });
        }
        var KEYS = ['keydown', 'keypress', 'keyup'], closed = false;
        function listen(on) { KEYS.forEach(function (k) { window[on ? 'addEventListener' : 'removeEventListener'](k, key, true); }); }
        function done() {
            if (closed) return;
            closed = true;
            // on closing, not on showing: a new profile's first page may reload once (profiles.js refresh)
            localStorage.setItem(KEY, '1');
            root.classList.add('bye');
            setTimeout(function () { root.parentNode.removeChild(root); }, 250);
            setTimeout(function () { listen(false); }, 1000);
        }
        // Lampa takes keys for its own navigation: none reach the page under the guide. Up to the closing key's
        // release: Lampa acts on keyup, and Enter opened the title behind the guide
        function key(e) {
            e.stopImmediatePropagation();
            if (closed) { if (e.type === 'keyup') listen(false); return e.preventDefault(); }
            var onBack = document.activeElement === back;
            if (!/^(Tab|Enter|Escape| |ArrowLeft|ArrowRight)$/.test(e.key)) return;
            e.preventDefault();
            // a held Enter would run through all the steps, and one behind the startup intro (loading.js) turn them unseen
            if (e.type !== 'keydown' || e.repeat || document.querySelector('.ruby-intro:not(.out)')) return;
            if (e.key === 'Tab') (onBack || back.hidden ? button : back).focus();
            else if (e.key === 'Escape') done();
            else if (e.key === 'ArrowRight') { if (at < steps.length - 1) go(at + 1); }
            else go(e.key === 'ArrowLeft' || onBack ? at - 1 : at + 1);
        }
        listen(true);
        button.addEventListener('click', function () { go(at + 1); });
        back.addEventListener('click', function () { go(at - 1); });
        // a swipe turns the step, as the dots suggest; only the button closes the last one
        var from = null;
        root.addEventListener('touchstart', function (e) { from = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
        root.addEventListener('touchend', function (e) {
            var to = e.changedTouches[0], dx = from ? to.clientX - from.clientX : 0;
            if (Math.abs(dx) < 50 || Math.abs(dx) < 2 * Math.abs(to.clientY - from.clientY)) return;
            if (dx > 0 || at < steps.length - 1) go(at + (dx > 0 ? -1 : 1));
        });
        document.body.appendChild(root);
        go(0);
    }

    // the page's start: "Who's watching?" (profiles.js) opens then too, and picking someone there loads the page again
    function start() {
        var guide = window.lampa_welcome, me = window.rubyProfiles && rubyProfiles.current();
        if (!TV && due(guide, me)) show(guide, me);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
