// Downloads (server/remux/README.md "Downloads"): a film or an episode made into an MP4 that an iPhone keeps and plays
// offline (Files, TV app): the audio tracks worth having (English first) and English/Bulgarian/Russian/Italian subtitles inside.
//   0. The copy: what Play would start (pick.js), in 1080p, else 720p, else 4K. Each is opened and looked at before it is
//      taken (this film, this audio, video a phone plays); one that isn't it, sends nothing or crawls gives way to the next.
//   1. Its file is copied to disk (raw), and ffmpeg follows right behind (source.js arrives): video copied, audio made AAC
//      (media.js kept), the file's own subtitles as WebVTT.
//   2. A Session makes the subtitle tracks exactly as for the player (OpenSubtitles searched and fitted).
//   3. A second ffmpeg run, on local disk, puts them in as mov_text.
// A job is <downloads>/<id>.json plus the folder <id>/; both survive restarts, and an unfinished job goes on with the
// bytes it has on disk.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { pipeline } = require('stream');
const media = require('./media');
const { Session } = require('./session');
const source = require('./source');
const swarm = require('./swarm');
const picks = require('./pick');
const releases = require('./releases');
const warms = require('./warm');
const ts = require('./torrserver');
const cfg = require('./config');

// at once: each holds a torrent in TorrServer (up to 1 GB of RAM) and shares ruby's download speed
const RUNNING_MAX = 2;
const KEEP_MS = 3 * 24 * 3600e3, FAILED_KEEP_MS = 24 * 3600e3, SENT_KEEP_MS = 12 * 3600e3;
const RESERVE = 20e9;            // disk left free for everything else
const COPIES = 3.1;              // disk a job takes at its peak, in sizes of its file: raw, av.mp4, film.mp4
// a copy that sends nothing for this long is given up on: the next one, or the same one once more when it is the last
const STALL_MS = 3 * 60e3, LIST_MS = 45e3, RETRY_MS = 3000, MUX_MS = 30 * 60e3;
// a copy still this far from done after SLOW_AFTER_MS of fetching gives way to one not tried yet, at most SLOW_MAX times;
// the quickest of them is taken when none does better
const SLOW_AFTER_MS = 90e3, SLOW_S = 3600, SLOW_MAX = 3, SPEED_MS = 45e3;
// a player waiting for data goes first, at most this long before the download goes on for as long
const GIVE_MS = 60e3;
// the subtitles and the second ffmpeg run, for the time left a page shows (66 and 130 s for the two films of 2026-12-27)
const TAIL_S = 90;
// read again when a job goes on: a server that went down may not have written the last of it
const AGAIN_BYTES = 4 << 20;
// how many copies are opened to find one with the audio asked for, when those looked at only have the title's own language
const OTHER_MAX = 4;
// a film's copy over this comes after the others of its resolution: to a phone, over a phone's connection. Play's first for A
// Silent Voice was 10.2 GB from 74 seeders at 2.5 MB/s, its second 2.4 GB from 268 (2026-12-31)
const HEAVY = 8e9;
const TRIED = { 1080: 7, 720: 4, 2160: 3 };
const ISO3 = { en: 'eng', bg: 'bul', ru: 'rus', it: 'ita' }, TRACK = { en: 'English', bg: 'Bulgarian', ru: 'Russian', it: 'Italian' };

const dir = cfg.downloads;
const jobs = new Map();          // id -> job
fs.mkdirSync(dir, { recursive: true });

// (a job's own: one asked for again after it was cancelled never meets files the old one still has open. Before 2026-12-31
// the id alone)
const folder = j => path.join(dir, j.dir || j.id);
const film = j => path.join(folder(j), 'film.mp4');
const raw = j => path.join(folder(j), `raw-${j.hash.slice(0, 8)}-${j.index}`);
const tag = j => `download ${j.id}`;
const gb = n => (n / 1e9).toFixed(1) + ' GB', mbs = n => (n / 1e6).toFixed(1) + ' MB/s';
const sleep = ms => new Promise(r => setTimeout(r, ms));
// the name the phone saves it under: "Gladiator (2000).mp4", "A Silent Voice - The Movie (2016).mp4"
const fileName = j => (String(j.name || 'Film').replace(/\s*:\s+/g, ' - ').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Film') + '.mp4';
const needsTorrent = j => j.state === 'finding' || (j.state === 'fetching' && !j._torrentDone);
const busy = j => j.state !== 'ready' && j.state !== 'failed';
const sizeOf = f => { try { return fs.statSync(f).size; } catch (e) { return 0; } };

// what a phone is told when nothing worked: a sentence, never ffmpeg's words (those go to the log)
const say = (text, status) => Object.assign(new Error(text), { said: true, status });

// (names with _ are this process's)
function save(j) {
    if (handing || j._cancelled) return;     // the next process's now, or nobody's
    fs.writeFileSync(path.join(dir, j.id + '.json'), JSON.stringify(j, (k, v) => k[0] === '_' ? undefined : v));
}

function view(j) {
    // whichever is further behind: the file coming in, or ffmpeg after it (5.1 sound made AAC takes a while, too)
    const got = j.progress || 0, made = j._made ? j._made.at : got, progress = busy(j) && j.state !== 'queued' ? Math.min(got, made) : got;
    const fetching = (1 - got) * j.bytes / (j._speed || 0), making = j._made && j._made.speed ? (1 - made) / j._made.speed : 0;
    const left = (j.state === 'fetching' && (j._speed || got === 1)) ? Math.round(Math.max(got === 1 ? 0 : fetching, making) + TAIL_S) : null;
    return { id: j.id, hash: j.hash, index: j.index, tmdb: j.tmdb, kind: j.kind, season: j.season, episode: j.episode, lang: j.lang,
        name: j.name, state: j.state, progress, left, size: j.size, res: j.res || null, audio: j.audio || [], subs: j.subs || [], error: j.error,
        expires: j.ready ? expiry(j) : null,
        url: j.state === 'ready' ? `download/${j.id}/${encodeURIComponent(fileName(j))}` : null };
}
const expiry = j => Math.max(j.ready + KEEP_MS, (j.sent || 0) + SENT_KEEP_MS);

// space the unfinished jobs will still take
function owed(but) {
    let n = 0;
    for (const j of jobs.values()) if (j !== but && busy(j) && j.bytes) n += Math.max(0, j.bytes * COPIES - (j._used || 0));
    return n;
}
async function room(j, bytes) {
    const s = await fs.promises.statfs(dir), free = s.bavail * s.bsize;
    if (free - owed(j) - RESERVE < bytes * COPIES) {
        console.error(`${tag(j)}: ${gb(bytes)} doesn't fit, ${gb(free)} free`);
        throw Object.assign(new Error('no room'), { full: true });
    }
}

// the job for what is asked: one title (or episode) and audio language is one job, whoever asks
//   { tmdb, kind, season, episode, lang, name }, and from a page or a server that chose the copy itself { hash, index }
const idOf = p => p.tmdb ? (p.kind === 'tv' ? `t${p.tmdb}-${p.season}x${p.episode}` : `m${p.tmdb}`) + '-' + p.lang : `${p.hash}-${p.index}-${p.lang}`;
function create(q) {
    const hash = String(q.hash || '').toLowerCase(), number = n => parseInt(n, 10) > 0 ? parseInt(n, 10) : null;
    const p = { hash: /^[0-9a-f]{40}$/.test(hash) ? hash : null, index: String(number(q.index) || 1), lang: q.lang === 'ja' ? 'ja' : 'en',
        tmdb: /^\d+$/.test(String(q.tmdb || '')) ? String(q.tmdb) : null, kind: q.kind === 'tv' ? 'tv' : 'movie', season: number(q.season), episode: number(q.episode) };
    if (p.tmdb && p.kind === 'tv' && !(p.season && p.episode)) p.tmdb = null;
    if (!p.tmdb && !p.hash) throw Object.assign(new Error('tmdb (with season and episode for a series) or hash needed'), { status: 400 });
    // (the page then has its own search choose, desktop/download.js)
    if (!p.hash && !picks.configured()) throw Object.assign(new Error('no search here'), { status: 503 });
    const id = idOf(p), known = jobs.get(id) || (p.tmdb && [...jobs.values()].find(j => j.state === 'ready' && j.tmdb === p.tmdb && j.kind === p.kind &&
        j.season === p.season && j.episode === p.episode && (j.lang || 'en') === p.lang));
    if (known && known.state !== 'failed') return known;
    const j = { id, dir: `${id}.${Date.now().toString(36)}`, tmdb: p.tmdb, kind: p.kind, season: p.season, episode: p.episode, lang: p.lang, name: String(q.name || '').slice(0, 200),
        first: p.hash ? { hash: p.hash, index: p.index } : null, hash: null, index: null, bytes: 0,
        state: 'queued', progress: 0, size: null, error: null, created: Date.now(), ready: null };
    jobs.set(id, j);
    save(j);
    console.log(`${tag(j)}: asked for "${j.name}"`);
    next();
    return j;
}

let handing = false;
function next() {
    if (handing) return;
    const running = [...jobs.values()].filter(needsTorrent).length;
    const queued = [...jobs.values()].filter(j => j.state === 'queued').sort((a, b) => a.created - b.created);
    queued.slice(0, Math.max(0, RUNNING_MAX - running)).forEach(j => {
        run(j).catch(e => {
            if (j._cancelled || handing) return;
            console.error(`${tag(j)}: failed, ${e.message}`);
            Object.assign(j, { state: 'failed', progress: 0, failed: Date.now(),
                error: e.said ? e.message : 'Something went wrong while making the file. Try again.' });
            save(j);
        }).then(() => {
            if (handing) return;
            if (j.state !== 'ready') clear(j);
            drop(j.hash);
            next();
        });
    });
}
// a job cancelled, or left to the next process, ends at its next step
function going(j) {
    if (j._cancelled) throw new Error('cancelled');
    if (handing) throw new Error('handed over');
}

// a torrent no job needs any more leaves TorrServer, unless someone is watching it (server.js)
let watched = () => false;
function drop(hash) { if (hash && !watched(hash) && !reading(hash)) ts.post('/torrents', { action: 'drop', hash }); }

// What may be downloaded, best first: { link, title, res } of the releases Play has for it. first: the copy the page chose
async function candidates(j) {
    const list = j.first ? [Object.assign({ link: 'magnet:?xt=urn:btih:' + j.first.hash, title: '', res: null }, j.first)] : [];
    if (!j.tmdb || !picks.configured()) return list;
    const q = new URLSearchParams({ tmdb: j.tmdb, kind: j.kind, lang: j.lang });
    if (j.kind === 'tv') { q.set('season', j.season); q.set('episode', j.episode); }
    let p;
    try { p = await picks.pick(q); }
    catch (e) {
        console.error(`${tag(j)}: search failed, ${e.message}`);
        if (list.length) return list;
        throw say('Couldn\'t look for it just now. Try again in a minute.');
    }
    // 1080p fits a phone (4K files are 10-20 GB), else 720p, else what there is (the user's call, 2026-10-20)
    for (const res of [1080, 720, 2160]) {
        const c = p.choices.find(x => x.res === res), heavy = r => j.kind === 'movie' && r.Size > HEAVY;
        const all = c ? c.releases : [];
        for (const r of [...all.filter(r => !heavy(r)), ...all.filter(heavy)].slice(0, TRIED[res])) if (r.MagnetUri || r.Link)
            list.push({ link: r.MagnetUri || r.Link, title: r.Title || '', res, hash: picks.rules.hashOf(r) || null });
    }
    if (list.length) return list;
    const day = p.notOut && p.notOut !== 'soon' ? new Date(p.notOut + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    throw say(p.notOut ? 'It isn\'t out to watch at home yet.' + (day ? ` It comes out on ${day}.` : '') : p.none === 'cinema' ?
        'It\'s only in cinemas so far. You can download it once it\'s out at home.' : 'There\'s no good English copy of it to download yet. Try again in a few days.');
}

// A copy opened: is it what was asked for? -> { m, other: not the audio asked for but the title's own, odd: video iPhones
// don't play }. Throws when it can't be used at all; what was learned about it is kept for Play too (releases.js)
async function look(j, c) {
    const t = await ts.post('/torrents', { action: 'add', link: c.link, title: c.title, save_to_db: false });
    if (!t || !t.hash) throw new Error('TorrServer refused the torrent');
    const before = j.hash;
    Object.assign(j, { hash: t.hash.toLowerCase(), index: null });
    if (before !== j.hash) drop(before);
    going(j);
    const title = { tmdb: j.tmdb, kind: j.kind };
    const files = await warms.fileList(j.hash, LIST_MS).catch(e => {
        if (j.tmdb) releases.failed(j.hash, 'nopeers', title, c.title);
        throw e;
    });
    going(j);
    const f = c.index ? files.find(x => String(x.id) === c.index) : warms.pickFile(files, j.kind === 'tv' ? j.season : 0, j.episode);
    if (!f) {
        if (j.kind === 'tv' && files.some(x => (warms.span((x.path || '').split('/').pop()) || {}).season === j.season)) releases.lacks(j.tmdb, j.hash, j.season, j.episode, c.title);
        else if (j.tmdb && !files.some(x => warms.isVideo(x.id, { file_stats: files }))) releases.failed(j.hash, 'nofiles', title, c.title);
        throw new Error(j.kind === 'tv' ? `S${j.season}E${j.episode} isn't in it` : 'no video in it');
    }
    Object.assign(j, { index: String(f.id), path: f.path || '', bytes: f.length || 0, progress: 0, _speed: 0 });
    const m = await media.load(j.hash, j.index, j.lang, j.tmdb ? await picks.original(j.tmdb, j.kind) : '').catch(e => {
        if (j.tmdb && /not playable|no video stream/.test(e.message)) releases.failed(j.hash, 'codec', title, c.title);
        throw e;
    });
    going(j);
    if (j.tmdb) {
        releases.heard(j.tmdb, j.kind, j.hash, m.langs);
        const wrong = await picks.sameFilm(j.tmdb, j.kind, j.hash, m.duration, j.path);
        if (wrong) throw new Error(`another film: ${wrong}`);
    }
    const audio = j.tmdb ? await picks.audioOf(j.tmdb, j.kind, m.langs, j.lang) : 'unknown';
    if (audio === 'none') throw Object.assign(new Error(`its audio is only ${m.langs.join(', ')}`), { dub: true });
    return { m, other: audio === 'other', odd: /^(av1|vp9)$/.test(m.video.codec_name) || (m.video.codec_name === 'h264' && /10|4:2:2|4:4:4/.test(m.video.profile || '')) };
}

async function run(j) {
    // chosen before a restart, with part of it on disk: that one goes on
    if (j.copy && sizeOf(raw(j))) {
        try { return await make(j, j.copy, null, true); }
        catch (e) { going(j); console.error(`${tag(j)}: ${e.message}: starting over`); clear(j); }
    }
    Object.assign(j, { state: 'finding', progress: 0, error: null, copy: null });
    save(j);
    const list = await candidates(j), spare = [], seen = new Set();
    let dubs = 0, others = 0, slow = 0, full = 0;
    going(j);
    // (a film in another language: its own is the one to have, few have an English dub. Anime has them)
    const dubbed = x => x.other && (j.lang === 'ja' || original === 'ja'), original = j.tmdb ? await picks.original(j.tmdb, j.kind) : '';
    const left = (c, e) => {
        going(j);
        console.log(`${tag(j)}: "${c.title.slice(0, 90) || c.hash}" left: ${e.message}`);
        if (e.dub) dubs++;
        if (e.full) full++;
        clear(j);
        Object.assign(j, { state: 'finding', progress: 0, copy: null });
    };
    for (const c of list) {
        if (c.hash && seen.has(c.hash)) continue;
        try {
            const x = await look(j, c);
            if (seen.has(j.hash)) continue;
            seen.add(j.hash);
            if (dubbed(x) || x.odd) {
                console.log(`${tag(j)}: "${c.title.slice(0, 90)}" has ${x.m.langs.join(' ')}, ${x.m.video.codec_name} ${x.m.video.profile || ''}: only if there is no better one`);
                spare.push({ c, rank: (dubbed(x) ? 10 : 0) + (x.odd ? 5 : 0) });
                if (dubbed(x) && ++others >= OTHER_MAX) break;
                continue;
            }
            return await make(j, c, x.m, slow >= SLOW_MAX || c === list[list.length - 1] && !spare.length);
        } catch (e) {
            left(c, e);
            if (e.slow) { slow++; spare.push({ c, rank: Math.min(4, e.slow / 4 / SLOW_S) }); }
        }
    }
    // the ones set aside, the least bad first
    for (const s of spare.sort((a, b) => a.rank - b.rank)) {
        try { const x = await look(j, s.c); return await make(j, s.c, x.m, true); } catch (e) { left(s.c, e); }
    }
    throw say(full ? 'The server is out of space right now. Delete a download you don\'t need, or try again tomorrow.' :
        dubs && dubs === list.length ? 'The copies found are all dubbed in other languages. Try again in a few days.' :
        'None of the copies found could be downloaded right now. Try again in a few hours.');
}

// (the port in a /gst/link link is that of the process that made it, maybe the one before)
const linkOf = c => c.link.replace(/^http:\/\/127\.0\.0\.1:\d+\/gst\/link/, `http://127.0.0.1:${cfg.port}/gst/link`);

// The film from this copy. patient: however slow it is
async function make(j, c, m, patient) {
    if (!m) {
        // TorrServer may have forgotten it over a restart
        await ts.post('/torrents', { action: 'add', link: linkOf(c), title: c.title, save_to_db: false });
        m = await media.load(j.hash, j.index, j.lang, j.tmdb ? await picks.original(j.tmdb, j.kind) : '');
        going(j);
    }
    await room(j, j.bytes);
    const work = path.join(folder(j), `work-${process.pid}-${Date.now()}`), log = `"${c.title.slice(0, 90)}" ${j.hash.slice(0, 8)}:${j.index}`;
    fs.mkdirSync(folder(j), { recursive: true });
    clear(j, path.basename(raw(j)));
    Object.assign(j, { state: 'fetching', copy: c, res: c.res || (m.video.width > 2600 ? 2160 : m.video.width > 1500 ? 1080 : 720) });
    save(j);
    console.log(`${tag(j)}: ${log}, ${gb(j.bytes)}, ${m.video.codec_name} ${m.resolution}, audio ${m.spoken.map(l => l || '?').join(' ') || 'none'} of ${m.langs.map(l => l || '?').join(' ')}`);
    // a Session reads the subtitles pass 1 writes as one run from 0 (sub<k>-0.vtt), on pass 1's own timing
    const s = new Session(m, work), av = path.join(work, 'av.mp4'), t0 = Date.now();
    let feed = null, muxed = null;
    try {
        s.delay = 0;
        if (j.tmdb) s.describe({ tmdb: j.tmdb, kind: j.kind, name: j.path, size: j.bytes });
        feed = j._feed = fetchRaw(j, c, patient);
        muxed = ffmpeg(j, media.ffmpegArgs(m, 0, { subFiles: media.subFiles(m, work, 0), file: av }), feed, m.duration);
        // (ffmpeg giving up on the file ends it at once, not after the rest of it has come)
        await Promise.race([feed.done, muxed.then(() => feed.done)]);
        console.log(`${tag(j)}: fetched in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        j.progress = 1;
        // (the torrent's own subtitle files are read from it too)
        await Promise.race([s.sidecars, sleep(30000)]);
        j._torrentDone = true;
        drop(j.hash);
        next();
        await Promise.race([muxed, sleep(MUX_MS).then(() => { throw new Error('the file wasn\'t made in time'); })]);
        going(j);
        console.log(`${tag(j)}: video and sound made in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        j.state = 'subtitles';
        save(j);
        const made = await duration(av);
        if (made < m.duration - Math.max(5, m.duration * 0.01)) throw new Error(`the video made is ${made.toFixed(0)} s of ${m.duration.toFixed(0)}`);

        const t1 = Date.now(), tracks = await subtitles(j, s, work), t2 = Date.now();
        going(j);
        j.state = 'finishing';
        save(j);
        const out = path.join(work, 'film.mp4'), a = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', av];
        tracks.forEach(t => a.push('-i', t.file));
        a.push('-map', '0');
        tracks.forEach((t, k) => a.push('-map', `${k + 1}:0`));
        a.push('-c', 'copy', '-c:s', 'mov_text');
        // English on by itself when the audio isn't English (media.js subsOn), like in the player
        tracks.forEach((t, k) => a.push(`-metadata:s:s:${k}`, `language=${ISO3[t.lang]}`, `-metadata:s:s:${k}`, `title=${TRACK[t.lang]}${/^mt/.test(t.id) ? ` (${t.title})` : ''}`,
            `-disposition:s:${k}`, m.subsOn && k === 0 && t.lang === 'en' ? 'default' : '0'));
        await ffmpeg(j, [...a, out]);
        going(j);
        fs.renameSync(out, film(j));
        Object.assign(j, { state: 'ready', size: sizeOf(film(j)), audio: m.spoken, subs: tracks.map(t => t.lang), ready: Date.now(), copy: null, first: null });
        save(j);
        console.log(`${tag(j)}: ready in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${gb(j.size)}, audio ${j.audio.map(l => l || '?').join(' ') || 'none'}, subtitles ${j.subs.join(' ') || 'none'} (them ${((t2 - t1) / 1000).toFixed(0)} s, the file ${((Date.now() - t2) / 1000).toFixed(0)} s)`);
    } catch (e) {
        if (j._proc) j._proc.kill();
        // nothing of it has a file open any more when the next copy starts
        if (feed) { feed.end(); await feed.done.catch(() => {}); }
        if (muxed) await muxed.catch(() => {});
        throw e;
    } finally {
        if (feed) feed.end();
        Object.assign(j, { _feed: null, _made: null, _torrentDone: false });
        s.close();
        if (j.state === 'ready') clear(j, 'film.mp4');
    }
}

// The torrent's file onto disk, from where it stopped before. One reader: four at once got no more out of a swarm (18.2 and
// 17.4 MB/s against 19.5 and 15.8 on Sintel, 16.0 and 17.7 against 25.0 and 10.5 on Tears of Steel; ruby, 2026-12-31).
// -> { done: Promise, end() }
function fetchRaw(j, c, patient) {
    const file = raw(j), size = j.bytes, wants = new Set();
    let ended = false, up = null, gave = 0;
    const d = { file, have: Math.max(0, Math.min(sizeOf(file), size) - AGAIN_BYTES), more: n => ended || d.have >= n ? Promise.resolve() : new Promise(go => wants.add({ n, go })) };
    const wake = () => { for (const w of wants) if (ended || d.have >= w.n) { wants.delete(w); w.go(); } };
    const end = () => { ended = true; source.arrives(j.hash, j.index, null); if (up) up.destroy(); wake(); };
    const began = Date.now(), had = d.have, samples = [];
    let last = Date.now();
    source.arrives(j.hash, j.index, d);
    j.progress = d.have / size;
    j._used = d.have;
    if (had) console.log(`${tag(j)}: goes on from ${(had / size * 100).toFixed(0)} %`);

    const measure = () => {
        const now = Date.now();
        samples.push({ at: now, have: d.have });
        while (samples.length > 2 && now - samples[0].at > SPEED_MS) samples.shift();
        const s = (now - samples[0].at) / 1000;
        if (s >= 5) j._speed = (d.have - samples[0].have) / s;
        const left = (size - d.have) / Math.max(j._speed || 0, 1);
        if (!patient && now - began - gave > SLOW_AFTER_MS && d.have - had < size * 0.2 && left > SLOW_S)
            throw Object.assign(new Error(`too slow, ${mbs(j._speed || 0)}: ${(left / 60).toFixed(0)} min to go`), { slow: left });
        if (now - last > STALL_MS) throw new Error(`it sent nothing for ${STALL_MS / 60e3} min`);
    };
    const done = (async () => {
        // a timer of its own: a torrent that sends nothing has no chunk to check on
        let wrong = null;
        const watch = setInterval(() => { try { going(j); if (!ended) measure(); } catch (e) { wrong = wrong || e; if (up) up.destroy(); } }, 2000);
        const over = () => ended || wrong, fh = await fs.promises.open(file, fs.constants.O_RDWR | fs.constants.O_CREAT);
        try {
            while (d.have < size && !over()) {
                try {
                    const { res } = await source.upstream(j.hash, j.index, d.have, null, req => { up = req; });
                    let gaveAt = 0;
                    for await (const b of res) {
                        if (over()) break;
                        // (each piece at its place: the process before, a moment from stopping, writes the same there)
                        for (let n = 0; n < b.length;) n += (await fh.write(b, n, b.length - n, d.have + n)).bytesWritten;
                        d.have += b.length;
                        j._used = d.have;
                        j.progress = d.have / size;
                        last = Date.now();
                        wake();
                        // someone's film waits for data
                        if (last - gaveAt > GIVE_MS && swarm.othersWait(j.hash)) {
                            const from = Date.now();
                            while (Date.now() - from < GIVE_MS && swarm.othersWait(j.hash) && !over()) await sleep(300);
                            gave += Date.now() - from;
                            gaveAt = last = Date.now();
                            samples.length = 0;
                        }
                    }
                } catch (e) { if (!over()) console.log(`${tag(j)}: the read broke off at ${(d.have / size * 100).toFixed(0)} % (${e.message}), again`); }
                if (d.have >= size || over()) break;
                await sleep(RETRY_MS);
                // (TorrServer started again meanwhile knows nothing of it)
                await ts.post('/torrents', { action: 'add', link: linkOf(c), title: c.title, save_to_db: false });
            }
        } finally { clearInterval(watch); if (up) up.destroy(); await fh.close(); }
        if (wrong) throw wrong;
        if (d.have < size) throw new Error('the copying ended early');
    })();
    done.catch(end);
    return { done, end };
}

// The tracks for this video: { file, id, lang, title }, in the order of SUB_LANGS. One of each: an iPhone's menu shows only the
// language, so a second English one would be a second "English". For the hard of hearing only when there is no other
async function subtitles(j, s, work) {
    s.allRead = true;
    // the file's own English first: TV captions (ALL CAPS) send for better ones, which are then fitted to them
    if (s.english) await s.allCues('sub0');
    await Promise.all([s.fetched, s.ready(60000)]);
    const out = [], own = t => s.m.subs[/^sub/.test(t.id) ? +t.id.slice(3) : -1] || {};
    const sdh = t => /\b(sdh|cc|hi)\b|hearing/i.test(t.title) || !!own(t).sdh || !!(own(t).disposition && own(t).disposition.hearing_impaired);
    const tracks = s.tracks();
    for (const t of [...tracks.filter(x => !sdh(x)), ...tracks.filter(sdh)]) {
        if (out.some(x => x.lang === t.lang)) continue;
        going(j);
        if (/^mt/.test(t.id)) await s.translateAll(t.lang);
        const text = await s.subtitleFile(t.id, true);
        if (!/-->/.test(text)) continue;   // nothing that fits this video
        const file = path.join(work, `${t.id}.vtt`);
        fs.writeFileSync(file, text);
        out.push(Object.assign({ file }, t));
    }
    return out.sort((a, b) => media.SUB_LANGS.indexOf(a.lang) - media.SUB_LANGS.indexOf(b.lang));
}

const duration = file => new Promise((resolve, reject) => execFile(cfg.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { timeout: 60000 }, (e, out) => e ? reject(new Error('the file made can\'t be read: ' + e.message.slice(0, 200))) : resolve(parseFloat(out) || 0)));

// feed: what this run reads (fetchRaw): its failure is the reason, not ffmpeg's. secs: the video's length, to follow how
// far it is (view)
function ffmpeg(j, args, feed, secs) {
    const run = new Promise((resolve, reject) => {
        const p = spawn(cfg.ffmpeg, secs ? ['-progress', 'pipe:1', ...args] : args, { stdio: ['ignore', secs ? 'pipe' : 'ignore', 'pipe'] });
        let err = '';
        j._proc = p;
        if (feed) feed.done.catch(() => p.kill());
        if (secs) {
            const seen = [];
            j._made = { at: 0, speed: 0 };
            p.stdout.on('data', c => {
                const t = /out_time_us=(\d+)(?![\s\S]*out_time_us=\d)/.exec(c);
                if (!t || !j._made) return;
                seen.push({ now: Date.now(), at: Math.min(1, t[1] / 1e6 / secs) });
                while (seen.length > 2 && seen[seen.length - 1].now - seen[0].now > SPEED_MS) seen.shift();
                const a = seen[0], z = seen[seen.length - 1];
                j._made = { at: z.at, speed: z.now - a.now > 5000 ? (z.at - a.at) / ((z.now - a.now) / 1000) : 0 };
            });
        }
        p.stderr.on('data', c => { err = (err + c).slice(-2000); });
        p.on('error', reject);
        p.on('close', code => {
            if (j._proc === p) j._proc = null;
            if (code || p.killed) reject(new Error('ffmpeg: ' + (err.trim().slice(-300) || 'stopped'))); else resolve();
        });
    });
    run.catch(() => {});
    return run;
}

// On Windows a killed ffmpeg holds its files open for a moment: tried again a little later
function rm(file, tries = 5) {
    try { fs.rmSync(file, { recursive: true, force: true }); }
    catch (e) { if (tries) setTimeout(rm, 3000, file, tries - 1); else console.error(`could not delete ${file}: ${e.message}`); }
}
// what a job has on disk goes, but for the file named `keep`
function clear(j, keep) {
    j._used = 0;
    if (!keep) return rm(folder(j));
    try { for (const f of fs.readdirSync(folder(j))) if (f !== keep) rm(path.join(folder(j), f)); } catch (e) { /* nothing there */ }
}
function remove(j) {
    jobs.delete(j.id);
    rm(path.join(dir, j.id + '.json'));
    clear(j);
}

function cancel(j) {
    const was = j.state;
    j._cancelled = true;
    if (j._proc) j._proc.kill();
    remove(j);
    console.log(`${tag(j)}: removed (${was})`);
    if (was === 'queued') next();
}

// a download still needs this torrent in TorrServer
function reading(hash) {
    hash = String(hash).toLowerCase();
    return [...jobs.values()].some(j => j.hash === hash && needsTorrent(j));
}

// The file, with byte ranges: a phone's download can go on where it broke off, if it is still the same file (If-Range)
function sendFilm(req, res, j) {
    const file = film(j), size = fs.statSync(file).size, name = fileName(j), etag = `"${j.ready}-${size}"`, modified = new Date(j.ready).toUTCString();
    const h = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ETag: etag,
        'Last-Modified': modified, 'Access-Control-Allow-Origin': '*',
        'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` };
    let start = 0, end = size - 1, status = 200;
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), same = !req.headers['if-range'] || [etag, modified].includes(req.headers['if-range']);
    if (same && r && (r[1] || r[2])) {
        if (r[1]) { start = +r[1]; if (r[2]) end = Math.min(+r[2], size - 1); }
        else start = Math.max(0, size - +r[2]);
        if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        status = 206;
        h['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    h['Content-Length'] = end - start + 1;
    res.writeHead(status, h);
    if (req.method === 'HEAD') return res.end();
    // someone is saving it: not deleted under them (expiry)
    if (Date.now() - (j.sent || 0) > 60e3) { j.sent = Date.now(); save(j); }
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});
}

function body(req) {
    return new Promise((resolve, reject) => {
        let b = '';
        req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); });
        req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { reject(Object.assign(e, { status: 400 })); } });
        req.on('error', reject);
    });
}

//   POST /gst/download {tmdb, kind, season, episode, lang, name} -> the job ({hash, index} too: that copy first)
//   GET  /gst/downloads                     -> every job
//   GET  /gst/download/<id>/<name>.mp4      -> the file, once ready
//   POST /gst/download/<id>/cancel          -> stop it, or delete the file
async function handle(req, res, parts, send) {
    const json = (status, v) => send(res, status, JSON.stringify(v), 'application/json');
    try {
        // Just started, the process before still handing over: what is on disk is all there is to say, and a page isn't told
        // that its download is gone. Anything else waits for start(), a few seconds
        if (!started) {
            if (parts[0] === 'downloads') return json(200, readAll().map(j => view(Object.assign(j, { progress: onDisk(j) }))));
            await begun;
        }
        if (parts[0] === 'downloads') return json(200, [...jobs.values()].map(view));
        if (!parts[1] && req.method === 'POST') return json(200, view(create(await body(req))));
        const j = jobs.get(parts[1]);
        if (!j) return json(404, { error: 'no such download' });
        if (parts[2] === 'cancel' && req.method === 'POST') { cancel(j); return json(200, { ok: true }); }
        if (parts[2] && j.state === 'ready') return sendFilm(req, res, j);
        return json(200, view(j));
    } catch (e) {
        return json(e.status || 500, { error: e.message });
    }
}

// how far a job read from disk is: its file says it, the job was last saved when that began
const onDisk = j => !busy(j) ? j.progress : j.copy && j.bytes ? Math.min(1, sizeOf(raw(j)) / j.bytes) : 0;

function readAll() {
    const out = [];
    for (const f of fs.readdirSync(dir)) if (/\.json$/.test(f)) {
        try { out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch (e) { console.error(`download ${f}: ${e.message}`); }
    }
    return out;
}

// jobs on disk from before a restart: ready ones are served again, unfinished ones go on; old ones go
function load() {
    for (const j of readAll()) {
        if (j.state === 'ready' && !fs.existsSync(film(j))) { remove(j); continue; }
        if (busy(j)) {
            // (one from before 2026-12-31 has the copy it was making and nothing kept of it)
            if (!j.copy && !j.first && j.hash) j.first = { hash: j.hash, index: j.index };
            Object.assign(j, { state: 'queued', progress: onDisk(j) });
        }
        jobs.set(j.id, j);
    }
    // folders of jobs that are gone (a restart came before they were deleted)
    const used = new Set([...jobs.values()].map(j => path.basename(folder(j))));
    for (const f of fs.readdirSync(dir, { withFileTypes: true }))
        if (f.isDirectory() && /^(m\d+-|t\d+-|[0-9a-f]{40}-)/.test(f.name) && !used.has(f.name)) rm(path.join(dir, f.name));
    if (jobs.size) console.log(`downloads: ${jobs.size} on disk`);
}

function expire() {
    const now = Date.now();
    for (const j of [...jobs.values()]) {
        if ((j.state === 'ready' && now > expiry(j)) || (j.state === 'failed' && now - (j.failed || 0) > FAILED_KEEP_MS)) {
            console.log(`${tag(j)}: expired`);
            remove(j);
        }
    }
}

// server.js says which torrents players are using, then jobs left unfinished by a restart carry on
let started = false, begin, timer;
const begun = new Promise(r => { begin = r; });
function start(isWatched) {
    watched = isWatched;
    load();
    started = true;
    begin();
    next();
    timer = setInterval(expire, 3600e3);
    timer.unref();
    expire();
}

// Handover (server.js): this process's unfinished jobs stop, and the next process goes on with what they have on disk
function stop() {
    handing = true;
    clearInterval(timer);
    for (const j of jobs.values()) { if (j._feed) j._feed.end(); if (j._proc) j._proc.kill(); }
}

module.exports = { start, stop, handle, reading };
