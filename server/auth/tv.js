// A TV signs in with a phone that already is (README.md "Signing in a TV with a phone"): the TV's page shows a QR
// code, the phone opens its link and says yes. Two values, so that neither is enough alone:
//   code     in the QR code, public: names the pairing. It opens the phone's question, nothing else
//   secret   in the TV's HttpOnly cookie, never shown: the only thing that turns the phone's yes into a session
// Pairings live in memory: they last minutes, and after a restart the TV asks for a new one by itself.
'use strict';
const crypto = require('crypto');

const LIFE = 10 * 6e4;           // a code works this long
const FRESH = 2 * 6e4;           // with less than this left, someone opening the page gets a new code
const MAX = 300, MAX_ADDR = 10;  // anyone can open the sign-in page: the oldest pairing makes room

// browsers of TVs, sticks and consoles; one that says it is a computer has a link to the code on the sign-in page
const TV = /Tizen|Web0S|webOS|SMART-?TV|NetCast|Android ?TV|Google ?TV|BRAVIA|\bAFT[A-Z]|CrKey|VIDAA|HbbTV|NETTV|Viera|PlayStation|Xbox|TV Bro/i;
const PHONE = /iPhone|iPod|Android.*Mobile/i;
const NAMES = [[/Web0S|webOS|NetCast/i, 'LG TV'], [/Tizen|Maple/i, 'Samsung TV'], [/BRAVIA/i, 'Sony TV'], [/\bAFT[A-Z]/, 'Fire TV'],
    [/CrKey|Google ?TV/i, 'Google TV'], [/VIDAA/i, 'Hisense TV'], [/NETTV/i, 'Philips TV'], [/Viera/i, 'Panasonic TV'], [/PlayStation/i, 'PlayStation'],
    [/Xbox/i, 'Xbox'], [/Android ?TV|TV Bro/i, 'Android TV'], [/iPhone|iPad/i, 'iPhone or iPad'], [/Android/i, 'Android device'],
    [/Macintosh/i, 'Mac'], [/Windows/i, 'Windows computer'], [TV, 'TV']];
const nameOf = ua => (NAMES.find(n => n[0].test(ua)) || [0, 'Unknown browser'])[1];

const hash = s => crypto.createHash('sha256').update(String(s)).digest();
const random = n => crypto.randomBytes(n).toString('base64url');

// the generator Lampa ships; the host's setup puts a copy next to this file (only server/auth is installed there)
function generator() {
    for (const p of ['./qrcode.js', '../../vender/qrcode/qrcode.js']) {
        try { return require(p); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
    }
    return null;
}
const qrcode = generator();

// the code as inline SVG: black on white with the quiet zone scanners need, whatever the page's colors
function qr(text) {
    const q = qrcode(0, 'M'), pad = 4;
    q.addData(text); q.make();
    const n = q.getModuleCount(), size = n + 2 * pad;
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0, run = 0; x <= n; x++) {
        if (x < n && q.isDark(y, x)) run++;
        else if (run) { d += 'M' + (x - run + pad) + ' ' + (y + pad) + 'h' + run + 'v1h-' + run + 'z'; run = 0; }
    }
    return '<svg viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges" role="img" aria-label="QR code">' +
        '<path fill="#fff" d="M0 0h' + size + 'v' + size + 'H0z"/><path fill="#000" d="' + d + '"/></svg>';
}

function pairings(now) {
    const all = new Map();       // code → { code, secret (hashed), number, until, w, ok: null | { mark, w }, wake }
    const drop = p => { all.delete(p.code); if (p.wake) p.wake(); };

    function create(w) {
        for (const p of all.values()) if (p.until + LIFE < now()) drop(p);
        const mine = [...all.values()].filter(p => p.w.key === w.key);
        if (mine.length >= MAX_ADDR) drop(mine[0]);
        if (all.size >= MAX) drop(all.values().next().value);
        const secret = random(32);
        const p = { code: random(16), secret: hash(secret), number: String(crypto.randomInt(10000)).padStart(4, '0'), until: now() + LIFE, w: w, ok: null, wake: null };
        all.set(p.code, p);
        return { p: p, cookie: p.code + '.' + secret };
    }
    // the TV's own pairing, by its cookie
    function mine(cookie) {
        const i = String(cookie || '').indexOf('.'), p = i > 0 && all.get(cookie.slice(0, i));
        return p && crypto.timingSafeEqual(p.secret, hash(cookie.slice(i + 1))) ? p : null;
    }
    const live = p => !!p && now() < p.until;
    const find = code => { const p = all.get(String(code || '')); return live(p) ? p : null; };
    // resolves on the phone's yes, on another wait for the same TV, or after ms
    function wait(p, ms, gone) {
        if (p.wake) p.wake();
        if (p.ok) return Promise.resolve();
        return new Promise(done => {
            const end = () => { clearTimeout(timer); if (p.wake === end) p.wake = null; done(); };
            const timer = setTimeout(end, Math.max(0, Math.min(ms, p.until - now())));
            p.wake = end;
            gone(end);
        });
    }
    function approve(p, mark, w) { p.ok = { mark: mark, w: w }; if (p.wake) p.wake(); }
    return { create, mine, find, live, wait, approve, drop, fresh: p => p.until - now() > FRESH, count: () => all.size };
}

module.exports = { pairings, qr, nameOf, available: !!qrcode, isTv: ua => TV.test(ua), isPhone: ua => PHONE.test(ua) && !TV.test(ua), LIFE };
