// The menu of a poster (desktop/README.md, "The menu of a poster"): a held finger or a right click. Lampa's own is
// a side panel named "Action" with ten lists (Bookmarks, Like, Later, statuses with padlocks), and here there is
// one list, My List. So: add to or remove from My List; and on Continue watching, where a click plays, the
// title's page and "Remove from Continue watching" (Lampa's "Browsing history" box did that, unlabelled as such).
// Active only where desktop.js is.
(function () {
    // a film or a series; not a person (their page has no list to be in) nor Lampa's "More" tiles
    function isTitle(d) { return !!(d && d.id && (d.title || d.name) && !d.profile_path && !d.known_for_department && d.gender === undefined); }

    // off the page too: Lampa builds the row again only with the next visit to Home
    function forget(card, item) {
        Lampa.Favorite.remove('history', item);
        var line = card.closest('.items-line');
        card.remove();
        if (line && !line.querySelector('.card')) line.remove();
        Lampa.Noty.show('Removed from Continue watching');
    }

    function open(card, item) {
        var back = Lampa.Controller.enabled().name, mine = rubyMyList.has(item), watching = !!item.ruby_cw;
        var show = !!(item.original_name || item.first_air_date);
        var items = [{ title: mine ? 'Remove from My List' : 'Add to My List', run: function () {
            rubyMyList.toggle(item);
            Lampa.Noty.show(mine ? 'Removed from My List' : 'Added to My List');
        } }];
        if (watching) items.unshift({ title: show ? 'Episodes and details' : 'Details', run: function () { rubyDesktop.openFull(item); } });
        if (watching) items.push({ title: 'Remove from Continue watching', run: function () { forget(card, item); } });
        rubyDesktop.centred();
        Lampa.Select.show({
            title: item.title || item.name,
            items: items,
            onSelect: function (a) { Lampa.Controller.toggle(back); a.run(); },
            onBack: function () { Lampa.Controller.toggle(back); }
        });
    }

    function start() {
        if (!rubyDesktop.active()) return;
        // capture phase, before Lampa's own handler on the card (its hover events don't bubble)
        document.addEventListener('hover:long', function (e) {
            var card = e.target.closest && e.target.closest('.card');
            if (!card || !card.card_data) return;
            e.stopImmediatePropagation();
            if (!isTitle(card.card_data)) return;
            held = finger;
            open(card, card.card_data);
        }, true);
        // the finger that opened the menu: lifting it sends a click to whatever is under it by then, the dark area
        // around the menu (it closed at once) or one of its rows (found 2026-12-26)
        var finger = false, held = false;
        document.addEventListener('touchstart', function () { finger = true; held = false; }, true);
        document.addEventListener('touchcancel', function () { finger = held = false; }, true);
        document.addEventListener('touchend', function (e) {
            if (held && e.cancelable) e.preventDefault();
            finger = held = false;
        }, { capture: true, passive: false });
        // lifting the finger is a tap on the poster too: not while its menu is open
        document.addEventListener('hover:enter', function (e) {
            if (Lampa.Select.opened() && e.target.closest && e.target.closest('.card')) e.stopImmediatePropagation();
        }, true);
    }

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Select || !Lampa.Favorite || !Lampa.Controller || !window.rubyDesktop || !rubyDesktop.centred || !rubyDesktop.openFull || !window.rubyMyList) return;
        clearInterval(t);
        start();
    }, 100);
})();
