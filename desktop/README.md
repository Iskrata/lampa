# desktop/: how Lampa Desktop works

Plain ES5 scripts, no build step. `index.html` loads them before Lampa's own loader, in this order. Each
one waits for the parts of `window.Lampa` it needs (Lampa loads `app.min.js` asynchronously) and then runs.
Everything visual is active only off TVs (`!Lampa.Platform.tv()`: computers, phones, tablets) with
**Settings → Interface → Desktop look** on, so Lampa on a TV stays as upstream ships it. Phones and tablets:
see "Touch devices and phones".

| file | what it does |
|---|---|
| `loading.js` | the startup intro (the wordmark, Netflix-style) and the red spinner in place of Lampa's loaders; first, and on every platform |
| `icons.js` | `rubyIcons.svg(name)`: shared SVG icons (no emoji or text glyphs as icons) |
| `store.js` | where profiles live (`rubyStore`): the profile service at `./sync/` (`server/sync/`) if the server has one, else this browser |
| `profilesync.js` | `rubySync.ops`: what changed in a profile key, as the change the profile service applies |
| `profiles.js` | profiles and "Who's watching?" (`rubyProfiles`); must load **before** Lampa, see below |
| `desktop.js` | density, Apple TV dark CSS, full rows, pixel wheel scrolling, sharp images; shared helpers on `rubyDesktop` (`tmdb`, `details`, `related`, `logo`, `kind`, `card`, `pageY`, `openFull`, `christmas`) |
| `trakt.js` | `rubyTrakt`: Trakt API calls, related titles, the "Connect Trakt" device-code sign-in, the Client ID setting |
| `ratings.js` | thumbs down / up / love on title pages (`rubyRatings`), sent to Trakt when connected |
| `personal.js` | Home rows "Picked for you" and "From your watchlist" (Trakt), and the billboard's picks |
| `trailer.js` | the trailer player shared by the billboard and title pages (`rubyTrailer.attach`) |
| `hero.js` | the rotating featured billboard on Home |
| `title.js` | the full-screen hero at the top of movie/series pages |
| `glass.js` | colour light from the hovered poster, liquid-glass panels |
| `more.js` | "More like this" at the end of title pages |
| `rowload.js` | a shimmering placeholder row at the bottom while Lampa loads more rows/pages (wraps `Scroll.onEnd`) |
| `nav.js` | the Netflix-style top bar and profile menu; Lampa's side menu never opens; text boxes take typing at once |
| `continue.js` | "Continue watching": the first Home row, films + series + anime in progress, with bars |
| `rows.js` | row names in plain words, each title in one row only, where our own rows go |
| `suggest.js` | Home rows "Top 10 today", "Christmas films" and "Because you watched X" ("Rows") |
| `providers.js` | "Browse by provider": a Home row of streaming services, each opening a page of what it has ("Rows") |
| `search.js` | search without source tabs; trending titles before anything is typed |
| `settings.js` | `rubySettings`: the short Settings for everyone, Lampa's own behind a PIN |
| `episodes.js` | a series' episodes on its page: season picker, every episode, a click plays it |
| `avatars.js` | `rubyAvatars`: profile pictures, drawn characters (Simpsons, Rick and Morty, Pokémon) |
| `facts.js` | `rubyFacts`: the full-screen loading screen while a title starts |
| `progress.js` | how far it is, on that card: a percentage and a bar |
| `mylist.js` | `rubyMyList`: + My List on posters, the billboard and title pages |
| `pick.js` | `rubyPick`: from search results, the English releases that will stream, best per resolution |
| `resume.js` | `rubyResume`: where you are in a series; "Continue S2 E5" on its Play button and status line |
| `watched.js` | a title joins the watch history only after 1 minute of watching ("Watched" below) |
| `play.js` | Play without a torrent list or a question: picks the release for this screen and connection, and the file; episodes play on click |
| `startat.js` | Continue's stream starts at the saved time: no segment 0 first ("Starting where you left off") |
| `download.js` | `rubyDownload`: Download on title pages, a film or episode made into an MP4 to keep, for watching offline |
| `nextpick.js` | the next episode from another torrent, found and warmed while this one plays ("The next episode in another torrent"); keeps Next from skipping one the torrent hasn't got ("The next episode, not the next file") |
| `swarm.js` | real seeder counts in every torrent list, dead releases left out; switches to the next release of the same resolution when the playing one stops sending or is too slow ("Dead swarms") |
| `player.js` | the player's labelled Subtitles button, the Quality menu and an AirPlay button |
| `iosplayer.js` | on iPhones, inside iOS's own full-screen player: "Skip intro" and "Next episode in 7" as a line in the picture, and its 10 s forward button skips the intro or starts the next episode ("Skip intro and Next episode on iPhones and while AirPlaying") |
| `airplay.js` | while the video plays on an AirPlay screen, and while a start hasn't played yet, what it does (pause, page hidden, route lost, stuck loading) goes to the remux's log ("AirPlay") |
| `airhdr.js` | `rubyAirHdr`: an HDR film AirPlayed from a screen without HDR changes to a stream with subtitle tracks while it is on the TV (a setting, off by default) |
| `compat.js` | `rubyCompat`: plays on this device or says why: releases it can't decode left out, HDR it can't show as the video playlist, a tap readies the player's `<video>` (Safari), a stuck start ends in an error |
| `presence.js` | who's watching now, in the top bar (the shared `./sync/` folder) |
| `welcome.js` | a new profile's first page: a short guide in steps, in the host's words (`window.lampa_welcome`) |
| `snow.js` | snow over the menus, 1 December to 6 January, never over a film |

Torrents play in the browser through `server/remux` (its README): any file becomes HLS on the server, so an
MKV with HEVC and E-AC3 plays in Safari and Chrome, with subtitles, and AirPlays.

**Name.** The top bar's wordmark and the tab title say "Lampa" unless the host sets `window.lampa_brand`
before the scripts run (the home server's `lampa-init.js` sets "Ruby").

The `ruby` prefix on globals (`rubyDesktop`), storage keys (`ruby_*`) and CSS classes (`.ruby-*`) comes
from the home server this was first built for. It keeps everything clear of Lampa's own names.

## Profiles

Lampa keeps all state in `localStorage` under fixed keys and has no local profiles (its own need a CUB
account). A profile is therefore a set of those keys. The active profile's values are the live keys that
Lampa and its plugins read. Every other profile's values are kept in `rubyStore` as `profile-<id>.json`
(the first local-only version kept them in `ruby_profile_data_<id>`; they move there on the next load).

Switching writes the target to `ruby_profile_switch` and reloads. The swap runs at the very start of the
next page load, before `app.min.js` has read anything and after the old page can no longer write, so
nothing leaks between profiles.

**English only.** Language is a device setting, shared by its profiles, and the fork's own text is
English only: a friend's browser set to Bulgarian (picked on Lampa's first-run screen) showed Lampa's
parts in Bulgarian and the fork's in English. So at page start `profiles.js` sets `language` and
`tmdb_lang` to `en` on every load, also over an earlier choice, and sets `lampa_settings.lang_use =
false`, Lampa's own switch that skips its "Choose your language" screen and removes Settings → Interface →
Language (the user's call, 2026-10-20). TMDB's language row in Advanced settings still shows, but comes back
to English on the next load.

**Sharing profiles between devices.** Run the profile service (`server/sync/`, its README) at `./sync/` on
the same origin. `store.js` detects it with a test write. **The server's copy of a profile is the one that
counts.** A browser's copy is only a cache, because Lampa reads its storage synchronously everywhere.
- **Writes are changes, never copies.** Every write to the profile's keys goes through
  `localStorage.setItem`/`removeItem`: Lampa's, the plugins' and ours. `profiles.js` notes the value each key
  had before, and every 2 s, when the tab hides, and when it closes, it sends what changed (`profilesync.js`):
  - a field of an object, such as one title's progress;
  - ids moved to the front of a list or removed from it (My List, history);
  - cards by id.
  The server applies them to its copy. A page with a stale copy can only add what it changed; it can't put
  its old copy back. Unsent changes wait in `ruby_sync_pending`, so a tab closed too early sends them on its
  next load.
- **Signed out with the page open** (a 401 from `/sync/`): the changes wait too, asked again once a minute and not sent as
  the page closes (the refusal would come after it is gone). Coming back to the tab, or closing the player, loads the
  page again, which gives the sign-in page. Until 2026-12-25 a 401 dropped them like any refused change: one Mac kept playing
  for an evening after its sign-in ended (the streams have their own token), 17 saves were refused, and the next sign-in took
  the server's older copy. Checked in headless Chromium, old and new code side by side: an episode's place saved while
  signed out was gone after signing in again, now it reaches the server.
- **Reads:** the page takes the server's copy whenever it isn't what the page has. That happens at start,
  when the tab comes back, and after playback (never during it), and the page reloads once so Lampa reads
  it, at the same address (a link to a title stays on that title). A profile switch reads it synchronously
  before Lampa starts. `activity` (the screen Lampa is on) and `trakt_last_card` stay per page: not uploaded,
  not applied from the server, not compared (`NOT_SYNCED`, `sameKeys`). Until 2026-10-20 they were uploaded,
  the page closing wrote them last, so the next page found the server's copy "changed" in just those two,
  reloaded to `/` and dropped the link (`?card=1668&media=tv` opened Home, in the built-in browser and the iOS
  simulator). Checked the same day: three title links in a row each stayed on the title, with no reload.
- **Old code can't write.** The service refuses whole-profile writes (409), so a tab still running code
  from before the service changes nothing.
- **Why:** before 2026-10-20 each browser uploaded its whole copy and the last upload won. That went
  wrong three times in three days, each time to Iskrata's profile:
  - **2026-10-18:** an iPhone's first contact sent its old, empty local "Me", which was `p1` too.
  - **2026-10-20 10:37:** a stale `ruby.iskrata.dev` tab wiped the Trakt login and history.
  - **2026-10-20 14:50:** the same tab added one title to My List and put its old lists back.
- **Which profile a device is on** stays on the device. If that profile was deleted on another one, the device asks "Who's
  watching?" and saves nothing until someone is picked (a TV, which has no picker, goes on as the first profile). Until
  2026-12-26 every device went on as the first profile without asking, and what the deleted profile had here went into
  that person's history (reproduced on the dev server with the version before, gone with the fix).
- **A browser's first contact** adds its own profiles to the shared list. Its untouched default "Me"
  isn't added.
  - A profile whose id is taken by a differently named one (every browser's first profile is `p1`) gets a
    new id, and its data goes up as that new profile's.
  - A profile with the same id and name is the same profile: the server's data counts.
  - Data goes up only as a new profile's: the service refuses it for an id that already has data.
- Checked 2026-10-20 in `tools/dev-server.js` with two origins as two devices. The list is in
  `server/sync/README.md`.

Without `./sync/`, everything stays in the browser.

**Profile logs.** Each browser keeps its last 100 profile events (`ruby_events`, a device id in
`ruby_device`): first contacts and what they added, server copies taken (which keys, sizes before and
after), changes the service refused, switches, deleted profiles, and what went into
the watch history or was left out. With `./sync/` they also go up as `events-<device>.json`, and
`rubyProfiles.log(what, info)` adds one. On the home server a watcher journals them with every profile
change and alerts when a profile loses data (the deployment's notes).

Per profile: `favorite`, `file_view*` (progress), `online_view`, `torrents_view`, `timetable`,
`search_history`, `recomends_*`, `activity` and a few more, every `trakt*` key (the Trakt login and all
Trakt plugin state), and `ruby_ratings`.

**The viewer's settings are per profile too** (since 2026-10-20): subtitles on/off and language, anime
audio, autoplaying the next episode, and trailers with or without sound (Settings, `settings.js`). They
used to belong to the browser, shared by whoever used it. A device that had its own values before this
change sends them to its profile once, if the profile doesn't have them yet ("settings kept for this
profile" in the logs), instead of losing them to the server's copy.

**Language, per profile** (2026-11-10, `ruby_language`, Settings → Language): English (the default) or
Bulgarian. `profiles.js` sets Lampa's `language` and `tmdb_lang` from it at every page start, so Lampa's own
menus and TMDB's titles, descriptions and genres are in it; the page reloads on a change. The fork's own text
(top bar, Play, Settings, player messages) stays English: the user's call for Ira, who wanted Bulgarian titles.
Before, every page was forced to English (2026-10-20: a friend's browser in Bulgarian had half-translated
screens). Torrent searches still go by the original title (`parse_lang` "df"), Play by the TMDB id. Checked in
the dev server: Bulgarian rows and title page after picking it in Settings, the key in the server's copy.
- Checked 2026-10-20 in `tools/dev-server.js`. A device with Bulgarian subtitles and autoplay off kept
  both and gave them to the profile. A second device then picked the profile and got both.

Shared: servers, plugins, and `trakt_client_id` / `trakt_client_secret`. The list
is at the top of `profiles.js`.

**Who's watching now** comes from the profile service in one request (`GET ./sync/watching`): every
profile whose presence file is fresh, with its current name and picture. With a plain folder, each
profile's file is read instead.

**Who's watching now.** With `./sync/`, each profile writes `presence-<id>.json` when playback starts,
every minute while it goes on, and `{at: 0}` when it stops. The top bar shows the other profiles that wrote
one in the last 3 minutes: an avatar with a green dot, "Vik is watching Breaking Bad · S5 E14" on hover,
the title page on click. A TV writes too; only the top bar reads.
A host can show the top bar to some profiles only with `window.lampa_presence_viewers` (a list of profile
ids, set in its init script like `lampa_brand`); the others still write their presence. It only hides the
display: `GET ./sync/watching` still answers anyone signed in.

**Pictures.** Edit Profile offers rows of drawn characters, not photos of real people: The Simpsons
(thesimpsonsapi.com CDN), Rick and Morty (rickandmortyapi.com) and Pokémon (PokeAPI's official artwork on
GitHub). A fixed list of image URLs, no API calls; every one was checked to load in Chrome on 15 Oct 2026.
Not Disney: the Disney fandom wiki answers a browser loading its images from another site with a placeholder
(404 for a cross-site image request, 403 for a browser user agent; curl with its own user agent gets through). The choice is the image URL (`img` in the
profile), shared with the rest of `profiles.json`; without one, the face on the profile's colour. Profiles
saved before then hold a TMDB cast-portrait path (`/abc.jpg`), which `rubyAvatars.url` still resolves.

**20 profiles at most** (`MAX`, 10 until 2026-12-25). At the limit the picker simply has no Add Profile. The home
server had reached 10, so nobody new could have joined. A picker taller than the window scrolls (since 2026-12-25):
before, it was centred with no scrolling, so 20 profiles on a phone would have put the first row above the window. In Chrome
that day, 20 tiles: 1,115 px of content in 390×664, 840 in 1440×780, 1,103 in 1920×970; 13 or fewer still fit the last two.

### Welcome guide

`welcome.js` (2026-12-25): a new profile's first page opens on a card about what this is, in steps
(four on Ruby; one card with all the lines until 2026-12-26, the user's call). Why: the
server's log of one new viewer's two visits. They closed Vanilla Sky 4 s after Play, 17 s before it was ready.
- **The words are the host's:** `window.lampa_welcome = { since, steps: [{ icon, title, text, button }] }` in its init
  script, like `lampa_brand`. `{name}` is the profile's name. Without it nothing shows.
- **Between steps:** the button, Enter or → goes on, the arrow at the top or ← goes back, a swipe does both. Only the last
  step's button closes it (Esc closes it anywhere). The card is as tall as its longest step, so the button stays put.
- **Who gets it:** profiles made after `since` (the time is in the profile's id), until it is closed. `ruby_welcomed` belongs to the profile, so another device doesn't show it again, and a reload before
  it was closed does. Not on TVs, whose picker doesn't open either.
- **Keys stop at the guide,** the closing key's release included: Lampa acts on `keyup`, and Enter opened the title
  behind it in the first version.

Checked 2026-12-25 in the dev server, WebKit at 390×844 and Chrome at 1440×900: add a profile, pick it, guide, reload
(still there), close it, reload (gone), and a second browser on the same profile (none).
The steps, 2026-12-26: Chrome at 390×780 and 320×568 (taps, swipes, a 20-letter name) and 1440×900 (keys),
and Safari on the iOS 27 simulator (iPhone 17) with real taps and a swipe.
Ruby's third step, watching on a TV (2026-12-26): AirPlay where the browser has it (`WebKitPlaybackTargetAvailabilityEvent`),
and the address for the TV's browser, where a phone signs it in (server/auth/README.md). Checked in Chrome at 390×780,
320×568 and 1440×900, not in Safari.

## My List

A round + on every poster while it's pointed at, and "My List" on the billboard, toggle the title in Lampa's
Bookmarks (`Lampa.Favorite` `book`): the same list as the title page's bookmark button, per profile. A tick
when it's in. The top bar's My List opens just that list (`component: 'favorite', type: 'book'`), not
Lampa's all-favourites overview. The button stops its clicks from reaching the card, which would open
the title. The title page's bookmark button saves with one click too: Lampa's menu of Bookmarks / Like /
Later / statuses is skipped. The thumbs are the ratings, so Lampa's own "Like" list was a duplicate.
That button says "+ My List" (a tick once it's in) with its label always shown; Lampa's was an unlabelled
bookmark named "Favorites" (simplicity review 2026-10-20). The empty list says "Your list is empty / Add films and
shows with + to watch them later", without Lampa's "Update" button (it said "Your favorites").

**The title page's buttons** (simplicity review 2026-10-20, for every profile): Play, + My List and the thumbs.
Lampa's Subscribe bell, "Platforms" and "⋯" are hidden (`title.js`); the "⋯" menu held only Recommendations
and Interesting Facts. Lampa's emoji reactions were hidden before.

No + on posters on touch devices (phones, iPads). A tap sends iOS Safari a `mouseover` first. When a
visible element appears during it (the +), Safari treats the tap as a hover and waits for a second tap
before the click. Titles took two taps to open (reported 2026-10-20). `glass.js` and `title.js` skip
mouseover on touch devices for the same reason. This rests on WebKit's documented behaviour; it wasn't
checked on a device that day because the simulator wouldn't take input.

## Play

Anything that would open a title's torrent list runs `play.js` instead: the title page's Play (the Trailers
source is removed, so Play no longer offers a choice of sources), the billboard's Play, and a click on an
episode.

1. **Ask the server** (since 2026-10-20): `GET <TorrServer>/gst/pick?tmdb=&kind=[&season=&episode=][&lang=ja]`
   answers with every resolution's releases, ranked (server/remux/README.md "Picking a release"). The
   server searches Jackett with its own key, keeps real seeders and drops dead releases (`swarm.js`),
   ranks with this same `pick.js` (steps 2-3, run there in Node), leaves out releases that failed before
   and puts first those that played for this title. So every device, the TV included, gets the same
   releases in the same order. This device then leaves out video it can't decode (`compat.js`) and
   picks the resolution (step 4).
   **Fallback:** when the server doesn't answer within 45 s, answers an error (a plain TorrServer, a
   remux without a Jackett key: 503) or isn't there, Play does what it did before: it searches the way
   Lampa's Torrents button does (`parse_lang`) through Lampa's parsers, and ranks here.
   Measured 2026-10-20 in the dev server (a local remux searching the home server's Jackett):
   Inception, the server's answer in 1.0-1.1 s (Chromium and Safari 27.0.1) and the 4K Blu-ray HDR10/DV
   x265 (50 seeders) started on a 3456 px screen. With the remux unable to search (no key, 503), the
   fallback started the same release in 1.4 s, its link straight to Jackett with the key in it.
2. **Keep** (`pick.js`) releases that:
   - name a resolution (4K, 1080p, 720p) and have enough seeders (15 / 5 / 3);
   - aren't CAM/TS/screener/3D;
   - are English: no other language in the name, unless it's a MULTi/dual-audio release that says ENG;
     Cyrillic titles never pass. A language named for the subtitles only ("Multi-Subs", "VOSTFR", "Jap+Eng … ESub") is
     read as that, not as the audio (since 2026-12-31);
   - are this title: the release name **starts** with the title (after tags like `[LAMPA]`), followed by a
     year, season, resolution or edition word, not by more words. "Avatar" doesn't match "Avatar Aang The
     Last Airbender", and "Avatar The Last Airbender" doesn't match "Avatar The Legend of Aang". TMDB's
     alternative titles count too when they hold the whole title and more (`names`, since 2026-12-25, in the server's
     pick): all 233 releases of "Ninjago: Masters of Spinjitzu" say "LEGO Ninjago …", so it had nothing to play. Old and
     new rules over the same Jackett results for 32 titles that day: 29 the same, no release lost, Ninjago 0 → 16
     and LEGO Masters 0 → 7 (each season's first episode). A film:
     the year within one, no series packs. A series: a year in the name must be within its years on air,
     which tells the 2005 animated "Avatar: The Last Airbender" from the 2024 live-action one;
     Since 2026-12-31 a foreign title's other names count too (`otherNames`: the English one without its "The Movie", an
     anime's Latin-letter Japanese one), and a one-season release naming a year must be of the show's first year or that
     season's, give or take one: "ONE PIECE 2023 S01", the live action, was all the 1999 anime had;
   - hold the episode wanted: a pack whose season range covers it, or that exact episode;
   - don't say they're another film ("The Odyssey 2026 (NOT The Chris Nolan FILM) 1080p").

   **Another film of the same name and year** (2026-10-21: Play on Nolan's "The Odyssey" played The Asylum's
   86-min mockbuster of that name, also 2026, on Amazon and Tubi). The names can't tell them apart, so the
   server does it (server/remux/README.md "Another film of the same name"):
   - **Not out at home yet:** a film whose first digital, disc or TV release (TMDB, any country) is more than
     7 days away gets no releases, and Play says "It isn't out to watch at home yet. It comes out on
     17 November 2026." All 13 releases found for it that day were the Asylum film (ffprobe on ruby: 86 min each).
     A film with no home date on TMDB yet that hasn't come out anywhere gets the same, without a date.
     Such films stay in the rows (the user's call, 2026-10-22, over hiding them), without a Play button
     (next paragraph).
   - **Nothing to play: a message, no Play button** (the user, 2026-12-25: "let's not show play button for stuff we
     can't play"; 7 new films opened the evening before had a normal Play and nothing behind it). In Play's place, on the
     title page and the billboard: "Coming 17 November" or "Coming soon" (not out at home), "Only in cinemas so far"
     (nothing found, out at most 120 days and no home date on TMDB), "Not available yet" or "S1 E1 isn't available yet"
     (nothing found; Ninjago's S1 E1 is from 2011, so not "not released"). Only when every indexer answered: a search
     that failed or timed out leaves Play. A film's Download goes too, unless a copy was made; a series keeps it and
     its episode list. `rubyPlay.later` asks `/gst/home` (10 min per title), which knows what any device's last search
     found, for an hour; the page's own warm-up search then tells it (`ruby_later`), so a first visit shows Play for
     the 1.5 s before that search and as long as it takes (1.3-3.3 s on ruby on 12-24). `rubyPlay.inPlace` uses its own class:
     Lampa takes `hide` off Play whenever the page gets the focus. Checked 2026-12-25 in headless Chromium against
     the real indexers: King, 1477283, Ninjago S1 E1, a 2027 film, Primate (keeps Play), arrow keys, 390 px, and the
     billboard with the answer stubbed.
   - **The video's length:** when a film's file is opened, a length under 0.7× or over 1.5× TMDB's runtime (and
     20+ min off) is another film. The server refuses it (409), remembers it for this title only, and the
     player goes to the next release: "This release is a different film with the same name: switching to …".
     These switches don't count towards the 3 for dead or slow releases; the list running out does.
   - **Only foreign dubs** (2026-12-31, after a film played and downloaded in German): the names don't always say it, so the
     server looks at the file's tracks and refuses one with neither the audio asked for, nor English, nor the title's own
     language: "This release is dubbed in another language: switching to …". Only for a release Play chose (`&strict=1` on
     the stream): one picked by hand in Lampa's list plays. server/remux/README.md "Which audio plays".
3. **Rank** each resolution's releases, picture quality first:
   - **Source:** Blu-ray > WEB-DL > WEBRip > HDTV.
   - **Bitrate adjusted for the codec:** x265/HEVC ×1.5, AV1 ×2 against H.264. It rewards a fuller
     picture up to 70 % of the resolution's band; 10-bit or HDR get a little more.
   - **Runtime:** the bitrate comes from size and runtime (TMDB's episode runtime, else the last aired
     episode's; the episode count of the seasons a pack covers).
   - **Seeders:** count half as much as quality. They still have to pass the minimum and the speed check.
   - **A swarm too thin for its bitrate:** up to −1 when its seeders can't carry the release, at about
     0.15 Mbit/s per seeder (2026-11-05: Little Women 2019's 1080p Blu-ray x265 YAWNTiC, 7.8 GB = 7.7 Mbit/s,
     17 seeders, sent 2.6 Mbit/s to ruby with 6 connected; ranked first, it never started on an Android 10
     device). The 93-seeder YTS BRRip (2.6 Mbit/s) now comes first. Checked in Node against the day's
     `/gst/pick` answers: Inception keeps its 4K Blu-ray (46 seeders, 24 Mbit/s, which starts) and its 1080p
     YAWNTiC (88 seeders). Up to −2 put a 6 Mbit/s YTS rip over that 4K Blu-ray.
   - **Penalties:** a real bitrate above the band (too heavy to stream), Dolby Vision without HDR10, AV1.
   - **Season packs:** a small bonus.
   - **Edgerunners S1:** the 1080p Blu-ray x265 (16 GB, 197 seeders) now beats the Netflix WEB H.264
     (8 GB, 273 seeders).

   Each line says what it is: "Blu-ray · HEVC 10-bit · 16 GB · 197 seeders".

   **Anime** (original language Japanese + Animation): one more line, "Audio: English dub" / "Audio:
   Japanese · English subtitles". It switches and redraws the choices, and is remembered per profile
   (`ruby_anime_audio`).
   - **English:** DUBBED and dual-audio releases rank higher; untagged anime releases are usually Japanese.
   - **Japanese:** JAPANESE releases pass the language filter. The stream asks the remux service for the
     Japanese track with English subtitles on (`&lang=ja`, added in `Lampa.Torserver.stream`).
4. **Pick** without asking (simplicity review 2026-10-20: friends shouldn't have to know what HEVC, seeders
   or 27 GB mean; until then a "Play in" popup offered every resolution with its release's details):
   - **Screen:** 4K only where the screen has 2560+ physical pixels across (`screen.width × devicePixelRatio`),
     else 1080p at most. 4K on a 1080p screen looks barely better and costs 2-3× the bandwidth (Inception:
     27 GB ≈ 24 Mbit/s against 12 GB ≈ 11 Mbit/s), fewer seeders (50 against 105) and HEVC decoding.
   - **Connection:** no release whose bitrate × 1.3 is more than this connection carries; when even the lowest
     is, the lowest. The speed is timed for every Play, while the search runs, by downloading random bytes
     from the remux service (`/gst/speedtest`): 4 MB, at most 3 s from the request, headers included (nothing
     in 3 s counts as a very slow link, so the lowest release, not "can't tell"; a browser that can't read a
     response as it comes, old TVs, gets the whole 4 MB within 15 s). The title page's warm-up takes the last
     timing of any age, so opening titles costs no data; a Play reuses one at most 60 s old (the warm-up's).
     It was timed once per tab: a Mac tab left open from the
     evening before picked 1080p (~4.2 Mbit/s with the headroom) on a link carrying 2-3.5 Mbit/s, and Safari
     gave up twice (The Phantom of the Opera, 2026-11-15 20:33 UTC; the access log had no speedtest that day
     and segments 2.9-6.4 MB arriving 7-26 s apart). Checked 2026-11-18 in the dev server with the speed test
     held to 2.5 Mbit/s: 2.0-2.2 Mbit/s measured, stopped at 3.0 s; unthrottled 4 MB in 45 ms.
   - **Too slow anyway:** when the player gives up on a release this connection can't carry, the next smaller
     resolution found plays where it was (`rubyPlay.smaller` from compat.js; the user's call 2026-11-18). "Gives
     up": Safari's "Media failed to decode" for a codec it says it plays, a Safari start with its first segment
     written and no picture for 20 s, or a start or film stuck while no request waits on the torrent (the
     server is ahead; the torrent then reads nothing because nobody asks, which said "the torrent is barely
     downloading"). Caddy and the tunnel take a segment from the remux in under 0.4 s, so only the page can
     tell a slow device. It switches with a note, inside the open player ("Switching releases while playing"
     below). Until 2026-11-28 Safari was asked with one tap ("The connection is too slow for 1080p right now." →
     Play in 720p, from where you are / Close): Safari plays a new `<video>` only from a tap, and switched without
     one it refused the 720p and the player's own play button didn't start it either. The switch now keeps the
     `<video>`. With nothing smaller, the error says the connection is too slow, not the codec or the torrent.
     Checked 2026-11-18 in the iOS 27 simulator's Safari: dev server, a local remux on ruby's TorrServer (SSH
     tunnel), video segments held to 2.5 Mbit/s and the speed test not, The Phantom of the Opera resumed at
     1:24. The 1080p x265 (3.0 Mbit/s needed) reproduced the Mac: `ready=1`, nothing buffered. Before: "the
     server has sent its start, but this device didn't play it (HEVC)" at 20 s, and a stall at 0:00 that played
     ended in "the torrent is barely downloading (13 peers, 0.0 Mbit/s)". After: the question at 20 s; Play in
     720p started the 720p at 1:24 within 40 s and it kept playing. Chromium the same day, the decode-error
     path (hls.js turned off and `canPlayType` answering "probably", then a fatal error sent): the question
     showed over Lampa's error screen; Close closed the player onto the title page; Play in 1080p played the
     1080p from where the 4K was (0:12 → 0:13). With the speed test held to 2.5 Mbit/s the pick was the 720p
     directly. Not checked: the automatic switch where hls.js plays (a 90 s stall on a slow link), a real Mac
     or iPhone.
     **A page that slept isn't stalled** (since 2026-12-25, `slept` in `compat.js` `begin`): Knives Out in 4K played on a TV
     over AirPlay from a Mac whose page made no request for over 10 min (24 Dec, 21:05-21:15:59 UTC). As it woke, all that
     time counted as the 90 s stall and the film was switched to 720p. The time between two looks of the watch beyond its
     3 s is left out now, as `swarm.js` already did. Checked with a fake clock on the old and new file: asleep 10 min, no
     switch; stopped 100 s while awake or after waking, still a switch.
   - **Anime:** the audio remembered per profile; when that audio has nothing, the other one rather than nothing.
   - **Nothing found** (or the search failed): "Can't play this right now" in the middle of the screen, with
     Add to My List. Before, Lampa's raw torrent list opened (Link Click's showed The Simpsons and South Park
     torrents). That list stays reachable with "Pick torrents for me" off.
   - **Quality while watching:** the player's Quality button (`player.js`) lists the resolutions found and, for
     anime, the audio; a choice closes the player and plays that release, where it was: Lampa keeps a film's
     place under its original title and an episode's under its numbers (`Torserver.parse` `hash_string`), not
     per release, and goes back to it on its own (`player_timecode` "Proceed"). A series stays on the episode in
     the player (`playingEpisode`; until 2026-12-20 it asked "where you are" and went from S4E10 to S4E9).
   Checked 2026-10-20 in the dev server with stubbed search results (ruby unreachable that day): Retina
   (3456 px), 50 Mbit/s → 4K; a 1920 px screen → 1080p; 10 Mbit/s → 720p; only other titles' releases → the
   message; Quality → 1080p closed the player and started the 1080p release. Not checked: that it resumes at
   the same place (the stand-in video never played).
   The release starts at once, so nothing is left to warm up while a question is open (`warm.js`, which
   started the preselected release while "Play in" showed, measured 0.3-4.3 s to the master that day, was
   removed with the question).
5. **Open** the release with Lampa's own flow (`Lampa.Torrent.start`) and, when Lampa's file list comes up
   (`torrent_file` events), start the right file: the episode by season/episode, or a film's largest video
   file. The list is hidden meanwhile. Resume and the episode playlist stay Lampa's, "next episode" too but for its order (`nextpick.js`).
   When the player closes, Lampa brings its file list back (its `Player.callback` toggles the list's window);
   for a file Play entered itself, the list closes through its own Back instead, ending on the title page
   ("some weird drawer" after backing out of an episode, 2026-11-18).

A series' Play continues where you are (`resume.js`, "Where you are in a series" below).

### Warming up

Asked for 2026-10-26 ("load even faster movies and shows"). `warm.js` asks the remux service to warm up what
Play would start, before Play is pressed (server/remux/README.md "Warming up"): the torrent added, the file
opened (its start and index kept on disk) and its first 60 s made from where it will start. It does this:
- **On a title page** you stay on for 1.5 s. It warms the release Play would start (`rubyPlay.choice`: the
  server's pick, then this screen and connection's resolution), at the episode and place Play would start
  from (`resume.js`). Play then reuses that pick within 5 minutes instead of asking again (`picked`).
- **For Continue watching:** its first 3 titles, once Home has settled, one after another (`continue.js`;
  only the first until 2026-11-19, when the user chose 3). Each costs the home server a torrent's start and
  ~60 s of segments on disk, played or not.
- **While an episode plays:** the next one in the player's playlist, after 60 s of playing (counted from the start
  or the last jump, not the position: a resumed episode is past 0:60 at once, and the first version warmed the
  next one right as this one started, so they competed). Lampa's Next episode and autoplay then open a file whose
  master and first segments are ready.
- **Back on a title page from the player**, as when opening it (Lampa fires no new `complite` there): what Play
  would start now, from the place just saved.

An episode or film part-way through needs no warm-up: the remux keeps what it made around where you stopped, for up to
14 days (since 2026-12-22, server/remux/README.md "Kept for the next time"). A warm-up from Home had 4 s before Play that day.

None is asked while "Who's watching?" is open (`rubyProfiles.picking`), and a title's stops when its page goes: a profile
switch loads the page again (since 2026-12-22, server/remux/README.md "Warming up").

A warm-up the server refuses (429: two run already) is asked again every 15 s, up to 8 times (since 2026-12-20; before, it
counted as done for 30 min). The player's own start (compat.js, `now=1`) is never refused: on 2026-12-20 21:05-21:10 it was,
while warm-ups for later ran.

It warms from where Lampa will resume: the saved time (`at=`, resume.js `time`), not the percent. 30 % of Breaking
Bad S2E8 was 850 s while Lampa resumed at 845 s, a segment earlier than the warmed ones.

One warm-up at a time per page. A title page's or next episode's goes first and replaces such a one still
waiting; Continue watching's 2nd and 3rd queue behind. The same warm-up is asked again after 30 minutes (the remux service's `again` window), not once per
page load: the Ruby Mac app, open all day, had warmed Desperate Housewives S3E20 at 08:59 UTC and never again,
and its resume there at 14:03 waited 59 s for a cold torrent (2026-11-27; that day Play came 2 s after the player
closed, so warming on the close wouldn't have saved much of it, and the 1080p pack itself was slow all day). Play reuses the
pick of every warmed title (not only the last), so Play on the 2nd starts the release that was warmed. Only
through the remux service, with "Pick torrents for me" on.

Checked 2026-11-19 in the dev server against the home server's remux (three films seeded in Continue
watching): Pretty Woman, Notting Hill and Copycat warmed one after another, each at its saved time (87, 46 and
24 s). Play on Notting Hill, the 2nd, asked for no new pick, started the warmed release and was playing at
20:18 (resumed at 20:00) within 20 s, over the SSH tunnel to the Mac.

Measured 2026-10-26 on the home server (server/remux/README.md "Warming up"): Breaking Bad S2 episodes started in
0.1 s with 60 s of video ready by 0.4 s when warmed, against 63.6-63.9 s to the first picture without. In the
browser, Better Call Saul's title page warmed its 4K S1E1, and Play reused that pick and moved the video 3.4 s after
the press (over an SSH tunnel to the Mac). Checked 2026-10-26 in Safari on the iOS 27 simulator (tools/dev-server.js, the home server's remux and TorrServer
tunnelled): Continue watching's Breaking Bad warmed S2E8 at the saved 845 s (segments 88-94), a tap on it played
from 845 s (playing 5.0 s after the player opened, 3.3 s of that the segment crossing the tunnel), and the next
episode (S2E9) was warmed 60.3 s after playback started. The same day real viewers' iPhones (iOS 18.7 Safari)
made the first warm-ups on the home server, a next episode among them (5.5 s). Not checked: a TV.

Episode cards are built without a reference to their data, so a click reads the card: the episode number
and name. The episode is looked up by name in TMDB's own seasons, starting with the season the page shows
(the all-episodes page's season, else the latest aired). It doesn't use `Lampa.Api.seasons`: when asked
for season 1, that splits a show at any gap of more than 90 days between air dates into made-up seasons and
renumbers the episodes (`splitEpisodesIntoSeasons`). Torrent files, and the progress Lampa saves for them,
use the real numbers. The click is caught in
the capture phase, before the card's own handler, which upstream only toggled "watched". Episodes not
aired yet keep upstream behaviour.

**While it loads** (`facts.js`): from Play until the picture moves, the whole screen goes black: the
title's backdrop dimmed, its logo (its name until the logo loads), a large red spinner, the step in plain
words and Cancel. Until 2026-10-20 this was a small card at the top while the trailer played on behind it
(in the simplicity review Play looked like it did nothing; trailers now stop while it shows, `trailer.js`). It used to show a film trivia fact every 12 s
("Did you know?", from `facts-data.js`); the user turned the trivia off for the whole app on 2026-10-20, and
the facts file is gone (in git history before that date).

The screen is the only loading indicator: the step ("Getting it ready…", "Connecting…", "Starting…") and
Cancel, which does what Back does. Lampa's own
loading layer and its empty "loading torrent" window (`Torrent.loading()`, a large modal with a spinner)
are hidden while the card shows; error windows aren't. Before, the window sat behind the card with its
spinner showing through the card ("this loading screen is ugly", 2026-10-18). Checked in the built-in browser:
both loaders hidden under the card, Cancel closing each through its own Back handler.

**How far it is** (`progress.js`, asked for 2026-10-20): a percentage under a red bar, real numbers only
(peers and MB/s were shown too until the simplicity review the same day). The bar never goes back within one start. The numbers depend on the step:
- **Connecting:** the bar waits at 0. The torrent's hash comes from wrapping `Lampa.Torserver.hash`.
- **Starting through the remux:** the percentage of the file's opening bytes TorrServer holds. It comes from the remux heartbeat's `Startup` (server/remux/README.md "Loading progress").
  The file is the `index` in the player's URL: Lampa also asks for the torrent's other files' masters.
- **Before any byte arrives:** the bar at 0. This wait is most of a start on the home
  server (server/remux/README.md "Why starting takes longer than a seek").
- **TorrServer without the remux:** Lampa's own preload percentage (`Lampa.Loading.setProgress`). Its
  loading screen showed it before the card hid that screen.

Checked 2026-10-20 in the built-in browser with Big Buck Bunny from cold; numbers in server/remux/README.md.

**Stuck paused under the facts** (reported 2026-10-17, after Continue on an episode: the facts stayed
until the player's play button was clicked). `play.js` `untilPlaying`: a video paused for 1.5 s before it
ever played, with no key or click just before the pause, gets one more `play()`; if it's still paused,
the facts go so the player's play button shows. Not reproduced in Chromium: plain HLS and torrent → remux,
both resuming at a saved time, played on (2026-10-17, built-in browser). Checked by refusing `play()`
(`HTMLMediaElement.prototype.play` rejecting with NotAllowedError): refused once, the retry played it;
refused twice, the facts went. The video's play/pause/seek/stall events are logged as `Ruby play` to find
the real cause the next time it happens (Safari wasn't checked: safaridriver couldn't attach that day).
Still reported 2026-10-18. Likely cause: Continue's jump to the saved time paused the video and relied on a
later `play()`; Player → Seeking now jumps without pausing.
  **A start from before a sleep** (2026-12-20, The Rookie S8E8, Mac Safari): Play at 12:29:22, the Mac asleep, the
  stream at 12:39:40. The tap was ten minutes old, so Safari paused the video at `readyState` 1, and the retry's 5-min
  limit, counted by the clock, had run out in the sleep: the video sat paused with its data for 2 min. Now the limit
  counts time awake, the play is tried once without data and once with it, and if Safari refuses both, "Press play to
  start" shows and the next tap or key plays (`playOnTap`; the server's log says `start refused`). Checked in Node with a
  fake clock, and in Chromium (dev server, `play()` rejecting until the message, real clicks and keys): the play button, a
  click on the video, Space and Enter each played it, a second click paused it, and closing the player without a tap left
  nothing behind. The first version failed the click on the video: Lampa's own play/pause for it comes 300 ms later and
  paused it again, so that click isn't passed on. That the Mac slept is inferred from no request for ten minutes. Not
  checked in Safari.

Settings → Interface → "Pick torrents for me" turns all of this off.

## Download

For watching offline, mostly on iPhones (the user's call, 2026-10-20). Title pages get a **Download** button
after Play, on computers and phones where the remux service is on (`torrserver_gts`), not on TVs. The
server finds the copy and makes the file (`server/remux/README.md`, "Downloads"): one MP4 with the video as is, the
audio in English plus the title's own language, Bulgarian, Russian and Italian where the copy has them, and
English/Bulgarian/Russian/Italian subtitles inside. On an iPhone, Safari saves it to Files → Downloads, and it plays
there or in the TV app without Lampa or a connection; both list the audio and subtitle tracks.

1. **Download** asks the server for the title (`POST /gst/download`), and that's all: no loading screen, no question. The button says
   "Finding a copy…" at the tap, before the server has answered; one that doesn't answer in 15 s is said. The
   server takes what Play would, in 1080p, else 720p, else 4K (the user's call, 2026-10-20), films up to 8 GB first (their call too, 2027-01-01), and
   goes to the next copy when one isn't in English, is another film, doesn't come or crawls. Until 2026-12-31 the page
   opened the release in Lampa's own torrent window first and handed over that one file, whatever was in it. That way is
   still there for a server that can't search (503): `rubyPlay.download`, then `begin`.
2. **The button** shows where the job is: "Finding a copy…", "34% · 12 min left", "Adding subtitles", "Almost ready",
   "Waiting" (two others are being made), then "Ready to save", or "Download failed". It asks the server every 5 s while a job
   is running, also after leaving the page and coming back, and at once when a phone is unlocked.
3. **A note** says when it's ready or failed, wherever you are in the app, on the device that asked for it (its jobs are in
   `ruby_downloads`; asked every 20 s). Not over a playing video: after it closes.
4. **On a film,** the button then offers "Save to this device" ("1080p · 2.4 GB · audio: English, Japanese · subtitles:
   English, Bulgarian") and "Delete from the server", with the day it goes by itself. A failed one says why, with "Try
   again". Save is a link with `download`: the browser's own download.
5. **On a series,** it lists the episodes downloaded or being made, plus "Download S1 E4": the episode after
   the last one downloaded, by TMDB's season sizes. With none yet, it's the episode where you are
   (`resume.js`).

Files stay on the server for 3 days and are shared: a film someone else downloaded is ready at once. The
name on the device is "Title (Year).mp4" or "Show S01E03.mp4".

Checked 2026-12-31 in the built-in browser with a stand-in TorrServer and Jackett: a German dub, a torrent nobody sends and one
that crawls were passed over for a dual-audio copy whose connection broke once; the button's every state; the note after
leaving the page. AVFoundation (what iPhones play with) lists that file's audio as English, Japanese and Bulgarian and
its subtitles as English and Bulgarian. At 375 px the button, the ready menu and the failed one ("There's no good English copy of it to
download yet. Try again in a few days.") fit. The same day in the Mac's WebKit
(`tools/webkit-check.swift` at 390 px, against ruby): the button changed 21 ms after the tap and two taps made one download, "Save to this
device" started `Sintel (2010).mp4`, 577 MB, and Play went past a release refused as dubbed to the next. Real films on ruby: server/remux/README.md "Downloads". Not tried on a real iPhone.

Checked 2026-10-20, before that rebuild, in the built-in browser, through `tools/dev-server.js` with a local remux and a stand-in
TorrServer (the tailnet to ruby was down; Lampa's search was stubbed with one public-domain release, so
Jackett's key stays out of test browsers):
- **The flow:** Download → Lampa's torrent flow → the file sent to the server → Lampa's window closed.
  Offered a 4K and a 1080p release, it took the 1080p one without asking. After it, focus is back on
  the title page, with no loading card and no hidden-list class left.
- **The button:** "Preparing 0%" → "Ready to save".
- **The menu:** "Save to this device · 18 MB · subtitles: English, Bulgarian". Save makes a link to
  `/ts/gst/download/<id>/Big%20Buck%20Bunny%20(2008).mp4`, which answers 200 `video/mp4`, as an attachment.
  Delete set the button back to "Download".
- **Phone width** (375 px): the button sits in the button row with its label.

Also fixed on the way: after Lampa's "Failed to connect to TorrServer" window, Play's loading card stayed
up until Cancel. That window closes without `list_close`, so `pending` was never cleared. The card now
goes once no Lampa window has been open for 2 s.

## Continue watching

`continue.js`: the first row on Home is what you're part-way through: films, series and anime, the one watched
last first, a red bar of how far you are and, for a series, the episode ("S2 E5"). A click plays it from
there (`rubyPlay.play`), as Netflix does. On TV Shows / Movies / Animation it shows that page's kind.

Lampa's own row (`content_rows_continue_watch`, app.min.js `Favorite` init) put only series on Home, films in
a "Watched" row on the Movies page and anime only on Animation, in history order and without bars: in the
review a film watched a minute before wasn't on Home at all. It is turned off on computers by answering its
setting in `Lampa.Storage.get`: its own switch can't be stored, because `Storage.get(key, 'true')` reads a
stored `false` as missing and returns the default.

What counts: a title in the history (it gets there after 1 minute, `watched.js`) with progress under 90 %
(`rubyResume.film`), or a series with an episode under way or a next one after a finished episode
(`rubyResume.where`, Lampa's progress only, not Trakt's). Order: Lampa's `updated` stamp on the progress.
Lampa's own "Episode 2" badge and history mark are hidden on these cards; the bar and the episode are drawn
from the row's `line` events (Lampa draws a row's far cards on the first sideways scroll).

Checked 2026-10-20 in the dev server, history and progress set by hand: Frieren S1 E2 at 60 %, Breaking Bad S1
E4 at 40 %, Inception at 30 % → one row of the three, newest first, "S1 E2" / "S1 E4" over the bars.

## Rows

`rows.js`, simplicity review 2026-10-20:
- **Names** (`Lampa.Lang.add`, English): "Watching now" (films in cinemas; it read like your own progress) →
  "In cinemas now", "Watch in cinemas" (upcoming) → "Coming soon", "Today in trend" → "Trending today",
  "Trending for the week" → "Trending this week", "Popular TV shows" → "Popular shows", "Top movies" →
  "Top-rated films", "We recommend to see" → "Recommended for you", "Continue browsing" → "Recently viewed",
  "Last year" → "Last year's best", "Catastrophe" → "Disaster".
- **"In cinemas now" is new films only** (2026-12-25, `cinemas()`): films whose first release was in the last 15 weeks. The
  Movies and Animation pages asked TMDB for `discover/movie?with_release_type=1`, which without a region filters
  nothing: Home Alone (1990) and Avengers: Secret Wars (2027) were in it. Home asked for `movie/now_playing`, which
  counts re-releases (Dune: Part Two, 2024).
- **Each title once:** "Hope" was in four rows of Home. A page's rows load in parallel through the loaders
  Lampa hands to `ContentRows.call` (main and category pages); each is wrapped, so a row's data is filtered
  as it arrives, before any card exists: titles another row already had go, or, when fewer than 8 would be
  left, move to its end. No row disappears or thins out (the user wanted no fewer rows). Continue watching may
  repeat titles below it. Genre / keyword / people rows are added to the list after that call; they're wrapped
  a tick later, before they load on scroll.
- **Our suggestion rows** (`suggest.js`, `providers.js`, the user's request 2026-12-25 after seeing Cinejoy's) stand
  between the personal rows and Lampa's own, in this order. `ContentRows` places a row by a number counted from the top,
  which moves with how many personal rows a profile has, so their loaders carry a `ruby_order` and `rows.js` puts them
  right above Lampa's first row.
  - **Top 10 today:** the first ten of TMDB's `trending/all/day`, films and series together, with large outlined numbers
    (a CSS counter). It takes the place of "Trending today", the same list with films only. A chart with a gap
    is wrong, so it keeps titles that a row above has (`ruby_keep`); rows below leave out its titles as usual.
  - **Christmas films:** keyword 207317 with 300+ votes, by popularity; 1 December to 6 January
    (`rubyDesktop.christmas`, the snow's dates).
  - **Because you watched X:** titles related to the last one watched (`rubyDesktop.related`: Trakt's, else TMDB's,
    shared with "More like this"), without what the profile has watched. With fewer than 6, the title watched before it is
    tried. The name opens the last 8 watched (thumbs down left out); choosing one fills the same row again.
  - **Browse by provider:** twelve services. The page is Lampa's own poster grid (`category_full`) with the logo, the name
    and Movies / TV Shows on top, recognised by its address, so it survives a reload. TMDB's United States lists,
    subscriptions only; series without news and talk shows, which come out every day and top any list by popularity.
  - Lampa loads Home six rows at a time and waits for all six: a loader that never answers would hold up the others, so
    these give up after 9 s.
- Trimming the drawn cards in the row's `create` event was tried first: by then Lampa has drawn the first
  screenful, and a row trimmed from 13 to 2 cards stayed that way until scrolled sideways.

Checked 2026-10-20 in the dev server: Home's first ten rows keep 8-13 cards each; "In cinemas now" and
"Trending today" (now "Top 10 today") share no title; repeats left only where a row overlaps almost wholly ("Trending this week"),
at its end.

**Posters** carry no "TV" mark and no rating any more (`desktop.js`), as on Netflix; the rating stays on the
title page.
On touch the title page's buttons don't show Lampa's focus: after the player closed, My List was white as if pressed
(measured on the iOS 27 simulator, 2026-12-25). Play is white there anyway.

A title too long for its poster ends in "…": Lampa's `-webkit-box` cut it without one in Chrome and Safari (2026-12-25).

Checked 2026-12-25 in Safari on the iOS 27 simulator (iPhone 17) with real taps: the guide of a new profile, Top 10,
Christmas films and its More page, "Because you watched" and choosing another title, a provider's page and back, the snow gone
once the player opens and back after it. Scrolling Home there: a median of 55 frames/s with snow and 56 without (4 runs
each, alternating, the Mac's load over 300, so only the comparison counts).

Checked 2026-12-25 in the dev server, Chrome at 1440 x 900 and WebKit at 390 x 844: a new profile gets Top 10,
Christmas films and Browse by provider; one with a history also Because you watched, whose name changes the row and whose
cards open. Netflix's page: Movies, TV Shows, more posters on scroll, one Back to Home, the same page after a reload.
Its films match what Cinejoy shows for Netflix. The provider page opened scrolled past its own header at first: Lampa
focuses the first poster and scrolls it to the top (`toTop` in `providers.js`).

## Search

Simplicity review 2026-10-20 (`search.js`, `oneList` in app.min.js, `nav.js`): the box takes typing as soon
as search opens; no source tabs (TMDB / CUB / TraktTV / AI Assistant) and no history list; films and shows in
one list, best match first; before anything is typed, "Trending today" (TMDB `trending/all/day`, posters, a
click opens the title), and the last search's results are hidden while the box is empty.

## The next episode in another torrent

`nextpick.js` (2026-12-25). Lampa's playlist is the files of the open torrent, so with one torrent per episode (a show still
airing, The Rookie's season 8) or at a season pack's end nothing came next: no button, no countdown, and going back and
pressing Play started it cold (13-29 s that day). Once an episode has played for a minute (`warm.js`, which warms the
playlist's next item then) and nothing follows it, the next aired episode (`rubyResume.after`, into the next season too) gets
the pick Play would make, in the resolution playing now; `/gst/warm?link=` opens that release on the home server and makes its
first minute; then it joins Lampa's playlist. The Next button, `nextup.js`, `iosplayer.js` and AirPlay read that list. Up to 3
releases are tried, smaller ones last; none: as before. Unaired: nothing.

Each item carries its release's state (`ruby_play`): on its start `play.js` (Quality, upgrades) and `swarm.js` (switches)
take that over, going back too, and the torrent left is dropped on the home server.

Checked 2026-12-25 in Chrome 159 with free films as stand-ins for S8E15 and E16, one torrent each, through a local remux:
ready 21 s after the start (watched 6 s, not 60, for the test), the countdown card named "Out of Time", E16 started by itself and
played 1.3 s later, progress under each episode's own key, back to E15; a release browsers can't play (VP8) was passed over.

The stream's address also carries `who=`, a random id per tab (`play.js` `who()`, kept in `sessionStorage`), and closing a film
(`Lampa.Torserver.drop`) sends it too: the remux keeps two devices on one film apart by it (server/remux/README.md "Two devices on
one film").

### The next episode, not the next file

Lampa's Next takes the torrent's next file. On 2026-12-29 it went from Desperate Housewives S4E13 to S4E15: the S04 SiGMA pack
(`363e31e3`) has 16 of the season's 17 episodes, no S4E14 (its file list on the home server; the remux log: "the next episode is
file 14", which is `S04E15`). Since then `nextpick.js` `order()` checks the list each time the player gets it, against TMDB's aired
episodes (`rubyPick.following`, pick.js):
- **Elsewhere in the list** (extras between two seasons, a second copy of a season): it is put next.
- **Not in the torrent:** what follows is held back, so Next, the countdown and the end of the episode can't skip ahead. It is found
  as above and joins the list, and what was held back follows it. If the episode ends first, a note says it is being readied and it
  starts then (at a season pack's end too). Found nowhere: nothing starts, and a note names it and the episode to go on with.
- **Only when sure.** The files' own order stays when a name gives no episode, when TMDB numbers the season another way or lists no such
  episode, after a file that holds two (`S04E16E17`, `S04E16-17`, or 1.7 times the usual size), for a plain TorrServer (nothing to
  open another torrent with) and with "Pick torrents for me" off (only the first point applies in those two).

**Play had the same hole:** `/gst/pick` offers a pack by its name, so S4E14 got the same pack first, and Play ended in Lampa's list of
its files. Now `play.js` `lacking()` opens the next release found (5 at most, then "There's no copy with S4 E14 in it yet"), and the
server remembers which episodes a pack hasn't got (server/remux/README.md "Picking a release", Lacks).

Checked 2026-12-29, muted, through a local remux with two episodes hidden from real packs. Chrome 159, The Rookie S01 (`dfee4915`,
E5 hidden): E4 → E5 from another release, 33 s to find → E6 from the pack again; Play on E5 itself; closing the player ends on the
title page; no copy anywhere: the note at the end of E4, the message after Play. The Mac's WebKit, Desperate Housewives S01
(`a0191e41`): the episode ended before a search, E5 started by itself about a second later, then E6. The list check over ruby's 10
series packs (318 steps): none reordered. Not checked: iOS's own player, AirPlay, a TV, a download of a missing episode.

## Picture sizes

TMDB's pictures, 6 titles measured on 2026-12-25: a backdrop's original is 1.2-1.9 MB, w1280 0.15-0.33 MB; title logos are up to
4320 px wide, one 5.4 MB (0.5 MB at w1280, 0.11 MB at w500). Computers get original backdrops (`sharpImages` turns every w1280 into
it) and logos up to w1280; phones (shorter side under 600 px) w1280 backdrops, a little soft on a 3x screen, and w500 logos.
Lampa's own `w1280//<file>` is asked for as `w1280/<file>`: computers loaded the same backdrop twice.

## Episodes

`episodes.js`: a series' title page lists its episodes as on Netflix: "Episodes", a season picker (a native
`<select>`: mouse, touch and phones; only seasons that have started airing), and every episode of that season
with its number, still, name, length, two lines of its overview and a red bar of how much was watched
(Lampa's timeline, the same key as `resume.js`). Not yet aired: dimmed, "Coming 22 October", no click. A click
plays it (`rubyPlay.episode`). It opens at the season you're in (`rubyResume.where`). It replaces Lampa's row
of one season's stills (names showed only on focus) with a "More" tile that opened a separate page
(simplicity review 2026-10-20). With "Pick torrents for me" off, Lampa's row stays.

Checked 2026-10-20 in the dev server: Breaking Bad shows Seasons 1-5, Season 1's 7 episodes with S1 E3's
bar at 95 %; Season 3 loads its 13; a click on S1 E2 started Play's search with the loading screen.

**One click, one start** (2026-11-18). A row listens for the native click (a card Lampa hasn't taken into its
controller's collection gets no `hover:enter`) and for `hover:enter`, which Lampa also fires from that same
click once it has. Both played the episode, two `Torrent.start`s 9 ms apart, and `Lampa.Modal.open` replaces its
element without removing the old one: the first start's empty loading window stayed over the title page, a
dark panel with a spinner, after the player closed. A row now starts once a second. Checked in the dev server
(the home server's TorrServer and remux through SSH): Breaking Bad S1E2, click and `hover:enter` together, one
`Torrent.start`, and Back from the player left no window (`.modal` 0, controller `full_start`); the same with
the Play button.

Since 2026-12-25 the season you're in starts at the episode before yours: the earlier ones are behind "Show episodes 1–13"
(from three on; The Rookie S8E15 was 14 rows down). The page isn't scrolled for you. What was opened stays open when progress
is saved, which fills the list again. Windows from 1100 px show two columns (one filled about half of 1440 px).

## Dead swarms

`swarm.js`, through the remux service's `swarm.js` (server/remux/README.md, "Dead swarms"). The user asked
for it on 2026-10-20, after Spider-Man No Way Home wouldn't load on a phone: the release picked by hand
(WiKi, 16.5 GB) had 2 seeders connected that sent nothing after its first 44 MB.

- **Lists.** Every torrent search goes through `Lampa.Parser.get`, Play's and the manual list's alike, and
  the wrapper changes the results before either sees them:
  - The filtering is `rubyPick.alive` (pick.js), which the server's `/gst/pick` runs too.
  - Seeders become the trackers' real count. A release without a hash (a `.torrent` link, as
    LimeTorrents gives) takes its twin's: the same name (letters and digits) and size within 2 % on an
    indexer that gives the hash. WiKi's LimeTorrents line went from 19 to 5. Every hash of a name counts
    (fakes take a real release's name in other sizes); until 2026-10-20 only the last one listed did, and
    Clayface's TorrentGalaxy link matched none of its three same-named twins.
  - Releases are left out when the trackers know them with 0 seeders, or when Ruby saw them dead in the
    last day (7 days until 2026-10-27) (by hash, or by name and size for those without one).
  - Play's minimums (15 / 5 / 3) apply to the real count. WiKi (5 real) still shows in the manual list
    with its true number.
  - Without an answer within 2.5 s, the results stay as they were.
  - Measured 2026-10-20 in the built-in browser (dev server, its remux traffic tunnelled to a test copy on
    the home server): Spider-Man No Way Home, 221 releases, 16 left out, the check 1.66 s, the whole
    search 2.4 s.
- **Switching.** The release Lampa opens (Play's choice, or a pick from the list through
  `Lampa.Torrent.start`) is watched. When it fails, it switches to the next of the same resolution, else of the
  next smaller one (since 2026-11-28), in Play's ranking (the server's, or this browser's: `rubyPlay.ranked`), or, for a release picked from the
  list, the ranking of that search (`rubyPick.ranked`). A switch for no peers or too slow is reported to
  the server (`POST /gst/pick/failed`), which then keeps that release back for 6 h, longer each time it was too slow (server/remux/README.md, "Slow"); a dead one it saw itself. That skips what was tried, by name and by hash
  (one torrent is listed under several names), and anything this device can't decode (compat.js). It
  says so ("This release stopped sending: switching to Blu-ray · H.264 · 220 seeders") and goes on at the
  same moment. Its timecode is set by hand, whatever Settings → Player → timecode says. At most 3 switches.
  Once the player is open, the switch happens inside it ("Switching releases while playing" below).
  - **No peers:** no file list 45 s after the release was opened, while Lampa's loading window is still
    up (Lampa itself gives up at 90 s).
  - **Couldn't be fetched:** TorrServer refused the add (`Lampa.Torserver.hash` failed: its `.torrent` link
    failed, `POST /torrents` 400). It switches at once ("This release couldn't be fetched: switching to …").
    It isn't reported to the server and doesn't count towards the 3, because the link may work again
    (LimeTorrents refused bursts of requests on 2026-10-26). Before this, Lampa's "no hash" window sat under
    the loading card, which said "Connecting…" until the 45 s no-peers switch. That happened to Desperate
    Housewives S1E1 on 2026-10-26, in Caddy's access log: add 400 at 16:54:00, the next release added at
    16:54:46. Checked in the dev server against a stand-in TorrServer that refuses one link: the next
    release was added 0.6 s after the refusal and its episode started. With no other release, there was one
    message and Lampa's window closed. The first version looped there, because closing the window aborts
    the add and the abort fails the same way, so it now switches once per release.
  - **Dubbed:** the server found only audio in other languages (409 "no English audio", since 2026-12-31): "This release is dubbed
    in another language: switching to …". Like another film of the same name it isn't reported and doesn't count towards the 3.
  - **No video:** the file list came and has nothing Lampa plays (its `formats`: mkv, mp4, avi…). That's a
    fake: on 2026-10-20 all of Clayface's (tmdb 1400940) 1080p releases from `/gst/pick`, four listings
    named "Clayface (2026) 1080p AMZN WEB-DL DDP5 1 H 264-FLUX", were one `.exe` each (1.28, 1.50 and
    1.62 GB, the fourth a TorrentGalaxy link to the 1.62 GB one; read from TorrServer on the home server).
    Lampa showed "Empty: Failed to extract suitable files" and stopped. The fake's name is a real
    release's, so after one the others of that name are still tried, by hash (or the `.torrent` link of
    one without a hash).
  - With nothing left to switch to, Lampa's window (loading, or its "Empty") is closed and the message
    says so ("This release has no video in it, and there is no other 1080p release to switch to"), so
    Lampa's own text never shows, nor its "Timeout expired" at 90 s after a no-peers give-up.
  - **Dead:** the heartbeat says `Swarm.dead` and the video hasn't moved for 5 s.
  - **Too slow to open:** from `Lampa.Torrent.start` until the player opens, while Lampa's window is up: the
    torrent has downloaded slower than the release's bitrate for 60 s while something reads it (TorrServer's
    `Readers`: the warm-up, the master's probe, a segment). A torrent nothing reads downloads nothing, so a
    wait with no readers isn't counted. 2026-11-05 11:21-11:23 UTC: Little Women's YAWNTiC (above) sat on the
    loading card at 0 % for 110 s on an Android 10 device, its file list in at 11:21:14, with no player start
    and no master request, until it was closed. The player-phase checks below never ran. Checked in the dev
    server with `Lampa.Player.play` held back and the size raised 30× (232 Mbit/s needed): with the warm-up
    reading at 2.9 Mbit/s it switched at 61 s to the 93-seeder Blu-ray H.264; with nothing reading it didn't
    switch in 80 s. Each step of an opening (start, hash, file list, file entered, player start, a too-slow
    switch, the window closed early) goes to the remux's log as an `airplay open +<s>s …` line with the
    device, since that Android device's console can't be reached and why its player never started is
    unknown.
  - **Too slow:** the video has waited 30 s (60 s before it ever played, counted from when the player has its
    stream, not from opening it), not paused, while the remux holds one of its requests waiting on the torrent
    (heartbeat `Swarm.waiting`) and the torrent downloads slower than the release's bitrate. If the torrent
    keeps up, the wait is this device's own connection, and another release wouldn't help: no switch. If the
    player asks for nothing, the torrent can't be the cause (TorrServer downloads only what's read): no
    switch, compat.js says the device didn't load it. Before 2026-10-20 the clock ran from opening the player
    and nobody asked whether anything waited: an iPhone that never asked for a segment (Safari refused the
    start, "Player") got Desperate Housewives' S1 pack and the next release reported too slow, so the server
    stopped offering both for any title, and a start whose master took 61 s (the same pack, iOS 27 simulator)
    was switched 3 s into playing. The bitrate needed is per episode (`rubyPick.bitrate` with Play's
    `rubyPlay.target()`): before 2026-10-20 a series started by Play went in without its episode, and a pack
    was worked out as a film (Friends S01-S10, 182 GB over 110 min: "220.6 Mbit/s needed" instead of 2.2).
  - **Too slow in all** (since 2026-12-20): 30 s of such waiting within 3 min, in pieces, counts as the 30 s in one go
    does (the next release is readied at 15 s). Waits after a seek don't, until it plays again. In the month before, 56
    segments took over 10 s and one switch happened, because each freeze ended before 30 s. Replayed in Node with a fake
    clock, 15 s frozen after every 20 s played: the old code never switched, the new one did at 70 s; none for 6 s
    hiccups a minute apart, seeks, a pause, a slow device, or a fast torrent.
  - **A TV that stopped asking** (2026-12-20, Desperate Housewives S4E9 and E10 from an iPhone to a Samsung TV): the
    only 1080p (363e31e3) had 4 peers at 0.2-0.5 MB/s. The TV asked for the next segment four times, 5 s each
    (Caddy: `499` at 21:04:08, :13, :18, :23), then for nothing more, so `Swarm.waiting` was 0 and "too slow" never
    came, with three 720p releases found (0b667957 gave 5.2 MB/s). The heartbeat's `Swarm.gaveUp` (a segment the
    player hung up on, none served since) now counts as waiting (`rubySwarm.held`, also compat.js's). And the
    phone's clock ran on to 1271.7 s with video up to 1258.7, then fell back: on AirPlay a clock past the buffer,
    or back at its end, isn't playing (`rubySwarm.moving`). Checked by replaying that trace in Node with a fake clock:
    the old code never switched, the new one readied the 720p and switched; none for healthy playing, a pause, a
    device that asked for nothing, or a fast torrent. Not checked: the switch on a real AirPlay TV.
  - **Not opened:** the server couldn't open the file because the torrent sent too little: its probe's 90 s ran
    out (the master's 500 says "the torrent sent too little"), or compat.js read the master for 75 s while the
    heartbeat says a request still waits on the torrent (`Swarm.waiting`). compat.js asks swarm.js
    (`rubySwarm.unopened`) for the next release, reported as too slow (no peers when 0 peers); only with none
    left does it show its error. Before 2026-10-20 that was Lampa's error screen (the TV-static "noise") and a
    stop: a Windows PC got Desperate Housewives' S1 pack (a0191e41) for S1E15 from Continue watching, the probe
    had too little in 90 s, and the other 1080p release was never tried. The same file opened in 44 s when tried
    again from the server that evening (1-2 peers for its first 20 s, then 4-16 Mbit/s).
  - **A format no browser plays** (2026-12-25): the master's 500 says "video codec not playable" (mpeg4 of old
    DivX/XviD rips) or "no video stream". Also `unopened`, reason `codec`: the next release, at no cost to
    `MAX_SWITCHES`, and the server doesn't offer that torrent for 30 days. Before, it stopped on the error screen.
  - **The player has no `<video>` yet** when the first release can't be opened. swap.js told Lampa to keep it all the
    same, so none was made and every next release failed on `canPlayType` of undefined ("none of 3 could be opened",
    then "Starting…" for good); after an earlier film in the same page Lampa's `video()` is that film's, no longer on
    the page. Now `rubySwap.onScreen()` says whether there is one, and the place to go on from is where the start was
    to resume (`rubyStartAt.at()`), not 0:00. When none can be opened the screen says so. Checked 2026-12-25 with the
    first master answered as an mpeg4 file (Knives Out): Chrome went on in the next release at 1500 s, iPhone 17
    simulator (iOS 27 Safari) from one tap on Play; a switch in mid-film kept its `<video>` (1502.7 → 1505.8 s).
  - **The error screen has a Close button** (compat.js `closeButton`, not on TVs): a phone had nothing to press. Checked
    2026-12-25 with every release refused, iPhone 17 simulator: the reason, Close tapped, back on the title page.
  - Switching closes the player, then Lampa's file list through its Back (which drops the old torrent),
    then opens the next release with Play's flow (`rubyPlay.play`), which picks the same file.
- **Checked 2026-10-20** in the built-in browser (Chromium), against the home server:
  - No peers: a made-up 1080p release with a random hash switched at 45 s to the YTS Blu-ray (1323
    seeders), which played.
  - Dead: YTS at 0:25, the heartbeat faked to say dead and the video frozen with `playbackRate` 0. Switched
    to RARBN (220 seeders), on at 0:26, 31 s after the freeze.
  - Too slow: WiKi (14.8 Mbit/s needed, about 3 had) played to 0:41 and stalled, then switched to YTS at
    0:41. That run's next switch, YTS → RARBN, was the test's own leftover fake; RARBN went on at 0:42.
  - Afterwards TorrServer held none of the test torrents.
  - No video, 2026-10-20 in the built-in browser (dev server, the home server's remux through an SSH
    tunnel): Play on Clayface opened 9df441b9, then cc9f90c4, then 12643af8 (the TorrentGalaxy link was
    9df441b9's twin and skipped), each "no video" within 3 to 9 s of the last, each reported to the server,
    then the message above on the card, no Lampa window. Before the change: "Empty" and nothing more. A
    made-up 720p release (no other 720p) gave up at 45 s, Lampa's window closed, back on the card.
  - The iOS run (14:26 UTC the same day) showed "Empty" after ~90 s; here the list came within 9 s, as
    TorrServer already had the fakes' metadata. If the phone's list came after 45 s, the no-peers rule did
    fire but found nothing to switch to (the other three had the same name), and before this change it only
    showed a short message and left Lampa's window up. Not measured on the phone.
  - Not checked: Safari (WebDriver needs "Allow remote automation" in Safari's Developer settings),
    a real phone, TV.

## Switching releases while playing

Asked for 2026-11-28, after Desperate Housewives S3E20 crawled from 0:03 on the Ruby Mac app: "it should've auto
switched to a better one, or found it right away from the beginning. I don't want prompts or to choose myself ...
starting faster with lower quality and upgrading to a higher quality one through time based on internet speed, if
such a higher quality torrent exists". What happened that morning (the remux log, 08:57-08:59 UTC): its only 1080p
release (98dbecc5, the S03 SiGMA pack, 8.2 Mbit/s an episode) had 5-6 peers sending 0.5-1 MB/s; segments took 4-49 s.
swarm.js called it too slow at 08:58:10 and stopped at "no other 1080p release" with three 720p ones found. The video
crawled on, reached 120 s and counted as "played", so the server offered it first again. (The jump from 0:03 to 0:41
was the intro skip, introdb.js: S3E20's intro is 3-41 s.)

- **Smaller when nothing is left at this size** (swarm.js `nextRelease`): too slow, dead or no peers go to the next
  release of the same resolution, else of the next smaller one.
- **Inside the open player, no tap** (`swap.js`): the remux readies the other release (`/gst/warm` with `like=`: the
  same episode, by the playing file's name, at the same moment, server/remux/README.md "Switching releases"), then
  the player takes it in the same `<video>`: `PlayerVideo.destroy(savemeta, keepPip)` leaves the element and the next
  `PlayerVideo.url()` takes it as it is (Lampa's picture-in-picture path, `create$9`'s `retainedPipVideo`), so Lampa
  binds nothing twice and Safari, which plays a new `<video>` only from a tap, keeps playing. startat.js starts the
  new stream at the moment (`rubyStartAt.next`). swarm.js, compat.js and play.js follow the switch
  (`rubySwap.follow`). The old torrent is dropped. Lampa's playlist still names the old torrent: its next episodes
  are sent to the same episodes in the new one (`remap`, by SxxEyy in the file names). A release that can't be
  opened (not that episode in it, no file list, too slow to make 12 s within the server's 90 s): the next one, up to
  3 (`rubySwap.toAny`). None: the player plays on as it was, with a note. The first version closed the player and
  opened the release as at Play: in Safari the new `<video>` sat paused (iOS 26 simulator, 2026-11-28: the S01-08
  720p pack couldn't make 12 s in 90 s, the next release opened paused and on S1E1, since Play goes where you are).
- **Readied early:** a cold file takes as long to open as a cold start (Desperate Housewives' S01-08 720p pack
  167a5870: probe 77.5 s on 2026-11-28), so after 10 s of the video falling behind (30 s before anything played: a
  cold start's own wait readied one needlessly at 24.8 s) the next release is readied; the switch at 30 s (60 s
  before anything played) then takes it at once. A release counts as tried when it is tried, so one that opens and
  later stalls still has the others after it. With none left the video plays on, watched again, the note once.
- **Too slow for this connection** (compat.js → `rubyPlay.smaller`): the next smaller resolution the same way, with a
  note and no question (Safari was asked with a tap until now).
- **A crawl isn't "played"** (server/remux/releases.js `sent`): a segment the player waited half its length or more
  for starts the 120 s count again.
- **Moving up** (`upgrade.js`): while a release below what this screen and connection take plays, after 60 s of
  steady playing the remux warms the best one above it 45 s ahead (60 s of it). It moves up only when that was made in
  at most 0.6 of its length (measured in that call, at least 20 s of video) and the same moment was found in it
  (same length or subtitle lines, not a guess); when the video reaches the warmed place the player takes it there
  ("Now in 1080p"). Too slow: tried again in 5 min, then 10, 20…; one only guessed (no subtitles to pair) not again
  on that page. Each try makes 60-200 s of the better release on the home server (195 s of 1080p, ~200 MB, in the
  test below). Releases that failed lately for their swarm (too slow, no peers, dead; not a fake) come in the
  server's answer as `upgrade` only (never started with or switched down to), so the upgrade can measure them again.
  Not above the resolution `smaller()` went down to for this connection (until the next Play), not above one picked in
  the player's Quality menu (`current.hand`, next episodes included, until the next Play; the user's call 2026-12-31: a
  720p picked by hand had been left for a 1080p with looser subtitles after 9 min; checked that day in headless Chrome on
  S3E20: picked, it played 115 s with nothing tried, and a stalled 720p gave way to another 720p; the pick taken out, the
  1080p was tried after 64 s), not during AirPlay or
  in the last 2 min, disarmed when a switch down starts. The release moved up from is a way back if the better one
  stalls. The next episode's warm-up warms it in the release switched to.

Checked 2026-11-28 (dev server with `DEV_EVAL=1`, a local remux on ruby's TorrServer, Desperate Housewives S3E20,
muted):
- Headless Chrome (hls.js): the 1080p stalled at 0:00.7 (seg0 in 52 s, 0.7 MB/s); `rubyPlay.smaller()` readied
  167a5870 (probe 77.5 s, cold), then the player took it in the same `<video>` at 0.7 s.
- Safari, iOS 26 simulator, in iOS's own full-screen player (iPhones start there), one tap to start Play and none
  after: while the 1080p started, the stall watch readied the 720p `cc382536` (24.8 s); `rubyPlay.smaller()` at 2:22
  switched at once, the same `<video>`, which played on (2:22 → 3:16 in 54 s).
- Safari, the same, moving up: the 1080p failed lately (offered only to move up to), Play started the 720p
  `0b667957` at 7:03. After 60 s the 1080p was warmed 45 s ahead: 195 s of video made in 125 s (1.6× real time,
  under the 1/0.6 = 1.67× wanted), lined up by 13 subtitle lines (8:48 in the 720p is 8:38 in it): not moved. With
  the bar loosened for the test: 158 s made in 36 s, lined up (shift -16.2 s), and at 11:33 the player took the
  1080p at 11:17 and played on in full screen.
- Against a 720p with no subtitles (`cc382536`): the 1080p was fast (67 s in 22 s) but only guessed, so no move.
- Headless Chrome, after the fixes: the heartbeat faked to "a request waits, 0.1 Mbit/s" and the video frozen
  (`playbackRate` 0) at 0:06 of the 1080p: the 720p `cc382536` readied at 28 s, switched to at 43 s in the same
  `<video>`, playing on from 0:06; then `PlayerPlaylist.next()` went to S3E21 in `cc382536` ("Ruby swap playlist"),
  which played.
Not checked: a real stall that switches by itself in Safari (the swarms were fast that morning; it is the same
switch as `smaller()` through `rubySwap.toAny`), the subtitle chosen after a switch in Safari (the Mac slept through
that run), AirPlay, the Mac app, a TV.



## Where you are in a series

`resume.js` (`rubyResume.where`) works out where the current profile is in a show. There's no store of its
own: it reads the progress Lampa already saves per episode (`Lampa.Timeline.view(hash)`, `file_view`, kept
per profile by `profiles.js`). The hash is Lampa's own `Utils.hash(season + episode + original name)`.

- **Episodes:** every aired one, from the show's TMDB details (each season's `episode_count`, up to
  `last_episode_to_air`; specials left out). No per-season requests. A card from a list (the billboard) has
  no seasons, so the details are fetched once per session.
- **Last watched:** the furthest episode in the show with saved progress, so an earlier episode saved later
  never takes Play back (until 2026-10-25 the newest `updated` stamp won: a Windows tab left paused on S1E17
  since 22 Oct woke, re-saved its old place stamped newest, and Play on Choko boko's S2 E8 played S1 E17).
  The newest stamp still orders "Continue watching".
- **Watching earlier episodes after the furthest one** (`rewatching`, since 2026-12-25): the furthest of the episodes saved
  after it is where you are, when it ends three in a row, or when nothing has aired past a finished furthest one. One
  profile had The Rookie's finale (S8E18) at 99 % from 4 Dec and then watched season 8 from its start: "furthest" said
  "Watched all", so Play and each warm-up went to S1E1 for 15 episodes, Continue watching left the show out and the episode
  list opened on season 1. With S9E1 out (6 Jan 2027) it would have been "Next: S9 E1". Fewer than three don't count: on
  the evening of the stale tab above, that profile had also watched S1E23 after S2E7, so two earlier episodes were saved
  later (a first version, live from 21:22 to about 21:35 on 2026-12-25, counted two and would have gone back to S1E17).
  Checked on the saved progress of three profiles (that evening's too) and on made-up cases: a stale tab, two old
  favourites or a two-parter seen again never take you back; a finished show watched again goes on in the second round.
- **A place without a length:** on AirPlay the video's length can turn Infinity, and Lampa saved S4E10 as 31:04,
  0 %, no length (2026-12-20), which read as never watched: Play went back to S4E9. startat.js (`keepLength`) keeps
  the last length the video had, and `known()` here reads such a place as begun (its percent from the runtime).
  Checked in the dev server with that saved entry and with Infinity sent mid-play.
- **What plays:**
  - under 90 %: that episode, "Continue S2 E5"; Lampa's player resumes it too, and only below 90 %;
  - 90 % or more: the next aired one, "Play S2 E6";
  - the last aired one finished: "Play S1 E1";
  - no progress: S1 E1.
- **Trakt:** with no progress here and Trakt connected, `/shows/:id/progress/watched` stands in: its
  `next_episode`, and its `last_episode` for the line. Asked at most once a minute per show.

The title page shows it (films too, from their saved place):
- **Play button:** "Resume" or "Play", as on Netflix (until 2026-10-20: "Continue S2 E5", "Play S2 E6", and
  "Watch" on films). The label stays when another button has the focus
  (Lampa shows a title-page button's label only while it's focused; `title.js`).
- **Line under the ratings:** "S2 E5 · 26 min left" and a progress bar, "Next: S1 E4" (was "Last watched
  S1 E3"; the user wanted the next one shown), or "Watched all 62 episodes". Films: "1 h 44 min left". Time left is the saved duration minus the saved time, else TMDB's runtime.
- **Trakt plugin's watched status ("Unwatched"):** the line goes inside it, and the plugin's own text is
  hidden, so the two can't disagree. A click still opens the plugin's Trakt menu. A mutation observer puts
  the line back each time the plugin rebuilds its status. With nothing watched, the plugin's text stays.
- **Updates:** live, on Lampa's `state:changed` timeline events (progress saved while playing, the player
  closing, a sync).

Play (`play.js`) asks `rubyResume.where` too, so the button starts the episode it names. With "Pick torrents
for me" off, Play opens Lampa's own list, so the button keeps its label.

Checked 2026-10-15 in the dev server (progress set with `Lampa.Timeline.update`):
- Desperate Housewives, S2 E4 100 % then S2 E5 40 % of 43 min: "Continue S2 E5", "S2 E5 · 26 min left".
- Breaking Bad, S1 E3 at 95 %: "Play S1 E4", "Last watched S1 E3". Play's picker got `{season: 1,
  episode: 4}`. S1 E4 saved at 12 % with the page open turned it into "Continue S1 E4" / "43 min left".
- Breaking Bad, S5 E16 finished: "Play S1 E1", "Watched all 62 episodes".
- Game of Thrones, nothing watched: "Play S1 E1", no line. Films keep "Watch".
- 2026-10-20, same way: Breaking Bad S1 E3 at 95 % → "Play" / "Next: S1 E4"; S1 E4 at 40 % → "Resume" /
  "S1 E4 · 28 min left". Inception at 30 % → "Resume" / "1 h 44 min left".
- The Trakt status line, rebuilt twice the way the plugin does it: the line stayed inside it, never doubled.

## Starting where you left off

`startat.js`. Lampa's player started every stream at 0 and jumped to the saved time on its first `timeupdate`
(app.min.js Timeline). Through the remux that cost a whole segment the player threw away: the remux made
segment 0 (ffmpeg from the start), then, after the jump, the segment at the saved time (another ffmpeg run).
Friends S01E01 resumed at 0:53 on 2026-10-20: seg0 4.8 s, then seg8 8.8-12 s.

- **hls.js** (Chrome, and Lampa's choice elsewhere): `window.Hls` is wrapped so the player's new `Hls` gets
  `startPosition` = the time Lampa will jump to (the saved time past 10 s and under 90 %, at most 15 s before
  the end; nothing with Settings → Player → "Start over" or "Ask"). Lampa's own jump then lands where the
  video already is. The wrap is put in place on the player's `start` event, which comes right before the
  stream is handed over (`PlayerVideo.url`).
- **Safari's native HLS:** the time is set on the `<video>` right after the player's `load()` (HTML's default
  playback start position; `load()` resets it, so not before). Measured in the iOS 27 simulator's Safari, a
  plain page and the remux (Big Buck Bunny, saved time 160 s, 2026-10-20): as before, `loadedmetadata` at
  0.6 s, then init and seg0; with the time set after `load()`, init and then seg20 (153.5-160.9 s), no seg0;
  a `#t=160` on the URL still fetched seg0 first, then seg20.
- **Checked 2026-10-20** through Lampa's player (dev server, a local remux on ruby's TorrServer, Big Buck Bunny
  with a saved time of 160 s): in the built-in browser (hls.js) the first segment asked for was seg20 and it
  played on at 176 s; in the iOS 27 simulator's Safari (native HLS) the log said "native HLS starts at 160.0"
  and the requests were master, video playlist, init, seg20…; the same play with no saved time asked seg0.

### Keeping the place

Also `startat.js`. Lampa saves the place every 2 min and when the player closes (app.min.js player Timeline
`startSaveLoop`/`destroy`), so leaving Safari or locking the phone mid-episode lost up to 2 min, more when the
upload never went out ("like 5 min behind", 2026-10-25). Now it is also saved every 15 s, on pause and when the
page is hidden (a capture listener on `window`, so it runs before profiles.js sends the changes). A save whose
time hasn't moved since this page's last one is dropped: Lampa re-stamps a paused player's place every 2 min,
which is how the stale tab above came to look newest. The profile service (server/sync/ops.js) also keeps a
stamped field (`updated`) when a page sends an older one.

## Files Lampa asks for on its own

`plugins_black_list.json` (`[]`) and `plugins/modification.js` (a comment) exist only because Lampa asks its host for them at
every load, two 404s each time (2026-12-20). `personal.lampa` is asked for too and stays a 404 on purpose: when it
answers, `Personal.confirm()` is true, which changes Lampa's ads check and its `whoi` call (app.min.js).

## A torrent's own subtitle files

Lampa lists the `.srt` files next to a video (`parseSubs`) by their stream address. With the remux that is a master
playlist of the `.srt`: error 500, and Lampa shows this list instead of the stream's own tracks (`customSubs ||
textTracks`). The remux already offers those files in the master, so `compat.js` (`dropFileSubs`) takes them out of the
play data at `start`, before Lampa reads it at `ready`. Found 2026-12-24 with Knives Out by YTS in Safari
(`master.m3u8?index=2` answered 500). Checked in Chromium on the dev server with a test film: before, a nameless entry
came first, then the stream's "English" (hls.js hands its tracks over later); now only "English", and its lines show.
Not checked in Safari, which has no such second list.

## Changes to Lampa itself (`app.min.js`)

Thirteen small edits, each marked `Lampa Desktop:`; re-apply them when updating from upstream:
- **`Episodes()`:** doesn't reverse the title page's episode row, so it reads oldest first with the next
  episode to air last. Upstream shows the newest first.
- **Search, `Results.cancel`:** clears the remembered query. Upstream, a search cancelled by the next
  keystroke dropped its results, but the same text was then never searched again. Typing "akame",
  deleting a letter and retyping it left the results empty.
- **Search, `Results.search`:** results 350 ms after you stop typing (upstream: 2.5 s, which looked as if
  Enter were needed).
- **Search, TMDB `oneList`** (in the same edit as the next one): on computers (`rubyDesktop.active()`), films
  and shows come back as one list, "Films & shows": titles containing the query first (then the closest by
  letter pairs), the most popular first among those; people only with a photo. Upstream gave a Movies row, then
  a TV row: "breaking bad" put documentaries above the show (simplicity review 2026-10-20). Verified: "breaking
  bad" → Breaking Bad first, "dune" → Dune: Part Three, Part Two, Dune.
- **Search, TMDB `search$5` + `fuzzySearch`:** TMDB matches whole words exactly, so "edge runners" found
  nothing ("Cyberpunk: Edgerunners") and typos found nothing. With fewer than 3 results, it also searches
  the words joined and the two longest words alone. It keeps results whose title is close to the query
  (letter-pair similarity of at least 0.5, or containing it), exact matches first. Verified: "edge
  runners" → Cyberpunk: Edgerunners, "brekaing bad" → Breaking Bad.
  Cyrillic counts as letters (it was dropped, so a Bulgarian query matched nothing), and a Cyrillic query's
  extra searches ask TMDB for Bulgarian titles to compare with (those results show their Bulgarian title).
  Verified 2026-11-10 in the dev server: "Отчаяните съпруги" and "отчаяни сапруги" → Desperate Housewives
  first (before: nothing); exact Bulgarian titles found their film before too ("Бягство от затвора" → Prison
  Break), and the English checks above are unchanged.
- **HLS, `createParser`:** where the browser plays HLS itself (Safari), Lampa first reads the master
  playlist with hls.js and, when it lists no separate audio tracks, gives the browser the video playlist
  instead of the master. That playlist has no subtitles, so Safari never reported any and the Subtitles
  button never appeared (the remux service's streams have audio inside the video playlist). It now keeps
  the master when it lists subtitle tracks.

- **Torrent, `files()`:** asks TorrServer for a new torrent's file list at once, then every 2 s (90 s in all,
  as before). Upstream's first ask came 2 s after the torrent was added, also when TorrServer already had
  it: every start lost up to 2 s there. Not faster than every 2 s: each ask aborts the one before
  (`Torserver.files` clears the shared request object) and times out after 2 s.
- **Torrent, `gstCheck()`:** the remux check (`/gst/echo`) goes on its own request object. On the shared one
  the file list, now asked for at once, could abort it, and an aborted check sets `gstWork()` false: the
  player would get TorrServer's plain stream instead of the remux. Checked 2026-10-20 in the dev server, in a
  fresh page: `Torserver.connected()`, then a file-list request right after it (as `files()` now does once
  the torrent is added): `gstWork()` false without this edit, true with it. (This edit was described here but
  missing from 2610d5c, which went live without it; added in the next commit.)
- **Torrent, `connected()`:** until the remux check has answered once, success waits for it; after that it
  goes on at once and checks again in the background, as upstream. Upstream called success first and checked
  in parallel, so a page's first start built its stream URL while `gstWork()` was still false. Found
  2026-11-13: the Ruby web app on a Mac (Safari 27.0.1, fresh page) played Desperate Housewives S3E8 as
  TorrServer's raw MKV, not the remux: access log `/gst/echo` from 09:56:10.53 taking 0.43 s through the
  tunnel, the `/stream/…mkv?…&stat` polls from 09:56:13, no master request, then "The video didn't start:
  it is downloading, but this browser didn't start it". Checked the same day in the dev server with a local
  remux, fresh page: `gstWork()` inside `connected()`'s success false before, true now (18 ms, 6 ms the
  second time), and `Torserver.stream()` the master URL.
- **Player, `create$9`:** the player's `<video>` is the one the last tap readied (`rubyCompat.video()`,
  compat.js), else a new one as upstream; the class, poster and `crossorigin` are set on either. Safari lets a
  `<video>` load and play only from a tap, or once a tap has called its `load()`/`play()`; the stream comes
  seconds after the tap, and upstream made a new element for each start, so every start was refused
  (`play()`: NotAllowedError). See "Player", "A start Safari refused".
- **Player, playlist `select`:** while the video plays on an AirPlay screen
  (`webkitCurrentPlaybackTargetIsWireless`) or in iOS's own full-screen player (`webkitDisplayingFullscreen`),
  switching episodes keeps the `<video>` and gives it the next stream, as upstream already does in
  picture-in-picture (`keepPip`). A new element ends the AirPlay session, and in iOS's player Safari refuses to
  play one without a tap. See "Player", "AirPlay" and "Skip intro and Next episode on iPhones".
- **`window.Lampa` gets `PlayerSegments`** (Lampa's `Segments$1`): skip times can then be set after the player
  started (`introdb.js` gets them from TheIntroDB, which answers after `start`). Upstream takes them only from
  the play data (`data.segments`) at `start`.
- **Torrent, file `hover:enter`:** an Android browser (not Lampa's APK) plays the file. Upstream returned
  `Platform.install('apk')` there, so a torrent never played in Chrome on Android. The window asking to
  install the APK opened under the loading card (facts.js), so the screen sat at "Connecting…" forever. Found
  2026-11-05: an Android 10 phone on the public host got its file list for Copycat (1995) and Little Women, then
  only heartbeats, no player `start` and no stream request. Reproduced in Chromium with an Android user agent
  (the window's text read "We noticed that you use MediaStationX…"); with this edit the same start plays
  through the remux (hls.js, 18 s in after 20 s).

## Player

**Plain words** (simplicity review 2026-10-20): no torrent numbers under the title (size, peers, speed,
pieces); "Further" → "Next episode", "Audio tracks" → an "Audio" button labelled like Subtitles, "Minimize" →
"Picture in picture", "Expand" → "Full screen", speed "Plain" → "Normal", "Segments" → "Skip intro". The
panel is built from its template before player.js runs, so its tooltips are rewritten when the player opens.

**Playable on every device, or a clear error (`compat.js`).** Asked for on 2026-10-20 after *Gladiator*
(2000, HDR10 x265) loaded forever on a friend's iPhone (iOS 18.7). The remux copies the video as it is, so
whether it plays is up to the device's decoder. `rubyCompat.decodes(codecs)` asks the decoder the player will
use: hls.js's (`MediaSource.isTypeSupported`) where Lampa uses hls.js (Chrome 121+, Android, no native HLS,
or Settings → Player → HLS "hls.js"), else the browser's own (`canPlayType`), as `HlsStream.shouldUseProgram`
decides.
- **Picking:** `rubyPick.ranked` leaves out releases whose name says a codec this device can't decode (HEVC,
  HEVC 10-bit/HDR/DV, AV1), and XviD/DivX/VC-1/MPEG-2 everywhere. Untagged names count as H.264.
- **Starting:** `Lampa.PlayerVideo.url` is wrapped. A remux master is read before the player gets it:
  - the remux refused the file (500): Lampa's error screen with the remux's reason ("video codec not
    playable in a browser: mpeg4");
  - its `CODECS` video can't be decoded here: "This release is HEVC 10-bit video, which this browser can't
    play. Pick an H.264 (x264) release.";
  - no answer in 75 s: the reason from the heartbeat (0 peers, barely downloading, still reading), unless the
    torrent is the cause and swarm.js has a next release ("Dead swarms", "Not opened");
  - HDR (`VIDEO-RANGE` PQ/HLG) where `(video-dynamic-range: high)` is false: the video playlist alone, and
    the master's subtitle tracks handed to Lampa as whole WebVTT files (`Lampa.Player.subtitles`, the remux's
    `<track>.vtt`), loaded again every 30 s while selected (the remux learns a file's own lines as ffmpeg
    reads ahead). Safari can't play an HDR10 stream behind the master there: marked SDR it fails at once
    ("Media failed to decode"), marked PQ it drops the only variant and loads nothing; the video playlist
    alone plays. Measured 2026-10-19/20 in macOS Safari 27 (XDR display) and the iOS 27 simulator, both
    with that query false. Where it's true the master stays (no such browser here to test).
  - where the browser plays HLS itself (Safari), the player gets the stream only once the remux has written
    its start (heartbeat `Startup.pct` 100, polled every 1.5 s, at most 120 s). Safari asks for a slow first
    segment again every 5 s and after ~35 s stops with "Media failed to decode", which this module then
    called a codec problem: Iskrata's iPhone, Desperate Housewives S3E7 (x265), 2026-11-09 17:30 UTC, the
    torrent cold, seg0 written after 55 s, the error at 36 s, "can't play HEVC" on screen; the same file played
    a minute later. A decoding error before anything played while the start isn't written now says the
    torrent is slow (peers, speed), not the codec. Not yet watched on an iPhone (2026-11-10).
  - This has to happen before Lampa's own reading of the master (`createParser`): that uses hls.js, which
    can't run on an iPhone (no MediaSource), so there Lampa handed Safari the master and it loaded forever
    (iOS 27 simulator, 2026-10-20). A first version hooked `createParser` and passed on macOS only.
- **Waiting:** while the player is open, a video that hasn't started 20 s after the remux holds its first
  segment (heartbeat `Startup.pct` 100), or after 120 s at all, or that stops for 90 s while not paused, ends
  in Lampa's error screen with the reason: the device didn't play it (and the codec), 0 peers, barely
  downloading, or this device's connection. `swarm.js` switches releases sooner when the torrent is the
  cause (60 s / 30 s), so this is what's left when it can't.
  The heartbeat is asked with the stream's file index: only then does the remux report `Startup`; without it
  (before 2026-10-20) the 20 s rule never applied. The 20 s rule is for a video with no picture at all
  (`readyState` under 2): one that has data is loading slowly, and after 120 s it says the connection is too
  slow. Checked the same day: an H.264 episode on the iOS simulator over a shared link got "this device didn't
  play it (avc1.64001F video)" 25 s in and played 2 s later, behind the error, because play.js's "paused before
  it played, playing again" restarted it; play.js now stops at the player's error screen, and codecs are named
  ("H.264").
  A player that has had its stream for 30 s and asked the remux for nothing (no `Swarm.waiting`, no start)
  ends in "this device didn't load it. Press play, or close the player and start it again."
- **A start Safari refused.** Safari lets a `<video>` load and play only from a tap on it, or once a tap
  has called its `load()`/`play()`. A start's stream comes seconds after the tap (the pick, the torrent, the
  master), and Lampa made a new `<video>` for each start, so every start was refused. Found 2026-10-20 after
  Desperate Housewives S1E15 didn't start on an iPhone (iOS 18.7, from Continue watching): the access log
  has its two master reads (compat.js, Lampa's parser), then nothing for 55 s, not even the video playlist,
  until swarm.js called both releases too slow. The same phone had played three starts that morning (before
  compat.js, whose master read now comes first). In the iOS 27 simulator (dev server with `DEV_CONSOLE=1`,
  real taps) every start, from Home and from a title page, logged `play promise error: The request is not
  allowed`; the simulator loaded the video anyway and showed a paused player (play.js: "still paused,
  showing the player"), the phone loaded nothing. Now every tap and key press calls `load()` on a spare
  `<video>` (each time: a swipe's touchend doesn't count as a tap, and an element readied by one stays
  locked), and the player takes it (`create$9`, "Changes to Lampa itself"). Checked the same day in the
  simulator: VisionQuest S1E1 from Home's Play, no refusal, playing by itself 15 s after the tap. Not
  checked: a real iPhone.
- **A decode error** from the video itself is reworded with the codec: "This browser couldn't play this
  release's HEVC 10-bit video. Pick an H.264 (x264) release." Not where the browser plays HLS itself and says
  it decodes that codec: Safari's "Media failed to decode" there means its connection was too slow, and the
  next smaller release plays instead (Pick, "Too slow anyway"). The Phantom of the Opera on a Mac,
  2026-11-15: "couldn't play this release's HEVC video" on a Mac that had played that file the day before;
  `buffered` stuck 0.5 s past the resume point, segments arriving at 2-3.5 Mbit/s for a 4.5 Mbit/s segment.
  Earlier cases with the same look (`ready=2`, a few seconds buffered, then error 3): 11d535ec 2026-11-07,
  739a093b 2026-10-29 (below), not checked for the link then.
- **Verified 2026-10-20:** iOS 27 simulator, a synthetic 2-minute HDR10 x265 MKV with English subtitles
  through the remux and the whole app: the video playlist played, English on by itself and on time (before:
  readyState 0 forever). macOS Safari 27: the same. Chromium made to answer like a phone without HEVC: the
  HEVC error at once. An MPEG-4 Part 2 file: the remux's reason. Not verified: a real iPhone or Android phone,
  the 30 s subtitle reload.

- **Subtitles.** Lampa shows its subtitles button only once the stream reports subtitle tracks, as a small
  speech-bubble icon. It's now a CC icon labelled "Subtitles". In Safari it only appears since the
  `createParser` change above.
- **Better subtitles.** When a file's English subtitles are TV captions (ALL CAPS) or missing, the remux
  service swaps in ones from OpenSubtitles, lined up with the file (server/remux/README.md, "Subtitles from
  OpenSubtitles"). `play.js` adds the title's TMDB id to the stream URL for it: the page's card, else the
  title Play opened (a start from Continue watching is on Home, which has no card: Desperate Housewives S1E15
  went without one on 2026-10-20, so no OpenSubtitles and no release memory for it).
- **Subtitles above the control bar** while it shows (they were under it, half hidden by its shade, 2026-11-02).
  Safari draws HLS subtitles itself: `player.js` gives each cue on screen a `line` just above the bar's time
  row and the default place back when the bar hides. WebKit takes that percentage of the whole video element,
  letterboxing included (WebKit 26: a 16:9 video in a 1440x900 element put line 92's bottom at 828 px). Cues
  the file places itself (at the top) stay put. Lampa's own subtitle box (hls.js, Chrome) moves up 3.6em in its
  CSS, less than this bar: placed above the row too. It hooks the video on Lampa's `subs` event and on each
  bar change, not on the player's `ready`: Lampa's Subscribe stops at the first listener that throws, and its
  own subtitle listener there threw in a scripted start (`PlayerVideo.video()` not made yet), so the first
  version never attached there. Checked 2026-11-02 in Playwright's WebKit 26 (the Mac WebKit port, the same cue
  renderer as Safari) on `tools/dev-server.js` with ruby's remux: Desperate Housewives S2E20 at 16:50, the cue's
  bottom went from under the time row to 16 px above it with the bar up, and back to `auto` when it hid.
- **The bar hides again.** Lampa shows the control bar on any `mousemove` over the player, and a browser sends
  one with the pointer standing still when something under it moves: with the subtitles going up and down with
  the bar, the bar never hid in the user's Safari (2026-11-02). `player.js` drops a `mousemove` whose screen
  position is the last one's while the player is open. For the same day's "still under the bar" in Safari 27
  (WebKit 26 lifted them), the first lifts of each video go to the remux's log (`subs-lift`: the cue's type,
  line before and after).
- **Subtitles on by default, in the profile's language.** `player.js` sets Lampa's defaults for Settings →
  Player → Subtitles (`subtitles_start` on, `subtitles_lang` `en`), so a profile that changes them there keeps
  its choice. English, Bulgarian, Russian and Italian (what the remux service offers) are at the top of that list, and
  the track in the chosen language comes on, else English, else the first. hls.js tracks reach Lampa with
  only a name, so the language is read from it ("Bulgarian"); Safari's have the language code.
  Lampa itself only switches on tracks the browser reports (Safari); with hls.js (Chrome) it lists them and
  leaves them off, so `player.js` picks the English one (or the first) when the list arrives. Tracks Safari
  adds after `loadeddata` (when Lampa looks) are passed on too.
- **Seeking.** Left/Right seek even while the control bar is up (Lampa only seeks with them while the bar
  is hidden, and with a mouse it's up whenever the pointer moves; it moves between buttons instead). Not
  in menus opened from the player. Media keys (`navigator.mediaSession` seek and previous/next track) seek
  too. Back/forward buttons beside play/pause show the step. All use `player.js`'s own seek, not Lampa's:
  - **Exactly the step** per press (Settings → Player → Rewind, now 10 s by default). Presses within 350 ms
    add up to one seek, so the remux restarts ffmpeg once. A badge on that side shows the total ("−30 s").
  - **No pause.** Lampa's rewind paused the video on every press, grew the step 3 % a press, and a second
    after the last one seeked and called `play()`; when that `play()` didn't take, the video stayed paused
    ("it pauses when I rewind sometimes", Safari, 2026-10-18). Now only `currentTime` changes.
  - **`Lampa.PlayerVideo.to`** (Continue's jump to the saved time, a click on the timeline, the skip button)
    did the same pause/seek/play. While the video plays it now only seeks. With Safari's native HLS,
    Continue started at 0 and jumped on the first `timeupdate`, through `to` (since 2026-10-20 both Safari and
    hls.js start at the saved time: "Starting where you left off"; Lampa's jump then lands where the video is).
  - Checked 2026-10-18 in the built-in browser (Chromium, local remux of a synthetic 15-min H.264 MKV):
    3 × Left from 5:19 → 4:50 then Right → +10 s, never paused; `to(600)` with
    `HTMLMediaElement.prototype.play` rejecting → 10:04 and still playing (Lampa's `to` stays paused there).
    Not yet checked in Safari (the user was watching in Safari on the same Mac).
- **Verified 2026-10-17** with a local HLS stream shaped like the remux service's (one variant with audio
  inside, an English WebVTT rendition, `DEFAULT=NO`), in the dev copy:
  - Safari 27: plain `<video>` with the master adds the track "English 1" (`en`) 1.9 s in, just before
    `loadeddata`, where Lampa looks. In Lampa, the browser got the master, the track was `showing` with a
    cue on screen and the Subtitles button visible. Before, Lampa gave it the video playlist (by the code;
    no subtitle tracks there).
  - Chrome 152 (hls.js): subtitles on in English without touching anything; Left with the bar up went
    37.6 → 17.9 s; the forward/back buttons 17.7 → 39.2 → 19.6 s, one seek per click.
- **Next episode countdown** (`nextup.js`), as on Netflix: **when the end credits start** (the user, 2026-10-26: "at
  the end of the ep (start of end credits), not the last 10s") a card in the corner says "Next episode in 7"
  with the next item's title, its white fill growing over 10 s; then the next episode starts, skipping the
  rest of the credits. The button starts it now; the cross hides the card and the episode plays on (seeking
  back brings it again), and the next one still starts when it ends (Lampa's own Settings → Player → "Next
  episode", `playlist_next`). No card on the last episode or with "Next episode" off. On an iPhone in iOS's own
  full-screen player the card can't be seen: see "Skip intro and Next episode on iPhones" below. On phones the
  card moves above the control bar while it shows (`true--mobile`, 16em up): the bar with Lampa's "Next episode"
  line reaches 157 px = 14.8em (iPhone 17 Pro simulator, 2026-11-03), and at 7.5em the card sat on its time row,
  where Lampa's touch zone (`.player-panel__time-touch-zone`) seeks to where you tap: a tap on the card once
  went to 1697 s of 2620 (63 %, the tap's x).
  - **Credits times** come from TheIntroDB (`api.theintrodb.org/v2/media?tmdb_id=&season=&episode=`, no key,
    CORS open to every origin we serve from, 30 requests per few seconds), asked once per episode when it
    starts. Measured 2026-10-26 on 18 shows × 3 episodes: credits known for 41 of 54 (Desperate Housewives,
    Rick and Morty, Game of Thrones, Friends, Breaking Bad, The Boys, Severance, The Last of Us all 3/3; The
    Office and NCIS none). Its answers need reading: `{start_ms: 0, end_ms: 0}` means none, and some entries
    start at 0 (opening credits), so the card uses the latest entry starting after 0. The time is for
    TheIntroDB's copy, not this file, so it's used only when it lands in the file's last 30 % (Lampa's own rule
    for an end segment, app.min.js `draw$6`) and before its last 10 s; otherwise, and when TheIntroDB doesn't
    know the episode, the card comes in the last 10 s and the next episode starts at the end, as before.
  - **A scene after the credits:** when TheIntroDB's credits end more than 15 s before the file does, the card
    shows "Next episode" from the credits on without counting down, and the episode plays out.
  - TheIntroDB is asked by `introdb.js` (one ask per episode, shared with the skip button below).
  - Checked 2026-10-26 in the dev server (Chromium, a 60 s and a 20 s clip as a playlist, TheIntroDB's answer
    stubbed, the clips as blob URLs since the dev server can't serve ranges): credits at 45 s → card at 45,
    counted 10 → 1, episode 2 at 55; credits 43-44 s (16 s after) → "Next episode" from 44 without a count,
    episode 2 at the file's end; no answer, and credits at 90 s (past the file) → card at 50, episode 2 at the
    end; the cross at 48 → no card, episode 2 at the end. The real API answered the page (Rick and Morty S1E1:
    credits at 1298 s). Not checked on a real episode end to end.
- **Skip intro** (`introdb.js`, the user, 2026-10-26): TheIntroDB's intro and recap times for the episode go to
  Lampa's own skip segments, so its button shows "Skip in 3" before the intro and "Skip" with the time left
  during it, and the intro is marked on the timeline. Lampa skips a segment by itself unless told otherwise
  (Settings → Player → Segments, default "auto"); a profile that never chose gets the button ("user"). Times
  with an end later than 20 min into the file are left out, and so are TheIntroDB's `0/0` "none" entries; a
  source that brings its own segments keeps them. Upstream reads segments only from the play data at `start`,
  so `window.Lampa` now carries `PlayerSegments` ("Changes to Lampa itself"). Runs on TVs too. Checked
  2026-10-26 in the dev server (a 60 s clip, TheIntroDB's answer stubbed with an intro at 5-15 s): "Skip in 3"
  at 2 s, "Skip" from 5 s, pressing it went from 10 s to 16 s, one segment on the timeline; the next-episode
  card still came at the credits. Coverage, measured the same day on the same 18 shows × 3 episodes as the
  credits: an intro or recap known for 37 of 54. Not checked with a real episode end to end.
- **Skip intro and Next episode on iPhones and while AirPlaying** (`iosplayer.js`, player.js, nextup.js; asked
  2026-11-03: neither showed on phones nor while AirPlaying). Why: on an iPhone every stream plays in iOS's own
  full-screen player (see "Full screen on iPhones"), which covers the page, and while AirPlaying from a phone that
  player stays up saying the video is on the TV. Lampa's Skip button and the card were there underneath:
  measured in the iOS 26 simulator (iPhone 17 Pro, Safari 26.0) 9.7 s into an episode, the button's class was
  `player-skip selector` (shown) and the video `webkitDisplayingFullscreen`. iPhone Safari has no element full
  screen (`webkitRequestFullscreen` undefined), so a page can't put anything of its own over that player.
  What it can do, all measured there the same day:
  - **A line in the picture.** iOS shows a video's text tracks in its player, so `iosplayer.js` adds a track of
    its own ("Ruby", marked so player.js's subtitle code ignores it) with one cue at the top of the picture:
    "Skip intro: tap ↻10" while Lampa would offer its Skip button (segments set to "user"), "Next episode in 7:
    tap ↻10" during nextup.js's countdown (it counts down with it). The stream's own subtitles stay on at the
    bottom: with an HLS English rendition showing, both lines were on screen together.
  - **iOS's "10 s forward" button acts.** It isn't a Media Session action (no `seekforward` handler was
    called): it's a plain seek, `seeking` 5.0 → 15.0. So a forward seek that starts inside such a segment and
    lands inside it goes on to its end (log: `skip 4.3 -> 25.0`, TheIntroDB's recap 3-25 s of Desperate Housewives
    S2E20), and one during the countdown starts the next episode now (`next episode at 2572.8` → episode 2 at
    5 s, still in iOS's player). A late segment (Lampa's end rule, start past 70 %) starts the next episode, as
    Lampa's button does there.
  - **The next episode keeps playing in iOS's player.** Before, the countdown's switch made a new `<video>`
    and Safari refused to play it (`play promise error: The request is not allowed…`): episode 2 sat paused at
    0 s outside iOS's player. Lampa now keeps the element there, as in picture-in-picture ("Changes to Lampa
    itself"): after the countdown the same element played episode 2 from 0, still in iOS's player, and its own
    intro line came up.
  - **AirPlay: the page is the remote.** When the video goes to a TV
    (`webkitcurrentplaybacktargetiswirelesschanged` with `webkitCurrentPlaybackTargetIsWireless`), player.js
    closes iOS's player, and doesn't open it for the next episode while AirPlaying; when the picture comes back
    to the phone it opens it again. Leaving it paused the video 0.4 s later (with the picture on the phone), so
    a video that was playing is played again 1.5 s on. Checked with the state an AirPlay session gives the page
    (the property set to true on the video and the event sent; the simulator has no AirPlay screens): iOS's player
    closed, the video played on, the in-picture line went away, and with real taps Lampa's Skip button went from
    16 s to 35 s and the card (bar up, above it at 501-544 px; the bar's touch zone starts at 611) started episode
    2 on the same element from 0 s, playing. Turning it back off opened iOS's player again
    (`webkitbeginfullscreen`).
  The test stream: a 43-minute generated HLS (testsrc, 10 s segments, an English WebVTT rendition) served as
  `/ts/gst/<hash>/master.m3u8` behind tools/dev-server.js, two episodes as a playlist with Desperate Housewives'
  TMDB id so TheIntroDB answered for real (S2E20: recap 3-25 s, credits 2568 s). Desktop unchanged: in Chromium
  the card still started episode 2 and no track was added. Not checked: a real iPhone, a real AirPlay session
  (that iOS keeps the route when its player closes, and whether it pauses then), landscape (the line's place).
- **F** toggles fullscreen, as in other web players; **C** turns subtitles off and on (on: the profile's language as
  above), the way Lampa's own menu switches them, with a note "Subtitles off/on". Checked 2026-10-18
  in the built-in browser: the subtitle layer went away and came back with the downloaded text.
- **Full screen on iPhones.** Safari on an iPhone has no `Element.requestFullscreen`, only a `<video>`'s
  `webkitEnterFullscreen` (iOS's own player). Lampa shows its full-screen button only where
  `Utils.canFullScreen()` is true (app.min.js `show$9`, `toggleClass('hide', … !canFullScreen())`), so iPhones had
  none, and in landscape Safari's address and tab bars stay, because the page doesn't scroll (a friend,
  2026-10-21: "I can't get this top bar away"). `player.js` wraps `Utils.canFullScreen`/`toggleFullscreen`: where
  the page can't go full screen and a player is open, the button (and Lampa's double tap in the middle) opens
  the video in iOS's player, which rotates and hides Safari. Lampa's controls aren't in there (iOS shows its own);
  closing it returns to them at the same time. Unchanged elsewhere: iPads and computers have page full screen,
  and the header's full-screen button is set up before any player opens, so it stays hidden on iPhones.
  Adding Ruby to the Home Screen also gets rid of Safari's bars (manifest `display: standalone`, no orientation lock).
  The panel decides on its button in its own `start` listener, before `Player.opened()` is true, so player.js
  counts the player open from the `start` it sends. Checked 2026-10-21 in the iOS 27 simulator (iPhone 18 Pro,
  a local MP4 in Lampa's player, real taps): the button showed (before: `hide`), a tap fired
  `webkitbeginfullscreen` and Safari's bars went, a swipe down ended it (`webkitendfullscreen` at 70.6 s, still
  playing) and Lampa's player was back. Not checked: rotation (the simulator can't be turned without an
  XCUITest), iOS's own controls (they faded before a screenshot), a real iPhone, a remux stream.
  **Every start goes there by itself** (the user, 2026-10-21: "I don't see a case where someone would want it
  portrait"): on the first `playing` of each stream (`currentSrc`), so after a swipe down Lampa's player stays for
  that episode (a pause, a stall or playing again doesn't reopen iOS's player) and the next episode opens it again.
  The picture follows the phone: a page can't turn it to landscape (no `screen.orientation.lock` in iOS Safari).
  Compared in the iOS 27 simulator on 2026-10-21, a start 5 s after the tap and a two-item playlist:
  - Lampa's own Settings → Player → "iOS" (no `playsinline`, app.min.js create$9): the start went full screen too,
    but at the end iOS left full screen and Lampa closes its player on `webkitendfullscreen`
    (app.min.js ~15932): Home, episode 2 never started.
  - `webkitEnterFullscreen()` on `playing` (this): no tap needed so long after it; episode 2 went full screen
    after episode 1 ended in it. Twice of four such switches iOS ignored the call (no error, no
    `webkitbeginfullscreen`, while the last full screen was closing); a second try 1 s later caught it. Playing
    the same episode again after leaving stayed in Lampa's player.
  Not checked on a real iPhone, where iOS may want a tap closer to the call.
- **AirPlay.** In Safari, when an AirPlay screen is around (`webkitplaybacktargetavailabilitychanged`), a
  button next to picture-in-picture opens the picker. Since 2026-12-18 the button shows wherever the picker exists (`WebKitPlaybackTargetAvailabilityEvent`):
  the Ruby Mac app's 4K start of Harry Potter got no "available" at all (remux log) and had no button next to the TV. That event is caught on `document` (capture): the
  player's `<video>` is made in `PlayerVideo.url()`, which compat.js calls only after reading the remux
  master, so at the player's `ready` the element was the last start's and the button never showed (found
  2026-11-13 on a Mac, Safari 27.0.1: the remux log has "available" for the playing video, no button; a
  capture listener is what airplay.js already logged it with). The Apple TV fetches the HLS stream itself, so it
  needs a URL that works without the browser: on the home server the stream path has no password.
  On phones Lampa hides that button row and lists its buttons in the panel's "⋯" menu, which presses them
  with jQuery's `trigger('hover:enter')`: that reaches only jQuery handlers, so ours are bound with jQuery.
  Before that (until 2026-10-19), picking AirPlay there only closed the menu: a friend's iPhone played
  fine, but no AirPlay receiver ever requested the stream (`access-public.log`), and a diagnostic beacon on
  the button never fired. Checked 2026-10-19 in the built-in browser at 375×812: the menu entry now calls
  the picker, and its icon is 2.7em like Lampa's (icons.js's `1em!important` had made it 11 px).
  **The next episode stays on the TV** (the user, 2026-10-25: the next episode "doesn't work well" in AirPlay,
  they had to leave AirPlay and tap through everything). Lampa makes a new `<video>` for each stream
  (app.min.js `create$9`), and a new element isn't on the AirPlay route: at an episode's end (Settings → Player
  → "Play the next episode automatically") and on "Next episode" the TV went back to idle and the phone
  played the next one itself. Also, with the phone locked, Safari lets a new element start only after a tap.
  Upstream already keeps the element when switching episodes in picture-in-picture; that edit (app.min.js,
  playlist `select`, "Changes to Lampa itself") now also keeps it while AirPlaying. Checked 2026-10-25 in the
  dev server (Chromium, two 6 s clips as a playlist, `webkitCurrentPlaybackTargetIsWireless` set on the video):
  at the end and on the panel's Next episode the same element went on to episode 2 and played; without it, a
  new element as before. Not checked with a real Apple TV (that Safari keeps the route when `src` changes).
- **Subtitles on the TV for HDR films** (`airhdr.js`, 2026-12-25; the user, twice: they show on the phone, not on the TV).
  Settings → "Subtitles on the TV for 4K HDR (test)", `localStorage` `ruby_air_hdr`, per device, **off** until seen working on a
  TV; shown only in Safari on a screen without HDR. Such a screen plays the bare video playlist, which has no subtitle tracks
  (compat.js), and the page draws the lines. With the setting on, once the video is on AirPlay the player changes to the
  remux's `air.m3u8` on the same `<video>`, at the same place, with the subtitle tracks in the stream (why and what the TV gets:
  server/remux/README.md "Subtitles on the TV for an HDR film"), and back when AirPlay ends. Changing `src` takes the video
  off the TV until the new stream plays (0.1-1.6 s, the phone's log of 2026-12-18); the first try (c224188) took that for
  AirPlay ending and looped. So "not on the TV" counts after 2 s, or 10 s if the TV never took the stream; a stream the TV
  doesn't take, doesn't play in 25 s, or that fails goes back once and isn't tried again for that film.
  Checked 2026-12-25 in the iOS 27 simulator with the 18 December events replayed (route off at the change, on 0.5 s after
  playing): one change, the place and Bulgarian kept, one change back at the end; a TV that never takes it: back after 10 s, no
  second try; an error: back in 0.4 s; setting off: no change. The subtitle picked by hand is put on again in the new stream (or
  none): Lampa would turn on the profile's language there. Checked with English picked on a Bulgarian profile, with subtitles
  off, and with the profile's own, there and back. Not checked: a real AirPlay route and a real TV. The log says
  `airplay hdr to the TV's stream …` / `back to the video playlist …: <why>`.
- **Drops from the TV** (the user, 2026-10-25: "it disconnects sometimes, it needs to be open… when I pause
  the TV stops"). The TV is a Samsung "65\" QLED" (AirPlay 2, `User-Agent: AirPlay/2.0 … MFi_AirPlay_Device`),
  which fetches the stream itself. In ruby's `access-public.log` of 2026-10-24/25 (Caddy, read 2026-10-26) the
  TV played six times, and each drop looks the same: the TV asks for two 6 s segments every 12 s, misses one
  such ask (paused), and 20-30 s later the phone asks for `init.mp4` and the segment where the TV was (the video
  came back to the phone, same element: no new master). Twice (14:10, 10:40) the phone's heartbeat had stopped
  1-3 s before, so the page had just hidden (locked or left); twice (14:02, 10:32) it was still visible. Two
  other drops were the TV giving up on a slow segment: it waits 5 s per request (`499` after 4.98 s, four tries),
  once after a remux restart that had wiped its segments (fixed: server/remux/README.md "Restarts"). Two more
  were an episode's end (since 83c9978 the next episode stays on the TV). What the phone did at a pause-drop
  isn't in any server log, so `airplay.js` sends it: while the video is on an AirPlay screen and 2 minutes after,
  each media event (`pause`, `playing`, `webkitcurrentplaybacktargetiswirelesschanged`, full screen begin/end…),
  the page hiding/showing and the player closing, with the time, `paused`, `readyState`, `playbackRate` and
  whether the page is hidden, as `navigator.sendBeacon` to `POST /gst/log` (a beacon goes out as the phone
  locks). They are the `airplay` lines of `lamparemux-service.out.log`. The first version sent nothing from an
  iPhone that AirPlayed to a Mac for a minute (2026-10-26, 18:17; no `POST /gst/log` in the access log): it
  listened on the element Lampa's `ready` gave it, and only once Safari said the video was on a screen. Now media
  events are caught on the document (capture), a line goes out when a stream opens and on every route or
  availability change, and every event is logged while an AirPlay screen is around. Checked 2026-10-26 in Safari
  27.0.1 on a Mac (a test page with this file, a 20 s clip under a `/gst/<hash>/` path, a local log server): open,
  `available`, playing, pause and the player's close arrived as two beacons.
  **Starts too** (2026-10-29): every event from a stream's opening until its first `playing`, a "not playing yet
  after Ns, buffered …" line every 10 s while it doesn't, and errors (code and message), AirPlay or not. Why:
  Choko boko's iPhone (iOS 18.7) opened Desperate Housewives S2E13 (`739a093b`, 1080p HEVC, `hvc1`) at its saved
  place 1587 s twice (19:37, 19:39 local) and didn't play: segments 266-267 were sent, over and over, the log said
  `ready=2` and nothing more. Not the codec: the same phone had played this file 1014-1587 s that morning, the
  segments decode cleanly (ffmpeg) and are where the playlist says, and Mac Safari 27 (a test page on the master)
  played from 1587 s within 1.4 s. The third try, after a page reload (the page had been in the background since
  the morning), played. What the video did on the two failed tries is what this sends next time.
- **4K on the TV** (the user's call 2026-10-20). Play picks for the phone's screen (1080p at most), but an
  Apple TV fetches the stream itself and may be on a 4K TV. When AirPlay starts
  (`webkitcurrentplaybacktargetiswirelesschanged`) with a 4K copy found and something smaller playing, a "Play
  in 4K on your TV" button shows for 30 s. It isn't automatic: switching plays another release in a new video
  element (Lampa makes one per stream, app.min.js `videobox`), which ends the AirPlay session, so the user taps
  AirPlay once more. The device then remembers it (`localStorage` `ruby_tv_4k`, not per profile) and Play
  picks 4K on it whenever an AirPlay screen is around (`play.js`, a detached video element listening for
  `webkitplaybacktargetavailabilitychanged`). Checked 2026-10-20 in Chromium with the Safari events faked: the
  button shows over the player. Not checked with a real Apple TV, nor whether a detached video element gets
  the availability events.

## Watched

`watched.js`: a title joins Lampa's watch history (`Favorite` `history`) only after 1 minute of real
watching (10 until 2026-12-18, below), or half of anything under 2 minutes. Lampa adds it the moment a file is clicked, before
anything plays (`Favorite.add('history', movie, 100)` in its torrent list), and that history feeds Lampa's
"Recommended" row (TMDB recommendations of every history title) and Picked for you. On 2026-10-19, 13
seconds of a Spider-Man film opened on the wrong profile made a whole profile's recommendations Marvel.
Now the add waits: seconds count while the video advances by under 3 s per `timeupdate` (seeks don't
count), and closing the player before the mark leaves the title out. A title already in the history
moves to the front as before. On Android's own player (outside the page) nothing changes. Checked
2026-10-20 in tools/dev-server.js with simulated playback: 13 s left out, a seek to 50 min then 10 min
of playing added at 600 s, a 3-minute clip added at 90 s.
**1 minute since 2026-12-18** (the user: "if more than a minute, in Continue watching"): Harry Potter and the
Half-Blood Prince, watched in sittings of a few minutes each (the last from 5:36 to 8:58, AirPlayed), never
reached 10 minutes in one sitting, so it never joined the history and never showed in Continue watching. A
minute still leaves out a 13-second wrong start like the Spider-Man one.
Still missing the same evening: each start counts from 0 and only smooth playing counts, and its starts (several,
with stalls) never reached a minute each. Now playing on past the film's first minute counts too (a resume at
9 min is in at its first tick); a seek alone doesn't (the tick after a seek is over 3 s).

## Picked for you

Built once per page load, per profile (`personal.js`, `picks()`). The billboard draws 6 of the top 18 at random on each visit,
higher picks more likely, so it isn't the same title every time. Besides thumbs, what the profile watched
counts: the 6 most recent titles in Lampa's history (`Favorite` `history`, after 10 minutes of watching: "Watched")
that aren't rated each count as half a thumbs up, and anything watched is left out of the picks.

1. Seeds: the 10 most recent thumbs up, with a "love" counting as 60 days more recent. Ratings already on
   the profile's Trakt account count too: 9–10 is a love, 6–8 a thumbs up, 1–5 a thumbs down.
2. For each seed, Trakt's related titles (`/search/tmdb/{id}` for the Trakt id, then
   `/{movies|shows}/{id}/related`). These need only the app's Client ID, no login. They are far better than
   TMDB's `/recommendations`: for Inception, Trakt gives Minority Report, Looper, Dark City and The Matrix,
   while TMDB gives Paycheck, The Dark Tower and Push.
3. Score by position in each list, ×2 for a love. The 4 most recent thumbs down subtract (×0.8).
   Trakt's own `/recommendations` (when connected) count like a seed, ×1.3.
4. Genre taste from the profile's thumbs nudges each score by ±6 % per point, capped at ±30 %.
5. Anything already rated is left out. The top 30 get TMDB details (cached for the session).

## Trailers

- **Choice.** YouTube via TMDB `/videos`, in English, the title's own language, or no language. Ranked
  official Trailer > Trailer > official Teaser > Teaser, with English preferred.
- **When it shows.** YouTube draws its own pause button over the first seconds of every embed, even with
  `controls=0`, after any pause, and also when a player that was loaded paused starts playing. It then
  hides it (measured: there at 2.8 s, fading at 3.9 s; 3.6 s still showed it faintly). So the trailer
  fades in after 4 s of playback, and the backdrop shows until then.
- **Warm-up.** To hide that wait on title pages, hovering a poster for 0.45 s starts its trailer in the
  title hero, hidden and at volume 0 (`attach` option `quiet`). If you open the title, the trailer is
  already past the button and shows at once (measured: visible 0 ms after opening). If you don't, it's
  dropped 1.2 s after the pointer leaves. Lampa cards carry their title as `card_data`; the billboard's
  *More info* and the *More like this* posters set `_rubyItem` on an element marked `data-ruby-item`.
- **Preconnect.** The YouTube hosts are preconnected at startup.
- **Sound.** Off by default. The speaker button (or Settings → Interface → Trailer sound) turns it on, and
  the choice is remembered. Everyone started muted once when this became the default
  (`ruby_sound_default_off`).
- **Unmuting.** It's tried only after the page has had a user gesture (`navigator.userActivation`),
  while the picture is still hidden. If the browser refuses, YouTube pauses right after the unmute; the
  player then goes back to muted, plays on, and doesn't try again until the next click or keypress.
- **Subtitles.** English subtitles (`cc_load_policy=1&cc_lang_pref=en`) when the chosen trailer isn't in
  English.
- **Quality.** Picked by YouTube from the player's size, which is the whole screen. Forcing
  `highres`/`vq` made it re-buffer with a spinner, so it isn't forced.
- **Referrer.** Lampa's `index.html` sets `<meta name="referrer" content="never">`, and YouTube refuses
  embeds that send no referrer (error 153). Only the iframe gets `strict-origin-when-cross-origin`.

## Performance

What made scrolling laggy in Safari, and what replaced it:

- **Colour orbs.** The orbs were full-screen, always drifting, `filter: blur()` and
  `mix-blend-mode: screen`. Every frame the browser re-blurred and re-blended them, and re-rendered every
  `backdrop-filter` element above them. The orbs are now plain radial gradients, which are soft enough
  without the blur.
- **Glass blur.** `backdrop-filter` is kept only on a few large surfaces: title-page buttons, menus,
  settings. Things that come by the dozen get a tinted fill instead: the rating badge on every poster,
  chips, torrent rows. The top bar is nearly opaque once scrolled, so it has no blur either.
- **Title hero.** It follows the page scroll by copying Lampa's own transform and CSS transition, so
  there's no `requestAnimationFrame` loop reading styles every frame.

### Snow

`snow.js` (2026-12-25), 1 December to 6 January by the device's clock. 32 small elements (16 on phones) that move by
`transform` and `translate` only, so the compositor moves them and no script, layout or paint runs.
- **Never over a film:** it is under the player (`z-index` 45 to its 50), and off the page while the player is open.
- **Off while a sheet is open** (Settings, menus): their blurred background would be worked out again every frame.
- **Stops when nobody is there:** faded out and paused after a minute without input or when another window is in front.
- Not with "reduce motion", not on TVs.

Measured 2026-12-25 on an M3 Pro, headless WebKit (Playwright) and Chrome at 1440×900 @2x, snow on and off in turns:
idle 59-60 fps with and without; scrolling 50-59 fps with, 53-58 without in WebKit, 46-60 with, 58-60 without in
Chrome (the 46 is one run of three). CPU of all the browser's processes with the page at rest: WebKit 32 % of a core
with, 22-32 % without; Chrome 62 % with, 34-59 % without. 16 flakes instead of 32, or no sideways sway, changed little:
the cost is the screen being redrawn at all, hence the stop above. The Mac was busy (load average 80-270), so read
these as "small", not as exact. Not measured in the real Safari or on an iPhone.

### A start that froze the page, then killed it (the Trakt plugin, 2026-10-20)

Starting Friends S01E01 from the S01-S10 pack (236 files) stalled 20-73 s between compat.js reading the master
and the player getting it, and some starts ended in "The last page load in this tab failed". Both were one bug,
in the host's Trakt plugin (`trakttv.js`, served from `/plugins/`, not in this repo): Lampa sends
`torrent_file` for `list_open` and again for every rendered file, each with the whole list in `e.items`, and
the plugin handled every one, writing its whole hash cache (~144 K chars) to localStorage once per file each
time, ~56,000 writes per start. A single-file release makes 2, which is why Matchbox never showed it.

Measured in a visible Chrome 155 (chrome-devtools), tools/dev-server.js with `/ts/gst` forwarded to the
host's remux through a logging forwarder:
- first start: the page's main thread did nothing else for 73 s (26.8-99.8 s: no timer fired, no console
  line, every fetch and XHR, including /sync/ and heartbeats, completed at 99.8 s). The forwarder had the
  master's 615 bytes delivered in 346 ms. So the "fetch headers fast, body 49 s later" seen in the hidden
  pane was the page not running, not the network.
- second start: the renderer died. Its Crashpad dump has PartitionAlloc's out-of-memory keys
  (`page-allocator-mapped-size` 70 GB) with V8's heap at 12.5 MB; the trace's CPU samples for its last
  seconds are `localStorage.setItem` ← `persistHashMetaCache` ← `setHashMeta` ← `onTorrentFileList` ←
  `torrent_file` from Lampa's `list$1`.
- the connection-pool idea (6 per host over HTTP/1.1, heartbeats and /sync/ holding them) doesn't hold:
  every request reached the forwarder at once; the heartbeats (Lampa's own each second, compat.js and
  swarm.js on top) answer in 130-300 ms. The cause is in the page, so the protocol (HTTP/2 on the public
  host) doesn't change it.

Fixed in the host's copy of the plugin (documented with the host's deployment): once per list, after the
renders, one write. Same setup after the fix: start to player 1.0 s, master read in 0.1-0.24 s, longest task
211 ms, two starts in a row, the plugin's cache still filled (234 Friends hashes). Not measured in Safari or
on the public host; the plugin runs the same code there. `DEV_PLUGINS=folder` in tools/dev-server.js serves
`/plugins/*` from a local folder, to test a plugin change before it is deployed.

## Loading screens

`loading.js` replaces Lampa's look while things load, on **every platform** (unlike the rest of this folder:
it's the brand, the user's call 2026-10-19). It runs first, before the other modules.

- **Startup intro**, in place of Lampa's splash picture (`.welcome`, `img/welcome.jpg`, which stays and
  fades out under it). Black at once; at `DOMContentLoaded` (after the host's `lampa-init.js` has set
  `window.lampa_brand`) the wordmark's letters drop in one after another, red with a dark fold that
  brightens as they land (1.5 s). If the app isn't shown yet, a light sweep runs over the letters. When Lampa
  shows the app (`window.show_app`, set in `app.min.js` `showApp()` as it fades its splash) the view flies
  into the letters and they burst into ribbons of light (46, crowded in the middle) while the black lifts:
  1.6 s, the app usable from the start of it (the overlay stops taking clicks). It also ends on Lampa's
  first-run language picker (`.lang`) and after 15 s whatever happens. Reduced motion: no drop, a plain fade.
  Where text can't be clipped to a gradient (`@supports`), the letters are plain red.
- **Timing** (2026-10-19, `tools/dev-server.js` in the built-in browser, ruby over a relayed tailnet,
  `performance.timing`): `DOMContentLoaded` 0.6 s (most of it the proxied `lampa-init.js`, 0.33 s), app
  ready 2.2 s, shown 3.2 s (Lampa's own 1 s wait), intro gone ~4.8 s. Lampa's splash would have finished
  fading at ~3.7 s, so the intro costs about a second at startup when loading takes longer than the intro.
- **One spinner:** a red arc on a faint red track (Netflix's), as a data-URI SVG with Lampa's 94 px size,
  over the 14 rules in `css/app.css` that draw `img/loader.svg` (page loads, player buffering, dialogs,
  episode stills, the Watch button, extensions…; the list is `LOADERS`). Buffering drops Lampa's frosted
  grey disc: the ring alone over the picture. `facts.js`'s small spinner is the same red.
- **Measured again 2026-10-20** (dev server, no host proxied, 3 cold loads in an iframe, polled every 50 ms):
  Lampa ready 1.82-1.84 s, the billboard's picture 1.98-2.00 s, the app shown 2.31-2.35 s, the intro gone
  3.97-4.01 s (usable from "shown"). Under the ~3 s the simplicity review set as the bar, so nothing changed;
  the 4-7 s of black seen in the review was with ruby proxied over a relayed tailnet. Not re-measured on ruby:
  the tailnet couldn't reach it that day.
- **Not verified in Safari** yet: safaridriver needs Safari → Settings → Developer → "Allow remote
  automation", which was off on 2026-10-19.

## Loading

Page load measured on 2026-10-13 (headless Chrome, warm cache, ruby LAN):
- **Before:** first posters at 4.6 s.
- **After:** first posters at 2.7 s.
- **Trailer start:** the billboard trailer starts only once the page has *settled*: first rows drawn,
  then 1.5 s, then an idle moment (`rubyDesktop.settled`). The YouTube player is 1.8 MB of script with
  ~80 ms of start-up work, and in Safari it runs on the page's own thread.
- **Profile sync:** a normal load makes no blocking request; only a profile switch does.
- **Plugins:** when you host plugins yourself, load them as ordinary cached scripts once `Lampa.Listener`
  exists instead of through Lampa's plugin list. Lampa adds a random `?reset=` to plugin URLs (never
  cached), fetches each a second time to keep a copy in IndexedDB, and starts them only after a chain of
  requests to cub.best.

**Not rendering what isn't on screen** (`desktop.js`); the elements stay in place, because Lampa's
navigation and scroll state rely on them:
- **Pages you've left:** Lampa only fades them to `opacity: 0`, so Home (~700 elements) was still styled,
  laid out and painted under every title page. They get `content-visibility: hidden`.
- **Rows:** `content-visibility: auto` with a remembered height. Not cards: paint containment would clip
  their hover lift.
- **Side effect:** Home now takes a moment to come back, and Lampa re-centres the last poster later than
  before, so `hero.js` keeps correcting for the whole 2.5 s back-navigation window.

**Measured in real Safari** (2026-10-13, driven with safaridriver; scripted trackpad-like scrolling;
every frame interval and every main-thread freeze recorded). Results:
- **Freezes were per row:** each new row froze Safari for 60–90 ms. Plain upstream Lampa freezes the
  same way.
- **Biggest single cost:** Lampa's lazy loader `Layer.visible`, which reads the position of every poster
  on the page each time a row is added: 1.3 s per 16 s of scrolling. `desktop.js` replaces it on computers
  with an IntersectionObserver that fires the same `visible` event about 2 screens ahead. Total JavaScript
  time while scrolling went from ~2.3 s to ~0.25 s.
- **Rows are built as wide as the screen plus two cards;** the rest are built on the first sideways
  scroll of that row.
- **Decoded images were the slow build-up:** after a few minutes, ~550 MB of decoded posters, with
  freezes growing to 150+ ms. Posters more than ~5 screens away now swap their image for an empty
  placeholder and get it back from the cache when you return: 15–50 MB. Posters load at w342 (a card is
  ~300 device pixels wide).
- **What didn't matter:** the frosted glass, poster shadows and the fade-in animations (each tested
  switched off).
- **The automation session itself slowed down over many runs,** so before/after comparisons were made in
  a fresh session.

The loading card asks for the percentage every 2 s (`progress.js` `POLL_MS`; every second until 2026-12-20).

## Settings and the top bar

**Phones** (simplicity review 2026-10-20, `nav.js` `phoneBar`): Lampa's bottom bar (Back, Home, Search,
Settings) is Netflix's: Home, Search, My List and your picture, which opens the profile menu right above it. Back is
the arrow at the top of every page but Home, Settings is in the profile menu, and search and My List leave the top bar
there. Checked at 375×812 in the built-in browser. **The arrow was missing until 2026-12-26:** Lampa makes it only with a
mouse (`Platform.mouse()`) and hides it on phones (app.css `.mouse--controll:not(.true--mobile)`), so with the bar's
Back hidden a phone had no way back on the page. `nav.js` makes one on touch devices. The profile menu opened at the
top right, far from the tapped picture, and a second tap opened it again instead of closing it.

Simplicity review 2026-10-20 (the report and the user's choices: claude.ai artifact "Ruby Simplicity Review"):
- **Top bar:** Home, TV Shows, Movies, Animation, New & Popular, My List. No Trakt link: its menu of nine
  lists repeated My List and History, and closing it landed in Lampa's side menu.
  The open page's link is the only one lit (Animation is Movies with a genre, and lit both until 2026-12-25), and on a
  phone the links scroll to it: "New & Popular" is past the right edge.
- **Profile menu,** Netflix's order: who you are (name and picture), the other profiles, Manage Profiles,
  Settings, Switch profile. History went (Home's Continue watching takes its place); Connect Trakt moved into
  Settings.
- **No side menu** (`nav.js` `noSideMenu`): Lampa opens its side menu (Persons, Catalog, Torrents, Console,
  Edit…) with `Controller.toggle('menu')` on Back from some sheets and on Left at a row's first poster. With
  the desktop look that goes to the top bar instead. TVs keep it.
- **Text boxes take typing at once:** Lampa's keyboard puts the focus in its box only on phones
  (`collectionFocus(mobile ? input : false)`), so search and PINs needed a click into the box first. The same
  wrapper focuses it on computers.
- **Settings** (`settings.js`): a popup in the middle of the screen with Subtitles (Off / English / Bulgarian
  / Russian), Anime audio, Play the next episode automatically (`playlist_next`), Trailers, Trailer sound,
  Trakt, Manage profiles and Advanced settings. One line each: a switch, or what's chosen. It stays open while things
  are switched (`nohide`) and comes back to the row a choice was made in; until 2026-12-26 every change closed it and
  started from the top. Advanced opens Lampa's own settings after a PIN: the
  host's `window.lampa_admin_pin` (set before the scripts run, like `lampa_brand`), else one chosen on the
  device the first time (`localStorage` `ruby_admin_pin`). It keeps friends from switching off "Desktop look"
  or "Pick torrents for me" by accident and hides the Jackett key; it isn't security (the page is the user's).

Checked 2026-10-20 in the dev server: the profile menu reads Me / Manage Profiles / Settings / Switch profile;
a toggle in Settings flips and stays; Advanced asked to choose a PIN, 1234 typed on the real keyboard opened
Lampa's settings, 9999 the next time said "Wrong PIN"; `Controller.toggle('menu')` lands on the top bar; one
click on the search icon opens search with the box focused. The "first click is ignored" seen in the review
didn't happen again: those were Play's loading showing almost nothing and the unfocused search box.

**Popups in the middle** (`rubyDesktop.centred()`, desktop.js): Settings, Play's messages, "Because you watched", a poster's
menu. At most 480 px wide Lampa slides its panel up with an animation that keeps its last frame, and Safari lets an
animation win over `!important` (Chrome doesn't): on iPhones the popup's middle was at 354,702 of 390×780, half of it off
the screen, until 2026-12-26. The animation is off for these popups.

**The menu of a poster** (`cardmenu.js`, 2026-12-26): a held finger or a right click opened Lampa's "Action" panel with ten
lists. Now: add to / remove from My List; on Continue watching also the title's page (a click there plays) and "Remove
from Continue watching", which takes the title out of Lampa's history (its place in the film stays). Nothing on people.
TVs keep Lampa's. Lifting the finger sends a click to whatever is under it by then, the dark area (the menu closed at once) or
a row of the menu, so that `touchend` is cancelled; a tap on the poster is ignored while the menu is open (on Continue watching
it would play).

**Notifications** (desktop.js, `.noty`): a small dark box in the middle at the bottom, above a phone's bar, at the top in
the player. Lampa's was a bright green bar over the full width, on top of the phone's bar.

**The PIN box and other one-line text boxes** (desktop.js `.settings-input--free`, nav.js `ruby_done`): dark, in the middle, a
framed field, hidden digits, "Done" (it said "Ready"), no microphone (Lampa leaves `left:3.4em` for it before the buttons). The
search box says "Films, shows, people", in Bulgarian for a Bulgarian profile (`ruby_search_hint`).

Checked 2026-12-26: Chromium at 1440×900, 1280×640 and 390×844 with real clicks and touches (a finger held 1.1 s), a
Bulgarian profile, and the Mac's WebKit in an off-screen window at 1440×900 and 390×780 with an iPhone user agent and
scripted clicks (`tools/webkit-check.swift`). Then in the iOS 27 simulator's Safari (iPhone 17) with real taps: the held finger on
Continue watching and in the middle of Movies, a row, a tap beside, a short tap, scrolling over posters, Settings, the PIN
box, the arrow, Search. Not on a real iPhone. The simulator showed four faults the other two didn't:

- **The profile menu's first tap did nothing.** A tap sends a mouseenter first, which rebuilt the menu under the finger, and
  Safari drops the click when what was touched is gone (`nav.js`). The menu is rebuilt on mouseenter only with a mouse.
- **Half the page black after typing.** iOS sends no window `resize` for its keyboard, only `visualViewport`'s. Lampa measured the
  page as the text box closed, with the keyboard still up (441 px instead of 596), and everything below stayed cut off. Measured
  with the PIN box; Search and back was only tried with the fix (596 px).
  `desktop.js` `keyboardGone()` measures again once it's gone.
- **Trailers and "Play the next episode" couldn't be turned off** until the page was loaded again (every browser): Lampa's
  `Storage.get` takes a `false` in memory for "not set" and returns the default, here on. Save switches as text (`'false'`), as
  Lampa's own settings do. A trailer that plays when they are turned off stops.
- The PIN box brought up letters; now the number pad (`inputmode`), unless the PIN has letters.

Taps sent within a few tens of ms land before a menu is open: leave about a second between them, as a person does.

## Under the top bar

The pages scroll under the top bar, as on Netflix:

- **Scroller.** Lampa's page scroller clips at the bar's bottom edge and fades its top and bottom 8 % with
  a mask. On desktop it does neither.
- **Billboard.** It is pulled up to the window top. The distance depends on the interface size and Lampa
  is still laying the page out when the billboard goes in (124 px measured then, 17 px once settled), so
  `hero.js` measures it again at 0.4 s and 1.5 s and on resize.

## Touch devices and phones

Lampa marks phones and tablets with `body.touch-device` / `body.true--mobile` (iPads too: a touch screen
without "Windows NT"). Two things differ there, and `rubyDesktop.touch()` tells the modules:
- **Scrolling is native.** Lampa scrolls pages with `scrollTop` instead of a transform. The desktop rule
  that lets pages run under the top bar (`overflow: visible` on the page scroller) therefore made every page
  unscrollable on phones and iPads; it now applies off touch devices only. `rubyDesktop.pageY()` reads
  `scrollTop` there, and the title hero follows the scroller's `scroll` events instead of copying the
  transform (`title.js`).
- **No hover.** The profile menu opens and closes on tap (a tap elsewhere closes it), and the thumbs show
  all three choices inside the button, without the hover labels.

Sizes: Desktop look shrinks Lampa's base font to `100vw / 84.17 × density` with an 8 px floor. A 375 px
phone hit the floor, so card titles were 7.6 px and Lampa's own player, settings and keyboard were cramped.
Touch devices keep Lampa's own floor, 10.6 px (`size()` in `app.min.js`). At most 600 px wide (phones):
- **Posters:** 10 em wide in rows, three across on grid pages (~3⅓ visible per row at 375 px; 12.75 em fit
  2.7).
- **Top bar:** the links scroll sideways, faded at the right edge. Lampa's page counter ("4 / 500") is
  hidden.
- **Billboard:** details span the width at the bottom, the three buttons share one line, the dots sit
  under them, the speaker is at the top right.
- **Title page:** Lampa's own phone layout (≤ 480 px) pulls the details into a rounded sheet with negative
  margins, which cut them off at the left edge under the hero; that is undone. The hero fades from the
  bottom, and Watch gets a whole line as a white labelled button.

Checked on 2026-10-15 in the built-in browser at 375×812 (mobile emulation, Android Chrome UA) and again at
1440×900 to confirm the desktop look is unchanged. In emulation Lampa ignores clicks until a `touchstart`
has been seen (`DeviceInput.canClick`), which a real phone always sends first; tests dispatch one. Not yet
checked on a real iPhone or in iPad Safari.

## Things Lampa does that these modules work around

- **Blocked titles.** Upstream refuses a title page with "Content Restricted" when CUB's `lgbt.json` lists the
  title (or TMDB tags it with an LGBT keyword) and the viewer's region is RU/BY (`vpn.is(['ru','by'])`,
  app.min.js `Lgbt` and the `full` activity). The region starts as `'ru'` and only changes when
  `geo.cub.red` answers, so a device whose geo request fails or is slow counts as Russian: an iPhone on the
  public host got it on 2026-11-10. The DMCA list (`tmdb.cub.red/blocked`) blocks titles for rights holders
  everywhere. index.html sets `lampa_settings.disable_features = {lgbt: true, dmca: true}` before Lampa loads
  (Lampa's `Arrays.extend` keeps values already set), so neither list is fetched. Checked in the dev server
  2026-11-10: Brokeback Mountain (142) with the block switch on opens; with a list entry injected by hand the
  same page shows "Content Restricted", so the check is the one switched off.
- **CUB as the catalogue.** That error page (and an empty category page) offers "Change source to CUB", which
  stores `source = 'cub'`; CUB's rows and titles are Russian whatever `tmdb_lang` says (dev server
  2026-11-10: "В кинотеатрах", Cyrillic titles with tmdb_lang `en`). The same iPhone was then Russian
  everywhere. profiles.js sets `source` to `tmdb` on every load, like the language. Checked: a reload with
  `source = 'cub'` stored shows the English TMDB rows.

- **Trakt plugin card badges.** The Trakt plugin marks cards in your watchlist (bookmark), watched (tick) or
  in progress (half-filled) with a purple circle centred on the poster's bottom edge, half outside it. The
  desktop look rounds `.card__view` with `overflow:hidden`, which cut those into half-circles; desktop.js
  draws them as a dark chip in the poster's bottom-left corner instead, opposite the rating.

- **Interface size.** Lampa sizes everything from one number: `body` font-size = window width / 84.17 ×
  0.9, 1 or 1.05. Density is a stylesheet override of that number.
- **Wheel scrolling.** Lampa reads the legacy `wheelDelta`, throttles it to one step per 200 ms and jumps
  a whole row (`scroll_by_item`). `desktop.js` drives `element.Scroll.wheel(px)` with `scroll_by_item`
  off, summing the deltas once per animation frame.
- **Lazy rows.** Rows draw 7 cards and stop scrolling at the last drawn one. On desktop they're built in
  full.
- **Image sizes.** `Lampa.TMDB` is the same object `app.min.js` calls internally (`TMDB$1`), so wrapping
  `image()` upgrades every poster and backdrop Lampa requests.
- **Poster colours.** TMDB images send `Access-Control-Allow-Origin: *` but no `Vary: Origin`. A poster
  already cached from Lampa's own `<img>` therefore fails a CORS load, so `glass.js` adds a query string to
  get its own cache entry.
- **Back to Home.** When you come back to Home, Lampa re-centres the last focused poster, which scrolls
  the billboard off screen. `hero.js` scrolls it back if it was in view when you left.
