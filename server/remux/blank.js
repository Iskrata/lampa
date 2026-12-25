// A black, silent stream as long as the film: the SDR variant of an HDR film's AirPlay master (server.js airMaster).
// Safari on a screen without HDR loads nothing from a master whose only variant is HDR, and Apple's HLS rules ask for
// an SDR one beside it. The phone never shows it: the picture is on the TV, which gets the HDR variant alone.
// One H.264 frame per segment (320x180, made with x264) and silent AAC, written here: no ffmpeg, no disk.
'use strict';

const AVCC = Buffer.from('014d400dffe1001b674d400ddc1419f9f016a04040280000030008000003001078a15c01000568ee0f2c80', 'hex');
const FRAME = Buffer.from('0000003965888404bffef7addf814dc32b356bba5738b4cbab94343d51f694a678b6480064058bd44115486f1cf2a049c00002a0149b2c0426535e34b9', 'hex');
const SILENCE = Buffer.from('21100000001c', 'hex');   // 1024 samples, stereo
const W = 320, H = 180, SCALE = 90000, RATE = 48000, FRAME_SAMPLES = 1024;
const CODECS = 'avc1.4D400D,mp4a.40.2';

const u8 = (...n) => Buffer.from(n);
const u16 = (...n) => { const b = Buffer.alloc(2 * n.length); n.forEach((x, i) => b.writeUInt16BE(x, 2 * i)); return b; };
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, 4 * i)); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const str = s => Buffer.from(s, 'latin1');
const box = (type, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([u32(b.length + 8), str(type), b]); };
const full = (type, version, flags, ...parts) => box(type, u32(version << 24 | flags), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

function trak(id, video) {
    const entry = video ?
        box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(W, H), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xFFFF),
            box('avcC', AVCC), box('colr', str('nclx'), u16(1, 1, 1), u8(0))) :
        box('mp4a', Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(2, 16, 0, 0), u32(RATE * 65536), full('esds', 0, 0,
            // ES > decoder config (AAC, audio) > AudioSpecificConfig (LC, 48 kHz, stereo); SL config
            u8(3, 25, 0, 1, 0, 4, 17, 0x40, 0x15, 0, 0, 0), u32(2000, 2000), u8(5, 2, 0x11, 0x90, 6, 1, 2)));
    const table = t => full(t, 0, 0, u32(0));
    return box('trak',
        full('tkhd', 0, 3, u32(0, 0, id, 0, 0, 0, 0), u16(0, 0, video ? 0 : 0x100, 0), MATRIX, u32(video ? W * 65536 : 0, video ? H * 65536 : 0)),
        box('mdia', full('mdhd', 0, 0, u32(0, 0, video ? SCALE : RATE, 0), u16(0x55C4, 0)),
            full('hdlr', 0, 0, u32(0), str(video ? 'vide' : 'soun'), u32(0, 0, 0), u8(0)),
            box('minf', video ? full('vmhd', 0, 1, u16(0, 0, 0, 0)) : full('smhd', 0, 0, u32(0)),
                box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
                box('stbl', full('stsd', 0, 0, u32(1), entry), table('stts'), table('stsc'), full('stsz', 0, 0, u32(0, 0)), table('stco')))));
}

const INIT = Buffer.concat([
    box('ftyp', str('iso6'), u32(1), str('iso6cmfcmp41')),
    box('moov', full('mvhd', 0, 0, u32(0, 0, 1000, 0, 0x10000), u16(0x100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(3)),
        trak(1, true), trak(2, false),
        box('mvex', full('trex', 0, 0, u32(1, 1, 0, 0, 0)), full('trex', 0, 0, u32(2, 1, FRAME_SAMPLES, SILENCE.length, 0))))
]);

// segment n of a film cut at `from`..`to` seconds
function segment(n, from, to) {
    const v0 = Math.round(from * SCALE), v1 = Math.round(to * SCALE);
    const a0 = Math.ceil(from * RATE / FRAME_SAMPLES), count = Math.max(1, Math.ceil(to * RATE / FRAME_SAMPLES) - a0);
    const traf = (id, time, trun) => box('traf', full('tfhd', 0, 0x20000, u32(id)), full('tfdt', 1, 0, u64(time)), trun);
    // (trun flags: data offset; the video's one sample has its duration, size and sync flag, the audio's come from trex)
    const moof = at => box('moof', full('mfhd', 0, 0, u32(n + 1)),
        traf(1, v0, full('trun', 0, 0x701, u32(1, at, v1 - v0, FRAME.length, 0x02000000))),
        traf(2, a0 * FRAME_SAMPLES, full('trun', 0, 0x1, u32(count, at + FRAME.length))));
    return Buffer.concat([box('styp', str('msdh'), u32(0), str('msdhcmfc')), moof(moof(0).length + 8),
        box('mdat', FRAME, Buffer.alloc(count * SILENCE.length, SILENCE))]);
}

module.exports = { INIT, segment, CODECS, RESOLUTION: `${W}x${H}` };
