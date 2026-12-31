// Subtitles from OpenSubtitles (server/remux/README.md, "Subtitles from OpenSubtitles"): better English ones
// for a file whose own are TV captions (ALL CAPS, cut into 1-2 s pieces) or that has none, and Bulgarian and
// Russian ones for a file without its own. Downloads cost quota (OpenSubtitles counts them per account per
// day), so each is made once, only when wanted, and kept in cfg.subs for everyone.
//   search({ hash, index, url, size, tmdb, kind, name, captions }, lang) -> { id, release, match } | null
//     (captions: it replaces the file's own TV captions)
//   misfit(f, lang, id): that pick doesn't line up with this file: the next search() picks another; keep(f, lang, pick):
//     the best of those looked at
//   download(pick) -> cues; find(f, lang, pick?) -> { cues, id, release, match } | null: both, past garbled ones
//   align(cues, ref) -> { cues, anchors, speed, from, to } | null: moved onto the file's own captions' timing
//   alignTiming(cues, ref) -> the same and its score, or { cues: null, score, misfit }: another language, by the
//     lines' timing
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
// A file with TV captions inside (f.captions) wants the opposite of its own source: a WEB release's subtitles are
// made from those same captions and come as early and late as they do, whatever they are lined up by. Those of a DVD
// or of the broadcast were timed on their own, and the captions' words line them up with this video (align). Above
// all of a WEB release's tags together; a disc's before a broadcast's, which are typed up by viewers. Measured
// 2026-12-31: README "In place of TV captions".
const CAPTIONED = { dvd: 60, bluray: 60, tv: 50 };

// the subtitle most likely to fit this file: the same file (hash) first, then the same title, not in parts,
// the same source (WEB vs DVD timings and cuts differ) and tags, not from a cinema copy, not for the hearing
// impaired ([door slams]), then the most downloaded. In parts (CD1, CD2): only the first is downloaded, and it
// covers one part of the film: Amélie's Bulgarian "le fabuleux destin dam" (2 CDs, 9,646 downloads) ended at
// 1:00:43 of the 2-hour film, and was then not fitted at all (2026-11-08, Ira).
function best(list, name, captions) {
    const file = path.basename(name || ''), mine = tags(file), src = source(file);
    const title = new Set(titleWords(file.replace(/[._]/g, ' ')) || []);
    const other = r => { const w = titleWords(r); return !!(title.size && w && w.some(x => !title.has(x))); };
    const score = a => (a.moviehash_match ? 1000 : 0) +
        (other(a.release) ? -100 : 0) + (a.files.length > 1 ? -100 : 0) + (CAM.test(String(a.release).replace(/[._-]/g, ' ')) && !CAM.test(file.replace(/[._-]/g, ' ')) ? -30 : 0) +
        (captions ? CAPTIONED[source(a.release)] || 0 :
            (src && source(a.release) === src ? 40 : 0) + (!src && source(a.release) === 'web' ? WEB_UNNAMED : 0)) +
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
                not.has(kept.id) ? 'not this video' :
                (kept.v !== PICK_V || !!kept.captions !== !!f.captions) && !kept.match ? 'from older rules' : null;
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
    const pick = best((found.data || []).filter(x => !otherEpisode(x.attributes || {}, ep) && !bad.has(id(x)) && !not.has(id(x))), f.name, f.captions);
    if (!pick) console.log(`opensubtitles: nothing ${not.size ? `left (${not.size} not this video) ` : ''}for ${qs}`);
    const a = pick && pick.attributes;
    const out = pick ? { id: a.files[0].file_id, release: a.release, match: !!a.moviehash_match, v: PICK_V, ...(f.captions && { captions: true }) } : null;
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

// The best of several looked at (session.js nextEnglish), the others left out above: the pick from now on (`sure`: and no
// more are looked at)
function keep(f, lang, pick, sure) {
    const not = (readPick(f, lang).not || []).filter(id => id !== pick.id);
    writePick(f, lang, Object.assign({ id: pick.id, release: pick.release, match: !!pick.match, v: PICK_V, best: !!sure }, not.length ? { not } : {}));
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
// there and 64 of 270 in a glued one, at most 1 of ~270 in every other file. Only English is judged by its "i": in
// Italian it's "the" ("i bambini"), and the first three Italian downloads were thrown out for it (2026-12-31)
const GLUED = /\p{L},\p{L}/u, LOWER_I = /(^|[\s"(-])i('|\s)/g, UPPER_I = /\bI\b/g;
function garbled(cues, lang) {
    if (cues.length < 50) return false;
    const text = cues.map(c => c.text.replace(/<[^>]+>/g, ' ')).join('\n');
    const i = (text.match(LOWER_I) || []).length, I = (text.match(UPPER_I) || []).length;
    return cues.filter(c => GLUED.test(c.text)).length / cues.length > 0.05 || (lang === 'en' && i + I >= 20 && i / (i + I) > 0.05);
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
        if (f.captions && shouting(cues)) {
            // the captions once more, nothing gained (KONTRAST's WEBRips of Desperate Housewives S3)
            console.log(`opensubtitles: ${f.hash.slice(0, 8)}:${f.index} ${lang} "${pick.release}" (${pick.id}) is TV captions too: trying the next`);
            misfit(f, lang, pick.id);
            continue;
        }
        if (!garbled(cues, lang)) return Object.assign({ cues }, pick);
        const bad = garbledIds().add(pick.id);
        fs.mkdirSync(cfg.subs, { recursive: true });
        fs.writeFileSync(garbledFile(), JSON.stringify([...bad]));
        console.log(`opensubtitles: ${f.hash.slice(0, 8)}:${f.index} ${lang} "${pick.release}" (${pick.id}) is garbled text: trying the next`);
    }
    return null;
}

// The downloaded lines moved onto the file's own captions, which are in step with the video. Both are
// transcripts of the same dialogue, so their words line them up: a run of 3 words found in exactly one caption
// anchors that moment (download time -> caption time, each at the run's place within its line). Chance matches
// of a phrase said twice are dropped (chain()). A single caption is no measure of when a line is said, though: TV
// captions come up to a second early or late, each its own way. So a line gets the middle shift of the anchors
// around it (AROUND each side) and keeps its own place within that; until 2026-12-31 the shift was followed from
// anchor to anchor, which gave every download the captions' own jitter (S4E15: README "In place of TV captions").
// Seven captions in a row 1.2 s late, then on time again (S4E15 at 14:00), are no cut either: a new shift has to
// save more than STEP seconds over its lines, each counted up to FAR (stretches()).
// Speeds (SPEEDS) and edits are covered: S1E14's WEB rip runs 25/23.976 fast, and on top of that its shift moves
// 12.0 -> 10.7 s, jumps to 12.4 s at 11 min and to 6.4 s at 14:40 (about 5 s of footage the Amazon file doesn't
// have; 2026-10-18, 382 anchors). At a cut: the shift of the nearer anchor.
const MIN_ANCHORS = 8, AROUND = 20, STEP = 10, FAR = 1.5;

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

// Both times move forward: the longest such chain. Drops chance matches of a common phrase ("you and me"),
// above all from the part of the download past the captions read so far (S1E14 at 19 min: a line from
// 27:49 matched one at 18:25).
function chain(pairs) {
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
    return [].concat(...runs(ch).filter(r => r.length >= 3));
}

// consecutive anchors whose shift changes by at most 1.5 s
function runs(pts) {
    const out = [];
    pts.forEach((p, i) => {
        if (i && Math.abs((p.b - p.a) - (pts[i - 1].b - pts[i - 1].a)) <= 1.5) out[out.length - 1].push(p);
        else out.push([p]);
    });
    return out;
}

// the anchors cut into stretches of one shift each: the path of shifts nearest to them (Viterbi, 0.1 s apart).
// gain: the seconds saved against no shift at all, less STEP a cut, to compare speeds by (at a wrong one the shift
// runs away, and many short stretches follow it nearly as closely)
function stretches(pts) {
    if (!pts.length) return { list: [], gain: 0 };
    const shift = pts.map(p => p.b - p.a), low = Math.min(...shift), n = Math.round((Math.max(...shift) - low) * 10) + 1;
    const cost = new Float64Array(n), back = [];
    let top = 0;
    for (const s of shift) {
        const from = new Int32Array(n), jump = cost[top] + STEP;
        let best = 0;
        for (let d = 0; d < n; d++) {
            const stay = cost[d] <= jump;
            from[d] = stay ? d : top;
            cost[d] = (stay ? cost[d] : jump) + Math.min(FAR, Math.abs(s - low - d / 10));
        }
        for (let d = 1; d < n; d++) if (cost[d] < cost[best]) best = d;
        back.push(from);
        top = best;
    }
    const out = [];
    for (let i = pts.length - 1, d = top; i >= 0; i--) {
        if (i === pts.length - 1 || back[i + 1][d] !== d) {
            if (i < pts.length - 1) d = back[i + 1][d];
            out.unshift([]);
        }
        out[0].unshift(pts[i]);
    }
    return { list: out, gain: FAR * pts.length - cost[top] };
}

function align(cues, ref) {
    if (!cues.length || !ref.length) return null;
    const pairs = wordPairs(cues, ref);
    let fit = null;
    for (const speed of SPEEDS) {
        const s = stretches(chain(pairs.map(p => ({ a: p.a * speed, b: p.b }))));
        if (!fit || s.gain > fit.gain + 0.01) fit = { speed, list: s.list, gain: s.gain };
    }
    const { speed, list } = fit, pts = [];
    for (const r of list) r.forEach((p, i) =>
        pts.push({ a: p.a, shift: middle(r.slice(Math.max(0, i - AROUND), i + AROUND + 1).map(q => q.b - q.a)) }));
    const n = pts.length;
    if (n < MIN_ANCHORS) return { anchors: n, cues: null, misfit: ref.length >= MIN_REF };
    const at = pts.map(p => p.a);
    // download time -> video time, for other languages of the same release too (session.js osCues)
    const map = t => {
        let i = Math.min(lowerBound(at, t * speed), n - 1);
        if (i && t * speed - at[i - 1] < at[i] - t * speed) i--;
        return t * speed + pts[i].shift;
    };
    // a line's end goes with its start, not across a cut
    const out = cues.map(c => ({ start: map(c.start), end: map(c.start) + (c.end - c.start) * speed, text: c.text })).filter(c => c.end > 0);
    return { anchors: n, speed, from: pts[0].shift, to: pts[n - 1].shift, cues: out, map };
}

// Lined up by timing alone, for subtitles in another language than the reference (README "Lined up by timing"): lines
// start where people start to talk, whatever the language and wherever a line is cut. Releases of one episode differ by
// a speed (SPEEDS: the frame-rate changes they are converted by) and by steps where they are cut, mostly at ad breaks.
// So at each speed the likeliest path of shifts along the download is looked for (Viterbi): each line scores by whether
// a reference line starts where the shift puts it, against how likely that is by chance where the reference is that
// dense; a new shift costs JUMP, a slow drift DRIFT a step. All of a stretch's lines count together, so it holds where
// few lines are cut alike: Desperate Housewives S4E15 (2026-12-30), ION10's English against the OKKO file's Russian,
// has 57 % of its starts on a Russian one (within 0.3 s; chance: 17 %). The fit before this one wanted 9 of 16 neighbouring
// starts to match, found 14 such lines of 800, and the English played as downloaded, 7 s late at 3 min.
// A score is a log-likelihood ratio, so MIN_SCORE is one bar for any length: measured 2026-12-31 on the downloads kept
// on ruby, 281 pairs of different films or episodes got at most 5 (the fit before took 43 of them for a match), 34 of
// the same one at least 100; with only the first 20-200 reference lines read, at most 8 against 9 and up from 60 lines
// on, 22 and up at 200. No fit with MIN_REF lines (about 10 min) to go by: it isn't this video (misfit).
const SPEEDS = [1, 25 / 23.976, 23.976 / 25, 1.001, 1 / 1.001], MIN_SCORE = 12, MIN_REF = 200;
// in seconds: the grid of shifts, how far they go either way, how near a start counts; HIT the share of a right
// download's lines expected on a start; a line further than NEAR from every reference line (not read yet) scores nothing;
// AROUND: where the chance is worked out; SMOOTH: lines each side the exact shift is taken from
const T = { GRID: 0.2, RANGE: 180, TOL: 0.4, HIT: 0.5, JUMP: 12, DRIFT: 2.5, NEAR: 10, AROUND: 30, SMOOTH: 25 };
const lowerBound = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; };
const middle = a => a.sort((x, y) => x - y)[a.length >> 1];

// what a line starting in each GRID cell of the video scores
function startScores(starts) {
    // (as far as shiftPath looks: its lines go up to RANGE past the last start, shifted by up to RANGE)
    const cell = t => Math.round((t + T.RANGE) / T.GRID), n = cell(starts[starts.length - 1] + 2 * T.RANGE) + 2;
    const hit = new Uint8Array(n), near = new Uint8Array(n), before = new Int32Array(n + 1), score = new Float32Array(n);
    const tol = Math.round(T.TOL / T.GRID), wide = Math.round(T.NEAR / T.GRID), around = Math.round(T.AROUND / T.GRID);
    for (const t of starts) { hit.fill(1, cell(t) - tol, cell(t) + tol + 1); near.fill(1, cell(t) - wide, cell(t) + wide + 1); }
    for (let i = 0; i < n; i++) before[i + 1] = before[i] + hit[i];
    for (let i = 0; i < n; i++) if (near[i]) {
        const a = Math.max(0, i - around), b = Math.min(n, i + around + 1);
        const chance = Math.min(0.45, Math.max(0.02, (before[b] - before[a]) / (b - a))), right = Math.max(T.HIT, chance + 0.1);
        score[i] = hit[i] ? Math.log(right / chance) : Math.log((1 - right) / (1 - chance));
    }
    return { score, cell };
}

// the best path of shifts at one speed: { score, shifts } (one per line)
function shiftPath(lines, on, speed) {
    const n = 2 * Math.round(T.RANGE / T.GRID) + 1, half = (n - 1) / 2, back = [];
    let was = new Float64Array(n), now = new Float64Array(n), top = 0;
    for (let i = 0; i < lines.length; i++) {
        const at = on.cell(lines[i] * speed) - half, from = new Int16Array(n), jump = was[top] - T.JUMP;
        let best = 0;
        for (let d = 0; d < n; d++) {
            let v = was[d], f = d;
            if (d && was[d - 1] - T.DRIFT > v) { v = was[d - 1] - T.DRIFT; f = d - 1; }
            if (d < n - 1 && was[d + 1] - T.DRIFT > v) { v = was[d + 1] - T.DRIFT; f = d + 1; }
            if (jump > v) { v = jump; f = top; }
            now[d] = v + on.score[at + d];
            from[d] = f;
            if (now[d] > now[best]) best = d;
        }
        back.push(from);
        top = best;
        [was, now] = [now, was];
    }
    const shifts = new Float64Array(lines.length);
    for (let i = lines.length - 1, d = top; i >= 0; d = back[i--][d]) shifts[i] = (d - half) * T.GRID;
    return { score: was[top], shifts };
}

function alignTiming(cues, ref) {
    if (!cues.length || !ref.length) return null;
    const starts = ref.map(c => c.start).sort((x, y) => x - y), all = cues.map(c => c.start).sort((x, y) => x - y);
    const on = startScores(starts), last = starts[starts.length - 1];
    let fit = null;
    for (const speed of SPEEDS) {
        // (lines past the reference read so far have nothing to go by: they keep the last shift)
        const lines = all.slice(0, Math.max(1, lowerBound(all, (last + T.RANGE) / speed)));
        const p = shiftPath(lines, on, speed);
        if (!fit || p.score > fit.score) fit = Object.assign(p, { speed, lines });
    }
    if (fit.score < MIN_SCORE) return { anchors: 0, score: fit.score, cues: null, misfit: ref.length >= MIN_REF };
    // the exact shift of each line: the middle one of the matching lines around it, within its stretch
    const { lines, shifts, speed } = fit, exact = new Float64Array(lines.length);
    let anchors = 0;
    for (let a = 0, b; a < lines.length; a = b) {
        for (b = a + 1; b < lines.length && Math.abs(shifts[b] - shifts[b - 1]) < 1.5 * T.GRID;) b++;
        const on = [];
        for (let i = a; i < b; i++) {
            const t = lines[i] * speed + shifts[i], j = lowerBound(starts, t);
            const off = [starts[j - 1], starts[j]].filter(s => s !== undefined).map(s => s - t).sort((x, y) => Math.abs(x) - Math.abs(y))[0];
            if (Math.abs(off) <= T.TOL + T.GRID / 2) on.push({ i, shift: shifts[i] + off });
        }
        anchors += on.length;
        for (let i = a, k = 0; i < b; i++) {
            while (k < on.length && on[k].i < i) k++;
            exact[i] = on.length ? middle(on.slice(Math.max(0, k - T.SMOOTH), k + T.SMOOTH).map(x => x.shift)) : shifts[i];
        }
    }
    // download time -> video time, by the shift of the line nearest
    const map = t => {
        let i = Math.min(lowerBound(lines, t), lines.length - 1);
        if (i && t - lines[i - 1] < lines[i] - t) i--;
        return t * speed + exact[i];
    };
    // a line's end goes with its start, not across a step
    const out = cues.map(c => ({ start: map(c.start), end: map(c.start) + (c.end - c.start) * speed, text: c.text })).filter(c => c.end > 0);
    return { anchors, score: fit.score, speed, from: map(lines[0]) - lines[0], to: map(lines[lines.length - 1]) - lines[lines.length - 1], cues: out, map };
}

// TV captions: almost no lower-case letters
function shouting(cues) {
    const text = cues.map(c => c.text.replace(/<[^>]+>/g, '').replace(/^[A-Z][a-z]+( [A-Z][a-z]+)?:/gm, '')).join(' ');
    const upper = (text.match(/[A-Z]/g) || []).length, lower = (text.match(/[a-z]/g) || []).length;
    return upper + lower > 200 && lower / (upper + lower) < 0.1;
}

module.exports = { find, search, misfit, keep, download, downloaded, quotaOut, garbled, align, alignTiming, MIN_REF, shouting, episodeOf, best, parseSrt, configured: () => !!creds().key };
