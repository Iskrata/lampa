// What stays on disk of a file nobody plays any more (README "Kept for the next time"): the segments around where
// the player last was, so going on with it the next day starts from disk while the torrent finds its peers again.
// Until 2026-12-22 a session's whole folder went after 2 h: Desperate Housewives S4E12, paused at 1055.8 s on 12-21
// 09:08 UTC with the video after it made, was cold the next day, and Play waited 18 s (the app was opened 20 s before
// Play, so the browser's warm-up had a 4 s start).
//   sweep(root, current, live): root holds a folder per version of the segment code, `current` the one in use; live:
//   the folders of open sessions, left alone
'use strict';
const fs = require('fs');
const path = require('path');

// IDLE_MS: a folder untouched this long isn't being played (a TV on AirPlay asks for nothing while paused).
// The player's last request is ahead of the picture by what it had buffered, so what is kept starts well behind it:
// BEHIND segments, what Session.prune leaves there. AHEAD: about 2 min more.
const IDLE_MS = 2 * 3600e3, BEHIND = 40, AHEAD = 20;
// all of it together, how long, and the free space below which the oldest go (session.js makes video far ahead only
// with 25 GB free, so what is kept here never costs it that)
const MAX_BYTES = 15e9, MAX_MS = 14 * 86400e3, MIN_FREE = 30e9;

const rm = dir => fs.rmSync(dir, { recursive: true, force: true });
const each = dir => fs.readdirSync(dir, { withFileTypes: true });

// when anything in it was last written (its files' times: trimming changes the folder's own)
function newest(dir) {
    let t = 0;
    for (const d of each(dir)) t = Math.max(t, d.isDirectory() ? newest(path.join(dir, d.name)) : fs.statSync(path.join(dir, d.name)).mtimeMs);
    return t || fs.statSync(dir).mtimeMs;
}

// one idle folder cut down to what is kept: { dir, bytes, used }, or null when nothing of it is worth keeping
function trim(dir) {
    const placed = path.join(dir, 'place.json');
    let p;
    try { p = JSON.parse(fs.readFileSync(placed, 'utf8')); } catch (e) { return null; }
    if (!(p.n >= 0) || p.n >= p.last) return null;   // played to its end
    let bytes = 0, segs = 0;
    for (const f of fs.readdirSync(dir)) {
        const file = path.join(dir, f), m = /^seg(\d+)\.m4s$/.exec(f);
        // (also: where other devices were)
        if ((m && ![p.n].concat(p.also || []).some(n => +m[1] >= n - BEHIND && +m[1] <= n + AHEAD)) || f.endsWith('.tmp')) { fs.rmSync(file, { force: true }); continue; }
        if (m) segs++;
        bytes += fs.statSync(file).size;
    }
    return segs ? { dir, bytes, used: fs.statSync(placed).mtimeMs } : null;
}

function sweep(root, current, live, opts) {
    const o = Object.assign({ now: Date.now(), maxBytes: MAX_BYTES, free: () => { const d = fs.statfsSync(root); return d.bavail * d.bsize; } }, opts);
    const idle = dir => o.now - newest(dir) > IDLE_MS;
    const attempt = (dir, f) => { try { return f(); } catch (e) { console.error(`cache ${path.basename(dir)}: ${e.message}`); return null; } };
    for (const d of each(root)) {
        const dir = path.join(root, d.name);
        // another version's segments don't mix with this one's; the process handing over may still write them
        if (d.isDirectory() && dir !== current) attempt(dir, () => idle(dir) && rm(dir));
    }
    const kept = [];
    for (const d of each(current)) {
        const dir = path.join(current, d.name);
        if (!d.isDirectory() || live.has(dir)) continue;
        attempt(dir, () => {
            if (!idle(dir)) return;
            const k = trim(dir);
            if (k) kept.push(k); else rm(dir);
        });
    }
    let total = 0;
    kept.sort((a, b) => b.used - a.used).forEach(k => { total += k.bytes; k.total = total; });
    // the oldest first, until all three limits hold
    for (const k of kept.reverse()) {
        if (k.total <= o.maxBytes && o.now - k.used <= MAX_MS && o.free() >= MIN_FREE) break;
        attempt(k.dir, () => rm(k.dir));
        k.gone = true;
    }
    return kept.filter(k => !k.gone);
}

module.exports = { sweep };
