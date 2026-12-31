// Playable on this device, or a clear error (desktop/README.md "Playable on every device"). Asked for on
// 2026-10-20 after Gladiator (HDR10 HEVC) loaded forever on a friend's iPhone: "ensure we won't face this
// bug where some stuff won't play on iOS/Android Safari/Chrome, and if it happens, a concrete error, not an
// infinite loader". The remux copies the video as it is, so whether it plays is up to this device's decoder:
//  * picking: rubyPick leaves out releases whose video this device can't decode (playable(title), from the
//    release name: HEVC, HEVC 10-bit, AV1; XviD/DivX/VC-1/MPEG-2 nowhere)
//  * starting: before the player gets a remux stream, its master is read (Lampa.PlayerVideo.url is wrapped):
//    a file the remux refused stops the player with the remux's reason; a codec (CODECS) this device can't
//    decode, with that reason; HDR (VIDEO-RANGE PQ/HLG) where the browser can't show HDR video plays the video
//    playlist alone, the master's subtitles handed to Lampa as files (below)
//  * waiting: a video that doesn't start, or stops, while the torrent keeps up (swarm.js switches releases when
//    the torrent is the cause) ends in an error that says what is known, instead of the spinner; one whose
//    player asks the remux for nothing for IDLE_MS says this device didn't load it
//  * a tap readies the <video> the player will use, so Safari lets a start that comes seconds later play (below)
// The decoder asked is the one the player will use (Lampa's HlsStream.shouldUseProgram): hls.js through Media
// Source Extensions in Chrome, Android and with Settings → Player → HLS "hls.js"; else the browser's own HLS.
// HDR: Safari skips an HDR10 variant marked VIDEO-RANGE=PQ where it can't show HDR video, and fails at once on
// one marked SDR; the video playlist alone plays (macOS Safari 27 on an XDR display and the iOS 27 simulator,
// 2026-10-19/20, both reporting `(video-dynamic-range: high)` false). Its subtitles: the remux's <track>.vtt,
// each track whole as far as known (a file's own lines come in as ffmpeg reads ahead, fits improve), loaded
// again every 30 s while selected. This happens here and not in Lampa's own reading of the master
// (createParser): that uses hls.js, which can't run on an iPhone (no MediaSource), so there Lampa handed
// Safari the master and it loaded forever (iOS 27 simulator, 2026-10-20).
// Runs where play.js does (TVs too).
(function () {
    'use strict';

    // a stuck start: the first segment's bytes are in (the heartbeat's Startup.pct 100) this long and no picture
    var START_READY_MS = 20000;
    // ... or no picture at all this long: a start takes 12-16 s of swarm warm-up (server/remux/README.md),
    // swarm.js gives a slow one 60 s before switching
    var START_MS = 120000;
    // ... or the player has had its stream this long and asked the remux for nothing (Swarm.waiting 0, no start):
    // this device isn't loading it (the iPhone of 2026-10-20 never asked for the video playlist)
    var IDLE_MS = 30000;
    // stopped mid-film this long while not paused (swarm.js switches a slow torrent after 30 s)
    var STALL_MS = 90000;
    var POLL_MS = 3000;
    // the master waits for ffprobe, which waits for the torrent's first bytes (Lampa itself gives it 60 s)
    var MASTER_MS = 75000;

    var TYPES = {
        hevc: 'hvc1.1.6.L120.90', hevc10: 'hvc1.2.4.L120.90', h264: 'avc1.640028', av1: 'av01.0.08M.08', vp9: 'vp09.00.40.08'
    };
    var NAMES = { hevc: 'HEVC (H.265)', hevc10: 'HEVC 10-bit', h264: 'H.264', av1: 'AV1', vp9: 'VP9' };
    var known = null;

    // hls.js (Media Source Extensions) or the browser's own HLS, as Lampa decides it
    function usesMse(video) {
        var Hls = window.Hls, P = Lampa.Platform;
        if (!Hls || !Hls.isSupported()) return false;
        var native = !!video.canPlayType('application/vnd.apple.mpegurl');
        return Lampa.Storage.field('player_hls_method') === 'hlsjs' || (P.chromeVersion && P.chromeVersion() > 120) || !native;
    }

    // can this device's player decode `codecs` (an RFC 6381 string, e.g. from the master's CODECS)?
    function decodes(codecs) {
        var video = document.createElement('video'), type = 'video/mp4; codecs="' + codecs + '"';
        if (usesMse(video)) {
            var MS = window.ManagedMediaSource || window.MediaSource;
            return !!(MS && MS.isTypeSupported && MS.isTypeSupported(type));
        }
        return video.canPlayType(type) !== '';
    }

    function caps() {
        if (known) return known;
        known = {};
        Object.keys(TYPES).forEach(function (k) { known[k] = decodes(TYPES[k]); });
        console.log('Ruby compat', 'decodes', JSON.stringify(known), usesMse(document.createElement('video')) ? '(hls.js)' : '(native HLS)');
        return known;
    }

    // the video codec a release name says ('' when it doesn't: most untagged releases are H.264)
    function codecOf(t) {
        if (/\b(xvid|divx|vc-?1|mpeg-?2)\b/i.test(t)) return 'old';
        if (/\bav1\b/i.test(t)) return 'av1';
        if (/\b(x265|h[ .]?265|hevc)\b/i.test(t)) return /\b10[ .-]?bits?\b|\bhdr|\b(dv|dovi|dolby[ .]?vision)\b/i.test(t) ? 'hevc10' : 'hevc';
        if (/\b(x264|h[ .]?264|avc)\b/i.test(t)) return 'h264';
        return '';
    }

    function playable(t) {
        var c = codecOf(t || '');
        if (c === 'old') return false;
        return !c || caps()[c] !== false;
    }

    // what to tell the viewer about a codec this device can't decode
    function codecName(codecs) {
        var c = (codecs || '').split(',')[0];
        if (/^avc[13]/.test(c)) return NAMES.h264;
        if (/^(hvc1|hev1)\.2/.test(c)) return NAMES.hevc10;
        if (/^(hvc1|hev1)/.test(c)) return NAMES.hevc;
        if (/^av01/.test(c)) return NAMES.av1;
        if (/^vp09/.test(c)) return NAMES.vp9;
        return c;
    }

    function fail(text) {
        console.log('Ruby compat', 'error:', text);
        stopWatching();
        var v = Lampa.PlayerVideo.video();
        if (v) { try { v.pause(); } catch (e) {} }
        // Lampa's own error screen on the player (its Noise), as for a video it couldn't decode
        Lampa.PlayerVideo.listener.send('error', { error: text, fatal: true });
    }

    // Lampa's error screen (TV static with the reason) had nothing to press on a phone, and Ruby opened from a phone's
    // home screen has no browser Back either (2026-12-25). A TV's remote has Back.
    function closeButton() {
        var box = Lampa.PlayerVideo.render().find('.player-video__noise-box')[0];
        if (!box || Lampa.Platform.tv() || box.querySelector('.ruby-error__close')) return;
        var b = document.createElement('div');
        b.className = 'ruby-error__close';
        b.textContent = 'Close';
        b.style.cssText = 'display:inline-block;margin-top:1.4em;padding:.7em 2em;border-radius:.4em;font-size:1.2em;font-weight:600;color:#000;background:#fff;cursor:pointer;pointer-events:auto';
        // a click on the player itself is play/pause
        b.addEventListener('click', function (e) { e.stopPropagation(); Lampa.Player.close(); });
        box.appendChild(b);
    }

    var watch = 0, current = null;
    function stopWatching() { clearInterval(watch); watch = 0; current = null; }

    // the stream's file index goes along: only with it does the remux say Startup (how far the file is from
    // playing), without it START_READY_MS never applied
    function heartbeat(url) {
        var m = /^(.*\/gst\/[0-9a-f]{40})\//i.exec(url), index = /[?&]index=(\d+)/.exec(url);
        // (who: this player's start, not that of another device on the same film)
        var me = /[?&](who=\w+)/.exec(url);
        if (!m) return Promise.resolve(null);
        var late = new Promise(function (r) { setTimeout(function () { r(null); }, 8000); });
        return Promise.race([fetch(m[1] + '/heartbeat' + (index ? '?index=' + index[1] + (me ? '&' + me[1] : '') : ''), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }), late]);
    }

    function attr(line, name) {
        var m = new RegExp('(?:^|,)' + name + '=("([^"]*)"|[^,]*)').exec(line);
        return m ? (m[2] != null ? m[2] : m[1]) : '';
    }

    // what the player should open for a remux master: { url, subs } or { error }
    function readMaster(src, body) {
        var lines = body.split(/\r?\n/), inf = '', variant = '', subs = [];
        lines.forEach(function (l, i) {
            if (/^#EXT-X-STREAM-INF:/.test(l) && !inf) { inf = l.slice(18); variant = lines[i + 1] || ''; }
            if (/^#EXT-X-MEDIA:/.test(l) && attr(l.slice(13), 'TYPE') === 'SUBTITLES') subs.push(l.slice(13));
        });
        var codecs = attr(inf, 'CODECS'), range = attr(inf, 'VIDEO-RANGE'), video = codecs.split(',')[0];
        if (video && !decodes(video)) return { codecs: codecs, error: 'This release is ' + codecName(codecs) + ' video, which this ' + device() + ' can\'t play. ' + pickOther(codecs) };
        var out = { codecs: codecs, url: src };
        if (range === 'PQ' || range === 'HLG') tell('compat hdr onTv=' + onTv + ' video=' + wireless() + ' shows=' + showsHdr());
        if ((range === 'PQ' || range === 'HLG') && variant && !showsHdr()) {
            var base = src.split('?')[0].replace(/[^/]*$/, '');
            out.url = base + variant;
            out.air = base + variant.replace(/video\.m3u8.*$/, 'air.m3u8');
            out.subs = subs.map(function (l, i) {
                return { index: i, label: attr(l, 'NAME'), language: attr(l, 'LANGUAGE'), ruby_reload: true,
                    url: base + attr(l, 'URI').replace(/\.m3u8(\?.*)?$/, '.vtt$1') };
            });
            console.log('Ruby compat', 'HDR video this browser can\'t show: the video playlist, subtitles as files', out.subs.length);
        }
        return out;
    }

    // An HDR film AirPlayed from a screen without HDR keeps its subtitles on the phone: the TV fetches the video
    // playlist alone (no subtitles), the page draws them from .vtt files (the user, 2026-12-18, Harry Potter 2160p
    // from an iPhone, iOS 18.7). Two tries that evening failed and were taken out: switching to the master once
    // the video was on the TV (c224188) dropped the route, switched back and looped; giving the master from the
    // start while the TV was connected (c43827e) loaded nothing on the phone ("not playing yet after 10s, buffered
    // none", the master's only variant PQ), so AirPlay never took over. airhdr.js does it with a master the phone can
    // open (out.air). The lines below log the route and choice.
    var onTv = false;
    document.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', function (e) {
        if (e.target && e.target.tagName === 'VIDEO') onTv = !!e.target.webkitCurrentPlaybackTargetIsWireless;
        tell('compat route onTv=' + onTv);
    }, true);

    function wireless() {
        var v = Lampa.PlayerVideo.video();
        return !!(v && v.webkitCurrentPlaybackTargetIsWireless);
    }
    // a line in the remux's log (airplay.js's channel): what decided an AirPlayed HDR start
    function tell(text) {
        try { navigator.sendBeacon(Lampa.Torserver.url() + '/gst/log', 'airplay ' + text + ' | ' + navigator.userAgent.slice(0, 60)); } catch (e) {}
    }

    function showsHdr() {
        return !!(window.matchMedia && matchMedia('(video-dynamic-range: high)').matches);
    }

    // the player opens a remux master only after it is read (readMaster)
    function wrapUrl() {
        var url = Lampa.PlayerVideo.url;
        Lampa.PlayerVideo.url = function (src, change) {
            var self = this, args = arguments;
            if (change || !/\/gst\/[0-9a-f]{40}\/master\.m3u8/i.test(src || '')) return url.apply(self, args);
            var c = current;
            var late = new Promise(function (r) { setTimeout(function () { r({ late: true }); }, MASTER_MS); });
            Promise.race([fetch(src, { cache: 'no-store' }).then(function (r) {
                return r.text().then(function (body) { return { ok: r.ok, status: r.status, body: body }; });
            }), late]).then(function (res) {
                // the torrent's fault (still waiting on it, or the server's probe got too little): swarm.js
                // switches to the next release instead of the error
                if (res.late) return heartbeat(src).then(function (h) {
                    var peers = h && h.Torrent && +h.Torrent.active_peers || 0;
                    if (h && h.Swarm && h.Swarm.waiting > 0) return { unopened: peers ? 'slow' : 'nopeers', h: h };
                    return { error: 'The server didn\'t open the file in ' + MASTER_MS / 1000 + ' s: ' + why(h, false, false, true) };
                });
                if (res.ok) return readMaster(src, res.body);
                if (/the torrent sent too little/.test(res.body || '')) return { unopened: 'slow' };
                // another film of this name (server/remux/pick.js sameFilm): the next release
                if (res.status === 409 && /^another film/.test(res.body || '')) return { unopened: 'other' };
                // only dubs in other languages (server/remux/pick.js audioOf): the next one too
                if (res.status === 409 && /^no English audio/.test(res.body || '')) return { unopened: 'dubbed' };
                // no video in the file, or one no browser plays (MPEG-4 of old rips): it never will be, the next release
                if (/video codec not playable|no video stream/.test(res.body || '')) return { unopened: 'codec' };
                return { error: 'The server couldn\'t play this file: ' + (res.body || 'error ' + res.status).slice(0, 200) + '. Pick another release.' };
            }, function () { return { url: src }; }).then(function (o) {
                if (c && c !== current) return;
                if (current) current.codecs = o.codecs || '';
                if (o.unopened) {
                    console.log('Ruby compat', 'the server couldn\'t open the file:', o.unopened);
                    if (window.rubySwarm && rubySwarm.unopened(src, o.unopened)) return stopWatching();
                    if (o.unopened === 'other') return fail('Every release found for this title is a different film with the same name.');
                    if (o.unopened === 'dubbed') return fail('Every release found for this title is dubbed in another language.');
                    if (o.unopened === 'codec') return fail('This title is only there in an old video format that can\'t be played here.');
                    return fail(o.h ? 'The server didn\'t open the file in ' + MASTER_MS / 1000 + ' s: ' + why(o.h, false, false, true) :
                        'The server couldn\'t open the file: the torrent sent too little to read. Pick another release.');
                }
                if (o.error) return fail(o.error);
                return started(src, c).then(function (go) {
                    if (!go) return;
                    if (c) { c.handed = true; c.idleSince = 0; }
                    url.call(self, o.url || src);
                    if (o.subs && o.subs.length) Lampa.Player.subtitles(o.subs);
                    if (window.rubyAirHdr) rubyAirHdr.opened(o);
                });
            });
        };
    }

    // Safari's own HLS gives up on a first segment that is slow to come: it asks again every 5 s and after ~35 s
    // stops with "media failed to decode", which said "this iPhone can't play HEVC" (Iskrata's iPhone, Desperate
    // Housewives S3E7, 2026-11-09 17:30 UTC: the torrent cold, seg0 written after 55 s, error at 36 s; the same
    // file played a minute later). So it gets the stream once the remux has written the start (heartbeat
    // Startup.pct 100), at most START_MS: until then the player shows its loading, and swarm.js and the watch
    // (begin) handle a torrent that doesn't come. hls.js waits on its own (MSE).
    // The remux writes segments only when asked for one, so while the player waited nobody did, unless a warm-up
    // (warm.js) had: the Ruby Mac app's switch to the next release, and its own start of that release, waited
    // with Startup at 99 and the "didn't load it" check ended them (Desperate Housewives S3E9, 2026-11-13
    // 15:17 UTC: the master read, then no segment request). So the wait asks the remux to make the start
    // (makeStart), and its answer ends the wait too.
    function started(src, c) {
        if (usesMse(document.createElement('video')) || !/[?&]index=\d+/.test(src)) return Promise.resolve(true);
        var t0 = Date.now(), made = false;
        makeStart(src, c).then(function (ok) { made = ok; });
        return new Promise(function (done) {
            (function poll() {
                if (c && c !== current) return done(false);
                heartbeat(src).then(function (h) {
                    if (c && c !== current) return done(false);
                    if (made || !h || !h.Startup || h.Startup.pct >= 100 || Date.now() - t0 > START_MS) {
                        if (Date.now() - t0 > 1500) console.log('Ruby compat', 'start written after', Math.round((Date.now() - t0) / 1000), 's: playing');
                        return done(true);
                    }
                    setTimeout(poll, 1500);
                });
            })();
        });
    }

    // the remux's warm-up (server/remux/warm.js) for this stream's file, from where the player will start: true
    // once those segments are written. "busy"/"already warming" (another warm-up, maybe of this file) is false:
    // the heartbeat's Startup still ends the wait.
    function makeStart(src, c) {
        var m = /^(.*\/gst\/)([0-9a-f]{40})\/master\.m3u8\?(?:.*&)?index=(\d+)/i.exec(src);
        if (!m) return Promise.resolve(false);
        var q = 'now=1&hash=' + m[2] + '&index=' + m[3] + (c && c.resume ? '&at=' + Math.floor(c.resume) : '') +
            (/[?&]lang=ja\b/.test(src) ? '&lang=ja' : '') + (/&tmdb=\d+&kind=\w+/.exec(src) || [''])[0];
        return fetch(m[1] + 'warm?' + q, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
            console.log('Ruby compat', 'start made:', j ? 'segments ' + j.segments.join('-') : 'no');
            return !!(j && j.segments);
        }, function () { return false; });
    }

    // where Lampa's player will start this stream (app.min.js: its saved time, if over 10 s and under 90 %)
    function resumeAt(data) {
        var t = data && data.timeline;
        return t && t.time > 10 && t.percent < 90 ? t.time : 0;
    }

    // the selected subtitle file again (Lampa's mode setter loads its url)
    function reloadSubs() {
        if (!Lampa.Player.opened()) return;
        var video = Lampa.PlayerVideo.video();
        ((video && video.customSubs) || []).forEach(function (s) { if (s.ruby_reload && s.selected) s.mode = 'showing'; });
    }

    function device() {
        var ua = navigator.userAgent;
        return /iPhone|iPad/.test(ua) ? 'device' : /Android/.test(ua) ? 'phone' : 'browser';
    }

    // the advice for a video this device didn't play: another codec, unless it already is the common one
    function pickOther(codecs) {
        return /^avc1/.test(codecs || '') || !codecs ? 'Pick another release.' : 'Pick an H.264 (x264) release.';
    }

    // why a video didn't start or stopped: 'unplayed', 'nopeers', 'barely', 'noanswer', 'opening', 'link' (this
    // device's connection) or 'unstarted'
    function cause(h, played, ready, opening, loading) {
        var t = (h && h.Torrent) || {};
        // the start is written and no picture: where Safari plays HLS itself, for a codec it says it plays, that
        // is its connection (it was "didn't play it (HEVC)" 20 s into a 1080p resume on a 2.5 Mbit/s link, iOS 27
        // simulator 2026-11-18, while the first 6 MB segment was still coming; Caddy and the tunnel take a segment
        // from the remux in under 0.4 s, so the server can't see a slow device)
        if (!played && ready) return nativeDecodes() ? 'link' : 'unplayed';
        // stuck while no request waits on the torrent: the server is ahead and this device's link is the slow
        // part. The torrent then reads nothing because nobody asks, which said "the torrent is barely
        // downloading (13 peers, 0.0 Mbit/s)" (iOS 27 simulator on a 2.5 Mbit/s link to a 3.0 Mbit/s 1080p,
        // 2026-11-18)
        if (!opening && (played || loading) && h && h.Swarm && !rubySwarm.held(h, current ? current.at : 0)) return 'link';
        if (h && !+t.active_peers) return 'nopeers';
        if (h && (t.download_speed || 0) * 8 / 1e6 < 0.5) return 'barely';
        if (!h && /\/gst\//.test(current && current.url || '')) return 'noanswer';
        if (opening) return 'opening';
        if (played || loading) return 'link';
        return 'unstarted';
    }
    function why(h, played, ready, opening, loading) {
        var t = (h && h.Torrent) || {}, peers = +t.active_peers || 0, speed = ((t.download_speed || 0) * 8 / 1e6).toFixed(1);
        var codecs = current && current.codecs, what = codecs ? ' (' + codecName(codecs) + ' video)' : '';
        switch (cause(h, played, ready, opening, loading)) {
            case 'unplayed': return 'the server has sent its start, but this ' + device() + ' didn\'t play it' + what + '. ' + pickOther(codecs);
            case 'nopeers': return 'nobody is sharing this release right now (0 peers). Pick another release.';
            case 'barely': return 'the torrent is barely downloading (' + peers + ' peers, ' + speed + ' Mbit/s). Pick another release.';
            case 'noanswer': return 'the server isn\'t answering. Try again in a minute.';
            case 'opening': return 'it is still reading the torrent (' + peers + ' peers, ' + speed + ' Mbit/s). Try again, or pick another release.';
            case 'link': return linkText(played);
            default: return 'it is downloading, but this ' + device() + ' didn\'t start it' + what + '. ' + pickOther(codecs);
        }
    }

    // the player is the browser's own HLS and says it decodes the stream's video: Safari's errors and stalls then
    // come from its connection
    function nativeDecodes() {
        var v = Lampa.PlayerVideo.video(), codecs = current && current.codecs;
        return !!(v && codecs && !usesMse(v) && decodes(codecs.split(',')[0]));
    }

    function linkText(played) {
        return played ? 'the server has it, so this ' + device() + '\'s connection is too slow for this release. Try a smaller one (720p or 1080p).' :
            'this ' + device() + ' is loading it too slowly: its connection is too slow for this release. Try a smaller one (720p).';
    }

    // this device's connection can't carry the release: the next smaller one where it was (play.js), else `text`
    function tooSlow(text) {
        stopWatching();
        if (window.rubyPlay && rubyPlay.smaller && rubyPlay.smaller()) return;
        fail(text);
    }

    // Lampa lists the torrent's own subtitle files (parseSubs) by their stream address, which with the remux is a master
    // playlist of the .srt: error 500, and Lampa shows that list instead of the stream's own tracks. The remux
    // already offers those files in the master (server/remux/sidecar.js), so they are left out before Lampa reads
    // them ("ready"). Knives Out by YTS, 2026-12-24: master.m3u8?index=2 for its .srt, answered 500.
    function dropFileSubs(data) {
        if (!data || !Array.isArray(data.subtitles)) return;
        var left = data.subtitles.filter(function (s) { return !/\/gst\/[0-9a-f]{40}\/master\.m3u8/i.test(s && s.url || ''); });
        if (left.length !== data.subtitles.length) data.subtitles = left.length ? left : false;
    }

    function begin(data) {
        stopWatching();
        dropFileSubs(data);
        var url = (data && data.url) || '';
        var c = current = { url: url, at: Date.now(), ticked: Date.now(), stuckSince: Date.now(), readySince: 0, idleSince: 0, played: false, lastTime: -1, codecs: '',
            resume: resumeAt(data), handed: !/\/gst\/[0-9a-f]{40}\/master\.m3u8/i.test(url) };
        watch = setInterval(function () {
            var v = Lampa.PlayerVideo.video();
            if (!v || current !== c) return;
            // a page that slept (a Mac whose film plays on the TV) saw nothing: that time isn't a stall. Knives Out,
            // 2026-12-24: over 10 min asleep counted as stuck, so the page switched the film to 720p as it woke
            var slept = Date.now() - c.ticked - POLL_MS;
            c.ticked = Date.now();
            if (slept > POLL_MS) ['stuckSince', 'readySince', 'idleSince'].forEach(function (k) { if (c[k]) c[k] += slept; });
            var moving = rubySwarm.moving(v, c);
            if (moving && v.currentTime > 0.2) c.played = true;
            c.lastTime = v.currentTime;
            if (moving || v.paused && (c.played || v.readyState >= 3)) c.stuckSince = Date.now();
            var stuck = Date.now() - c.stuckSince;
            if (c.played ? stuck < STALL_MS : stuck < POLL_MS) return;
            heartbeat(url).then(function (h) {
                if (current !== c) return;
                var ready = !!(h && h.Startup && h.Startup.pct >= 100);
                // only once the player has the stream: until then the video is the last start's, its currentSrc
                // that stream's, and nobody asks the remux for anything on purpose (started())
                var idle = c.handed && !c.played && !ready && !!v.currentSrc && !!(h && h.Swarm) && h.Swarm.waiting === 0;
                c.idleSince = idle ? c.idleSince || Date.now() : 0;
                if (idle && Date.now() - c.idleSince >= IDLE_MS)
                    return fail('The video didn\'t start: this ' + device() + ' didn\'t load it. Press play, or close the player and start it again.');
                // "sent but not played" only for a video with no picture at all (readyState under 2, as on the
                // iPhone that loaded nothing): one that has data is loading, slowly (the iOS simulator on a shared
                // link was called "didn't play it" 25 s in and played 2 s later, 2026-10-20)
                var blank = ready && v.readyState < 2;
                if (!c.played) {
                    c.readySince = blank ? c.readySince || Date.now() : 0;
                    if (!(blank && Date.now() - c.readySince >= START_READY_MS) && stuck < START_MS) return;
                }
                var loading = v.readyState >= 2, text = (c.played ? 'Playback stopped: ' : 'The video didn\'t start: ') + why(h, c.played, blank, false, loading);
                if (cause(h, c.played, blank, false, loading) === 'link') return tooSlow(text);
                fail(text);
            });
        }, POLL_MS);
    }

    // Safari lets a <video> load and play only from a tap on it, or once a tap has called its play()/load().
    // A start's stream comes seconds after the tap (the pick, the torrent, the master), and Lampa makes a new
    // <video> for each, so Safari refused every start (play(): NotAllowedError). The iOS 27 simulator loaded it
    // anyway and showed a paused player; an iPhone (iOS 18.7, Desperate Housewives, 2026-10-20) loaded nothing,
    // not even the video playlist, and the spinner stayed. So each tap and key press readies one <video>
    // (load() with no source), and Lampa's player takes it (app.min.js create$9, "Lampa Desktop:"): in the
    // simulator the same start then played by itself, no refusal.
    var spare = null;
    // each time: an event that isn't a tap (a swipe's touchend) readies nothing, the next tap must
    function ready() {
        if (!spare) spare = document.createElement('video');
        try { spare.load(); } catch (e) {}
    }
    function video() { var v = spare; spare = null; return v; }
    ['touchend', 'click', 'keydown'].forEach(function (e) { document.addEventListener(e, ready, true); });

    window.rubyCompat = { caps: caps, playable: playable, decodes: decodes, video: video, showsHdr: showsHdr, fail: fail };

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Player || !Lampa.PlayerVideo || !Lampa.Storage || !Lampa.Platform) return;
        clearInterval(t);
        wrapUrl();
        setInterval(reloadSubs, 30000);
        Lampa.Player.listener.follow('start', begin);
        Lampa.Player.listener.follow('destroy', stopWatching);
        // a switch inside the player (swap.js): nothing to judge while the next release is readied, then its stream
        if (window.rubySwap) rubySwap.follow(function (e) {
            if (e.type === 'swapping') stopWatching();
            else begin({ url: e.url });   // swapped, or failed: the old stream again
        });
        // a decoding error from the video itself: Lampa's "Failed to decode video", with the codec said, unless it
        // never played and the server hasn't written its start: then the torrent was too slow (started()).
        // Safari's own HLS says "Media failed to decode" also when this device's connection is the slow part:
        // a codec it says it decodes then means that, and the next smaller release plays where it was (tooSlow).
        // The Phantom of the Opera (x265 1080p, needs ~4.2 Mbit/s with headroom) on a Mac on 2-3.5 Mbit/s,
        // 2026-11-15 20:33 UTC: segments came back to back at that rate, buffered stuck 0.5 s past the resume
        // point, the error after ~55 s, twice; "couldn't play this release's HEVC video" on screen, though the
        // same Mac had played that file the day before.
        Lampa.PlayerVideo.listener.follow('error', function (e) { if (e.fatal) setTimeout(closeButton, 0); });   // once Lampa has drawn it
        Lampa.PlayerVideo.listener.follow('error', function (e) {
            if (!current || !e.fatal || e.ruby || !current.codecs) return;
            var c = current;
            (c.played ? Promise.resolve(null) : heartbeat(c.url)).then(function (h) {
                if (current !== c) return;
                var slow = h && h.Startup && h.Startup.pct < 100;
                if (!slow && nativeDecodes()) return tooSlow('This ' + device() + ' stopped: ' + linkText(c.played));
                stopWatching();
                Lampa.PlayerVideo.listener.send('error', { fatal: true, ruby: true, error: slow ?
                    'This ' + device() + ' stopped waiting for the video: ' + why(h, false, false, true) :
                    'This ' + device() + ' couldn\'t play this release\'s ' + codecName(c.codecs) + ' video. ' + pickOther(c.codecs) });
            });
        });
    }, 100);
})();
