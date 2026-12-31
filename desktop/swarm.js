// Dead swarms (desktop/README.md, "Dead swarms"). Through the remux service (server/remux/swarm.js):
//   * lists: every torrent search (Play and the manual list both use Lampa.Parser.get) shows the real seeder
//     counts from trackers instead of the indexers' stale ones, and leaves out releases nobody seeds (0 on the
//     trackers) or that Ruby saw send nothing in the last 7 days
//   * opening: a release whose file list has no video in it (a fake: Clayface's 1080p releases were each one
//     .exe on 2026-10-20) or that nobody sends the file list of switches to the next one
//   * another film: the server refused it, its video's length isn't this title's (server/remux/pick.js
//     sameFilm), or it is dubbed in another language only (audioOf): the next one, as many times as there are releases
//     (each costs a few seconds of probing)
//   * playing: when the release stops sending (the remux says so) or can't keep up while the video waits, it
//     switches to the next best release of the same resolution, else of a smaller one, and goes on at the same
//     moment, up to 3 times. While the player is open that happens inside it (swap.js), with no tap and no question
// Without the remux service (plain TorrServer) none of this runs.
(function () {
    var POLL_MS = 5000, ASK_MS = 2500, SLOW_STUCK_MS = 30000, START_STUCK_MS = 60000, MAX_SWITCHES = 3, SWAP_SECS = 12, SWAP_TRIES = 3, EARLY_MS = 10000, EARLY_START_MS = 30000;
    // or this much waiting in all within FROZEN_MS: stalls of 10-29 s each never reached SLOW_STUCK_MS, so a video that
    // froze every minute played on as it was (one switch in a month with 56 waits over 10 s, 2026-11-20 to 12-20)
    var FROZEN_TOTAL_MS = 30000, FROZEN_MS = 180000, JUMP_S = 10;
    // no file list this long after a release is opened: TorrServer found nobody to get the torrent's file list
    // from (Lampa itself gives up after 90 s with "torrent_parser_timeout")
    var LIST_MS = 45000;
    var last = null;        // { movie, results }: the last search, where the next release comes from
    var current = null;     // the release playing: { release, movie, target, hash, tried: [keys], switches, at }
    var carry = null;       // what a switch hands to the next release's start
    var watch = 0, listTimer = 0;

    // a plain TorrServer answers /gst/ with an error at once: the lists stay as they are
    function remux() { return !!Lampa.Torserver.url(); }

    // what was tried: the name and the hash (the same torrent is listed by several indexers under other names),
    // and the .torrent link of one without a hash (when the name doesn't count, nextRelease)
    function marks(r) {
        var h = rubyPick.hashOf(r);
        return [rubyPick.key(r.Title || r.title)].concat(h ? [h] : r.Link ? [r.Link] : []);
    }

    function ask(path) {
        var timeout = new Promise(function (r) { setTimeout(function () { r(null); }, ASK_MS); });
        return Promise.race([fetch(Lampa.Torserver.url() + '/gst/' + path, { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }), timeout]);
    }

    // Each step of opening a release, to the remux's log (POST /gst/log, "airplay open ..." lines): an Android 10
    // device on 2026-11-05 had its file list at 11:21:14 and then sat on the loading card for 110 s without
    // the player starting or asking for the master, and its console can't be reached
    var trailT0 = 0;
    function trail(what) {
        if (!remux()) return;
        if (what.indexOf('start ') === 0) trailT0 = Date.now();
        var line = 'open +' + ((Date.now() - trailT0) / 1000).toFixed(1) + 's ' + what + ' | ' + navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 60);
        try { navigator.sendBeacon(Lampa.Torserver.url() + '/gst/log', line); } catch (e) {}
    }

    // real seeders in, dead releases out (rubyPick.alive)
    function check(results) {
        var known = rubyPick.twins(results);
        if (!known.hashes.length) return Promise.resolve(results);
        return ask('swarm?hash=' + known.hashes.join(',')).then(function (s) {
            if (!s) return results;
            var kept = rubyPick.alive(results, s, known);
            if (kept.length < results.length) console.log('Ruby swarm', 'left out', results.length - kept.length, 'dead releases of', results.length);
            return kept;
        });
    }

    function wrapParser() {
        var get = Lampa.Parser.get;
        Lampa.Parser.get = function (params, oncomplite, onerror) {
            var self = this, args = arguments;
            if (!remux()) return get.apply(self, args);
            return get.call(self, params, function (data) {
                check((data && data.Results) || []).then(function (kept) {
                    data.Results = kept;
                    last = { movie: params.movie, results: kept };
                    oncomplite(data);
                });
            }, onerror);
        };
    }

    // a release that hasn't been switched away from
    function fresh(release, movie, target) {
        return { release: release, movie: movie, target: target, hash: '', at: 0, tried: marks(release), switches: 0 };
    }

    // the release Lampa opens (Play's choice or a pick from the list)
    function wrapStart() {
        var start = Lampa.Torrent.start;
        Lampa.Torrent.start = function (release, movie) {
            var c = carry;
            carry = null;
            // the episode: a switch carries it, else Play's (without it a series pack's bitrate was worked out over
            // a film's 110 min: Friends S01-S10, 182 GB, "220.6 Mbit/s needed" instead of 2.2, 2026-10-20)
            var target = c ? c.target : window.rubyPlay && rubyPlay.target ? rubyPlay.target() : null;
            var cur = current = fresh(release, movie, target);
            if (c) { cur.at = c.at; cur.tried = c.tried.concat(cur.tried); cur.switches = c.switches; }
            clearTimeout(listTimer);
            // still in Lampa's "loading torrent" window (not backed out of, no list, no player)
            listTimer = setTimeout(function () {
                if (current === cur && !cur.listed && !Lampa.Player.opened() && Lampa.Modal.opened()) switchRelease('nopeers');
            }, LIST_MS);
            opening(cur);
            trail('start ' + (release.Title || release.title || '').slice(0, 80));
            return start.apply(this, arguments);
        };
        // the hash of a release given as a .torrent link (no hash in the search results): TorrServer tells it.
        // TorrServer refusing the add (its link failed: POST /torrents 400) is the next release at once. Lampa's
        // "no hash" window sat under the loading card, which said "Connecting…" until LIST_MS switched: 45 s
        // for Desperate Housewives S1E1 on 2026-10-26, its LimeTorrents link failing in Jackett (access log 16:54:00
        // add 400, 16:54:46 the next release added).
        var hash = Lampa.Torserver.hash;
        Lampa.Torserver.hash = function (params, oncomplite, onerror) {
            var cur = current;
            return hash.call(this, params, function (json) {
                if (cur && cur === current && json && json.hash) cur.hash = String(json.hash).toLowerCase();
                if (cur && cur === current) trail('hash ' + (cur.hash || 'none').slice(0, 8));
                oncomplite.apply(this, arguments);
            }, function () {
                var r = onerror && onerror.apply(this, arguments);
                // once: closing Lampa's window aborts the request, which ends here again (it looped when there was
                // no next release)
                if (cur && cur === current && !cur.listed && !cur.refused) {
                    cur.refused = true;
                    setTimeout(function () { if (current === cur) switchRelease('nolink'); }, 0);
                }
                return r;
            });
        };
        Lampa.Listener.follow('torrent_file', function (e) {
            if (!current) return;
            if (e.type === 'list_open') { current.listed = true; trail('files ' + (e.items || []).length); }
            if (e.type === 'onenter') trail('file entered');
            // nothing Lampa can play in it: it shows "Empty" right after this, which the switch closes
            if (e.type === 'list_open' && !(e.items || []).length) {
                var cur = current;
                setTimeout(function () { if (current === cur) switchRelease('nofiles'); }, 0);
            }
            if (e.type === 'onenter' && e.element && e.element.episode)
                current.target = { season: +e.element.season, episode: +e.element.episode };
        });
    }

    // the next release of the same resolution, else of the next smaller one: Play's ranking (the server's or this
    // browser's), else the ranking of the last search (a release picked from the list), without the ones tried.
    // Smaller ones since 2026-11-28: Desperate Housewives S3E20's only 1080p release (98dbecc5, 5-6 peers at
    // 0.5-1 MB/s for 8 Mbit/s) was called too slow at 08:58:10 UTC and the switch stopped at "no other 1080p
    // release", with three 720p ones found; the video crawled on, stalling every few seconds
    // A fake goes by a real release's name (Clayface's four 1080p were all "...-FLUX", three of them one .exe
    // each): after one, the others of that name are tried, by hash.
    function nextRelease(why) { return candidates(why)[0] || null; }
    function candidates(why) {
        var c = current, movie = c.movie || {};
        var tried = why === 'nofiles' ? c.tried.filter(function (m) { return m !== rubyPick.key(c.release.Title || c.release.title); }) : c.tried;
        var res = rubyPick.resolution(c.release.Title || c.release.title || '');
        var groups = rubyPlay.ranked(movie);
        if (!groups && last && last.movie && last.movie.id === movie.id)
            groups = rubyPick.ranked(last.results, movie, c.target, rubyPlay.audio ? rubyPlay.audio(movie) : null);
        var fresh = function (r) { return !marks(r).some(function (m) { return tried.indexOf(m) >= 0; }); };
        var sizes = Object.keys(groups || {}).map(Number).filter(function (k) { return k <= res; }).sort(function (a, b) { return b - a; });
        var out = [];
        sizes.forEach(function (k) { out = out.concat(groups[k].filter(fresh)); });
        return out;
    }

    // the server remembers it for the title: never offered for it again (server/remux/releases.js). A dead one
    // it saw itself.
    function report(c, why) {
        var h = c.hash || rubyPick.hashOf(c.release), movie = c.movie || {};
        // a link that failed may work again (LimeTorrents refuses bursts): not remembered
        if (!h || !movie.id || why === 'dead' || why === 'other' || why === 'dubbed' || why === 'nolink') return;
        fetch(Lampa.Torserver.url() + '/gst/pick/failed?hash=' + h + '&tmdb=' + movie.id + '&kind=' +
            (movie.original_name || movie.name && !movie.title ? 'tv' : 'movie') + '&why=' + why +
            '&title=' + encodeURIComponent(c.release.Title || c.release.title || ''), { method: 'POST' }).catch(function () {});
    }

    function stop() { clearInterval(watch); watch = 0; }

    // a switch away from another film, a foreign dub, a format no browser plays or a link that failed isn't the swarm's fault and
    // costs no wait: it doesn't count (the list runs out instead)
    function isFree(why) { return why === 'other' || why === 'dubbed' || why === 'codec' || why === 'nolink'; }
    function switchRelease(why) {
        stop();
        var free = isFree(why);
        var c = current, next = c && (free || c.switches < MAX_SWITCHES) ? nextRelease(why) : null;
        var v = Lampa.PlayerVideo.video(), at = v && v.currentTime > 5 ? v.currentTime : c && c.at || 0;
        var what = why === 'dead' ? 'This release stopped sending' : why === 'nopeers' ? 'Nobody is sharing this release' :
            why === 'nofiles' ? 'This release has no video in it' : why === 'nolink' ? "This release couldn't be fetched" : why === 'other' ? 'This release is a different film with the same name' :
            why === 'dubbed' ? 'This release is dubbed in another language' :
            why === 'codec' ? "This release is in an old video format that can't be played here" :
            'This release is too slow to play';
        console.log('Ruby swarm', why, c && c.hash, 'at', Math.round(at), 'next:', next && next.Title);
        if (c) report(c, why);
        if (!next && Lampa.Player.opened() && c && window.rubySwap && rubySwap.stream()) {
            // nothing to go to: it plays on as well as it can, watched again (a switch up may come, upgrade.js), the
            // note once
            if (!c.exhausted) Lampa.Noty.show(what + ', and there is no other release to switch to');
            c.exhausted = true;
            return begin({ url: rubySwap.stream() });
        }
        if (!next) {
            // still in Lampa's window (loading, or its "Empty"): close it, or Lampa's own message stays (or comes
            // at 90 s, "Timeout expired")
            if (!Lampa.Player.opened() && Lampa.Controller.enabled().name === 'modal') Lampa.Controller.back();
            return Lampa.Noty.show(what + ', and there is no other release to switch to');
        }
        if (Lampa.Player.opened() && window.rubySwap && rubySwap.stream()) return swapTo(c, next, why, what, free);
        carry = { target: c.target, at: at, tried: c.tried.concat(marks(next), c.hash ? [c.hash] : []), switches: c.switches + (free ? 0 : 1) };
        Lampa.Noty.show(what + ': switching to ' + (rubyPick.describe(next.Title) || 'another release') + ' · ' + next.Seeders + ' seeders');
        if (Lampa.Player.opened()) Lampa.Player.close();
        // the player closes back to Lampa's file list (or it's still the loading window); its Back closes it and
        // drops the old torrent
        setTimeout(function () {
            if (Lampa.Controller.enabled().name === 'modal') Lampa.Controller.back();
            setTimeout(function () { rubyPlay.release(c.movie, c.target, next); }, 300);
        }, 300);
    }

    // the player stays open and takes the next release where the video is (swap.js): no new <video>, which Safari
    // plays only from a tap. SWAP_SECS of it are made first, while the old one plays on as well as it can. One that
    // can't be opened (not that episode in it, no file list, too slow to make SWAP_SECS): the one after it, up to
    // SWAP_TRIES. None: the old one plays on and is watched again. Closing the player and opening the next instead
    // (as before) left Safari's new <video> paused: iOS 26 simulator, 2026-11-28, Desperate Housewives' S01-08 720p
    // pack couldn't make 12 s in 90 s, the player closed, the next release opened and sat paused
    function swapTo(c, next, why, what, free) {
        Lampa.Noty.show(what + ': switching to ' + (rubyPick.describe(next.Title) || 'another release') + ' · ' + next.Seeders + ' seeders');
        var list = [next].concat(candidates(why).filter(function (r) { return r !== next; })).slice(0, SWAP_TRIES);
        if (c.hash) c.tried.push(c.hash);
        c.switches += free ? 0 : 1;
        // tried when tried: one that opens and later stalls still has the others after it
        rubySwap.toAny(list, SWAP_SECS, why, function (r) { c.tried = c.tried.concat(marks(r)); }).catch(function (e) {
            console.log('Ruby swarm', 'no release could be opened:', e.message);
            if (current !== c || !Lampa.Player.opened()) return;
            // nothing on the screen to go on with: say so there (it said "Starting…" for good)
            if (!rubySwap.onScreen()) return rubyCompat.fail('No release of this title could be opened right now. Try again later.');
            Lampa.Noty.show('No other release could be opened right now');
            c.exhausted = true;
            begin({ url: rubySwap.stream() });
        });
    }

    // Before the player has its stream (Lampa's torrent window, the loading card): begin() only watches once the
    // player starts, so a release too slow to open sat there. Little Women 2019 1080p x265 (17 seeders, 7.7 Mbit/s
    // needed) sent 2.6 Mbit/s: the card stayed at 0 % for 110 s with no player start until it was closed
    // (2026-11-05 11:21-11:23 UTC, an Android 10 device). Too slow for START_STUCK_MS without a break: the next one.
    function opening(c) {
        stop();
        var need = rubyPick.bitrate(c.release, c.movie || {}, c.target) || 0, slowSince = Date.now();
        if (!need) return;
        watch = setInterval(function () {
            // the player took over (begin), or Lampa's window was backed out of (play.js tells it the same way)
            if (current !== c || Lampa.Player.opened() || !document.querySelector('.modal')) {
                if (current === c && !Lampa.Player.opened()) trail('window closed before the player opened');
                return stop();
            }
            if (!c.hash) return;
            ask(c.hash + '/heartbeat').then(function (h) {
                if (!h || current !== c || !watch || Lampa.Player.opened()) return;
                var mbps = (h.Torrent && h.Torrent.download_speed || 0) * 8 / 1e6;
                // only while something reads the torrent (TorrServer's readers: the warm-up, the master's probe, a
                // segment; the warm-up isn't in Swarm.waiting): a torrent nothing reads downloads nothing (0.0 Mbit/s
                // in the dev server with the player held back)
                var read = (h.Readers && h.Readers.length) || (h.Swarm && h.Swarm.waiting > 0);
                if (mbps >= need || !read) slowSince = Date.now();
                else if (Date.now() - slowSince > START_STUCK_MS) { trail('too slow while opening: ' + mbps.toFixed(1) + ' of ' + need.toFixed(1) + ' Mbit/s'); switchRelease('slow'); }
            });
        }, POLL_MS);
    }

    // a request of this player waits on the torrent, or it gave up on a segment since `since` and was sent none after:
    // an AirPlay TV asks for a segment four times, 5 s each, then for nothing more. Desperate Housewives S4E9 and E10
    // sat frozen on one (2026-12-20) with three 720p releases found: nothing waited, so nothing was "too slow"
    // (a remux older than Swarm.waiting: taken as waiting)
    function held(h, since) {
        var s = h && h.Swarm;
        return !s || s.waiting == null || s.waiting > 0 || (s.gaveUp != null && s.gaveUp < Date.now() - since);
    }

    // is the picture moving? On AirPlay the phone's clock runs on past what the TV has (1271.7 s with video up to
    // 1258.7, 2026-12-20) and after ~20 s falls back to its end: neither is playing. c.edge: that end
    function moving(v, c) {
        if (v.currentTime === c.lastTime || v.paused || v.readyState < 3) return false;
        if (!v.webkitCurrentPlaybackTargetIsWireless) return true;
        var b = v.buffered, t = v.currentTime, end = 0;
        for (var i = 0; i < b.length; i++) if (b.start(i) <= t) end = Math.max(end, b.end(i));
        if (end && t > end + 1) { c.edge = end; return false; }
        if (c.edge && Math.abs(t - c.edge) < 1.5) return false;
        c.edge = 0;
        return true;
    }

    // While the player is open: the remux's heartbeat says when the torrent is dead; a video that waits for the
    // torrent (the remux holds one of its requests: Swarm.waiting) while it downloads slower than the release's
    // bitrate is too slow. A video that waits while the torrent keeps up is this device's own connection, and
    // one that asks for nothing is this device not loading it (compat.js says so): no switch. On 2026-10-20 an
    // iPhone that never asked for a segment (Safari refused to load the video) got Desperate Housewives' S1 pack
    // and the next release called too slow, so neither was offered again. The clock starts when the player has
    // its stream: compat.js reads the master first, which can take a minute (a0191e41, 61 s, then switched 3 s
    // into playing, iOS 27 simulator the same day).
    function begin(data) {
        stop();
        var m = /\/gst\/([0-9a-f]{40})\//i.exec(data && data.url || '');
        if (!current || !m) return;
        current.hash = m[1].toLowerCase();
        var c = current, played = false, begun = Date.now(), stuckSince = begun, slowSince = begun, seekTo = c.at, clock = { lastTime: -1, edge: 0 };
        var frozen = [], ticked = begun, jumped = false;
        // a switch goes on where the last release stopped, whatever Settings → Player → timecode says
        if (seekTo && data.timeline) data.timeline.continued = true;
        var need = rubyPick.bitrate(c.release, c.movie || {}, c.target) || 0;
        watch = setInterval(function () {
            var v = Lampa.PlayerVideo.video();
            if (!v) return;
            if (seekTo && v.duration > 0) { Lampa.PlayerVideo.to(seekTo); seekTo = c.at = 0; }
            var plays = moving(v, clock);
            if (plays && v.currentTime > 0.2) played = true;
            // a wait after a seek is the seek's (until it plays again), and a computer asleep waited for nothing
            var tick = Math.min(Date.now() - ticked, POLL_MS * 2), moved = v.currentTime - clock.lastTime;
            ticked = Date.now();
            if (clock.lastTime >= 0 && !clock.edge && (v.seeking || moved < -1 || moved > JUMP_S + tick / 1000)) jumped = true;
            else if (plays) jumped = false;
            var still = played && !plays && !v.paused && !jumped;
            clock.lastTime = v.currentTime;
            if (plays || (played && v.paused)) stuckSince = Date.now();
            if (plays || (played && v.paused) || !v.currentSrc) slowSince = Date.now();
            ask(c.hash + '/heartbeat').then(function (h) {
                if (!h || current !== c || !watch) return;
                var stuck = Date.now() - stuckSince, slow = Date.now() - slowSince, mbps = (h.Torrent && h.Torrent.download_speed || 0) * 8 / 1e6;
                var waits = held(h, begun);
                var behind = waits && need && mbps < need, total = 0;
                if (still && behind) frozen.push({ at: Date.now(), ms: tick });
                frozen = frozen.filter(function (f) { return Date.now() - f.at < FROZEN_MS; });
                frozen.forEach(function (f) { total += f.ms; });
                if (h.Swarm && h.Swarm.dead && stuck > POLL_MS) return switchRelease('dead');
                // falling behind: the next release is readied now, so the switch (if it comes) needn't open it cold
                if ((slow > (played ? EARLY_MS : EARLY_START_MS) || total >= FROZEN_TOTAL_MS / 2) && behind && !c.readied && !c.exhausted && Lampa.Player.opened()) {
                    c.readied = true;
                    var n = nextRelease('slow');
                    if (n) rubySwap.ready(n, SWAP_SECS);
                }
                if ((slow > (played ? SLOW_STUCK_MS : START_STUCK_MS) || total >= FROZEN_TOTAL_MS) && behind && !c.exhausted) return switchRelease('slow');
            });
        }, POLL_MS);
        console.log('Ruby swarm', 'watching', c.hash, need ? need.toFixed(1) + ' Mbit/s needed' : '');
    }

    // compat.js, when the server couldn't open the file because the torrent sent too little (its probe's 90 s
    // ran out, or 75 s of reading): the next release, as for one too slow to play. False when there's none or
    // the stream isn't this release's: compat.js shows its error then. Before, the player showed the error and
    // stopped: Desperate Housewives' S1 pack, 1-2 peers for its first 20 s, took over 90 s to open S1E15 on a
    // Windows PC and 44 s when tried again (2026-10-20), while its other 1080p release was never tried.
    function unopened(url, why) {
        var m = /\/gst\/([0-9a-f]{40})\//i.exec(url || ''), c = current;
        if (!c || !m || c.hash && c.hash !== m[1].toLowerCase() || !isFree(why) && c.switches >= MAX_SWITCHES || !nextRelease(why)) return false;
        c.hash = m[1].toLowerCase();
        switchRelease(why);
        return true;
    }
    // held(heartbeat, since), moving(video, { lastTime, edge }): compat.js asks the same questions
    // trail(text): a line in the server's log (play.js)
    // fresh(release, movie, target), state(), restore(state): the player's next item is in another torrent (nextpick.js)
    window.rubySwarm = { trail: trail, unopened: unopened, held: held, moving: moving, fresh: fresh,
        state: function () { return current; }, restore: function (state) { current = state; } };

    function init() {
        wrapParser();
        wrapStart();
        Lampa.Player.listener.follow('start', function (data) { trail('player start'); begin(data); });
        // a switch inside the player (swap.js, this module's or an upgrade): watch the release it plays now
        rubySwap.follow(function (e) {
            if (e.type === 'swapping') return stop();
            if (e.type !== 'swapped' || !current) return;
            trail('swapped (' + e.why + ') to ' + (e.release.Title || '').slice(0, 80));
            // moved up from a release that played fine: it is a way back if the better one stalls
            if (e.why === 'better') {
                var left = marks(current.release).concat([e.old]);
                current.tried = current.tried.filter(function (m) { return left.indexOf(m) < 0; });
            }
            current.tried = current.tried.concat(marks(e.release), [e.hash]);
            current.exhausted = false;
            current.release = e.release;
            current.at = 0;
            current.readied = false;
            begin({ url: e.url });
        });
        Lampa.Player.listener.follow('destroy', stop);
    }

    var timer = setInterval(function () {
        if (!window.Lampa || !Lampa.Parser || !Lampa.Torrent || !Lampa.Player || !Lampa.PlayerVideo || !Lampa.Torserver || !window.rubyPick || !window.rubyPlay || !window.rubySwap) return;
        clearInterval(timer);
        init();
    }, 100);
})();
