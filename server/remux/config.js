// Settings, from the environment (the Windows service sets them; see server/remux/README.md).
'use strict';
const os = require('os');
const path = require('path');

function lanBase() {
    const e = process.env.REMUX_LAN_BASE;
    if (e) return e === 'off' ? '' : e.replace(/\/$/, '');
    if (!process.env.REMUX_SLOT) return '';
    for (const list of Object.values(os.networkInterfaces()))
        for (const a of list || []) if (a.family === 'IPv4' && !a.internal && /^(192\.168|10)\./.test(a.address)) return `http://${a.address}/ts`;
    return '';
}

module.exports = {
    port: parseInt(process.env.REMUX_PORT || '8092', 10),
    host: process.env.REMUX_HOST || '127.0.0.1',
    // Handover between two installs (README "Restarts"): this install's name ("a", "b"), the file naming the
    // install a deploy made current (one that isn't stays idle when Windows starts it), and the other one's port
    slot: process.env.REMUX_SLOT || '',
    activeFile: process.env.REMUX_ACTIVE || '',
    peerPort: parseInt(process.env.REMUX_PEER_PORT || '0', 10),
    // this server's address on the home network, where an AirPlay TV at home is sent (server.js lanRedirect): set,
    // or as the Windows service (a slot) the first private IPv4 with Caddy's /ts prefix; 'off' for none
    lanBase: lanBase(),
    torrserver: (process.env.TORRSERVER || 'http://127.0.0.1:8090').replace(/\/$/, ''),
    ffmpeg: process.env.FFMPEG || 'ffmpeg',
    ffprobe: process.env.FFPROBE || 'ffprobe',
    cache: process.env.REMUX_CACHE || path.join(os.tmpdir(), 'lampa-remux'),
    // subtitles downloaded from OpenSubtitles: kept across restarts
    subs: process.env.REMUX_SUBS || path.join(os.tmpdir(), 'lampa-remux-subs'),
    // what each file's first open read (its start and index) and its probe, so it opens again without waiting
    // for those pieces (source.js): kept across restarts, the oldest dropped past sourcesMax bytes
    sources: process.env.REMUX_SOURCES || path.join(os.tmpdir(), 'lampa-remux-sources'),
    sourcesMax: (parseInt(process.env.REMUX_SOURCES_MB || '4096', 10) || 4096) * 1048576,
    // films made into MP4s to keep (download.js): kept across restarts
    downloads: process.env.REMUX_DOWNLOADS || path.join(os.tmpdir(), 'lampa-remux-downloads'),
    // releases seen dead (swarm.js): kept across restarts
    swarm: process.env.REMUX_SWARM || path.join(os.tmpdir(), 'lampa-remux-swarm.json'),
    // releases that played or failed, per title (releases.js, /gst/pick): kept across restarts
    releases: process.env.REMUX_RELEASES || path.join(os.tmpdir(), 'lampa-remux-releases.json'),
    // Jackett, searched by /gst/pick (pick.js): its address, and its API key (JACKETT_KEY, else read from
    // Jackett's own ServerConfig.json at JACKETT_CONFIG). Never from a browser.
    jackett: (process.env.JACKETT_URL || 'http://127.0.0.1:9117/jackett').replace(/\/$/, ''),
    jackettKey: process.env.JACKETT_KEY || '',
    jackettConfig: process.env.JACKETT_CONFIG || '',
    // TMDB, for the title's names, years and runtimes: Lampa's own public key (app.min.js TMDB key()) unless set
    tmdbKey: process.env.TMDB_KEY || '4ef0d7355d9ffb5151e987764708ce96',
    // public UDP trackers asked for real seeder counts (swarm.js), host:port separated by commas
    trackers: (process.env.REMUX_TRACKERS || 'tracker.opentrackr.org:1337,open.stealth.si:80,tracker.torrent.eu.org:451,open.demonii.com:1337')
        .split(',').map(s => s.trim()).filter(Boolean),
    // private KEY=value file with OPENSUBTITLES_API_KEY / _USER / _PASSWORD (or set them in the environment)
    opensubtitlesEnv: process.env.OPENSUBTITLES_ENV || path.join(__dirname, '..', 'opensubtitles.env'),
    // Bulgarian subtitles translated from the English ones where OpenSubtitles has none (translate.js): a private
    // file with OPENAI_API_KEY (or the environment), the model, and what one film or episode may cost at most (USD)
    openaiEnv: process.env.OPENAI_ENV || path.join(__dirname, '..', 'openai.env'),
    translateModel: process.env.REMUX_TRANSLATE_MODEL || 'gpt-6-luna',
    translateBudget: parseFloat(process.env.REMUX_TRANSLATE_BUDGET || '0.10'),
    // `keys` from a private settings file of KEY=value lines (never in git), the environment's values first
    privateEnv(file, keys) {
        const out = {};
        try {
            for (const line of require('fs').readFileSync(file, 'utf8').split(/\r?\n/)) {
                const m = /^\s*(\w+)\s*=\s*(.*?)\s*$/.exec(line);
                if (m) out[m[1]] = m[2];
            }
        } catch (e) { /* no file: environment only */ }
        return Object.fromEntries(keys.map(k => [k, process.env[k] || out[k]]));
    }
};
