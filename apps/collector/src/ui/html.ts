export const esc = (s: unknown): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Only http(s) links are ever rendered as clickable. */
export const safeHref = (u: string): string => (/^https?:\/\//i.test(u) ? esc(u) : '#');

const CSS = `
:root{color-scheme:light dark;--bg:#f6f7f9;--fg:#15181d;--card:#fff;--line:#dde1e7;--mut:#667085;--acc:#2563eb;--ok:#15803d;--bad:#b42318}
@media(prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#e8eaee;--card:#171a21;--line:#2a2f3a;--mut:#98a2b3;--acc:#6ea0ff;--ok:#4ade80;--bad:#f97066}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
header{background:var(--card);border-bottom:1px solid var(--line);padding:10px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
header b{margin-right:8px}nav a{color:var(--mut);text-decoration:none;padding:4px 8px;border-radius:6px}nav a.on,nav a:hover{color:var(--fg);background:var(--bg)}
main{max-width:860px;margin:20px auto;padding:0 16px}h1{font-size:20px;margin:0 0 12px}h2{font-size:16px;margin:24px 0 8px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:10px 0}
.meta{color:var(--mut);font-size:13px;margin-bottom:6px}.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
textarea,input[type=text],input[type=number],input[type=password],select{width:100%;padding:7px 9px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit}
textarea{min-height:110px;font-family:ui-monospace,monospace;font-size:13px}.small{width:110px}
button{padding:6px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--fg);cursor:pointer;font:inherit}
button.ok{background:var(--ok);color:#fff;border-color:var(--ok)}button.bad{color:var(--bad)}button.acc{background:var(--acc);color:#fff;border-color:var(--acc)}
.msg{padding:8px 12px;border-radius:8px;margin-bottom:12px;background:#e0ecff;color:#0b3a8a}.err{background:#fee4e2;color:#7a1810}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;border:1px solid var(--line);font-size:12px;color:var(--mut)}
.pill.on{color:var(--ok);border-color:var(--ok)}.pill.off{color:var(--bad);border-color:var(--bad)}
label{display:block;font-size:13px;color:var(--mut);margin:8px 0 3px}label.inl{display:inline-flex;gap:6px;align-items:center;color:var(--fg)}
pre{white-space:pre-wrap;background:var(--bg);padding:8px;border-radius:8px;font-size:12px;max-height:260px;overflow:auto}
.draft{white-space:pre-wrap;word-break:break-word}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media(max-width:600px){.grid{grid-template-columns:1fr}}
`;

const NAV: [string, string][] = [
  ['/queue', 'Queue'],
  ['/add', 'Add a tweet'],
  ['/sources', 'Sources'],
  ['/settings', 'Settings'],
  ['/style', 'Style'],
  ['/controls', 'Controls'],
];

export function page(title: string, active: string, body: string, flash?: { msg?: string | null; err?: string | null }): string {
  const banner = [flash?.msg ? `<div class="msg">${esc(flash.msg)}</div>` : '', flash?.err ? `<div class="msg err">${esc(flash.err)}</div>` : ''].join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · x-auto</title><style>${CSS}</style></head><body>
<header><b>x-auto</b><nav>${NAV.map(([h, t]) => `<a href="${h}"${h === active ? ' class="on"' : ''}>${t}</a>`).join('')}</nav><span class="pill" style="margin-left:auto">nothing posts without your approval</span></header>
<main>${banner}<h1>${esc(title)}</h1>${body}</main></body></html>`;
}

export function loginPage(err?: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>x-auto login</title><style>${CSS}</style></head><body><main style="max-width:380px">
<h1>x-auto</h1>${err ? `<div class="msg err">${esc(err)}</div>` : ''}<form method="post" action="/login" class="card"><label>Access token (UI_TOKEN from your .env)</label><input type="password" name="token" autofocus required><div class="row"><button class="acc">Sign in</button></div></form></main></body></html>`;
}
