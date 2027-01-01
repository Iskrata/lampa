'use strict';
// The file's own subtitle lines, kept in cfg.subs from one evening to the next: a download from OpenSubtitles is lined up
// with them (session.js fit, osCues), and ffmpeg gives them only as it reads the film. Gone on with in the middle, a film
// starts with none, and the first segments of subtitles are asked for before there are enough. Desperate Housewives S4E15,
// 2027-01-01: two segments went out with the download's own times, 41 s late, though all 678 lines had been read the
// evening before.
//
// A file: { v, delay, heard: [tens of seconds of the film that have been read], lines: [[start, end, text]] }, the times
// without the video's reorder delay, which a session may find anew (mp4.js)
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const V = 1, MOST = 30000, SAME_S = 0.1, SAVE_MS = 10000;

class OwnLines {
    // stream: the track's ffprobe index, the same whatever else the torrent has (a place in media.subs isn't)
    constructor(hash, index, stream) {
        this.file = path.join(cfg.subs, `own-${hash.toLowerCase()}-${index}-${stream}.json`);
        this.lines = [];
        this.at = new Map();   // text -> its starts
        this.heard = new Set();
        this.delay = null;
        this.new = 0;
        this.saved = 0;
        this.read();
        this.new = 0;
    }

    read() {
        let o;
        try { o = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return; }
        if (!o || o.v !== V || !Array.isArray(o.lines)) return;
        if (this.delay == null) this.delay = o.delay;
        for (const [start, end, text] of o.lines) this.add(start, end, text);
        for (const t of o.heard || []) this.heard.add(t);
    }

    // (two runs give the same line a millisecond apart)
    add(start, end, text) {
        const at = this.at.get(text) || [];
        if (this.lines.length >= MOST || at.some(t => Math.abs(t - start) < SAME_S)) return;
        this.at.set(text, at.concat(start));
        this.lines.push([start, end, text]);
        this.new++;
    }

    hear(from, to) {
        for (let t = Math.ceil(from / 10); (t + 1) * 10 <= to; t++) if (!this.heard.has(t)) { this.heard.add(t); this.new++; }
    }

    // is this moment in a part that has been read?
    has(t) { return this.heard.has(Math.floor(t / 10)); }

    // With what another process wrote meanwhile (the two during a deploy). now: don't wait for SAVE_MS
    save(delay, now) {
        if (!this.new || !this.lines.length || (!now && Date.now() - this.saved < SAVE_MS)) return;
        this.saved = Date.now();
        if (delay != null) this.delay = delay;
        try {
            this.read();
            fs.mkdirSync(cfg.subs, { recursive: true });
            const tmp = `${this.file}.${process.pid}.tmp`, r = t => Math.round(t * 1000) / 1000;
            fs.writeFileSync(tmp, JSON.stringify({ v: V, delay: this.delay, heard: [...this.heard].sort((a, b) => a - b),
                lines: this.lines.map(l => [r(l[0]), r(l[1]), l[2]]).sort((a, b) => a[0] - b[0]) }));
            fs.renameSync(tmp, this.file);
            this.new = 0;
        } catch (e) { console.error(`own lines: ${e.message}`); }
    }
}

module.exports = { OwnLines };
