// Which release to play, decided here for every device, the TV included (README "Picking a release"):
//   GET /gst/pick?tmdb=<id>&kind=movie|tv[&season=&episode=][&lang=ja]
//   -> { audio, choices: [{ res, label, releases: [best first] }] best resolution first, found, took }, and
//      notOut: YYYY-MM-DD (or 'soon') for a film not out at home yet (no choices then), none: 'cinema' | 'none' when every
//      indexer answered and there is nothing to play (the film is in cinemas only | anything else)
// It searches Jackett the way Lampa's own parser does, keeps real seeders and drops dead releases (swarm.js),
// ranks with the browser's own rules (desktop/pick.js, run here unchanged), leaves out releases that failed
// for this title and puts the ones that played first (releases.js). The device then chooses the resolution
// for its screen and connection, and skips video it can't decode (desktop/play.js).
//   GET /gst/link?u=<Jackett .torrent link without its key>: that link, fetched with the key (TorrServer
//   fetches it), so the releases handed out never carry Jackett's key
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const cfg = require('./config');
const swarms = require('./swarm');
const releases = require('./releases');

// desktop/pick.js: next to this file on the home server (lampa-setup.ps1 copies it in), else the repo's
const RULES = [path.join(__dirname, 'desktop-pick.js'), path.join(__dirname, '..', '..', 'desktop', 'pick.js')].find(f => fs.existsSync(f));
const box = { window: {} };
vm.runInNewContext(fs.readFileSync(RULES, 'utf8'), box, { filename: RULES });
const rules = box.window.rubyPick;

const TMDB_KEEP_MS = 6 * 3600e3, SEARCH_KEEP_MS = 10 * 60000, SEARCH_MS = 30000, PER_RES = 10;
// Each indexer is searched on its own: a search takes the answers that came within INDEXER_WAIT_MS and leaves a slow
// indexer running (at most INDEXER_MS) for the next ask. Jackett's "all" answers only once its slowest indexer has:
// on 2026-12-20 LimeTorrents took 26.2 and 35.1 s and the other six 0-4.4 s, so Play's pick gave up after 30 s, the
// browser searched again itself, and Desperate Housewives S4E10 started about a minute after the press. Searches took
// up to 5.7 s in all on the good days before (2026-12-15 to 18, Jackett's log).
const INDEXER_WAIT_MS = 6000, INDEXER_MS = 60000;
// link-only releases' hashes: Jackett answers in 0.2-0.8 s each (85 at once for Matchbox, 2026-10-20); the
// pick waits at most HASH_WAIT_MS for them, the rest are cached for the next pick
const HASH_WAIT_MS = 2500, HASH_AT_ONCE = 16, HASH_KEEP = 20000;

function cached(map, key, keepMs, make) {
    const c = map.get(key);
    if (c && Date.now() - c.at < keepMs) return c.p;
    const p = make();
    map.set(key, { at: Date.now(), p });
    p.catch(() => map.delete(key));
    return p;
}

async function json(url, ms) {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${r.status}`), { status: 502 });
    return r.json();
}

// the title as Lampa's title page has it (names, dates, runtimes, seasons, genres), and its other names (rules.names)
const titles = new Map();
function details(kind, tmdb) {
    return cached(titles, kind + tmdb, TMDB_KEEP_MS, () =>
        json(`https://api.themoviedb.org/3/${kind}/${tmdb}?api_key=${cfg.tmdbKey}&language=en` +
            '&append_to_response=alternative_titles' + (kind === 'movie' ? ',release_dates' : ''), 10000));
}

// The day a film can first be watched at home anywhere (TMDB's digital, physical or TV release dates), when TMDB
// knows one, as YYYY-MM-DD. Before it, every "WEB-DL" or "BluRay" of its name and year is another film: all 13
// releases of "The Odyssey 2026" were The Asylum's 86-min film on 2026-10-21 (ffprobe on ruby), while Nolan's
// comes out digitally on 2026-11-17 (US). HOME_EARLY_DAYS: releases leak a few days before the date.
const HOME = [4, 5, 6], HOME_EARLY_DAYS = 7;
function atHome(movie) {
    const days = [];
    for (const c of (movie.release_dates && movie.release_dates.results) || [])
        for (const r of c.release_dates || []) if (HOME.includes(r.type) && r.release_date) days.push(r.release_date.slice(0, 10));
    return days.sort()[0] || '';
}
// '' when it may be out at home, else the day it comes out, or 'soon' when TMDB has no home date yet and the film
// hasn't come out anywhere (its first release of any kind is still ahead)
function notOut(movie) {
    const day = atHome(movie);
    if (day) return Date.parse(day) - HOME_EARLY_DAYS * 86400e3 > Date.now() ? day : '';
    const first = [movie.release_date || ''];
    for (const c of (movie.release_dates && movie.release_dates.results) || [])
        for (const r of c.release_dates || []) if (r.release_date) first.push(r.release_date.slice(0, 10));
    const known = first.filter(Boolean).sort()[0];
    return known && Date.parse(known) > Date.now() ? 'soon' : '';
}

// In cinemas only: out since CINEMA_DAYS at most and TMDB has no home date for it (an old film without one is just
// missing the date)
const CINEMA_DAYS = 120;
function inCinemas(movie) {
    const out = Date.parse(movie.release_date || '');
    return !atHome(movie) && out <= Date.now() && Date.now() - out < CINEMA_DAYS * 86400e3;
}

// Titles and episodes whose last search found nothing to play, for NOTHING_MS (a release can turn up any time): the
// Play buttons of every device say so at once (desktop/play.js later) instead of failing after a click. 7 of the new
// films someone went through on 2026-12-24 had a normal Play and nothing behind it.
const NOTHING_MS = 3600e3, nothing = new Map();
function nothingKey(q) {
    return [q.get('kind') === 'tv' ? `tv S${q.get('season')}E${q.get('episode')}` : 'movie', q.get('tmdb'), q.get('lang') || ''].join('|');
}

// GET /gst/home?tmdb=<id>[&kind=tv&season=&episode=][&lang=ja]: { notOut, none } for Play on the title page and the
// billboard, from what is known already. Only a film that looks like cinemas only is searched for here, once an hour
async function home(q) {
    const tmdb = q.get('tmdb') || '', film = q.get('kind') !== 'tv';
    if (!/^\d+$/.test(tmdb)) throw Object.assign(new Error('tmdb=<id> needed'), { status: 400 });
    const movie = film ? await details('movie', tmdb) : null, later = film ? notOut(movie) : '';
    if (later) return { notOut: later, none: '' };
    const k = nothing.get(nothingKey(q));
    if (k && Date.now() - k.at < NOTHING_MS) return { notOut: '', none: k.none };
    if (!film || !inCinemas(movie)) return { notOut: '', none: '' };
    const ask = new URLSearchParams(q);
    ask.set('kind', 'movie');
    return { notOut: '', none: (await pick(ask)).none || '' };
}

function jackettKey() {
    if (cfg.jackettKey) return cfg.jackettKey;
    try { return JSON.parse(fs.readFileSync(cfg.jackettConfig, 'utf8').replace(/^﻿/, '')).APIKey || ''; } catch (e) { return ''; }
}

// Jackett's configured indexers (["all"], its combined search, when it can't list them)
const lists = new Map();
function indexers(key) {
    return cached(lists, 'configured', SEARCH_KEEP_MS, async () => {
        const r = await fetch(`${cfg.jackett}/api/v2.0/indexers/all/results/torznab/api?apikey=${encodeURIComponent(key)}&t=indexers&configured=true`,
            { signal: AbortSignal.timeout(5000) });
        const ids = [...(await r.text()).matchAll(/<indexer\s[^>]*?\bid="([^"]+)"/g)].map(m => m[1]);
        if (!ids.length) throw new Error(`Jackett listed no indexers (${r.status})`);
        return ids;
    }).catch(e => { console.error('indexers:', e.message); return ['all']; });
}

// One search over every indexer (INDEXER_WAIT_MS above), for each of the queries (the names a title goes by) ->
// { results, late: [indexers not heard from yet], rest(): Promise of the results with those too, complete(): every one
// answered }. Waits on while nothing at all was found. An indexer that fails only leaves its own results out; all of them
// failing is an error. The results are shared: copy before changing.
const searches = new Map();
async function jackettSearch(queries, cat) {
    const key = jackettKey();
    if (!key) throw Object.assign(new Error('no Jackett key (JACKETT_KEY or JACKETT_CONFIG)'), { status: 503 });
    const ids = await indexers(key), answers = new Map(), errors = [];
    const wanted = queries.flatMap(query => ids.map(id => ({ id, query, k: [id, query, cat].join('|') })));
    let until = 0;
    const asks = wanted.map(({ id, query, k }) => {
        const p = cached(searches, k, SEARCH_KEEP_MS, async () => {
            const t0 = Date.now();
            const j = await json(`${cfg.jackett}/api/v2.0/indexers/${encodeURIComponent(id)}/results?apikey=${encodeURIComponent(key)}` +
                `&Query=${encodeURIComponent(query)}${cat ? '&Category[]=' + encodeURIComponent(cat) : ''}`, INDEXER_MS);
            const took = Date.now() - t0, list = j.Results || [];
            // a site that is down is an empty answer with Status 1 (2: it answered; Jackett's ManualSearchResult)
            list.failed = (j.Indexers || []).some(x => x.Status === 1);
            if (took > INDEXER_WAIT_MS) console.log(`indexer ${id}: ${list.length} results for "${query}" in ${(took / 1000).toFixed(1)} s`);
            return list;
        });
        until = Math.max(until, searches.get(k).at + INDEXER_WAIT_MS);
        return p.then(r => { answers.set(k, r); return r.length; },
            e => { answers.set(k, []); errors.push(e); console.error(`indexer ${id}: ${e.message}`); return 0; });
    });
    // (a torrent found under two of the names is one result)
    const results = () => {
        const seen = new Set();
        return wanted.flatMap(w => answers.get(w.k) || []).filter(r => {
            const same = [r.Tracker, r.Title, r.Size, r.InfoHash || r.Guid || r.Link || ''].join('|');
            return queries.length < 2 || !seen.has(same) && seen.add(same);
        });
    };
    const all = Promise.all(asks);
    let timer;
    await Promise.race([all, new Promise(go => { timer = setTimeout(go, Math.max(0, until - Date.now())); })]);
    clearTimeout(timer);
    if (!results().length) await Promise.race([all, new Promise(go => asks.forEach(p => p.then(n => { if (n) go(); })))]);
    if (errors.length === wanted.length) throw Object.assign(new Error(`Jackett: ${errors[0].message}`), { status: 502 });
    return { results: results(), late: [...new Set(wanted.filter(w => !answers.has(w.k)).map(w => w.id))], rest: () => all.then(results),
        complete: () => !errors.length && wanted.every(w => answers.has(w.k) && !answers.get(w.k).failed) };
}

// Films or TV, plus anime, under every name the title goes by (rules.queries). Until 2026-12-31 the original title alone,
// as Lampa's own search does (app.min.js jackett(), parse_lang "df"): for 映画 聲の形 that found one 1080p release that fit,
// Crunchyroll's in five languages without English, and it was downloaded in German
const ANIME_LANGUAGES = ['ja', 'zh'];
function search(movie, kind) {
    const anime = ANIME_LANGUAGES.includes(movie.original_language) && (movie.genres || []).some(g => g.id === 16);
    // (an array of this realm's: the rules run in a vm)
    return jackettSearch([...rules.queries(movie)], (kind === 'tv' && movie.number_of_seasons > 0 ? '5000' : '2000') + (anime ? ',5070' : ''));
}

// a Jackett download link fetched with the key: the .torrent file, or (LimeTorrents, TorrentGalaxyClone) a
// redirect to the release's magnet
function jackettGet(u, key) {
    return fetch(u + (u.includes('?') ? '&' : '?') + 'jackett_apikey=' + encodeURIComponent(key), { redirect: 'manual', signal: AbortSignal.timeout(SEARCH_MS) });
}
const withoutKey = l => l.replace(/([?&])jackett_apikey=[^&]*&?/, '$1').replace(/[?&]$/, '');

// the info-hash of a .torrent file: sha1 of its bencoded info dictionary, as it is in the file
function infoHash(b) {
    let i = 0;
    const skip = () => {   // past one bencoded value
        const c = b[i];
        if (c === 0x69) { i = b.indexOf(0x65, i) + 1; return; }                 // i<n>e
        if (c === 0x6c || c === 0x64) { i++; while (b[i] !== 0x65) { if (i >= b.length) throw new Error('cut'); skip(); } i++; return; }
        const colon = b.indexOf(0x3a, i), n = +b.slice(i, colon).toString();    // <n>:<bytes>
        if (colon < 0 || !(n >= 0)) throw new Error('not bencode');
        i = colon + 1 + n;
    };
    if (b[i++] !== 0x64) return '';
    while (i < b.length && b[i] !== 0x65) {
        const colon = b.indexOf(0x3a, i), n = +b.slice(i, colon).toString(), name = b.slice(colon + 1, colon + 1 + n).toString();
        i = colon + 1 + n;
        const start = i;
        skip();
        if (name === 'info') return crypto.createHash('sha1').update(b.slice(start, i)).digest('hex');
    }
    return '';
}

// Releases with only a .torrent link (LimeTorrents, TorrentGalaxyClone) have no hash in Jackett's results, so
// the trackers couldn't be asked about them and a failed one was never matched: on 2026-10-20 LimeTorrents'
// "Matchbox The Movie 2026 1080p WEB DL HEVC x265 5 1 BONE" (3079 seeders, b317b439, which the trackers say
// has 4) failed with no peers and was offered first again, and its twin by name was another torrent (d9576d60).
// Fetched through Jackett once per link (keyless) and kept; sets r.InfoHash. -> how many it found in time
const linkHashes = new Map();   // keyless link -> hash ('' when the answer had none)
let hashing = 0;
const hashQueue = [];
function linkHash(link, key) {
    const k = withoutKey(link);
    if (linkHashes.has(k)) return linkHashes.get(k);
    const p = new Promise(go => { hashing < HASH_AT_ONCE ? (hashing++, go()) : hashQueue.push(go); }).then(async () => {
        const r = await jackettGet(k, key);
        const loc = r.headers.get('location') || '';
        if (loc) return ((/btih:([0-9a-f]{40})/i.exec(loc) || [])[1] || '').toLowerCase();
        if (!r.ok) throw new Error(`Jackett answered ${r.status}`);
        return infoHash(Buffer.from(await r.arrayBuffer()));
    }).finally(() => { const next = hashQueue.shift(); next ? next() : hashing--; });
    linkHashes.set(k, p);
    p.then(h => { linkHashes.set(k, Promise.resolve(h)); if (linkHashes.size > HASH_KEEP) linkHashes.delete(linkHashes.keys().next().value); },
        e => { linkHashes.delete(k); console.error(`link hash: ${e.message}`); });
    return p;
}
// Only links of releases Play could start: rules.ranked over them with the seeders set aside (the real count comes
// from the trackers, through the hash or a twin). Every link was fetched until 2026-10-26: 830 of Desperate
// Housewives' 911 results were LimeTorrents links, 16 fetched at once, and LimeTorrents refused bursts of them
// (Jackett's "Download selectors didn't match", 486 in the minute of 16:58), Play's own release among them.
function couldPlay(todo, movie, target) {
    const keep = new Set(), copies = todo.map(r => Object.assign({}, r, { Seeders: 1e9, of: r }));
    for (const audio of rules.anime(movie) ? ['en', 'ja'] : [null]) {
        const g = rules.ranked(copies, movie, target, audio);
        for (const res in g) for (const c of g[res]) keep.add(c.of);
    }
    return todo.filter(r => keep.has(r));
}
async function resolveLinks(found, movie, target) {
    // only our Jackett's links: the key is added to them
    const key = jackettKey(), todo = couldPlay(found.filter(r => r.Link && r.Link.startsWith(cfg.jackett + '/') && !rules.hashOf(r)), movie, target);
    let got = 0;
    await Promise.race([
        Promise.all(todo.map(r => linkHash(r.Link, key).then(h => { if (h) r.InfoHash = h, got++; }, () => {}))),
        new Promise(go => setTimeout(go, HASH_WAIT_MS))]);
    return { asked: todo.length, got };
}

// a Jackett download link without its key: TorrServer (on this machine) fetches it through link() below
function keyless(l) {
    return l && /[?&]jackett_apikey=/.test(l) ? `http://127.0.0.1:${cfg.port}/gst/link?u=${encodeURIComponent(withoutKey(l))}` : l;
}

// a release as a browser gets it: what Lampa's torrent flow and the lists read, and no Jackett key
const FIELDS = ['Title', 'Tracker', 'Size', 'Seeders', 'Peers', 'PublishDate', 'MagnetUri', 'InfoHash'];
function handOut(r, played) {
    const out = {};
    for (const f of FIELDS) if (r[f] != null) out[f] = r[f];
    if (r.Link) out.Link = keyless(r.Link);
    if (played) out.played = true;
    return out;
}

async function pick(q) {
    const t0 = Date.now(), kind = q.get('kind') === 'movie' ? 'movie' : 'tv', tmdb = q.get('tmdb') || '';
    if (!/^\d+$/.test(tmdb)) throw Object.assign(new Error('tmdb=<id> needed'), { status: 400 });
    const target = kind === 'tv' ? { season: +q.get('season') || 1, episode: +q.get('episode') || 1 } : null;
    const movie = await details(kind, tmdb);
    // not out yet: nothing found under its name is it (play.js says when it comes out)
    const later = kind === 'movie' ? notOut(movie) : '';
    if (later) {
        console.log(`pick movie ${tmdb}: not out at home until ${later}`);
        return { audio: null, choices: [], found: 0, notOut: later, took: Date.now() - t0 };
    }
    const s = await search(movie, kind), from = list => choose(list, { t0, kind, tmdb, target, movie, lang: q.get('lang') });
    if (s.late.length) console.log(`pick ${kind} ${tmdb}: without ${s.late.join(', ')} (no answer yet)`);
    let p = await from(s.results);
    // nothing to play in the answers so far: the late indexers may have it
    if (!p.choices.length && s.late.length) p = await from(await s.rest());
    const k = nothingKey(q);
    nothing.delete(k);
    if (!p.choices.length && s.complete()) {
        p.none = kind === 'movie' && inCinemas(movie) ? 'cinema' : 'none';
        nothing.set(k, { at: Date.now(), none: p.none });
    }
    return p;
}

// the pick from these search results
async function choose(results, { t0, kind, tmdb, target, movie, lang }) {
    // copies: alive() writes the real seeders into them, and the search stays cached for the next ask
    const found = results.map(r => Object.assign({}, r));
    const searched = Date.now(), links = await resolveLinks(found, movie, target), hashed = Date.now();
    const known = rules.twins(found);
    const alive = rules.alive(found, await swarms.report(known.hashes), known), scraped = Date.now();
    const mem = releases.of(tmdb, kind, rules.key, target), id = r => rules.hashOf(r);
    // a release still without a hash (its link not resolved in time) is matched by name
    // and one seen to be another film of this name (sameFilm) is left out for this title
    // or without the episode asked for (releases.lacks)
    const wrong = r => id(r) ? mem.wrong.has(id(r)) || mem.lacking.has(id(r)) : mem.wrongNames.has(rules.key(r.Title)) || mem.lackingNames.has(rules.key(r.Title));
    const failed = r => id(r) ? mem.failed.has(id(r)) : mem.failedNames.has(rules.key(r.Title));
    const audio = rules.anime(movie) ? (lang === 'ja' ? 'ja' : 'en') : null;
    // its audio, once a file of it was opened (releases.heard): without English or the title's own language it is left out,
    // and anime without the audio asked for comes only when nothing with it is left
    const heard = r => speaks(mem.audio.get(id(r)), audio || 'en', movie), dub = r => heard(r) === 'none';
    const usable = alive.filter(r => !wrong(r) && !failed(r) && !dub(r)), asked = usable.filter(r => !audio || heard(r) !== 'other');
    let best = rules.best(asked, movie, target, audio);
    if (!Object.keys(best.groups).length && asked.length < usable.length) best = rules.best(usable, movie, target, audio);
    // every release left failed once: those again rather than nothing. A release called too slow or dead
    // was so at that moment; Desperate Housewives S2's two 1080p packs had played for the title before one
    // slow minute each, and S2E12 was "no good English copy" on 2026-10-27
    const retry = !Object.keys(best.groups).length;
    if (retry) best = rules.best(alive.filter(r => !wrong(r) && !dub(r)), movie, target, audio);
    // the ones that failed lately, for a player to move up to only once it has measured them keeping up
    // (desktop/upgrade.js): never started with, never switched to after a stall
    // (a swarm's moment: too slow, no peers, dead. Not a fake with no video in it)
    const moment = r => ['slow', 'nopeers', 'dead'].includes(mem.failedWhy.get(id(r)));
    const lately = retry ? { groups: {} } : rules.best(alive.filter(r => !wrong(r) && !dub(r) && failed(r) && moment(r)), movie, target, best.audio);
    // one torrent is listed by several indexers: once is enough (the best-ranked listing)
    const once = list => { const seen = new Set(); return (list || []).filter(r => { const k = id(r) || rules.key(r.Title); return !seen.has(k) && seen.add(k); }); };
    const choices = [2160, 1080, 720].filter(res => best.groups[res] || lately.groups[res]).map(res => {
        const g = once(best.groups[res]), played = g.filter(r => mem.played.has(id(r)));
        return { res, label: rules.LABEL[res], releases: played.concat(g.filter(r => !mem.played.has(id(r)))).slice(0, PER_RES)
            .map(r => handOut(r, mem.played.has(id(r)))), upgrade: once(lately.groups[res]).slice(0, 3).map(r => handOut(r, false)) };
    });
    const took = Date.now() - t0;
    console.log(`pick ${kind} ${tmdb}${target ? ` S${target.season}E${target.episode}` : ''}: ${found.length} found ` +
        `(${links.got}/${links.asked} link-only hashed), ` +
        `${found.length - alive.length} dead, ${alive.length - usable.length} failed, another film or without English before${retry ? ' (offered again: nothing else left)' : ''}, ` +
        choices.map(c => `${c.label} ${c.releases.length}${c.releases.length && c.releases[0].played ? ' (played first)' : ''}${c.upgrade.length ? ` (+${c.upgrade.length} to move up to)` : ''}`).join(', ') + ` in ${(took / 1000).toFixed(1)} s ` +
        `(search ${searched - t0} ms, links ${hashed - searched} ms, trackers ${scraped - hashed} ms)`);
    return { audio: best.audio, choices, found: found.length, took };
}

// Another film of the same name and year: release names can't tell them apart ("The Odyssey 2026 1080p AMZN
// WEB-DL" was The Asylum's 86-min mockbuster, not Nolan's 173-min film, 2026-10-21), the video's length can.
// Called when a film's file is opened (server.js, master.m3u8): a length far from TMDB's runtime is remembered
// for this title (releases.wrong) and refused. -> '' when it may be this film, else why it isn't.
// The margins leave room for other cuts: Kingdom of Heaven's director's cut is 1.35x the theatrical 144 min,
// Apocalypse Now's Final Cut 1.24x. TMDB's runtime is the theatrical one; under 40 min it isn't trusted.
const SHORTER = 0.7, LONGER = 1.5, OFF_MIN = 20;
async function sameFilm(tmdb, kind, hash, seconds, name) {
    if (kind !== 'movie' || !/^\d+$/.test(tmdb || '') || !seconds) return '';
    let movie;
    try { movie = await details('movie', tmdb); } catch (e) { return ''; }
    const want = movie.runtime || 0, got = seconds / 60;
    if (want < 40 || Math.abs(got - want) < OFF_MIN || (got >= want * SHORTER && got <= want * LONGER)) return '';
    const why = `${Math.round(got)} min, ${movie.title} is ${want} min`;
    releases.wrong(tmdb, 'movie', hash, why, name);
    return why;
}

// The title's own language (ISO 639-1; TMDB says cn for Cantonese), '' when TMDB doesn't answer
async function original(tmdb, kind) {
    try { return own(await details(kind === 'movie' ? 'movie' : 'tv', tmdb)); } catch (e) { return ''; }
}
const own = movie => movie.original_language === 'cn' ? 'zh' : movie.original_language || '';

// What a release's audio (media.js audioLangs: ISO 639-1, '' for a track that doesn't say) is worth to someone who asked for
// `want`: 'wanted' it has it, 'unknown' it may, 'other' English or the title's own language instead, 'none' only dubs in
// other languages
function speaks(langs, want, movie) {
    if (!langs || !langs.length) return 'unknown';
    if (langs.includes(want)) return 'wanted';
    if (langs.includes('')) return 'unknown';
    return langs.includes('en') || langs.includes(own(movie)) ? 'other' : 'none';
}
// ... of one title, by its id. 'unknown' when TMDB doesn't answer
async function audioOf(tmdb, kind, langs, want) {
    const language = /^\d+$/.test(tmdb || '') ? await original(tmdb, kind) : '';
    return language ? speaks(langs, want, { original_language: language }) : 'unknown';
}

// TorrServer fetching a .torrent link handed out by pick(): only ever our Jackett, with the key added
// LimeTorrents answers some of many asks at once with a page without the torrent's link (Jackett: "Download
// selectors didn't match", 404 here), and TorrServer's add of that release failed (POST /torrents 400, Lampa's
// error at once): Play's top 1080p for Desperate Housewives S1E1 on 2026-10-26, whose link answered 404 at
// 16:31 and 302 at 16:59. So a failed ask is tried again, 3 times in about 6 s.
const LINK_TRIES = 4, LINK_RETRY_MS = 2000;
async function link(u, res) {
    const key = jackettKey();
    if (!u || !u.startsWith(cfg.jackett + '/') || !key) { res.writeHead(404); return res.end(); }
    let r;
    for (let i = 0; i < LINK_TRIES; i++) {
        if (i) await new Promise(go => setTimeout(go, LINK_RETRY_MS));
        r = await jackettGet(u, key);
        if (r.status < 400) break;
    }
    if (r.status >= 400) console.error(`link: Jackett answered ${r.status} ${LINK_TRIES} times`);
    // some indexers (TorrentGalaxyClone) answer with a redirect to a magnet link, which TorrServer follows
    if (r.status >= 300 && r.status < 400) { res.writeHead(r.status, { Location: r.headers.get('location') }); return res.end(); }
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/x-bittorrent' });
    res.end(Buffer.from(await r.arrayBuffer()));
}

// Lampa's own Jackett search (its parser, the manual torrent list) comes here instead of to Jackett (Caddy routes
// /jackett/api/ here): the key is added here and taken out of the answer, where every download link carries
// it, so browsers never hold it (asked for 2026-10-20: it was in every browser's settings and in search URLs).
// "all" is the pick's own search (jackettSearch), so a browser falling back after a failed pick shares its answers.
// The answer is kept SEARCH_KEEP_MS per query, also when the browser stopped waiting: Lampa gives a search 15 s
// (its parse_timeout) and this Jackett takes 20-30 s, so "Desperate Housewives" came back empty four times in a
// row on an iPhone (2026-11-09 21:03-21:05 UTC, 499 after 15.0 s each); now the second try gets the first's answer.
const lampaSearches = new Map();
async function lampaSearch(path, query, res) {
    const key = jackettKey();
    if (!key || !/^\/api\/v2\.0\/indexers\/[\w:.-]+\/results$/.test(path)) { res.writeHead(404); return res.end(); }
    const q = new URLSearchParams(query);
    q.delete('apikey');
    q.sort();
    const asked = path + '?' + q;
    const clean = j => {
        if (Array.isArray(j.Results)) j.Results = j.Results.map(x => x.Link ? Object.assign({}, x, { Link: keyless(x.Link) }) : x);
        return JSON.stringify(j).split(key).join('hidden');
    };
    let a;
    try {
        if (path.includes('/indexers/all/')) a = clean({ Results: (await jackettSearch([q.get('Query') || ''], q.getAll('Category[]').join(','))).results });
        else a = await cached(lampaSearches, asked, SEARCH_KEEP_MS, async () => {
            q.set('apikey', key);
            const r = await fetch(`${cfg.jackett}${path}?${q}`, { signal: AbortSignal.timeout(SEARCH_MS * 2) });
            const j = JSON.parse(await r.text());
            if (!r.ok) throw new Error(`Jackett answered ${r.status}`);
            return clean(j);
        });
    } catch (e) { res.writeHead(502); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(a);
}

module.exports = { configured: () => !!jackettKey(), pick, home, link, lampaSearch, sameFilm, original, audioOf, rules, json };
