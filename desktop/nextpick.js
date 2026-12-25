// The next episode when it is in another torrent (desktop/README.md "The next episode in another torrent"). Lampa's
// playlist holds the files of the torrent that is open, so with one torrent per episode (The Rookie's season 8, any show
// still airing) or at the end of a season pack nothing came next: no button, no countdown (nextup.js), and the next
// episode was found and opened only after going back and pressing Play (13-29 s, 2026-12-25).
//   find(): warm.js calls it once this episode has played for a minute and the playlist ends with it. The release Play
//   would start for the next aired episode, in the resolution playing now, is opened on the home server and its first
//   minute made (/gst/warm); then the episode joins the playlist, and everything that reads that has it.
// Starting it (or going back) also moves play.js and swarm.js to that item's release, or a stall or the Quality menu would
// go to releases of the episode before.
(function () {
    // TRIES: releases opened in turn (one may lack the episode, or nobody shares it). The server busy with other
    // warm-ups: asked again this often, this many times
    var TRIES = 3, BUSY_MS = 15000, BUSY_TRIES = 8;
    var hash = '';      // the torrent playing
    var looking = null; // the item a next one is being found for

    function log() { console.log.apply(console, ['Ruby next'].concat([].slice.call(arguments))); }
    function hashIn(url) { var m = /\/gst\/([0-9a-f]{40})\//i.exec(url || ''); return m ? m[1].toLowerCase() : ''; }
    // still on this item, and still nothing after it?
    function wanted(item) { return looking === item && Lampa.Player.opened() && Lampa.Player.playdata() === item && !Lampa.PlayerPlaylist.canNext(); }

    // -> Promise of the warm-up's answer { hash, index, … }
    function open(release, ep, card, tries) {
        var q = 'link=' + encodeURIComponent(release.MagnetUri || release.Link) + '&title=' + encodeURIComponent(release.Title || '') +
            '&season=' + ep.season + '&episode=' + ep.episode + (rubyPlay.audio(card) === 'ja' ? '&lang=ja' : '');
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

    // its name and picture, for the player's "Next episode" line
    function about(card, ep) {
        return new Promise(function (done) {
            rubyDesktop.tmdb('tv/' + card.id + '/season/' + ep.season, function (d) {
                done((d && d.episodes || []).filter(function (e) { return e.episode_number === ep.episode; })[0] || {});
            });
        });
    }

    function find() {
        var item = Lampa.Player.playdata() || {}, playlist = Lampa.PlayerPlaylist.get() || [];
        if (looking === item || !item.card || !item.card.id || !item.season || !item.episode || !playlist.length || !hash || !rubyPlay.on()) return;
        looking = item;
        rubyResume.after(item.card, { season: +item.season, episode: +item.episode }, function (ep) {
            if (!ep || !wanted(item)) return;
            var name = 'S' + ep.season + 'E' + ep.episode;
            rubyPlay.ahead(item.card, ep).then(function (play) {
                if (!play) return log(name, 'has nothing to play');
                // that resolution's releases, then the next smaller one's
                var releases = [];
                play.list.forEach(function (c) { if (c.res <= play.res) releases = releases.concat(play.groups[c.res]); });
                return openAny(releases.slice(0, TRIES), ep, item).then(function (j) {
                    play.res = rubyPick.resolution(j.release.Title || '') || play.res;
                    return about(item.card, ep).then(function (e) { if (wanted(item)) add(playlist, item, ep, e, j, play); });
                });
            }).catch(function (e) { log(name, e.message); });
        });
    }

    function add(list, item, ep, e, j, play) {
        // what this torrent's own items go back to, when someone does
        var was = { play: rubyPlay.state(), swarm: window.rubySwarm && rubySwarm.state() };
        list.forEach(function (x) { if (!x.ruby_play) x.ruby_play = was; });
        var still = e.still_path ? Lampa.Api.img(e.still_path) : '';
        // the fields Lampa's own items have (app.min.js torrent file list)
        list.push({
            season: ep.season, episode: ep.episode, title: e.name || 'Episode ' + ep.episode, fname: e.name || '',
            subtitle: Lampa.Lang.translate('torrent_serial_episode') + ': ' + ep.episode, first_title: item.first_title, card: item.card,
            url: Lampa.Torserver.stream('', j.hash, j.index), torrent_hash: j.hash, ffprobe: false,
            timeline: Lampa.Timeline.view(rubyResume.hash(item.card, ep.season, ep.episode)),
            img: still || './img/img_broken.svg', thumbnail: still || undefined, viewed: function () {},
            ruby_play: { play: play, swarm: window.rubySwarm && rubySwarm.fresh(j.release, item.card, ep) }
        });
        Lampa.PlayerPlaylist.set(list);
        log('S' + ep.season + 'E' + ep.episode, 'is ready:', (j.release.Title || '').slice(0, 80));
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
        Lampa.Player.listener.follow('start', function (data) { hash = hashIn(data && data.url); looking = null; });
        rubySwap.follow(function (e) { if (e.type === 'swapped') hash = e.hash; });
    }

    window.rubyNextPick = { find: find };

    var timer = setInterval(function () {
        if (!window.Lampa || !Lampa.Player || !Lampa.Player.listener || !Lampa.PlayerPlaylist || !Lampa.Torserver || !Lampa.Timeline || !Lampa.Api ||
            !window.rubyDesktop || !rubyDesktop.tmdb || !window.rubySwap || !window.rubyPlay || !rubyPlay.ahead || !window.rubyPick || !window.rubyResume) return;
        clearInterval(timer);
        init();
    }, 100);
})();
