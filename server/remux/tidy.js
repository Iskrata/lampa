'use strict';
// Subtitle lines as ffmpeg makes them out of an ASS track, made readable. Anime releases draw with their subtitles: a sign
// or a song is a line per video frame or per syllable, and drawings are lines of coordinates. ffmpeg's WebVTT keeps all of
// that as text. A Silent Voice ([Judas], 2026-12-31): 8119 lines, among them "m 0 0 l 2 0 l 2 2 l 0 2",
// "{=18}Quit job" 0.04 s at a time and a song as "ku", "ra", "tsu" on top of each other; the player showed them as they came.

// What ASS keeps in braces is never on screen: styling ({=18}, {*\blur1.86}, {\an8}) and the subtitlers' notes
// ("That's quite rude.{9v - added "quite"}"). Elsewhere only styling is that
const BRACES = /\{[^{}]*\}/g, TAGS = /\{(?:=\d*|[\\*][^{}]*)\}/g;
const DRAWING = /^m\s+-?[\d.]+\s+-?[\d.]+(?:\s+(?:[mnlbspc]|-?[\d.]+))*$/i;
// a sign drawn with a font of symbols reads as noise: "P3cmCn8aUpUoDQ", "!wkQ'e9nQu64r" (Frieren S1E1)
const SYMBOLS = text => /^\S{8,}$/.test(text) && /[a-z]\d+[a-z]/i.test(text) && (text.match(/[a-z][A-Z]/g) || []).length > 1;
const plain = text => text.replace(/<[^>]*>/g, '').trim();
const FRAME_S = 0.1;     // the same text again within this is the same line, drawn frame by frame
const SHORT_S = 0.2;     // shorter than this can't be read
const PIECES = 4;        // so many single words on at once are a song cut up

// how many of the sorted times are at or before t
function upTo(times, t) {
    let a = 0, z = times.length;
    while (a < z) { const m = (a + z) >> 1; if (times[m] <= t) a = m + 1; else z = m; }
    return a;
}

// cues: { start, end, text }, any order; ass: they come from an ASS track -> new ones, by start
function tidy(cues, ass) {
    const out = [], open = new Map();
    for (const c of cues.slice().sort((a, b) => a.start - b.start)) {
        const text = c.text.replace(ass ? BRACES : TAGS, '').trim(), said = plain(text);
        if (!said || DRAWING.test(said) || (ass && said.split('\n').every(SYMBOLS))) continue;
        const last = open.get(said);
        if (last && c.start <= last.end + FRAME_S) { last.end = Math.max(last.end, c.end); continue; }
        const cue = { start: c.start, end: c.end, text };
        open.set(said, cue);
        out.push(cue);
    }
    const words = out.filter(c => !/\s/.test(plain(c.text)));
    const starts = words.map(c => c.start), ends = words.map(c => c.end).sort((a, b) => a - b);
    const pieces = new Set(words.filter(c => { const t = (c.start + c.end) / 2; return upTo(starts, t) - upTo(ends, t) >= PIECES; }));
    return out.filter(c => c.end - c.start >= SHORT_S && !pieces.has(c));
}

// The lines one after the other, those on at the same time as one: an MP4's subtitle track shows one at a time, and
// ffmpeg gives a line that starts with another no time at all (4409 of 4921 in Frieren S1E1, 2026-12-31).
function single(cues) {
    const list = cues.slice().sort((a, b) => a.start - b.start), out = [];
    const times = [...new Set(list.flatMap(c => [c.start, c.end]))].sort((a, b) => a - b);
    let next = 0, on = [];
    for (let i = 0; i < times.length - 1; i++) {
        const from = times[i], to = times[i + 1];
        while (next < list.length && list[next].start <= from) on.push(list[next++]);
        on = on.filter(c => c.end > from);
        const text = [...new Set(on.map(c => c.text))].slice(0, 3).join('\n'), last = out[out.length - 1];
        if (!text) continue;
        // (a sliver between two lines goes to the one before)
        if (last && last.end === from && (last.text === text || to - from < FRAME_S)) last.end = to;
        else out.push({ start: from, end: to, text });
    }
    return out;
}

// A line of three rows or more laid out again in fewer, of up to ROW letters. DVD captions are broken every 32: "Mom, guess
// what? Dad's / coming to my senior / recital next week." (Desperate Housewives S4E15) filled a third of the picture;
// three in ten lines of that download have three rows or more, and since 2026-12-31 DVD ones are often the better fit.
// Two speakers, a song, a name or a sound in brackets keep a row of their own. Where it can't be fewer, as it was
const ROW = 42;
const OWN_ROW = /^(?:[-\u2013\u2014](?![-\u2013\u2014])|[\u266a\u266b#(\[]|[\p{Lu}][\p{Lu}\d .'&-]+:)/u;
function rewrap(text) {
    const rows = text.split(/\r?\n/).map(r => r.trim()).filter(Boolean);
    if (rows.length < 3) return text;
    const parts = [];
    for (const r of rows) {
        const before = parts.length && plain(parts[parts.length - 1].join(' '));
        if (!parts.length || OWN_ROW.test(plain(r)) || /[)\]\u266a\u266b]$/.test(before)) parts.push([r]);
        else parts[parts.length - 1].push(r);
    }
    const out = parts.flatMap(p => p.length > 1 ? layout(p.join(' ')) || p : p);
    return out.length < rows.length ? out.join('\n') : text;
}

// one sentence or more in as few rows as it takes, about as long as each other, best broken after a comma or a full stop
function layout(text) {
    const words = text.match(/(?:<[^>]*>|[^\s<]|<(?![^>]*>))+/g) || [], size = words.map(w => plain(w).length);
    const long = (a, z) => size.slice(a, z).reduce((x, y) => x + y + (y ? 1 : 0), -1);
    const all = long(0, words.length);
    for (let n = Math.ceil(all / ROW) || 1; n <= 4; n++) {
        // best[k]: the cheapest way to have the first k words in the rows so far
        let best = [{ cost: 0, rows: [] }];
        for (let row = 1; row <= n; row++) {
            const next = [];
            for (let z = 1; z <= words.length; z++) for (let a = 0; a < z; a++) {
                const l = long(a, z);
                if (!best[a] || l > ROW) continue;
                const stop = z < words.length && !/[.,!?:;\u2026]["'\u201d\u2019]?$/.test(plain(words[z - 1]));
                const cost = best[a].cost + (l - all / n) ** 2 + (stop ? 40 : 0);
                if (!next[z] || cost < next[z].cost) next[z] = { cost, rows: best[a].rows.concat(words.slice(a, z).join(' ')) };
            }
            best = next;
        }
        if (best[words.length]) return best[words.length].rows;
    }
    return null;
}

module.exports = { tidy, single, rewrap };
