// What to play from one torrent file: streams picked (video, English audio, English/Bulgarian/Russian/Italian text
// subtitles), the segment plan (cut at keyframes from the file's own index: Matroska Cues or the MP4 moov,
// else every SEGMENT_S), and the ffmpeg arguments that turn it into fragmented MP4 a browser plays (video copied,
// audio AAC unless it already is).
'use strict';
const path = require('path');
const { execFile } = require('child_process');
const mkv = require('./mkv');
const mp4 = require('./mp4index');
const source = require('./source');
const sidecar = require('./sidecar');
const cfg = require('./config');

const SEGMENT_S = 4;
const HEAD_MARGIN = 1 << 20;   // kept past the probe's read of the file's start (probe())
const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);
// a stream in a language (ISO 639-1), matched against the 2- and 3-letter tags and track titles
const LANGS = { en: /^(en|eng)$|english/i, ja: /^(ja|jpn)$|japanese/i, bg: /^(bg|bul)$|bulgarian|българск/i,
    ru: /^(ru|rus)$|russian|русск/i, it: /^(it|ita)$|italian/i };
// the subtitle languages offered, in the order the player lists them (Italian since 2026-12-31, the user's request)
const SUB_LANGS = ['en', 'bg', 'ru', 'it'];
const inLang = (s, lang) => !!LANGS[lang] && (LANGS[lang].test((s.tags && s.tags.language) || '') || LANGS[lang].test((s.tags && s.tags.title) || ''));
const english = s => inLang(s, 'en');
const subLang = s => SUB_LANGS.find(l => inLang(s, l));
const forced = s => !!(s.disposition && s.disposition.forced) || /forced/i.test((s.tags && s.tags.title) || '');
// a track of signs and songs only ("Signs & Songs", "English [Signs/Songs]"): no speech in it. Frieren S1E1's (EMBER) comes
// first and is flagged default, so it was "English" and the Bulgarian was translated from it (2026-12-31)
const signs = s => { const t = (s.tags && s.tags.title) || ''; return /\b(signs?|songs?|karaoke|s&s)\b/i.test(t) && !/full|dialog|complete|\bwith\b|\+/i.test(t); };
const commentary = s => /comment/i.test((s.tags && s.tags.title) || '') || (s.disposition && s.disposition.comment);

function ffprobe(url) {
    return new Promise((resolve, reject) => {
        execFile(cfg.ffprobe, ['-v', 'error', '-probesize', '20000000', '-analyzeduration', '3000000',
            '-show_format', '-show_streams', '-of', 'json', url], { maxBuffer: 16 << 20, timeout: 90000 },
        // why, not just "Command failed" (2026-10-20: a Vikings torrent that sent nothing for 90 s logged only that)
        (err, out, stderr) => err ? reject(new Error('ffprobe: ' + (err.killed ? 'no answer in 90 s (the torrent sent too little to read)' :
            'exit ' + err.code + ': ' + ((stderr || '').trim().split('\n').pop() || err.message)))) : resolve(JSON.parse(out)));
    });
}

// a track's language as ISO 639-1 ("ger", "deu" and "de" are one), '' when it doesn't say
const TITLED = { en: LANGS.en, ja: LANGS.ja, bg: LANGS.bg, ru: LANGS.ru, it: LANGS.it };
function langOf(s) {
    const tag = ((s.tags && s.tags.language) || '').trim(), title = (s.tags && s.tags.title) || '';
    const named = Object.keys(TITLED).find(l => TITLED[l].test(title));
    if (!tag || /^(und|mul|mis|zxx|unk)$/i.test(tag)) return named || '';
    try { return new Intl.Locale(tag.replace(/_/g, '-')).language || named || ''; } catch (e) { return named || ''; }
}
// the picture described for the blind: never what to play first
const described = s => { const t = (s.tags && s.tags.title) || ''; return !!(s.disposition && s.disposition.visual_impaired) || /descripti(on|ve)/i.test(t) || /\bAD\b/.test(t); };
const audioTracks = streams => streams.filter(s => s.codec_type === 'audio');
const audioLangs = streams => [...new Set(audioTracks(streams).filter(s => !commentary(s)).map(langOf))];

// The track in the language asked for (English unless the player asks for e.g. Japanese), else English, else the title's
// own language, else one that doesn't say its language, else what the file has first. Until 2026-12-31 the file's default
// track came right after the language asked for: Crunchyroll's A Silent Voice has German, Spanish, French, Italian and
// Japanese, every one of them marked default, and played and was downloaded in German
function pickAudio(streams, lang, original) {
    const audio = audioTracks(streams), clean = audio.filter(s => !commentary(s) && !described(s));
    const first = list => list.find(s => s.disposition && s.disposition.default) || list[0];
    for (const l of [lang, 'en', original, '']) {
        if (l == null) continue;
        const track = first(clean.filter(s => l ? inLang(s, l) || langOf(s) === l : !langOf(s)));
        if (track) return track;
    }
    return first(clean) || first(audio) || null;
}

// The tracks a download keeps, the one that plays by itself first: that one, then English, the title's own language and
// the languages the subtitles come in, one each. Dubs in other languages, comments and descriptions stay out: 100-400 MB
// each on a phone
function keepAudio(streams, lang, original) {
    const main = pickAudio(streams, lang, original), out = main ? [main] : [];
    for (const l of [lang, 'en', original, ...SUB_LANGS]) {
        if (!l || out.some(s => langOf(s) === l || inLang(s, l))) continue;
        const t = pickAudio(streams, l);
        if (t && (langOf(t) === l || inLang(t, l)) && !out.includes(t)) out.push(t);
    }
    return out;
}

// Subtitle files that come with the torrent (sidecar.js), one per language the file has none inside: a full one
// before a forced one, plain before SDH. `sidecar` is the torrent file's id; they have no stream `index`. A name
// with no language in it ("<video>.srt") is English. "it" is Italian only at the name's end ("Film.it.srt",
// "Film.it.forced.srt"), not in an episode's title ("As It Was.srt").
const FLAG = /^(forced|sdh|hi|cc|full|\d+)$/;
function fileLang(words) {
    const last = words.filter(w => !FLAG.test(w)).pop();
    const lang = SUB_LANGS.find(l => words.some(w => LANGS[l].test(w) && (w !== 'it' || w === last)));
    return lang || (words.some(w => /\p{L}/u.test(w)) ? null : 'en');
}
async function sidecars(hash, index, inside) {
    const found = (await sidecar.files(hash, index).catch(e => { console.error(`sidecar ${hash.slice(0, 8)}:${index}: ${e.message}`); return []; }))
        .map(f => ({ sidecar: f.id, tags: { title: '' }, disposition: { forced: f.words.includes('forced') ? 1 : 0 },
            sdh: f.words.some(w => /^(sdh|hi|cc)$/.test(w)),
            lang: fileLang(f.words) }));
    return SUB_LANGS.filter(l => !inside.some(s => s.lang === l)).map(l => found.filter(f => f.lang === l)
        .sort((x, y) => forced(x) - forced(y) || x.sdh - y.sdh)[0]).filter(Boolean);
}

// segment start times, plus the end: [0, b1, b2, ..., duration]
function plan(keys, duration) {
    const b = [0];
    if (keys) {
        for (const t of keys) if (t - b[b.length - 1] >= SEGMENT_S && duration - t >= 1) b.push(t);
    } else {
        for (let t = SEGMENT_S; t < duration - 1; t += SEGMENT_S) b.push(t);
    }
    b.push(duration);
    return b;
}

// RFC 6381 codec strings for the HLS master playlist
function videoCodec(v) {
    const level = v.level > 0 ? v.level : 120;
    if (v.codec_name === 'hevc') return /10/.test(v.profile || '') ? `hvc1.2.4.L${level}.B0` : `hvc1.1.6.L${level}.B0`;
    if (v.codec_name === 'h264') {
        const p = { Baseline: 0x42, 'Constrained Baseline': 0x42, Main: 0x4D, High: 0x64, 'High 10': 0x6E }[v.profile] || 0x64;
        const hex = n => n.toString(16).padStart(2, '0').toUpperCase();
        return `avc1.${hex(p)}00${hex(v.level > 0 ? v.level : 40)}`;
    }
    if (v.codec_name === 'av1') return 'av01.0.08M.08';
    if (v.codec_name === 'vp9') return 'vp09.00.40.08';
    return null;
}

const PLAYABLE_VIDEO = new Set(['hevc', 'h264', 'av1', 'vp9']);

// the probe and the keyframe index, read through source.js the first time (which keeps what they read), from
// its disk after that: { info, keys, mp4, took }
async function probe(hash, index) {
    const kept = source.probe(hash, index);
    if (kept) return Object.assign({ took: { probe: 0, index: 0, kept: true } }, kept);
    const url = source.url(hash, index, true);
    const none = () => null, failed = {};
    // how long each read took, for the log (README "Why starting takes longer than a seek")
    const t0 = Date.now(), took = {}, timed = (k, p) => p.finally(() => { took[k] = (Date.now() - t0) / 1000; });
    const [info, mkvKeys, mp4Keys] = await Promise.all([timed('probe', ffprobe(url)),
        timed('mkv', mkv.keyframes(url).catch(() => failed)), timed('mp4', mp4.keyframes(url).catch(() => failed))]);
    // OpenSubtitles' file hash reads the last 64 KiB (opensubs.js moviehash): kept with the rest. The index at
    // the end has usually brought that piece in already
    const size = parseInt(info.format && info.format.size, 10);
    const read = (a, z) => fetch(url, { headers: { Range: `bytes=${a}-${z}` } }).then(r => r.arrayBuffer()).catch(none);
    if (size > 65536) await read(size - 65536, size - 1);
    // ffmpeg reads a little past where ffprobe stopped (68 KB for Friends S01E01, in the next 16 MiB piece: 4 s on
    // a reopen, 2026-10-20). Not waited for: past the pieces the probe brought in, it may wait for another one
    const head = source.headEnd(hash, index);
    if (head && head < size) read(head, Math.min(size, head + HEAD_MARGIN) - 1);
    const ok = k => k !== failed && k;
    const keys = ok(mkvKeys) || ok(mp4Keys) || null, mp4Index = !ok(mkvKeys) && !!ok(mp4Keys);
    // an index that couldn't be read this time (the torrent stopped sending) isn't kept as "no index": the
    // next open reads it again
    if (keys || (mkvKeys !== failed && mp4Keys !== failed)) source.probe(hash, index, { info, keys, mp4: mp4Index });
    return { info, keys, mp4: mp4Index, took: { probe: took.probe, index: mp4Index ? took.mp4 : took.mkv } };
}

// how a track goes into an MP4: AAC as it is up to 5.1, anything else made into it
const isAac = s => s.codec_name === 'aac' && (s.channels || 2) <= 6;
const channelsOf = s => Math.min(s.channels || 2, 6) > 2 ? 6 : 2;

// original: the title's own language when known (pick.js original): plays when there is no track in `lang` or English
async function load(hash, index, lang, original) {
    const url = source.url(hash, index);
    const { info, keys, mp4: mp4Index, took } = await probe(hash, index);
    const streams = info.streams || [];
    const video = streams.find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
    if (!video) throw new Error('no video stream');
    if (!PLAYABLE_VIDEO.has(video.codec_name)) throw new Error('video codec not playable in a browser: ' + video.codec_name);
    const audio = pickAudio(streams, lang, original), kept = keepAudio(streams, lang, original);
    // English first (subtitle 0 is the one OpenSubtitles' are lined up with), then Bulgarian, Russian, Italian.
    // A "forced" track has only the lines for speech in another language: left out where the language has a
    // full one (TYSON S01 by TBK lists English Forced first, and the player showed it: empty, 2026-10-20)
    const text = streams.filter(s => s.codec_type === 'subtitle' && TEXT_SUBS.has(s.codec_name) && subLang(s) && !signs(s) && !commentary(s))
        .map(s => Object.assign({ lang: subLang(s) }, s));
    const subs = text.filter(s => !forced(s) || !text.some(f => f.lang === s.lang && !forced(f)))
        .concat(await sidecars(hash, index, text))
        .sort((x, y) => SUB_LANGS.indexOf(x.lang) - SUB_LANGS.indexOf(y.lang));
    const duration = parseFloat(info.format.duration) || 0;
    if (!duration) throw new Error('unknown duration');
    const bitrate = parseInt(info.format.bit_rate, 10) || 8e6;
    const aac = !audio || isAac(audio);
    // ffmpeg seeks 3/23 s before -ss for inputs with B-frames, unless the container seeks by presentation
    // time (MP4 does, Matroska doesn't): its DTS heuristic, fftools/ffmpeg_demux.c. From exactly a keyframe
    // that lands on the one before, so ask for just past it (the next keyframe can't be within 0.011 s).
    const heuristic = !mp4Index && video.has_b_frames > 0;
    return {
        hash, index, lang, url, duration, video, audio, subs,
        took,
        // audio not in English (e.g. anime in Japanese): the English subtitles come on by themselves
        subsOn: !!audio && !english(audio),
        seekPast: heuristic ? 3 / 23 + 0.011 : 0.001,
        // the AAC encoder puts 1024 samples of priming before the first real one
        audioLead: audio && !aac ? 1024 / (parseInt(audio.sample_rate, 10) || 48000) : 0,
        bounds: plan(keys, duration), cuesUsed: !!keys,
        bandwidth: Math.round(bitrate * 1.1),
        codecs: [videoCodec(video), audio ? 'mp4a.40.2' : null].filter(Boolean).join(','),
        resolution: video.width && video.height ? `${video.width}x${video.height}` : null,
        // Safari fails an HDR10 variant listed without it ("Media failed to decode", macOS Safari and the iOS 27
        // simulator, 2026-10-19); with it, Safari skips the variant where it can't show HDR video, and
        // desktop/compat.js plays the media playlist there
        videoRange: { smpte2084: 'PQ', 'arib-std-b67': 'HLG' }[video.color_transfer] || 'SDR',
        audioArgs: !audio ? [] : aac ? ['-c:a', 'copy'] :
            ['-c:a', 'aac', '-ac', String(channelsOf(audio)), '-b:a', channelsOf(audio) > 2 ? '384k' : '192k'],
        langs: audioLangs(streams), kept,
        // the language of each of those; one untagged track is the title's own when that is English (dubs into English say so)
        spoken: kept.map(s => langOf(s) || (kept.length === 1 && audioTracks(streams).length === 1 && original === 'en' ? 'en' : '')),
        // the track that plays is neither in `lang` nor English; a guess when the title's own language isn't known
        foreign: !!audio && !inLang(audio, lang) && !english(audio), guessed: !!audio && !original && !inLang(audio, lang) && !english(audio)
    };
}

// where ffmpeg is told to start for a segment starting at `start`: to the millisecond, as ffmpegArgs passes it,
// so a run's subtitle cues land on the same times as another run's (session.js readCues keys them by start)
const seekTime = (m, start) => start > 0 ? Math.round((start + m.seekPast) * 1000) / 1000 : 0;

// ffmpeg arguments: fragmented MP4 to stdout from segment start, plus one WebVTT file per subtitle.
// Every output starts at time 0 (the MP4 muxer rebases even with -copyts): session.js moves the fragments
// to their place in the film, and the subtitle cues by seekTime(). With opts.file: the whole film as one
// plain MP4 file instead (download.js), with every track of m.kept, each saying its language (an iPhone's menu shows it).
function fileAudio(m) {
    const a = [];
    m.kept.forEach((s, k) => {
        a.push(`-c:a:${k}`, isAac(s) ? 'copy' : 'aac');
        // the sound is what a download waits for, not the torrent: A Silent Voice came in 106 s, and its two 5.1 tracks ran at 5
        // times its length on ruby. "fast" takes 3.0 s for 2 min of one, the default 6.8, and is no further from the original
        // (asdr per channel 24.6 23.8 25.8 26.4 27.4 dB against 20.9 19.9 25.0 24.8 25.8; ruby, 2026-12-31)
        if (!isAac(s)) a.push(`-aac_coder:a:${k}`, 'fast', `-ac:a:${k}`, String(channelsOf(s)), `-b:a:${k}`, channelsOf(s) > 2 ? '384k' : '192k');
        const lang = m.spoken[k];
        if (lang) a.push(`-metadata:s:a:${k}`, `language=${iso3(lang, s)}`);
        a.push(`-disposition:a:${k}`, k ? '0' : 'default');
    });
    return a;
}
// MP4 has three-letter language codes: the file's own, or for a two-letter one the usual
const ISO3 = { en: 'eng', ja: 'jpn', bg: 'bul', ru: 'rus', fr: 'fra', de: 'deu', es: 'spa', it: 'ita', ko: 'kor', zh: 'zho', pt: 'por', da: 'dan',
    sv: 'swe', no: 'nor', nb: 'nor', fi: 'fin', nl: 'nld', pl: 'pol', tr: 'tur', hi: 'hin', ar: 'ara', he: 'heb', el: 'ell', cs: 'ces', hu: 'hun',
    ro: 'ron', th: 'tha', uk: 'ukr', sr: 'srp', hr: 'hrv', fa: 'fas', is: 'isl' };
const iso3 = (lang, s) => ISO3[lang] || (/^[a-z]{3}$/i.test((s.tags && s.tags.language) || '') ? s.tags.language.toLowerCase() : 'und');

function ffmpegArgs(m, start, opts) {
    const a = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-probesize', '20000000', '-analyzeduration', '3000000'];
    if (start > 0) a.push('-ss', seekTime(m, start).toFixed(3));
    a.push('-i', m.url, '-map', `0:${m.video.index}`);
    for (const s of opts.file ? m.kept : [m.audio].filter(Boolean)) a.push('-map', `0:${s.index}`);
    a.push('-c:v', 'copy');
    if (m.video.codec_name === 'hevc') a.push('-tag:v', 'hvc1');
    a.push(...(opts.file ? fileAudio(m) : m.audioArgs));
    if (opts.duration) a.push('-t', String(opts.duration));
    // no chapters/metadata: chapters become an extra track once past the first one, and every run's tracks
    // must match the one init segment
    a.push('-map_chapters', '-1', '-map_metadata', '-1', '-max_muxing_queue_size', '4096', '-f', 'mp4');
    a.push(...(opts.file ? [opts.file] : ['-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1']));
    // (a subtitle file of the torrent, sidecar.js, isn't in this input: null)
    // -avoid_negative_ts disabled: a run starting inside a line gets that line before its 0, and by default
    // ffmpeg moved the whole run's cues later by that much (measured 2026-11-18 with ffmpeg 8.1 on the Mac and
    // ruby's 8.1.2: -ss 31.2 into a line from 30.3 put every cue 0.9 s late), so session.js kept a second, late
    // copy of each line that another run had read. Now that line comes out negative ("00:-1.-700"), readCues
    // reads the sign.
    (opts.subFiles || []).forEach((file, k) => file &&
        a.push('-map', `0:${m.subs[k].index}`, '-c:s', 'webvtt', '-flush_packets', '1', '-avoid_negative_ts', 'disabled', '-f', 'webvtt', file));
    return a;
}

// the WebVTT files ffmpeg writes from segment-run `n` in `dir`: one per subtitle inside the file, null for a sidecar
const subFiles = (m, dir, n) => m.subs.map((s, k) => s.sidecar == null ? path.join(dir, `sub${k}-${n}.vtt`) : null);

module.exports = { load, ffmpegArgs, seekTime, subFiles, pickAudio, keepAudio, audioLangs, langOf, fileLang, SUB_LANGS };
