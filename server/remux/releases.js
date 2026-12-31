// What Ruby remembers about releases, per title (README "Picking a release"), for /gst/pick:
//   * played: this service sent PLAYED_S of a release's video for the title (seeks back don't count twice)
//   * failed: it was seen dead (swarm.js), or a player gave up on it (desktop/swarm.js: no peers, too slow)
//   * wrong: its video is another film of the same name (pick.js `sameFilm`: The Asylum's 86-min "The Odyssey"
//     2026 played for Nolan's 173-min one on 2026-10-21). Only for this title: it is the right film for the other one
// A failed release isn't offered again for FAIL_KEEP_MS[why], for any title (a torrent that sends nothing does so
// whatever it was opened for: bbbc0a68, Vikings S06, failed on 2026-10-20 opened from Vikings: Athelstan's
// Journal's page, tv 65491), or until it plays (picked by hand). One that played for a title comes first in its
// resolution for that title. Kept across restarts in REMUX_RELEASES:
//   { "<m|t><tmdb>": { "<hash>": { ok: time, fail: time, wrong: time, why, title, slow: times, slowAt: time } } }
//   * lacks: episodes it hasn't got, though its name says so ("S04" without S4E14): not offered for those (["4x14"])
//   * audio: the languages of its audio tracks (["de", "es"]), once a file of it was opened: heard()
//   * slow: it kept a player waiting (paced() below, or the player's own report): out for SLOW_KEEP_MS, longer each
//     time, and not "played first" again until CLEAN_S of it played without a freeze
'use strict';
const fs = require('fs');
const cfg = require('./config');

const PLAYED_S = 120;
// how long a failure keeps a release out (the user's call, 2026-10-27). Too slow and no peers are the swarm and
// this server's download at that moment: Desperate Housewives S2's two 1080p packs had played for the title,
// then one slow minute each banned them for good and S2E12 had nothing left. Dead (nothing sent for 25 s while
// a tracker still lists it) is a stronger sign. No video in it doesn't change: kept. Unknown reasons: a day.
const HOUR = 3600e3, FAIL_KEEP_MS = { slow: 6 * HOUR, nopeers: 6 * HOUR, dead: 24 * HOUR, nofiles: Infinity, codec: 30 * 24 * HOUR };
// A release that stalls again and again, out for longer each time. 6 h each time let two thin packs stay "played
// first": they took 57 % of the month's stalls (191 segments waited over 3 s for, 2026-11-20 to 12-20), on 7 and 3
// days, and 64 of 82 picks still began with them, as 120 s without a long wait made them "played" again
const SLOW_KEEP_MS = [6 * HOUR, 24 * HOUR, 72 * HOUR, 168 * HOUR], CLEAN_S = 1200;
const slowKeep = n => SLOW_KEEP_MS[Math.min(n, SLOW_KEEP_MS.length) - 1] || 0;
const failKeep = why => FAIL_KEEP_MS[why] || 24 * HOUR;

let titles = {}, frozen = false;
function load() { try { titles = JSON.parse(fs.readFileSync(cfg.releases, 'utf8')); } catch (e) {} }
load();
let saving = null;
function save() {
    if (saving || frozen) return;
    saving = setTimeout(() => { saving = null; if (!frozen) fs.writeFile(cfg.releases, JSON.stringify(titles), () => {}); }, 1000);
}
// handover (server.js): the process handing over saves once more and then never, the next one reads it again
function freeze() {
    clearTimeout(saving);
    saving = null;
    fs.writeFileSync(cfg.releases, JSON.stringify(titles));
    frozen = true;
}

const titleKey = (tmdb, kind) => (kind === 'movie' ? 'm' : 't') + tmdb;

// hash -> { title (key), name, sent: Set of "<file>:<segment>", seconds }: what this process saw played
const seen = new Map();

// a request for one of the torrent's files named its title (the master's tmdb/kind, or a segment's path)
function watching(hash, tmdb, kind, name) {
    if (!tmdb) return;
    hash = hash.toLowerCase();
    let s = seen.get(hash);
    if (!s) seen.set(hash, s = { sent: new Set(), seconds: 0 });
    s.title = titleKey(tmdb, kind);
    if (name) s.name = name;
}

function mark(title, hash, field, why, name) {
    const t = titles[title] = titles[title] || {}, r = t[hash] = t[hash] || {};
    r[field] = Date.now();
    if (why) r.why = why;
    if (name && !r.title) r.title = name;
    save();
}

// a segment of <seconds> sent to a player, which waited `waited` ms for it. One the player waited half its length
// or more for starts the count again: PLAYED_S must come without such a wait (the release kept up). Before 2026-11-28 a crawl counted too: Desperate Housewives
// S3E20's 98dbecc5 (5-6 peers, 0.5-1 MB/s for 8 Mbit/s, segments in 4-49 s) was reported too slow at 08:58:10 UTC,
// crawled on to 120 s, "played", and was offered first again
function sent(hash, file, segment, seconds, waited) {
    const s = seen.get(hash.toLowerCase());
    if (!s || !s.title || s.done || s.sent.has(file + ':' + segment)) return;
    if (waited > seconds * 500) { s.seconds = 0; return; }
    s.sent.add(file + ':' + segment);
    s.seconds += seconds;
    if (s.seconds < PLAYED_S) return;
    s.done = true;
    mark(s.title, hash.toLowerCase(), 'ok', null, s.name);
    console.log(`${hash.slice(0, 8)} played ${Math.round(s.seconds)} s of ${s.title}: offered first from now on`);
}

// Did the player freeze? A segment asked for at t0 was sent now (served), or the player gave up on it. Its buffer is
// guessed: each segment sent adds its length (up to BUFFER_S), the time spent waiting takes away. Below nothing, the
// picture stood still. FROZEN_S of that within FROZEN_MS is a release that can't keep up. Only segments asked for
// one after another count: a start or a seek waits on a cold torrent however good it is, and warm-ups don't come
// through here. Replayed on the month's log (2026-11-20 to 12-20): 98dbecc5 on 11-27 and 363e31e3 on 12-05, no other
const BUFFER_S = 30, FROZEN_S = 20, FROZEN_MS = 5 * 60e3, SEEK = 40, APART_MS = 15 * 60e3;
function paced(hash, file, segment, seconds, t0, served, who = '') {
    const s = seen.get(hash.toLowerCase()), now = Date.now();
    if (!s || !s.title) return;
    // (each player's own: two at different places of one file looked like one that kept seeking)
    const paces = s.paces || (s.paces = {});
    let p = paces[who];
    if (!p || p.file !== file || segment < p.last || segment - p.last > SEEK || t0 - p.end > APART_MS)
        p = paces[who] = { file, first: segment, last: segment, end: now, buffer: 0, frozen: [], clean: 0 };
    const waited = Math.max(0, now - Math.max(t0, p.end)) / 1000;
    p.end = now;
    if (segment === p.first) { if (served) p.buffer = seconds; return; }   // the start itself, and its retries
    const again = served && segment === p.last;   // sent before (a retry's answer, a second read)
    p.buffer -= waited;
    if (p.buffer < 0) { p.frozen.push({ at: now, s: -p.buffer }); p.buffer = 0; p.clean = 0; }
    if (served && !again) { p.last = segment; p.buffer = Math.min(BUFFER_S, p.buffer + seconds); p.clean += seconds; }
    p.frozen = p.frozen.filter(f => now - f.at < FROZEN_MS);
    const total = p.frozen.reduce((x, f) => x + f.s, 0);
    if (total >= FROZEN_S) {
        p.frozen = [];
        console.log(`${hash.slice(0, 8)} froze the player for ${Math.round(total)} s within 5 min`);
        failed(hash, 'slow', null, s.name);
    } else if (p.clean >= CLEAN_S) {
        p.clean = 0;
        for (const t of Object.values(titles)) { const r = t[hash.toLowerCase()]; if (r && r.slow) { delete r.slow; delete r.slowAt; save(); } }
    }
}

// the languages of its audio tracks, once one of its files was opened (media.js audioLangs, for pick.js speaks): the names
// say it only sometimes. Of all its files opened: an extra in a pack may have less
function heard(tmdb, kind, hash, langs) {
    if (!tmdb || !langs || !langs.length) return;
    const key = titleKey(tmdb, kind), t = titles[key] = titles[key] || {}, h = hash.toLowerCase(), r = t[h] = t[h] || {};
    const all = [...new Set((r.audio || []).concat(langs))];
    if (r.audio && r.audio.length === all.length) return;
    r.audio = all;
    save();
}

// title: { tmdb, kind } when the caller knows it (a player's report), else the title this hash was seen with
function failed(hash, why, title, name) {
    hash = hash.toLowerCase();
    const s = seen.get(hash), key = title && title.tmdb ? titleKey(title.tmdb, title.kind) : s && s.title;
    if (!key) return false;
    mark(key, hash, 'fail', why, name || s && s.name);
    let keep = failKeep(why);
    if (why === 'slow') {
        // one viewing counts once: the server's own count and the player's report are the same stall
        const r = titles[key][hash];
        if (!r.slow || Date.now() - r.slowAt > SLOW_KEEP_MS[0]) r.slow = (r.slow || 0) + 1;
        r.slowAt = Date.now();
        keep = slowKeep(r.slow);
    }
    if (s) s.done = false, s.seconds = 0, s.sent.clear();
    console.log(`${hash.slice(0, 8)} failed (${why}) for ${key}: not offered ${keep === Infinity ? 'again' : `for ${keep / HOUR} h`}`);
    return true;
}

// another film than this title, by its video's length (pick.js sameFilm): never offered for this title again
function wrong(tmdb, kind, hash, why, name) {
    const key = titleKey(tmdb, kind);
    mark(key, hash.toLowerCase(), 'wrong', why, name);
    console.log(`${hash.slice(0, 8)} is not ${key} (${why}): not offered for it again`);
}

// a pack without one of its episodes, by its file names (warm.js, desktop/play.js): never offered for that one again.
// Desperate Housewives' S04 SiGMA pack 363e31e3 has no S4E14 and was offered first for it (2026-12-29)
function lacks(tmdb, hash, season, episode, name) {
    const key = titleKey(tmdb, 'tv'), t = titles[key] = titles[key] || {}, h = hash.toLowerCase(), r = t[h] = t[h] || {}, ep = `${+season}x${+episode}`;
    if (name && !r.title) r.title = name;
    if ((r.lacks = r.lacks || []).includes(ep)) return;
    r.lacks.push(ep);
    save();
    console.log(`${h.slice(0, 8)} has no S${+season}E${+episode} of ${key}: not offered for it again`);
}

// { played: Set, failed: Set, wrong: Set } of hashes: played for this title, failed for any within its reason's
// FAIL_KEEP_MS; whichever happened last counts.
// wrong: another film for this title. failedNames / wrongNames: those release names through nameKey, for a
// release whose hash isn't known (pick.js). lacking / lackingNames: without the episode asked for (target).
// audio: Map hash -> languages (heard)
function of(tmdb, kind, nameKey, target) {
    const last = {}, now = Date.now(), audio = new Map();   // hash -> { ok, fail, why, title } latest across titles
    for (const t of Object.values(titles)) for (const [h, r] of Object.entries(t)) {
        const l = last[h] = last[h] || { ok: 0, fail: 0 };
        l.ok = Math.max(l.ok, r.ok || 0);
        if ((r.fail || 0) > l.fail) l.fail = r.fail, l.why = r.why;
        if (r.title) l.title = r.title;
        if ((r.slowAt || 0) > (l.slowAt || 0)) l.slowAt = r.slowAt, l.slow = r.slow;
        if (r.audio) audio.set(h, [...new Set((audio.get(h) || []).concat(r.audio))]);
    }
    const played = new Set(), bad = new Set(), names = new Set(), why = new Map();
    for (const [h, l] of Object.entries(last)) {
        const slow = l.slow && now - l.slowAt < slowKeep(l.slow);
        if (!slow && !(l.fail > l.ok && now - l.fail < failKeep(l.why))) continue;
        bad.add(h); why.set(h, slow ? 'slow' : l.why); if (l.title && nameKey) names.add(nameKey(l.title));
    }
    const wrongs = new Set(), wrongNames = new Set(), lacking = new Set(), lackingNames = new Set(), ep = target && `${target.season}x${target.episode}`;
    for (const [h, r] of Object.entries(titles[titleKey(tmdb, kind)] || {})) {
        if (ep && r.lacks && r.lacks.includes(ep)) { lacking.add(h); if (r.title && nameKey) lackingNames.add(nameKey(r.title)); }
        if ((r.wrong || 0) > (r.ok || 0)) { wrongs.add(h); if (r.title && nameKey) wrongNames.add(nameKey(r.title)); }
        else if ((r.ok || 0) > last[h].fail && !last[h].slow) played.add(h);
    }
    return { played, failed: bad, failedWhy: why, failedNames: names, wrong: wrongs, wrongNames, lacking, lackingNames, audio };
}

// when the release last played for any title (0: never). swarm.js: one that played after it was seen dead isn't
// dead (23609c03, Desperate Housewives S2 720p, was called dead at 07:32:59 on 2026-10-27, played 120 s ten
// seconds later, and stayed hidden as dead, so S2E12 had nothing left to play)
function lastPlayed(hash) {
    let ok = 0;
    for (const t of Object.values(titles)) if (t[hash]) ok = Math.max(ok, t[hash].ok || 0);
    return ok;
}

// the title this process last saw the torrent opened for: { tmdb, kind }, or null
function titleOf(hash) {
    const s = seen.get(hash.toLowerCase());
    return s && s.title ? { tmdb: s.title.slice(1), kind: s.title[0] === 'm' ? 'movie' : 'tv' } : null;
}

module.exports = { titleOf, heard, watching, sent, paced, failed, wrong, lacks, of, lastPlayed, freeze, reload: load };
