/* global document, fetch, setTimeout, navigator, prompt, setInterval */
const $ = (id) => document.getElementById(id);
const buttonBase =
  'inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50';
const buttonNeutral = `${buttonBase} border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50`;
const buttonPrimary = `${buttonBase} border-zinc-950 bg-zinc-950 text-white hover:bg-zinc-800`;
const buttonDanger = `${buttonBase} border-rose-200 bg-white text-rose-700 hover:bg-rose-50`;
const buttonSuccess = `${buttonBase} border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`;

const api = async (path, options = {}) => {
  const response = await fetch(`/api/${path}`, {
    credentials: 'same-origin',
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
};

const toast = (message) => {
  $('toast').textContent = message;
  $('toast').classList.remove('hidden');
  setTimeout(() => $('toast').classList.add('hidden'), 2800);
};

const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c],
  );

const fmt = (value) => (value ? new Date(value).toLocaleString() : '—');

function setConnection(connected) {
  $('connection').textContent = connected ? 'Connected' : 'Sign-in required';
  $('connection-dot').className = connected
    ? 'h-2 w-2 rounded-full bg-emerald-600'
    : 'h-2 w-2 rounded-full bg-zinc-300';
}

function card(item, approved = false) {
  const parts =
    Array.isArray(item.threadParts) && item.threadParts.length ? item.threadParts : [item.text];
  const content =
    parts.length > 1
      ? `<div class="mb-4 grid gap-2">${parts
          .map(
            (part, i) => `
        <div class="rounded-lg border border-zinc-200 bg-stone-50 p-4">
          <div class="mb-2 flex items-center justify-between gap-3 text-xs text-zinc-500">
            <span>Part ${i + 1} of ${parts.length}</span><span>${part.length}/280</span>
          </div>
          <div class="draft-text whitespace-pre-wrap break-words text-sm leading-6 text-zinc-800">${escapeHtml(part)}</div>
          <button class="${buttonNeutral} mt-3" data-copy="${encodeURIComponent(part)}">Copy part</button>
        </div>`,
          )
          .join('')}</div>`
      : `<p class="draft-text mb-4 whitespace-pre-wrap break-words text-sm leading-7 text-zinc-800">${escapeHtml(item.text)}</p>`;

  const copyButton = `<button class="${buttonNeutral}" data-copy="${encodeURIComponent(parts.join('\\n\\n'))}">Copy ${parts.length > 1 ? 'thread' : 'post'}</button>`;
  const actions = approved
    ? `${copyButton}<button class="${buttonSuccess}" data-action="queue.published" data-id="${item.id}">Mark published</button><button class="${buttonDanger}" data-action="queue.reject" data-id="${item.id}">Cancel draft</button>`
    : `${copyButton}<button class="${buttonNeutral}" data-edit="${item.id}">Edit</button><button class="${buttonDanger}" data-action="queue.reject" data-id="${item.id}">Reject</button><button class="${buttonPrimary}" data-action="queue.approve" data-id="${item.id}">Approve</button>`;

  return `
    <article class="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
      <div class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-500">
        <span class="rounded-md bg-zinc-100 px-2 py-1 font-medium text-zinc-700">${escapeHtml(item.platform)}</span>
        <span class="font-medium text-zinc-700">#${item.id}</span>
        <span>Score ${Number(item.score || 0).toFixed(1)}</span>
        <span>Expires ${fmt(item.expiresAt)}</span>
        <a class="underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener">Source</a>
      </div>
      ${content}
      <div class="flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-4">${actions}</div>
    </article>`;
}

async function refresh() {
  const { state } = await api('state');
  setConnection(true);
  $('pending-count').textContent = state.queue.pending.length;
  $('approved-count').textContent = state.queue.approved.length;
  $('pending').innerHTML = state.queue.pending.length
    ? state.queue.pending.map((item) => card(item)).join('')
    : '<div class="rounded-xl border border-dashed border-zinc-300 px-5 py-10 text-center text-sm text-zinc-500">No drafts waiting for approval.</div>';
  $('approved').innerHTML = state.queue.approved.length
    ? state.queue.approved.map((item) => card(item, true)).join('')
    : '<div class="rounded-xl border border-dashed border-zinc-300 px-5 py-10 text-center text-sm text-zinc-500">Nothing approved yet. New drafts will appear here.</div>';
}

async function boot() {
  try {
    await refresh();
    $('login').classList.add('hidden');
    $('workspace').classList.remove('hidden');
  } catch (error) {
    setConnection(false);
    $('workspace').classList.add('hidden');
    $('login').classList.remove('hidden');
    if (!/unauthorized/i.test(error.message)) $('login-error').textContent = error.message;
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('login-error').textContent = '';
  try {
    await api('login', { method: 'POST', body: JSON.stringify({ token: $('token').value }) });
    $('token').value = '';
    await boot();
  } catch (error) {
    $('login-error').textContent = error.message;
  }
});

$('logout').addEventListener('click', async () => {
  await api('logout', { method: 'POST' });
  boot();
});

$('refresh').addEventListener('click', () => refresh().catch((error) => toast(error.message)));

$('trigger-collector').addEventListener('click', async () => {
  const button = $('trigger-collector');
  const status = $('collector-status');
  button.disabled = true;
  button.textContent = 'Starting…';
  status.textContent = 'Requesting a new collection run from GitHub Actions…';
  try {
    const result = await api('collector/trigger', { method: 'POST', body: '{}' });
    status.textContent =
      result.message || 'Collection workflow queued. Drafts will appear here when ready.';
    toast('Collection workflow started');
  } catch (error) {
    status.textContent = error.message;
    toast(error.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Fetch new drafts';
  }
});

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;

  if (button.dataset.copy) {
    await navigator.clipboard.writeText(decodeURIComponent(button.dataset.copy));
    toast('Copied to clipboard');
    return;
  }

  if (button.dataset.edit) {
    const itemId = Number(button.dataset.edit);
    const current = button.closest('article').querySelector('.draft-text')?.textContent ?? '';
    const edited = prompt('Edit this post (max 280 characters):', current);
    if (edited === null) return;

    try {
      const result = await api('action', {
        method: 'POST',
        body: JSON.stringify({ action: 'queue.edit', payload: { id: itemId, text: edited } }),
      });
      toast(result.message || 'Saved');
      await refresh();
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  if (button.dataset.action) {
    button.disabled = true;
    try {
      const result = await api('action', {
        method: 'POST',
        body: JSON.stringify({
          action: button.dataset.action,
          payload: { id: Number(button.dataset.id) },
        }),
      });
      toast(result.message || 'Updated');
      await refresh();
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  }
});

boot();
setInterval(() => {
  if (!document.hidden && !$('workspace').classList.contains('hidden')) refresh().catch(() => {});
}, 20000);
