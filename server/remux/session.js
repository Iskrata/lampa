// One playing torrent file: segments are produced by one ffmpeg run at a time per viewer, from the segment the
// player asks for. A request for a segment that is already written is served from disk; one just ahead of a run
// waits for it; anything else (a seek) restarts the viewer's run there. ffmpeg is held back (by not reading its
// output) once it is AHEAD segments past the player, so a paused film doesn't download to the end, or
// past a subtitle segment the player waits for, whichever is further.
//
// Two devices at different places of one film have a run each (README "Two devices on one film"), into the one folder:
// what one made serves the other, and where they meet they share a run. Until 2026-12-25 there was one run, and the
// second device took it: the first waited for a segment nobody made any more until WAIT_MS had passed.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Splitter } = require('./mp4');
const { ffmpegArgs, seekTime, subFiles, SUB_LANGS } = require('./media');
const sidecar = require('./sidecar');
const opensubs = require('./opensubs');
const translate = require('./translate');
const swarm = require('./swarm');
const { tidy, single, rewrap } = require('./tidy');
const { OwnLines } = require('./ownlines');
const cfg = require('./config');

// How far ahead of the player: AHEAD segments always, and the rest of the file (up to FAR_BYTES, about an episode or
// most of a film) while the disk keeps FAR_FREE and no player of another torrent waits for data. Asked for by the
// user, 2026-12-20: a thin torrent is faster than the video at times and slower at others (363e31e3, Desperate
// Housewives S04, 0.2 to 9 MB/s for ~1 needed), so what it sends in the good minutes carries it over the bad ones.
// As much stays behind the player (BEHIND segments always), so a skip back is served from disk: on 2026-12-22 Safari asked
// for a segment 53 back, deleted by then, and gave up after 9.5 s of a new run
const FAR_BYTES = 8e9, FAR_FREE = 25e9, FAR_CHECK_MS = 5000;
const AHEAD = 30, BEHIND = 40, WAIT_MS = 90000, JUMP = 6, SLACK_S = 0.05;
// ffmpeg runs per file: more than there are places it is watched at, or they take each other's (four players with 3 runs:
// 83 starts in 34 s, 2026-12-25); a run copies the video and encodes only the sound. A run whose own viewer has NEAR
// segments ahead gives way while another viewer of the file waits for the torrent. A viewer not heard of for GONE_MS
// doesn't count any more (server.js IDLE_DROP_MS), nor after ELSE_MS for whose the written start is (started)
const RUNS = 6, NEAR = 15, GONE_MS = 2 * 3600e3, ELSE_MS = 10 * 60e3;
// these ask for segments too without watching: /gst/warm (`now`: a player waits for that start) and the next episode
// (prefetch)
const HELPERS = ['warm', 'now', 'next'];
// Handover (README "Restarts"): a process handing over to the next one (a deploy) keeps its ffmpeg runs going
// up to DRAIN_AHEAD segments past the last request (about 5 min), into the folder both processes share. Each
// running ffmpeg says so in `producer.json` every BEAT_MS; the other process serves those segments from disk
// instead of reading the torrent again with a run of its own, until the file is older than BEAT_STALE_MS.
const DRAIN_AHEAD = 75, BEAT_MS = 1000, BEAT_STALE_MS = 4000;
// A subtitle segment waits at most this long for the torrent's subtitle files (sidecar.js): Safari gives up on one
// after about 6 s and, after two, loads nothing more, video too. S3E6 (2026-11-07 18:08 UTC): its .srt took 49 s
// from a swarm of 1 peer, sub0-0.vtt went unanswered six times and the video stalled on segments it had on disk.
const SIDECAR_WAIT_MS = 4000;
// A download's lines aren't given out before they are lined up with the video (unplaced): a segment waits for that up to
// SIDECAR_WAIT_MS, looked at every HOLD_STEP_MS, then it is answered with none, which isn't kept (subtitle). All of them
// wait, for HOLD_MS in a row (again HOLD_AGAIN_MS later): Safari never asks again for one it got empty, and asks for the
// next at once, so with a limit of 20 s it ran minutes ahead through empty ones. It asks for one at a time, each 4 s of film
// or more, so the waiting keeps step with the picture; the video doesn't wait with them (WebKit, macOS 27.3, 2027-01-01)
const HOLD_MS = 120e3, HOLD_STEP_MS = 250, HOLD_AGAIN_MS = 30e3;
// A track of the file with fewer lines than this is signs, or the scenes in one language: nothing to line others up with
const FEW = 60;
// How many more of the file's lines before a download is lined up by timing again: the first time at FIRST, every 4 more
// until it fits, every 10 more until 40, every 40 after that. The more tries, the more chances for a download that isn't this
// video, so the first fit needs a score of FIRST_SCORE (opensubs.js gives 12). Measured 2027-01-01 on 12 real pairs of English
// and Bulgarian or Russian lines, 87 places to start from: 83 fit within 62 lines, half of them by 26, none wrong, and 2 of 348
// downloads for something else fitted; with 12: 85, half by 22, 1 wrong, and 3
const FIRST = 10, FIRST_SCORE = 14;
const more = (last, done) => (!done ? 4 : last < 40 ? 10 : 40);
function lineUp(cues, ref, done) {
    const a = opensubs.alignTiming(cues, ref);
    return done || a.score >= FIRST_SCORE || ref.length >= opensubs.MIN_REF ? a : Object.assign(a, { cues: null });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
// a subtitle segment of a translated track waits at most this long for its lines (Safari gives a subtitle request
// 10 s); the lines past the player are translated every PUMP_MS as ffmpeg writes the English
// (URGENT: lines per call while a player waits)
const TRANSLATE_WAIT_MS = 6000, PUMP_MS = 3000, URGENT = 12, SOON_S = 60;
// OpenSubtitles downloads in one language found not to be this video before giving up (nextPick)
const MISFITS = 2;
// An English download lined up with the file's lines in another language (fit) that scores less than this per line is
// timed loosely, and others are looked at. Desperate Housewives S4E15 against 678 Russian lines, 2026-12-31: ION10's
// WEBRip 0.07 (one line in six over 1 s off), BNVST's DVDRip 0.52 (none; nine in ten within 0.2 s)
const LOOSE = 0.2;
// torrents whose files carry TV captions (ALL CAPS): the next episode fetches better subtitles right away
const shouty = new Set();
// how often the player's place is written down at most (place)
const PLACE_MS = 5000;
const SUB_KEPT_MS = 10 * 60e3;   // the page's subtitle and the players' places, across a restart (constructor)

// dir -> the Session using it: a folder in use is never cut down or deleted (shelf.js; 2026-11-04 21:00: S3E4 reopened
// 2 s after /gst/remove, its segments went missing and every request got 500 ENOENT)
const live = new Map();

// where a run from segment n writes the file's subtitles: names no other live run is writing to
function runFiles(m, dir, n) {
    const s = live.get(dir), busy = s ? s.runs.flatMap(r => r.live() ? r.job.subFiles : []) : [];
    return ['', 'b', 'c', 'd', 'e', 'f'].map(x => subFiles(m, dir, n + x)).find(names => !names.some(f => f && busy.includes(f)));
}

// One ffmpeg at a time writing segments into a session's folder, for the viewers that go by it. The parts of the
// session its code names (start, fragment and write are what cutting() hashes: their text can't change) are passed on.
class Run {
    constructor(s) {
        this.s = s;
        this.m = s.m;
        this.dir = s.dir;
        this.job = null;
        this.subWant = 0;   // ffmpeg may run until this segment for a subtitle request (flow)
    }
    get closed() { return this.s.closed; }
    get delay() { return this.s.delay; }
    set delay(x) { this.s.delay = x; }
    set wrote(x) { this.s.wrote = x; }
    file(n) { return this.s.file(n); }
    has(n) { return this.s.has(n); }
    index(t) { return this.s.index(t); }
    notify() { this.s.notify(); }
    beat() { this.s.beat(); }

    live() { return !!this.job && !this.job.ended; }
    // about to write segment n
    makes(n) { return this.live() && n >= this.job.cur && n <= this.job.cur + JUMP; }
    viewers() { return [...this.s.viewers.values()].filter(v => v.run === this); }
    // the place it runs ahead of: the furthest viewer's. A warm-up's too while it waits for a segment, or it waits for a run
    // held back (68 s in the simulator, 2026-12-25) - `warm` unless someone waits elsewhere in the file
    place() {
        const all = this.viewers(), people = all.filter(v => !v.helper || (v.waits && (v.id === 'now' || !this.s.waitsBeside(this))));
        return Math.max(...(people.length ? people : all).map(v => v.at), all.length ? 0 : this.job ? this.job.start : 0);
    }
    fill() { for (const v of this.viewers()) this.s.fill(v); }

    // A run from a place an earlier run started at finds that run's subtitle files, and ffmpeg ends at once ("File
    // exists"), so the player waited for good: a film played again from the same place after its segments were deleted
    // for space (a Mac with 11 GB free, 2026-12-25; never in ruby's logs). Their lines are read, then they go.
    // (Not in start(): a change there throws away the video kept on disk, see cutting())
    run(n) {
        this.stop();
        runFiles(this.m, this.dir, n).forEach((f, k) => {
            if (!f || !fs.existsSync(f)) return;
            this.s.readCues(k);
            // (Windows: the ffmpeg just stopped may hold it for a moment)
            try { fs.rmSync(f, { recursive: true, maxRetries: 5, retryDelay: 50 }); } catch (e) { console.error(`${f}: ${e.message}`); }
        });
        this.at = Date.now();
        this.start(n);
    }

    start(n) {
        this.stop();
        // a request that got this session before /gst/remove closed it (a master still probing): no ffmpeg in a
        // folder about to be deleted (2026-11-05 dev server: the 4K remux's master ended 57 s in, 20 s after the
        // close, and its ffmpeg wrote into the deleted folder: ENOENT)
        if (this.closed) return;
        this.subWant = 0;
        const m = this.m, j = { start: n, cur: n, frags: [], ended: false, paused: false };
        const subFiles = runFiles(m, this.dir, n);
        j.subFiles = subFiles;
        j.proc = spawn(cfg.ffmpeg, ffmpegArgs(m, m.bounds[n], { subFiles }), { stdio: ['ignore', 'pipe', 'pipe'] });
        const splitter = new Splitter({ onInit: () => {}, onFragment: (t, buf) => this.fragment(j, t, buf) },
            { video: m.bounds[n], audio: seekTime(m, m.bounds[n]) - m.audioLead, delay: this.delay });
        j.splitter = splitter;
        j.proc.stdout.on('data', c => { try { splitter.push(c); } catch (e) { console.error(e); j.proc.kill(); } });
        let err = '';
        j.proc.stderr.on('data', c => { err = (err + c).slice(-2000); });
        j.proc.on('close', code => {
            j.ended = true;
            // ffmpeg reached the end of the file: the last segment is complete
            if (code === 0 && this.job === j) try { this.write(j, j.cur); } catch (e) { console.error(`${m.hash.slice(0, 8)}:${m.index} last segment: ${e.message}`); }
            if (code && !j.killed) console.error(`ffmpeg ${m.hash}:${m.index} from ${n} exited ${code}: ${err.trim()}`);
            this.notify();
        });
        this.job = j;
        clearInterval(this.beating);
        this.beating = setInterval(() => { this.beat(); if (j.ended) clearInterval(this.beating); }, BEAT_MS);
        this.beat();
        console.log(`${m.hash.slice(0, 8)}:${m.index} ffmpeg from segment ${n} (${m.bounds[n].toFixed(1)}s)`);
    }

    stop() {
        const j = this.job;
        if (j && !j.ended) { j.killed = true; j.proc.kill(); this.s.filled.delete(j.start); }
        this.job = null;
        if (this.s.placedAt) this.s.place(true);
        clearInterval(this.beating);
        this.beat();
    }

    // a fragment starts at a video keyframe; it belongs to the segment whose start is at or before it.
    // t is on the film's timeline: the run's first fragment was shifted to exactly its first segment's start.
    fragment(j, t, buf) {
        if (this.job !== j) return;
        const n = Math.max(j.start, this.index(t || 0));
        if (process.env.REMUX_DEBUG) console.log(`frag t=${t && t.toFixed(3)} -> seg ${n} [${this.m.bounds[n].toFixed(3)}, ${this.m.bounds[n + 1].toFixed(3)})`);
        if (this.delay == null) this.delay = j.splitter.delay;   // the same for every run of this file
        if (n > j.cur) {
            this.write(j, j.cur);
            j.cur = n;
            // video made before (a seek back to before it): not read from the torrent again, on at its end
            let made = n;
            while (made < this.m.bounds.length - 1 && made - n <= JUMP && this.has(made)) made++;
            if (made - n > JUMP) { this.stop(); return this.fill(); }
        }
        j.frags.push(buf);
        swarm.progress(this.m.hash.toLowerCase());
        this.flow();
    }

    // A segment already on disk is kept, not replaced: a run started behind it (a seek back, a TV asking an
    // earlier segment) cuts it again, and on Windows a rename onto a file a player is reading fails (EPERM).
    // It threw out of the ffmpeg pipe and killed the run: 41 errors (17 segments) on ruby, 2026-10-26 to 11-15, e.g.
    // S3E10 on 2026-11-15 08:44, three seeks back over seg13 while Safari re-read seg9-27, and 12:53 an AirPlay
    // TV reading seg226 (README "A segment cut twice"). The two cuts differ by about a kilobyte, and the one on
    // disk is the one players already have. The .tmp name carries the pid: both installs may cut it at once.
    write(j, n) {
        if (!j.frags.length) return;
        const f = this.file(n), buf = Buffer.concat(j.frags);
        j.frags = [];
        this.wrote = true;
        if (fs.existsSync(f)) return this.notify();
        const tmp = `${f}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, buf);
        this.rename(tmp, f, 0);
    }

    // rename the finished .tmp into place; while something holds the folder's file (an antivirus scan of the
    // new .tmp), try again a few times over about 3 s instead of losing the segment
    rename(tmp, f, tries) {
        try {
            fs.renameSync(tmp, f);
            this.notify();
        } catch (e) {
            if (fs.existsSync(f) || tries >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
                if (!fs.existsSync(f)) console.error(`${this.m.hash.slice(0, 8)}:${this.m.index} ${path.basename(f)}: ${e.code} after ${tries + 1} tries`);
                return fs.rm(tmp, { force: true }, () => {});
            }
            setTimeout(() => this.rename(tmp, f, tries + 1), 100 << tries);
        }
    }

    // hold ffmpeg back when far ahead of the player, let it go again when the player catches up or waits for
    // subtitles further on. Safari reads subtitle segments minutes ahead of the video and stops loading
    // anything, video too, after two of them time out (its 10 s): held at the video's limit, a subtitle
    // segment past it never came (TYSON S01E01 on 2026-10-20: sub0-34 twice, then nothing for 90 s)
    flow() {
        const j = this.job;
        if (!j || j.ended) return;
        const ahead = j.cur - this.place(), max = this.s.ahead(this);
        if (!j.paused && ahead > max && j.cur > this.subWant) { j.paused = true; j.proc.stdout.pause(); }
        else if (j.paused && (ahead < max - 10 || j.cur <= this.subWant)) { j.paused = false; j.proc.stdout.resume(); }
    }
}

class Session {
    constructor(media, dir) {
        this.m = media;
        this.dir = dir;
        live.set(dir, this);
        this.runs = [];
        this.viewers = new Map();   // id -> { id, at (the last segment asked for), used, run, waits, opened, asked, got, left, from, sub }
        this.delay = null;
        this.lastReq = 0;   // the last segment asked for, by any viewer
        this.used = Date.now();
        this.waiters = [];
        this.filled = new Set();   // where fill() started a run
        this.cues = media.subs.map(() => new Map());   // per subtitle: "start|text" -> cue
        this.tidied = [];   // per subtitle: those made readable (lines)
        // subtitle files of the torrent (media.js sidecars): read whole, once
        this.sidecars = Promise.all(media.subs.map((s, k) => s.sidecar != null && sidecar.cues(media.hash, s.sidecar, s.lang)
            .then(cues => { for (const c of cues) this.cues[k].set(c.start.toFixed(3) + '|' + c.text, c); })
            .catch(e => console.error(`${media.hash.slice(0, 8)}:${media.index} ${e.message}`)))).then(() => { this.sideRead = true; });
        // subtitles from OpenSubtitles (opensubs.js): `source` describes the torrent file, `better` the English
        // cues that replace subtitle 0 (or are the English track when the file has none), `fitMap` how they were
        // moved onto the video; `picks`/`found` the searches for languages the file has no subtitles in
        this.source = null;
        this.fetched = null;
        this.ext = null;
        this.better = null;
        this.fitMap = null;
        this.picks = {};
        this.found = {};
        this.osLines = {};
        this.osPick = {};   // the pick osLines were downloaded from
        this.osFit = {};   // per language: { lines: English lines at the last fit, cues, done: fitted once, none: nothing fits }
        this.misfits = {};   // per language: downloads left out as not this video (nextPick)
        this.osFailed = {};   // per language: OpenSubtitles' lines given up on, translated instead (giveUp)
        this.mtWait = [];   // the starts of the translated segments players wait for (mtCues)
        this.pumping = {};
        // subtitle 0 is English when the file has English ones (media.js puts them first)
        this.english = !!media.subs.length && media.subs[0].lang === 'en';
        // no English in the file: its own lines in another language (a forced track has too few), in step with the
        // video, are what OpenSubtitles' are lined up with (fit, osCues). mkvmerge writes how many lines a track has
        const few = s => Object.entries(s.tags || {}).some(([k, v]) => /^NUMBER_OF_FRAMES/.test(k) && +v < FEW);
        this.other = this.english ? -1 : media.subs.findIndex(s => !(s.disposition && s.disposition.forced) && !/forced/i.test((s.tags && s.tags.title) || '') && !few(s));
        this.allRead = false;   // all of the file has been read (download.js)
        this.holdBy = 0;      // until when subtitle segments wait for a fit (hold)
        this.fitted = -40;   // lines of the file at the last fit
        this.noted = -40;    // and at the last one logged
        this.tried = [];   // English downloads looked at and not taken at once: { ext, share } (nextEnglish)
        this.settled = false;   // the best of those is taken: no more are looked at
        this.checked = false;
        fs.mkdirSync(dir, { recursive: true });
        // played before (shelf.js): the lines its runs wrote are placed by the file's delay (readCues)
        try {
            const file = path.join(dir, 'place.json'), p = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (p.delay != null) this.delay = p.delay;
            // the subtitle the page shows, for a TV that asks just after a restart (server.js tvMaster): it got none then
            // (found with a test request, 2026-12-24). Not one from an earlier evening: subtitles may be off now
            if (Date.now() - fs.statSync(file).mtimeMs < SUB_KEPT_MS) {
                if (p.sub) this.pageSub = p.sub;
                // the players of the process before, until each has asked here (prune): the first to ask had the
                // other one's video deleted
                this.before = { at: [p.n].concat(p.also || []), until: Date.now() + SUB_KEPT_MS };
            }
        } catch (e) { /* new */ }
        // those lines, as read on other evenings (ownlines.js)
        this.ref = this.english ? 0 : this.other;
        const ref = media.subs[this.ref];
        this.own = ref && ref.sidecar == null ? new OwnLines(media.hash, media.index, ref.index) : null;
        if (this.own) for (const [start, end, text] of this.own.lines) this.addCue(this.ref, start, end, text, this.delay == null ? this.own.delay : this.delay);
    }

    // where the players are, for what is kept once nobody plays it (shelf.js)
    place(now) {
        const also = this.places().filter(n => n !== this.lastReq);
        const at = `${this.lastReq} ${also} ${this.delay} ${this.pageSub}`;
        if (this.placed === at || (!now && Date.now() - (this.placedAt || 0) < PLACE_MS)) return;
        this.placed = at;
        this.placedAt = Date.now();
        try { fs.writeFileSync(path.join(this.dir, 'place.json'), JSON.stringify({ n: this.lastReq, also, last: this.m.bounds.length - 2, delay: this.delay, sub: this.pageSub })); }
        catch (e) { /* the next request */ }
    }

    file(n) { return path.join(this.dir, `seg${n}.m4s`); }
    has(n) { return fs.existsSync(this.file(n)); }

    // the init segment: a one-second ffmpeg run from the start (same settings as every job)
    init() {
        if (this.closed) return Promise.reject(new Error('closed'));
        const file = path.join(this.dir, 'init.mp4');
        if (fs.existsSync(file)) return Promise.resolve(file);
        if (this.initing) return this.initing;
        this.initing = new Promise((resolve, reject) => {
            const p = spawn(cfg.ffmpeg, ffmpegArgs(this.m, 0, { duration: 1 }), { stdio: ['ignore', 'pipe', 'pipe'] });
            let done = false, err = '';
            const sp = new Splitter({
                // (a folder deleted meanwhile: an error for this request; thrown in here it stopped the service, 2026-10-22)
                onInit: buf => { done = true; p.kill(); try { fs.writeFileSync(file, buf); resolve(file); } catch (e) { reject(e); } },
                onFragment: () => {}
            });
            p.stdout.on('data', c => { if (!done) sp.push(c); });
            p.stderr.on('data', c => { err += c; });
            p.on('close', () => { this.initing = null; if (!done) reject(new Error('init: ' + err.trim().slice(-300))); });
        });
        return this.initing;
    }

    // who asks: an id per player (server.js viewer), or a helper
    viewer(id = '') {
        if (!this.viewers.has(id)) this.viewers.set(id, { id, at: null, used: 0, run: null, waits: 0, helper: HELPERS.includes(id) });
        return this.viewers.get(id);
    }
    // the places people were at (kept until GONE_MS, also of one who closed the film: it may come back)
    places() { return [...this.viewers.values()].filter(v => !v.helper && v.at != null).map(v => v.at); }
    // the people heard of in the last `ms` who didn't close the film
    watching(ms) { return [...this.viewers.values()].filter(v => !v.helper && !v.left && Date.now() - v.used < ms); }

    async segment(n, who) {
        if (this.closed) throw new Error('closed');
        const v = this.viewer(who);
        this.used = v.used = Date.now();
        v.at = n;
        v.left = false;
        if (!v.asked) { v.asked = true; v.got = false; }
        const got = () => { v.got = true; if (v.helper && v.id !== 'next') this.warmedAt = Date.now(); };
        if (!v.helper || !this.watching(GONE_MS).length) this.lastReq = n;
        this.prune();
        this.place();
        // (wrote: the start a player waits for is there, startup.js. One kept from another day has no run writing it)
        if (this.has(n)) { this.wrote = true; got(); this.flow(); this.fill(v); return this.file(n); }
        v.waits++;
        try {
            // the other process's ffmpeg is making it (a handover): wait for its file, start our own run only if
            // that run ends or stops short of n
            if (this.peerMakes(n)) {
                await this.until(() => this.has(n) || !this.peerMakes(n), WAIT_MS, BEAT_MS);
                if (this.has(n)) { got(); return this.file(n); }
            }
            const run = this.make(v, n);
            // (a run taken from this viewer won't make it: an answer now, the player asks again)
            // (nor one that ended while handing over: started just before, its ffmpeg reads from this process, which doesn't
            // listen any more. The next request goes to the new one. A test on 2026-12-25: 15 s without video)
            await this.until(() => this.has(n) || v.run !== run || (this.draining && !run.live()), WAIT_MS);
            if (!this.has(n)) throw new Error(v.run !== run ? 'its run went elsewhere' : 'its run ended at the handover');
            got();
            return this.file(n);
        } finally { v.waits--; this.flow(); }
    }

    // The run that makes segment n for this viewer: one about to write it, whoever it is for, else a run started there.
    // A missing segment behind the one ffmpeg writes was pruned: only a new run makes it again. Waiting for it held
    // ffmpeg back for good, so nothing read the torrent and swarm.js called a live swarm dead: VisionQuest on 2026-10-20
    // at 14:29, a new tab asking seg0 of a run at about seg70 (README "Dead swarms")
    make(v, n) {
        const r = [v.run, ...this.runs].find(x => x && x.makes(n));
        if (r) this.follow(v, r);
        else {
            const own = this.runFor(v);
            for (const x of this.viewers.values()) if (x !== v && x.run === own) x.run = null;
            this.follow(v, own);
            own.run(n);
            this.notify();   // (whoever had it)
        }
        this.flow();
        return v.run;
    }

    // the run to start for a viewer: its own, unless someone else goes by it too (it stays with them); one nobody watches
    // by; a new one; the one longest without a request
    runFor(v) {
        const others = r => [...this.viewers.values()].filter(x => x !== v && x.run === r && !x.helper);
        if (v.run && !others(v.run).length) return v.run;
        const idle = this.runs.filter(r => !others(r).length), free = idle.find(r => !r.live());
        if (free) return free;
        if (this.runs.length < RUNS) { this.runs.push(new Run(this)); return this.runs[this.runs.length - 1]; }
        if (idle.length) return idle[0];
        if (v.helper) throw new Error('every run has a viewer');
        const last = r => Math.max(...others(r).map(x => x.used));
        return this.runs.slice().sort((a, b) => last(a) - last(b))[0];
    }

    // the player's start is there (startup.js): the first segment this viewer asked for, or, before it asked, one a warm-up
    // made since it opened the film (Safari gets the stream only then, desktop/compat.js started). Not one another device had
    // (nobody else on this file, or a page that doesn't say who it is: anything written is its own)
    started(who) {
        const v = this.viewers.get(who);
        if (!v || !v.opened || !this.watching(ELSE_MS).some(x => x !== v)) return !!this.wrote;
        return v.asked ? !!v.got : (this.warmedAt || 0) >= v.opened;
    }

    // the subtitle a viewer's page shows (server.js tvMaster); pageSub: the last one shown on any, for after a restart
    subOf(who) { const v = this.viewers.get(who); return (v && v.sub) || this.pageSub || ''; }
    setSub(who, id) {
        const v = this.viewer(who);
        if (v.sub === id && this.pageSub === id) return;
        v.sub = this.pageSub = id;
        this.place(true);
    }

    // a page's heartbeat: its viewer is there, though it asks for no video
    beatFrom(from, who) { for (const v of this.viewers.values()) if (v.id === who || (v.from || []).includes(from)) v.used = Date.now(); }

    // from now on this viewer goes by that run (null: none); one nobody goes by any more stops
    follow(v, run) {
        const was = v.run;
        v.run = run;
        if (was && was !== run && ![...this.viewers.values()].some(x => x.run === was)) was.stop();
    }

    // a viewer closed the film, or a helper is done: its run stops, unless someone else goes by it
    leave(id) {
        const v = this.viewers.get(id);
        if (!v) return;
        if (v.helper) this.viewers.delete(id);
        v.left = true;
        this.follow(v, null);
        this.flow();
    }

    // runs of viewers not heard of for `ms` stop; their place stays (place, prune) until GONE_MS
    idle(ms) {
        for (const v of [...this.viewers.values()]) {
            const quiet = v.waits ? 0 : Date.now() - v.used;   // (one still waiting for a segment isn't gone)
            if (quiet > ms) this.follow(v, null);
            if (quiet > GONE_MS) this.viewers.delete(v.id);
        }
    }

    // the run last started that is still going (startup.js)
    get job() { const r = this.going()[0]; return r ? r.job : null; }
    // the runs going, the last started first
    going() { return this.runs.filter(r => r.live()).sort((a, b) => b.at - a.at); }

    // another process's live ffmpeg run covers segment n (its producer.json is fresh)
    peerMakes(n) {
        try {
            const f = path.join(this.dir, 'producer.json'), p = JSON.parse(fs.readFileSync(f, 'utf8'));
            if (p.pid === process.pid || Date.now() - fs.statSync(f).mtimeMs >= BEAT_STALE_MS) return false;
            // the same for every run of this file: the subtitle cues its run wrote are placed by it (readCues)
            if (this.delay == null && p.delay != null) this.delay = p.delay;
            // (one behind it that isn't there was pruned: that run won't make it again. A test on 2026-12-25: the player
            // waited 20 s, until it asked again after the other process had ended)
            // One behind may be on its way into place (rename)
            return (p.runs || [p]).some(r => n >= Math.max(r.start, r.cur - 1) && n <= r.upto);
        } catch (e) { return false; }
    }

    // ours: written while a run is alive, deleted when none is. `runs`: all of them; the newest one's numbers beside it
    // are for a process from before 2026-12-25
    beat() {
        const f = path.join(this.dir, 'producer.json');
        const runs = this.going().map(r => ({ start: r.job.start, cur: r.job.cur, upto: r.place() + Math.min(this.ahead(r), DRAIN_AHEAD) }));
        try {
            if (!runs.length) return fs.rmSync(f, { force: true });
            const tmp = f + '.' + process.pid;
            fs.writeFileSync(tmp, JSON.stringify(Object.assign({ pid: process.pid, delay: this.delay, runs }, runs[0])));
            fs.renameSync(tmp, f);
        } catch (e) { /* the next beat */ }
    }

    // does a player wait for a segment another run makes?
    waitsBeside(run) { return [...this.viewers.values()].some(v => v.waits && (!v.helper || v.id === 'now') && v.run !== run); }

    // how far past its viewer a run may be
    ahead(run) {
        if (this.draining) return DRAIN_AHEAD;
        if (this.waitsBeside(run)) return NEAR;
        if (swarm.othersWait(this.m.hash.toLowerCase())) return AHEAD;
        return Math.max(AHEAD, this.room());
    }

    // how many segments FAR_BYTES are, 0 while the disk has under FAR_FREE
    room() {
        if (Date.now() - (this.farAt || 0) > FAR_CHECK_MS) {
            this.farAt = Date.now();
            let free = 0;
            try { const d = fs.statfsSync(this.dir); free = d.bavail * d.bsize; } catch (e) { /* AHEAD then */ }
            const b = this.m.bounds, each = this.m.bandwidth / 8 * b[b.length - 1] / (b.length - 1);
            this.far = free > FAR_FREE && each > 0 ? Math.floor(FAR_BYTES / each) : 0;
        }
        return this.far;
    }

    // the first segment from a viewer's place on that isn't made (past the last one: all of them are)
    gap(from = this.lastReq) {
        let n = from;
        while (n < this.m.bounds.length - 1 && this.has(n)) n++;
        return n;
    }
    whole() { return this.gap() >= this.m.bounds.length - 1; }

    // No run is going for this viewer, served from disk (a run ended at video made before, the service restarted):
    // start at the gap before the player gets there, or go by the run that is about to write it. Once per place: one
    // ffmpeg makes nothing at isn't tried again
    fill(v) {
        if (this.closed || this.draining || (v.run && v.run.live())) return;
        const n = this.gap(v.at);
        if (n >= this.m.bounds.length - 1 || n - v.at > this.ahead(v.run) - 10) return;
        const going = this.runs.some(r => r.makes(n));
        if (!going && (this.filled.has(n) || this.peerMakes(n))) return;
        if (!going) this.filled.add(n);
        this.make(v, n);
    }

    // the next episode, made while the one before plays from disk (server.js): left alone once someone plays it
    prefetch() {
        if (Date.now() - (this.askedAt || 0) < 10 * 60e3) return;
        const v = this.viewer('next');
        this.used = v.used = Date.now();
        v.at = this.lastReq;
        if (v.run && v.run.live()) this.flow(); else this.fill(v);
    }

    // Handover: run ahead further, and say whether this session's work is done (no run, or one held back)
    drain() {
        this.draining = true;
        this.flow();
    }
    drained() { return this.runs.every(r => !r.live() || r.job.paused); }

    // is ffmpeg reading the torrent for segment n now? (a run held back by flow() asks it for nothing: swarm.js)
    reading(n, who) {
        const v = this.viewers.get(who || ''), r = v && v.run;
        return !!r && r.live() && !r.job.paused && n >= r.job.start;
    }

    index(t) {   // last segment starting at or before t (with a little slack)
        const b = this.m.bounds;
        let lo = 0, hi = b.length - 2;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (b[mid] <= t + SLACK_S) lo = mid; else hi = mid - 1; }
        return lo;
    }

    flow() { for (const r of this.runs) r.flow(); }
    stop() { for (const r of this.runs) r.stop(); }

    // Video behind the viewers goes: what is further back than each one's reach, and between two of them what the one
    // behind won't get to before it is far from both. (Ahead of the last viewer nothing goes: it was made for a skip back)
    prune() {
        let names;
        // the folder is gone (deleted by hand, or by the other install): made again, or every segment fails
        try { names = fs.readdirSync(this.dir); } catch (e) { fs.mkdirSync(this.dir, { recursive: true }); return; }
        const at = this.places();
        if (!at.length) at.push(this.lastReq);
        if (this.before && Date.now() < this.before.until) at.push(...this.before.at);
        const back = Math.max(BEHIND, this.room()), on = Math.max(AHEAD, this.room()) + JUMP, last = Math.max(...at);
        const old = n => n < last && !at.some(x => n >= x - back && n <= x + on);
        for (const f of names) {
            const m = /^seg(\d+)\.m4s$/.exec(f);
            // (a segment being sent right now can't be deleted on Windows: the next prune gets it)
            if (m && old(+m[1])) try { fs.rmSync(path.join(this.dir, f), { force: true }); } catch (e) { /* next time */ }
        }
    }

    // poll: also look every `poll` ms (another process's files tell nothing to notify())
    until(test, ms, poll) {
        if (test()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const w = { test, resolve: () => { clearInterval(w.poll); resolve(); }, reject: e => { clearInterval(w.poll); reject(e); },
                timer: setTimeout(() => { clearInterval(w.poll); this.waiters = this.waiters.filter(x => x !== w); reject(new Error('timeout')); }, ms) };
            if (poll) w.poll = setInterval(() => this.notify(), poll);
            this.waiters.push(w);
        });
    }

    notify() {
        this.waiters = this.waiters.filter(w => {
            if (!w.test()) return true;
            clearTimeout(w.timer); w.resolve(); return false;
        });
    }

    // The subtitle tracks, English, Bulgarian, Russian, Italian: the file's own (`sub<k>`, k its place in m.subs) and,
    // in a language it has none in, the one from OpenSubtitles (`os<lang>`), else one translated from the English
    // (`mt<lang>`, translate.js; osOff). Ids, not places in this list, go into the playlists: OpenSubtitles may
    // answer after the master was made.
    tracks() {
        const own = this.m.subs.map((s, k) => ({ id: `sub${k}`, lang: s.lang, title: (s.tags && s.tags.title) || '' }));
        const ext = SUB_LANGS.filter(l => !own.some(t => t.lang === l) &&
            (l === 'en' ? this.better : this.found[l] && !(this.osOff(l) && this.canTranslate(l))))
            .map(l => ({ id: `os${l}`, lang: l, title: '' }));
        const mt = Object.keys(translate.LANGS).filter(l => l in this.found && this.osOff(l) && this.canTranslate(l))
            .map(l => ({ id: `mt${l}`, lang: l, title: 'AI translation' }));
        return own.concat(ext, mt).sort((x, y) => SUB_LANGS.indexOf(x.lang) - SUB_LANGS.indexOf(y.lang));
    }

    // a track id from a request: known now, or once OpenSubtitles has answered. Also one this session's master
    // listed before the other became the one (osOff changed): an `os` track then answers with the translation
    // (allCues), an `mt` track goes on translating.
    async hasTrack(id) {
        if (!this.tracks().some(t => t.id === id) && /^(os|mt)/.test(id)) await this.ready();
        const x = /^(os|mt)([a-z]{2})$/.exec(id);
        return this.tracks().some(t => t.id === id) || this.ownEnglish(id) || this.noOwn(id) ||
            !!(x && x[2] !== 'en' && (x[1] === 'os' ? x[2] in this.found && (this.found[x[2]] || this.canTranslate(x[2])) : this.canTranslate(x[2])));
    }

    // OpenSubtitles has nothing for this language that can be used now: its search failed or found none, the
    // day's download quota is spent (opensubs.js quotaOut) and the pick isn't on disk, or in this session a
    // download failed or no pick fitted the video (osFailed). Translated instead, where canTranslate.
    osOff(lang) {
        const p = this.found[lang];
        return !p || !!this.osFailed[lang] || (opensubs.quotaOut() && !opensubs.downloaded(p));
    }

    canTranslate(lang) {
        return lang in translate.LANGS && !this.m.subs.some(s => s.lang === lang) && !!(this.english || this.better) && translate.configured();
    }

    // OpenSubtitles' lines given up on for this session (the translation shows instead)
    giveUp(lang, why) {
        if (this.osFailed[lang]) return;
        this.osFailed[lang] = true;
        console.log(`${this.m.hash.slice(0, 8)}:${this.m.index} ${lang}: ${why}, translating the English instead`);
    }

    // `osen` asked for while the file has English of its own: a player that got the master before this service
    // knew the torrent's subtitle files (sidecar.js) carries on with it after a restart, without asking again
    ownEnglish(id) { return id === 'osen' && this.english && !this.tracks().some(t => t.id === id); }

    // and the other way round: `sub0` from a master made while a torrent's subtitle file of adverts still counted
    // (sidecar.js MIN_BYTES), or by an older version, in a file with no subtitles: the English from OpenSubtitles
    noOwn(id) { return id === 'sub0' && !this.m.subs.length && !!this.fetched; }

    // OpenSubtitles' answers for the languages the file has no subtitles in, waited for up to `ms`
    ready(ms = 8000) {
        const all = Promise.all([this.english ? null : this.englishPicked()].concat(Object.values(this.picks)));
        return Promise.race([all, new Promise(r => setTimeout(r, ms))]);
    }

    // WebVTT for one track, segment n: the cues that overlap it. The file's own wait until the video is past
    // this segment, so ffmpeg has written them (subtitle packets are muxed alongside the video).
    //
    // Asked for again it is the same answer, whatever is known better by then: Safari keeps the lines it has and adds
    // the ones that differ. On 2026-12-22 a seek back got OpenSubtitles' lines where the TV captions had come before
    // (S4E12, sub0-183 to 190), and both showed, one above the other; each new fit moves lines too. In the
    // folder, so a restart answers the same; a new player starts afresh (newPlayer).
    async subtitle(id, n, who) {
        this.used = Date.now();
        const v = this.viewers.get(who || '');
        if (v) v.used = this.used;
        if (this.noOwn(id)) id = 'osen';
        const said = path.join(this.dir, `${this.said(who)}${id}-${n}.txt`);
        try { return fs.readFileSync(said, 'utf8'); } catch (e) { /* the first time */ }
        const from = this.m.bounds[n], to = this.m.bounds[n + 1];
        // only this viewer's running ffmpeg writes them: none, or one from a later segment (a seek), never will. Video made here means
        // an earlier run wrote the lines too: on 2026-12-22 Safari asked for the pruned seg232 at seg285, and with a new run
        // at 232, sub0-285 waited for it to come by, four requests of 4.8 s in a row
        const job = () => v && v.run && v.run.job;
        const passed = () => { const j = job(); return !j || n < j.start || j.cur > n || j.ended || this.has(n); };
        // (a translation waits for the file's own English it is made from)
        const own = /^sub(\d+)$/.exec(id) || (/^mt/.test(id) && this.english && !this.better && [id, '0']);
        if (own && this.m.subs[+own[1]].sidecar == null && !passed()) {
            // just past ffmpeg: let it on; far past it is a seek, and the video request restarts ffmpeg there
            if (n <= job().cur + JUMP) { v.run.subWant = Math.max(v.run.subWant, n + 1); this.flow(); }
            await this.until(passed, WAIT_MS).catch(() => {});
        }
        // A line across the segment's end is cut there, the rest in the next segment. Repeated whole in both
        // (as Apple's HLS spec has it), Safari shows it once, but a Samsung TV AirPlayed to showed it twice, one
        // copy over the other (Desperate Housewives, Nov 2026: the TV, "MFi_AirPlay_Device" in the access log,
        // fetched sub0-<n>.vtt itself; 2026-11-18 S3E10 served 1078 cues for its lines, many in two segments).
        const cues = (await this.allCues(id, SIDECAR_WAIT_MS, from, to)).filter(c => c.end > from && c.start < to)
            .map(c => ({ start: Math.max(c.start, from), end: Math.min(c.end, to), text: c.text }))
            .filter(c => c.end - c.start > 0.05);
        const text = 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n' + vtt(cues);
        // not one with lines still to come: ffmpeg not past it yet, nothing known, lines not translated yet
        const mt = /^(?:mt|os)([a-z]{2})$/.exec(id), b = mt && this.canTranslate(mt[1]) && (id.startsWith('mt') || this.osOff(mt[1])) && this.translator(mt[1]);
        const more = !cues.length || (own && this.m.subs[+own[1]].sidecar == null && !passed()) ||
            (b && this.englishRef().some(c => c.end > from && c.start < to && b.pending(c.text)));
        if (!more) try { fs.writeFileSync(said, text, { flag: 'wx' }); }
        catch (e) { if (e.code === 'EEXIST') try { return fs.readFileSync(said, 'utf8'); } catch (e2) { /* this one */ } }
        return text;
    }

    // a player asked for the master: it has no lines yet, so it gets the best ones known
    said(who) { return who ? `said-${who}-` : 'said-'; }
    newPlayer(who, from) {
        // (from: the devices it is on, for heartbeats that don't name the viewer: the phone's page and the TV it AirPlays to)
        // (opened: the page reads the master before the player does, and the start may be made in between)
        const v = this.viewer(who);
        Object.assign(v, { from: [...new Set([...(v.from || []), from])].slice(-4), used: Date.now(), opened: v.opened && !v.asked ? v.opened : Date.now(), left: false, asked: false });
        const mine = new RegExp(`^${this.said(who)}(sub\\d+|os[a-z]{2}|mt[a-z]{2})-`);
        try { for (const f of fs.readdirSync(this.dir)) if (mine.test(f)) fs.rmSync(path.join(this.dir, f), { force: true }); } catch (e) { /* none */ }
    }

    // WebVTT for one whole track, as far as it is known: for a player given subtitles as a file instead of in
    // the HLS master (desktop/compat.js). The file's own come in as ffmpeg reads ahead, and the fits improve, so
    // that player asks again now and then.
    // one: never two lines on at once, for an MP4 (download.js)
    async subtitleFile(id, one) {
        this.used = Date.now();
        const cues = await this.allCues(id);
        return 'WEBVTT\n\n' + vtt(one ? single(cues) : cues);
    }

    // (ms: wait no longer than that for the torrent's subtitle files, then answer with what is known; from-to: the
    // segment a translation waits for)
    async allCues(id, ms, from, to) {
        await (ms ? Promise.race([this.sidecars, new Promise(r => setTimeout(r, ms).unref())]) : this.sidecars);
        if (this.ownEnglish(id)) id = 'sub0';
        if (this.noOwn(id)) id = 'osen';
        const own = /^sub(\d+)$/.exec(id);
        let all;
        if (own) {
            const k = +own[1];
            this.readCues(k);
            if (k === 0 && this.english) {
                this.checkCaptions();
                // the better lines are on their way and there is enough to fit them by (an episode gone on with has
                // its captions on disk): waited for, or its first lines would be the captions
                if (ms && this.fetched && !this.better && this.cues[0].size >= 20)
                    await Promise.race([this.fetched, new Promise(r => setTimeout(r, ms).unref())]);
            }
            all = k === 0 && this.english && this.better ? this.better : this.lines(k);
        } else if (id === 'osen') {
            await this.placedEnglish(ms);
            all = this.better || [];
        } else {
            const lang = id.slice(2), off = () => /^mt/.test(id) || (this.osOff(lang) && this.canTranslate(lang)), t0 = Date.now();
            all = [];
            if (!off()) {
                const get = async () => { const cues = off() ? [] : await this.osCues(lang); all = cues; return this.unplaced(lang); };
                await (ms ? Promise.race([get(), sleep(ms)]) : get());
                await this.hold(ms, t0, get);
            }
            if (off()) {
                if (!this.english) await this.placedEnglish(ms);
                all = await this.mtCues(lang, from, to, t0);
            }
        }
        // (laid out again only here: translations are kept by the text as it came)
        const ass = own && /^(ass|ssa)$/.test(this.m.subs[+own[1]].codec_name || '') && all !== this.better;
        return all.map(c => ({ start: c.start, end: c.end, text: ass ? c.text : rewrap(c.text) })).sort((a, b) => a.start - b.start);
    }

    // The English download of a file without English, lined up as far as it can be now
    async placedEnglish(ms) {
        // (more of the file's own lines may have been read since, and show that the download isn't this video)
        const t0 = Date.now(), picked = async () => { await this.englishPicked(); this.fit(); await this.englishPicked(); };
        await (ms ? Promise.race([picked(), new Promise(r => setTimeout(r, ms).unref())]) : picked());
        await this.hold(ms, t0, () => { this.fit(); return this.unplaced('en'); });
    }

    // Is there a download in this language whose lines can't be given out yet: nothing has shown where they belong in
    // this video? Until 2027-01-01 they went out with the times they came with until there were 20 lines to go by, and a
    // player keeps what it gets (subtitle): Desperate Housewives S4E15 gone on with at 16:20 had two segments 41 s late,
    // on the second evening too
    unplaced(lang) {
        if (lang === 'en') return !this.english && !!this.better && !this.better.length && !this.settled;
        const fit = this.osFit[lang];
        return !!fit && !fit.cues.length && !fit.none;
    }

    // waits for a fit (still: looks again, and says whether there is none yet), for a request that came at t0
    async hold(ms, t0, still) {
        // (looking may take a download)
        const look = () => Promise.race([still(), sleep(Math.max(0, t0 + ms - Date.now())).then(() => true)]);
        if (!ms || !(await look())) return;
        if (Date.now() > this.holdBy + HOLD_AGAIN_MS) this.holdBy = Date.now() + HOLD_MS;
        while (Date.now() < Math.min(this.holdBy, t0 + ms) && !this.closed) {
            await sleep(HOLD_STEP_MS);
            if (!(await look())) return;
        }
    }

    // The file's own lines are no measure: a download has FEW lines or more in what has been read of the film, and the
    // file under a third of that. Then the download can only be shown as it came
    sparse(cues, ref) {
        // (a subtitle file of the torrent is read whole)
        if (this.allRead || (!this.own && this.sideRead)) return ref.length < 20 || ref.length * 3 < cues.length;
        const there = this.own ? cues.filter(c => this.own.has(c.start)).length : 0;
        return there >= FEW && ref.length * 3 < there;
    }

    // the torrent file (name, size, the title's TMDB id): what OpenSubtitles is searched by
    describe(file) {
        if (!this.source && file && file.tmdb) this.source = file;
        if (!this.source) return;
        if (!this.english || shouty.has(this.m.hash)) this.betterSubs();
        SUB_LANGS.filter(l => l !== 'en' && !this.m.subs.some(s => s.lang === l)).forEach(l => this.lookup(l));
    }

    // a language the file has no subtitles in: searched now (free), downloaded once someone picks it
    lookup(lang) {
        if (this.picks[lang] || !opensubs.configured()) return;
        const f = Object.assign({ hash: this.m.hash, index: this.m.index, url: this.m.url }, this.source);
        // (a failed search counts as none found: translated, where canTranslate)
        this.picks[lang] = opensubs.search(f, lang).then(p => { this.found[lang] = p; return p; })
            .catch(e => { console.error(`${this.m.hash.slice(0, 8)}:${this.m.index} ${e.message}`); this.found[lang] = null; return null; });
    }

    // Its lines on the video's timing. Made from the same release as the English download, they follow the
    // English (fit's map); otherwise they are lined up by timing with the lines in step with the video
    // (stepRef, opensubs.js alignTiming). Again as more of those lines come (more) or as they move. No fit yet: none are
    // given (unplaced); none with plenty of lines to go by (another film or cut under the same title): no lines, they would
    // be wrong all along.
    async osCues(lang) {
        const pick = await this.picks[lang], tag = `${this.m.hash.slice(0, 8)}:${this.m.index}`;
        if (!pick) return [];
        if (!this.osLines[lang]) {
            // a failed download is tried again in 10 min, not on the player's next subtitle request (once a second:
            // f3647aee:15 bg, 2026-10-20)
            // (find: past garbled downloads, so the pick may change)
            const f = Object.assign({ hash: this.m.hash, index: this.m.index, url: this.m.url }, this.source);
            this.osLines[lang] = opensubs.find(f, lang, pick).then(r => {
                if (r) console.log(`${tag} ${lang} subtitles from OpenSubtitles: "${r.release}"${r.match ? ' (made for this file)' : ''}`);
                this.osPick[lang] = r;
                return r ? r.cues : [];
            }).catch(e => {
                console.error(e.message);
                if (this.canTranslate(lang)) this.giveUp(lang, `download failed (${e.status === 406 ? 'no quota' : e.message.slice(0, 60)})`);
                else setTimeout(() => { delete this.osLines[lang]; }, 10 * 60e3).unref();
                return [];
            });
        }
        const cues = await this.osLines[lang], map = this.fitMap, got = this.osPick[lang];
        if (!got || !cues.length) return [];
        const same = map && this.ext && String(this.ext.release).toLowerCase() === String(got.release).toLowerCase();
        if (same) return cues.map(c => ({ start: map(c.start), end: map(c.end), text: c.text })).filter(c => c.end > c.start);
        const ref = this.stepRef(), sure = got.match || !(this.english || this.other >= 0);
        const fit = this.osFit[lang] || (this.osFit[lang] = { lines: -40, noted: 0, cues: sure ? cues : [], done: sure });
        const due = ref.length >= fit.lines + more(fit.lines, fit.done);
        // (a fitted English is all there from its first fit and only moves: again at each of its fits. Until 2026-12-31
        // once, at 20 captions, so what a cut later on moved stayed: 5.7 s off at the end of S4E13)
        if (ref.length >= FIRST && (due || (ref.fit && ref.fit !== fit.by))) {
            const a = lineUp(cues, ref, fit.done), note = !a.cues || due || Date.now() > fit.noted + 120e3;
            fit.lines = ref.length;
            fit.by = ref.fit;
            if (note) fit.noted = Date.now();
            if (note) console.log(`${tag} ${lang} "${got.release}" against ${ref.length} ${ref.lang} lines by timing: ${a.anchors} on one, score ${a.score.toFixed(0)}` +
                (a.cues ? `, speed ${a.speed.toFixed(4)}, shift ${a.from.toFixed(1)} -> ${a.to.toFixed(1)} s` : a.misfit ? ', not this video: no lines' : ', no fit yet'));
            if (a.cues) { fit.cues = a.cues; fit.done = true; }
            else if (a.misfit) {
                fit.cues = [];
                fit.none = true;
                this.nextPick(lang, got);
                if (this.osFit[lang] !== fit) return this.osCues(lang);
            }
        }
        if (!fit.done && !fit.none && this.sparse(cues, ref)) {
            console.log(`${tag} ${lang} "${got.release}" as it came: only ${ref.length} ${ref.lang} lines in the file to go by`);
            fit.cues = cues;
            fit.done = true;
        }
        return fit.cues;
    }

    // English in step with the video: the download lined up, else the file's own as far as ffmpeg has written them
    englishRef() {
        if (this.english) this.readCues(0);
        this.fit();
        return this.better || (this.english ? this.lines(0) : []);
    }

    // the file's own lines as they are shown, by start: an ASS track's come as drawings, frames and syllables too (tidy.js)
    lines(k) {
        const cues = this.cues[k], last = this.tidied[k];
        if (last && last.size === cues.size) return last.cues.slice();
        const ass = /^(ass|ssa)$/.test(this.m.subs[k].codec_name || ''), t = { size: cues.size, cues: tidy([...cues.values()], ass) };
        this.tidied[k] = t;
        return t.cues.slice();
    }

    // the file's own lines in another language, when it has no English
    otherRef() {
        if (this.other < 0) return [];
        this.readCues(this.other);
        return this.lines(this.other);
    }

    // The lines in step with the video that a download is lined up with by timing (`lang`: which, for the log). In a
    // file without English, its own in another language: the English download is only in step once lined up with those
    // itself (fit), unless it was made for this very file. `fit`: the English fit they come from, if they do
    stepRef() {
        const other = this.other >= 0 && !(this.ext && this.ext.match);
        return Object.assign(other ? this.otherRef() : this.englishRef().slice(), { lang: other ? this.m.subs[this.other].lang : 'en', fit: other ? null : this.better });
    }

    // A translated track (translate.js): the English lines with a translation. A segment (from-to) waits up to
    // TRANSLATE_WAIT_MS from t0 for its lines, translated first; the whole track (no from) answers with what is done.
    async mtCues(lang, from, to, t0 = Date.now()) {
        const b = this.translator(lang);
        if (from != null) {
            const missing = () => this.englishRef().some(c => c.end > from && c.start < to && b.pending(c.text));
            this.mtWait.push(from);
            this.pump(lang);
            await this.until(() => !missing(), Math.max(0, t0 + TRANSLATE_WAIT_MS - Date.now()), 250).catch(() => {});
            this.mtWait.splice(this.mtWait.indexOf(from), 1);
        } else this.pump(lang);
        return this.englishRef().filter(c => b.text(c.text) !== undefined).map(c => ({ start: c.start, end: c.end, text: b.text(c.text) }));
    }

    translator(lang) {
        return translate.book(Object.assign({ hash: this.m.hash, index: this.m.index }, this.source), lang);
    }

    // From the first time a player asks for a translated track: the English lines from just behind the player
    // on, translated as ffmpeg writes them, so they are ready before the player asks; a segment a player waits
    // for first
    pump(lang) {
        if (this.pumping[lang]) return;
        this.pumping[lang] = true;
        const b = this.translator(lang);
        const step = () => {
            if (this.closed) return;
            // (the player's latest video segment: lines up to SOON_S past it go now, later ones 40 at a time)
            const pos = this.m.bounds[this.lastReq] || 0;
            // and none further than AHEAD segments on: ffmpeg may have made the whole episode, and each line costs money
            const until = this.m.bounds[Math.min(this.lastReq + AHEAD, this.m.bounds.length - 1)];
            const p = this.mtWait.length ? b.next(this.englishRef(), Math.min(...this.mtWait), URGENT)
                : b.next(this.englishRef().filter(c => c.start < until), Math.max(0, pos - 30), undefined, pos + SOON_S);
            if (p) p.then(step); else setTimeout(step, PUMP_MS).unref();
        };
        step();
    }

    // the whole film translated (download.js: its English is all known then)
    async translateAll(lang) {
        const b = this.translator(lang);
        for (let p; (p = b.next(this.englishRef(), 0));) await p;
    }

    // a download that isn't this video: the next one OpenSubtitles has, up to MISFITS per language and session
    // (each costs a download from the daily quota)
    nextPick(lang, got) {
        if ((this.misfits[lang] = (this.misfits[lang] || 0) + 1) > MISFITS) {
            if (this.canTranslate(lang)) this.giveUp(lang, `${MISFITS} downloads didn't fit this video`);
            return;
        }
        const f = Object.assign({ hash: this.m.hash, index: this.m.index, url: this.m.url }, this.source);
        opensubs.misfit(f, lang, got.id);
        console.log(`${this.m.hash.slice(0, 8)}:${this.m.index} ${lang} "${got.release}" left out for this file: picking another`);
        delete this.picks[lang]; delete this.osLines[lang]; delete this.osPick[lang]; delete this.osFit[lang];
        this.lookup(lang);
    }

    // Once the file's own subtitle 0 has enough lines: TV captions (ALL CAPS) get replaced
    checkCaptions() {
        const ref = this.lines(0);
        if (!this.checked && ref.length >= 15) {
            this.checked = true;
            if (opensubs.shouting(ref)) {
                console.log(`${this.m.hash.slice(0, 8)}:${this.m.index} subtitles are TV captions (ALL CAPS): asking OpenSubtitles`);
                shouty.add(this.m.hash);
                this.betterSubs();
            }
        }
        this.fit();
    }

    betterSubs() {
        if (this.fetched || !opensubs.configured()) return this.fetched;
        if (!this.source) {
            if (!this.unnamed) console.log(`${this.m.hash.slice(0, 8)}:${this.m.index} no title id with this stream: can't ask OpenSubtitles`);
            this.unnamed = true;
            return null;
        }
        // (captions: the file's own English is what it replaces, and what it is lined up with)
        const f = Object.assign({ hash: this.m.hash, index: this.m.index, url: this.m.url, captions: this.english }, this.source);
        this.fetched = opensubs.find(f, 'en').then(r => { this.ext = r; this.fit(); return r; })
            .catch(e => { console.error(`${this.m.hash.slice(0, 8)}:${this.m.index} ${e.message}`); return null; });
        return this.fetched;
    }

    // the English download, and any tried after it (nextEnglish)
    async englishPicked() {
        for (let p; p !== this.fetched;) { p = this.fetched; await p; }
    }

    // The English download isn't this video, or is only loosely in step with it (fit; `share`: its score per line, 0 for
    // no fit): the next one OpenSubtitles has is looked at, up to MISFITS, and the best of them kept for this file.
    // While it comes: the loose one's lines; none after a misfit (`better` stays set: the master lists the track by it),
    // or the player would be given wrong ones and keep them (subtitle()). None fits: no lines. Until 2027-01-01 the first
    // one as it came, which is a film with somebody else's lines. With TV captions in the file: those, all along, until one fits.
    nextEnglish(share) {
        const got = this.ext, tag = `${this.m.hash.slice(0, 8)}:${this.m.index}`;
        const f = Object.assign({ hash: this.m.hash, index: this.m.index, url: this.m.url, captions: this.english }, this.source);
        this.tried.push({ ext: got, share });
        this.ext = null;
        if (!share && !this.fitMap && !this.english) this.better = [];
        // (sure: nothing failed on the way, or the rest is looked at the next time the file is opened)
        const settle = sure => {
            const best = this.tried.reduce((x, y) => (y.share > x.share ? y : x));
            this.settled = true;
            if (this.english) return;
            if (!best.share) {
                console.log(`${tag} en none of ${this.tried.length} fits this video: no lines`);
                this.better = [];
                return;
            }
            opensubs.keep(f, 'en', best.ext, sure);
            console.log(`${tag} en "${best.ext.release}" is the best of ${this.tried.length}`);
            this.ext = best.ext;
            this.fitted = -40;
            this.fit();
        };
        opensubs.misfit(f, 'en', got.id);
        if (this.tried.length > MISFITS) return settle(true);
        console.log(`${tag} en "${got.release}" ${share ? 'is only loosely in step' : "isn't this video"}: looking at another`);
        let failed = false;
        this.fetched = opensubs.find(f, 'en').catch(e => { console.error(`${tag} ${e.message}`); failed = true; }).then(r => {
            if (!r) return settle(!failed);
            this.ext = r;
            this.fitted = -40;
            this.fit();
        });
    }

    // The download onto the file's own captions' timing by their words (opensubs.js align): from 20 caption
    // lines, again every 10 more, so later edits in the release are followed as the captions come in. A player keeps
    // a line as first given (subtitle()), so a cut has to be found before it asks: with ffmpeg 80 s ahead of it, 0.4 % of
    // S4E13's lines (five cuts) went out over 0.5 s from where they end up (at every 40 captions and none ahead, 26 %; 2026-12-31).
    // No English in the file: a download for this very file (hash match) as it is, and the best guess when the file has
    // nothing to line it up with; else lined up by timing with the file's own lines in another language (again as they
    // come, more), and no lines until the first fit (unplaced). With plenty of lines to go by, no fit means it isn't this
    // video, and a low score that its lines are timed loosely: another is looked at (nextEnglish). Until 2026-12-31 a misfit
    // was shown as it came: S4E15's 12 s late in its first minutes, 119 s at the end.
    fit() {
        const ext = this.ext, tag = `${this.m.hash.slice(0, 8)}:${this.m.index}`;
        if (!ext || !ext.cues.length) return;
        if (!this.english) {
            if (!ext.said) console.log(`${tag} subtitles from OpenSubtitles: "${ext.release}"${ext.match ? ' (made for this file)' : ''}`);
            ext.said = true;
            if (ext.match || this.other < 0) {
                if (!this.better || !this.better.length) this.better = ext.cues;
                return;
            }
            this.better = this.better || [];
            const ref = this.stepRef();
            if (!this.better.length && !this.settled && this.sparse(ext.cues, ref)) {
                console.log(`${tag} en "${ext.release}" as it came: only ${ref.length} ${ref.lang} lines in the file to go by`);
                this.better = ext.cues;
            }
            if (ref.length < FIRST || ref.length < this.fitted + more(this.fitted, this.fitMap)) return;
            this.fitted = ref.length;
            const a = lineUp(ext.cues, ref, this.fitMap);
            console.log(`${tag} en "${ext.release}" against ${ref.length} ${ref.lang} lines by timing: ${a.anchors} on one, score ${a.score.toFixed(0)}` +
                (a.cues ? `, speed ${a.speed.toFixed(4)}, shift ${a.from.toFixed(1)} -> ${a.to.toFixed(1)} s` : a.misfit ? ', not this video' : ', no fit yet'));
            const share = a.cues ? a.score / ref.length : 0, most = Math.max(0, ...this.tried.map(t => t.share));
            if (a.cues && (this.settled || share >= most)) { this.better = a.cues; this.fitMap = a.map; }
            if (!this.settled && !ext.best && (a.misfit || (a.cues && ref.length >= opensubs.MIN_REF && share < LOOSE))) this.nextEnglish(share);
            return;
        }
        const ref = this.lines(0);
        if (ref.length < 20 || ref.length < this.fitted + 10) return;
        this.fitted = ref.length;
        const a = opensubs.align(ext.cues, ref);
        if (!a) return;
        if (ref.length >= this.noted + 40 || !a.cues) console.log(`${tag} OpenSubtitles "${ext.release}" against ${ref.length} caption lines: ${a.anchors} anchors` +
            (a.cues ? `, speed ${a.speed.toFixed(4)}, shift ${a.from.toFixed(1)} -> ${a.to.toFixed(1)} s` : ', too few, keeping the captions'));
        if (ref.length >= this.noted + 40) this.noted = ref.length;
        if (a.cues) { this.better = a.cues; this.fitMap = a.map; }
        else if (a.misfit && !this.better && !this.settled) this.nextEnglish(0);
    }

    readCues(k) {
        // a folder deleted under a live session (the other install's close after a handover, the idle sweep) has
        // no cues: an uncaught ENOENT here, from the translation's timer, stopped the service on 2026-11-24 14:51
        let names;
        try { names = fs.readdirSync(this.dir); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
        for (const f of names) {
            const run = new RegExp(`^sub${k}-(\\d+)[b-f]?\\.vtt$`).exec(f);
            if (!run) continue;
            // each run's subtitle times start at its -ss; shown in step with the video (mp4.js)
            const at = seekTime(this.m, this.m.bounds[+run[1]]);
            let file;
            try { file = fs.readFileSync(path.join(this.dir, f), 'utf8'); } catch (e) { continue; }
            for (const block of file.split(/\r?\n\r?\n/)) {
                // a line the run started inside is before its 0, and ffmpeg signs each field ("00:-1.-700" is
                // -1.7 s: media.js ffmpegArgs)
                const m = /^((?:-?\d+:){1,2}-?\d+\.-?\d+)\s+-->\s+((?:-?\d+:){1,2}-?\d+\.-?\d+)[^\n]*\n([\s\S]+)/m.exec(block);
                if (!m) continue;
                const start = at + vttSec(m[1]), end = at + vttSec(m[2]), text = m[3].trim();
                if (end <= start) continue;
                this.addCue(k, start, end, text, this.delay);
                if (k === this.ref && this.own) this.own.add(start, end, text);
            }
        }
        if (k !== this.ref || !this.own) return;
        if (this.allRead) this.own.hear(0, this.m.duration);
        for (const { job } of this.runs) if (job) this.own.hear(this.m.bounds[job.start], this.m.bounds[Math.min(job.cur, this.m.bounds.length - 1)]);
        this.own.save(this.delay);
    }

    // (start, end: on the file's own timeline)
    addCue(k, start, end, text, delay) {
        const cue = { start: start + (delay || 0), end: end + (delay || 0), text };
        this.cues[k].set(cue.start.toFixed(3) + '|' + text, cue);
    }

    // forgotten: its folder stays, cut down to where the player was (shelf.js)
    close() {
        this.closed = true;
        // (also when nobody had subtitles on: the next time may be different)
        if (this.own) try { this.readCues(this.ref); this.own.save(this.delay, true); } catch (e) { console.error(`own lines: ${e.message}`); }
        this.stop();
        // requests waiting for its segments get an answer now, not after WAIT_MS
        for (const w of this.waiters) { clearTimeout(w.timer); w.reject(new Error('closed')); }
        this.waiters = [];
        if (live.get(this.dir) === this) live.delete(this.dir);
    }
}

// the code here that decides what is in a segment (server.js keepCache: segments cut by other code don't mix)
const cutting = () => [Session.prototype.init, Run.prototype.start, Run.prototype.fragment, Session.prototype.index, Run.prototype.write]
    .map(String).join('\n') + SLACK_S;

// "[hh:]mm:ss.mmm" in seconds, each field with its own sign as ffmpeg writes times before 0 ("00:-1.-700")
function vttSec(t) {
    const f = t.split(/[:.]/).map(Number), ms = f.pop(), s = f.pop();
    return f.reduce((x, v) => x * 60 + v, 0) * 60 + s + ms / 1000;
}

function vtt(cues) {
    return cues.map(c => `${vttTime(c.start)} --> ${vttTime(c.end)}\n${c.text}\n`).join('\n');
}

function vttTime(t) {
    const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

module.exports = { Session, live, cutting };
