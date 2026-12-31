// Download (desktop/README.md "Download"): a title page button that makes the film, or an episode, into an MP4
// to keep on this device for watching offline (server/remux/download.js); on an iPhone it lands in Files.
//   1. The server finds the copy, the one Play would start in 1080p, and builds the file. (One that can't search has
//      Play's own flow find it here: rubyPlay.download, then begin.)
//   2. The button shows how far it is ("34% · 12 min left"), also after leaving and coming back.
//   3. Then "Save to this device". A note says so wherever you are in the app, on the device that asked for it.
// Files are kept on the server for 3 days, shared by everyone: one made by someone else is ready at once.
// Computers and phones with the remux service (Settings → TorrServer → transcoding), not TVs.
(function () {
    // POLL_MS: on the title page. MINE_MS: elsewhere, while something asked for here is being made
    var POLL_MS = 5000, MINE_MS = 20000, MINE = 'ruby_downloads';
    var jobs = [], asking = {}, timer = 0;

    function base() { return Lampa.Torserver.url() + '/gst/'; }
    function available() { return !Lampa.Platform.tv() && !!Lampa.Storage.field('torrserver_gts') && !!Lampa.Torserver.url(); }
    function kindOf(card) { return card.original_name || card.first_air_date ? 'tv' : 'movie'; }
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function gb(bytes) { return bytes < 1e9 ? Math.max(1, Math.round(bytes / 1e6)) + ' MB' : (bytes / 1e9).toFixed(1) + ' GB'; }
    function busy(j) { return j.state !== 'ready' && j.state !== 'failed'; }

    // the file's name on the device: "Gladiator (2000)", "Severance S01E03"
    function nameOf(card, target) {
        var title = card.title || card.name || 'Film';
        if (target) return title + ' S' + pad(target.season) + 'E' + pad(target.episode);
        var year = (card.release_date || '').slice(0, 4);
        return title + (year ? ' (' + year + ')' : '');
    }
    // (Lampa's notes and lists are HTML)
    function named(j) { return $('<i>').text(j.name).html(); }
    function episodeOf(j) { return j.season ? 'S' + j.season + ' E' + j.episode : ''; }

    function left(s) {
        var min = Math.max(1, Math.round(s / 60));
        return min < 60 ? min + ' min left' : Math.floor(min / 60) + ' h ' + (min % 60 ? min % 60 + ' min ' : '') + 'left';
    }
    // short: on the button
    function label(j, short) {
        if (j.state === 'ready') return 'Ready · ' + gb(j.size);
        if (j.state === 'failed') return short ? 'Download failed' : j.error;
        if (j.state === 'queued') return short ? 'Waiting' : 'Waiting for another download to finish';
        if (j.state === 'finding') return 'Finding a copy…';
        if (j.state === 'fetching') return (short ? '' : 'Preparing ') + Math.floor(j.progress * 100) + '%' + (j.left ? ' · ' + left(j.left) : '');
        return j.state === 'finishing' ? 'Almost ready' : 'Adding subtitles';
    }

    var names = null;
    function language(code) {
        try { names = names || new Intl.DisplayNames(['en'], { type: 'language' }); return names.of(code); }
        catch (e) { return { en: 'English', bg: 'Bulgarian', ru: 'Russian', it: 'Italian', ja: 'Japanese' }[code] || code; }
    }
    // one entry per language: it can have two tracks (the file's own subtitles and a second one)
    function languages(codes) {
        return (codes || []).filter(function (l, i, all) { return l && all.indexOf(l) === i; }).map(language).join(', ');
    }
    function inside(j) {
        var audio = languages(j.audio), subs = languages(j.subs);
        return [j.res ? (j.res === 2160 ? '4K' : j.res + 'p') : '', gb(j.size), audio ? 'audio: ' + audio : '', subs ? 'subtitles: ' + subs : 'no subtitles']
            .filter(Boolean).join(' · ');
    }

    function forCard(card) {
        return jobs.filter(function (j) { return String(j.tmdb) === String(card.id) && j.kind === kindOf(card); })
            .sort(function (a, b) { return (a.season - b.season) || (a.episode - b.episode); });
    }

    // an answer that isn't the list (the service restarting) leaves what was known
    // a server that doesn't answer: said after 15 s, not waited for on and on
    function answer(asked) {
        return Promise.race([asked, new Promise(function (ok, no) { setTimeout(function () { no(new Error('The server didn\'t answer')); }, 15000); })]);
    }

    function refresh(done) {
        answer(fetch(base() + 'downloads', { cache: 'no-store' }))
            .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
            .then(function (list) { jobs = list; tell(); }, function () {})
            .then(function () { if (done) done(); });
    }

    function call(path, body) {
        return answer(fetch(base() + path, { method: 'POST', body: JSON.stringify(body || {}), headers: { 'Content-Type': 'application/json' } }))
            .then(function (r) {
                return r.json().catch(function () { return {}; }).then(function (v) {
                    if (!r.ok) { var e = new Error(v.error || 'The server didn\'t answer'); e.status = r.status; throw e; }
                    return v;
                });
            });
    }

    // What this device asked for: a note once it's ready or failed, not over a playing video
    function mine() { try { return JSON.parse(localStorage.getItem(MINE) || '[]'); } catch (e) { return []; } }
    function keep(list) { try { localStorage.setItem(MINE, JSON.stringify(list.slice(-30))); } catch (e) { /* no storage: no note */ } }
    var mineTimer = 0;
    function tell() {
        clearTimeout(mineTimer);
        var ids = mine();
        if (!ids.length) return;
        var wait = [];
        ids.forEach(function (id) {
            var j = jobs.filter(function (x) { return x.id === id; })[0];
            if (!j) return;                         // deleted
            if (busy(j) || Lampa.Player.opened()) return wait.push(id);
            Lampa.Noty.show(j.state === 'ready' ? '"' + named(j) + '" is ready to save' : '"' + named(j) + '" couldn\'t be downloaded. ' + j.error, { time: 7000 });
        });
        keep(wait);
        if (wait.length) mineTimer = setTimeout(function () { refresh(paint); }, MINE_MS);
    }

    function added(j) {
        jobs = jobs.filter(function (x) { return x.id !== j.id; }).concat(j);
        if (busy(j)) {
            keep(mine().filter(function (id) { return id !== j.id; }).concat(j.id));
            Lampa.Noty.show('Getting "' + named(j) + '" ready. You can leave this page: a note tells you when it\'s done');
        } else if (j.state === 'ready') Lampa.Noty.show('"' + named(j) + '" is ready to save');
        refresh(paint);
    }
    function request(card, target, file) {
        var body = { tmdb: card.id, kind: kindOf(card), season: target ? target.season : null, episode: target ? target.episode : null,
            lang: rubyPlay.audio(card) === 'ja' ? 'ja' : 'en', name: nameOf(card, target) };
        for (var k in file) body[k] = file[k];
        asking[card.id] = true;
        paint();
        call('download', body).then(function (j) {
            delete asking[card.id];
            added(j);
        }, function (e) {
            delete asking[card.id];
            paint();
            // no search on the server: this browser's own
            if (e.status === 503 && !file) return rubyPlay.download(card, target);
            Lampa.Noty.show('Couldn\'t start the download. ' + (e.status ? e.message : 'The server didn\'t answer') + '. Try again in a minute');
        });
    }
    function start(card, target) {
        if (asking[card.id]) return;
        if (kindOf(card) !== 'tv' || target) return request(card, target);
        asking[card.id] = true;
        paint();
        rubyResume.where(card, function (r) { request(card, { season: r.season, episode: r.episode }); });
    }
    // from play.js once the release is open in TorrServer and the file is known
    function begin(element, card, target) { request(card, target, { hash: element.torrent_hash, index: element.id }); }

    // the browser's own download (on an iPhone Safari asks, then it goes to Files → Downloads)
    function save(j) {
        var a = document.createElement('a');
        a.href = base() + j.url;
        a.download = '';
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    // a series: the episode after the last one downloaded (TMDB's season sizes), else where you are (play.js)
    function nextTarget(card, list) {
        var last = list.filter(function (j) { return j.season; }).pop();
        if (!last) return null;
        var season = (card.seasons || []).filter(function (s) { return s.season_number === last.season; })[0];
        if (season && last.episode < season.episode_count) return { season: last.season, episode: last.episode + 1 };
        var later = (card.seasons || []).filter(function (s) { return s.season_number === last.season + 1 && s.episode_count; })[0];
        return later ? { season: later.season_number, episode: 1 } : null;
    }

    function menu(card) {
        var list = forCard(card), back = Lampa.Controller.enabled().name;
        if (!list.length) return start(card);
        if (kindOf(card) !== 'tv') return actions(card, list[0], back);
        var next = nextTarget(card, list);
        var items = list.map(function (j) { return { title: episodeOf(j) || named(j), subtitle: label(j), job: j }; });
        items.push({ title: next ? 'Download S' + next.season + ' E' + next.episode : 'Download an episode', subtitle: next ? 'The next one' : 'Where you are in the series', start: true });
        Lampa.Select.show({
            title: 'Downloads',
            items: items,
            onBack: function () { Lampa.Controller.toggle(back); },
            onSelect: function (a) {
                if (!a.start) return actions(card, a.job, back);
                Lampa.Controller.toggle(back);
                start(card, next);
            }
        });
    }

    function actions(card, j, back) {
        var items = [];
        if (j.state === 'ready') {
            items.push({ title: 'Save to this device', subtitle: inside(j), save: true });
            items.push({ title: 'Delete from the server', subtitle: (j.expires ? 'It goes by itself on ' + new Date(j.expires).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) + '. ' : '') +
                'Copies already saved stay', remove: true });
        } else if (j.state === 'failed') {
            items.push({ title: j.error, separator: true });
            items.push({ title: 'Try again', again: true });
            items.push({ title: 'Remove', remove: true });
        } else items.push({ title: 'Stop preparing', remove: true });
        Lampa.Select.show({
            title: (episodeOf(j) ? episodeOf(j) + ' · ' : '') + (j.state === 'failed' ? 'Download failed' : label(j)),
            items: items,
            onBack: function () { Lampa.Controller.toggle(back); },
            onSelect: function (a) {
                Lampa.Controller.toggle(back);
                if (a.save) return save(j);
                if (a.again) return start(card, j.season ? { season: j.season, episode: j.episode } : null);
                if (!a.remove) return;
                keep(mine().filter(function (id) { return id !== j.id; }));
                call('download/' + j.id + '/cancel').then(function () { refresh(paint); }, function (e) {
                    if (e.status === 404) return refresh(paint);
                    Lampa.Noty.show('Couldn\'t do that just now. Try again in a minute');
                });
            }
        });
    }

    // the button's text: what's happening with this title's downloads
    var current = null;   // { card, button }
    function paint() {
        clearTimeout(timer);
        if (!current || !document.body.contains(current.button)) return (current = null);
        var list = forCard(current.card), asked = asking[current.card.id];
        // a film with nothing to play (play.js later) has nothing to download either, but for a copy made earlier
        var none = !!current.nothing && !list.length;
        current.button.classList.toggle('hide', none);
        if (none) rubyPlay.passFocus(current.button);
        var of = function (state) { return list.filter(function (j) { return j.state === state; }); };
        // (the one furthest along, when several episodes are being made)
        var going = list.filter(busy).sort(function (a, b) { return (b.state !== 'queued') - (a.state !== 'queued') || b.progress - a.progress; })[0];
        var ready = of('ready'), failed = of('failed')[0];
        var text = going ? label(going, true) : asked ? 'Finding a copy…' : ready.length > 1 ? ready.length + ' ready' : ready.length ? 'Ready to save' : failed ? label(failed, true) : 'Download';
        current.button.querySelector('span').textContent = text;
        if (going) timer = setTimeout(function () { refresh(paint); }, POLL_MS);
    }

    function addButton(card, root) {
        var buttons = root.querySelector('.full-start-new__buttons');
        if (!buttons || buttons.querySelector('.button--ruby-download')) return;
        var b = document.createElement('div');
        b.className = 'full-start__button selector button--ruby-download';
        b.innerHTML = rubyIcons.svg('download') + '<span>Download</span>';
        var play = buttons.querySelector('.button--play');
        buttons.insertBefore(b, play ? play.nextSibling : buttons.firstChild);
        // (what is known shows at once; the list is asked for again only when there was none, for one made elsewhere)
        $(b).on('hover:enter', function () {
            if (forCard(card).length) return menu(card);
            if (asking[card.id]) return;
            // the button answers the tap at once, not when the server has (0.7 s and more over a tunnel, 2026-12-31)
            asking[card.id] = true;
            paint();
            refresh(function () {
                delete asking[card.id];
                // (one made elsewhere has a menu: not over the page gone to meanwhile)
                if (!forCard(card).length || document.body.contains(b)) menu(card);
                paint();
            });
        });
        show(card, b);
    }

    function show(card, button) {
        current = { card: card, button: button };
        refresh(paint);
        if (kindOf(card) === 'movie') rubyPlay.later(card, function (why) { nothing(card, why); });
    }
    function nothing(card, why) {
        if (!current || current.card.id !== card.id || kindOf(card) !== 'movie') return;
        current.nothing = why;
        paint();
    }

    function init() {
        var s = document.createElement('style');
        s.id = 'ruby-download';
        s.textContent = '.full-start-new__buttons .button--ruby-download span{display:inline!important}' +
            '.button--ruby-download .ruby-icon{width:1.5em!important;height:1.5em!important}';
        document.head.appendChild(s);
        Lampa.Listener.follow('full', function (e) {
            if (e.type !== 'complite' || !e.object || !e.object.activity || !available()) return;
            var root = e.object.activity.render(true), card = e.data && e.data.movie;
            root = root.jquery ? root[0] : root;
            if (card && card.id) addButton(card, root);
        });
        Lampa.Listener.follow('ruby_later', function (e) { nothing(e.movie, e.why); });
        // back to an already-built title page: its button is current again
        Lampa.Listener.follow('activity', function (e) {
            if (e.type !== 'start' || e.component !== 'full' || !e.object || !e.object.activity) return;
            var root = e.object.activity.render(true);
            root = root.jquery ? root[0] : root;
            var b = root.querySelector('.button--ruby-download');
            if (b && e.object.card) show(e.object.card, b);
        });
        // a phone unlocked, a tab come back to: how far it is now, and the note about what finished meanwhile
        document.addEventListener('visibilitychange', function () { if (!document.hidden && available() && (current || mine().length)) refresh(paint); });
        Lampa.Player.listener.follow('destroy', function () { if (mine().length) setTimeout(tell, 1500); });
        if (available() && mine().length) refresh(paint);
    }

    window.rubyDownload = { begin: begin };

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Listener || !Lampa.Torserver || !Lampa.Select || !Lampa.Player || !window.rubyPlay || !window.rubyResume || !window.rubyIcons || !window.$) return;
        clearInterval(t);
        init();
    }, 100);
})();
