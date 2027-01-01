// Splits ffmpeg's fragmented MP4 output (-movflags frag_keyframe+empty_moov+default_base_moof: one
// moof+mdat per video keyframe) into the HLS init segment and fragments with their start time.
// ffmpeg starts every run's tracks at 0, each on its own; the player needs them at their place in the film,
// in sync. So each fragment's decode times (tfdt) are moved later:
//   video by `at.video`: the run starts at that keyframe, shown the file's reorder delay after it
//   other tracks by `at.audio` + the video's reorder delay: audio starts where ffmpeg was told to seek, and
//   is shown in step with the video, which is displayed `delay` after its decode time (B-frames)
// `at.delay` is the file's reorder delay from an earlier run (this run's own is `.delay`); videoSeconds is
// when the fragment's first keyframe is shown, on the film's timeline (the keyframe index's times).
// Holes in the sound are filled with silence on the way (fill).
// new Splitter({ onInit(buf), onFragment(videoSeconds, buf) }, { video, audio, delay }).push(chunk); .delay
'use strict';

function boxes(b, start, end, fn) {
    for (let i = start; i + 8 <= end;) {
        let size = b.readUInt32BE(i), head = 8;
        if (size === 1) { size = Number(b.readBigUInt64BE(i + 8)); head = 16; }
        if (size < head || i + size > end) return;
        fn(b.toString('latin1', i + 4, i + 8), i + head, i + size);
        i += size;
    }
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'moof', 'traf']);

// walk nested boxes, calling fn(type, start, end) for every leaf and container
function walk(b, start, end, fn) {
    boxes(b, start, end, (type, s, e) => { fn(type, s, e); if (CONTAINERS.has(type)) walk(b, s, e, fn); });
}

// every track's id, timescale and handler, from the init segment's moov
function tracks(moov) {
    const list = [];
    boxes(moov, 8, moov.length, (type, s, e) => {
        if (type !== 'trak') return;
        const t = {};
        walk(moov, s, e, (ty, a) => {
            if (ty === 'tkhd') t.id = moov.readUInt32BE(a + (moov[a] === 1 ? 20 : 12));
            if (ty === 'mdhd') t.scale = moov.readUInt32BE(a + (moov[a] === 1 ? 20 : 12));
            if (ty === 'hdlr') t.handler = moov.toString('latin1', a + 8, a + 12);
        });
        if (t.handler === 'soun') t.silence = silence(moov.subarray(s, e));
        list.push(t);
    });
    return list;
}

// A frame of silence in AAC-LC, by channel configuration, whatever the sample rate: ffmpeg 9.1's encoder on anullsrc at
// 48, 44.1 and 24 kHz (2027-01-01). None for other AAC or layouts: their holes stay
const SILENT = { 1: '00002007', 2: '21100000001c', 3: '000020010880000000e0', 4: '00002001088000000002002007',
    5: '00002001088000000023100000001c', 6: '00002001088000000023100000000c000000e0' };
function silence(trak) {
    let p = trak.indexOf('esds', 0, 'latin1') + 8;
    if (p < 8) return null;
    // descriptors: ES (3) > decoder config (4) > the AudioSpecificConfig (5)
    for (const [tag, skip] of [[3, 3], [4, 13], [5, 0]]) {
        if (trak[p++] !== tag) return null;
        while (trak[p++] & 0x80);
        p += skip;
    }
    return trak[p] >> 3 === 2 && SILENT[trak[p + 1] >> 3 & 15] ? Buffer.from(SILENT[trak[p + 1] >> 3 & 15], 'hex') : null;
}

const box = (type, parts) => {
    const b = Buffer.concat([Buffer.alloc(8), ...parts]);
    b.writeUInt32BE(b.length, 0); b.write(type, 4, 'latin1');
    return b;
};

// Silence where the sound has a hole. ffmpeg writes a hole as one very long frame, and players don't wait it out: they
// play the next frame right after it, so from there on the voices come before the lips, until the next seek. Desperate
// Housewives S4E15 (0bca0e21:15, 2027-01-01, "the voice is off"): its E-AC3 comes in blocks of 8 frames (0.26 s), and a
// run that starts at a keyframe inside one has no sound for its first 0.2 s. Played across such a start (1120 s), Chrome's
// sound went 200 ms ahead of the picture and stayed there. A film whose sound starts after its picture has one too
// (0.04-0.12 s, several of the films on ruby that day). frag: moof + mdat; returns it, or a new one with the
// hole as frames of silence (what is left over, under half a frame, goes to the last of them)
const LONG = 1.5;
function fill(frag, size, list) {
    const trafs = [], holes = [];
    boxes(frag, 8, size, (type, s, e) => {
        const t = { type, s, e, truns: [] };
        if (type === 'traf') boxes(frag, s, e, (ty, a, z) => {
            if (ty === 'tfhd') {
                const flags = frag.readUInt32BE(a) & 0xFFFFFF;
                let o = a + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
                t.track = list.find(x => x.id === frag.readUInt32BE(a + 4));
                if (flags & 8) { t.dur = frag.readUInt32BE(o); o += 4; }
                if (flags & 16) t.size = frag.readUInt32BE(o);
                t.based = !!(flags & 0x20000) && !(flags & 1);
            }
            if (ty === 'trun') t.truns.push({ a, z });
        });
        trafs.push(t);
    });
    const t = trafs.find(x => x.track && x.track.silence && x.based);
    if (!t) return { frag, size };
    for (const r of t.truns) {
        const flags = frag.readUInt32BE(r.a) & 0xFFFFFF, n = frag.readUInt32BE(r.a + 4), all = [];
        if (!(flags & 1)) return { frag, size };
        let o = r.a + 12 + (flags & 4 ? 4 : 0);
        const next = (bit, other) => { if (!(flags & bit)) return other; o += 4; return frag.readUInt32BE(o - 4); };
        for (let i = 0; i < n; i++) all.push([next(0x100, t.dur), next(0x200, t.size), next(0x400), next(0x800)]);
        Object.assign(r, { flags, list: all, at: frag.readInt32BE(r.a + 8) });
    }
    const durs = t.truns.flatMap(r => r.list.map(x => x[0])).sort((x, y) => x - y), frame = durs.length > 4 ? durs[durs.length >> 1] : 1024;
    if (!(durs[durs.length - 1] > frame * LONG)) return { frag, size };
    for (const r of t.truns) {
        let at = r.at;
        r.list = r.list.flatMap(x => {
            at += x[1];
            const more = x[0] > frame * LONG ? Math.round(x[0] / frame) - 1 : 0;
            if (!more) return [x];
            holes.push({ at, more });
            const quiet = Array.from({ length: more }, () => [frame, t.track.silence.length, x[2], x[3] === undefined ? undefined : 0]);
            quiet[more - 1][0] = x[0] - frame * more;
            return [[frame, ...x.slice(1)], ...quiet];
        });
    }
    // the moof again with the longer sample list, and everything after it that much later
    const write = grown => box('moof', trafs.map(x => x.type !== 'traf' ? frag.subarray(x.s - 8, x.e) : box('traf', (() => {
        const parts = [];
        boxes(frag, x.s, x.e, (ty, a, z) => {
            if (ty !== 'trun') return parts.push(frag.subarray(a - 8, z));
            const r = x === t && x.truns.find(y => y.a === a), b = r ? samples(r, frag) : Buffer.from(frag.subarray(a - 8, z));
            if (b.readUInt32BE(8) & 1) {
                const was = b.readInt32BE(16);
                b.writeInt32BE(was + grown + holes.filter(h => h.at <= was).reduce((m, h) => m + h.more * t.track.silence.length, 0), 16);
            }
            parts.push(b);
        });
        return parts;
    })())));
    const moof = write(write(0).length - size), parts = [moof];
    let from = size;
    for (const h of holes) { parts.push(frag.subarray(from, h.at), ...Array(h.more).fill(t.track.silence)); from = h.at; }
    parts.push(frag.subarray(from));
    const out = Buffer.concat(parts), mdat = out.length - moof.length;
    if (out.readUInt32BE(moof.length) === 1) out.writeBigUInt64BE(BigInt(mdat), moof.length + 8);
    else out.writeUInt32BE(mdat, moof.length);
    return { frag: out, size: moof.length };
}

// a trun with each sample's own duration and size
function samples(r, frag) {
    const flags = r.flags | 0x300, head = Buffer.alloc(8 + 4 + (flags & 4 ? 4 : 0)), n = r.list[0] ? 2 + (flags & 0x400 ? 1 : 0) + (flags & 0x800 ? 1 : 0) : 0;
    head.writeUInt32BE((frag[r.a] << 24 | flags) >>> 0, 0);
    head.writeUInt32BE(r.list.length, 4);
    head.writeInt32BE(r.at, 8);
    if (flags & 4) frag.copy(head, 12, r.a + 12, r.a + 16);
    const body = Buffer.alloc(r.list.length * n * 4);
    let o = 0;
    for (const x of r.list) for (const v of x) if (v !== undefined) o = body.writeUInt32BE(v, o);
    return box('trun', [head, body]);
}

// composition offset of the video's first sample in a moof (its trun), in seconds
function firstOffset(moof, list) {
    let track = null, off = null;
    walk(moof, 8, moof.length, (type, a) => {
        if (type === 'tfhd') { const id = moof.readUInt32BE(a + 4); track = list.find(t => t.id === id); }
        if (type !== 'trun' || off != null || !track || track.handler !== 'vide') return;
        const flags = moof.readUInt32BE(a) & 0xFFFFFF;
        if (!(flags & 0x800) || !moof.readUInt32BE(a + 4)) { off = 0; return; }
        let o = a + 8;
        for (const f of [0x1, 0x4, 0x100, 0x200, 0x400]) if (flags & f) o += 4;
        off = (moof[a] === 1 ? moof.readInt32BE(o) : moof.readUInt32BE(o)) / track.scale;
    });
    return off || 0;
}

// shift every track's decode time in a moof (in place); returns the video track's, in seconds
function retime(moof, list, shift) {
    let track = null, video = null;
    walk(moof, 8, moof.length, (type, a) => {
        if (type === 'tfhd') { const id = moof.readUInt32BE(a + 4); track = list.find(t => t.id === id); }
        if (type !== 'tfdt' || !track) return;
        const add = Math.round(shift(track) * track.scale);
        let t;
        if (moof[a] === 1) { t = Math.max(0, Number(moof.readBigUInt64BE(a + 4)) + add); moof.writeBigUInt64BE(BigInt(t), a + 4); }
        else { t = Math.max(0, moof.readUInt32BE(a + 4) + add); if (t > 0xFFFFFFFF) throw new Error('tfdt overflow'); moof.writeUInt32BE(t, a + 4); }
        if (track.handler === 'vide' && video == null) video = t / track.scale;
    });
    return video;
}

class Splitter {
    constructor(handlers, at) {
        this.h = handlers;
        this.at = at || { video: 0, audio: 0 };
        this.delay = null;
        this.chunks = [];   // unparsed output; joined only once a whole box is in (an mdat can be 30 MB)
        this.length = 0;
        this.init = [];
        this.tracks = null;
        this.moof = null;
    }

    push(chunk) {
        this.chunks.push(chunk);
        this.length += chunk.length;
        for (;;) {
            if (this.length < 16 && !(this.length >= 8 && this.peek(8).readUInt32BE(0) !== 1)) return;
            const head = this.peek(16);
            let size = head.readUInt32BE(0);
            if (size === 1) size = Number(head.readBigUInt64BE(8));
            if (size < 8) throw new Error('bad mp4 box');
            if (this.length < size) return;
            const all = Buffer.concat(this.chunks, this.length);
            this.box(all.toString('latin1', 4, 8), all.subarray(0, size));
            const rest = all.subarray(size);
            this.chunks = rest.length ? [rest] : [];
            this.length = rest.length;
        }
    }

    peek(n) {
        return this.chunks[0].length >= n ? this.chunks[0] : Buffer.concat(this.chunks, Math.min(n, this.length));
    }

    box(type, b) {
        if (!this.tracks) {
            if (type !== 'moov') { this.init.push(b); return; }    // ftyp (and anything before moov)
            this.init.push(b);
            this.tracks = tracks(b);
            this.h.onInit(Buffer.concat(this.init));
            return;
        }
        if (type === 'moof') { this.moof = b; return; }
        if (type === 'mdat' && this.moof) {
            const { frag, size } = fill(Buffer.concat([this.moof, b]), this.moof.length, this.tracks);   // a copy, safe to patch
            const moof = frag.subarray(0, size);
            if (this.delay == null) this.delay = firstOffset(moof, this.tracks);
            // keyframes don't all have the same composition offset (x265 open GOPs: 0.083 s and 0.25 s in one
            // file), so every run is lined up on the file's own delay (its first run's), not this run's first
            // keyframe: a run from a later segment then shows its frames when a run from the start would
            const lead = this.at.delay != null ? this.at.delay : this.delay;
            const shift = t => t.handler === 'vide' ? this.at.video + lead - this.delay : this.at.audio + lead;
            const decode = retime(moof, this.tracks, shift);
            // the keyframe's place in the film is when it is shown, not decoded: by decode time the fragment
            // starting at 10.427 s came out at 10.26 s and went into the segment before
            this.h.onFragment(decode + firstOffset(moof, this.tracks) - lead, frag);
            this.moof = null;
        }
    }
}

module.exports = { Splitter };
