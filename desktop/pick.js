// Choosing a torrent without a list (desktop/README.md, "Play"): from the parser's results, keep English
// releases of this title that will stream, group them by resolution, and rank each group. Pure functions,
// no Lampa: rubyPick.ranked(results, movie, target, audio) -> { <res>: [releases, best first] };
// rubyPick.best(...) the same with anime's other audio when the one asked has nothing; rubyPick.alive(results, swarm) the swarm's real
// seeders in, dead releases out. target: { season, episode } for a series, else null; audio: for anime 'en'
// (dubbed) or 'ja' (Japanese, English subtitles), else null.
// The remux service runs this same file in Node (server/remux/pick.js, /gst/pick), so every device gets the
// same choice: keep it free of browser APIs (window.rubyCompat is only there in a browser).
(function () {
    var MIN_SEEDERS = { 2160: 15, 1080: 5, 720: 3 };
    var LABEL = { 2160: '4K', 1080: '1080p', 720: '720p' };
    // Mbit/s that streams well and still looks good, per resolution: below `low` is over-compressed, above
    // `high` is a remux or too heavy for the torrent and the uplink (docs/lampa.md, "How many people")
    var RATE = { 2160: { low: 8, high: 35 }, 1080: { low: 2.5, high: 14 }, 720: { low: 1.2, high: 8 } };

    // Not "dubbed": in English release names it means the English dub (anime: "COMPLETE.DUBBED.720p"); other
    // languages' dubs are caught by their language ("rus", Cyrillic...)
    var NOT_ENGLISH = new RegExp('[\\u0400-\\u04FF]|\\b(' + [
        'rus', 'russian', 'ukr', 'ukrainian', 'mvo', 'dvo', 'avo', 'lat(ino)?', 'castellano', 'spanish', 'esp',
        'french', 'truefrench', 'vff', 'vfq', 'vf2', 'vostfr', 'ita', 'italian', 'german', 'deutsch', 'hindi', 'tamil',
        'telugu', 'malayalam', 'kannada', 'turkish', 'polish', 'pl', 'czech', 'cz', 'hun', 'hungarian', 'korean',
        'chinese', 'chs', 'cht', 'jpn', 'japanese', 'portuguese', 'por', 'pt-br', 'dublado', 'legendado', 'arabic',
        'persian', 'thai', 'vietnamese', 'indonesian', 'hebrew', 'greek', 'dutch', 'nl', 'swedish', 'danish', 'norwegian',
        'finnish', 'romanian', 'bulgarian', 'subita', 'hardsub', 'hc', 'korsub'].join('|') + ')\\b', 'i');
    var MULTI_WITH_ENGLISH = /\b(multi|dual[ .-]?audio)\b|\beng\b|english/i;
    var JUNK = /\b(cam|camrip|hdcam|ts|hdts|telesync|tc|telecine|scr|screener|dvdscr|r5|workprint|xxx|3d|sbs|hsbs)\b/i;
    // a release that says it's another film of this name: "The Odyssey 2026 (NOT The Chris Nolan FILM) 1080p"
    var NOT_THIS = /\bnot the\b.*\b(film|movie)\b/i;
    var SERIES = /\bs\d{1,2}(e\d{1,3})?\b|\bseason\b|\bcomplete\b|\b\d{1,2}x\d{2}\b|\bepisode\b/i;

    function words(s) {
        return (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
            .replace(/[^a-z0-9]+/g, ' ').trim();
    }

    function resolution(t) {
        if (/\b(2160p|4k|uhd)\b/i.test(t)) return 2160;
        if (/\b1080[pi]\b/i.test(t)) return 1080;
        if (/\b720p\b/i.test(t)) return 720;
        return 0;
    }

    // "English" means: no other language named, or a multi-audio release that says it has English.
    // For anime watched in Japanese (audio 'ja'), Japanese releases count too.
    // Languages named for the subtitles don't count: "ITA AC3 SUB ITA ENG" has Italian audio only.
    var SUB_NAMES = /\b(?:m?subs?|subbed|subtitles?|esubs?)\b[ :.-]*(?:(?:ita|eng|english|spa|fre|ger|jpn|jap|rus|por|multi)\b[ ,+&-]*)*/ig;
    var NAMED_SUBS = /\b(?:ita|eng|english|spanish|spa|french|fre|german|ger|multi|multiple)[ .-]*(?:m?subs?|subbed|subtitles?|esubs?)\b/ig;
    function audioWords(t) { return t.replace(/[._]/g, ' ').replace(NAMED_SUBS, ' ').replace(SUB_NAMES, ' '); }
    function english(t, audio) {
        var w = t.replace(/[._]/g, ' ');
        if (audio === 'ja') w = w.replace(/\b(japanese|jpn|jap)\b/ig, '');
        if (!NOT_ENGLISH.test(w)) return true;
        if (!MULTI_WITH_ENGLISH.test(audioWords(w))) return false;
        // a named other language next to MULTi/ENG still carries an English track; hard-coded subs never pass
        return MULTI_WITH_ENGLISH.test(w) && !/[Ѐ-ӿ]/.test(w) && !/\b(hardsub|hc|korsub|subita)\b/i.test(w);
    }

    // What may follow the title in a release name: a year, a season or episode, a resolution or an edition.
    // Anything else means a different title that starts the same ("Avatar" vs "Avatar Aang The Last
    // Airbender", "Avatar The Last Airbender" vs "Avatar The Legend of Aang").
    var AFTER = /^((19|20)\d\d|s\d{1,2}(e\d{1,3})?|e\d{1,3}|season|seasons|series|complete|\d{3,4}p|4k|uhd|hdr|extended|remastered|unrated|imax|directors|theatrical|repack|proper|web|webrip|bluray|blu|bd|bdrip|brrip|hdtv|hevc|x26[45]|multi|dual|aka|\d{1,2}x\d{2})$/;

    // the names a release may go by: the title, its original title, and TMDB's alternative titles (the server's pick has
    // them) that say the whole title and more. All 233 releases of "Ninjago: Masters of Spinjitzu" are "LEGO Ninjago
    // Masters of Spinjitzu": none was this show (2026-12-23). Not the shorter ones: "Ninjago" alone is other shows too
    function names(movie) {
        var own = [movie.title, movie.name, movie.original_title, movie.original_name].filter(words);
        var alt = movie.alternative_titles || {};
        return own.concat((alt.results || alt.titles || []).map(function (a) { return a.title; }).filter(function (a) {
            return own.some(function (x) { return (' ' + words(a) + ' ').indexOf(' ' + words(x) + ' ') >= 0; });
        }));
    }

    // Other names, which alone may mean another title: a film's title without its "The Movie", TMDB's alternative titles
    // that don't hold the whole title, and a series' name in Latin letters where it has another script. TMDB calls
    // 378064 "A Silent Voice: The Movie", releases "A Silent Voice (2016)" or "[Judas] Koe no Katachi (A Silent Voice)":
    // of 200 found only two had the whole title, and the 1080p one had no English audio (2026-12-27, a download in
    // German). Used by sameTitle with something else to go by.
    function otherNames(movie) {
        var film = !!movie.title, own = [movie.title, movie.name].filter(words), out = [];
        var alt = movie.alternative_titles || {}, home = movie.origin_country || [];
        if (film) own.forEach(function (x) { var w = words(x).replace(/ the movie$/, ''); if (w !== words(x)) out.push(w); });
        var foreign = !words(movie.original_title || movie.original_name);
        (alt.results || alt.titles || []).forEach(function (a) {
            // (mostly another script: "2001" is left of "アメリ：2001")
            var w = words(a.title);
            if (w.replace(/[^a-z]/g, '').length < 4 || /[^\u0000-\u024F\u1E00-\u1EFF\u2000-\u206F]/.test(a.title)) return;
            if (!film && !(foreign && home.indexOf(a.iso_3166_1) >= 0 && w.indexOf(' ') > 0 &&
                !own.some(function (x) { return (' ' + words(x) + ' ').indexOf(' ' + w + ' ') >= 0; }))) return;
            out.push(w);
        });
        return out;
    }

    // The release name starts with the title's names, one or several ("Koe no Katachi (A Silent Voice)"), followed by one of
    // AFTER or nothing. One of names() is enough; of otherNames() a film needs two, or its year in the release name.
    // Leading tags such as [LAMPA] or "www.site.org -" are skipped.
    function sameTitle(t, movie) {
        var name = words(t.replace(/^\s*(\[[^\]]*\]|\([^)]*\)|www\.\S+\s*-?)\s*/gi, ''));
        var sure = names(movie).map(words), other = otherNames(movie).filter(function (w) { return sure.indexOf(w) < 0; });
        var want = +((movie.release_date || '') + '').slice(0, 4), y = year(t);
        var enough = !movie.title || (want && y && Math.abs(y - want) <= 1) ? 1 : 2;
        return (function from(rest, used) {
            var next = rest.split(' ')[0];
            if ((used.sure || used.others.length >= enough) && (next === '' || AFTER.test(next))) return true;
            return sure.concat(other).some(function (w, i) {
                if (rest !== w && rest.indexOf(w + ' ') !== 0 || used.others.indexOf(w) >= 0) return false;
                return from(rest.slice(w.length).trim(), { sure: used.sure || i < sure.length, others: used.others.concat(w) });
            });
        })(name, { sure: false, others: [] });
    }

    // What to search for: the original title as Lampa does, the title, and for anime its name in Latin letters. A
    // search for 映画 聲の形 found 95 torrents on 2026-12-31, one usable in 1080p; "A Silent Voice" 229 with 20 of them.
    // "The Movie" is left out: the sites want every word.
    function queries(movie) {
        var own = [movie.original_title || movie.original_name, movie.title || movie.name], seen = {};
        var alt = movie.alternative_titles || {}, usable = otherNames(movie);
        // (TMDB has several spellings of it: "Sousou no Frieren", the one releases use, is marked Romaji)
        var latin = (alt.results || alt.titles || []).filter(function (a) {
            return (movie.origin_country || []).indexOf(a.iso_3166_1) >= 0 && usable.indexOf(words(a.title)) >= 0;
        }).sort(function (a, b) { return /^romaji$/i.test(b.type) - /^romaji$/i.test(a.type); })[0];
        if (latin && movie.original_language !== 'en' && anime(movie)) own.push(latin.title);
        return own.map(function (q) {
            // release names have no accents: "Les Misérables"
            return (q || '').normalize('NFD').replace(/([a-z])[\u0300-\u036f]+/gi, '$1').normalize('NFC').replace(/\s*[:\u2013-]?\s*\bthe movie$/i, '').trim();
        }).filter(function (q) {
            var k = words(q) || q;
            return q && !seen[k] && (seen[k] = true);
        });
    }

    // a series' years on air, from TMDB (a release naming a year outside them is another show of that name)
    function aired(movie) {
        var from = +((movie.first_air_date || '') + '').slice(0, 4);
        var to = +((movie.last_air_date || '') + '').slice(0, 4) || new Date().getFullYear();
        return from ? [from - 1, to + 1] : null;
    }

    function year(t) { var m = t.match(/\b(19[2-9]\d|20\d\d)\b/g); return m ? +m[m.length - 1] : 0; }

    // seasons a release covers: [from, to], or null when it names none ("Complete Series" covers all)
    function seasons(t) {
        var w = t.replace(/[._]/g, ' '), m;
        if ((m = w.match(/\bs(\d{1,2})\s*-\s*s?(\d{1,2})\b/i))) return [+m[1], +m[2]];
        if ((m = w.match(/\bseasons?\s*(\d{1,2})\s*-\s*(\d{1,2})\b/i))) return [+m[1], +m[2]];
        if ((m = w.match(/\bs(\d{1,2})(?:e\d{1,3})?\b/i)) || (m = w.match(/\bseason\s*(\d{1,2})\b/i)) || (m = w.match(/\b(\d{1,2})x\d{2}\b/))) return [+m[1], +m[1]];
        return null;
    }

    function episode(t) {
        var m = t.replace(/[._]/g, ' ').match(/\bs\d{1,2}\s*e(\d{1,3})\b|\b\d{1,2}x(\d{2})\b/i);
        return m ? +(m[1] || m[2]) : 0;
    }

    // One season with a year is named after the year the show began or that season's own. The years on air alone let another
    // show in while this one still runs: "ONE PIECE 2023 S01" (the live action) was what played for the 1999 anime
    // (2026-12-31). Not with two years in the name ("2005-2008").
    function ofSeason(t, y, season, movie) {
        var began = +((movie.first_air_date || '') + '').slice(0, 4), own = (movie.seasons || []).filter(function (x) { return x.season_number === season; })[0];
        var aired = own && +((own.air_date || '') + '').slice(0, 4);
        if (!began || !aired || t.match(/\b(19[2-9]\d|20\d\d)\b/g).length > 1) return true;
        return Math.abs(y - began) <= 1 || Math.abs(y - aired) <= 1;
    }

    // Does this release hold what we want to watch?
    function fits(t, movie, target) {
        if (!target) {                                         // a film: not a series, the right year
            if (SERIES.test(t)) return false;
            var y = year(t), want = +((movie.release_date || '') + '').slice(0, 4);
            return !y || !want || Math.abs(y - want) <= 1;
        }
        var span = aired(movie), y = year(t);
        if (span && y && (y < span[0] || y > span[1])) return false;
        var s = seasons(t);
        if (!s) return /\bcomplete\b/i.test(t) || /\bseries\b/i.test(t);
        if (target.season < s[0] || target.season > s[1]) return false;
        if (y && s[0] === s[1] && !ofSeason(t, y, s[0], movie)) return false;
        var e = episode(t);
        return !e || e === target.episode;
    }

    function source(t) {
        if (/\bremux\b/i.test(t)) return 0.5;
        if (/\bblu[ .-]?ray\b|\bbdrip\b|\bbrrip\b|\bbd\b/i.test(t)) return 2;
        if (/\bweb[ .-]?dl\b|\b(amzn|nf|atvp?|dsnp|hmax|max|hulu|pcok)\b/i.test(t)) return 1.5;
        if (/\bwebrip\b|\bweb\b/i.test(t)) return 1;
        if (/\bhdtv\b/i.test(t)) return 0.3;
        if (/\bdvdrip\b|\bdvd\b|\bxvid\b/i.test(t)) return -1;
        return 0;
    }

    // seconds of video in the release (a film's runtime, or the episodes it holds), for its bitrate
    function seconds(t, movie, target) {
        if (!target) return (movie.runtime || 110) * 60;
        // TMDB often leaves episode_run_time empty for newer shows: then the last aired episode's runtime
        var per = ((movie.episode_run_time && movie.episode_run_time[0]) ||
            (movie.last_episode_to_air && movie.last_episode_to_air.runtime) || 42) * 60;
        if (episode(t)) return per;
        var s = seasons(t), from = s ? s[0] : 1, to = s ? s[1] : movie.number_of_seasons || 1, eps = 0;
        // episodes in the seasons the release covers (the show's season list), else an even share
        for (var n = from; n <= to; n++) {
            var info = (movie.seasons || []).filter(function (x) { return x.season_number === n; })[0];
            eps += info && info.episode_count ? info.episode_count :
                movie.number_of_episodes && movie.number_of_seasons ? movie.number_of_episodes / movie.number_of_seasons : 10;
        }
        return per * eps;
    }

    // how much better a codec looks than H.264 at the same size
    function efficiency(t) { return /\bav1\b/i.test(t) ? 2 : /\b(x265|h[ .]?265|hevc)\b/i.test(t) ? 1.5 : 1; }

    // Picture quality first, then how well it will stream:
    //   * quality: source (Blu-ray > WEB-DL > WEBRip...) and the bitrate adjusted for the codec (an x265 file
    //     looks as good as an H.264 one 1.5x its size), up to 70 % of the band's top; 10-bit a little more
    //   * streaming: the real bitrate above the band's top is too heavy; seeders count, half as much as quality
    // anime: favour releases with the audio wanted (untagged anime releases are usually Japanese with subtitles)
    // (English named, or dual audio, which for anime is Japanese and English. "MULTi" may be without it: Crunchyroll's of
    // A Silent Voice is German, Spanish, French, Italian and Japanese)
    function audioFit(t, audio) {
        var w = audioWords(t), dual = /\bdual\b/i.test(w), multi = /\bmulti\b/i.test(w);
        var eng = /\b(eng|english|dubbed|dub)\b/i.test(w), jap = /\b(japanese|jpn|jap)\b/i.test(w);
        if (audio === 'ja') return dual || multi || jap ? 1 : eng ? -2 : 0.5;
        return eng || dual ? 1 : multi ? 0 : -2;
    }

    // What a swarm sends, roughly, from its seeders: 17 seeders (6 connected) sent 2.6 Mbit/s to ruby
    // (Little Women 2019 1080p BluRay x265 YAWNTiC, 7.7 Mbit/s, 2026-11-05: ranked first, never started)
    var MBPS_PER_SEEDER = 0.15;
    function swarmMbps(r) { return (r.Seeders || 0) * MBPS_PER_SEEDER; }

    function score(r, res, movie, target, audio) {
        var t = r.Title, rate = bitrate(r, movie, target), band = RATE[res], ideal = band.high * 0.7;
        var s = Math.log(1 + (r.Seeders || 0)) / Math.LN10 * 1.5 + source(t);
        s += 2 * Math.min(rate * efficiency(t), ideal) / ideal;
        if (/\b10[ .-]?bits?\b|\bhdr/i.test(t)) s += 0.3;
        if (rate < band.low) s -= (band.low - rate) / band.low * 3;
        if (rate > band.high) s -= Math.min(6, (rate - band.high) / band.high * 6);
        // a swarm too thin for its bitrate never keeps up: up to -1 when its seeders can't carry the release
        // (-2 also put a 6 Mbit/s YTS rip over Inception's 4K Blu-ray with 46 seeders, which starts fine)
        if (rate > 0) s -= Math.max(0, 1 - swarmMbps(r) / rate);
        // Dolby Vision without an HDR10 base layer shows wrong colours on everything but a DV screen
        if (/\b(dv|dovi|dolby[ .]?vision)\b/i.test(t) && !/\bhdr/i.test(t)) s -= 5;
        if (/\bav1\b/i.test(t)) s -= 2;                         // no hardware decoding on older Macs/PCs
        if (target && !episode(t)) s += 0.5;                   // a season pack also has the next episodes
        if (audio) s += audioFit(t, audio);
        return s;
    }

    // a Japanese animated title (where dubbed vs. Japanese audio is a choice)
    function anime(movie) {
        var g = (movie.genre_ids || []).concat((movie.genres || []).map(function (x) { return x.id; }));
        return movie.original_language === 'ja' && g.indexOf(16) >= 0;
    }

    // { <res>: [releases, best first] } of the releases kept (swarm.js switches to the next of the same res)
    function ranked(results, movie, target, audio) {
        var groups = {}, out = {};
        (results || []).forEach(function (r) {
            var t = r.Title || '', res = resolution(t);
            if (!res || !r.Size || (r.Seeders || 0) < MIN_SEEDERS[res]) return;
            if (JUNK.test(t.replace(/[._]/g, ' ')) || NOT_THIS.test(t.replace(/[._]/g, ' ')) || !english(t, audio) || !sameTitle(t, movie) || !fits(t, movie, target)) return;
            // video this device can't decode (compat.js): it would never start
            if (window.rubyCompat && !window.rubyCompat.playable(t)) return;
            var g = groups[res] = groups[res] || [];
            g.push({ r: r, score: score(r, res, movie, target, audio) });
        });
        Object.keys(groups).forEach(function (res) {
            out[res] = groups[res].sort(function (a, b) { return b.score - a.score; }).map(function (x) { return x.r; });
        });
        return out;
    }

    // what a release is, in a few words: "Blu-ray · HEVC 10-bit"
    function describe(t) {
        var src = /\bremux\b/i.test(t) ? 'Blu-ray remux' : /\bblu[ .-]?ray\b|\bbdrip\b|\bbrrip\b|\bbd\b/i.test(t) ? 'Blu-ray' :
            /\bweb[ .-]?dl\b|\b(amzn|nf|atvp?|dsnp|hmax|max|hulu|pcok)\b/i.test(t) ? 'WEB-DL' : /\bwebrip\b|\bweb\b/i.test(t) ? 'WEB' :
            /\bhdtv\b/i.test(t) ? 'TV' : '';
        var codec = /\bav1\b/i.test(t) ? 'AV1' : /\b(x265|h[ .]?265|hevc)\b/i.test(t) ? 'HEVC' : /\b(x264|h[ .]?264|avc)\b/i.test(t) ? 'H.264' : '';
        if (codec && /\b10[ .-]?bits?\b/i.test(t)) codec += ' 10-bit';
        return [src, codec].filter(Boolean).join(' · ');
    }

    var VIDEO = /\.(mkv|mp4|m4v|avi|mov|ts|m2ts|webm|wmv)$/i;

    // the file of a release to play: the episode asked for (target), else the largest video; null when none.
    // files: [{ path, length, season, episode }] (Lampa's file list, with what Torserver.parse made of each name)
    function file(files, target) {
        var videos = files.filter(function (f) { return VIDEO.test(f.path || ''); });
        if (target) return videos.filter(function (f) { return +f.season === target.season && +f.episode === target.episode; })[0] ||
            videos.filter(function (f) { return has(holds(f), target); })[0] || null;   // the second half of S04E16E17
        return videos.sort(function (a, b) { return (b.length || 0) - (a.length || 0); })[0] || null;
    }

    // the episodes a file holds, by its name: S04E13, S04E16E17, S04E16-E17, S04E16-17, 4x16-17 -> { season, first, last },
    // null when it doesn't say. Not "S04E13-1080p"
    function span(name) {
        var m = /s(\d{1,2})[ ._-]?e(\d{1,3})((?:[ ._]?[-&+]?[ ._]?e\d{1,3}(?!\d))+|-\d{1,3}(?![\dpi]))?/i.exec(name) ||
            /\b(\d{1,2})x(\d{2,3})(?!\d)(-(?:\d{1,2}x)?\d{2,3}(?![\dpi]))?/i.exec(name);
        if (!m) return null;
        var first = +m[2], last = m[3] ? +/\d+$/.exec(m[3])[0] : first;
        // a bare number a few on is an episode, else part of the title
        if (last < first || last - first > 3 && !/e/i.test(m[3])) last = first;
        return { season: +m[1], first: first, last: last };
    }
    // ... of a file of Lampa's list, or an item of the player's: what Lampa read from the name (the progress is saved under
    // that) wins over ours; it reads no episode (0) from S04E16E17
    function holds(f) {
        var s = span((f.path || '').split('/').pop()), season = +f.season || 0, ep = +f.episode || 0;
        if (s && (!ep || s.season === season && s.first === ep)) return s;
        return ep ? { season: season, first: ep, last: ep } : null;
    }
    function has(h, ep) { return !!h && h.season === ep.season && h.first <= ep.episode && ep.episode <= h.last; }

    // What should play after files[at], which Lampa takes from the torrent's files in order of their names: a pack without
    // an episode went on to the one after it (desktop/README.md "The next episode, not the next file"). eps: the show's
    // aired episodes in order. -> null: the file after it, as Lampa does; { move: index }: that file; { missing: { season,
    // episode } }: not among the files. Only when sure: where the names or TMDB's numbers don't say, the files' own order
    // stays
    function following(files, at, eps) {
        var me = files[at] && holds(files[at]), after = files[at + 1];
        if (!me || !me.season || !after || twice(files, at)) return null;
        var i = eps.map(function (e) { return e.season + 'x' + e.episode; }).indexOf(me.season + 'x' + me.last), want = i >= 0 && eps[i + 1];
        if (!want) return null;
        var next = holds(after);
        if (has(next, want)) return null;
        // one number on (a season TMDB counts shorter), or the same episode again (its part 2)
        if (next && next.season === me.season && next.first <= me.last + 1 && next.last >= me.first) return null;
        // the nearest such file further on, else before
        var j = -1;
        files.forEach(function (f, k) { if (k !== at && has(holds(f), want) && (j < 0 || j < at)) j = k; });
        if (j >= 0) return { move: j };
        return next ? { missing: want } : null;
    }
    // a file about twice the size of the torrent's others may hold two episodes and name one ("S04E16.Part.1.and.2")
    function twice(files, at) {
        var sizes = files.map(function (f) { return +f.length || 0; }).filter(Boolean).sort(function (a, b) { return a - b; });
        return sizes.length > 3 && files[at].length > sizes[Math.floor(sizes.length / 2)] * 1.7;
    }

    // a release's average bitrate in Mbit/s
    function bitrate(r, movie, target) { return (r.Size || 0) * 8 / 1e6 / seconds(r.Title || '', movie, target); }

    // ranked() in the audio asked for; anime with none in it: the other audio rather than nothing.
    // -> { audio, groups }
    function best(results, movie, target, audio) {
        var groups = ranked(results, movie, target, audio);
        if (!Object.keys(groups).length && audio) {
            var other = audio === 'ja' ? 'en' : 'ja', alt = ranked(results, movie, target, other);
            if (Object.keys(alt).length) return { audio: other, groups: alt };
        }
        return { audio: audio, groups: groups };
    }

    // ---- the swarm (desktop/swarm.js, server/remux/swarm.js): real seeders and releases seen dead
    function hashOf(r) {
        var h = r.InfoHash || (/btih:([0-9a-f]{40})/i.exec(r.MagnetUri || r.Link || '') || [])[1];
        return h && /^[0-9a-f]{40}$/i.test(h) ? h.toLowerCase() : '';
    }
    // the same release on another indexer: "Spider Man No Way Home 2021 1080p ... WiKi" = "Spider-Man.No.Way.Home.2021.1080p....-WiKi"
    function key(t) { return (t || '').toLowerCase().replace(/^www\.\S+\s+-\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
    function same(a, b) { return !a.size || !b.size || Math.abs(a.size - b.size) / Math.max(a.size, b.size) < 0.02; }

    // A release without a hash (a .torrent link) takes its twin's: the same name and size on an indexer that
    // gives one. Every hash of a name is kept: fakes take a real release's name (Clayface's four 1080p
    // "...-FLUX" on 2026-10-20, three sizes), and the last one alone matched no link of another size.
    // -> { hashes: [every hash to ask the swarm about], twins: { key: [{ hash, size }] } }
    function twins(results) {
        var t = {}, hashes = [];
        results.forEach(function (r) {
            var h = hashOf(r), k = key(r.Title);
            if (!h || hashes.indexOf(h) >= 0) return;
            hashes.push(h);
            (t[k] = t[k] || []).push({ hash: h, size: r.Size });
        });
        return { hashes: hashes, twins: t };
    }
    function twinOf(known, r) {
        var size = { size: r.Size };
        return ((known.twins[key(r.Title)] || []).filter(function (t) { return same(t, size); })[0] || {}).hash || '';
    }

    // swarm: the remux's /gst/swarm answer { seeders: { hash: n | null }, dead: [{ hash, title, size }] }.
    // Leaves out releases nobody seeds (0 on the trackers) or seen dead; the rest get the trackers' count, and
    // a release without a hash its twin's (InfoHash).
    function alive(results, swarm, known) {
        known = known || twins(results);
        var dead = {}, deadKeys = [];
        (swarm.dead || []).forEach(function (d) { dead[d.hash] = true; deadKeys.push({ key: key(d.title), size: d.size }); });
        return results.filter(function (r) {
            var k = key(r.Title), h = hashOf(r) || twinOf(known, r);
            if (h ? dead[h] : deadKeys.some(function (d) { return d.key === k && same(d, { size: r.Size }); })) return false;
            var n = h && swarm.seeders ? swarm.seeders[h] : null;
            if (n === 0) return false;
            if (n != null) r.Seeders = n;
            if (h && !r.InfoHash) r.InfoHash = h;
            return true;
        });
    }

    window.rubyPick = { ranked: ranked, best: best, queries: queries, resolution: resolution, anime: anime, bitrate: bitrate, describe: describe,
        english: english, seasons: seasons, episode: episode, file: file, span: span, holds: holds, following: following, LABEL: LABEL,
        hashOf: hashOf, key: key, twins: twins, alive: alive };
})();
