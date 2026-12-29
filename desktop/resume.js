// Where you are in a series (desktop/README.md, "Where you are in a series"). Loaded by index.html before
// play.js. rubyResume.where(show) reads the progress Lampa already saves per episode (Lampa.Timeline,
// file_view, which profiles.js keeps per profile) and says what to play next: the episode last watched if
// it isn't finished, else the one after it, else S1 E1. Without any progress here, the profile's Trakt
// progress (rubyTrakt.showProgress) stands in. A title page shows it: the Play button says "Resume" or
// "Play", and a line under the ratings says "S2 E5 · 23 min left" or "Next: S2 E6" (films: "1 h 2 min left"). That line takes
// the place of the Trakt plugin's watched status ("Unwatched"), whose menu still opens on click. play.js's
// Play starts the same episode. Runs everywhere play.js does (TV too).
(function () {
    // an episode at or past this is finished: Lampa's player doesn't resume it either (app.min.js player
    // Timeline init: it seeks to the saved time only while percent < 90)
    var FINISHED = 90;
    var shows = {};        // TMDB id -> the show's details (seasons, last aired episode), for the session
    var traktSeen = {};    // TMDB id -> { at, progress }: Trakt asked at most once a minute per show

    // the key Lampa saves an episode's progress under (its torrent/online players hash the same string)
    function hash(card, s, e) {
        return Lampa.Utils.hash([s, s > 10 ? ':' : '', e, card.original_name || card.original_title].join(''));
    }

    // a card from a list (the billboard) has no seasons: the show's TMDB details have them
    function details(card, done) {
        if (card.seasons && card.seasons.length && 'last_episode_to_air' in card) return done(card);
        if (shows[card.id]) return done(shows[card.id]);
        rubyDesktop.tmdb('tv/' + card.id, function (d) {
            if (d && d.seasons) shows[card.id] = d;
            done(d && d.seasons ? d : card);
        });
    }

    // every aired episode in order, as TMDB numbers them (seasons' episode counts up to the last aired one)
    function aired(d) {
        var last = d.last_episode_to_air, out = [];
        (d.seasons || []).slice().sort(function (a, b) { return a.season_number - b.season_number; }).forEach(function (s) {
            var n = s.episode_count || 0;
            if (!s.season_number) return;   // specials
            if (last && s.season_number > last.season_number) n = 0;
            else if (last && s.season_number === last.season_number) n = Math.min(n, last.episode_number);
            for (var e = 1; e <= n; e++) out.push({ season: s.season_number, episode: e });
        });
        return out;
    }

    function runtime(d) {
        var r = (d.episode_run_time && d.episode_run_time[0]) || (d.last_episode_to_air && d.last_episode_to_air.runtime);
        return r ? r * 60 : 0;
    }

    // a place saved without the video's length (AirPlay, startat.js keepLength) has a time and 0 % or 1 %: its percent
    // from the runtime, under FINISHED since nobody knows where it ends
    function known(v, secs) {
        if (!v || v.duration > 0 && isFinite(v.duration)) return v;
        v.duration = 0;
        if (v.time > 10 && !(v.percent > 1))
            v.percent = secs ? Math.max(1, Math.min(FINISHED - 1, Math.round(v.time / secs * 100))) : 1;
        return v;
    }

    // `at`, the furthest episode, unless the episodes before it were watched after it: the furthest of those then. Only with
    // three of them in a row, as one or two are a tab left open (where) or an old favourite seen again, which never take
    // you back; or when nothing has aired past a finished `at`, where it only says "Watched all". Someone saw The Rookie's
    // finale, S8E18, then season 8 from its start: Play and every warm-up went to S1E1 for 15 episodes, and Continue
    // watching left the show out (2026-12-25)
    function rewatching(views, at) {
        var end = views[at].updated, since = function (i) { return i >= 0 && views[i].percent > 0 && views[i].updated > end; };
        var i = at - 1, run = 0;
        if (!end) return at;
        while (i >= 0 && !since(i)) i--;
        if (i < 0) return at;
        while (since(i - run)) run++;
        return run >= 3 || at === views.length - 1 && views[at].percent >= FINISHED ? i : at;
    }

    // -> { state: 'new'|'continue'|'next'|'done', season, episode (what to play), percent, left (s),
    //      last: {season, episode} (last watched), count (aired episodes), from: 'lampa'|'trakt'|null }
    function where(card, done) {
        details(card, function (d) {
            var eps = aired(d), at = -1, latest = -1, views = [];
            var first = eps[0] || { season: 1, episode: 1 };
            var out = function (state, ep, extra) {
                var r = { state: state, season: ep.season, episode: ep.episode, percent: 0, left: 0, last: null, count: eps.length, from: null };
                for (var k in extra) r[k] = extra[k];
                done(r);
            };
            // the furthest episode with progress: an earlier one saved later (a rewatch, a tab left open on an
            // old episode) never takes you back (2026-10-25: a stale tab re-saved S1E17 and Play left S2E8 for it;
            // until then the newest `updated` stamp won). The newest stamp still orders "Continue watching".
            eps.forEach(function (ep, i) {
                var v = views[i] = known(Lampa.Timeline.view(hash(card.original_name ? card : d, ep.season, ep.episode)), runtime(d));
                if (v.percent > 0) { at = i; latest = Math.max(latest, v.updated || 0); }
            });
            if (at < 0) return fromTrakt(d, eps, first, out);
            at = rewatching(views, at);
            var v = views[at], ep = eps[at];
            if (v.percent < FINISHED) {
                var left = v.duration ? v.duration - v.time : runtime(d) * (1 - v.percent / 100);
                return out('continue', ep, { percent: v.percent, time: v.time || 0, left: Math.max(0, Math.round(left)), last: ep, from: 'lampa', updated: latest });
            }
            out(eps[at + 1] ? 'next' : 'done', eps[at + 1] || first, { last: ep, from: 'lampa', updated: latest });
        });
    }

    function fromTrakt(d, eps, first, out) {
        var seen = traktSeen[d.id];
        var use = function (p) {
            var last = p && p.last_episode, next = p && p.next_episode;
            var lastEp = last ? { season: last.season, episode: last.number } : null;
            if (!p || !p.completed || !lastEp) return out('new', first);
            var nextEp = next && eps.filter(function (e) { return e.season === next.season && e.episode === next.number; })[0];
            if (nextEp) return out('next', nextEp, { last: lastEp, from: 'trakt' });
            out(p.completed >= p.aired ? 'done' : 'new', first, { last: lastEp, from: 'trakt' });
        };
        if (!window.rubyTrakt || !rubyTrakt.connected()) return out('new', first);
        if (seen && Date.now() - seen.at < 60000) return use(seen.progress);
        rubyTrakt.showProgress(d.id, function (p) { traktSeen[d.id] = { at: Date.now(), progress: p }; use(p); });
    }

    // ---- the title page

    function se(ep) { return 'S' + ep.season + ' E' + ep.episode; }

    // "Play" or "Resume", as on Netflix; which episode goes on the line under the ratings (simplicity review
    // 2026-10-20: the button said "Watch" on films, "Play S1 E1" / "Continue S2 E5" on series)
    function label(r) { return r.state === 'continue' ? 'Resume' : 'Play'; }

    function status(r) {
        if (r.state === 'continue') {
            var mins = Math.round(r.left / 60), left = mins >= 60 ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min left' : mins + ' min left';
            return (r.season ? se(r) + ' · ' : '') + (mins >= 1 ? left : r.percent + '% watched') +
                '<span class="ruby-resume__bar"><i style="width:' + r.percent + '%"></i></span>';
        }
        if (r.state === 'next') return 'Next: ' + se(r);
        if (r.state === 'done') return 'Watched all ' + r.count + ' episodes';
        return '';
    }

    var page = null;    // { root, card, result } of the series page on screen

    // the status line: inside the Trakt plugin's watched-status line when it is there (its own text
    // hidden), else a line of its own under the ratings. Idempotent: the observer below calls it again
    // whenever the plugin replaces its line.
    function paint() {
        if (!page || !page.result) return;
        var right = page.root.querySelector('.full-start-new__right');
        if (!right) return;
        var html = status(page.result), trakt = right.querySelector('.full-start-new__details.trakt');
        var own = right.querySelector('.ruby-resume-line'), el = right.querySelector('.ruby-resume');
        if (!html) {
            if (el) el.remove();
            if (own) own.remove();
            if (trakt) trakt.classList.remove('ruby-resumed');
            return;
        }
        if (!el) { el = document.createElement('span'); el.className = 'ruby-resume'; }
        if (el.innerHTML !== html) el.innerHTML = html;
        var host = trakt;
        if (trakt) {
            if (own) own.remove();
            trakt.classList.add('ruby-resumed');
        } else {
            if (!own) {
                own = document.createElement('div');
                own.className = 'full-start-new__details ruby-resume-line';
                var rate = right.querySelector('.full-start-new__rate-line');
                right.insertBefore(own, rate ? rate.nextSibling : right.firstChild);
            }
            host = own;
        }
        if (el.parentNode !== host) host.appendChild(el);
    }

    // a film's place: Lampa keeps it under the original title (app.min.js Torserver.parse hash_string)
    function film(card) {
        var v = known(Lampa.Timeline.view(Lampa.Utils.hash(card.original_title || card.title || '')), (card.runtime || 0) * 60);
        if (!v || !v.percent || v.percent >= FINISHED) return { state: 'start' };
        return { state: 'continue', percent: v.percent, time: v.time || 0, left: Math.max(0, (v.duration || (card.runtime || 0) * 60) - (v.time || 0)), updated: v.updated || 0 };
    }

    var observer = null;
    function render(root, card) {
        if (!window.rubyPlay || !rubyPlay.on()) return;   // Play opens Lampa's own torrent list then
        root = root && root.jquery ? root[0] : root;
        if (!root || !card || !card.id) return;
        if (!page || page.root !== root) {
            page = { root: root, card: card, result: null };
            if (!observer) observer = new MutationObserver(paint);
            observer.disconnect();
            var right = root.querySelector('.full-start-new__right');
            if (right) observer.observe(right, { childList: true });
        }
        var mine = page;
        var find = isShow(card) ? where : function (c, done) { done(film(c)); };
        find(card, function (r) {
            if (page !== mine || !document.body.contains(root)) return;
            mine.result = r;
            var btn = root.querySelector('.full-start-new__buttons .button--play span');
            if (btn) btn.textContent = label(r);
            paint();
            // nothing to play: a message in Play's place (play.js later)
            rubyPlay.later(card, function (why) { if (page === mine && mine.result === r) playable(why); }, target(r));
        });
    }

    function target(r) { return r.season ? { season: r.season, episode: r.episode } : null; }
    function playable(why) {
        var play = page.root.querySelector('.full-start-new__buttons .button--play');
        if (!play || !why && !play.parentNode.querySelector('.ruby-later')) return;
        rubyPlay.inPlace(play, why, target(page.result));
    }

    function css() {
        var s = document.createElement('style');
        s.id = 'ruby-resume';
        s.textContent = [
            '.full-start-new__details.trakt.ruby-resumed>span:not(.ruby-resume){display:none}',
            '.ruby-resume{display:inline-flex;align-items:center}',
            '.ruby-resume__bar{display:inline-block;width:7em;height:.28em;margin-left:.8em;border-radius:.2em;background:rgba(255,255,255,.3);overflow:hidden}',
            '.ruby-resume__bar i{display:block;height:100%;background:#fff;border-radius:.2em}'
        ].join('\n');
        document.head.appendChild(s);
    }

    function isShow(card) { return !!(card && (card.original_name || card.first_air_date || card.number_of_seasons)); }
    function isTitle(obj) { return obj && (obj.method === 'tv' || obj.method === 'movie'); }

    function init() {
        css();
        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite' && isTitle(e.object) && e.data && e.data.movie && e.object.activity)
                render(e.object.activity.render(true), e.data.movie);
        });
        // Play's own search (the page's warm-up, a click) says there is nothing to play, or something again
        Lampa.Listener.follow('ruby_later', function (e) {
            var t = page && page.result && target(page.result);
            if (!page || !page.result || e.movie.id !== page.card.id || JSON.stringify(t) !== JSON.stringify(e.target || null)) return;
            playable(e.why);
        });
        // back to a series page that was already built
        Lampa.Listener.follow('activity', function (e) {
            if (e.type !== 'start' || e.component !== 'full' || !isTitle(e.object) || !e.object.activity) return;
            var root = e.object.activity.render(true);
            root = root.jquery ? root[0] : root;
            if (root && root.querySelector('.full-start-new')) render(root, page && page.root === root ? page.card : e.object.card);
        });
        // progress saved (every 2 min while playing, and when the player closes) or synced in
        var soon = 0;
        Lampa.Listener.follow('state:changed', function (e) {
            if (!e || e.target !== 'timeline' || !page) return;
            clearTimeout(soon);
            soon = setTimeout(function () { if (page && document.body.contains(page.root)) render(page.root, page.card); }, 400);
        });
    }

    // the aired episode after `ep`, or null
    function after(card, ep, done) {
        details(card, function (d) {
            var eps = aired(d), i = eps.map(function (e) { return e.season + 'x' + e.episode; }).indexOf(ep.season + 'x' + ep.episode);
            done(i >= 0 && eps[i + 1] || null);
        });
    }

    // every aired episode of a show in order: done([{ season, episode }])
    function episodes(card, done) { details(card, function (d) { done(aired(d)); }); }

    // where(show, done): a series' place; film(card): a film's, at once. Both {state, percent, left, updated, …}
    // after(show, { season, episode }, done); episodes(show, done); hash(show, season, episode): Lampa's key for an episode's
    // progress
    window.rubyResume = { where: where, film: film, after: after, episodes: episodes, hash: hash };

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Listener || !Lampa.Timeline || !Lampa.Utils || !window.rubyDesktop || !rubyDesktop.tmdb) return;
        clearInterval(t);
        init();
    }, 100);
})();
