// "Browse by provider" (desktop/README.md, "Rows"): a Home row of the streaming services' logos, each opening a
// page of what that service has: its logo and name, Movies / TV Shows, then Lampa's own poster grid, most
// popular first. What a service carries differs by country; the United States list is used, the fullest one TMDB has
// (it doesn't matter here where a title streams: the row is a way to browse, playing goes through Play as always).
// Active only where desktop.js is.
(function () {
    // TMDB watch-provider ids and logo paths (watch/providers/movie, region US, checked 2026-12-25). '|' = either:
    // Paramount+ and Peacock are listed once per subscription
    var PROVIDERS = [
        { name: 'Netflix', id: '8', logo: '/rK1KljqmbvO9HQa1PBFLILWah72.png' },
        { name: 'Prime Video', id: '9', logo: '/gMZdpavHmxFNnLpMHwVxfqeux2g.png' },
        { name: 'Disney+', id: '337', logo: '/5eZ872CghnHFLB1j8grszbrx0dx.png' },
        { name: 'Apple TV+', id: '350', logo: '/v9SnyvYt0U3KGgBH3Sbh3z4yODe.png' },
        { name: 'HBO Max', id: '1899', logo: '/skypuy7SXuugIQeYg0IglmzoKaS.png' },
        { name: 'Hulu', id: '15', logo: '/44uAnmSqvA4yBOdbPWN8YgQHjWm.png' },
        { name: 'Paramount+', id: '2303|2616', logo: '/4N4BMd0Mm0kHAmF7RZgL5lW3cwc.png' },
        { name: 'Peacock', id: '386|387', logo: '/a1UIdq5BrkcAxnxcUhFsNbXnxeu.png' },
        { name: 'Crunchyroll', id: '283', logo: '/uFL3c4Cq8M6WoLymlC5Y8bmGytV.png' },
        { name: 'Starz', id: '43', logo: '/h25xjouKmiSmFiiqw0aDXbxGZo7.png' },
        { name: 'AMC+', id: '526', logo: '/wsCUflcmL4dCkzBUaGP8cj1cTkh.png' },
        { name: 'MGM+', id: '34', logo: '/q63Uzpu7JAs566vA2G23Lk7LcID.png' }
    ];
    var KINDS = [{ kind: 'movie', label: 'Movies' }, { kind: 'tv', label: 'TV Shows' }];

    var CSS = [
        // the row is lower than a row of posters: its own remembered height until it's drawn (desktop.js)
        '.items-line--type-ruby-providers{contain-intrinsic-size:auto 15em}',
        '.items-line--type-ruby-providers .mapping--line>*+*{margin-left:0}',
        '.ruby-prov{flex:0 0 auto;width:10em;padding:.3em 0;text-align:center;cursor:pointer}',
        '.ruby-prov__logo{display:block;width:7em;height:7em;margin:0 auto;border-radius:1.5em;background:#1c1c1e;' +
            'box-shadow:0 0 0 1px rgba(255,255,255,.12),0 .2em .6em rgba(0,0,0,.35);transition:transform .22s cubic-bezier(.2,.8,.2,1)}',
        '.ruby-prov:hover .ruby-prov__logo,.ruby-prov.focus .ruby-prov__logo{transform:translateY(-.2em) scale(1.06)}',
        '.ruby-prov__name{margin-top:.8em;font-weight:500;color:var(--rb-text2);transition:color .15s}',
        '.ruby-prov:hover .ruby-prov__name,.ruby-prov.focus .ruby-prov__name{color:var(--rb-text)}',
        // the first logo starts where the row titles and posters start, not half a tile's spare width further in
        '.ruby-prov:first-child{margin-left:-1.5em}',
        '.ruby-provhead{padding:1em 1.5em 2em}',
        '.ruby-provhead__top{display:flex;align-items:center;gap:1.4em}',
        '.ruby-provhead__logo{width:5.4em;height:5.4em;border-radius:1.2em;background:#1c1c1e;box-shadow:0 0 0 1px rgba(255,255,255,.12)}',
        '.ruby-provhead__name{font-size:3.4em;font-weight:700;letter-spacing:-.02em;line-height:1.1}',
        '.ruby-provhead__kinds{display:inline-flex;gap:.2em;margin-top:1.8em;padding:.3em;border-radius:3em;background:var(--rb-fill)}',
        '.ruby-provhead__kind{font:inherit;font-size:1.15em;font-weight:600;color:var(--rb-text2);background:none;border:0;border-radius:3em;padding:.55em 1.4em;cursor:pointer;transition:color .15s}',
        '.ruby-provhead__kind:hover{color:var(--rb-text)}',
        '.ruby-provhead__kind.on{background:#fff;color:#000;cursor:default}'
    ].join('\n');

    function logo(p) { return Lampa.TMDB.image('t/p/w342' + p.logo); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        e.className = cls;
        if (text) e.textContent = text;
        return e;
    }
    function img(p, cls) {
        var i = el('img', cls);
        i.alt = '';
        i.src = logo(p);
        return i;
    }

    function page(p, kind) {
        return {
            // no news and talk shows among the series: daily ones top every list by popularity
            url: 'discover/' + kind + '?with_watch_providers=' + encodeURIComponent(p.id) +
                '&watch_region=US&with_watch_monetization_types=flatrate&sort_by=popularity.desc' + (kind === 'tv' ? '&without_genres=10763,10767' : ''),
            title: p.name, component: 'category_full', source: 'tmdb', card_type: true, page: 1
        };
    }
    // the provider and kind a page shows, read from its address so that it also works after a reload
    function shown(object) {
        var m = /^discover\/(movie|tv)\?with_watch_providers=([^&]+)/.exec((object && object.url) || '');
        var id = m && decodeURIComponent(m[2]), p = m && PROVIDERS.filter(function (x) { return x.id === id; })[0];
        return p ? { p: p, kind: m[1] } : null;
    }

    // a logo in the row, with the methods Lampa calls on a card (app.min.js Utils.createInstance, Items)
    function tile(item) {
        var root = el('div', 'ruby-prov selector layer--visible layer--render');
        root.appendChild(img(item.ruby_provider, 'ruby-prov__logo'));
        root.appendChild(el('div', 'ruby-prov__name', item.ruby_provider.name));
        root.addEventListener('hover:enter', function () { Lampa.Activity.push(page(item.ruby_provider, 'movie')); });
        var none = function () {};
        return {
            data: item, params: item.params, use: none, emit: none, create: none, visible: none, update: none,
            render: function (js) { return js ? root : window.$(root); },
            destroy: function () { root.remove(); }
        };
    }

    function row() {
        if (!rubyDesktop.active()) return;
        var load = function (call) {
            call({
                title: 'Browse by provider',
                results: PROVIDERS.map(function (p) { return { ruby_provider: p, params: { createInstance: tile } }; }),
                params: { type: 'ruby-providers', items: { view: PROVIDERS.length } },
                ruby_keep: true
            });
        };
        load.ruby_order = 4;
        return load;
    }

    // the page's logo, name and Movies / TV Shows, above the posters and scrolling with them
    function head(object) {
        var at = shown(object), root = at && rubyDesktop.active() && object.activity && object.activity.render(true);
        var body = root && root.querySelector('.scroll__body');
        if (!body || body.querySelector('.ruby-provhead')) return;
        var box = el('div', 'ruby-provhead'), top = el('div', 'ruby-provhead__top'), kinds = el('div', 'ruby-provhead__kinds');
        top.appendChild(img(at.p, 'ruby-provhead__logo'));
        top.appendChild(el('div', 'ruby-provhead__name', at.p.name));
        KINDS.forEach(function (k) {
            var b = el('button', 'ruby-provhead__kind' + (k.kind === at.kind ? ' on' : ''), k.label);
            b.addEventListener('click', function () {
                if (k.kind !== at.kind) Lampa.Activity.replace(page(at.p, k.kind), true);
            });
            kinds.appendChild(b);
        });
        box.appendChild(top);
        box.appendChild(kinds);
        body.insertBefore(box, body.firstChild);
        toTop(body);
    }
    // Lampa focuses the first poster once they arrive and scrolls it to the top, past the logo and the buttons: with
    // the focus in the first row the page stays at its top
    function toTop(body) {
        var scroll = body.closest('.scroll').Scroll, update = scroll && scroll.update;
        if (!update) return;
        scroll.update = function (card) {
            var c = card && card.jquery ? card[0] : card, first = body.querySelector('.card');
            if (c && first && c.offsetTop <= first.offsetTop) return scroll.reset();
            return update.apply(this, arguments);
        };
    }

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.ContentRows || !Lampa.Listener || !Lampa.Activity || !Lampa.TMDB || !window.rubyDesktop || !rubyDesktop.active) return;
        clearInterval(t);
        if (Lampa.Platform.tv()) return;
        var style = document.createElement('style');
        style.id = 'ruby-providers';
        style.textContent = CSS;
        document.head.appendChild(style);
        Lampa.ContentRows.add({ name: 'ruby_providers', title: 'Browse by provider', index: 0, screen: ['main'], call: row });
        Lampa.Listener.follow('activity', function (e) { if (e.type === 'create' && e.component === 'category_full') head(e.object); });
        var now = Lampa.Activity.active && Lampa.Activity.active();
        if (now && now.component === 'category_full') head(now);
    }, 100);
})();
