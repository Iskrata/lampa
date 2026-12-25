// Home rows with an idea behind them (desktop/README.md, "Rows"), next to "Picked for you" (personal.js):
//   * "Top 10 today": films and series together, each with its place as a large outlined number. In place of Lampa's
//     "Trending today", the same list with films only and no order to see (rows.js takes that one out)
//   * "Christmas films", 1 December to 6 January, like the snow
//   * "Because you watched X": related titles of the last one this profile watched; the name opens a list of
//     the last ones, to see another one's
// Active only where desktop.js is.
(function () {
    var TOP = 10, SEEDS = 8, TRIES = 3, MIN = 6, GIVE_UP_MS = 9000;
    var CHRISTMAS = 'discover/movie?with_keywords=207317&sort_by=popularity.desc&vote_count.gte=300';

    var CSS = [
        // the place in the list: counted by CSS, so it is there however and whenever Lampa builds a card. It stands left
        // of the poster and goes a little under it (the poster comes later in the page, so it is painted over it)
        '.items-line--type-ruby-top .scroll__body{counter-reset:ruby-top}',
        '.items-line--type-ruby-top .card{counter-increment:ruby-top;margin-left:6.6em!important}',
        '.items-line--type-ruby-top .card:first-child{margin-left:5.2em!important}',
        '.items-line--type-ruby-top .card:nth-child(10){margin-left:10.6em!important}',
        '.items-line--type-ruby-top .card::before{content:counter(ruby-top);position:absolute;right:calc(100% - .09em);top:.69em;font-size:13em;line-height:.8;font-weight:800;' +
            'letter-spacing:-.06em;color:transparent;-webkit-text-stroke:.014em rgba(255,255,255,.5);pointer-events:none;' +
            'font-family:"Helvetica Neue",Helvetica,Arial,sans-serif}',
        // the numbers stand on the poster's bottom edge; a phone's posters are lower (desktop.js)
        '@media (max-width: 600px){.items-line--type-ruby-top .card::before{top:.36em}}',
        '.ruby-because{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;display:inline-flex;align-items:center;gap:.25em;max-width:100%}',
        '.ruby-because__name{border-bottom:1px solid rgba(255,255,255,.45);transition:border-color .15s}',
        '.ruby-because:hover .ruby-because__name{border-color:#fff}',
        '.ruby-because .ruby-icon{color:var(--rb-text2)}',
        '.ruby-because--wait .scroll__body{opacity:.35;transition:opacity .2s}'
    ].join('\n');

    function nameOf(c) { return c.title || c.name || ''; }
    function key(c) { return rubyDesktop.kind(c) + ':' + c.id; }
    // a row that never answers would hold back the five others Lampa loads with it (app.min.js partNext)
    function inTime(call) {
        var over = false, finish = function (json) { if (!over) { over = true; call(json || { results: [] }); } };
        setTimeout(finish, GIVE_UP_MS);
        return finish;
    }
    // TMDB through Lampa, like its own rows: its cache (counted in minutes), its filters, each title marked with its source
    function tmdb(path, hours, done) {
        Lampa.Api.sources.tmdb.get(path, {}, done, function () { done(null); }, { life: hours * 60 });
    }

    function top() {
        return function (call) {
            call = inTime(call);
            tmdb('trending/all/day', 6, function (json) {
                var list = ((json && json.results) || []).filter(function (r) { return r.media_type !== 'person' && r.poster_path; }).slice(0, TOP);
                call({ title: 'Top 10 today', results: list, params: { type: 'ruby-top', items: { view: TOP } }, ruby_keep: true });
            });
        };
    }

    function christmas() {
        if (!rubyDesktop.christmas()) return;
        return function (call) {
            call = inTime(call);
            tmdb(CHRISTMAS, 48, function (json) {
                if (json) json.title = 'Christmas films';
                call(json);
            });
        };
    }

    // what this profile watched, the last one first, without what it gave a thumbs down
    function watched() {
        var rated = Lampa.Storage.get('ruby_ratings', '{}') || {};
        return (Lampa.Favorite.get({ type: 'history' }) || []).filter(function (c) {
            return c && c.id && nameOf(c) && !(rated[key(c)] && rated[key(c)].r < 0);
        });
    }
    function relatedTo(seed, done) {
        var seen = {};
        (Lampa.Favorite.get({ type: 'history' }) || []).forEach(function (c) { if (c && c.id) seen[key(c)] = true; });
        rubyDesktop.related(seed, function (list) { done(list.filter(function (r) { return !seen[key(r)]; }).map(function (r) { return Object.assign({}, r); })); });
    }

    var chosen = null;   // picked from the list: kept when Home is built again, until the page is reloaded
    function because() {
        var seeds = watched().slice(0, SEEDS);
        if (!seeds.length) return;
        if (chosen) seeds = [chosen].concat(seeds.filter(function (c) { return key(c) !== key(chosen); }));
        return function (call) {
            call = inTime(call);
            // little is related to some titles: then the one watched before it
            (function next(i) {
                if (i >= Math.min(seeds.length, TRIES)) return call();
                relatedTo(seeds[i], function (list) {
                    if (list.length < MIN) return next(i + 1);
                    call({ title: 'Because you watched', results: list, ruby_because: seeds[i] });
                });
            })(0);
        };
    }

    function head(line) {
        var title = line.render(true).querySelector('.items-line__title');
        if (!title || title.querySelector('.ruby-because')) return;
        var many = watched().length > 1, b = document.createElement(many ? 'button' : 'span'), name = document.createElement('span');
        if (many) { b.className = 'ruby-because'; name.className = 'ruby-because__name'; }
        name.textContent = nameOf(line.data.ruby_because);
        b.appendChild(name);
        title.appendChild(document.createTextNode(' '));
        title.appendChild(b);
        if (!many) return;
        b.insertAdjacentHTML('beforeend', rubyIcons.svg('caret'));
        b.addEventListener('click', function () { choose(line, name); });
    }

    function choose(line, name) {
        var back = Lampa.Controller.enabled().name;
        function close() { Lampa.Controller.toggle(back === 'select' ? 'content' : back); }
        rubyDesktop.centred();
        Lampa.Select.show({
            title: 'Because you watched',
            items: watched().slice(0, SEEDS).map(function (c) { return { title: nameOf(c), selected: key(c) === key(line.data.ruby_because), card: c }; }),
            onSelect: function (a) { close(); if (key(a.card) !== key(line.data.ruby_because)) change(line, name, a.card); },
            onBack: close
        });
    }

    // the same row with another title's cards (Lampa has no way to fill a built row again)
    function change(line, name, seed) {
        var root = line.render(true), scroll = line.scroll.render(true);
        root.classList.add('ruby-because--wait');
        relatedTo(seed, function (list) {
            root.classList.remove('ruby-because--wait');
            if (!list.length) return Lampa.Noty.show('Nothing like ' + nameOf(seed) + ' found');
            chosen = seed;
            name.textContent = nameOf(seed);
            line.items.splice(0).forEach(function (i) { i.destroy(); });
            line.data.ruby_because = seed;
            line.data.results = list;
            line.active = 0;
            line.last = null;
            line.scroll.reset();
            scroll.scrollLeft = 0;
            scroll._rubyBuilt = false;   // desktop.js: the rest is built on the first sideways scroll
            list.slice(0, line.view).forEach(function (r) { line.emit('createAndAppend', r); });
            Lampa.Layer.visible(scroll);
        });
    }

    // order: where rows.js puts them, above Lampa's own rows
    function row(name, title, order, build) {
        Lampa.ContentRows.add({
            name: name, title: title, index: 0, screen: ['main'],
            call: function () {
                var load = rubyDesktop.active() && build();
                if (!load) return;
                load.ruby_order = order;
                return load;
            }
        });
    }

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.ContentRows || !Lampa.Listener || !Lampa.Favorite || !Lampa.Storage || !Lampa.Api || !window.rubyIcons ||
            !window.rubyDesktop || !rubyDesktop.related) return;
        clearInterval(t);
        if (Lampa.Platform.tv()) return;
        var style = document.createElement('style');
        style.id = 'ruby-suggest';
        style.textContent = CSS;
        document.head.appendChild(style);
        row('ruby_top', 'Top 10 today', 1, top);
        row('ruby_christmas', 'Christmas films', 2, christmas);
        row('ruby_because', 'Because you watched', 3, because);
        Lampa.Listener.follow('line', function (e) { if (e.type === 'create' && e.data && e.data.ruby_because) head(e.line); });
    }, 100);
})();
