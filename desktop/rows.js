// Home and the category pages' rows (desktop/README.md, "Rows"), simplicity review 2026-10-20:
//   * plain names: "Watching now" was films in cinemas (it read like your own progress), "Watch in cinemas"
//     was upcoming films, "Today in trend", "Continue browsing" next to Continue watching (continue.js)…
//   * each title in one row only: "Hope" was in four rows of Home. A row loses the titles another row on the
//     page already had, but never goes under MIN (they move to its end then), so no row disappears or thins
//     out (the user wanted no fewer rows).
//   * "In cinemas now" is films that came out in the last weeks: Lampa asks TMDB for something else (cinemas())
//   * our suggestion rows (suggest.js, providers.js) between the personal ones and Lampa's own, in a fixed order
// Active only where desktop.js is.
(function () {
    var MIN = 8, CINEMA_DAYS = 105;
    var NAMES = {
        title_now_watch: 'In cinemas now',
        title_trend_day: 'Trending today',
        title_trend_week: 'Trending this week',
        title_upcoming: 'Coming soon',
        title_popular_tv: 'Popular shows',
        title_top_movie: 'Top-rated films',
        title_top_tv: 'Top-rated shows',
        title_continue: 'Recently viewed',
        title_recomend_watch: 'Recommended for you',
        title_hight_voite: 'Highly rated',
        title_last_year: 'Last year\'s best',
        filter_keyword_disaster: 'Disaster'
    };

    function idOf(item) { return item && item.id ? (item.original_name || item.first_air_date ? 'tv' : 'm') + item.id : null; }

    // A page's rows load in parallel (Lampa hands their loaders to ContentRows.call, app.min.js main/category),
    // so each row's data is filtered as it arrives, before any card is drawn: titles another row already had go,
    // or, when that would leave fewer than MIN, move to the end of the row.
    function dedupe(json, have) {
        var res = json && json.results;
        if (!res || !res.length || res[0].ruby_cw) return;   // Continue watching may repeat what's below it
        // ruby_keep: complete as it is (a Top 10 without its number 2 is wrong), but its titles count for the others
        if (json.ruby_keep) return mark(res, have);
        var fresh = [], again = [];
        res.forEach(function (r) { (have[idOf(r)] ? again : fresh).push(r); });
        json.results = fresh.length >= MIN ? fresh : fresh.concat(again);
        mark(res, have);
    }
    function mark(res, have) { res.forEach(function (r) { var k = idOf(r); if (k) have[k] = true; }); }
    function wrap(parts, have) {
        parts.forEach(function (part, i) {
            if (typeof part !== 'function' || part._ruby) return;
            parts[i] = function (call) { return part(function (json) { dedupe(json, have); return call.apply(this, arguments); }); };
            parts[i]._ruby = true;
        });
    }

    // Rows register with a place counted from the top (ContentRows' index), but which personal rows are above differs
    // from profile to profile. So the loaders with a ruby_order go right above `first`, Lampa's own first row.
    function place(parts, first) {
        var ours = parts.filter(function (p) { return p && p.ruby_order; }).sort(function (a, b) { return a.ruby_order - b.ruby_order; });
        ours.forEach(function (p) { parts.splice(parts.indexOf(p), 1); });
        // "Trending today" is the Top 10's list with films only: one of the two, found by the address it asks for
        if (ours.some(function (p) { return p.ruby_order === 1; })) parts.forEach(function (p, i) {
            if (typeof p === 'function' && String(p).indexOf('trending/movie/day') >= 0) parts.splice(i, 1);
        });
        parts.splice.apply(parts, [Math.max(0, parts.indexOf(first)), 0].concat(ours));
    }

    // "In cinemas now": the category pages ask for discover/movie?with_release_type=1, which without a region is every
    // film by popularity (2026-12-25, Movies: Home Alone of 1990, Avengers: Secret Wars of 2027), and Home for
    // movie/now_playing, which counts re-releases (Dune: Part Two of 2024). Both get the films of the last 15 weeks.
    function cinemas(parts, params) {
        parts.forEach(function (p, i) {
            if (typeof p !== 'function' || !/with_release_type=1\b|'movie\/now_playing'/.test(String(p)) || params.url && params.url !== 'movie') return;
            var day = function (ago) { return new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10); };
            var path = 'discover/movie?sort_by=popularity.desc&primary_release_date.gte=' + day(CINEMA_DAYS) + '&primary_release_date.lte=' + day(0);
            parts[i] = function (call) {
                Lampa.Api.sources.tmdb.get(path, params, function (json) { json.title = Lampa.Lang.translate('title_now_watch'); call(json); }, call, { life: 60 * 24 });
            };
        });
    }

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Lang || !Lampa.Listener || !Lampa.ContentRows || !window.rubyDesktop || !rubyDesktop.active) return;
        clearInterval(t);
        if (!rubyDesktop.active()) return;
        var add = {};
        Object.keys(NAMES).forEach(function (k) { add[k] = { en: NAMES[k] }; });
        Lampa.Lang.add(add);
        var call = Lampa.ContentRows.call;
        Lampa.ContentRows.call = function (screen, params, parts) {
            if ((screen === 'main' || screen === 'category') && Array.isArray(parts)) cinemas(parts, params || {});
            var first = Array.isArray(parts) && parts[0], out = call.apply(this, arguments);
            if (screen === 'main' && first) place(parts, first);
            if ((screen === 'main' || screen === 'category') && Array.isArray(parts)) {
                var have = {};
                wrap(parts, have);
                // the genre / keyword / people rows Lampa adds to the list right after this; they load on scroll
                setTimeout(function () { wrap(parts, have); }, 0);
            }
            return out;
        };
    }, 100);
})();
