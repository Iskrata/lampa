// Subtitles on the TV for an HDR film AirPlayed from a screen without HDR (desktop/README.md "AirPlay"). Such a
// screen plays the HDR video playlist alone (compat.js), which has no subtitles: the page draws them, so on AirPlay
// they stayed on the phone. Once the video is on the TV, the player changes to the remux's air.m3u8, on the same
// <video>: a master the phone can open (it has a black SDR variant, server/remux/blank.js), with the subtitle
// tracks, while the TV gets the HDR film from the same address. When AirPlay ends, the video playlist again.
//
// Changing the stream takes the video off the TV until the new one plays (0.1-1.6 s on the user's iPhone, 2026-12-18,
// lamparemux log). A first try (c224188) took that for AirPlay ending, changed back, and looped. So here:
//   * after a change, "not on the TV" counts only once it lasted: BACK_MS if the TV had taken the new stream,
//     TAKE_MS if it never did
//   * a stream the TV doesn't take or play goes back to the video playlist and isn't tried again
//   * at most MAX changes to it per film opened
// The subtitle on (or none) is put on again in the new stream: Lampa would turn on the profile's language.
// Off unless turned on in Settings, until it has been seen working on a TV.
(function () {
    'use strict';

    var KEY = 'ruby_air_hdr', BACK_MS = 2000, TAKE_MS = 10000, PLAY_MS = 25000, SUBS_MS = 15000, MAX = 4, TICK_MS = 500;
    var h = null;   // the HDR stream open now: { air, bare, subs, on, at, since, off, taken, moved, changes, done }

    function on(v) {
        if (v !== undefined) try { localStorage.setItem(KEY, v ? '1' : ''); } catch (e) {}
        try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
    }
    // Safari on a screen without HDR: the only place with the problem
    function offered() { return !!window.WebKitPlaybackTargetAvailabilityEvent && !!window.rubyCompat && !rubyCompat.showsHdr(); }

    function tell(text) {
        console.log('Ruby airhdr', text);
        try { navigator.sendBeacon(Lampa.Torserver.url() + '/gst/log', 'airplay hdr ' + text); } catch (e) {}
    }

    // compat.js gave the player a stream: o.air is set for the HDR video playlist
    function opened(o) {
        h = o && o.air && on() ? { air: o.air, bare: o.url, subs: o.subs, on: false, at: 0, changes: 0, done: false } : null;
    }

    // the subtitle on now, by its name: '' for none, undefined while the stream has no list yet. The page's own list
    // (customSubs) says it in `selected`; a stream's track in `mode`, which iOS's own player menu changes too
    function shown(v) {
        var own = v.customSubs, list = [].filter.call(own || v.textTracks || [], function (t) {
            return own ? t.index !== -1 : (t.kind === 'subtitles' || t.kind === 'captions') && !t._rubyHint;
        });
        var at = list.filter(function (t) { return own ? t.selected : t.mode === 'showing'; })[0];
        return !list.length ? undefined : at ? at.label : '';
    }

    // the new stream's tracks, just listed: the same subtitle as before (Safari may list them one by one)
    function keepSub(subs) {
        if (!h || h.sub === undefined || Date.now() - h.since > SUBS_MS) return;
        var pick = subs.filter(function (t) { return t.index !== -1 && t.label === h.sub; })[0];
        if (h.sub && !pick) return;
        subs.forEach(function (t) { t.mode = 'disabled'; t.selected = !h.sub && t.index === -1; });
        if (pick) { pick.mode = 'showing'; pick.selected = true; }
        Lampa.PlayerVideo.subsview(!!pick);
    }

    function change(v, air, why) {
        var sub = shown(v);
        // (a stream left before its tracks came: what was on before it)
        if (sub !== undefined) h.sub = sub;
        h.on = air;
        h.since = Date.now();
        h.off = h.taken = h.moved = 0;
        if (air) h.changes++;
        tell((air ? 'to the TV\'s stream' : 'back to the video playlist') + ' at ' + h.at.toFixed(1) + ': ' + why + ', subtitles ' + (h.sub === undefined ? '?' : h.sub || 'off'));
        if (window.rubyStartAt) rubyStartAt.next(h.at);
        v._rubySubsSeen = false;
        Lampa.PlayerVideo.destroy(true, true);
        if (air) {
            // the page's own subtitles go: the stream has them (Lampa reads its tracks when there is no list)
            Lampa.Player.subtitles([]);
            v.customSubs = null;
            // (and the line they had on screen: nothing draws over it any more)
            Lampa.PlayerVideo.render().find('.player-video__subtitles > div').empty();
        }
        Lampa.PlayerVideo.url(air ? h.air : h.bare, true);
        if (!air && h.subs && h.subs.length) Lampa.Player.subtitles(h.subs);
    }

    function giveUp(v, why) {
        h.done = true;
        change(v, false, why);
    }

    function tick() {
        if (!h) return;
        var v = Lampa.PlayerVideo.video(), now = Date.now();
        // (another stream by now: the next episode, a switch of release)
        if (!v || !Lampa.Player.opened() || v.src !== (h.on ? h.air : h.bare)) return;
        var tv = !!v.webkitCurrentPlaybackTargetIsWireless, t = v.currentTime;
        if (!h.on) {
            if (v.readyState >= 3 && t > 0) h.at = t;
            if (tv && !h.done && h.changes < MAX && v.readyState >= 3 && t > 0) change(v, true, 'on AirPlay');
            return;
        }
        if (tv) { h.taken = h.taken || now; h.off = 0; } else h.off = h.off || now;
        // the place: only from a stream that plays (a stream being loaded says 0)
        if (v.readyState >= 3 && t > 0) {
            if (tv && Math.abs(t - h.at) > 0.3) h.moved = now;
            h.at = t;
        }
        if (!tv && h.taken && now - h.off >= BACK_MS) return change(v, false, 'AirPlay ended');
        if (!tv && !h.taken && now - h.since >= TAKE_MS) return giveUp(v, 'the TV didn\'t take it');
        if (tv && !h.moved && !v.paused && now - h.since >= PLAY_MS) return giveUp(v, 'the TV didn\'t play it');
    }

    // the TV's stream failing on the phone isn't the film failing: back to the playlist that played, without the
    // player's error
    function onError(e) {
        var v = e.target;
        if (!h || !h.on || h.taken || v !== Lampa.PlayerVideo.video() || v.src !== h.air) return;
        e.stopImmediatePropagation();
        giveUp(v, 'error ' + (v.error ? v.error.code + ' ' + (v.error.message || '') : ''));
    }

    window.rubyAirHdr = { opened: opened, on: on, offered: offered };

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Player || !Lampa.Player.listener || !Lampa.PlayerVideo || !Lampa.Torserver) return;
        clearInterval(t);
        if (!window.WebKitPlaybackTargetAvailabilityEvent) return;
        setInterval(tick, TICK_MS);
        document.addEventListener('error', onError, true);
        // (after player.js, which turns the profile's language on when none is)
        Lampa.PlayerVideo.listener.follow('subs', function (e) { if (h && e.subs && e.subs.length) setTimeout(function () { keepSub([].slice.call(e.subs)); }, 0); });
        Lampa.Player.listener.follow('destroy', function () { h = null; });
        if (window.rubySwap) rubySwap.follow(function (e) { if (e.type !== 'failed') h = null; });
    }, 100);
})();
