// The welcome guide (desktop/README.md, "Welcome guide"): a new profile's first page says in a few lines what
// this is and what to expect. The words are the host's: window.lampa_welcome, set by its init script like
// lampa_brand; without it nothing shows.
//   { since: '2026-12-25', title: 'Hi, {name}!', lines: [{ icon: 'film', title: '…', text: '…' }], button: 'OK' }
// Only profiles made after `since` get it (a profile's id holds when it was made), until its button is pressed:
// ruby_welcomed is the profile's own (profiles.js), so a second device doesn't show it again.
(function () {
    var KEY = 'ruby_welcomed';
    var TV = /Tizen|Web0S|webOS|SMART-TV|SmartTV|NetCast|Android TV|BRAVIA|AFT[BMST]/i.test(navigator.userAgent);
    var CSS = [
        '.ruby-welcome{position:fixed;top:0;left:0;right:0;bottom:0;z-index:9000;display:flex;padding:20px;box-sizing:border-box;overflow:auto;background:rgba(0,0,0,.8);color:#fff;' +
            'font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Helvetica,Arial,sans-serif;transition:opacity .25s}',
        '.ruby-welcome.bye{opacity:0;pointer-events:none}',
        '.ruby-welcome__card{margin:auto;width:100%;max-width:440px;box-sizing:border-box;padding:32px 28px 28px;border-radius:16px;background:#1c1c1e;font-size:16px;line-height:1.45}',
        '.ruby-welcome h1{margin:0 0 24px;font-size:26px;font-weight:600;letter-spacing:-.01em;line-height:1.2;overflow-wrap:anywhere}',
        '.ruby-welcome__line{display:flex;margin-bottom:20px}',
        '.ruby-welcome__line>.ruby-icon{font-size:26px;margin:1px 16px 0 0;color:#e50914}',
        '.ruby-welcome__line b{display:block;font-weight:600}',
        '.ruby-welcome__line span{color:#b3b3b3}',
        '.ruby-welcome__btn{display:block;width:100%;margin-top:28px;padding:13px;border:0;border-radius:8px;background:#fff;color:#141414;font:inherit;font-weight:600;cursor:pointer}',
        '.ruby-welcome__btn:hover{background:#e6e6e6}',
        '.ruby-welcome__btn:focus-visible{outline:2px solid #fff;outline-offset:3px}'
    ].join('\n');

    function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
    function madeAt(id) { return parseInt(String(id).slice(1, 9), 36) || 0; }   // 'p' + Date.now() in base 36 + 4 random

    function due(guide, me) {
        return !!(guide && guide.lines && me && !rubyProfiles.picking() && madeAt(me.id) >= Date.parse(guide.since) && !localStorage.getItem(KEY));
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
        root.innerHTML = '<div class="ruby-welcome__card"><h1>' + esc(guide.title.replace('{name}', function () { return me.name; })) + '</h1>' +
            guide.lines.map(function (l) {
                return '<div class="ruby-welcome__line">' + rubyIcons.svg(l.icon) + '<div><b>' + esc(l.title) + '</b><span>' + esc(l.text) + '</span></div></div>';
            }).join('') + '<button class="ruby-welcome__btn">' + esc(guide.button) + '</button></div>';
        var button = root.querySelector('button');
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
            if (e.key === 'Tab') { e.preventDefault(); button.focus(); }
            if (e.key !== 'Enter' && e.key !== 'Escape' && e.key !== ' ') return;
            e.preventDefault();
            if (e.type === 'keydown') done();
        }
        listen(true);
        button.addEventListener('click', done);
        document.body.appendChild(root);
        button.focus({ preventScroll: true });
    }

    // the page's start: "Who's watching?" (profiles.js) opens then too, and picking someone there loads the page again
    function start() {
        var guide = window.lampa_welcome, me = window.rubyProfiles && rubyProfiles.current();
        if (!TV && due(guide, me)) show(guide, me);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
