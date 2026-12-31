// lampa-remux: plays any torrent file in a browser by repackaging it as HLS (server/remux/README.md).
// Speaks the protocol Lampa uses for TorrServer's GStreamer build ("Settings → TorrServer → transcoding",
// storage key torrserver_gts), so Lampa needs no changes. Serve it at <torrserver url>/gst/:
//   GET /gst/echo                                  -> JSON (Lampa checks this before using /gst/)
//   GET /gst/<hash>/master.m3u8?index=<file>[&lang=ja] -> HLS master (video + audio in that language, English by
//                                                     default + English/Bulgarian/Russian/Italian subtitles, English on by
//                                                     themselves when the audio isn't English); with
//                                                     &tmdb=&kind=movie, 409 when the video's length says it is
//                                                     another film of that name (pick.js sameFilm); with &strict=1,
//                                                     409 when it has only dubs in other languages (pick.js audioOf)
//   GET /gst/<hash>/<file>.<lang>/video.m3u8, init.mp4, seg<n>.m4s, <track>.m3u8, <track>-<n>.vtt
//                                                     (track: sub<k> the file's own, os<lang> from OpenSubtitles)
//   GET /gst/<hash>/<file>.<lang>/<track>.vtt         -> one whole subtitle track, as far as it is known
//   GET /gst/<hash>/heartbeat[?index=<file>]       -> TorrServer's stats for the player's info panel, plus with
//                                                     index Startup: { pct }, how far that file is from playing
//                                                     (startup.js)
//   GET /gst/remove?hash=<hash>                    -> stop and drop the torrent
//   GET /gst/src/<hash>/<file>[?rec=1]             -> the file's bytes for ffmpeg/ffprobe on this machine, from disk
//                                                     where its first open read them (source.js)
//   GET /gst/speedtest?mb=4                        -> random bytes, for the browser to time its connection
//   POST /gst/log                                  -> lines from a player (desktop/airplay.js), printed in this log
//   GET /gst/swarm?hash=<hash>,<hash>...           -> real seeder counts from trackers, and the releases seen dead
//                                                     (swarm.js; the heartbeat says Swarm: { dead, stalled, waiting })
//   GET /gst/pick?tmdb=<id>&kind=movie|tv[&season=&episode=][&lang=ja] -> the releases to play, ranked, per
//                                                     resolution (pick.js); GET /gst/link?u=: a .torrent link of theirs
//   GET /gst/warm?link=<magnet>[&season=&episode=][&pct=] or ?hash=&index= -> the file opened and its first
//                                                     seconds made before anyone plays it (warm.js)
//   GET /gst/home?tmdb=<id>[&kind=tv&season=&episode=][&lang=ja]
//                                                  -> { notOut: '' | YYYY-MM-DD | 'soon' (not out at home yet), none: '' |
//                                                     'cinema' | 'none' (nothing to play) } for the Play buttons (pick.js home)
//   GET /gst/jackett/api/v2.0/indexers/<x>/results?... -> Lampa's own Jackett search, the key added here and
//                                                     taken out of the answer (pick.js lampaSearch)
//   POST /gst/pick/failed?hash=&tmdb=&kind=&why=   -> a player gave up on a release: not offered again
//                                                     (releases.js); why=lacks&season=&episode=: not for that episode
//   POST /gst/download, GET /gst/downloads, GET /gst/download/<id>/<name>.mp4, POST /gst/download/<id>/cancel
//                                                  -> a file made into an MP4 to keep (download.js)
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const media = require('./media');
const { Session, live, cutting } = require('./session');
const shelf = require('./shelf');
const startup = require('./startup');
const source = require('./source');
const cfg = require('./config');
const blank = require('./blank');
const { post: torrserver, describe, keep, forget } = require('./torrserver');
const downloads = require('./download');
const swarms = require('./swarm');   // (swarm() below is the log's peers line)
const picks = require('./pick');
const releases = require('./releases');
const warms = require('./warm');

// a TV on AirPlay asks for nothing while paused, and the phone that sent it may be locked (no heartbeat): its
// segments stay 2 h, so a resume is served from disk (an AirPlay TV gives up on a segment after 5 s)
const IDLE_KILL_MS = 60000, IDLE_DROP_MS = 2 * 3600e3, SLOW_MS = 3000;
// a film closed on one device stays in TorrServer while another was heard of this lately (a paused one's page may sleep)
const WATCHED_MS = 10 * 60000;
const sec = ms => (ms / 1000).toFixed(1) + ' s';

// every log line with its time: a slow start or a hang is matched to what the player saw
for (const k of ['log', 'error']) {
    const orig = console[k];
    console[k] = (...a) => orig(new Date().toISOString().slice(5, 19).replace('T', ' '), ...a);
}

const sessions = new Map();   // "<hash>:<file>" -> Promise<Session>

function session(hash, index, lang) {
    const key = `${hash}:${index}:${lang}`, had = sessions.get(key);
    // opened before its title was known (a warm-up that didn't say), with no English in it: which track plays goes by the
    // title's own language (media.js pickAudio), so it is looked at once more
    if (had && !(had.guessed && releases.titleOf(hash))) return had;
    const title = releases.titleOf(hash);
    const p = (async () => {
        const old = had && await had.catch(() => null);
        const m = await media.load(hash, index, lang, title ? await picks.original(title.tmdb, title.kind) : '');
        if (title) releases.heard(title.tmdb, title.kind, hash, m.langs);
        p.guessed = m.guessed && !title;
        if (old && (old.m.audio || {}).index === (m.audio || {}).index) return old;
        if (old) old.close();
        // (its own folder: another process may have chosen another track for want of the title, and segments of two don't mix)
        const s = new Session(m, path.join(cacheDir, `${hash}-${index}-${lang}${m.foreign ? '-a' + m.audio.index : ''}`));
        console.log(`${hash.slice(0, 8)}:${index} ${m.video.codec_name} ${m.resolution}, audio ${m.audio ? m.audio.codec_name + ' ' + ((m.audio.tags || {}).language || '?') : 'none'}` +
            `${m.foreign ? ` (it has ${m.langs.join(' ')})` : ''}, subtitles ${m.subs.map(x => x.lang).join(' ') || 'none'}, ${m.bounds.length - 1} segments (${m.cuesUsed ? 'keyframes' : 'fixed'})`);
        return s;
    })();
    p.catch(e => { console.error(`${key}: ${e.message}`); if (sessions.get(key) === p) sessions.delete(key); });
    sessions.set(key, p);
    return p;
}

function forHash(hash) {
    return [...sessions.keys()].filter(k => k.startsWith(hash + ':')).map(k => sessions.get(k));
}

// the torrent's state for the log: how many peers it reaches and how fast it downloads
async function swarm(hash) {
    const t = await torrserver('/torrents', { action: 'get', hash }) || {};
    return `peers ${t.active_peers || 0}/${t.total_peers || 0}, ${((t.download_speed || 0) / 1e6).toFixed(1)} MB/s`;
}

const LANG_NAMES = { en: 'English', bg: 'Bulgarian', ru: 'Russian', it: 'Italian' };

// Which player asks: two devices on one film are told apart by it (session.js viewers). Each tab names itself in the
// stream's address (`who`, desktop/play.js); without it (a page from before 2026-12-25) the address it comes from and its
// browser. Hashed, it goes into every path of the master, so an AirPlay TV fetching them counts as the page that sent it
// there, and a restart changes nothing. Not the sign-in cookie: Safari's and a TV's video requests come without it (the
// access logs of 2026-12-25)
const crypto = require('crypto');
const idOf = x => crypto.createHash('sha256').update(x).digest('hex').slice(0, 8);
const device = req => idOf((req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress) + ' ' + req.headers['user-agent']);
const viewer = (req, url) => url.searchParams.get('who') ? idOf(url.searchParams.get('who')) : device(req);

// tv: the master for an AirPlay receiver asking for the video playlist (tvMaster): the same folder, the subtitle
// the page shows turned on. tv.air: the master of an AirPlayed HDR film (airMaster), tv.blank with the SDR variant
function master(s, who, tv) {
    // the title rides along in every path (<file>.<lang>.<kind><tmdb>/): a session made again from a segment
    // request (after a restart the player carries on without asking for the master) still knows the episode; and the
    // viewer (<file>.<lang>[.<kind><tmdb>].v<id>/)
    const src = s.source, m = s.m, tracks = s.tracks();
    const base = tv ? '' : `${m.index}.${m.lang}${src ? '.' + (src.kind === 'movie' ? 'm' : 't') + src.tmdb : ''}.v${who}/`;
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
    // the menu shows NAME, which must be unique; the player picks by LANGUAGE (desktop/player.js)
    const names = new Set();
    tracks.forEach((t, k) => {
        let name = LANG_NAMES[t.lang] + (t.title && !/^(english|bulgarian|russian|italiano?)$/i.test(t.title) ? ` (${t.title.replace(/"/g, '')})` : '');
        for (let i = 2; names.has(name); i++) name = `${LANG_NAMES[t.lang]} ${i}`;
        names.add(name);
        const first = tracks.findIndex(x => x.lang === t.lang) === k;
        lines.push(`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${name}",LANGUAGE="${t.lang}",` +
            `DEFAULT=${(tv ? t.id === tv.sub : m.subsOn && k === 0 && t.lang === 'en') ? 'YES' : 'NO'},AUTOSELECT=${first || (tv && t.id === tv.sub) ? 'YES' : 'NO'},` +
            // the TV loads a track only when the phone selects it, and the phone has none to select (tvMaster): it shows a
            // forced one by itself (2026-12-18: DEFAULT=YES alone, the TV never asked for osen.m3u8)
            `FORCED=${tv && !tv.air && t.id === tv.sub ? 'YES' : 'NO'},URI="${base}${t.id}.m3u8"`);
    });
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${m.bandwidth},CODECS="${m.codecs}"` +
        (m.resolution ? `,RESOLUTION=${m.resolution}` : '') + `,VIDEO-RANGE=${m.videoRange}` + (tracks.length ? ',SUBTITLES="subs"' : ''));
    lines.push(`${base}video.m3u8${tv ? '?media=1' : ''}`);
    if (tv && tv.blank) lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=20000,CODECS="${blank.CODECS}",RESOLUTION=${blank.RESOLUTION},VIDEO-RANGE=SDR` +
        (tracks.length ? ',SUBTITLES="subs"' : ''), 'blank.m3u8');
    return lines.join('\n') + '\n';
}

// An AirPlay receiver fetching the stream itself. A Samsung TV says "AirPlay/2.0 ... MFi_AirPlay_Device". An LG TV runs
// Apple's AirPlay web app in its browser: its User-Agent is any webOS page's ("Web0S ... WebAppManager", also Lampa's
// own on that TV), and only the Referer tells it apart (Knives Out from a Mac, 2026-12-24: taken for a browser, the TV
// got the video alone and showed no subtitles)
const airplayTv = req => /^AirPlay\//.test(req.headers['user-agent'] || '') ||
    /^https:\/\/[a-z0-9.-]+\.cdn-apple\.com\/airplay_webapp\//.test(req.headers.referer || '');

// An HDR film AirPlayed from a phone whose screen doesn't show HDR: the phone plays the video playlist alone
// (desktop/compat.js), which has no subtitles, and draws them itself from <track>.vtt, so they stayed on the phone
// (the user, 2026-12-18, Harry Potter and the Half-Blood Prince 2160p, iPhone iOS 18.7, a Samsung TV). The phone
// can't be given a master instead: with this video every master failed on it, also one with nothing but BANDWIDTH
// (iOS 27 simulator, the film's own segments, 2026-12-18: "loads nothing" marked PQ, "Media failed to decode"
// otherwise; the video playlist alone played). The TV fetches the stream itself from the same address, as
// an AirPlay receiver (airplayTv): it gets a master for that playlist, with the subtitle the page last loaded turned on.
function tvMaster(req, s, url, who) {
    return airplayTv(req) && /^(PQ|HLG)$/.test(s.m.videoRange) && !url.searchParams.has('media') &&
        s.tracks().length ? master(s, who, { sub: s.subOf(who) }) : null;
}

// The other way for the same film (desktop/airhdr.js, 2026-12-25): once the video is on the TV, the page changes to this
// address. The phone gets a master with a black SDR variant beside the HDR one (blank.js): with one, Safari without HDR
// opens it and has the subtitle tracks, so what is picked on the phone goes to the TV as for any film. The TV asks for the
// same address and gets the HDR variant alone, never the black one; so does anything that isn't Safari on a phone or Mac.
function airMaster(req, s, who) {
    const phone = !airplayTv(req) && /^Mozilla\/5\.0 \((iPhone|iPad|iPod|Macintosh)/.test(req.headers['user-agent'] || '');
    return { phone, text: master(s, who, { sub: s.subOf(who), air: true, blank: phone }) };
}

function playlist(s, item, map) {
    const b = s.m.bounds, n = b.length - 1;
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, b[i + 1] - b[i]);
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${Math.ceil(max)}`, '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS'];
    if (map) lines.push(`#EXT-X-MAP:URI="${map}"`);
    for (let i = 0; i < n; i++) lines.push(`#EXTINF:${(b[i + 1] - b[i]).toFixed(6)},`, item(i));
    lines.push('#EXT-X-ENDLIST');
    return lines.join('\n') + '\n';
}

// random bytes (can't be compressed or cached) for the browser to time its connection to this server
const NOISE = require('crypto').randomBytes(1 << 20);
function speedtest(res, mb) {
    const n = Math.min(Math.max(parseInt(mb, 10) || 4, 1), 16);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': n * NOISE.length, 'Cache-Control': 'no-store' });
    let i = 0;
    const more = () => { while (i < n) { i++; if (!res.write(NOISE)) return res.once('drain', more); } res.end(); };
    more();
}

// the audio languages a player may ask for (media.js LANGS); anything else is English
const lang = l => (l === 'ja' ? 'ja' : 'en');

const TYPES = { m3u8: 'application/vnd.apple.mpegurl', mp4: 'video/mp4', m4s: 'video/iso.segment', vtt: 'text/vtt; charset=utf-8' };

function send(res, status, body, type) {
    res.writeHead(status, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*' });
    res.end(body);
}

// A Range is answered with just that part: Safari resumes a segment whose download broke with "bytes=<got>-",
// and on 2026-11-03 14:01 the whole file (200) came back for seg270's resume; playback stayed frozen at 25:54
function sendFile(res, file, range) {
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': TYPES[file.split('.').pop()], 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*' };
    const r = /^bytes=(\d*)-(\d*)$/.exec(range || '');
    let start = 0, end = size - 1;
    if (r && (r[1] || r[2])) {
        if (r[1]) { start = +r[1]; if (r[2]) end = Math.min(+r[2], size - 1); }
        else start = Math.max(0, size - +r[2]);   // the last N bytes
        if (start > end) {
            res.writeHead(416, Object.assign(headers, { 'Content-Range': `bytes */${size}` }));
            return res.end();
        }
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    res.writeHead(headers['Content-Range'] ? 206 : 200, Object.assign(headers, { 'Content-Length': end - start + 1 }));
    fs.createReadStream(file, { start, end }).pipe(res);
}

// a player's lines (desktop/airplay.js): at most 8 KB, each line cut at 300 characters
function playerLog(req, res) {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', c => { if (body.length < 8192) body += c; });
    req.on('end', () => {
        for (const line of body.slice(0, 8192).split('\n').filter(Boolean)) console.log('airplay', line.slice(0, 300).replace(/[^\x20-\x7e]/g, '?'));
        send(res, 200, 'ok');
    });
}

// waiting for the torrent's data (the probe, a segment): swarm.js tells a dead swarm by such waits. Only while
// the player still asks (a closed tab's request isn't waiting) and, for a segment, while ffmpeg reads for it
async function fed(hash, p, res, reading, file) {
    const end = swarms.waiting(hash.toLowerCase(), reading, file);
    // (reading: a segment, the only requests whose giving up counts)
    res.on('close', () => end(reading && 'gaveup'));
    try { const v = await p; end(reading && 'served'); return v; } finally { end(); }
}

// An AirPlay TV at home fetched the stream through the public address: out to Cloudflare and back, and it got
// 8.5 Mbit/s there (2026-12-18, Harry Potter 2160p REMUX on a Samsung TV: 587 MB in 554 s, behind the ~10 Mbit/s the
// film needs, so it kept stalling), while a Mac at home got 160 Mbit/s on the same path and 240 Mbit/s from the
// home address. A TV asking for a playlist from the home's own public IP (Cloudflare's Cf-Connecting-Ip, the same
// as this server's) is sent to the home address; its segments then come from there (relative URLs). Not an LG TV
// (airplayTv): its AirPlay is a web page on https, which may not load http.
let homeIp = '';
function learnHomeIp() {
    if (!cfg.lanBase) return;
    https.get('https://www.cloudflare.com/cdn-cgi/trace', r => {
        let t = '';
        r.on('data', d => { t += d; });
        r.on('end', () => { const m = /^ip=(.+)$/m.exec(t); if (m) homeIp = m[1].trim(); });
    }).on('error', () => {});
}
learnHomeIp();
setInterval(learnHomeIp, 10 * 60e3).unref();
function lanRedirect(req, url) {
    if (!cfg.lanBase || !homeIp || !/\.m3u8$/.test(url.pathname) || !/^AirPlay\//.test(req.headers['user-agent'] || '')) return null;
    if ((req.headers['cf-connecting-ip'] || '') !== homeIp) return null;
    const to = cfg.lanBase + url.pathname.replace(/^.*?\/gst\//, '/gst/') + url.search;
    console.log(`AirPlay at home: ${url.pathname.split('/').slice(-2).join('/')} from the home address`);
    return to;
}

// This episode is made to its end: the torrent's next one is made too while it plays (session.js prefetch), so it
// starts from disk and a thin torrent gets the whole episode's time for it
function nextEpisode(s, hash, lang) {
    if (draining || !s.whole()) return;
    if (!s.next) s.next = torrserver('/torrents', { action: 'get', hash }).then(t => {
        const all = ((t && t.file_stats) || []).map(f => ({ id: f.id, e: warms.span(f.path.split('/').pop()) })).filter(f => f.e && warms.isVideo(f.id, t));
        const me = all.find(f => String(f.id) === String(s.m.index));
        // the episode after it, or the next season's first. A later one isn't next: the player gets the one missing here from
        // another torrent (desktop/nextpick.js), which this one would only slow down
        const next = me && (all.find(f => f.e.season === me.e.season && f.e.first === me.e.last + 1) ||
            !all.some(f => f.e.season === me.e.season && f.e.first > me.e.last) && all.find(f => f.e.season === me.e.season + 1 && f.e.first === 1));
        if (!next) return null;
        console.log(`${hash.slice(0, 8)}:${s.m.index} is all made: the next episode is file ${next.id}`);
        return session(hash, String(next.id), lang);
    }).catch(e => { console.error('next episode:', e.message); return null; });
    s.next.then(n => n && n.prefetch());
}

async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.replace(/^.*?\/gst\//, '').split('/').map(decodeURIComponent);
    const [hash, a, b] = parts;
    const lan = lanRedirect(req, url);
    if (lan) { res.writeHead(302, { Location: lan, 'Cache-Control': 'no-store' }); return res.end(); }

    // ffmpeg's and ffprobe's own reads of a torrent file (source.js), never from outside (Caddy adds the header)
    if (hash === 'src' && /^[0-9a-f]{40}$/i.test(a || '') && /^\d+$/.test(b || '') && !req.headers['x-forwarded-for'])
        return source.handle(req, res, a.toLowerCase(), b, url.searchParams.get('rec') === '1');
    if (hash === 'speedtest') return speedtest(res, url.searchParams.get('mb'));
    if (hash === 'log' && req.method === 'POST') return playerLog(req, res);
    if (hash === 'swarm') return send(res, 200, JSON.stringify(await swarms.report(url.searchParams.get('hash') || '')), 'application/json');
    if (hash === 'pick' && a === 'failed' && req.method === 'POST') {
        const q = url.searchParams, h = q.get('hash') || '';
        if (!/^[0-9a-f]{40}$/i.test(h) || !/^\d+$/.test(q.get('tmdb') || '')) return send(res, 400, 'hash and tmdb needed');
        // a pack without the episode opened from it (desktop/play.js)
        if (q.get('why') === 'lacks') {
            if (!/^\d+$/.test(q.get('season') || '') || !/^\d+$/.test(q.get('episode') || '')) return send(res, 400, 'season and episode needed');
            releases.lacks(q.get('tmdb'), h, q.get('season'), q.get('episode'), (q.get('title') || '').slice(0, 300));
            return send(res, 200, 'ok');
        }
        releases.failed(h, (q.get('why') || 'failed').slice(0, 20), { tmdb: q.get('tmdb'), kind: q.get('kind') }, (q.get('title') || '').slice(0, 300));
        return send(res, 200, 'ok');
    }
    if (hash === 'pick') return picks.pick(url.searchParams).then(p => send(res, 200, JSON.stringify(p), 'application/json'),
        e => { console.error('pick:', e.message); send(res, e.status || 500, JSON.stringify({ error: e.message }), 'application/json'); });
    if (hash === 'home') return picks.home(url.searchParams).then(p => send(res, 200, JSON.stringify(p), 'application/json'),
        e => send(res, e.status || 500, JSON.stringify({ error: e.message }), 'application/json'));
    if (hash === 'warm') return warms.warm(url.searchParams, session, () => res.destroyed).then(w => send(res, 200, JSON.stringify(w), 'application/json'),
        e => { if (!e.status) console.error('warm:', e.message); send(res, e.status || 500, JSON.stringify({ error: e.message }), 'application/json'); });
    if (hash === 'link') return picks.link(url.searchParams.get('u'), res);
    if (hash === 'jackett') return picks.lampaSearch('/' + parts.slice(1).join('/'), url.search.slice(1), res)
        .catch(e => { console.error('jackett search:', e.message); if (!res.headersSent) send(res, 502, e.message); else res.end(); });
    if (hash === 'echo') return send(res, 200, '{"remux":true}', 'application/json');   // Lampa parses it as JSON
    // (loopback only, like everything here: Caddy publishes /gst/, so its proxied requests are refused)
    if (hash === 'handover' && req.method === 'POST' && !req.headers['x-forwarded-for']) {
        send(res, 200, JSON.stringify({ sessions: sessions.size, waiting: waiting.size - 1 }), 'application/json');
        return handover();
    }
    if (hash === 'remove') {
        const h = url.searchParams.get('hash') || '';
        // ffmpeg stops, the segments stay: a reopen (the next start, a switch back to this release) plays the ones
        // made and warmed instead of making them again; where the player was stays for days (shelf.js).
        // Closing here deleted the folder, so every reopen remade them (2026-12-18, Harry Potter 2160p: segments
        // 127-141 made again at 19:27:23 and 19:29:07 after each close)
        // Only this viewer's: until 2026-12-25 one device closing a film stopped it for the other too
        const who = viewer(req, url);
        for (const p of forHash(h)) p.then(s => s.leave(who), () => {});
        const watched = [...live.values()].some(s => s.m.hash.toLowerCase() === h.toLowerCase() && s.watching(WATCHED_MS).some(v => v.id !== who));
        // a download still reading it keeps it (Lampa drops the torrent when its file list or player closes)
        if (!watched && !downloads.reading(h)) await torrserver('/torrents', { action: 'drop', hash: h });
        return send(res, 200, 'ok');
    }
    if (hash === 'download' || hash === 'downloads') return downloads.handle(req, res, parts, send);
    if (!/^[0-9a-f]{40}$/i.test(hash || '')) return send(res, 404, 'not found');

    if (a === 'heartbeat') {
        // (a paused player asks for nothing else: its page's heartbeat keeps its run)
        const from = device(req);
        for (const p of forHash(hash)) p.then(s => { s.used = Date.now(); s.beatFrom(from, viewer(req, url)); }, () => {});
        const [cache, torrent] = await Promise.all([torrserver('/cache', { action: 'get', hash }), torrserver('/torrents', { action: 'get', hash })]);
        return send(res, 200, JSON.stringify(Object.assign({ Readers: [], Pieces: {} }, cache,
            { Torrent: torrent || {}, Startup: startup.report(hash, url.searchParams.get('index'), cache, torrent, viewer(req, url)), Swarm: swarms.state(hash.toLowerCase()) })), 'application/json');
    }
    if (a === 'master.m3u8') {
        const t0 = Date.now(), index = url.searchParams.get('index') || '1', st = startup.begin(hash, index);
        releases.watching(hash, url.searchParams.get('tmdb'), url.searchParams.get('kind'));
        const s = st.session = await fed(hash, session(hash, index, lang(url.searchParams.get('lang'))), res, undefined, index);
        const loaded = Date.now();
        await describe(s, hash, url.searchParams.get('tmdb'), url.searchParams.get('kind'));
        // another film of the same name (pick.js sameFilm): the player switches to the next release (desktop/compat.js)
        const other = await picks.sameFilm(url.searchParams.get('tmdb'), url.searchParams.get('kind'), hash, s.m.duration, s.source && s.source.name);
        if (other) return send(res, 409, `another film: this video is ${other}`);
        // a copy Play chose (strict: not one picked by hand from Lampa's list) with neither English nor the title's own
        // language: the next release, too
        if (url.searchParams.get('strict') === '1' &&
            await picks.audioOf(url.searchParams.get('tmdb'), url.searchParams.get('kind'), s.m.langs, lang(url.searchParams.get('lang'))) === 'none')
            return send(res, 409, `no English audio: this file has ${s.m.langs.join(', ')}`);
        // languages the file has no subtitles in wait a little for OpenSubtitles: the master lists them or not
        await Promise.all([s.init(), s.ready()]);   // ready before the player asks for it
        const who = viewer(req, url);
        s.newPlayer(who, device(req));
        send(res, 200, master(s, who), TYPES.m3u8);
        // its file list at once the next time Lampa adds it (torrserver.js keep)
        keep(hash).catch(e => console.error('keep:', e.message));
        // a session that already existed (a seek, another tab) costs nothing: only its first master is logged
        const took = s.m.took || {};
        if (s.logged) return;
        s.logged = true;
        console.log(`${hash.slice(0, 8)}:${index} master in ${sec(Date.now() - t0)}: ` + (took.kept ? 'probe and index kept from an earlier open' :
            `probe ${took.probe} s, index ${took.index} s`) + `, then init and subtitles ${sec(Date.now() - loaded)} (${await swarm(hash)})`);
        return;
    }

    const [file, l, ...more] = (a || '').split('.'), title = more.find(x => /^[mt]\d+$/.test(x));
    const who = (more.map(x => /^v([0-9a-f]{8})$/.exec(x)).find(Boolean) || [])[1] || device(req);
    const t = /^([mt])(\d+)$/.exec(title || '');
    if (t) releases.watching(hash, t[2], t[1] === 'm' ? 'movie' : 'tv');
    const s = await session(hash, file, lang(l));
    if (t) {
        await describe(s, hash, t[2], t[1] === 'm' ? 'movie' : 'tv');
    }
    let m;
    if (b === 'video.m3u8') {
        const tv = tvMaster(req, s, url, who);
        if (tv) console.log(`${hash.slice(0, 8)}:${s.m.index} AirPlay: a master for the TV, subtitles ${s.subOf(who) || 'off'}`);
        return send(res, 200, tv || playlist(s, i => `seg${i}.m4s`, 'init.mp4'), TYPES.m3u8);
    }
    if (b === 'air.m3u8') {
        const air = airMaster(req, s, who);
        console.log(`${hash.slice(0, 8)}:${s.m.index} AirPlay HDR: ${air.phone ? 'the phone\'s master, with a black SDR variant' : 'the TV\'s master, HDR alone'}, subtitles ${s.subOf(who) || 'off'}`);
        return send(res, 200, air.text, TYPES.m3u8);
    }
    if (b === 'blank.m3u8') return send(res, 200, playlist(s, i => `blank${i}.m4s`, 'blank.mp4'), TYPES.m3u8);
    if (b === 'blank.mp4') return send(res, 200, blank.INIT, TYPES.mp4);
    if ((m = /^blank(\d+)\.m4s$/.exec(b)) && +m[1] < s.m.bounds.length - 1)
        return send(res, 200, blank.segment(+m[1], s.m.bounds[+m[1]], s.m.bounds[+m[1] + 1]), TYPES.mp4);
    if (b === 'init.mp4') return sendFile(res, await fed(hash, s.init(), res, undefined, file), req.headers.range);
    if ((m = /^seg(\d+)\.m4s$/.exec(b))) {
        const t0 = Date.now(), bd = s.m.bounds, secs = (bd[+m[1] + 1] - bd[+m[1]]) || 0;
        let served = false;
        res.on('close', () => { if (!served) releases.paced(hash, s.m.index, +m[1], secs, t0, false, who); });
        s.askedAt = t0;
        const made = await fed(hash, s.segment(+m[1], who), res, () => s.reading(+m[1], who), file);
        if (!res.destroyed) { served = true; releases.paced(hash, s.m.index, +m[1], secs, t0, true, who); }
        sendFile(res, made, req.headers.range);
        nextEpisode(s, hash, lang(l));
        releases.sent(hash, s.m.index, +m[1], secs, Date.now() - t0);
        // the player waited for this one (the first segment, a seek, or the download falling behind)
        if (Date.now() - t0 > SLOW_MS) console.log(`${hash.slice(0, 8)}:${s.m.index} seg${m[1]} in ${sec(Date.now() - t0)} (${await swarm(hash)})`);
        return;
    }
    if ((m = /^(sub\d+|os[a-z]{2}|mt[a-z]{2})\.m3u8$/.exec(b)) && await s.hasTrack(m[1])) return send(res, 200, playlist(s, i => `${m[1]}-${i}.vtt`), TYPES.m3u8);
    if ((m = /^(sub\d+|os[a-z]{2}|mt[a-z]{2})\.vtt$/.exec(b)) && await s.hasTrack(m[1])) {
        s.setSub(who, m[1]);   // the one the page shows (tvMaster)
        return send(res, 200, await s.subtitleFile(m[1]), TYPES.vtt);
    }
    if ((m = /^(sub\d+|os[a-z]{2}|mt[a-z]{2})-(\d+)\.vtt$/.exec(b)) && await s.hasTrack(m[1])) return send(res, 200, await s.subtitle(m[1], +m[2], who), TYPES.vtt);
    return send(res, 404, 'not found');
}

// stop ffmpeg for files nobody is watching; forget them after a while (their folder: shelf.js)
setInterval(() => {
    for (const [key, p] of sessions) p.then(s => {
        const idle = Date.now() - s.used;
        if (idle > IDLE_DROP_MS) { s.close(); sessions.delete(key); }
        else s.idle(IDLE_KILL_MS);
    }, () => {});
}, 15000);

// The segments made before a restart (a deploy) stay, so a player is served from disk across it: on 2026-10-24
// a deploy at 14:17:48 wiped them, the next process had to read the torrent again (79 s for seg137, the torrent
// at 0 MB/s), and the TV on AirPlay asked four times, 5 s each, and stopped. They are kept in a folder per
// version of the code that cuts them (its hash: a change to how segments are cut would mix two kinds), so a new
// process never deletes a folder the one handing over to it still writes into. Idle ones are cut down to where the
// player was and kept for days (shelf.js). A segment is written whole (renamed from .tmp), so a killed run leaves no
// half segment.
let cacheDir;
function keepCache() {
    const code = cutting() + ['media.js', 'mp4.js', 'mp4index.js', 'mkv.js']
        .map(f => fs.readFileSync(path.join(__dirname, f))).join('');
    const version = require('crypto').createHash('sha256').update(code).digest('hex').slice(0, 16);
    cacheDir = path.join(cfg.cache, version);
    fs.mkdirSync(cacheDir, { recursive: true });
    sweep();
    setInterval(sweep, 10 * 60e3).unref();
    console.log(`cache: ${fs.readdirSync(cacheDir).length} file(s) kept from before (segment code ${version})`);
}
function sweep() {
    if (draining) return;   // the other install's now
    try { shelf.sweep(cfg.cache, cacheDir, live); } catch (e) { console.error('cache sweep:', e.message); }
}

// a failed request or a file that won't delete must not stop the service
process.on('unhandledRejection', e => console.error('unhandled:', e && e.message || e));
// nor must a file error thrown from a timer or a pipe, where no request catches it (both crashes so far: 2026-10-22,
// 2026-11-24, ENOENT). Anything else may have left the service broken: logged whole, and Windows starts it again
process.on('uncaughtException', e => {
    console.error('uncaught:', e && e.stack || e);
    if (!e || !['ENOENT', 'EPERM', 'EBUSY', 'EACCES'].includes(e.code) || !e.syscall) process.exit(1);
});

// An install a deploy didn't make current (the file cfg.activeFile names another) stays idle: Windows starts
// both installs' services at boot, and only one may answer
const active = !cfg.activeFile || !cfg.slot || (() => {
    try { return fs.readFileSync(cfg.activeFile, 'utf8').trim() === cfg.slot; } catch (e) { return true; }
})();
if (!active) {
    console.log(`standby: install ${cfg.slot} isn't the current one (${cfg.activeFile}), not listening`);
    setInterval(() => {}, 3600e3);
    return;
}

let draining = false;
keepCache();
// The background work (downloads, TorrServer's list) is one process's: while the other install still listens
// (a deploy just started this one, the other hands over), it stays there; then this one reads the state the
// other saved last and carries on
function background() {
    swarms.reload();
    releases.reload();
    downloads.start(hash => forHash(hash).length > 0);
    // torrents saved for their file list and not played for a month leave TorrServer's list
    forget().catch(() => {});
    setInterval(() => forget().catch(() => {}), 86400000).unref();
}
function peerListens() {
    return new Promise(resolve => {
        if (!cfg.peerPort) return resolve(false);
        const c = require('net').connect(cfg.peerPort, '127.0.0.1');
        c.setTimeout(2000);
        c.on('connect', () => { c.destroy(); resolve(true); });
        c.on('error', () => resolve(false));
        c.on('timeout', () => { c.destroy(); resolve(false); });
    });
}
(async function takeOver() {
    let told = false;
    while (await peerListens()) {
        if (!told) console.log(`the other install (port ${cfg.peerPort}) still answers: background work stays there`);
        told = true;
        await new Promise(r => setTimeout(r, 2000));
    }
    if (told) console.log('the other install stopped answering: background work here now');
    background();
})();

const waiting = new Set();   // responses not started yet (most wait for ffmpeg to write a segment)
const server = http.createServer((req, res) => {
    // handing over: Caddy's connections close after each answer, so its next request opens one to the other install
    if (draining) res.setHeader('Connection', 'close');
    waiting.add(res);
    const orig = res.writeHead;
    res.writeHead = function () { waiting.delete(res); return orig.apply(this, arguments); };
    res.on('close', () => waiting.delete(res));
    handle(req, res).catch(async e => {
        const h = /\/gst\/([0-9a-f]{40})\//i.exec(req.url);
        console.error(req.url, e.message, e.message === 'timeout' && h ? `(${await swarm(h[1])})` : '');
        // (handing over: closed without an answer, so Caddy asks the new process, as in shutdown)
        if (draining && !res.headersSent) return req.socket.destroy();
        if (!res.headersSent) send(res, 500, e.message); else res.end();
    });
}).listen(cfg.port, cfg.host, () => console.log(`lampa-remux on ${cfg.host}:${cfg.port}, TorrServer ${cfg.torrserver}, cache ${cfg.cache}`));

// A deploy restarts this service while people watch (README "Restarts"). Caddy holds new requests until the
// next process listens and sends a GET again when its connection closes before an answer, so: stop listening,
// drop the requests still waiting (Caddy asks the next process), let the segments being sent finish, exit.
// WinSW's stop is a Ctrl+C, which Node sees as SIGINT.
function shutdown(sig) {
    console.log(`${sig}: stopping, ${waiting.size} waiting request(s) handed to the next process`);
    server.close(() => process.exit(0));
    for (const res of waiting) res.socket && res.socket.destroy();
    server.closeIdleConnections();
    for (const p of sessions.values()) p.then(s => s.stop(), () => {});
    setTimeout(() => process.exit(0), 5000).unref();
}
// Handover to the other install (a deploy, README "Restarts"): stop listening, so Caddy sends new requests to the
// other one, but answer every request already here, and keep each ffmpeg run going ahead (Session.drain) into
// the folders both share, so the other serves those segments from disk instead of reading the torrent again.
// Downloads stop and start over there; the dead list and release memory are saved a last time. Then this
// process stays, idle, until the next deploy stops it (exiting, WinSW's onfailure restart might start it again).
function handover() {
    if (draining) return;
    draining = true;
    const t0 = Date.now();
    console.log(`handover: ${sessions.size} session(s), ${waiting.size} waiting request(s); not listening any more`);
    server.close();
    server.closeIdleConnections();
    downloads.stop();
    swarms.freeze();
    releases.freeze();
    for (const p of sessions.values()) p.then(s => s.drain(), () => {});
    const check = setInterval(async () => {
        const all = await Promise.all([...sessions.values()].map(p => p.then(s => s.drained(), () => true)));
        if (waiting.size || all.some(d => !d)) return;
        clearInterval(check);
        for (const p of sessions.values()) p.then(s => s.stop(), () => {});
        console.log(`handover: done in ${sec(Date.now() - t0)}, idle until stopped`);
    }, 2000);
    // a run that never gets DRAIN_AHEAD further (a stalled torrent) doesn't keep reading forever
    setTimeout(() => { clearInterval(check); for (const p of sessions.values()) p.then(s => s.stop(), () => {}); }, 15 * 60e3).unref();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
