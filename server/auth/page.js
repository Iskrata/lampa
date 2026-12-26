// The sign-in pages (README.md): one password field, or a QR code on a TV, and the phone's question about that TV.
// In the desktop look (desktop/desktop.js palette, the red wordmark of desktop/nav.js). No script; the CSP allows only
// their own inline style and this site's icons and manifest (which the web server hands out without a session), and the
// forms post to this origin.
'use strict';

const RED = '#e50914';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const CSS = `
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{background:#000;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","SF Pro Text","Helvetica Neue",Helvetica,Arial,sans-serif;
  -webkit-font-smoothing:antialiased;display:flex;align-items:center;justify-content:center;padding:16px;
  background-image:radial-gradient(ellipse at 50% -10%,rgba(229,9,20,.28),transparent 60%)}
main{width:100%;max-width:380px}
h1{margin:0 0 .9em;text-align:center;font-weight:900;font-size:64px;letter-spacing:-.03em;line-height:1;color:${RED};text-transform:uppercase;transform:scaleY(1.12)}
form{background:rgba(28,28,30,.82);border-radius:18px;padding:28px 24px 24px;box-shadow:0 24px 60px rgba(0,0,0,.6)}
label{display:block;font-size:14px;color:rgba(235,235,245,.6);margin:0 0 8px}
input[type=password]{width:100%;font:inherit;font-size:18px;color:#fff;background:rgba(118,118,128,.24);border:2px solid transparent;border-radius:12px;padding:14px 16px;outline:none}
input[type=password]:focus{border-color:rgba(255,255,255,.55)}
button{width:100%;margin-top:18px;font:inherit;font-size:17px;font-weight:600;color:#fff;background:${RED};border:0;border-radius:12px;padding:14px;cursor:pointer}
button:hover,button:focus{background:#f6121d;outline:none;box-shadow:0 0 0 3px rgba(255,255,255,.35)}
button:disabled{background:rgba(118,118,128,.4);color:rgba(235,235,245,.6);cursor:default;box-shadow:none}
.msg{margin:0 0 16px;padding:12px 14px;border-radius:12px;font-size:15px;line-height:1.35;background:rgba(229,9,20,.16);color:#ff8a90}
.hint{margin:18px 0 0;text-align:center;font-size:13px;color:rgba(235,235,245,.3)}
.hint a,.quiet{color:rgba(235,235,245,.6)}
.u{position:absolute;left:-10000px;width:1px;height:1px;opacity:0}
.card{background:rgba(28,28,30,.82);border-radius:18px;padding:28px 24px 24px;box-shadow:0 24px 60px rgba(0,0,0,.6);text-align:center}
.card form{background:none;padding:0;box-shadow:none}
h2{margin:0;font-size:24px;line-height:1.2;letter-spacing:-.01em}
.card p{margin:10px 0 0;font-size:16px;line-height:1.4;color:rgba(235,235,245,.7)}
.card .number{font-size:56px;font-weight:700;letter-spacing:.08em;line-height:1;color:#fff;margin:22px 0 18px .08em}
.quiet{display:block;margin-top:18px;font-size:16px}
a.btn{display:block;margin-top:18px;font-size:17px;font-weight:600;color:#fff;background:${RED};border-radius:12px;padding:14px;text-decoration:none}
a:focus{outline:3px solid rgba(255,255,255,.6);outline-offset:4px;border-radius:6px}
`;
// a TV is read from the sofa: everything in em of the screen's width
const TV_CSS = `
body{font-size:2vw}
main{display:flex;align-items:center;justify-content:center;max-width:none}
.qr{flex:none;width:21em;height:21em;background:#fff;border-radius:1em;overflow:hidden;display:flex;align-items:center;justify-content:center;text-align:center}
.qr svg{display:block;width:100%;height:100%}
.qr p{margin:0;padding:1em;color:#000;font-size:1.3em;font-weight:600;line-height:1.3}
.how{margin-left:3em;width:19em}
h1{text-align:left;font-size:2.6em;margin:0 0 .5em}
h2{font-size:1.4em}
ol{margin:.9em 0 0;padding:0 0 0 1.3em;color:rgba(235,235,245,.8);line-height:1.4}
li{margin:0 0 .6em}
b{color:#fff;font-size:1.25em;letter-spacing:.06em}
.quiet{display:inline-block;margin-top:.8em;font-size:.85em}
a.btn{display:inline-block;margin-top:1.2em;padding:.7em 1.4em;font-size:1em;border-radius:.6em}
@media (max-aspect-ratio:1/1){body{font-size:4vw}main{display:block}.qr{margin:0 auto 1.5em;width:18em;height:18em}.how{margin:0 auto}}
`;

// o: brand, nonce, tv (a TV's size), refresh (where the page goes by itself, a second after it is drawn)
function shell(o, body) {
    const brand = esc(o.brand);
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#000000">${o.refresh ? `
<meta http-equiv="refresh" content="1;url=${esc(o.refresh)}">` : ''}
<title>${brand}</title>
<link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32x32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png">
<link rel="manifest" href="/icons/site.webmanifest">
<style nonce="${o.nonce}">${CSS}${o.tv ? TV_CSS : ''}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

// msg: shown above the field; closed: no field (banned or the login closed for a while); qrUrl: the page with the code
function page(o) {
    const field = o.closed ? '' : `
      <label for="pw">Password</label>
      <input class="u" type="text" name="username" autocomplete="username" value="${esc(o.brand).toLowerCase()}" tabindex="-1" aria-hidden="true">
      <input id="pw" type="password" name="password" autocomplete="current-password" autofocus required>`;
    return shell(o, `  <h1>${esc(o.brand)}</h1>
  <form method="post" action="/auth/login">
    ${o.msg ? `<p class="msg" role="alert">${esc(o.msg)}</p>` : ''}
    <input type="hidden" name="next" value="${esc(o.next)}">${field}
    <button type="submit"${o.closed ? ' disabled' : ''}>Sign in</button>
  </form>
  <p class="hint">${o.qrUrl ? `On a TV? <a href="${esc(o.qrUrl)}">Sign in with your phone</a>` : 'You stay signed in on this device.'}</p>`);
}

// the TV's side. qr: the code's SVG, or nothing once it has expired; number: the same one the phone shows
function tvPage(o) {
    const brand = esc(o.brand), password = `<a class="quiet" href="${esc(o.passwordUrl)}">Type the password instead</a>`;
    return shell(Object.assign({ tv: true }, o), `  <div class="qr">${o.qr || '<p>This code has expired</p>'}</div>
  <div class="how">
    <h1>${brand}</h1>
    <h2>Sign in with your phone</h2>
    ${o.qr ? `<ol>
      <li>Take a phone that is signed in to ${brand}.</li>
      <li>Point its camera at the code and open the link.</li>
      <li>If the phone shows <b>${esc(o.number)}</b>, tap Sign in the TV.</li>
    </ol>
    ${password}` : `<a class="btn" href="${esc(o.newUrl)}" autofocus>Show a new code</a><br>
    ${password}`}
  </div>`);
}

// the phone's side: the question
function confirmPage(o) {
    return shell(o, `  <h1>${esc(o.brand)}</h1>
  <div class="card">
    <h2>Sign in this TV?</h2>
    <p class="number">${esc(o.number)}</p>
    <p>Only if the TV in front of you shows this number.</p>
    <p>${esc(o.device)}</p>
    <form method="post" action="/auth/tv/ok">
      <input type="hidden" name="c" value="${esc(o.code)}">
      <button type="submit">Sign in the TV</button>
    </form>
    <a class="quiet" href="/">Cancel</a>
  </div>`);
}

function notePage(o) {
    return shell(o, `  <h1>${esc(o.brand)}</h1>
  <div class="card">
    <h2>${esc(o.title)}</h2>
    <p>${esc(o.text)}</p>
    <a class="btn" href="/">Open ${esc(o.brand)}</a>
  </div>`);
}

module.exports = { page, tvPage, confirmPage, notePage };
