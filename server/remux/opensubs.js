// Subtitles from OpenSubtitles (server/remux/README.md, "Subtitles from OpenSubtitles"): better English ones
// for a file whose own are TV captions (ALL CAPS, cut into 1-2 s pieces) or that has none, and Bulgarian and
// Russian ones for a file without its own. Downloads cost quota (OpenSubtitles counts them per account per
// day), so each is made once, only when wanted, and kept in cfg.subs for everyone.
//   search({ hash, index, url, size, tmdb, kind, name }, lang) -> { id, release, match } | null
//   misfit(f, lang, id): that pick doesn't line up with this file: the next search() picks another
//   download(pick) -> cues; find(f, lang, pick?) -> { cues, id, release, match } | null: both, past garbled ones
//   align(cues, ref) -> { cues, anchors, speed, from, to } | null: moved onto the file's own captions' timing
//   alignTiming(cues, ref, lag) -> the same, or { cues: null, misfit }: another language, by the lines' timing
'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const API = 'https://api.opensubtitles.com/api/v1', UA = 'Ruby v1.0';
let login = null;   // { token, base, until }

function creds() {
    const e = cfg.privateEnv(cfg.opensubtitlesEnv, ['OPENSUBTITLES_API_KEY', 'OPENSUBTITLES_USER', 'OPENSUBTITLES_PASSWORD']);
    return { key: e.OPENSUBTITLES_API_KEY, user: e.OPENSUBTITLES_USER, pass: e.OPENSUBTITLES_PASSWORD };
}

async function request(base, route, opts) {
    const c = creds();
    const headers = { 'Api-Key': c.key, 'User-Agent': UA, Accept: 'application/json' };
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
    const r = await fetch(base + route, { method: opts.body ? 'POST' : 'GET', headers, body: opts.body && JSON.stringify(opts.body), redirect: 'follow' });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* html error page */ }
    if (!r.ok) throw Object.assign(new Error(`opensubtitles ${route.split('?')[0]}: ${r.status} ${(json && json.message) || text.slice(0, 120)}`), { status: r.status, body: json });
    return json;
}

// signed in, a download counts against the account's daily quota instead of the much smaller anonymous one
async function session() {
    const c = creds();
    if (!c.user || !c.pass) return { token: null, base: API };
    if (login && login.until > Date.now()) return login;
    const j = await request(API, '/login', { body: { username: c.user, password: c.pass } });
    login = { token: j.token, base: j.base_url ? `https://${j.base_url}/api/v1` : API, at: Date.now(), until: Date.now() + 20 * 3600e3 };
    console.log(`opensubtitles: signed in (${j.user && j.user.allowed_downloads} downloads a day${j.user && j.user.vip ? ', VIP' : ''})`);
    return login;
}

// OpenSubtitles' file hash: size + the sum of the first and last 64 KiB as little-endian 64-bit words
async function moviehash(url, size) {
    const CH = 65536;
    if (!size || size < CH * 2) return null;
    const part = async (from) => {
        const r = await fetch(url, { headers: { Range: `bytes=${from}-${from + CH - 1}` } });
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length !== CH) throw new Error('short read');
        return b;
    };
    let h = BigInt(size);
    for (const b of [await part(0), await part(size - CH)]) for (let i = 0; i < CH; i += 8) h = (h + b.readBigUInt64LE(i)) & 0xFFFFFFFFFFFFFFFFn;
    return h.toString(16).padStart(16, '0');
}

// "S01E12", "1x12" in the file's name
function episodeOf(name) {
    const m = /S(\d{1,2})[ ._-]?E(\d{1,3})/i.exec(name || '') || /\b(\d{1,2})x(\d{2,3})\b/.exec(name || '');
    return m ? { season: +m[1], episode: +m[2] } : null;
}

// Does a subtitle say it's for another episode than ep? Its own data (feature_details), else its release name,
// also as "124 - <title>" (S1E24, the way some packs number files). A file-hash match doesn't overrule it: for
// Friends S01E01 (1a6558e5, the S01-S10 Silence pack) the hash match was "124 - The One Where Rachel Finds Out",
// S1E24's lines on S1E1, 2026-10-20.
function otherEpisode(a, ep) {
    if (!ep) return false;
    const d = a.feature_details || {};
    if (d.episode_number != null && d.season_number != null && (+d.episode_number !== ep.episode || +d.season_number !== ep.season)) return true;
    const rel = String(a.release || ''), n = !/^\s*(19|20)\d\d\b/.test(rel) && /^\s*([1-9]\d?)(\d{2}) - /.exec(rel);
    const e = episodeOf(rel) || (n ? { season: +n[1], episode: +n[2] } : null);
    return !!e && (e.episode !== ep.episode || e.season !== ep.season);
}

// a release's source (WEB, DVD, Blu-ray, TV) and its other tags. Only these count when comparing names: the
// show's and the episode's words are in most names (with them, S1E12's DVD rips "...Every Day a Little
// Death.DVDRip" beat the WEB rip of the same broadcast, 2026-10-18).
function source(s) {
    s = String(s || '').toLowerCase();
    return /web/.test(s) ? 'web' : /dvd/.test(s) ? 'dvd' : /blu-?ray|bdrip|brrip|bdremux/.test(s) ? 'bluray' : /hdtv|pdtv/.test(s) ? 'tv' : '';
}
const TAGS = /^(amzn|nf|hulu|dsnp|hmax|atvp|x264|x265|h264|h265|hevc|avc|480p|576p|720p|1080p|2160p|proper|repack)$/;
function tags(s) {
    const w = String(s || '').toLowerCase().split(/[^a-z0-9]+/);
    const group = (/-([a-z0-9]+)(\[[^\]]*\])?(\.[a-z0-9]{2,4})?$/i.exec(String(s || '')) || [])[1];
    return new Set(w.filter(x => TAGS.test(x)).concat(group ? ['group:' + group.toLowerCase()] : []));
}

// the title part of a release name, before the year or episode: a release of something else filed under the
// same TMDB id ("The.Odyssey.The.Making.of.an.Epic.2026...-Kitsune" under The Odyssey, 2026-10-19) has words
// the file's title doesn't. Accents are dropped: split at the "é", "d'Amélie Poulain" had the words "am" and
// "lie", so Amelie.2001.1080p.BluRay.x264.DTS-STM (the Blu-ray subtitle for Amélie's 1080p BRRip) counted as
// another film, and a 2-CD DVD subtitle won (2026-11-08)
function titleWords(s) {
    const w = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const end = w.findIndex((x, i) => i && (/^(19|20)\d\d$/.test(x) || /^s\d+e\d+$/.test(x) || /^\d+x\d+$/.test(x)));
    return end > 0 ? w.slice(0, end) : null;
}
// recorded in a cinema: the timing of a cinema copy, not of a WEB or disc release
const CAM = /\b(cam|hdcam|camrip|ts|hdts|telesync|tc|telecine)\b/i;

// A file whose name says no source (the S01-08 pack 167a5870: "Season 2/...S02E20...") is taken for a WEB copy:
// that pack is one. Measured 2026-11-02 against the speech in S2E20's audio (loudness every 0.1 s, the best
// shift per 5 min): ION10's WEBRip stayed within -0.5..+0.3 s from 5 min to the end, the DVD rips drifted
// (BNVST 0.3 -> 4.1 -> 11.6 -> -9.6 s, FoV 2.4 -> 5.4 -> 9.7 -> -6.7 s): "sometimes earlier, sometimes later".
// Without this, trusted + most downloaded won (FoV, then BNVST). Picks made before the rules of `v` PICK_V
// (2: this one; 3: accents, subtitles in parts) are made again.
const WEB_UNNAMED = 20, PICK_V = 3;

// the subtitle most likely to fit this file: the same file (hash) first, then the same title, not in parts,
// the same source (WEB vs DVD timings and cuts differ) and tags, not from a cinema copy, not for the hearing
// impaired ([door slams]), then the most downloaded. In parts (CD1, CD2): only the first is downloaded, and it
// covers one part of the film: Amélie's Bulgarian "le fabuleux destin dam" (2 CDs, 9,646 downloads) ended at
// 1:00:43 of the 2-hour film, and was then not fitted at all (2026-11-08, Ira).
function best(list, name) {
    const file = path.basename(name || ''), mine = tags(file), src = source(file);
    const title = new Set(titleWords(file.replace(/[._]/g, ' ')) || []);
    const other = r => { const w = titleWords(r); return !!(title.size && w && w.some(x => !title.has(x))); };
    const score = a => (a.moviehash_match ? 1000 : 0) +
        (other(a.release) ? -100 : 0) + (a.files.length > 1 ? -100 : 0) + (CAM.test(String(a.release).replace(/[._-]/g, ' ')) && !CAM.test(file.replace(/[._-]/g, ' ')) ? -30 : 0) +
        (src && source(a.release) === src ? 40 : 0) + (!src && source(a.release) === 'web' ? WEB_UNNAMED : 0) +
        [...tags(a.release)].filter(w => mine.has(w)).length * 10 +
        (a.hearing_impaired ? -15 : 0) + (a.from_trusted ? 5 : 0) + Math.log10(1 + (a.download_count || 0));
    return list.filter(s => s.attributes.files && s.attributes.files.length)
        .sort((x, y) => score(y.attributes) - score(x.attributes))[0] || null;
}

function parseSrt(text) {
    const cues = [];
    // (WebVTT may leave out the hours)
    const t = s => { const m = /(?:(\d+):)?(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +(m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : null; };
    for (const block of text.replace(/^﻿/, '').split(/\r?\n\s*\r?\n/)) {
        const m = /([\d:,.]+)\s*-->\s*([\d:,.]+)[^\n]*\n([\s\S]+)/.exec(block);
        if (!m) continue;
        const start = t(m[1]), end = t(m[2]);
        // drop SSA styling ({\an8}) and the tags WebVTT doesn't know; keep <i> <b> <u>
        const body = m[3].replace(/\r/g, '').replace(/\{\\[^}]*\}/g, '').replace(/<(?!\/?[ibu]>)[^>]*>/gi, '').trim();
        if (start != null && end > start && body) cues.push({ start, end, text: body });
    }
    return cues;
}

// OpenSubtitles' hash of one torrent file, worked out once (two reads of 64 KiB from the torrent)
const hashes = new Map();
function fileHash(f) {
    const key = `${f.hash}:${f.index}`;
    if (!hashes.has(key)) hashes.set(key, moviehash(f.url, f.size).catch(() => null));
    return hashes.get(key);
}

// The best subtitle in one language for this torrent file: { id, release, match } | null. A search costs no
// quota; a pick is kept per torrent file and language.
async function search(f, lang) {
    const c = creds();
    if (!c.key || !f.tmdb) return null;
    const ep = f.kind === 'tv' ? episodeOf(f.name) : null;
    if (f.kind === 'tv' && !ep) return null;
    const cacheFile = pickFile(f, lang), not = new Set(readPick(f, lang).not || []);
    try {
        const kept = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (kept.id) {
            const why = otherEpisode(kept, ep) ? 'another episode' : garbledIds().has(kept.id) ? 'garbled text' :
                not.has(kept.id) ? 'not this video' : kept.v !== PICK_V && !kept.match ? 'from older rules' : null;
            if (!why) return kept;
            console.log(`opensubtitles: ${f.hash.slice(0, 8)}:${f.index} ${lang} kept pick "${kept.release}" is ${why}: picking again`);
        }
    } catch (e) { /* not picked yet */ }
    const hash = await fileHash(f);
    // the API answers only with its parameters in alphabetical order (else a redirect)
    const q = Object.assign({ languages: lang }, hash ? { moviehash: hash } : {},
        f.kind === 'tv' ? { parent_tmdb_id: f.tmdb, season_number: ep.season, episode_number: ep.episode } : { tmdb_id: f.tmdb });
    const qs = Object.keys(q).sort().map(k => `${k}=${encodeURIComponent(q[k])}`).join('&');
    const found = await request(API, '/subtitles?' + qs, {});
    const bad = garbledIds();
    const id = x => x.attributes && x.attributes.files && x.attributes.files[0] && x.attributes.files[0].file_id;
    const pick = best((found.data || []).filter(x => !otherEpisode(x.attributes || {}, ep) && !bad.has(id(x)) && !not.has(id(x))), f.name);
    if (!pick) console.log(`opensubtitles: nothing ${not.size ? `left (${not.size} not this video) ` : ''}for ${qs}`);
    const a = pick && pick.attributes;
    const out = pick ? { id: a.files[0].file_id, release: a.release, match: !!a.moviehash_match, v: PICK_V } : null;
    // nothing found is asked again next time: subtitles get uploaded after a release
    if (out) writePick(f, lang, Object.assign({}, out, not.size ? { not: [...not] } : {}));
    return out;
}

// the pick per torrent file and language, with the ids found not to fit this video (`not`)
function pickFile(f, lang) { return path.join(cfg.subs, `pick-${f.hash}-${f.index}-${lang}.json`); }
function readPick(f, lang) { try { return JSON.parse(fs.readFileSync(pickFile(f, lang), 'utf8')); } catch (e) { return {}; } }
function writePick(f, lang, p) { fs.mkdirSync(cfg.subs, { recursive: true }); fs.writeFileSync(pickFile(f, lang), JSON.stringify(p)); }

// A pick whose lines don't line up with this video (session.js osCues: another cut, or a part of the film):
// left out of this file's later searches, so the next search picks another
function misfit(f, lang, id) {
    const kept = readPick(f, lang);
    writePick(f, lang, { not: [...new Set((kept.not || []).concat(id))] });
}

// The daily download quota used up (session.js then translates instead, translate.js): until OpenSubtitles'
// reset_time_utc, from a download that left none or one refused with 406 (the API's answer when the quota is
// spent, with that field); an hour when the answer has no time. Not kept across restarts: the next download
// finds out again.
let quotaUntil = 0;
const quotaOut = () => Date.now() < quotaUntil;
function spent(j) {
    const t = Date.parse((j && j.reset_time_utc) || '');
    quotaUntil = t > Date.now() ? t : Date.now() + 3600e3;
    console.log(`opensubtitles: no downloads left until ${new Date(quotaUntil).toISOString()}`);
}

const srtFile = pick => path.join(cfg.subs, `os-${pick.id}.srt`);
// downloaded before: costs no quota
const downloaded = pick => !!pick && fs.existsSync(srtFile(pick));

// a picked subtitle's lines: downloaded once (counts against the daily quota), then from cfg.subs
async function download(pick) {
    const file = srtFile(pick);
    let srt;
    try { srt = fs.readFileSync(file, 'utf8'); } catch (e) {
        if (quotaOut()) throw Object.assign(new Error(`opensubtitles: no downloads left until ${new Date(quotaUntil).toISOString()}`), { status: 406 });
        let s = await session(), dl;
        try { dl = await request(s.base, '/download', { body: { file_id: pick.id }, token: s.token }); } catch (e) {
            // a token OpenSubtitles stopped taking well before its 24 h: every download answered "401 invalid
            // token" on 2026-10-20 (19:43 UTC, signed in 17:55) until a restart. Not another sign-in (three in a
            // row all stayed valid, and the token's exp said 24 h; measured that evening), cause unknown: the log
            // says the token's age, and whether a new one helps (the next line is a download, or this 401 again)
            if (e.status === 406) spent(e.body);
            if (e.status !== 401 || !s.token) throw e;
            console.log(`opensubtitles: download answered 401 "${e.message.replace(/^.*?401 /, '')}" with a token ` +
                `${((Date.now() - s.at) / 60e3).toFixed(0)} min old: signing in again`);
            login = null;
            s = await session();
            dl = await request(s.base, '/download', { body: { file_id: pick.id }, token: s.token });
        }
        srt = await (await fetch(dl.link)).text();
        fs.mkdirSync(cfg.subs, { recursive: true });
        fs.writeFileSync(file, srt);
        console.log(`opensubtitles: downloaded ${pick.id} "${pick.release}" (${dl.remaining} downloads left today)`);
        if (dl.remaining <= 0) spent(dl);
    }
    return parseSrt(srt);
}

// Text read off a DVD's subtitle pictures and never checked: words glued where the lines broke ("Look,I
// thinkhe's just developed a normal curiosityabout the human body."), names in lower case ("andrew van de
// kamp"), "haven'T". Desperate.Housewives.S02.DVDRip.XviD-FoV is like that (2009, trusted, 19,417 downloads),
// and won for the S01-08 pack 167a5870, whose file names have no source or tags to prefer the ION10 WEBRips
// by (S2E19 on 2026-11-02). Measured that day on the 44 downloads kept on ruby: the three FoV files have a
// letter, a comma and a letter in 24-29 % of their lines, every other file in 0.0 %. Another FoV file (S2E20,
// 1359663) isn't glued but all in lower case ("i'm sorry.", "karl couldn't help"): "i" as a word is 233 of 233
// there and 64 of 270 in a glued one, at most 1 of ~270 in every other file.
const GLUED = /\p{L},\p{L}/u, LOWER_I = /(^|[\s"(-])i('|\s)/g, UPPER_I = /\bI\b/g;
function garbled(cues) {
    if (cues.length < 50) return false;
    const text = cues.map(c => c.text.replace(/<[^>]+>/g, ' ')).join('\n');
    const i = (text.match(LOWER_I) || []).length, I = (text.match(UPPER_I) || []).length;
    return cues.filter(c => GLUED.test(c.text)).length / cues.length > 0.05 || (i + I >= 20 && i / (i + I) > 0.05);
}
const garbledFile = () => path.join(cfg.subs, 'garbled.json');
function garbledIds() {
    try { return new Set(JSON.parse(fs.readFileSync(garbledFile(), 'utf8'))); } catch (e) { return new Set(); }
}

// The best pick's lines (`pick`: one search() already made); a garbled download is left out of every later
// search, and the next best is tried, up to TRIES downloads (each counts against the daily quota)
const TRIES = 3;
async function find(f, lang, pick) {
    for (let i = 0; i < TRIES; i++) {
        if (i || !pick) pick = await search(f, lang);
        if (!pick) return null;
        const cues = await download(pick);
        if (!garbled(cues)) return Object.assign({ cues }, pick);
        const bad = garbledIds().add(pick.id);
        fs.mkdirSync(cfg.subs, { recursive: true });
        fs.writeFileSync(garbledFile(), JSON.stringify([...bad]));
        console.log(`opensubtitles: ${f.hash.slice(0, 8)}:${f.index} ${lang} "${pick.release}" (${pick.id}) is garbled text: trying the next`);
    }
    return null;
}

// The downloaded lines moved onto the file's own captions, which are in step with the video. Both are
// transcripts of the same dialogue, so their words line them up: a run of 3 words found in exactly one caption
// anchors that moment (download time -> caption time, each at the run's place within its line). The shift is
// followed from anchor to anchor, which also covers a different speed and edits: S1E14's WEB rip (checked
// 2026-10-18 against 382 anchors) runs 25/23.976 fast, and on top of that its shift moves 12.0 -> 10.7 s, jumps
// to 12.4 s at 11 min and to 6.4 s at 14:40 (about 5 s of footage the Amazon file doesn't have). One shift and
// speed for the whole episode (the first version: overlap of "someone is talking" on a 0.2 s grid) was up to
// 4 s off there, and found none for S1E13, which kept its captions. Chance matches of a phrase said twice
// are dropped (anchors()). Past the last anchor: the last shift, at
// the anchors' overall speed. Captions come up about CAPTION_LAG late (on 37 s of S1E12 the speech lined up
// best with them 0.25 s earlier), so the result is that much earlier.
const CAPTION_LAG = 0.25, MIN_ANCHORS = 8;

const spoken = s => (String(s).toLowerCase().replace(/<[^>]+>/g, ' ').replace(/^[a-z .']{2,25}:/gm, ' ').match(/[a-z0-9']+/g)) || [];

function wordPairs(cues, ref) {
    const rw = ref.map(c => spoken(c.text)), index = new Map();
    rw.forEach((w, i) => {
        for (let k = 0; k + 3 <= w.length; k++) {
            const key = w.slice(k, k + 3).join(' '), e = index.get(key);
            if (e) e.dup = true; else index.set(key, { i, k, dup: false });
        }
    });
    const at = (c, k, n) => c.start + (c.end - c.start) * k / Math.max(1, n);
    const out = [];
    for (const c of cues) {
        const w = spoken(c.text);
        for (let k = 0; k + 3 <= w.length; k++) {
            const e = index.get(w.slice(k, k + 3).join(' '));
            if (e && !e.dup) { out.push({ a: at(c, k, w.length), b: at(ref[e.i], e.k, rw[e.i].length) }); break; }
        }
    }
    return out;
}

// Pairs from timing alone, for subtitles in another language than the reference: a line's start and those of
// its neighbours (NEAR on each side) form a pattern of pauses and speech that the reference has once, at the
// right shift. A pair is a line whose pattern lands on reference starts (within TOL) for at least HITS of its
// neighbours at one shift and clearly fewer at any other (a different film or a cut gets no such pairs).
// `speed`: download time x speed = reference time (a 25 fps release of a 23.976 film: 25/23.976).
const T = { NEAR: 8, TOL: 0.3, HITS: 9, MARGIN: 3, RANGE: 900, GRID: 0.05, WINDOW: 20, PEAKS: 6 };
const lowerBound = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; };
function timingPairs(cues, ref, speed) {
    if (!ref.length) return [];
    const starts = ref.map(c => c.start).sort((x, y) => x - y), last = starts[starts.length - 1];
    // which grid cells are within TOL of a reference start: a lookup per neighbour instead of a search
    const cell = t => Math.round(t / T.GRID), hit = new Uint8Array(cell(last + T.TOL) + 2);
    for (const t of starts) for (let c = Math.max(0, cell(t - T.TOL)); c <= cell(t + T.TOL); c++) hit[c] = 1;
    const near = t => t >= 0 && t <= last + T.TOL && hit[cell(t)] === 1;
    // the shifts worth trying near a line: the PEAKS most common differences between the starts of the lines
    // around it (WINDOW) and the reference's (a second apart or more). Trying every reference line in RANGE
    // took 4 s for a film.
    const peaks = [], bins = Math.round(T.RANGE / 0.2), votes = new Int32Array(2 * bins + 1);
    for (let w = 0; w < cues.length; w += T.WINDOW) {
        votes.fill(0);
        let j0 = 0;
        for (let k = Math.max(0, w - T.WINDOW); k < Math.min(cues.length, w + 2 * T.WINDOW); k++) {
            const at = cues[k].start * speed;
            while (j0 < starts.length && starts[j0] < at - T.RANGE) j0++;
            for (let j = j0; j < starts.length && starts[j] <= at + T.RANGE; j++) votes[bins + Math.round((starts[j] - at) / 0.2)]++;
        }
        const top = [];
        for (let p = 0; p < T.PEAKS; p++) {
            let m = -1;
            for (let d = 0; d < votes.length; d++) if (votes[d] && (m < 0 || votes[d] > votes[m])) m = d;
            if (m < 0) break;
            top.push(m);
            votes.fill(0, Math.max(0, m - 4), m + 5);
        }
        peaks.push(top.map(d => (d - bins) * 0.2));
    }
    const out = [];
    cues.forEach((c, i) => {
        const nb = [];
        for (let k = Math.max(0, i - T.NEAR); k <= Math.min(cues.length - 1, i + T.NEAR); k++) if (k !== i) nb.push((cues[k].start - c.start) * speed);
        if (nb.length < T.HITS) return;
        const at = c.start * speed, cand = [];
        for (const d of peaks[Math.floor(i / T.WINDOW)]) {
            let j = lowerBound(starts, at + d - 0.6);
            for (; j < starts.length && starts[j] <= at + d + 0.6; j++) {
                let n = 0;
                for (const o of nb) if (near(starts[j] + o)) n++;
                cand.push({ b: starts[j], n });
            }
        }
        const best = cand.reduce((x, y) => (!x || y.n > x.n ? y : x), null);
        // the runner-up at another shift (reference lines less than a second apart are the same moment)
        const second = cand.reduce((m, y) => (best && Math.abs(y.b - best.b) >= 1 ? Math.max(m, y.n) : m), 0);
        if (best && best.n >= T.HITS && best.n >= second + T.MARGIN) out.push({ a: c.start, b: best.b, n: best.n });
    });
    return out;
}

// Both times move forward: the longest such chain. Drops chance matches of a common phrase ("you and me"),
// above all from the part of the download past the captions read so far (S1E14 at 19 min: a line from
// 27:49 matched one at 18:25).
function chain(pairs, rate) {
    const out = pairs.slice().sort((x, y) => x.a - y.a);
    const tails = [], prev = new Array(out.length);
    out.forEach((p, i) => {
        let lo = 0, hi = tails.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (out[tails[mid]].b < p.b) lo = mid + 1; else hi = mid; }
        prev[i] = lo ? tails[lo - 1] : -1;
        tails[lo] = i;
    });
    const ch = [];
    for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) ch.unshift(out[i]);
    // An edit is a jump between two long runs; a chance match is a run of one or two
    return [].concat(...runs(ch, rate).filter(r => r.length >= 3));
}

// consecutive anchors whose shift changes by at most 1.5 s, beyond what the speed (`rate`, where it is known) explains:
// at 23.976/25 the plain difference b - a moves 1.5 s in 37 s, so any longer pause between two anchors looked like an
// edit (Desperate Housewives S4E14, 2026-12-29), and unexplained() then dropped the run after it: the same shift
// going on explains its lines
function runs(pts, rate = 1) {
    const out = [];
    pts.forEach((p, i) => {
        if (i && Math.abs((p.b - p.a * rate) - (pts[i - 1].b - pts[i - 1].a * rate)) <= 1.5) out[out.length - 1].push(p);
        else out.push([p]);
    });
    return out;
}

// Timing anchors without the runs that claim reference lines another shift already explains. A line past the
// reference read so far has its right place nowhere, so its best match is a chance one, and three in a row made a run:
// Knives Out's Bulgarian (2026-12-24) went from -0.1 to -892.8 s at 64 min with English up to 50 min, 966 of its
// 1,822 lines 15 min early until the next fit. Length doesn't tell (neighbouring lines share their pattern: 9 in a row
// at a wrong speed). What does: the English that run claimed already had its lines, at the shift from before, while
// after an edit that shift explains few. So from the longest run outwards, a run counts if under COARSE_SHARE of the
// reference starts it claims (EXPLAIN s from its near end) have a line within 0.5 s at the last good run's shift.
const EXPLAIN = 30;
function unexplained(pts, rate, cues, starts) {
    const rs = runs(pts, rate);
    if (rs.length < 2) return pts;
    const lines = cues.map(c => c.start).sort((x, y) => x - y);
    const good = (from, to, p) => {
        let n = 0, hit = 0;
        for (let j = lowerBound(starts, from); j < starts.length && starts[j] <= to; j++) {
            const t = p.a + (starts[j] - p.b) / rate, k = lowerBound(lines, t - 0.5);
            n++;
            if (k < lines.length && lines[k] <= t + 0.5) hit++;
        }
        return hit < COARSE_SHARE * n;
    };
    const mid = rs.reduce((m, r, i) => (r.length > rs[m].length ? i : m), 0), kept = [rs[mid]];
    for (let i = mid + 1; i < rs.length; i++) {
        const r = rs[i], k = kept[kept.length - 1];
        if (good(r[0].b, Math.max(r[r.length - 1].b, r[0].b + EXPLAIN), k[k.length - 1])) kept.push(r);
    }
    for (let i = mid - 1; i >= 0; i--) {
        const r = rs[i], end = r[r.length - 1].b;
        if (good(Math.min(r[0].b, end - EXPLAIN), end, kept[0][0])) kept.unshift(r);
    }
    return [].concat(...kept);
}

// the cues moved along the anchors (download time a -> reference time b), `lag` earlier
// (past the ends: at `rate`, else the anchors' overall speed)
function follow(cues, pts, lag, rate) {
    if (pts.length < MIN_ANCHORS) return { anchors: pts.length, cues: null };
    // overall speed: least squares of caption time on download time
    const n = pts.length, ma = pts.reduce((x, p) => x + p.a, 0) / n, mb = pts.reduce((x, p) => x + p.b, 0) / n;
    const speed = rate || pts.reduce((x, p) => x + (p.a - ma) * (p.b - mb), 0) / (pts.reduce((x, p) => x + (p.a - ma) ** 2, 0) || 1);
    const map = t => {
        let lo = 0, hi = n - 1;
        if (t <= pts[0].a) return pts[0].b + (t - pts[0].a) * speed;
        if (t >= pts[hi].a) return pts[hi].b + (t - pts[hi].a) * speed;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].a <= t) lo = mid; else hi = mid; }
        const p = pts[lo], q = pts[hi], f = q.a > p.a ? (t - p.a) / (q.a - p.a) : 0;
        // between two runs (an edit, chain()): the nearer one's shift. The cut is at one moment, and sliding
        // from one shift to the other over the gap put the lines in it up to 38 s off (BG TELESYNC, 2026-10-19)
        // (at the release's speed where it is known: at speed 1, lines in a gap of S4E14's were up to 6 s off)
        const k = rate || 1;
        if (Math.abs((q.b - q.a * k) - (p.b - p.a * k)) > 1.5) return f < 0.5 ? p.b + (t - p.a) * k : q.b + (t - q.a) * k;
        return p.b + (q.b - p.b) * f;
    };
    const out = cues.map(c => ({ start: map(c.start) - lag, end: map(c.end) - lag, text: c.text }))
        .filter(c => c.end > c.start);
    // map: download time -> video time, for other languages of the same release (session.js osCues)
    return { anchors: n, speed, from: pts[0].b - pts[0].a, to: pts[n - 1].b - pts[n - 1].a, cues: out,
        map: t => map(t) - lag };
}

function align(cues, ref) {
    if (!cues.length || !ref.length) return null;
    return follow(cues, chain(wordPairs(cues, ref)), CAPTION_LAG);
}

// Another language onto the reference (the file's own English, or English already lined up; for a file without English,
// its own lines in another language: session.js stepRef) by timing, at the
// frame-rate change a release is most commonly converted by that gives the most anchors. A fit pairs at least
// MIN_SHARE of the download's lines that land among the reference lines read so far: lining up Nolan's "The Odyssey"
// with The Asylum's film of the same name (2026-10-19) paired 1-2 % of them by chance (16-22 anchors), real fits
// 58-80 %. No fit: { cues: null, misfit }, misfit when there was enough English to tell (MIN_REF lines, about
// 10 min; the real fits worked from 60).
const SPEEDS = [1, 25 / 23.976, 23.976 / 25, 1.001, 1 / 1.001], MIN_SHARE = 0.2, MIN_REF = 200;
function alignTiming(cues, ref, lag = 0) {
    if (!cues.length || !ref.length) return null;
    // the lines that land among reference lines (within 10 s of one: after a seek the file's own cover pieces)
    const starts = ref.map(c => c.start).sort((x, y) => x - y);
    const among = t => { const j = lowerBound(starts, t - 10); return j < starts.length && starts[j] <= t + 10; };
    let pts = [], rate = 1;
    for (const s of SPEEDS) { const p = unexplained(chain(timingPairs(cues, ref, s), s), s, cues, starts); if (p.length > pts.length) { pts = p; rate = s; } }
    const r = follow(cues, pts, lag, rate);
    const span = r.cues ? r.cues.filter(c => among(c.start)).length : 0;
    if (r.cues && pts.length >= MIN_SHARE * span) return r;
    const w = wholeFilm(cues, starts, among);
    if (w.lines >= COARSE_LINES && w.share >= COARSE_SHARE) {
        const at = t => t * w.speed + w.shift - lag;
        return { anchors: pts.length, speed: w.speed, from: w.shift - lag, to: w.shift - lag, share: w.share,
            cues: cues.map(c => ({ start: at(c.start), end: at(c.end), text: c.text })).filter(c => c.end > 0), map: at };
    }
    return { anchors: pts.length, cues: null, misfit: ref.length >= MIN_REF };
}

// One speed and shift for the whole film, when the anchors found too few: a translation cut into lines of its own
// has few line starts in the reference's pattern. Amélie's Bulgarian Blu-ray subtitle against the English made
// for Ira's file (2026-11-08): 55 anchors, no fit. Lines start where speech starts, whatever the cuts, so at the
// right speed and shift (the most common start difference) many land on a reference start: measured 2026-11-10,
// within 0.5 s of one, Amélie's two Bulgarian subtitles 52 % and 60 % (speed 23.976/25, shift -20.8 and -1.2 s),
// the subtitles of 9 other films kept on ruby 14-25 % against the same English.
const COARSE_SHARE = 0.4, COARSE_LINES = 100;
function wholeFilm(cues, starts, among) {
    let best = { share: 0, lines: 0 };
    for (const s of SPEEDS) {
        const votes = new Map();
        let lo = 0;
        for (const c of cues) {
            const at = c.start * s;
            while (lo < starts.length && starts[lo] < at - 120) lo++;
            for (let j = lo; j < starts.length && starts[j] <= at + 120; j++) {
                const k = Math.round((starts[j] - at) / 0.2);
                votes.set(k, (votes.get(k) || 0) + 1);
            }
        }
        let top = 0, n = -1;
        for (const k of votes.keys()) {
            const v = votes.get(k) + (votes.get(k - 1) || 0) + (votes.get(k + 1) || 0);
            if (v > n) { n = v; top = k; }
        }
        // the share of the lines landing among the reference read so far that start within 0.5 s of one
        let hit = 0, lines = 0;
        for (const c of cues) {
            const t = c.start * s + top * 0.2;
            if (!among(t)) continue;
            lines++;
            const j = lowerBound(starts, t - 0.5);
            if (j < starts.length && starts[j] <= t + 0.5) hit++;
        }
        const share = lines ? hit / lines : 0;
        if (share > best.share) best = { share, lines, speed: s, shift: top * 0.2 };
    }
    return best;
}

// TV captions: almost no lower-case letters
function shouting(cues) {
    const text = cues.map(c => c.text.replace(/<[^>]+>/g, '').replace(/^[A-Z][a-z]+( [A-Z][a-z]+)?:/gm, '')).join(' ');
    const upper = (text.match(/[A-Z]/g) || []).length, lower = (text.match(/[a-z]/g) || []).length;
    return upper + lower > 200 && lower / (upper + lower) < 0.1;
}

module.exports = { find, search, misfit, download, downloaded, quotaOut, garbled, align, alignTiming, timingPairs, shouting, CAPTION_LAG, episodeOf, best, parseSrt, configured: () => !!creds().key };
