// The next episode when it is in another torrent (desktop/README.md "The next episode in another torrent"). Lampa's
// playlist holds the files of the torrent that is open, so with one torrent per episode (The Rookie's season 8, any show
// still airing) or at the end of a season pack nothing came next: no button, no countdown (nextup.js), and the next
// episode was found and opened only after going back and pressing Play (13-29 s, 2026-12-25).
//   find(): warm.js calls it once this episode has played for a minute and the playlist ends with it. The release Play
//   would start for the next aired episode, in the resolution playing now, is opened on the home server and its first
//   minute made (/gst/warm); then the episode joins the playlist, and everything that reads that has it.
// Starting it (or going back) also moves play.js and swarm.js to that item's release, or a stall or the Quality menu would
// go to releases of the episode before.
// The next episode is the show's, not the torrent's next file ("The next episode, not the next file"): Desperate Housewives'
// S04 pack has no S4E14, and Next went from E13 to E15 (2026-12-29).
//   order(): each time the player gets its list, the episode after this one is put next when it is elsewhere in the list.
//   When it isn't in the torrent, what follows is held back, so nothing skips ahead, and find() gets it as above; what was
//   held back follows it again.
(function () {
    // TRIES: releases opened in turn (one may lack the episode, or nobody shares it). The server busy with other
    // warm-ups: asked again this often, this many times
    var TRIES = 3, BUSY_MS = 15000, BUSY_TRIES = 8;
    var hash = '';      // the torrent playing
    var looking = null; // the item a next one is being found for
    var held = null;    // { list, tail, ep }: the playlist's items held back while `ep`, which comes before them, isn't in it
    var search = null;  // { item, ep, failed }: how finding the one after `item` goes
    var waiting = null; // the item that ended before its next one was ready: that starts as soon as it is
    var began = 0;      // when the player's stream started

    function log() { console.log.apply(console, ['Ruby next'].concat([].slice.call(arguments))); }
    function hashIn(url) { var m = /\/gst\/([0-9a-f]{40})\//i.exec(url || ''); return m ? m[1].toLowerCase() : ''; }
    // still on this item, and still nothing after it?
    function wanted(item) { return looking === item && Lampa.Player.opened() && Lampa.Player.playdata() === item && !Lampa.PlayerPlaylist.canNext(); }

    // -> Promise of the warm-up's answer { hash, index, … }
    function open(release, ep, card, tries) {
        var q = 'link=' + encodeURIComponent(release.MagnetUri || release.Link) + '&title=' + encodeURIComponent(release.Title || '') +
            '&season=' + ep.season + '&episode=' + ep.episode + '&tmdb=' + card.id + (rubyPlay.audio(card) === 'ja' ? '&lang=ja' : '');
        return fetch(Lampa.Torserver.url() + '/gst/warm?' + q, { cache: 'no-store' }).then(function (r) {
            if (r.status === 429 && tries < BUSY_TRIES)
                return new Promise(function (ok) { setTimeout(ok, BUSY_MS); }).then(function () { return open(release, ep, card, tries + 1); });
            return r.json().then(function (j) {
                if (!r.ok || !j.hash) throw new Error(j.error || 'warm ' + r.status);
                return j;
            });
        });
    }
    function openAny(list, ep, item) {
        if (!list.length) return Promise.reject(new Error('no release of it could be opened'));
        return open(list[0], ep, item.card, 0).then(function (j) { j.release = list[0]; return j; }, function (e) {
            log((list[0].Title || '').slice(0, 60), 'failed:', e.message);
            if (!wanted(item)) throw new Error('the player moved on');
            return openAny(list.slice(1), ep, item);
        });
    }

    // its name and picture, for the player's "Next episode" line. null: TMDB lists the season without it
    function about(card, ep) {
        return new Promise(function (done) {
            rubyDesktop.tmdb('tv/' + card.id + '/season/' + ep.season, function (d) {
                var list = d && d.episodes || [];
                done(list.filter(function (e) { return e.episode_number === ep.episode; })[0] || (list.length ? null : {}));
            });
        });
    }
    function code(ep) { return 'S' + ep.season + ' E' + ep.episode; }

    // the player's list as the show's episodes go (see the top)
    function order() {
        var P = Lampa.PlayerPlaylist, item = Lampa.Player.playdata() || {}, list = P.get() || [], card = item.card;
        // (going to another item empties the player's list, then sets it again)
        if (held && list.length && held.list !== list) held = null;
        if (list.length < 2 || !card || !card.id || !(card.original_name || card.first_air_date || card.number_of_seasons)) return;
        // still this item, with the same one after it?
        P.active();
        var after = list[P.position() + 1];
        var same = function () { P.active(); return P.get() === list && Lampa.Player.playdata() === item && list[P.position() + 1] === after; };
        if (!after) return;
        rubyResume.episodes(card, function (eps) {
            if (!same()) return;
            var at = P.position(), f = rubyPick.following(list, at, eps);
            if (!f) return;
            if (f.missing) return hold(item, list, f.missing, same);
            var next = list.splice(f.move, 1)[0];
            list.splice(f.move < at ? at : at + 1, 0, next);
            log(code(next), 'is next, not', (after.path || after.title || '').split('/').pop());
            P.set(list);
        });
    }
    function hold(item, list, ep, same) {
        // found and opened by the remux service only (a plain TorrServer, or torrents picked by hand: the files' own order)
        if (!hashIn(item.url) || !rubyPlay.on()) return;
        about(item.card, ep).then(function (e) {
            if (!e || !same()) return;
            var P = Lampa.PlayerPlaylist, tail = list.splice(P.position() + 1);
            log(code(ep), 'isn\'t in this torrent, whose next file is', (tail[0].path || tail[0].title || '').split('/').pop());
            held = { list: list, tail: tail.concat(held ? held.tail : []), ep: ep };
            P.set(list);
        });
    }

    function find() {
        var item = Lampa.Player.playdata() || {}, playlist = Lampa.PlayerPlaylist.get() || [];
        var has = rubyPick.holds(item);
        if (looking === item || !item.card || !item.card.id || !has || !has.season || !playlist.length || !hash || !rubyPlay.on()) return;
        looking = item;
        rubyResume.after(item.card, { season: has.season, episode: has.last }, function (ep) {
            if (!ep || !wanted(item)) return;
            var name = 'S' + ep.season + 'E' + ep.episode, s = search = { item: item, ep: ep, failed: false };
            tell();
            rubyPlay.ahead(item.card, ep).then(function (play) {
                if (!play) throw new Error('has nothing to play');
                // that resolution's releases, then the next smaller one's
                var releases = [];
                play.list.forEach(function (c) { if (c.res <= play.res) releases = releases.concat(play.groups[c.res]); });
                return openAny(releases.slice(0, TRIES), ep, item).then(function (j) {
                    play.res = rubyPick.resolution(j.release.Title || '') || play.res;
                    return about(item.card, ep).then(function (e) { if (wanted(item)) add(playlist, item, ep, e || {}, j, play); });
                });
            }).catch(function (e) {
                log(name, e.message);
                s.failed = true;
                tell();
            });
        });
    }

    // this episode is over and the next one isn't in the list (yet): what is going on, once each
    function tell() {
        if (!waiting || !search || search.item !== waiting || !wanted(waiting)) return;
        if (!search.failed) return Lampa.Noty.show('Getting ' + code(search.ep) + ' ready…');
        waiting = null;
        Lampa.Noty.show(code(search.ep) + ' can\'t be found right now' + (held && held.tail[0].episode ? '. To skip it, start ' + code(held.tail[0]) + ' under Episodes' : ''));
    }
    // Lampa's own `ended` starts the next one when there is one, and that player is new then
    function ended() {
        var item = Lampa.Player.playdata();
        if (!item || Date.now() - began < 3000 || Lampa.PlayerPlaylist.canNext() || !Lampa.Storage.field('playlist_next')) return;
        waiting = item;
        if (search && search.item === item) tell(); else find();
    }

    function add(list, item, ep, e, j, play) {
        // what this torrent's own items go back to, when someone does
        var was = { play: rubyPlay.state(), swarm: window.rubySwarm && rubySwarm.state() };
        // what was held back comes after it
        if (held && held.list === list) { list.push.apply(list, held.tail); held = null; }
        list.forEach(function (x) { if (!x.ruby_play) x.ruby_play = was; });
        var still = e.still_path ? Lampa.Api.img(e.still_path) : '';
        // the fields Lampa's own items have (app.min.js torrent file list)
        list.splice(Lampa.PlayerPlaylist.position() + 1, 0, {
            season: ep.season, episode: ep.episode, title: e.name || 'Episode ' + ep.episode, fname: e.name || '',
            subtitle: Lampa.Lang.translate('torrent_serial_episode') + ': ' + ep.episode, first_title: item.first_title, card: item.card,
            url: Lampa.Torserver.stream('', j.hash, j.index), torrent_hash: j.hash, ffprobe: false,
            timeline: Lampa.Timeline.view(rubyResume.hash(item.card, ep.season, ep.episode)),
            img: still || './img/img_broken.svg', thumbnail: still || undefined, viewed: function () {},
            ruby_play: { play: play, swarm: window.rubySwarm && rubySwarm.fresh(j.release, item.card, ep) }
        });
        Lampa.PlayerPlaylist.set(list);
        log('S' + ep.season + 'E' + ep.episode, 'is ready:', (j.release.Title || '').slice(0, 80));
        if (waiting === item) Lampa.PlayerPlaylist.next();
    }

    function init() {
        // before the player's other modules hear of it ('start')
        Lampa.Player.listener.follow('create', function (e) {
            var data = e.data, to = hashIn(data && data.url), from = hash;
            if (!data || !data.ruby_play || !to || to === from) return;
            rubyPlay.restore(data.ruby_play.play);
            if (window.rubySwarm) rubySwarm.restore(data.ruby_play.swarm);
            // the torrent left stops downloading on the home server, as after a switch (swap.js)
            if (from) Lampa.Torserver.drop(from, function () {}, function () {});
        });
        Lampa.Player.listener.follow('start', function (data) { hash = hashIn(data && data.url); looking = search = waiting = null; began = Date.now(); });
        Lampa.Player.listener.follow('destroy', function () { waiting = null; });
        Lampa.PlayerPlaylist.listener.follow('set', order);
        Lampa.PlayerVideo.listener.follow('ended', ended);
        rubySwap.follow(function (e) { if (e.type === 'swapped') hash = e.hash; });
    }

    window.rubyNextPick = { find: find };

    var timer = setInterval(function () {
        if (!window.Lampa || !Lampa.Player || !Lampa.Player.listener || !Lampa.PlayerPlaylist || !Lampa.Torserver || !Lampa.Timeline || !Lampa.Api || !Lampa.PlayerVideo ||
            !window.rubyDesktop || !rubyDesktop.tmdb || !window.rubySwap || !window.rubyPlay || !rubyPlay.ahead || !window.rubyPick || !window.rubyResume) return;
        clearInterval(timer);
        init();
    }, 100);
})();
