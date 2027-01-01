# server/remux: any torrent plays in a browser

Browsers play only some files. A 4K HEVC MKV with E-AC3 Atmos audio, which is a typical WEB-DL, never
starts in Safari: Lampa's player just spins. This service repackages what TorrServer streams into HLS:

- **Video:** copied as is, no re-encoding.
- **Audio:** English, converted to AAC.
- **Subtitles:** English, Bulgarian, Russian and Italian, in that order: the file's own text subtitles as WebVTT (also
  the ones the torrent carries as `.srt`/`.vtt` files next to the video, "Subtitle files in the torrent"), and
  from OpenSubtitles in a language the file has none in, or in place of English TV captions (ALL CAPS)
  ("Subtitles from OpenSubtitles" below); Bulgarian that neither has is translated from the English by an
  OpenAI model ("Translated subtitles" below). A "forced" track (only the lines for speech in another
  language) is left out where the language has a full one: TYSON S01 (TBK) lists English Forced, English,
  English SDH, and the player showed the Forced one, empty (2026-10-20). A track of signs and songs only never counts,
  and an anime's lines are cleaned first ("Lines out of an ASS track" below).

Safari plays it natively (so AirPlay works), Chrome plays it through Lampa's hls.js, and seeking works
everywhere.

It speaks the protocol Lampa already has for TorrServer's GStreamer build ("Settings → TorrServer →
transcoding", storage key `torrserver_gts`), so Lampa itself is unchanged. Serve this service at
`<TorrServer URL>/gst/` and turn that setting on.

| request | answer |
|---|---|
| `GET /gst/echo` | JSON. Lampa checks it before using `/gst/` (app.min.js `gstCheck`, it parses JSON) |
| `GET /gst/<hash>/master.m3u8?index=<file>[&lang=ja][&tmdb=<id>&kind=tv\|movie[&strict=1]]` | HLS master: one video+audio stream (English audio, or the `lang` asked for: `ja`; "Which audio plays" below. `strict`: 409 for a file with only foreign dubs), English/Bulgarian/Russian subtitle tracks (`NAME` English/Bulgarian/Russian, `LANGUAGE` en/bg/ru), English on by default when the audio isn't English |
| `GET /gst/<hash>/<file>.<lang>/video.m3u8`, `init.mp4`, `seg<n>.m4s` | the stream |
| `GET /gst/<hash>/<file>.<lang>/<track>.m3u8`, `<track>-<n>.vtt` | subtitles: `sub<k>` the file's own (k: its place among them, English first), `os<lang>` from OpenSubtitles, `mt<lang>` translated from the English |
| `GET /gst/<hash>/heartbeat` | TorrServer's stats for the player's info panel (`{Torrent, Readers, Pieces}`) |
| `GET /gst/pick?tmdb=<id>&kind=movie\|tv[&season=&episode=][&lang=ja]` | the releases to play, ranked: `{ audio, choices: [{ res, label, releases }], found, took }` ("Picking a release" below) |
| `POST /gst/pick/failed?hash=&tmdb=&kind=&why=[&title=]` | a player gave up on a release (no peers, too slow, no video): not offered for 6 h, too slow again and again for longer (no video: never) (by hash; by `title` where a listing's hash isn't known). `why=lacks&season=&episode=`: a pack without that episode, not offered for it again |
| `GET /gst/link?u=<Jackett .torrent link without its key>` | that link fetched from Jackett with the key, for TorrServer |
| `GET /gst/jackett/api/v2.0/indexers/<x>/results?...` | Lampa's own Jackett search, with the key added here and removed from the answer (every download link becomes a `/gst/link` one); other Jackett paths 404 |
| `GET /gst/remove?hash=<hash>` | stop ffmpeg, and drop the torrent from TorrServer (kept while a download reads it). Since 2026-12-18 the session and its segments stay (a reopen plays what was made and warmed; they had been deleted, so Harry Potter 2160p remade segments 127-141 after each close that evening), until 2 h unused. Before: the session's folder went 3 s later, unless a new session took it over (a player reopened within those 3 s: 2026-11-04 21:00, S3E4 on an iPhone reopened 2 s after a close and every seg8 got 500 ENOENT). A request that got the session before the close (a master still probing) starts no ffmpeg run and gets "closed" (the dev server on 2026-11-05: a master that ended 20 s after its close wrote into the deleted folder). Checked in Node with a stand-in media object |
| `GET /gst/src/<hash>/<file>[?rec=1]` | the file's bytes (HTTP ranges) for ffmpeg and ffprobe on this machine, not through Caddy (below, "Opening a file again") |
| `POST /gst/download` `{tmdb, kind, season, episode, lang, name}` | start a download (below); the job. With `{hash, index}` too: that file first. 503: no Jackett key here and no hash |
| `GET /gst/downloads` | every job: `{id, state, progress, left, size, res, audio, subs, error, expires, url, …}`, state `queued` / `finding` / `fetching` / `subtitles` / `finishing` / `ready` / `failed`; `left`: seconds to go |
| `GET /gst/download/<id>/<name>.mp4` | the finished file, with byte ranges, as an attachment named `<name>.mp4` |
| `POST /gst/download/<id>/cancel` | stop it, or delete the file |

## Running it

Node 18.15+ (no dependencies; `fs.statfs`), plus ffmpeg and ffprobe 8.x. Environment variables:

| variable | default |
|---|---|
| `REMUX_PORT` / `REMUX_HOST` | `8092` / `127.0.0.1` |
| `TORRSERVER` | `http://127.0.0.1:8090` |
| `FFMPEG` / `FFPROBE` | `ffmpeg` / `ffprobe` on the PATH |
| `REMUX_CACHE` | `<tmp>/lampa-remux`, emptied at start |
| `REMUX_SUBS` | `<tmp>/lampa-remux-subs`: subtitles downloaded from OpenSubtitles and the files' own lines (`ownlines.js`), kept across restarts |
| `REMUX_DOWNLOADS` | `<tmp>/lampa-remux-downloads`: downloads (below), kept across restarts |
| `REMUX_SWARM` | `<tmp>/lampa-remux-swarm.json`: releases seen dead (below), kept across restarts |
| `REMUX_RELEASES` | `<tmp>/lampa-remux-releases.json`: releases that played or failed, per title (below), kept across restarts |
| `REMUX_SOURCES` / `REMUX_SOURCES_MB` | `<tmp>/lampa-remux-sources` / `4096`: what each file's first open read (its start and index) and its probe, kept across restarts, the least recently opened dropped past that many MB (below, "Opening a file again") |
| `JACKETT_URL` | `http://127.0.0.1:9117/jackett`: the Jackett `/gst/pick` searches |
| `JACKETT_KEY` / `JACKETT_CONFIG` | Jackett's API key, or the path of Jackett's `ServerConfig.json` to read it from (the home server: `C:\jackett\data\ServerConfig.json`). Without either, `/gst/pick` answers 503 and browsers search themselves |
| `TMDB_KEY` | Lampa's own public TMDB key (app.min.js `key()`): the title's names, dates and runtimes |
| `REMUX_TRACKERS` | `tracker.opentrackr.org:1337,open.stealth.si:80,tracker.torrent.eu.org:451,open.demonii.com:1337`: UDP trackers asked for real seeder counts |
| `OPENSUBTITLES_ENV` | `../opensubtitles.env` (next to the app folder): private `KEY=value` lines `OPENSUBTITLES_API_KEY`, `OPENSUBTITLES_USER`, `OPENSUBTITLES_PASSWORD` (the same names work as environment variables). Without a key, no OpenSubtitles |
| `OPENAI_ENV` | `../openai.env`: a private `OPENAI_API_KEY=` line (or that environment variable). Without a key, no translated subtitles ("Translated subtitles" below) |
| `REMUX_TRANSLATE_MODEL` / `REMUX_TRANSLATE_BUDGET` | `gpt-6-luna` / `0.10`: the OpenAI model that translates subtitles (`gpt-6-luna` or `gpt-5.6-luna`: `translate.js` MODELS has their prices), and the most one film or episode may cost, in USD |
| `REMUX_DEBUG` | set it to log every fragment's time and segment |

`node server.js`. On the home server it's a Windows service; see the ruby repo's `scripts/lampa-setup.ps1`.

**A file error doesn't stop the service** (since 2026-12-20). An error thrown in a timer or one of ffmpeg's pipes has no
request to catch it, and both crashes until then were that (`ENOENT`, 2026-10-22 and 2026-11-24). The places known are
guarded (`session.js` `onInit`, the run's end, `readCues`), and `uncaughtException` logs the rest (`uncaught: …`) and
goes on after `ENOENT`, `EPERM`, `EBUSY` or `EACCES` from a system call. After anything else it exits and Windows starts
it again. Checked by deleting a session's folder while it was used: the next request was answered.

## Subtitles on the TV for an HDR film AirPlayed from a phone

A phone whose screen doesn't show HDR plays an HDR film's video playlist alone (desktop/compat.js), which has no
subtitles; the page draws them from `<track>.vtt`. AirPlayed, the TV fetched that playlist and showed none, while
they stayed on the phone (the user, 2026-12-18, Harry Potter and the Half-Blood Prince 2160p, iPhone iOS 18.7 and a
Samsung TV, AirPlay 2). The phone can't be handed a master instead: tested 2026-12-18 in the iOS 27 simulator
(`(video-dynamic-range: high)` false, like the phone) with that film's own segments 211-213 (HEVC Main 10, PQ,
3840x1600), every master failed and the video playlist alone played: marked PQ, with or without RESOLUTION, it
loaded nothing (as the real phone did that evening, "buffered none"); without VIDEO-RANGE, with SDR, without CODECS,
with a Main-profile CODECS, and with nothing but BANDWIDTH: "Media failed to decode". Two page-side tries that
evening failed on the phone (switching to the master once on the TV looped; the master from the start loaded nothing).
So the TV is answered differently: it asks for the same address itself (`User-Agent: AirPlay/...`), and for an HDR
session's `video.m3u8` it gets a master (`tvMaster`) listing the subtitles with the one the page last loaded as a
whole `.vtt` turned on (`DEFAULT=YES`; none when the page shows none), and `video.m3u8?media=1` as its variant.
Checked in Node with a stand-in session: the TV gets that master, the phone, the `?media=1` request and an SDR film
get the playlist as before. A Samsung TV asked for it that evening (`AirPlay: a master for the TV, subtitles osen`).

**A master that also has an SDR variant does play on such a phone** (2026-12-25, iOS 27.0 simulator, `(video-dynamic-range:
high)` false, a made-up 48 s clip: HEVC Main 10 PQ and H.264 SDR, 640x360, fMP4, one WebVTT track). Side by side: the PQ
video playlist alone played without tracks; a master with only the PQ variant loaded nothing (`readyState` 1); a master
with the PQ and an SDR variant played the SDR one, and Safari listed the subtitle track and loaded its lines. Apple asks for
it: "For backward compatibility, SDR streams MUST be provided"
(https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices). None of the
masters tried on 2026-12-18 had one.

**`air.m3u8`: the master for the time the film is on the TV** (built 2026-12-25; off unless turned on in Settings, and not
yet seen on a real TV). The page changes to it once the video is on AirPlay (desktop/airhdr.js; desktop/README.md "AirPlay").
Same address for both, answered by who asks (`airMaster`): Safari on an iPhone, iPad or Mac gets the PQ variant and an SDR
one, so it opens it and has the subtitle tracks to choose from; an AirPlay TV and anything unknown get the PQ variant alone.
The tracks are the same in both. Nothing is re-encoded: the SDR variant (`blank.m3u8`, `blank.js`) is a black 320x180
picture with silence, one frame per segment, on the film's own segment times, built in memory (3.5 KB for 11.6 s). A log
line says who asked (`AirPlay HDR: the TV's master, HDR alone, subtitles sub1`).
Checked 2026-12-25 on a made-up 1 h PQ film with uneven segments: ffmpeg decodes the blank segments without a warning, times
exact; requests as an iPhone, a Samsung, an LG and an unknown player got what is written here; the iOS 27 simulator played
it from 2426 s with length 3600 s and Bulgarian lines in time.

**An LG TV isn't `AirPlay/...`** (2026-12-24, Knives Out 1080p HDR from a Mac; the user: no subtitles on the TV). It runs
Apple's AirPlay web app in its browser, so its `User-Agent` is any webOS page's (`Mozilla/5.0 (Web0S; Linux/SmartTV) ...
WebAppManager`), and it got the video playlist alone: no subtitle request from it in `access-public.log`. What tells it
from Lampa's own page on such a TV is the `Referer`, `https://mediaservices.cdn-apple.com/airplay_webapp/<version>/airplay.html`
(`server.js` `airplayTv`). It isn't sent to the home address (below): a page on https may not load http. Checked the same
day with curl-like requests, old and new code side by side on an HDR test file: the LG's request gets the master; Lampa's
page on an LG, a Mac, `?media=1` and an SDR film get the playlist as before.

**On that LG an HDR film cast from a Mac still seems to get none, and no playlist can change that** (2026-12-24). At
21:04:47 it got the master, asked for `osbg.m3u8`, and in the 10 s before the user went back to the SDR copy for no
`osbg-N.vtt`; for SDR copies it asks for lines within 1 s of the first segment. Apple's player (`vendors-hls.bundle.js` of
airplay_webapp 19.81.10) was run in Chromium with a made-up clip and these playlists, starting at 90 s:
- `FORCED=YES` and `FORCED=NO` alike: the DEFAULT track is picked and its lines are loaded at once (the segment at the
  playhead, then from 0 up, as in the TV's requests). `VIDEO-RANGE=PQ`, with the screen's HDR state changing or not:
  the same.
- The sender saying "no subtitles" just after the start is the only thing tried that gives what the TV did: the track's
  playlist loaded, no line. It wins over DEFAULT, AUTOSELECT and FORCED.

So the likely cause (not seen directly: that message isn't in any log) is Safari on the Mac, which plays the video
playlist alone, has no subtitle track to choose, and says "none". An SDR copy plays from a master, so its subtitles work
there: the 1080p YTS copy did that evening, in Bulgarian. What is left for HDR: play an SDR copy, or draw the lines
into the picture (a re-encode).
The subtitle is the one the page showed when AirPlay started; another picked later needs AirPlay off and on. It is kept in
the session's `place.json` across a restart (10 min), or a TV asking just after a deploy gets a master with none turned
on (found with a test request 10 s after one, not seen from a TV). Checked: with the service restarted between the page's `.vtt` and the TV's request, the TV gets the
page's subtitle turned on (before: none).

## An AirPlay TV at home: the home address

The TV fetches the stream itself from the address the phone plays, the public one: out through the Cloudflare
tunnel and back in. On 2026-12-18 a Samsung TV got 8.5 Mbit/s that way (Harry Potter 2160p REMUX: 587 MB in 554 s,
behind the ~10 Mbit/s the film needs, so it kept stalling), while a Mac at home measured 160 Mbit/s on the same path
(a segment not yet fetched, `cf-cache-status: DYNAMIC`) and 240 Mbit/s from `http://192.168.0.173/ts/`. A playlist
asked for by `AirPlay/...` from the home's own public IP (Cloudflare's `Cf-Connecting-Ip`, equal to this server's,
learned from `cloudflare.com/cdn-cgi/trace` every 10 min) is answered with a 302 to the same path at `lanBase`
(`REMUX_LAN_BASE`, or as the Windows service the first 192.168/10 address with Caddy's `/ts`); its segments follow
from there (relative URLs). Checked locally: that request redirects; another IP, a browser, a segment don't.
Not yet checked: that the TV follows it and plays faster.

## Restarts

A deploy replaces this service while people watch, and nobody should notice. Since 2026-11-02 there are two
installs (on the home server: `LampaRemux` on 8092 and `LampaRemux2` on 8098, each with its own app, node and
ffmpeg); Caddy lists both and takes the first that accepts a connection (`lb_policy first`, a refused one skipped
for 10 s, `lb_try_duration 30s`). A deploy puts the new code into the idle install, starts it, then hands over:
- **`POST /gst/handover`** (loopback only: a request through Caddy carries `X-Forwarded-For` and is refused) to the
  current one. It stops listening, so Caddy's next request goes to the new one; its answers close their
  connections, so Caddy's kept-alive ones move too. Every request it already holds is answered.
- **Its ffmpeg runs keep going** up to 75 segments (about 5 min) past each session's last request, into the cache
  folder both share. `producer.json` says what they make (pid, each run's current and last segment, the `delay`), written every
  second. The new process serves those segments from disk and waits for one the old run is about to write instead
  of starting its own run; only past them, or once the file is 4 s old, does it read the torrent itself. Before,
  a restart killed ffmpeg and the next process read the torrent again from the requested segment: 1.5 s on a
  healthy torrent, but on a slow one (739a093b, 6 peers, its master took 26 s) the player gave up on the release
  38 s after the deploy of 2026-11-02 17:40 and switched to another.
- **A run started in that very moment** ends at once: its ffmpeg reads the torrent through this process (`/gst/src`), which doesn't
  listen any more. Its request is closed without an answer, so Caddy asks the new process (1.2 s in a test, 2026-12-25; before, it
  hung until the player gave up).
- **The background work moves** once the old process stops listening: the new one waits while the other port
  still accepts connections (`REMUX_PEER_PORT`), then reads the dead list and release memory the old one saved
  last (`swarms.freeze`, `releases.freeze`: saved once more at the handover, never after) and starts the downloads.
  An unfinished download starts over there, as after a restart.
- **The old process stays, idle** ("handover: done in N s, idle until stopped"), until the next deploy stops it
  before reusing its install, rather than exiting: WinSW's `onfailure restart` might start it again on the old code
  (not checked for an exit with code 0; staying idle avoids the question). If Windows starts
  both at boot, the one `REMUX_ACTIVE` (`active.txt`) doesn't name logs "standby" and never listens.

A plain **SIGINT/SIGTERM** (a service stop, or the first deploy from the single install) still works as before:
it stops listening, closes the requests it hasn't started answering (Caddy sends them again, to whichever process
listens), lets the segments being sent finish, stops ffmpeg and exits in about 0.1 s.

- **The next process starts from the request,** with the segments made before. It rebuilds the session from the
  first segment asked for (the probe and index are kept on disk, `REMUX_SOURCES`), and the title id in the path
  brings OpenSubtitles back too (below).
- **The cache is kept** in a folder per version of the code that cuts segments (`<cache>/<hash of media.js,
  mp4.js, mp4index.js, mkv.js and the methods of session.js that cut: `cutting`>/`; all of session.js until 2026-12-22, so
  a change to subtitles there threw the segments away too): two kinds of segment never mix, and a new process never deletes a
  folder the old one still writes into (until 2026-11-02 a changed hash emptied the whole cache at start). A
  segment is written whole (`.tmp`, then renamed); other versions' folders unused for 2 h are deleted (every
  10 min; only at start until 2026-12-22, which left 3 GB there for two days). Until 2026-10-26 a restart emptied the cache: on
  2026-10-24 a deploy at 14:17:48 (EEST) did, the next process read seg137 from the torrent again in 79 s, and the
  TV on AirPlay, which gives up on a request after 5 s (four tries in `access-public.log`), stopped.
- **Idle sessions:** ffmpeg stops after 60 s without a request or heartbeat; the session is forgotten
  after 2 h (10 min until 2026-10-26) and its folder cut down (below). A TV on AirPlay asks for nothing while paused, and the phone that sent
  it may be locked, so with 10 min a longer pause came back to a torrent read from scratch, past the TV's 5 s.

**While someone watches,** what they have seen stays too, up to 8 GB behind the player (an episode, most of a film) while the disk
has 25 GB free, else 40 segments; until 2026-12-22 always 40, about 4 minutes. That day Safari asked for a segment 53 back and gave
up after 9.5 s of a new run. Checked with a stub TorrServer: from segment 99 back to 5 in 8 ms with nothing read from the
torrent; before, a new run read 7.5 MB. It is trimmed once idle (next).

### Kept for the next time (`shelf.js`)

Until 2026-12-22 a folder unused for 2 h was deleted. Desperate Housewives S4E12 was paused at 1055.8 s on 12-21 (09:08 UTC)
with the video after it made. Going on with it the next day started from nothing: the app opened 13:29:27 UTC and loaded
again for another profile at :38, its warm-up was asked at :46, Play came at :50, segment 183 was written at about 13:30:05
(2 of 55 peers, 0.4 MB/s) and the picture moved at :08, 18 s after Play. A warm-up that starts when the app opens can't be
done by then on a cold torrent. So an idle folder now keeps what a resume needs:
- the segments from 40 before the player's last request (it runs ahead of the picture by the player's buffer) to 20 after,
  the init segment and the subtitle lines. The place is in `place.json` (`Session.place`), with the file's delay, which
  places the subtitle lines. Played to its end: all of it goes.
- for 14 days, 15 GB in all, and only while the disk has 30 GB free: past any of these the oldest go first.
- a segment served from disk counts as the start being there (`Startup.pct` 100): before, only a run of its own did, and
  Safari would have waited for one.
Warm-ups for titles not played in the end are kept the same way. Changing how segments are cut still drops everything.

Checked 2026-12-22 on the Mac with a stub TorrServer and a generated 10 min film: 12 segments played from 4:10, the service
stopped, the cache made 22 h old, then opened at 4:15 with the torrent answering after 20 s. The start was ready after
20.1 s before the change, 0.03 s after, with 21 segments kept. The limits were checked on made-up folders.

**Handover tested 2026-11-02 on the Mac** against ruby's TorrServer: Caddy 2.11.7 with the two-port route, two
processes of this code, Big Buck Bunny (file 2) fetched at playing pace with 30 s buffered. Handover at 47.6 s:
process A logged "1 session(s), 0 waiting request(s)", kept its run going and was done 14.0 s later; process B
served seg12-25 from A's segments with no ffmpeg run of its own (the slowest 0.64 s, its session being built)
and took the background work 2 s after A stopped listening. No stall. An install not named in `active.txt`
logged "standby" and didn't listen.

Single-process restart tested 2026-10-19 on the Mac, with:
- Lampa's hls.js 1.4.7 with Lampa's settings, playing Big Buck Bunny from the home server's TorrServer;
- Caddy 2.11.7 with the home server's `/gst/` route;
- SIGINT, then a new process at once.

The waiting segment 27 was handed on. Caddy answered the player's retry with it from the new process in
1.5 s. There was no stall, no error status, and no ffmpeg left behind.

## How it works

| file | |
|---|---|
| `media.js` | ffprobe the file, choose the streams, plan the segments, build ffmpeg's arguments |
| `mkv.js` / `mp4index.js` | keyframe times from the file's own index (Matroska Cues / MP4 `stss`), read with a few HTTP range requests |
| `session.js` | one playing file: runs ffmpeg from the segment asked for, writes segments, follows seeks |
| `mp4.js` | splits ffmpeg's fragmented MP4 into the init segment and fragments, and fixes their times |
| `server.js` | the HTTP side. Segments answer Range requests (206): Safari resumes a segment whose download broke mid-way with `bytes=<got>-`, and before 2026-11-03 got the whole file back, which froze playback for good (S2E20-21 on the public host, seg270, 14:01; Caddy's log: the first download stopped at 8,231,645 of 9,732,689 bytes) |
| `startup.js` | how far a file is from playing, for the loading card (below, "Loading progress") |
| `download.js` | a file made into one MP4 to keep (below, "Downloads") |
| `torrserver.js` | what the service asks TorrServer besides the stream (a torrent's files, drop) |
| `shelf.js` | what stays on disk of a file nobody plays any more ("Kept for the next time") |
| `source.js` | the file's bytes for ffmpeg and ffprobe (`/gst/src/`), from disk where an earlier open read them (below, "Opening a file again") |
| `tidy.js` | subtitle lines made readable (below, "Lines out of an ASS track") |
| `ownlines.js` | the file's own subtitle lines, kept from one evening to the next to line downloads up with (below, "No lines before they are lined up") |
| `pick.js` / `releases.js` | which release to play (`/gst/pick`), and what played or failed (below, "Picking a release") |

**Segments are cut at keyframes, planned before anything plays.** A seekable playlist has to list every
segment's length up front. `mkv.js` reads the Cues, about 700 KB at the end of a 20 GB file, giving every
keyframe's time. The plan is a new segment at the first keyframe 4 s or more after the last one. Files
without an index get fixed 4 s steps, which drift by up to a keyframe interval.

**One ffmpeg per playing file, started at the segment asked for:**
- **Fragments:** `-movflags frag_keyframe` gives one MP4 fragment per keyframe. Fragments are grouped into
  the planned segments by their time.
- **A segment ahead:** a request just ahead of ffmpeg waits for it.
- **A seek:** anything else restarts ffmpeg there.
- **Throttling:** when ffmpeg gets 30 segments ahead of the player, its output stops being read. It then
  stops reading from TorrServer, so a paused film doesn't download to the end. A subtitle segment the
  player waits for, just past ffmpeg, lets it on to there: Safari reads subtitles minutes ahead of the
  video, and after two subtitle requests time out (its limit is 10 s) it stops loading anything, video too.
  Held 30 segments ahead, the next subtitle segment never came: TYSON S01E01 froze for a viewer on
  2026-10-20 (access log: `sub0-34.vtt` 499 after 10.2 s twice, then no request for 90 s; reproduced with
  a script against a local test file, `sub0-32` timing out without the change, up to `sub0-49` served with
  it; the iOS 27 simulator's Safari played, seeked and showed the full English track with it).

**A segment cut twice is kept as first written.** A run started behind segments already on disk (a seek
back, an AirPlay TV asking an earlier segment) cuts them again. Each is written as `seg<n>.m4s.<pid>.tmp` and
renamed into place, but a segment already there is no longer replaced:
- **On Windows a rename onto a file someone has open fails.** Node's read stream opens with share-delete, but
  `MoveFileEx` still refuses to replace the file: `EPERM` (reproduced on ruby 2026-11-19 with its Node 24.21:
  rename over a file a `createReadStream` holds open, EPERM; the same rename once the stream closed, fine).
  The error came out of ffmpeg's pipe and the run was killed. ruby's error logs had it 41 times (17
  segments, 2026-10-26 to 2026-11-15), each one a player reading that segment just then. Desperate Housewives
  S3E10, 2026-11-15 08:44 UTC: three seeks back from 1:08 (runs from seg9, 8, 7), each killed at seg13 while
  Safari re-read seg9-27; 12:53: an AirPlay TV took over from an iPhone, a run from seg223 died at seg226
  (being read), and seg267 later needed a new run. Every request was still answered 200 (Caddy's access log)
  and nothing stalled, because the segments past it were on disk and the torrent was local; with a slow
  swarm the next segment past them would have waited for a new run.
- **The two cuts are not identical** (the same S3E10 seg11 was 1,796,565 bytes, then 1,795,437; seg224
  1,806,262, then 1,805,060), so a player may have the first one buffered: keeping it is also the consistent
  choice.
- A rename that fails with nothing at the target (an antivirus holding the new file) is tried again 5 times
  over about 3 s, then the segment is left to the next run, with one line in the error log. The pid in the
  name keeps the two installs (a deploy's handover) from writing one `.tmp` together.

**Facts this depends on** (measured 2026-10-14 with ffmpeg 8.1):
- **ffmpeg seeks early.** For inputs with B-frames, ffmpeg seeks 3/23 s before `-ss`
  (`fftools/ffmpeg_demux.c`, its DTS heuristic) unless the container seeks by presentation time.
  - Matroska doesn't; MP4 does.
  - From exactly a keyframe, that lands on the keyframe before. A first version cut every segment one
    GOP late (1.2 s).
  - So for Matroska the seek asks for 0.141 s past the keyframe.
- **The MP4 muxer starts every run at time 0.** It does this per track, even with `-copyts` or
  `frag_discont`. `mp4.js` therefore writes each fragment's `tfdt` itself:
  - **Video:** moved to the segment's start.
  - **Audio:** moved to where ffmpeg was told to seek (audio is trimmed there), minus the AAC encoder's
    1024 priming samples.
  - **Both:** plus the video's reorder delay (its first sample's composition offset, 0.167 s for that
    file). Without this, audio was 0.3 s off the picture.
  - Checked against ffmpeg's MPEG-TS output with `-copyts`, which keeps the source times: equal to within
    one sample.
- **Keyframes don't all have the same reorder delay.** In an x265 open-GOP file (*Gladiator* 2000, HDR10,
  2026-10-19) the first keyframe is shown 0.083 s after its decode time and the one at 10.427 s 0.25 s after.
  - Fragments are therefore placed by when their keyframe is *shown* (decode time + its composition offset
    − the file's delay), which is what the keyframe index lists. By decode time the 10.427 s fragment came
    out at 10.26 s and went into segment 0: every segment then held other times than the playlist said
    (seg0 0–20.8 s for 0–10.4 s, seg3 overlapping seg2).
  - Every run lines its video up on the file's delay (the first run's), not its own first keyframe's, so a
    run started at a 0.25 s keyframe doesn't show the picture 0.17 s late.
- **E-AC3 can't be copied into HLS fMP4.** ffmpeg's HLS muxer fails with "Cannot write moov atom before
  EAC3 packets parsed". Audio is therefore AAC: 5.1 kept at 384 kbit/s, otherwise stereo at 192 kbit/s.
  That also plays in Chrome, which has no E-AC3.
- **A hole in the sound must be filled** (`mp4.js` `fill`, 2027-01-01). ffmpeg writes a hole as one very long frame, and players
  don't wait it out: they play the next frame right after it, so the voices come before the lips from there until the next seek.
  - Found on Desperate Housewives S4E15 (`0bca0e21:15`, "the voice is off as well"): its E-AC3 comes in blocks of 8 frames
    (0.256 s), and a run that starts at a keyframe inside one has no sound for its first 0.2 s (segments 172, 174, 175, 186, 200).
    Within a run sound and picture were right: 0.012 s apart at most at 25 points.
  - Played over the join at 1120 s in Chrome (hls.js, the sound recorded and matched with the source's): -300 ms from the
    clock before it and -100 ms after, 200 ms early. With the hole filled -300 and -291. Safari gives no way to record the sound
    of HLS, so there only this much: WebKit plays over the join without a stop, with the hole and without it.
  - A film whose sound starts after its picture has one in segment 0 too (0.04-0.12 s).
  - So a frame longer than 1.5 becomes one frame and silent ones (AAC-LC, mono to 5.1), also in sound that is copied. Checked
    on five made-up files with holes in E-AC3 and AAC: no hole left, every other frame at its time, the picture's bytes the same,
    and a file without holes comes out as before.
- **Chapters become a chapter track** in runs that start past the first chapter. Those runs' tracks then
  no longer match the init segment, so chapters and metadata are dropped.
- **Subtitles have no seekable index of their own.** They come out of the same ffmpeg run as WebVTT
  files, start at its `-ss`, and are shifted like the audio. A subtitle segment waits until the video is
  past it, so its cues are in. A run that starts inside a line writes it with a negative start
  (`-avoid_negative_ts disabled`). By default ffmpeg moved all of the run's cues later by that much instead,
  and the session kept a late second copy of every line another run had read. Measured 2026-11-18 on a test
  MKV with seeks inside lines: 212 cues for 60 lines before, 60 after.

**HDR.** The master's `VIDEO-RANGE` is `PQ` or `HLG` from the video's `color_transfer` (`SDR` otherwise),
which Apple's HLS spec asks for. Browsers that can't show HDR video then skip the variant, so the player uses
the video playlist and `/<track>.vtt` (each subtitle track whole, as far as known) there (desktop/README.md,
"Playable on every device").

## Why starting takes longer than a seek

Measured 2026-10-20 on the home server (scripts run there against its TorrServer and this service's modules),
*Gladiator* (`414ee48b`, 1080p HEVC MKV, ~140 known peers), the torrent dropped before each run:

| run | file list (torrent metadata) | probe + Cues (`media.load`) | segment 0 | seek, a few seconds later |
|---|---|---|---|---|
| 1 | 0.5 s | 10.8 s (Cues alone 10.8 s) | 1.0 s | 4.2 s to 85 min |
| 2 | 10 s | ffprobe alone 5.0 s, then Cues 0.03 s | | |
| 3 (the live service: master, then segments) | 0.6 s | master 14.5 s | 1.0 s | |
| 4 | 8.9 s | 2.2 s (subtitles and init 0.05 s more) | | |

- **The total stays at 12-16 s, but the step that pays for it moves.** Whatever comes first waits for TorrServer
  to find peers: 1-2 connected and ~0 MB/s in the first seconds, 5 connected and ~9 MB/s 10-15 s later. The
  bytes themselves are few: ffprobe reads ~20 MB of the start, the Cues one piece at the end, segment 0 ~5 MB.
- **A seek comes after that warm-up.** The file's start and index are already in TorrServer's cache, the
  session (probe, segment plan) exists, and one segment's bytes are needed.
- **What is done about it:** the browser starts the release "Play in" has selected while the question is
  open (desktop/README.md, "Play"), so this wait runs while you choose.
- **In the log** (every line has its time): one line per file started, `master in 14.9 s: probe 10.4 s, index
  12.6 s, then init and subtitles 2.2 s (peers 9/115, 0.1 MB/s)` (probe and index run side by side, timed
  from the start), and any segment the player waited over 3 s for, `seg0 in 6.4 s (peers 10/97, 12.5 MB/s)`
  (the first one, a seek, or the download falling behind). A request that times out adds the peers too;
  ffprobe's failures say whether it was stopped at 90 s and what it printed.
- **Why the warm-up is slow:** the home server is behind CGNAT with no IPv6, so TorrServer can only dial out.
  Only peers that accept incoming connections are reachable. It connected to 1-5 of the 120-148 peers it knew
  about.

**A start from the same place twice** (2026-12-25). ffmpeg writes a run's subtitles to `sub<k>-<n>.vtt` and ends at once if
the file is there ("File exists", exit 239), so a film played again from the place an earlier run started, with its segments
deleted for space since, never started. Found on a Mac with 11 GB free; not once in ruby's logs, where segments stay.
`Session.run()` reads the old file's lines and removes it first. Checked on the folder that had failed: it played.

## Two devices on one film

Until 2026-12-25 a file had one ffmpeg run, and it went where the last request was. A second device at another place took
it: the first one's segment was made by nobody any more, its request waited (up to 90 s), it asked again and took the run
back, and so on. Closing the film on one device stopped the run and dropped the torrent for the other.

- **A run per viewer** (`session.js` `Run`, up to `RUNS` = 6 per file), into the one folder. A request goes to a run that is
  about to write its segment, whoever started it (`make`), so two at the same place share one, and a run that reaches video
  another made stops and goes on past it. A seek restarts the viewer's own run, or a new one when somebody else goes by it too.
- **Who asks** (`server.js` `viewer`): the page puts `who=` (random, one per tab: `desktop/play.js`) in the stream's address;
  hashed, it is in every path of the master (`<file>.<lang>.<title>.v<id>/`), so an AirPlay TV counts as the page that sent it
  there and a restart changes nothing. Without it (a page or a player from before): the address and the browser. Not the
  sign-in cookie: video requests come without it (LG and Samsung AirPlay in the access logs).
- **Slow torrents:** a run with `NEAR` = 15 segments ahead of its own viewer is held back while another viewer of the file waits.
- **Closing** (`/gst/remove?hash=&who=`) stops that viewer's run, and TorrServer keeps the torrent while another was heard of
  in the last 10 min. Heartbeats count, so a paused one does too; its run stops after 60 s without any.
- **A warm-up counts while it waits** (`Run.place`): one that needs a segment just past a run held back joins that run, so the run
  goes on for it. Without that an iPhone's start (`now=1`) waited over 22 s in a test, 0.8 s with it.
- **How far the start is** (heartbeat `Startup`, `started`) is for the viewer that asks (`who=` there too: `compat.js`, `progress.js`).
  Before, a second device was told 100 % at once because the first had played (on a slow torrent, before any of its own
  video was made), and Safari got the stream then. With nobody else on the file, anything written counts, as before.
- **What each player was told** is its own: the subtitle on its page (AirPlay HDR), the subtitle segments already sent to it.
- **Kept video:** around each viewer's place (`prune`, `place.json` `also`, `shelf.js`). A new process keeps the places of the one
  before for 10 min: in a test, the first player to ask had the other's video deleted, and it waited 20 s.
- `start`, `fragment` and `write` moved to `Run` with their text unchanged, so the segment code (`cutting`) stayed `25805e04` and
  the video kept on disk is still used.

**Measured** 2026-12-25 with simulated players (6x speed, 8 s before they ask again) on a stand-in torrent of 700 kB/s, for 34 s,
one at 2 min and one at 25 min:

| | ffmpeg starts | waited (first / second player) |
|---|---|---|
| before | 9 | 21.1 s / 0.4 s |
| after | 2 | 0.3 s / 0 s |

On ruby itself (Windows, a test copy beside the live service, film of about 45 kB/s, so 700 kB/s is a little less than the
two need together), the same evening:

| | ffmpeg starts | segments played | longest wait |
|---|---|---|---|
| before | 5 | 7 / 8 | 10.8 s / 11.0 s |
| after | 2 | 30 / 24 | 0.8 s / 0.7 s |
| after, beside two other tests | 2 | 21 / 17 | 1.2 s / 1.1 s |

A single viewer is as before (1 start) and four at four places get 4 runs. A deploy in the middle of two watching: 0 to 0.8 s of
waiting at a time (the new process may start a run of its own); from the version before this one up to 7 s, once. Also played for
real, on Big Buck Bunny's torrent: Chrome 159 at 1:00 and Safari (iOS 27 simulator) at 7:00 at once, neither waited after its start,
and Safari played on after Chrome closed the film; its picture came 4.6 s after the tap, alone and with Chrome playing. Downloads and
release switching (`like=`) gave the same results as the version before. **Not tried with it: AirPlay to a TV.**

## Making the rest ahead (`session.js`)

While someone watches, the rest of the file is made ahead, at most `FAR_BYTES` (8 GB: an episode, most of a film), then
the torrent's next episode (`server.js` `nextEpisode`; only the one right after it, or the next season's first), so a thin torrent's good minutes carry it over its bad ones
(the user's call, 2026-12-20; before, 30 segments, about 3-5 min). Only 30 segments ahead while the disk has under 25 GB
free or a player of another torrent waits for data. A run that reaches video made before stops, and one starts at the
next gap (`fill`), so a seek back doesn't read it all again. Segments go 2 h after the last use, as before. Translated
subtitles stay 30 segments ahead at most: they cost money. Checked 2026-12-20 with this service on a stand-in
TorrServer and two 15-min episodes: 33 segments made while another player waited, then all 150 and the next
episode's 150; a hole of 10 filled by reading 18 % of the file; its folder deleted: the next request still answered.

A session without requests stops after 60 s, so this does too once nobody watches: the next episode's session is renewed by
each segment the player takes of the one before. A warm-up (below) still makes 60 s of video and nothing more (checked the
same day: 10 segments, none added in the next 6 s, no next episode; a plain one answered 429 while two ran, `now=1` ran).

## Opening a file again (`source.js`)

**Why a reopen was as slow as the first open.** Lampa drops the torrent when the player closes (`/gst/remove`),
and TorrServer keeps its pieces only in memory. Every open then probed the file again and ffmpeg read it from
TorrServer, and both read the file's start *and* its index at the end. Measured 2026-10-20 on the home server
(scripts there against its TorrServer), Friends S01-S10 (1080p x265 Silence, `1a6558e5`, 182 GB, file 68 =
S01E01, 767 MB), the torrent dropped before each run:
- **Pieces are 16 MiB**, and the episode starts 15,041,329 bytes into piece 1187: its first 1.7 MB share a
  piece with the previous file. Its Cues are in its last piece, 1233. Reading the start means a whole piece of
  other data, and so does the index.
- **The probe waits for both:** the file's first 64 KB came after 8.9 s (peers connecting), the Cues 24.9 s
  later, ffprobe finished at the same moment as the Cues (34.0 s, at 1-2 MB/s from 5-10 of ~500 peers).
  ffprobe reads the index too (Matroska's SeekHead).
- **So does every ffmpeg run, even one from 0:** after a cold add, ffmpeg from the start touched pieces 1187,
  1188 and 1233 and gave its first output after 45 s (that time 30 s of 0 MB/s with 9-12 peers connected).
- In the service's log the three opens that day took 40.1, 33.2 and 52.4 s ("probe ~33-52 s, index ~33-52 s").

**What is kept.** The first open's probe reads the file through this service (`/gst/src/<hash>/<file>?rec=1`,
HTTP ranges), and every byte it reads is kept on disk in `REMUX_SOURCES/<hash>-<file>/`: the file's start up to
where ffprobe stopped (2.8 MB for that episode, 0.9 MB for Big Buck Bunny's MP4) plus 1 MiB (ffmpeg reads 68 KB
past ffprobe), the index (Cues 107 KB; an MP4's moov), and the last 64 KiB (OpenSubtitles' file hash). The probe's
answer and the keyframe times go into its `meta.json`. At most 64 MB per file; the least recently opened files
go once all of them pass `REMUX_SOURCES_MB` (4 GB). A torrent's bytes never change, so nothing kept goes stale.
- **A reopen** answers the master from `meta.json` (no ffprobe, no Cues read), and ffmpeg reads the file through
  the same address: the start, the index and the tail from disk, the rest from TorrServer. Only the pieces of
  the segment asked for are waited for.
- **The file list:** each torrent played is saved in TorrServer's database (`torrserver.js keep`: a second `add`
  with only the hash and `save_to_db`; Lampa adds torrents unsaved). After a drop TorrServer lists it "in db"
  without peers or memory, and the next add has its file list at once. Measured 2026-10-20 on the home server
  with Big Buck Bunny: re-added after a drop, the file list came in 32-35 ms and peers came from its trackers
  (360 known after 2 s). The Friends pack: 2.1-11.5 s cold, 0.1 s saved (the runs below). Saved torrents not
  played for 30 days are removed (`forget`, at start and daily; `REMUX_SOURCES/torrents.json`).
- **The log** says `master in 0.1 s: probe and index kept from an earlier open`. `REMUX_DEBUG` also logs each
  read of `/gst/src/`: how much came from disk, how much from TorrServer, and how long it took.

**Measured** on the home server, 2026-10-20 (two copies of this service side by side on its TorrServer: the one
then deployed, and this one; a script did what Lampa's player does: add the torrent, wait for its file list,
master, init, the segments, then `/gst/remove`; each run started once the previous one's torrent was unloaded).
Friends S01E01 resumed at 0:51 (segment 8). "Before" is the deployed service with the old player (seg0, then seg8,
desktop/README.md "Starting where you left off") and the torrent not in TorrServer's database; "reopen" is this
service with the new player (seg8 only) after an earlier open. Total is from the add to the resume segment:

| run (22:36-22:45 local) | file list | master | segments | total |
|---|---|---|---|---|
| first open | 11.5 s | 9.0 s | seg8 2.7 s | 23.2 s |
| before | 9.0 s | 23.9 s | seg0 0.1 s, seg8 12.0 s | 45.0 s |
| reopen | 0.1 s | 0.04 s | seg8 10.0 s | **10.1 s** |
| before | 2.1 s | 35.3 s | seg0 0.1 s, seg8 10.4 s | 47.9 s |
| reopen | 0.1 s | 0.06 s | seg8 6.1 s | **6.2 s** |
| before | 2.7 s | 27.1 s | seg0 0.1 s, seg8 6.7 s | 36.6 s |
| reopen | 0.1 s | 0.05 s | seg8 27.4 s | **27.6 s** |
| before | 4.8 s | 10.4 s | seg0 0.1 s, seg8 1.3 s | 16.7 s |
| reopen | 0.1 s | 0.05 s | seg8 11.1 s | **11.3 s** |

- **Median 41 s before, 11 s after.** What is left is the resume segment's own piece: in every reopen
  `REMUX_DEBUG` shows the start, Cues and tail served from disk and one read from TorrServer, at the segment
  (`37757024-…: disk 0, TorrServer 4004975 in 10.0 s`). Its time is the swarm's warm-up: 0 peers connected at the
  master; the 27.4 s run downloaded at 0 MB/s for most of it with 17 peers.
- **Earlier the same evening** (before two fixes): the Cues were kept as two ranges (their 16-byte header, then
  the body), and the first version served one kept range and then went to TorrServer, so a seek still waited for
  the Cues piece (14.8 s of a 17.4 s seg8). Kept ranges are now served one after another. ffmpeg's open also read
  68 KB past where ffprobe stopped, in the next piece (4.0 s): the start is now kept 1 MiB further. Those
  reopens took 17.5-31.1 s for seg8, against 20.9-42.7 s before.
- A first open costs what it did (the probe waits for the start's and the index's pieces), minus segment 0 on a
  resume.

## Warming up (`warm.js`)

**Doing a first open before Play** (the user asked on 2026-10-26 for faster starts). A first open waits for peers, the
file's start and its index ("Why starting takes longer than a seek"). `GET /gst/warm` does that wait before
anyone presses Play. The browser asks for it from a title page, for Continue watching's first title and for the
next episode while one plays (desktop/README.md "Warming up").
- `?link=<magnet or /gst/link>&season=&episode=&at=`: the release Play would start, from `at` seconds (the
  place Lampa saved; `pct=` for a percent, Trakt's progress having no time). It is added to TorrServer and,
  once the file list is in, the file is picked the way Play picks it (the episode by `SxxEyy`/`NxNN` in its name,
  else the largest video).
- `?hash=&index=`: a file of a torrent already added (the next episode in the player's playlist).
- `tmdb=&kind=`: the title, whose own language decides which audio plays ("Which audio plays"): without it the warm-up and the
  player could make two different streams. `strict=1`, with a release Play chose: 409 when it has only foreign dubs.
- The file is then opened as the master opens it (probe and index, kept on disk by `source.js`), with its init
  segment. After that come the segments of the first 60 s from where Play will start (`at`), one after another as a player asks. If nobody else asked for anything meanwhile, ffmpeg is stopped
  there. Subtitles aren't looked up: that waits for the master, so OpenSubtitles' 20 downloads a day aren't
  spent on titles nobody plays. The torrent is saved for its file list (`torrserver.js keep`).
- TorrServer closes a torrent 30 s after nobody reads it (`TorrentDisconnectTimeout`) and keeps its pieces in
  memory (`UseDisk` off). So what a warm-up leaves for Play is on disk: the file list, the start and index, the
  session and those segments.
- At most 2 at once (429 otherwise; not for a player waiting for its start, `now=1`, or switching, `like=`), one per torrent (409). A file whose same segments were warmed in the last
  30 min answers at once (`again`), if they are still on disk (a player may have played past them and pruned
  them, or closed the session).
- **A warm-up for later gives way** (since 2026-12-22): while a player waits for its start (`now=1`) or for a segment of
  another file, it stops its ffmpeg and carries on after, at most 60 s in all ("gave way" in the log line). One whose own
  file a player waits for or plays goes on: its run is the player's too.
- **A page's warm-up (`link=`) ends when that page goes** (since 2026-12-22): the app remembers the last profile, so it opened
  on one, asked for its film in 4K, and was switched to another 11 s later. The page's request ended (499) and the warm-up went on
  for 32 s while the other profile's player waited for its start. Segments made by then stay. The next episode's (`hash=`) goes on.
- The log has one line per warm-up: `warm b43df67a:255 S2E3 in 64.4 s: file list 0.1 s, open 23.6 s, seg0-4 40.7 s`.

**Measured** 2026-10-26 on the home server. A test copy of this service (port 8098, its own cache and sources)
ran on its TorrServer, and a script there did what Play does: pick, add the torrent, wait for its file list, then
the master, init and segments up to 60 s of video, then `/gst/remove`. Breaking Bad S01-S05 1080p x265
(`b43df67a`, 515 seeders), season 2. Times are from the press of Play:

| episode | how | first video | 30 s of video | 60 s of video |
|---|---|---|---|---|
| E2 | cold, the torrent's first open (pick 2.6 s) | 63.9 s | 64.0 s | 71.7 s |
| E4 | no warm-up, same pack later (pick 3.2 s) | 63.6 s | 72.6 s | 82.0 s |
| E3 | warmed (30 s then), Play 40 s later, torrent closed meanwhile | **0.1 s** | 0.3 s | 57.1 s |
| E5 | warmed (30 s then), Play 10 s later | **0.1 s** | 0.2 s | 41.7 s |
| E6 | warmed 60 s, Play 40 s later | **0.1 s** | 0.3 s | **0.4 s** |
| E7 | warmed 60 s, Play 40 s later | **0.1 s** | 0.2 s | **0.3 s** |

- Without a warm-up, the master waited 52 s for the probe (the file's start and Cues pieces at 1.5 MB/s from 20
  of 354 peers). The second episode's file list came at once (the pack saved in TorrServer's database), but the
  probe still took 52 s.
- With one, Play got its master, init and first segments from disk at once. Those warm-ups took 64.5 s (the
  torrent closed since the last run) and 18.8 s (still connected).
- The first segment past the warm ones took 41 s with the torrent closed (E3: peers found again) and 19.6 s
  with it still connected (E5: a new ffmpeg run from there). Warmed 30 s, E3 would have stopped for ~10 s at
  0:31, so warm-ups make 60 s. E6 and E7's warm-ups took 39.5 and 60.0 s (opening 25.7 and 45.4 s, the segments
  13.8 and 14.5 s), all of it before Play.
- In the browser (tools/dev-server.js, TorrServer and the test copy tunnelled from the home server, Chromium on a
  3456 px screen): Better Call Saul's title page warmed its 4K S1E1 release (`8cfa3d13`) in 115 s: file list 2.1 s,
  open 26.0 s, 60 s of 4K video 87.4 s. Play then reused the warm-up's pick (no `/gst/pick`), had the file list in
  0.3 s and the master in 0.24 s. The video moved 3.4 s after Play; 1.9 s of that was the 4K segment crossing the
  tunnel to the Mac.

**Giving way, measured** 2026-12-22 on the Mac (a stub TorrServer at 400 kB/s per read, the code before and after): in 3 s of
another player waiting the warm-up read 1.18 MB before, nothing after; in the 5 s after its page left 1.96 MB before,
nothing after. How much sooner a real start comes wasn't measured.

### Switching releases (`warm.js` `like=`, `align.js`)

A player switching to another release of what it plays (desktop/README.md "Switching releases while playing") asks
`/gst/warm?link=<release>&like=<hash>:<file>&at=<t>&secs=<n>`: the file of the same episode as `<hash>:<file>` (by
its SxxEyy; the film's largest video), the moment `t` of that file found in this one, and `n` seconds made from there.
The answer adds `at` (in this file), `shift`, `aligned` (`same`, `subtitles`, `guess`) and `pairs`; `made`/`seconds`
are what this call made and how long that took, which the upgrade goes by. Such warm-ups don't wait for the two-at-a-
time limit (a viewer waits on them).

**Releases are cut differently.** Desperate Housewives S3E20, measured 2026-11-28 by pairing English subtitle lines
(a local remux on ruby's TorrServer): the 720p `0b667957` (2561 s) against the 1080p `98dbecc5` (2472 s) is 3.4-4.1 s
earlier at 3:17 (the 1080p opens with a network bumper), 38.5-40.1 s later at 20:00, 83.6-85.4 s later at 38:20. The
shift steps at act breaks, so neither the same time nor the lengths' ratio is the same moment. `align.js`:
- lengths within 1 s: the same timeline;
- else the playing file's subtitle lines from 120 s before `t` to 45 s after (what it has made), and this file's
  stretch where the ratio puts it, as wide as the difference plus 30 s (at most 120 s), made first; lines said in both
  (letters and digits, 8+ characters; a line said twice in the stretch pairs with nothing, the same line within 3 s is
  one: two ffmpeg runs over the same seconds wrote it 0.4-2 s apart) give the shift: the middle of the 5 nearest `t`,
  at least 2 within 1.5 s of it;
- else a guess: the earlier of `t` and where the lengths' ratio puts it, so the viewer sees some again rather than
  misses some. (The earlier of `t` and `t` + the difference, the first version, put 5:27 of the 720p `cc382536`,
  which has no subtitles and runs about 230 s longer, at 1:37 of the 1080p.) An upgrade never moves on a guess.
Checked on the pair above: at 200 s → 196.6 s (shift -3.4), at 1200 s → 1240.2 s (+40.2), both from 3 lines; at 2300 s
the playing file had made only 12 s there (6 lines, 1 pair): the guess, 2300 s.

## Loading progress

`/gst/<hash>/heartbeat?index=<file>` adds `Startup: { pct }` (`startup.js`), which the loading card shows as a
percentage and a bar (desktop/progress.js). Lampa's own heartbeat (no `index`) is unchanged. `pct` is the share
of the bytes starting needs that TorrServer already holds: the first 20 MB of the file (ffprobe's
`-probesize`) until the probe is done, then up to the end of segment 0 (bitrate × its length). For a resume
(ffmpeg's run starts past segment 0) it is the bytes from where ffmpeg reads (the latest `/gst/src/` read
TorrServer has to answer, `source.waiting`), about one segment's worth: measured on segment 0, the Ruby Mac
app's resume of Desperate Housewives S3E20 at 17:40 sat at 62 % for the 58 s its cold torrent took (2026-11-27
14:03 UTC). Checked in Node on a made-up piece map (2026-11-28): the file's start complete and the resume's
pieces a quarter in gave 25 % (was 99 %). The count
comes from TorrServer's `/cache` piece map (`PiecesLength`, each piece's `Size` / `Completed`), from where the
file starts in the torrent, so bytes already cached count, and so do bytes an earlier open kept on disk
("Opening a file again"). It stays at 99 until the first segment the player asks for is written (segment 0, or
the one it resumes at), then 100. It doesn't count the Cues piece at the end of a Matroska file (one piece).

Checked 2026-10-20: `report()` on a made-up piece map (a film starting inside piece 3; 13 pieces of 1 MiB
done = 49 %, plus half a piece = 52 %). End to end with Big Buck Bunny from cold, this service on the Mac
against the home server's TorrServer, in the built-in browser: "Connecting to the torrent… 1 peer, 3 peers",
then 0 % → 4 % → 60 % → 99 % within 3 s, and 100 % once segment 0 was written. In that test the time
after 99 % was the Mac reading from the home server over the tailnet (~1 MB/s). On the home server this service
reads TorrServer over localhost.

## Dead swarms (`swarm.js`)

What Lampa's lists show and what the player switches on (desktop/README.md, "Dead swarms").

- **Real seeder counts.** `GET /gst/swarm?hash=<h>,<h>…` scrapes the public trackers in `REMUX_TRACKERS` (BEP 15
  over UDP, up to 70 hashes a packet) and answers `{ seeders: { hash: n | null }, dead: [{ hash, title, size }] }`.
  `n` is the highest count among the trackers that know the hash. A tracker answers 0/0/0 for a hash it has
  never seen, so `null` means unknown, and the list keeps the indexer's number. Counts are cached 15 minutes.
  Why: indexers' counts go stale. On 2026-10-20 LimeTorrents listed Spider-Man No Way Home's WiKi release
  (x265 10-bit, TrueHD, 16.5 GB) with 19 seeders, and the trackers had 2–5. From the home server the four
  trackers answered in 0.1–0.65 s (exodus.desync.com didn't, so it's not in the list), so a tracker that
  never answers costs at most 1 s. This Mac's network blocked outbound UDP that day, so only the home server
  could be tested. Measured through this service: 4 hashes in 0.86 s cold and 0.19 s cached, 221 releases
  in 1.66 s. A random hash gives `null`. The service's own TorrServer announcing a hash makes it known with
  0 seeders.
- **Dead.** A torrent is dead when a request has waited on its data (the probe or a segment) for 25 s and
  TorrServer's byte count (`bytes_read_useful_data`) hasn't changed in that time. Warm-up behind CGNAT takes
  12–16 s ("Why starting takes longer than a seek"), hence 25 s. Sampled every 5 s. A player retrying within
  5 s keeps the wait going: Lampa gives up on a master after 20 s and asks again (Caddy's 499s in the
  Vikings case below). Before marking, a tracker must answer, so this server's own outage never counts. Dead
  releases are kept a day in `REMUX_SWARM` (7 days until 2026-10-27), for everyone, unless one plays (120 s, releases.js) after it was
  seen dead: then it isn't. On 2026-10-27 `23609c03` (Desperate Housewives S2 720p PROTON) was called dead at
  07:32:59 and played 120 s ten seconds later, `167a5870` (the S01-08 720p pack) the same at 13:20, and both
  stayed hidden as dead, so S2E12 had nothing to offer. A test copy on the home server with the real memory
  offered both for S2E12 again. The heartbeat adds `Swarm: { dead, stalled, waiting, gaveUp }` (`gaveUp`: ms since the player hung up on a segment it was never sent, null once one is served: an AirPlay TV asks four times, 5 s each, then stops, 2026-12-20; `waiting`: requests held for the torrent now; desktop/swarm.js calls a release too slow only while one is, since a player that asks for nothing makes any torrent look slow).
  - The count compared is "changed", not "grew": a torrent closed for being idle and added again starts
    at 0. The first version compared "grew". It called WiKi dead while it downloaded 2.6 → 11.7 MB, because
    its count from an earlier try was higher.
  - Cases: WiKi on 2026-10-20 at 10:02 (2 seeders connected, 0 bytes after the first 44 MB). Vikings
    (`bbbc0a68…`, 2026-10-20 at 00:57): three master requests got 499 after 20 s, then a 500 when ffprobe gave
    up at 90 s. In the tests on 2026-10-20 (a test copy of this service on the home server), a random
    hash (nobody seeds it) was marked dead 25 s after its probe began waiting. WiKi, alive again at about
    3 Mbit/s, never was (`stalled` stayed under 5 s for 3 minutes): that's "too slow", the player's call.
  - **Only a wait on the torrent counts.** A request counts while its connection is open (a closed tab's
    request doesn't) and, for a segment, while ffmpeg runs unpaused for it (`session.js` `reading()`). Data
    coming is TorrServer's count changing *or* ffmpeg writing a fragment: for a file TorrServer already holds
    whole the count stands still (Big Buck Bunny's for minutes while it played, 2026-10-20). `/gst/remove`
    answers the requests waiting on the session it closes at once, instead of after 90 s.
  - Why: VisionQuest S01E01 720p SYLiX (`4e5a2c99…`) was marked dead on 2026-10-20 at 14:29:22 UTC with 21/295
    peers and 237 seeders, minutes after playing 70+ segments to the iOS simulator. A new tab (14:28:50, after
    Safari was force-quit) asked seg0 of the session whose ffmpeg was near seg70. seg0 had been pruned (40
    behind), but it was inside the run (`start ≤ n ≤ cur + 6`), so the request waited for ffmpeg to write it,
    which it never would, and `flow()` paused ffmpeg (70 ahead of the "player" at 0). Nothing read the
    torrent, the count stood still, and the tab's retries every 4 s kept the wait going: ten seg0 requests
    timed out at 90 s from 14:30:22 on, with no "ffmpeg from segment 0" in the log. Any seek back more than 40
    segments into a run did the same. Now a missing segment behind ffmpeg starts a new run there. Reproduced on
    the Mac (this service with ruby's TorrServer, Big Buck Bunny: segments 0–50, then seg0 four times, aborted
    after 20 s each): before the fix no new run, `stalled` 140 → 178 s and `waiting` 4 after all four were
    aborted; after it, "ffmpeg from segment 0" and seg0 in 5–9 s, `stalled` 0. (This Mac can't reach the
    trackers over UDP, so the mark itself can't happen here; `stalled` past 25 s with a tracker answering is
    what marks.)

## Picking a release (`pick.js`, `releases.js`)

Which torrent Play starts used to be decided by each browser (desktop/README.md "Play"); since 2026-10-20 it
is decided here, so every device, the TV included, gets the same releases in the same order, and the
browser no longer needs Jackett's key. `GET /gst/pick?tmdb=&kind=[&season=&episode=][&lang=ja]`:

1. **The title** from TMDB (`tv/<id>` or `movie/<id>`, cached 6 h): names, dates, runtimes, seasons, genres.
2. **The search**, `Category[]` 2000 (films) or 5000 (TV), plus 5070 for anime, by each of the title's names
   (`rubyPick.queries`, since 2026-12-31): the original one, the English one, and for anime its Latin-letter Japanese
   one ("Koe no Katachi"). Cached 10 minutes, so the player's Quality menu and the next episode don't search again.
   Until then only the original title, as Lampa's own parser does, so a foreign film was looked for in its own
   script, where few releases are. Copies to play in 4K/1080p/720p, old and new code over the same Jackett answers for
   31 titles (2026-12-31):

   | title | old | new |
   |---|---|---|
   | A Silent Voice | 0/1/1 | 0/36/4 |
   | Amélie | 0/6/2 | 0/10/3 |
   | Parasite | 6/15/1 | 8/22/2 |
   | Spirited Away | 0/1/0 | 1/32/7 |
   | Your Name | 4/7/1 | 8/41/3 |
   | Demon Slayer: Infinity Castle | 0/0/0 | 1/67/7 |
   | Attack on Titan S1E1 | 0/1/0 | 0/24/1 |
   | Squid Game S1E1 | 1/2/1 | 1/5/1 |
   | Money Heist S1E1 | 0/3/1 | 0/6/3 |
   | One Piece S1E1 (the anime) | 0/2/1, all the 2023 live action | 0/4/1, the anime |

   The English titles among them (Avatar, Inception, Dark, The Boys, …) kept the same copies. What the new rules drop was
   read one by one: Italian or French dubs with English subtitles, and that live action.
   **Each indexer is asked on its own** (since 2026-12-20, `jackettSearch`), and the pick takes what came within 6 s
   (`INDEXER_WAIT_MS`). A slower indexer runs on, at most 60 s, and is in the next pick; the log says
   `without limetorrents (no answer yet)`, then `indexer limetorrents: 38 results … in 26.2 s`. The pick waits longer
   only when the answers so far have nothing to play. An indexer that fails leaves out just its own results.
   Jackett's combined `all` search answers once its slowest indexer has: on 2026-12-20 LimeTorrents alone took 26.2
   and 35.1 s on the home server and the other six 0-4.4 s, so Desperate Housewives S4E10's pick gave up at its 30 s
   limit, the browser's own search took 26.6 s more, and the episode started about a minute after Play. Searches had
   taken up to 5.7 s on 2026-12-15 to 18 and 10-39 s on many since that evening (Jackett's log). Checked the same
   day with a stub Jackett whose third indexer took 35 s: the old code failed after 30.0 s, the new one picked in
   7.0 s (1 s of it trackers), had the third's release once it answered, and waited for it (36 s) when only it had one.
   Lampa's own search (`/gst/jackett/…/all/…`) goes through the same function and shares the answers.
3. **The swarm** (`swarm.js`): the trackers' real seeder counts, and releases seen dead left out. That needs
   each release's info-hash. LimeTorrents and TorrentGalaxyClone give only a `.torrent` link, so `pick.js`
   fetches each such link from Jackett once (16 at a time) and keeps its hash (in memory, the last 20,000
   links). Only the links of releases Play could start are fetched: `rubyPick.ranked` over them with the seeders
   set aside (title, resolution, language, the episode). Until 2026-10-26 every one was: 741-987 links per pick
   for six series that day, which waited the full 2.5 s (LimeTorrents was refusing the bursts, 0 hashes in time
   for four of the six), and the bursts made LimeTorrents refuse Play's own release too. Measured the same day on
   the home server, the deployed service and a test copy with the filter, the same six series (Desperate
   Housewives S3E4, Friends S5E2, The Office S3E3, Game of Thrones S2E1, Better Call Saul S1E2, The Big Bang
   Theory S4E5), each picked twice: 0-35 links instead, the pick 1.3-2.4 s on first ask (was 3.9-4.6 s) and
   0.04-1.3 s with the search cached (was 2.5-2.9 s), the same top release each time. The log line says where a
   pick's time went: `(search 577 ms, links 300 ms, trackers 627 ms)`. Jackett answers with a redirect to the magnet (both indexers, 2026-10-20), or with the file,
   whose hash is the sha1 of its bencoded `info`. The pick waits at most 2.5 s for these; a link not done
   by then takes a twin's hash (same name and size on another indexer) as before, and is ready for the
   next pick.
4. **The ranking:** `desktop/pick.js` itself, run here in a `vm` sandbox (`rubyPick.alive`, `rubyPick.best`:
   English, this title, this episode, enough seeders, ranked by picture quality). The home server's copy
   is `desktop-pick.js` next to `server.js`, copied in by `lampa-setup.ps1`; in the repo it's
   `../../desktop/pick.js`. So the browser's fallback and the server can't drift apart.
5. **Memory** (`releases.js`, `REMUX_RELEASES`):
   - **Played:** this service sent 120 s of the release's video for that title, counting each segment
     once, without a segment the player waited half its length or more for (that starts the count again, since
     2026-11-28: Desperate Housewives S3E20's 98dbecc5 crawled to 120 s after it was reported too slow and was
     offered first again). The title comes from the master's `tmdb`/`kind`, or the `.t<id>` / `.m<id>` in a segment's
     path. A played release comes first in its resolution for that title.
   - **Failed:** `swarm.js` saw it dead, or a player switched away from it and said so
     (`/gst/pick/failed`: no peers within 45 s, too slow, no video in it). It isn't offered again, for any
     title, for a while (`FAIL_KEEP_MS`): no peers 6 h, too slow 6 h to 7 days ("Slow" below), dead 1 day, no video never, any other
     reason 1 day. A torrent that sends nothing does so whatever it was opened for, but only at that time:
     seeders come and go, and this server's download is shared. Until 2026-10-27 every failure was for good
     (the user's call that day to make them expire). A later "played" (picked by hand
     from the list) clears it. Matched by hash; a release whose hash isn't known (its link not resolved
     in time, no twin) is matched by the failed release's name (`rubyPick.key`), which the report sends.
     **Unless nothing else is left:** when every release the ranking would offer failed once, those are
     offered again (the log line says `(offered again: nothing else left)`). "Too slow" and "dead" describe a
     moment: on 2026-10-27 Desperate Housewives S2E12 said "no good English copy" because both S2 1080p packs
     (`739a093b` SiGMA, `4b3e45fe` KONTRAST) had played for the title and then each had one slow minute.
     Checked the same day with a test copy on the home server and the real memory, with the two 720p releases
     marked failed: S2E12 got 1080p 2 and 720p 3 instead of nothing. With the failures expiring, the same
     copy gave S2E12 1080p 2 (SiGMA and KONTRAST, failed slow 21-27 h before) and 720p 2 without the
     fallback; `0b667957`, failed slow 4.9 h before, was still left out.
   - **Slow** (since 2026-12-20, `releases.paced`): a release that kept a player waiting, by the server's own count or
     the player's report, is out for 6 h, then 24 h, 3 days and 7 days as it happens again (`SLOW_KEEP_MS`; one viewing
     counts once), and isn't "played first" again until 20 min of it were sent without a freeze. The player's buffer is
     guessed: each segment sent adds its length (30 s at most), waiting takes away, and 20 s below nothing within 5 min
     is a freeze that counts. Starts, seeks and warm-ups don't. A request the player hangs up on does (an AirPlay TV
     asks four times, 5 s each, and the phone may be locked, so nobody else reports it). Why: from 2026-11-20 to 12-20
     two Desperate Housewives packs (363e31e3 S04, 98dbecc5 S03) took 57 % of the 191 segments waited over 3 s for, and
     64 of 82 picks for those seasons still began with one: 120 s without a long wait made them "played" again.
     Replayed on that month's log (which lacks the requests given up on) the rule marks 98dbecc5 on 11-27 and 363e31e3
     on 12-05, nothing else. The rest as above: offered when nothing else is left, and as an `upgrade`.
   - **Lacks** (since 2026-12-29, `releases.lacks`): a pack without one of its episodes isn't offered for that episode again, on any
     device, also when nothing else is left. Told by `/gst/warm` (404 "isn't in it") and by a player
     (`/gst/pick/failed?why=lacks&season=&episode=`), only when the pack's file names give that season's episodes. Desperate
     Housewives' S04 SiGMA pack (363e31e3) has no S4E14 and was offered first for it.
   - **Audio** (since 2026-12-31, `releases.heard`): the languages of a release's audio tracks, once a file of it was opened. One
     with only dubs in other languages is never offered for that title again; an anime copy without English (or without
     Japanese, when that is asked for) only when nothing else is left. The names say it only sometimes: "Which audio plays".
6. **The answer:** each resolution's releases, best first, at most 10, one listing per torrent (several
   indexers list the same one). `upgrade`: up to 3 per resolution that failed lately, which a player only moves up
   to after measuring them keep up (desktop/upgrade.js), never starts with or switches down to. Each is what Lampa's torrent flow reads (`Title`, `Size`, `Seeders`,
   `MagnetUri` or `Link`, `InfoHash`, `played`). Jackett's `.torrent` links carry its key
   (`jackett_apikey=`), so they are handed out as `http://127.0.0.1:<port>/gst/link?u=<the link without
   the key>`. TorrServer, on the same machine, fetches that, and this service fetches Jackett's link with
   the key and passes on the file or the redirect to a magnet. It only fetches links under `JACKETT_URL`.

### Which audio plays (`media.js` `pickAudio`)

The language asked for, else English, else the title's own language (TMDB), else an untagged track, else the file's
default. Commentary and audio description only when there is nothing else.

Until 2026-12-31 it was the language asked for, else the default track. On 2026-12-27 16:24 UTC a download of A Silent
Voice came in German: the release (`21a440ce`, "A Silent Voice The Movie 2016 1080p CR WEB-DL AAC2 0 H 264-OldT") has German,
Spanish, Spanish, French, Italian and Japanese audio, every track flagged default, and no English. The first was German.
Played two hours later it was German too. It was the only 1080p copy the search by the Japanese title had found (step 2
above). Now:
- that file plays in Japanese with English subtitles, and a copy with English is preferred to it (step 5, "Audio");
- a file with only foreign dubs, when Play chose it (`strict=1`, from desktop/play.js), is refused: `409 no English audio:
  this file has de, es, it, fr`, and the player opens the next release. One picked by hand in Lampa's list plays;
- a warm-up says which title it is for (`tmdb`, `kind`), as the choice depends on it. A session opened without is looked at
  again once the title is known, and a track that is neither the one asked for nor English has its own cache folder
  (`<hash>-<file>-<lang>-a<track>`), so segments of two tracks never mix.

### Another film of the same name

On 2026-10-21 Play on Nolan's "The Odyssey" (tmdb 1368337, 173 min) played `f4f90193` "The Odyssey (2026)
(1080p AMZN WEB-DL x265 10bit EAC3 5.1 Celdra)": The Asylum's mockbuster (tmdb 1698863, 86 min, 2026). Same
name, same year, so `desktop/pick.js` kept it, and its 940 seeders ranked it first. Every one of the 13
releases offered was that film (ffprobe on ruby of four of them: 86 min each; two said "NOT The Chris Nolan
FILM"). An AI reading the names wouldn't help: they are the same names. Two checks:

- **Not out at home** (`pick.js` `notOut`): the pick asks TMDB for the film's `release_dates` too. Before its
  first digital, physical or TV release anywhere (types 4/5/6) minus 7 days for leaks, the answer is
  `{ choices: [], notOut: "2026-11-17" }` without a search (0.5 s), and Play says when it comes out. A film
  TMDB has no such date for is searched as before, unless it hasn't come out anywhere yet (`notOut: "soon"`;
  The Mongoose, in US cinemas 2026-10-30). `GET /gst/home?tmdb=` answers just `{ notOut, none }`, for the Play buttons
  (desktop/README.md "Play"). `none` (also in the pick): every indexer answered and nothing can be played, `cinema` when the
  film came out at most 120 days ago and has no home date, else `none`. Kept in memory for an hour per title or episode. A
  film that looks like cinemas only is searched for by this call itself, once an hour. Jackett answers 200 with no results and
  `Indexers[].Status` 1 for a site that is down (2: it answered); such a search is never called empty (2026-12-25).
- **The length** (`pick.js` `sameFilm`, at `master.m3u8` with `tmdb`/`kind=movie`): the probe already knows the
  file's duration. Under 0.7× or over 1.5× TMDB's runtime and 20+ min off, the master answers `409 another
  film: this video is 86 min, The Odyssey is 173 min` and `releases.js` marks it `wrong` for this title only
  (it is the right film for the other one); the pick leaves it out for this title from then on. The margins
  leave room for other cuts (Kingdom of Heaven's director's cut 1.35×, Apocalypse Now Final Cut 1.24×). TMDB
  runtimes under 40 min and series are not checked. Measured 2026-10-21 with a local remux against ruby's
  TorrServer: `f4f90193` refused in 7.8 s.

What stays with the device: the resolution (screen and measured speed) and video it can't decode
(`compat.js`), so the answer lists every resolution.

**The concrete case.** On 2026-10-20 at 00:57 `bbbc0a68…` (Vikings S06, NF WEB-DL H.265, G66) sent nothing
for 90 s: three masters got 499 after 20 s, then ffprobe failed. It was opened from Vikings: Athelstan's
Journal's page (tv 65491), and is Vikings S06 (tv 44217). Checked 2026-10-20 with a local copy of this
service against the home server's Jackett: Vikings S6E1 offered it second at 1080p (35 seeders, three
listings). After `POST /gst/pick/failed?hash=bbbc0a68…&tmdb=65491&kind=tv&why=dead`, all three listings were
gone for tv 44217 too. On the home server, after deploying 20c24c1 (2026-10-20 16:40 local), the same
report was made for the real failure, with the same result: `317 found, 19 dead, 3 failed before, 1080p 2,
720p 2`. The pick took 1.0 s there with a real tracker scrape (19 releases had 0 seeders on the trackers),
29 ms cached. A `/gst/link` link fetched on the home server answered 302 to the release's magnet (a
TorrentGalaxyClone listing), and no link in the answer carried the key.

**Releases with only a link** (2026-10-20). Play on *Matchbox the Movie* (movie 1148365) at 17:34 UTC put
first in 1080p LimeTorrents' "Matchbox The Movie 2026 1080p WEB DL HEVC x265 5 1 BONE" with 3079 seeders. It
was `b317b439`, which the trackers say has 4 seeders; it produced no file list in 45 s, the browser switched
and reported it (`b317b439 failed (nopeers)`), and the next picks still said "0 failed before" and offered it
first. Jackett gave it no hash, so neither the scrape nor the failed mark could reach it, and its twin by name
was another torrent (Knaben's `d9576d60`, same name and size). Checked on the home server the same day with
this code and the old in a copy next to the service (its own Jackett, a copy of `releases.json`), each run a
fresh process:

| title | results (link-only) | old: pick cold / cached | new: pick cold / cached | what changed |
|---|---|---|---|---|
| Matchbox the Movie | 185 (85) | 0.9 s / 0 ms, 0 failed before | 1.3 s / 0 ms, 85/85 hashed, 1 failed before | BONE `b317b439` gone; the 1080p BONE offered is `d9576d60` with the trackers' 3087; LimeTorrents' 2160p "WEB DV HDR H 265" 116 → 191 seeders (`839e6500`), 1080p "WEB H 264" 309 → 605; two 720p listings found to be torrents already listed |
| Vikings S6E1 | 317 (84) | 1.8 s / 0 ms | 1.7 s / 0 ms, 84/84 hashed | one more release dead on the trackers |

From the Mac through the home server's `/gst/link`, Matchbox's 85 links answered in 0.27-0.77 s each, all 85
at once in 0.81 s, every one a 302 to a magnet. The `.torrent` path was checked on Big Buck Bunny's file
(`dd8255ec…`, as its magnet says).

**Measured 2026-10-20** (local copy on the Mac, the home server's Jackett over the tailnet; the Mac blocks
UDP, so each scrape waited its 1 s timeout): Vikings S6E1 317 results, the pick 1.9 s cold, 1.0 s with the
search cached; Inception 206 results, 1.8 s; Cyberpunk: Edgerunners 392, 2.1 s; Frieren (anime) 253, 4.3 s,
`lang=ja` → audio `ja`. Played: Big Buck Bunny played through the dev server was recorded
(`dd8255ec played 122 s of m10378`) 43 s after its master (13:29:20 → 13:30:03 UTC), the player having
buffered ahead. A release
marked played in `REMUX_RELEASES` (GalaxyTV 720p of Vikings S6) moved ahead of the BluRay one ranked
above it.

## Downloads (`download.js`)

For watching offline, mostly on iPhones (the user's call, 2026-10-20): one torrent file becomes one MP4 that
the phone keeps and plays without Lampa, in Files or the TV app. Chosen over two alternatives:
- **The raw torrent file:** no work, but an MKV with E-AC3 doesn't play on an iPhone.
- **Offline inside Lampa** (a service worker storing the HLS segments): Safari's storage limits and its
  eviction of a site's data after 7 days unused, for multi-GB films.

Rebuilt 2026-12-31, after a film came in German ("Which audio plays" above): English as in Play, several audio and
subtitle tracks inside, and a job that finds its way past bad copies, slow ones and restarts.

**0. The copy** (`candidates`, `look`): the releases Play would get (`pick.js`), 1080p first, else 720p, else 4K. Films over
8 GB come after the others of their resolution: they are for a phone, over its connection. Each is opened before it is
taken, and the next one is tried when it:
- has nobody sending it (45 s), no video, or not that episode; is another film (`sameFilm`); is in a format nothing plays;
- has only foreign dubs. An anime copy without English, or video iPhones don't play (AV1, VP9, 10-bit H.264), is set aside
  for when there is no better one. A foreign film in its own language with English subtitles is right as it is;
- crawls: after 90 s, over an hour to go. After three of those the quickest one is taken;
- sends nothing for 3 minutes, or can't be made into an MP4.
What it learns goes into the release memory, so Play knows it too.

**1. The file**, copied to disk (`raw-…`) by one reader, while ffmpeg follows right behind it (`source.js` `arrives`: it reads
`/gst/src/` as always, which serves what is on disk and waits at its edge). Video copied (`hvc1` tag for HEVC). Audio, as AAC:
the track that would play first, then English, the title's own language, Bulgarian, Russian and Italian, one of each. The
file's own subtitles as WebVTT.
The sound is what takes the time once the torrent is fast: A Silent Voice came in 106 s and its two 5.1 tracks ran at about 5
times its length, so downloads use ffmpeg's `fast` AAC coder: 2 min of one track in 3.0 s against 6.8, and closer to the
original (`asdr` per channel 24.6 23.8 25.8 26.4 27.4 dB against 20.9 19.9 25.0 24.8 25.8; ruby, 2026-12-31).
**2. Subtitles:** a `Session` reads those (one run from 0, `delay` 0: they are already on the video's timing). It makes the
tracks exactly as for the player: OpenSubtitles searched, fitted, TV captions replaced. Tracks with no cue that fits this
video are left out. One per language: an iPhone's menu shows only the language. Ones for the hard of hearing only when
there is no other.
**3. The MP4:** a second ffmpeg run on local disk puts them in as `mov_text`, tagged `eng`/`bul`/`rus`. English is on by
default when the audio isn't English. No `+faststart` any more: it wrote the whole file a second time, for a file that is
saved before it is played.

**State and limits:**
- **A job is a title** (`m378064-en`, `t693-1x4-en`), shared by everyone using the server: whoever asks for the same film or
  episode in the same audio gets the one job.
- **On disk:** `<REMUX_DOWNLOADS>/<id>.json` plus a folder of its own. After a restart or a deploy an unfinished job goes on with
  the bytes it has (the last 4 MB are read again); ffmpeg starts over on them, from disk. Until the new process has
  taken over, `GET /gst/downloads` answers from the files.
- **Two at a time:** each holds a torrent (up to 1 GB of TorrServer's RAM) and shares the download speed
  with people watching. Others wait (`queued`).
- **People watching go first:** while a player waits for data (`swarm.othersWait`) a download stops reading, up to 60 s at a time.
- **Disk:** a copy is refused when the free space minus what unfinished jobs will still write (3.1 × their file
  size: the file, pass 1, pass 2) would fall under 20 GB.
- **Expiry:** a ready file is deleted after 3 days, but not within 12 h of someone saving it; a failed job after 1 day.
- **Saving** goes on where it broke off: byte ranges with `ETag` and `If-Range`.
- **What went wrong** is said in a sentence a person understands; ffmpeg's and TorrServer's words are in the log
  (`download m378064-en: "…" left: its audio is only de, es, it, fr`).
- **The torrent:** kept in TorrServer while a download reads it, dropped after, unless a player is using it.

**One reader, not several** (measured on ruby 2026-12-31, the same torrent read by one connection and by four at different places,
each twice): Sintel 19.5 and 15.8 MB/s with one, 18.2 and 17.4 with four; Tears of Steel 25.0 and 10.5 against 16.0 and 17.7. The
swarm sets the speed.

**Checked on ruby** (2026-12-31, from the button's request to the file, a test copy of the service beside the live one):

| | copy taken | size | time | audio | subtitles |
|---|---|---|---|---|---|
| A Silent Voice | [Judas] BD HEVC, dual audio | 2.6 GB | 5 min 20 s | English, Japanese | English, Bulgarian, Russian |
| Frieren S1E1 | EMBER BDRip x265, from a season pack | 0.7 GB | 1 min 52 s | English, Japanese | English, Bulgarian (translated), Russian |
| Night of the Living Dead | YTS BRRip | 1.6 GB | 3 min 2 s | English | English, Russian |

The German copy of A Silent Voice was opened too and set aside. AVFoundation reads the tracks as in the table. With a stand-in TorrServer
on the Mac: a connection cut at 45 %, a handover at 41 % and a `kill -9` at 71 % each went on from there, and the video in the
result was the source's bit for bit (`streamhash`).

**Measured** (2026-10-20, before the rebuild):
- **On ruby** (i7-4790, SSD), Big Buck Bunny 1080p H.264, 276 MB, already in TorrServer: pass 1 took
  17.5 s (about 16 MB/s), pass 2 0.5 s. So pass 1 is bound by how fast the torrent downloads (a 1080p
  WEB-DL of 7.7 GB at the 1.7–4.8 MB/s seen for a 4K release would take 30–75 min). Pass 2 is a local
  copy: about 500 MB/s on that SSD.
- **On the Mac, through this service,** a 30 s 10-bit HEVC HDR10 MKV with E-AC3 5.1 and English + Bulgarian
  SRT: the MP4 has `hvc1` HEVC with PQ kept, AAC 5.1, two `mov_text` tracks with the cues on their original
  times. AVFoundation (macOS) reports it playable, with English and Bulgarian as subtitle options. It also
  lists a "Forced" variant of each, which Apple's players hide from the menu.
- **In the iOS 27 simulator:** Safari asked "Do you want to download …?" and saved it as `Test Film
  (2026).mp4` in Files → Downloads, and it played from there. The subtitle menu couldn't be read: the Mac
  was overloaded (load 140) and the simulator too slow. Check it on a real iPhone.

## Lines out of an ASS track (`tidy.js`)

Since 2026-12-31. Anime releases draw with their subtitles, and ffmpeg's WebVTT keeps all of it as text: a sign as a line per
video frame, a song as a line per syllable, drawings as coordinates, and the subtitlers' notes in braces. The player showed
that, and a download had it. Seen in two releases that day:

| | lines from ffmpeg | shown now |
|---|---|---|
| A Silent Voice, [Judas], English | 8119 | 1864 |
| Frieren S1E1, EMBER, "Dialogue" | 8045 | 289 |

`tidy` takes out what is in braces (outside ASS only styling: an `.srt` may say "{music}"), drawings (`m 0 0 l 2 0 …`), signs in
a font of symbols ("P3cmCn8aUpUoDQ"), lines under 0.2 s, and single words when four or more are on at once (a song in pieces);
the same text again within 0.1 s is one line. The lines it dropped were read one by one in both: no spoken one among them, but a
few on-screen texts drawn word by word went with the songs ("Suimon Municipal Hospital", a phone message). 12-26 ms for the
8119, done again only when more were read.

**Signs and songs** (`media.js` `signs`): a track of only those ("Signs & Songs", "English [Signs/Songs]") is left out. Frieren's comes
first and is flagged default, so it was "English", its Bulgarian was translated from it, and the Russian was lined up with it: 16
lines on one, against 264 of 290 with the dialogue.

**Three rows in two** (`rewrap`, 2027-01-01). DVD captions are broken every 32 letters: "Mom, guess what? Dad's / coming to my
senior / recital next week." covered a third of the picture, and three in ten lines of that download (S4E15, BNVST) have three
rows or more. Those are laid out again in as few rows of up to 42 letters as they need; two speakers, a song, a name or a sound in
brackets keep a row each. Done as the lines go out, for every language, not for ASS: translations are kept by the
English text as it came. Of the 155,834 lines kept on ruby 1,692 had three rows or more, and 188 still do; no word is lost.

**One line at a time, in a download** (`single`): an MP4's subtitle track shows one at a time, and ffmpeg gives a line that starts
with another no time at all (4409 of Frieren's 4921). Those on together are written as one, over each other.

## Subtitles from OpenSubtitles (`opensubs.js`)

Some releases carry only the US broadcast captions as English subtitles. Desperate Housewives S01
(`AMZN.WEBRip.x265-SiGMA`, 2026-10-18): ALL CAPS, speaker labels ("Mary Alice:"), sentences cut into 1-2 s
pieces. Their timing is right: on 37 s of S1E12 the speech energy lined up best with the captions shifted
0.25 s, so the "weird timing" is the cutting, not a delay. Better subtitles come from OpenSubtitles:

- **When.** The browser sends the title's TMDB id with the stream (`desktop/play.js`, `&tmdb=&kind=`), and the
  master puts it into every path below it (`<file>.<lang>.t<id>/`, `m` for a film): after a restart of this
  service Safari carries on by asking for the next segment, not the master, and the session made again from
  that request didn't know the episode (2026-10-18: S1E14 kept its captions after the restart; a session
  without it now logs "no title id"); the
  episode comes from the torrent file's name (`S01E12`, `1x12`). A file with no English text subtitles asks
  at once, and the master playlist waits up to 8 s to list the result. Otherwise, once subtitle 0 has 15
  lines, mostly upper-case text (under 10 % lower-case letters, speaker labels aside) means TV captions;
  then it asks, and so do later episodes of the same torrent, right at the start.
- **Which.** One search (`/subtitles`, parameters in alphabetical order or the API answers with a redirect)
  by OpenSubtitles' file hash (size + first and last 64 KiB) and the title + season/episode. Best: made for
  this file (hash match), then the same source (WEB / DVD / Blu-ray / TV: timings and cuts differ) and
  release tags (service, codec, resolution, group), not for the hearing impaired, most downloaded. Only
  tags count: the show's and episode's words are in most names, and with them S1E12's DVD rips beat the
  WEB rip. **In place of TV captions it is the other way round** (`f.captions`, since 2026-12-31): a disc's first, then
  a broadcast's, a WEB release's last ("In place of TV captions" below), and one that is itself ALL CAPS is skipped
  (KONTRAST's of Desperate Housewives S3: every pick there had been the captions once more). Picks from before are made again when the file
  is next opened: one download each.
  A subtitle whose own data (`feature_details`) or release name (`S01E24`, `1x24`, "124 - <title>") names
  another episode is left out, hash match or not, and a kept pick like that is picked again (`otherEpisode`).
  Found 2026-10-20: Friends S01E01 in the S01-S10 Silence pack (1a6558e5, file 68) got the hash match "124 -
  The One Where Rachel Finds Out", S1E24's lines ("Here's little Ben nodding off"); the file has no captions
  of its own, so nothing lined them up. Its Bulgarian (S01E01, hash match) and Russian picks were right.
- **Garbled text is skipped.** Some old uploads are text read off a DVD's subtitle pictures and never
  checked: words glued where the lines broke ("Look,I thinkhe's just developed a normal curiosityabout the
  human body."), names in lower case ("andrew van de kamp"), "haven'T". Desperate.Housewives.S02.DVDRip.XviD-FoV
  (2009, trusted, 19,417 downloads) is like that, and won for the S01-08 pack 167a5870 (2026-11-02, S2E19):
  its file names have no source or tags, so nothing favoured the ION10 WEBRips other torrents got. Two
  people talking at once never showed together either: the file has no overlapping lines (0 of 844). A
  download with a letter, a comma and a letter (`\p{L},\p{L}`) in over 5 % of its lines, or "i" as a word in
  over 5 % of its i/I (20 or more), is left out of every later search (`REMUX_SUBS/garbled.json`) and the next
  best is downloaded, up to 3 downloads. Measured 2026-11-02 on the 45 downloads kept on ruby: glued, the
  three FoV files 24-29 %, every other file 0.0 %; lower-case "i", FoV's S2E20 (1359663, all lower case, not
  glued) 233 of 233 and a glued FoV file 64 of 270, every other file at most 1 of ~270. One FoV file (1355004)
  is clean and stays. The "i" counts only in English: in Italian it's "the", and the first three Italian downloads
  (The Glass Castle, 2026-12-31) were thrown out for it; on the 140 files kept that day the change lets those three in and
  still catches the same six English ones. Live on 2026-11-02: S2E19 went from FoV to "...S02E19 Don't Look at Me.DVDRip.NonHI.cc.en.BNVST".
- **A file that names no source is taken for a WEB copy** (Desperate Housewives S01-08 pack 167a5870, file
  names like "Season 2/...S02E20..."): a WEB release gets 20 points, as much as trust and downloads together.
  Measured 2026-11-02 against the speech in S2E20's audio (ffmpeg: 300-3400 Hz, loudness every 0.1 s, the
  louder half as speech; the shift with the most agreement, per 5 min): ION10's WEBRip stayed within -0.5..+0.3 s
  from 5 min to the end (the first 5 min are the recap and titles); the DVD rips drifted, BNVST 0.3 -> 4.1 ->
  11.6 -> -9.6 s and FoV 2.4 -> 5.4 -> 9.7 -> -6.7 s ("sometimes earlier, sometimes later"). Picks kept from
  before this (no `v` in the pick file, not a hash match) are made again; the search is free, a download only
  if the pick changes.
- **Not in parts, accents dropped** (`PICK_V` 3, 2026-11-10). Ira's Amélie (2026-11-08, YTS 1080p BRRip,
  Bulgarian): the pick was "le fabuleux destin dam", a 2-CD subtitle (9,646 downloads). Only its first file is
  downloaded, which ends at 1:00:43 of the 2-hour film. The right one, Amelie.2001.1080p.BluRay.x264.DTS-STM,
  lost 100 points as "another film": the file's title split at the "é" into "am" and "lie". Now a subtitle in
  more than one file loses 100 points and title words are compared without accents; checked in Node on that
  day's search answer (old rules: the 2-CD file, new: the STM one). Picks made under older rules are made again.
- **A download that isn't this video** (no fit by timing with 200+ lines to go by, below) is left out for that
  torrent file (`not` in its pick file) and the next one is downloaded, at most 2 per language and session. English
  too since 2026-12-31, and there also one that is only loosely in step ("No English in the file" below).
- **Quota.** A download counts against the account's daily quota (about 20 a day free, 1,000 VIP; anonymous
  downloads are off for this key). Each one is kept in `REMUX_SUBS` (`os-<file id>.srt`, and the pick per
  torrent file), so an episode is downloaded once for everyone. The log line says how many are left.
- **Signed in** once, kept 20 h. A download answered 401 signs in again and is asked once more: on 2026-10-20 a
  token from 17:55 UTC got "401 invalid token" by 19:43, and every download failed until a restart. Why is
  unknown: the token's own `exp` says 24 h, and another sign-in doesn't end an older token (three in a row all
  answered `/infos/user`, measured that evening). The log says the refused token's age and whether a new one
  helped. A failed
  download is tried again after 10 min; before, every subtitle request of the player retried it (once a second,
  `f3647aee:15 bg`).
- **Lined up** with the file's own captions, which are in step with the video, **by their words**: both are
  transcripts of the same dialogue, so a run of 3 words found in exactly one caption anchors that moment.
  Anchors must move forward in both files (the longest such chain), and only runs of 3+ anchors whose shift
  changes by at most 1.5 s count (a chance match of a phrase said twice is a run of one). **A line gets the middle
  shift of the 20 anchors each side of it** (since 2026-12-31; before, the shift was followed from anchor to
  anchor), at the speed of `SPEEDS` that explains the anchors best, within its stretch between two cuts. A cut has to
  save 10 s over the lines after it (`stretches`): S4E15's captions are 1.2 s late for seven lines at 14:00
  and then on time again, and that is no cut. No constant lag any more: it was 0.25 s (from 37 s of S1E12), but S4E15's and S4E13's captions
  are at -0.02 and 0.01 s from the speech in the middle (64 and 99 lines). From 20 caption lines (about a minute),
  again every 10 more: a player keeps a line as first given, so a cut has to be found before it asks. Played back from
  the recorded captions with ffmpeg 80 s ahead (it reads 30 segments ahead), 0.4 % of S4E13's lines go out more than 0.5 s from where
  they end up; every 40 and with none ahead, 26 %. One fit takes 30 ms.
  - **No wrong ones** (2026-12-31): 1,285 pairs of captions and another episode's download, with the first 20 to all of the
    captions read: at most 3 anchors, 8 are needed. Right ones have 15-17 with 20 captions. None with 200
    captions read: the next download is looked at, up to 2, and the captions stay until one fits.
  - **Why not one shift:** the first version found one shift and speed (overlap of "someone is talking" on
    a 0.2 s grid, from 60 lines). S1E14's WEB rip ("...WEBRip.x264-ION10") runs 25/23.976 fast, and on top of
    that its shift moves 12.0 -> 10.7 s, jumps to 12.4 s at 11 min and to 6.4 s at 14:40 (about 5 s of footage
    the Amazon file doesn't have): up to 4 s off ("the subs are a bit out of sync", 2026-10-18). S1E13's DVD
    rip got no fit at all and kept its captions. Broadcast captions run back to back, so "someone is talking"
    is on almost all the time and many shifts score alike.
  - **Checked 2026-10-18** (the fit from anchor to anchor) on the real files from the home server, lining up with every other caption line and
    measuring on the lines it never saw: S1E14 WEB rip median error 0.04 s, 90 % within 0.10 s, worst 1.1 s;
    S1E12 DVD rip median 0.32 s, 90 % within 1.0 s; S1E13 DVD rip median 0.38 s, 90 % within 1.2 s (DVD
    subtitles reword lines, and part of that is the measurement's own noise). End to end through the service
    (test file, ALL CAPS lines, a stand-in download in mixed case shifted 3 s): 45 anchors, shift -2.9 s.
- **Lines already on disk aren't waited for.** A subtitle segment waits until ffmpeg is past it, unless its video is made
  (since 2026-12-22): Safari asked for a pruned segment 53 behind the picture, and `sub0-285` waited for that new run, four
  requests of 4.8 s in a row, though its lines were there. Safari stops loading after such timeouts.
- **A segment's lines stay as first answered** (`said-<track>-<n>.txt` in the session's folder, since 2026-12-22). Safari
  keeps the lines it has and adds the ones that differ when it asks for a segment again: after a seek back in S4E12,
  sub0-183 to 190 came again with the download's lines, and the captions and they showed one above the other. Every new
  fit moves lines too. A new player (a master request) starts afresh with the best lines known. Not kept: an answer with
  no lines, or with some still to come (ffmpeg not past it, not translated yet). When the captions are already on disk
  (a resume), the first answer waits up to 4 s for the download, so it isn't captions first.
- **No English in the file, but another language's lines** (2026-12-29, `session.js` `stepRef`): those are in step with
  the video, so OpenSubtitles' English is lined up with them by timing ("Lined up by timing" below), and Bulgarian or
  Russian from OpenSubtitles too, not with the English download as it came. Desperate Housewives S4E14 (OKKO WEB-DL, `0bca0e21:14`, Russian inside, 25 fps): the English pick
  is timed for 23.976 fps and was shown as it was, 20 s late at 8 min, 100 s at the end ("the subs are off"). Measured
  2026-12-29 on 795 of its 803 lines, against the median shift of the matched line patterns within a minute: median error
  50.5 s before, 0.06 s after, worst 0.40 s.
- **No lines before they are lined up** (2027-01-01, `session.js` `unplaced`, `hold`). Until then the download's own times were
  given until there were 20 lines to go by, and a player keeps what it gets: S4E15 gone on with at 16:20 got two segments 40.6
  and 41.5 s late ("there's something really wrong with the subtitles"), again at every seek back to them, and on the second
  evening, though all 678 Russian lines had been read on the first.
  - A segment now waits for the fit, up to 4 s, then it is answered empty, which isn't kept. The video doesn't wait with them:
    in WebKit it played from 0.2 s on with every subtitle segment answered after 4 s. WebKit asks for one at a time and **never
    again for one it got empty**, so each of them waits (up to 2 min in a row): that keeps step with the picture, and the
    lines start with the segment after the fit.
  - **The file's own lines are kept** (`ownlines.js`, `REMUX_SUBS/own-<hash>-<file>-<stream>.json`), so the next evening's first
    segment is right. So are they after a download, which reads the whole file.
  - The first try is at 10 lines, then every 4 more until it fits, every 10 more until 40, then every 40. It needs a score of 14,
    not 12: 87 starts in 12 real pairs: 83 fit within 62 lines, half by 26, none wrong, and 2 of 348 with a download for
    something else; with 12, 1 was wrong, and 3.
  - Replayed with that evening's lines: before, 2 of 7 segments wrong, and 6 of 7 on the next open; now none, the first
    after 3.4 s, and at once on the next open. With the file read at only 5 times its speed the first four of a first-ever
    opening in the middle have no lines.
  - How long the first fit takes depends on the pair: S4E15's came at 20 lines, S4E14's, timed more loosely, at 66-68 (from
    1500 s). Live on ruby that was 10 s after opening and one segment without lines; read over a slow line, 67 s. S4E16, whose
    lines were kept, was right from its first segment.
  - Shown as it came only where there is nothing to go by: no other lines in the file, or too few (`sparse`: under a third of
    the download's 60 or more in what has been read; mkvmerge's `NUMBER_OF_FRAMES` under 60).
- **That English must fit, and closely** (2026-12-31, `session.js` `nextEnglish`). The next episode, S4E15 (`0bca0e21:15`),
  got "14 anchors, no fit, left as it was": ION10's WEBRip, shown 12 s late in the first 6 min and 119 s in the last 6 (medians)
  ("the subs were out of sync again"). Two causes, both fixed: the fit itself (below), and that a download without one was
  shown anyway. Now one that doesn't fit with 200+ lines read is dropped before the player gets its lines (none of three fits: no
  lines, since 2027-01-01), and one that
  scores under 0.2 per line (`LOOSE`) is shown while up to 2 others are looked at; the best is kept (`best` in the
  pick file; not marked when a download failed on the way, so the rest is looked at next time). S4E15, end to end through the service on ruby: ION10 0.07 per line, then BNVST's DVDRip
  0.52. Against the speech at 31-33 min (whisper, first words of a line): yesterday's lines 99-105 s
  late, ION10 lined up -2.0..+2.4 s (33 lines), BNVST -0.56..+0.40 s (39 lines). `LOOSE` rests on this one episode;
  a different translation of a film often scores 0.1-0.4 as well, so it can cost 2 downloads for nothing.
  Opened for the first time the lines come in as it plays: S4E15 played so (stand-in downloads) changes to BNVST at 220
  Russian lines, 12.8 min, with no line doubled or lost there. At 200 lines the close ones score 0.36-0.59 per line (three
  pairs of S4E15/16), ION10 0.11; at 100 one of them was at 0.19, so not sooner.
- **In place of TV captions: not a WEB release's, and not line by line** (2026-12-31). TV captions come up to a second early or
  late, each line its own way, and ION10's WEBRips are made from them. So the AMZN copies of Desperate Housewives S4
  (`363e31e3`) looked fitted (0 % of lines over 0.5 s from the captions) and were off all the same. A DVD's or a broadcast's subtitles were timed on
  their own, but following the captions line by line put the captions' errors onto those too. Lines against the
  speech (whisper's word times, first three words of a line), over 0.5 s / over 1 s off:

  | | S4E15, 13-17 min | S4E13, 7-11 and 25-29 min |
  |---|---|---|
  | the file's captions | 34 % / 14 % | 27 % / 11 % |
  | ION10, line by line (until now) | 42 % / 9 % | 33 % / 7 % |
  | ION10, middle shift | 36 % / 17 % | 24 % / 9 % |
  | DVD (S4E15), HDTV (S4E13), line by line | 44 % / 12 % | 36 % / 8 % |
  | **the same, middle shift** | **5 % / 0 %** | **5 % / 1 %** |

  Through the service on ruby, the lines a player is given: S4E15 2 % / 0 % (59 lines), S4E13 3 % / 0 % (61, 7-11 min),
  with the captions already on disk. Opened cold (live, S4E15 from 13 min) the first 21 lines are the file's captions, until 20 of them are read
  and the download is there: 14 % / 5 % with those counted, 2 % / 0 % for the next player.
  Each download against the speech with only its own shift taken out says the same of S2E10, S2E11, S2E13 and S3E20:
  ION10 and KONTRAST 18-39 % over 0.5 s, the DVD ones 3-18 %. Not measured in other shows. The timing score can't choose here: it is highest for
  the download made from the captions. Where a whole stretch of the
  captions is off, so is what is lined up with them.
  (Measuring this: an `.srt` cut out with ffmpeg `-ss` is shifted when a line crosses the cut. S1E18's two samples were 2.43 s
  apart on the same captions, and it was left out; S4E13's match the service's own times.)
- With no lines in the file to line up with, a hash match is used as it is, and otherwise the best guess as it is. That
  guess is often far off: another release's timing ("Subtitle files in the torrent" below: 108 s by 40 min).
  Lining it up with the speech in the audio instead was tried on 2026-10-24 and doesn't work with a loudness
  detector ("Lining up with the audio" below).

**Subtitle files in the torrent** (`sidecar.js`, 2026-10-24). Some releases put their subtitles next to the
video instead of inside it. Desperate Housewives S01 by KONTRAST (torrent 79655332) has MP4s with none inside and
`Subs/<episode name>/2_eng,English (SDH).srt`. This service didn't look at them, so the player got OpenSubtitles'
best guess as it was, "Desperate.Housewives.S01E22.WEBRip.x264-ION10": another release, which runs at 23.976/25 of
the speed and has 3-5 s more at each ad break. Against the release's own captions (lined up by words, 626
anchors) it was 10 s early at 1 min, 13 s late at 10 min, 45 s at 20 min and 108 s at 40 min ("a bit out of
sync again", Choko boko, 2026-10-24).
- **Which files.** A `.srt` or `.vtt` of the torrent whose path has the video's name in it (next to it, or in a
  folder named after it), or that names the same episode (`S01E22`), or the only one of a torrent with one video
  and no episode in its name. One that names another episode never is.
- **Not one under 1 KB** (`MIN_BYTES`, since 2026-12-24): YTS's Knives Out (3b2694fb) comes with a 267-byte `.srt` of four
  adverts ("Provided by YTS.MX"). It counted as the film's English, so OpenSubtitles was never asked and there were no
  subtitles on the Mac or the TV (the TV's 238 subtitle requests: four with an advert, the rest empty). Of the 21 kept on
  ruby that day, the 19 real ones are 50 to 144 KB, the others this one and an empty one. A player that got the
  master before (with `sub0`) gets OpenSubtitles' English through it (`session.js` `noOwn`). Checked with a stand-in
  TorrServer and OpenSubtitles, old and new code side by side; a real `.srt` next to a film is used as before.
- **Language** from the words of its name that aren't the video's (`eng`, `English`, `bul`, `rus`...: the same
  patterns as the file's own tracks; `it` only as the name's last word, flags like `forced` aside, so "As It Was.srt"
  isn't Italian); a name with no letters left (`<video>.srt`, `2.srt`) is English. One per
  language the file has none inside: a full one before a forced one, plain before SDH (`SDH`, `HI`, `CC`).
- **Then they are the file's own:** subtitle `sub<k>` like an embedded one, but read whole at once from
  TorrServer (UTF-8, else Windows-1251 for Bulgarian/Russian and Windows-1252 otherwise), not from ffmpeg's
  runs. KONTRAST's are TV captions (ALL CAPS), so OpenSubtitles' English is lined up with them by words as
  above.
- **Read once, kept** in `REMUX_SUBS` (`side-<hash>-<file id>.srt`), and **a subtitle segment waits at most 4 s**
  for one, then gets what is known. Found 2026-11-07 18:08 UTC (Mac Safari, S3E6 of the KONTRAST S03 pack, 1 peer
  at 0.0 MB/s): the .srt, already read when S3E6 played that night, was read from the swarm again and took 49 s.
  Every subtitle request waited for it; the access log has `sub0-0.vtt` 499 six times, about 6 s each (Safari
  gives up), and the video stalled at 3 s on segments the folder already had (Safari loads nothing more after
  subtitle requests time out, "A subtitle segment the player waits for" above). No subtitles until 50 s in.
  Checked in Node against a stand-in TorrServer: the second read made no request, and a hanging one got an
  empty answer in 4.0 s.
- **A dropped torrent lists no files**: once nobody has read it for a while, TorrServer's `get` answers "in db"
  without `file_stats` until something reads the torrent, and a reopen reads nothing before this (the probe is
  kept, `source.js`). The first local test after TorrServer dropped it said "subtitles none". One byte of the
  video is read first then (reproduced with TorrServer's `drop`: "subtitles en" after).
- **A player that got the master before** (with `osen`, the English from OpenSubtitles) carries on after a
  restart without asking for it again: `osen` is then answered with the file's own English track.
- **Checked 2026-10-24** with a local service against ruby's TorrServer, on S1E22: the master lists English as
  `sub0`, the captions were found to be ALL CAPS, and the ION10 download was lined up with them: 626 anchors,
  speed 0.9496, shift 12.2 -> -114.7 s. "Obviously." at 35:01.60 against the captions' 35:01.77 (0.25 s earlier
  on purpose, until 2026-12-31). The Bulgarian (DVD, "1x22 - Goodbye For Now") got 69 anchors by timing and no fit
  ("not this video"): that file has no Bulgarian track.

**Lining up with the audio** (tried 2026-10-24, not built). With no subtitles in the file or the torrent, the only
in-step reference is the speech itself. Measured on KONTRAST S1E22 (the audio extracted with ffmpeg at 8 kHz, a
"someone is talking" score per 10 ms from loudness against the 20th-80th percentile of the 30 s around it, also
band-passed to 300-3000 Hz): over the whole episode the in-step captions single out the right shift (score 3232 at
0 s against about -1900 at ±4 s). That doesn't help: the download has another speed and four edits, and a single
shift and speed picked 25/23.976 at -25 s (median error 73 s). Per window it fails: in windows of 30 lines (about
2 min), searched ±20 s, even the in-step captions came out right (within 0.5 s) in only 7 of 26; ±300 s, in none.
Music and effects under the dialogue score like speech. It needs a real speech detector (a neural VAD, a
dependency this service doesn't have).

**Bulgarian, Russian and Italian** (2026-10-19; Italian since 2026-12-31, the user's request: checked with A Silent Voice's
Crunchyroll copy, whose own Italian lines came at the English ones' times), for a file without its own in that language. Searched (free) as soon as
the master is asked for, by the same hash and title; the master waits up to 8 s for the answers and lists a
track per language found. Downloaded (quota) only when someone picks the track. Of the same release as an
English download that was lined up, it follows the same map; otherwise it's lined up by timing (below).
Picking, on top of the rules above:
- **Same title.** OpenSubtitles files other releases under a film's TMDB id: for "The Odyssey" (2026) the
  Bulgarian "The.Odyssey.The.Making.of.an.Epic.2026.1080p.AMZN.WEB-DL...-Kitsune" won on matching tags
  (AMZN, WEB, group) against a file of the film itself. A release whose title (the words before the year or
  episode) has words the file's title doesn't is now last.
- **Not a cinema copy** (CAM, TS, TELESYNC, TC) unless the file is one: their timing is a cinema
  recording's. Still used when nothing else exists (then lined up by timing).
- **Checked 2026-10-19** through the service and Lampa's player (built-in browser, hls.js) with that WEB-DL
  file: the Bulgarian pick (YTS WEBRip) is within 0.1 s of the file's own English lines at 10:05-10:16
  ("Но сега когато войната свърши" 10:05.15 vs "But now that the war is over" 10:05.25); with Settings →
  Player → Subtitle language set to Bulgarian, it came on by itself. The master took 2 s with both searches.

**Lined up by timing** (`alignTiming`, 2026-10-19). Words can't be matched across languages, but the
lines' starts can: where people talk and pause is the same in any translation. The reference is English in
step with the video: the download lined up by words, else the file's own English, else the English download as
it is; in a file with no English but another language's lines, those. **Since 2026-12-31 a path of shifts**: at each speed a
release is commonly converted by (1, 25/23.976 and back, 1.001 and back) every start of the download may sit at any shift within
3 min (0.2 s steps), and the best path through them is found (Viterbi): a line scores by how close a start of the reference is
against how often one is there by chance, a drift costs little, a jump (an edit, an advert break) costs 12, about as
much as a dozen well-placed lines bring. The speed with the best score wins; a line's exact shift is the middle one of the
matching lines around it. A fit needs a score of 12 (the first one 14: "No lines before they are lined up" above). Done again as more lines are read, and each time the English it is lined up with is
fitted again (since 2026-12-31: that has all its lines from its first fit on, so this ran once, at 20 captions, and a
later cut was missed: 5.7 s off at the end of S4E13). 45-89 ms for an episode, the old way 161 ms. Why not the pattern of each line's 16 neighbours as before (2026-10-19): releases that cut
their lines differently share too few of them. ION10's S4E15 has 57 % of its starts within 0.3 s of a Russian one (17 % by
chance) and five steps of about 5 s at the advert breaks: 14 anchors, no fit. The old way also took 43 of 281 pairs of
unrelated subtitles for a fit.
- **Measured 2026-12-31** (scratch scripts, the 157 subtitles kept on ruby and the lines of real sessions):
  - 281 pairs of unrelated subtitles score at most 5, 34 matching pairs at least 100, ION10 onto the Russian 49. With only the first lines of the
    reference (18 right pairs, 32 wrong): wrong ones at most 8 at every count; right ones at least 9 with 60 lines, 12
    with 100, 22 with 200, so a right one may wait a few minutes for its fit but a wrong one isn't taken.
  - All 16 Bulgarian and Russian picks kept on ruby fit their English, Amélie's among them (it had needed a method of
    its own, one shift for the whole film, dropped now). Where the old fit was right the two agree within 0.2 s; S3E6's
    Bulgarian was 4-7 s wrong before (read line by line).
  - Another episode's English is refused: S4E14 on E13, E15 on E16, E16 on E15.
  - Knives Out's Bulgarian (the -892.8 s jump of 2026-12-24) at 32 counts of English lines: none over 1 s off up to
    5 min past the English read. With 30 s cut and 12 s put in: no line over 1.5 s off.
  - Not measured again: the two Odysseys below (their files aren't kept).
- **Between two runs** (an edit: a shift jump of more than 1.5 s) a line now takes the nearer run's shift
  instead of sliding from one to the other over the gap (that put lines up to 38 s off below).
- **No fit**: with 200+ reference lines (about 10 min) read, it isn't this video: the track shows no lines (log: "not
  this video") and the next download is tried (above); with fewer, as it is until the next try.
- **Measured 2026-10-19, the old way** (scratch scripts, srt files from OpenSubtitles and the file's own English extracted
  with ffmpeg):
  - **Real, two cinema copies of Nolan's "The Odyssey"**: the Bulgarian for "...TELESYNC.x264-DKS" onto the
    English for "...TELESYNC.HEVC.AAC2.0-SPLiCE". Truth from words: the Bulgarian for SPLiCE is in step with
    its English, and the two Bulgarian translations share 587 3-word runs, which give DKS -> SPLiCE: +12 s,
    then +106 s from 5:30, +126 s from 93:50, +140 s from 98:30 (different recordings with different cuts). By
    timing: 1,019 anchors, 0.15 s. On the 1,402 lines the truth is sure of (its anchors on both sides with the
    same shift): median error 0.08 s, 90 % within 0.49 s, worst 1.47 s; as it was, 106-140 s. The 365 lines in
    the 4 jump gaps can't be checked. With only the first 60 English lines (5 min): 29 anchors, median 0.10 s;
    first 20 (3 min): 6 anchors, no fit yet.
  - **The file from the task** ("The Odyssey 2026 1080p AMZN WEB-DL DDP5 1 H 264-Kitsune", torrent 51090985)
    is The Asylum's 86-minute "The Odyssey", not Nolan's 165-minute film that TMDB 1368337 and every Russian
    subtitle under it are: that's why "Odyssey.2026.1080p.TELESYNC.x264-DKS" showed different lines at 10:05.
    Against the file's own English it gets 17 chance anchors (no fit, "not this video"); so do the Bulgarian
    DKS (16) and SPLiCE (22). The Bulgarian pick ("...WEBRip...YTS", 1:22:56 long, "АСИЛУМ ПРЕДСТАВЯ") is of
    The Asylum's film, filed under Nolan's id: 1,386 anchors, shift 0.02 s, median change 0.01 s.
  - **Known distortion**: that Bulgarian slowed to 25 fps (x 23.976/25), +7 s, and 5 s cut out at 40 min: speed
    found 1.0427 (25/23.976), median error 0.013 s, 90 % within 0.023 s, worst 5.0 s (one line at the cut); as it
    was, 99-201 s. With only pieces of the English (the first 3 min and 60-63 min, as after a seek): 94
    anchors, median 0.013 s at 60-63 min.
  - The Russian for DKS is timed to a SPLiCE-like copy already: against SPLiCE's English, shift -0.3 s.
  - **End to end** through the service (local, TorrServer on the home server, that file with `tmdb=1368337`,
    segments and both tracks asked for in order to 14 min): the Bulgarian lined up at 20, 61, 101, 141, 182 and
    223 English lines with 17 to 217 anchors, shift 0.1 s (0.08 s more than against the extracted srt: the session
    shows the file's own lines in step with the video, mp4.js); "Но сега когато войната свърши" at 10:05.20 vs "But now that" 10:05.17. The Russian:
    0-12 anchors, as it was until 223 English lines, then "not this video: no lines".

## Translated subtitles (`translate.js`)

**Bulgarian where nobody made any** (the user's call, 2026-11-24: "Fjord" (2026), TMDB 1401459, had English
and Russian on OpenSubtitles and nothing Bulgarian there, on subs.sab.bz or subsunacs.net). When a file has no
Bulgarian of its own and OpenSubtitles' search found none, but there is English (the file's own or a download),
the master lists `mtbg`, "Bulgarian (AI translation)", `LANGUAGE="bg"`, so a player set to Bulgarian picks it.
Nothing is translated until a player asks for that track.

**Also when OpenSubtitles can't deliver** (2026-11-24, `session.js` osOff): its search failed, the day's
download quota is spent and the pick isn't on disk (`opensubs.js` quotaOut, until the `reset_time_utc` of a
download that left none or was refused with 406), a download failed, or no pick fitted the video. A subtitle
downloaded before still wins (no quota). A player already given `osbg` gets the translation through it, and
one given `mtbg` keeps it once the quota is back. Checked in Node with both services stubbed (7 cases).

- **What is sent.** An OpenAI model (`REMUX_TRANSLATE_MODEL`, Chat Completions, a JSON schema for the answer)
  gets 40 lines at a time, with their times, and what keeps a film consistent: the title, year and story, the
  characters from TMDB with the actor's gender (Bulgarian past tense and adjectives agree with the speaker and
  the listener), a glossary of names and terms in Cyrillic, notes (who says ти or Вие to whom), and the 8 lines
  before with their translations. The answer adds to the glossary and notes, kept per title
  (`REMUX_SUBS/tr-<movie|tv><tmdb>-bg.json`), so a series' episodes share them.
- **When.** From the first request for the track, the English lines from 30 s behind the player on are
  translated as ffmpeg writes them (at most AHEAD segments, 3-5 min, ahead of the player): 40 at a time, or fewer
  once the first of them is within 60 s of the player's latest video segment (each call sends the title's ~800
  tokens again, and ffmpeg's English came in 2-6 lines at a time: the first live test made calls of 6 and 2
  lines). A subtitle segment the
  player asks for before its lines are done goes first, 12 lines at a time, and waits at most 6 s (Safari gives a
  subtitle request 10 s, and two timeouts stop it loading anything, "A subtitle segment the player waits for");
  lines not done by then are missing from that segment. A download (`download.js`) translates the whole film.
- **Kept**, by English text, per torrent file (`REMUX_SUBS/tr-<hash>-<file>-bg.json`, with what it cost), so a
  film is paid for once, for everyone. A file stops being translated at `REMUX_TRANSLATE_BUDGET` (USD 0.10). A
  failed call waits 1 min; a line left out of two answers is given up.
- **A name said wrong on purpose stays wrong.** Fjord's teacher calls Elia "Ella" and "Elsa" until she says
  "Actually, it's Elia". The first version wrote Елия everywhere (the glossary had "Ella = Елия"), which made
  that line pointless; the instructions now keep such names as said, out of the glossary.

**Measured 2026-11-24** on Fjord's whole English (OpenSubtitles' "Fjord.2026.1080p.AMZN.WEB-DL...-CHORTLE",
2,003 lines, 65,480 characters, 2 h 24 min), translated from the Mac with `translate.js`, 47 calls of 40 lines:

| model, reasoning | cost | time per call | notes |
|---|---|---|---|
| `gpt-6-luna`, none | $0.027 | 7.1 s | picked |
| `gpt-6-luna`, default | $0.058 | 14.2 s (1,400 of 2,300 output tokens reasoning) | some lines left long, no line break |
| `gpt-5.6-luna`, none | $0.064 | 8.4 s | "So, you called Child Protection?" as "Затова сте се обадили" ("that's why"); a wrong note ("Мац is the father") |

Read side by side at 5:39-6:53 (school), 68:49-69:55 (the teacher questioned) and 109:28-110:19 (court), the
three read as natural Bulgarian subtitles, not word for word: names the same throughout (Михай, Лисбет, Нура,
Джудит, Тимотей), "Добре дошъл" to Mihai, "Ваша чест" and Вие in court, ти between the neighbours Lisbet and
Mia. Weak spots: rhymed song lines come out flat ("♪ И с калинка на нея съм ♪"). `reasoning_effort` "minimal"
is refused by both luna models; "none" is accepted.

**Live on ruby, 2026-11-24** (fork `34164364`, Fjord's torrent, PowerShell on ruby asking Caddy for video
segments 63-140 (4:12-9:20) one after another, each followed by `mtbg-<n>.vtt`, faster than real time): the
master listed "Bulgarian (AI translation)"; no subtitle segment waited over 0.1 s; every English line of the
file's own track up to 10:20 had its Bulgarian (35 of the track's 40 known lines; the 5 at 10:43-11:27 were
waiting for a batch, as meant). The file's own English has fewer, longer lines than OpenSubtitles' (one cue
for "I understand, but the phone needs to stay in the backpack"), so the live translation is of those. The
first test before the batching made calls of 6, 2, 4, 4, 2, 7 and 7 lines; the first segment asked for
waited 3.6 s for its 6 lines. Not checked yet: a real Safari playing it.

Not handled: video codecs a browser can't decode (MPEG-4 Part 2/Xvid, VC-1) get an error instead of a
playlist. Dolby Vision profile 5 (no HDR10 base layer) shows wrong colours. Bitmap subtitles (PGS,
VobSub) are skipped. The pickers in `desktop/pick.js` steer away from these.
