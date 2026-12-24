/* global document, fetch, setTimeout, navigator, prompt, setInterval */
const $ = (id) => document.getElementById(id);
const api = async (path, options = {}) => {
  const response = await fetch(`/api/${path}`, { credentials: 'same-origin', ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
};
const toast = (message) => { $('toast').textContent = message; $('toast').classList.remove('hidden'); setTimeout(() => $('toast').classList.add('hidden'), 2800); };
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (value) => value ? new Date(value).toLocaleString() : '—';
function card(item, approved = false) {
  const parts = Array.isArray(item.threadParts) && item.threadParts.length ? item.threadParts : [item.text];
  const content = parts.length > 1 ? `<div class="parts">${parts.map((part, i) => `<div class="part"><small>PART ${i+1}/${parts.length} · ${part.length}/280</small><div class="draft-text">${escapeHtml(part)}</div><button data-copy="${encodeURIComponent(part)}">Copy part</button></div>`).join('')}</div>` : `<p class="draft-text">${escapeHtml(item.text)}</p>`;
  return `<article class="card draft"><div class="meta"><span class="pill">${escapeHtml(item.platform)}</span><b>#${item.id}</b><span>Score ${Number(item.score || 0).toFixed(1)}</span><span>Expires ${fmt(item.expiresAt)}</span><a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener">Source ↗</a></div>${content}<div class="actions">${approved ? `<button data-copy="${encodeURIComponent(parts.join('\n\n'))}">Copy ${parts.length > 1 ? 'thread' : 'post'}</button><button class="success" data-action="queue.published" data-id="${item.id}">✓ Mark published · delete draft</button><button class="danger" data-action="queue.reject" data-id="${item.id}">Cancel · delete</button>` : `<button data-copy="${encodeURIComponent(parts.join('\n\n'))}">Copy ${parts.length > 1 ? 'thread' : 'post'}</button><button data-edit="${item.id}">Edit</button><button class="danger" data-action="queue.reject" data-id="${item.id}">Reject · delete</button><button class="primary" data-action="queue.approve" data-id="${item.id}">Approve</button>`}</div></article>`;
}
async function refresh() {
  const { state } = await api('state');
  $('connection').textContent = '● Connected'; $('connection').style.color = 'var(--green)';
  $('pending-count').textContent = state.queue.pending.length; $('approved-count').textContent = state.queue.approved.length;
  $('pending').innerHTML = state.queue.pending.length ? state.queue.pending.map(x => card(x)).join('') : '<div class="empty">No drafts waiting for approval.</div>';
  $('approved').innerHTML = state.queue.approved.length ? state.queue.approved.map(x => card(x, true)).join('') : '<div class="empty">Nothing approved yet. New drafts will appear here.</div>';
}
async function boot() {
  try { await refresh(); $('login').classList.add('hidden'); $('workspace').classList.remove('hidden'); }
  catch (error) { $('connection').textContent = '● Sign-in required'; $('connection').style.color = 'var(--muted)'; $('workspace').classList.add('hidden'); $('login').classList.remove('hidden'); if (!/unauthorized/i.test(error.message)) $('login-error').textContent = error.message; }
}
$('login-form').addEventListener('submit', async (event) => { event.preventDefault(); $('login-error').textContent = ''; try { await api('login', { method: 'POST', body: JSON.stringify({ token: $('token').value }) }); $('token').value = ''; await boot(); } catch (error) { $('login-error').textContent = error.message; } });
$('logout').addEventListener('click', async () => { await api('logout', { method: 'POST' }); boot(); });
$('refresh').addEventListener('click', () => refresh().catch(error => toast(error.message)));
document.addEventListener('click', async (event) => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.copy) { await navigator.clipboard.writeText(decodeURIComponent(button.dataset.copy)); toast('Copied to clipboard'); return; }
  if (button.dataset.edit) {
    const itemId = Number(button.dataset.edit); const current = button.closest('.draft').querySelector('.draft-text')?.textContent ?? '';
    const edited = prompt('Edit this post (max 280 characters):', current); if (edited === null) return;
    try { const result = await api('action', { method: 'POST', body: JSON.stringify({ action: 'queue.edit', payload: { id: itemId, text: edited } }) }); toast(result.message || 'Saved'); await refresh(); } catch (error) { toast(error.message); } return;
  }
  if (button.dataset.action) {
    button.disabled = true;
    try { const result = await api('action', { method: 'POST', body: JSON.stringify({ action: button.dataset.action, payload: { id: Number(button.dataset.id) } }) }); toast(result.message || 'Updated'); await refresh(); }
    catch (error) { toast(error.message); button.disabled = false; }
  }
});
boot(); setInterval(() => { if (!document.hidden && !$('workspace').classList.contains('hidden')) refresh().catch(() => {}); }, 20000);