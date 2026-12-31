// Settings for everyone (desktop/README.md, "Settings"): a short list in the middle of the screen with what a
// viewer may want to change, and "Advanced settings" (Lampa's whole control panel: Parser, TorrServer,
// Extensions, "Desktop look"…) behind a PIN. Simplicity review 2026-10-20: Lampa's 13 technical sections were
// one click from the profile menu, with the Jackett key in plain text, and two switches in them turn the
// friendly app off. The PIN guards against accidents, not people: a host sets it with window.lampa_admin_pin
// (as lampa_brand, before the scripts run); without one, the first person to open Advanced on a device
// chooses it (kept in that browser). rubySettings.open(). Active only where desktop.js is.
(function () {
    var PIN = 'ruby_admin_pin';
    var SUBS = { off: 'Off', en: 'English', bg: 'Bulgarian', ru: 'Russian', it: 'Italian' };
    var LANGS = { en: 'English', bg: 'Български (Bulgarian)' };
    var ANIME = { en: 'English dub', ja: 'Japanese with English subtitles' };

    // one line per setting: its name, and at the right a switch or what's chosen
    var CSS = [
        '.selectbox-item.ruby-set{display:flex;align-items:center;justify-content:space-between;gap:1.5em}',
        '.ruby-set .selectbox-item__title{min-width:0}',
        '.ruby-set__value{flex:0 1 auto;display:flex;align-items:center;gap:.35em;font-size:1.15em;line-height:1.3;text-align:right;color:rgba(235,235,245,.6)}',
        '.ruby-set__value .ruby-icon{transform:rotate(180deg);font-size:.95em;opacity:.7}',
        '.ruby-switch{flex:none;position:relative;width:3.4em;height:2em;border-radius:1em;background:rgba(255,255,255,.22);transition:background .2s}',
        '.ruby-switch::after{content:"";position:absolute;top:.2em;left:.2em;width:1.6em;height:1.6em;border-radius:50%;background:#fff;transition:transform .2s}',
        '.ruby-switch.on{background:#e50914}.ruby-switch.on::after{transform:translateX(1.4em)}'
    ].join('\n');

    function local(k, v) {
        try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; }
    }

    var from = 'content';   // who had the keys before Settings opened

    // The list stays open while things are switched, and comes back to the row a choice was made in (at): it used to
    // close and start from the top after every change. A row has: on (a switch) or value (what's chosen), and run;
    // leave: it opens something else, so the list closes first.
    function open(at) {
        var now = Lampa.Controller.enabled().name;
        if (now !== 'select') from = now;
        var subs = Lampa.Storage.field('subtitles_start') ? Lampa.Storage.field('subtitles_lang') || 'en' : 'off';
        var lang = Lampa.Storage.get('ruby_language', 'en') === 'bg' ? 'bg' : 'en';
        var anime = Lampa.Storage.get('ruby_anime_audio', 'en') === 'ja' ? 'ja' : 'en';
        var trakt = rubyTrakt.connected();
        var items = [
            choice('Subtitles', SUBS, subs, SUBS[subs] || subs, function (v) {
                Lampa.Storage.set('subtitles_start', v !== 'off');
                if (v !== 'off') Lampa.Storage.set('subtitles_lang', v);
            }),
            choice('Anime audio', ANIME, anime, anime === 'ja' ? 'Japanese' : 'English dub', function (v) { Lampa.Storage.set('ruby_anime_audio', v); }),
            // this profile's language: Lampa's menus and the titles and descriptions (profiles.js sets it at the
            // page's start, so the page reloads; the change goes to the server as it closes)
            choice('Language', LANGS, lang, lang === 'bg' ? 'Български' : 'English', function (v) {
                if (v === lang) return;
                Lampa.Storage.set('ruby_language', v);
                setTimeout(function () { location.reload(); }, 300);
            }),
            stored('Play the next episode automatically', 'playlist_next'),
            stored('Trailers', 'ruby_hero_trailers'),
            stored('Trailer sound', 'ruby_trailer_sound'),
            window.rubyAirHdr && rubyAirHdr.offered() ? toggle('Subtitles on the TV for 4K HDR (test)', rubyAirHdr.on(), function (v) { rubyAirHdr.on(v); }) : null,
            trakt ? { title: 'Trakt', value: 'Connected' } : { title: 'Trakt', value: 'Not connected', arrow: true, leave: true, run: function () { rubyTrakt.connect(); } },
            { title: 'Manage profiles', value: '', arrow: true, leave: true, run: function () { rubyProfiles.manage(); } },
            { title: 'Advanced settings', value: 'Needs the PIN', arrow: true, leave: true, run: advanced }
        ].filter(Boolean);
        if (items[at]) items[at].selected = true;   // Lampa puts the focus there, and scrolls to it

        function toggle(title, on, set) {
            var item = { title: title, on: on, run: function (row) {
                item.on = !item.on;
                set(item.on);
                row.find('.ruby-switch').toggleClass('on', item.on);
            } };
            return item;
        }
        function stored(title, key) {
            var v = Lampa.Storage.field(key);
            // as text, like Lampa's own settings: a false itself reads back as "not set", so the default, until the page is
            // loaded again. Trailers and the next episode, on by default, couldn't be turned off (found 2026-12-26)
            return toggle(title, v !== false && v !== 'false', function (on) { Lampa.Storage.set(key, on + ''); });
        }
        function choice(title, names, chosen, value, set) {
            var item = { title: title, value: value, arrow: true, run: function () {
                var again = function () { open(items.indexOf(item)); };
                rubyDesktop.centred();
                Lampa.Select.show({
                    title: title,
                    items: Object.keys(names).map(function (k) { return { title: names[k], value: k, selected: k === chosen }; }),
                    onSelect: function (a) { set(a.value); again(); },
                    onBack: again
                });
            } };
            return item;
        }

        rubyDesktop.centred();
        Lampa.Select.show({
            title: 'Settings',
            items: items,
            nohide: true,
            nomark: true,
            onDraw: function (row, a) {
                row.addClass('ruby-set');
                if (a.on !== undefined) return row.append('<div class="ruby-switch' + (a.on ? ' on' : '') + '"></div>');
                var value = $('<div class="ruby-set__value"></div>').text(a.value);
                if (a.arrow) value.append(rubyIcons.svg('back'));
                row.append(value);
            },
            onSelect: function (a, row) {
                if (!a.run) return;
                if (a.leave) Lampa.Select.close();
                a.run(row);
            },
            onBack: function () { Lampa.Controller.toggle(from); }
        });
    }

    // Lampa's own settings once the PIN is right; the first time on a device without a host PIN, it's chosen
    function advanced() {
        var pin = window.lampa_admin_pin || local(PIN);
        var ask = function (title, done) {
            // the system keyboard where there is one (Lampa's own on-screen pad took one typed digit of four)
            Lampa.Input.edit({ free: true, title: title, nosave: true, value: '', password: true }, function (v) {
                Lampa.Controller.toggle('content');
                done((v || '').trim());
            });
            // a phone's number pad, not its letters
            var field = document.querySelector('.settings-input--free .simple-keyboard-input');
            if (field && !/\D/.test(pin || '')) field.setAttribute('inputmode', 'numeric');
        };
        if (!pin) return ask('Choose a PIN for Advanced settings', function (v) {
            if (v.length < 4) return Lampa.Noty.show('Use at least 4 digits');
            local(PIN, v);
            lampaSettings();
        });
        ask('PIN for Advanced settings', function (v) {
            if (v === String(pin)) lampaSettings();
            else if (v) Lampa.Noty.show('Wrong PIN');
        });
    }
    function lampaSettings() {
        var el = document.querySelector('.head__actions .open--settings');
        if (el) $(el).trigger('hover:enter');
    }

    var t = setInterval(function () {
        if (!window.Lampa || !Lampa.Select || !Lampa.Input || !Lampa.Storage || !window.rubyDesktop || !rubyDesktop.centred || !window.rubyTrakt || !window.rubyProfiles || !window.rubyIcons) return;
        clearInterval(t);
        var st = document.createElement('style');
        st.id = 'ruby-settings';
        st.textContent = CSS;
        document.head.appendChild(st);
        // no arguments from a caller's event: open(at) is for coming back from a choice
        window.rubySettings = { open: function () { open(); } };
    }, 100);
})();
