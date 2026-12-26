// Agy Design Studio Host Shell UI
// Lightweight local host page that either guides Open Artifacts runtime setup
// or embeds Open Artifacts's native Library & Shell via @openartifactsai/harness-kit/embed.
import { getShellDict, normalizeShellLocale } from './gallery-locales.mjs';
import { SKILLS } from './skills-meta.mjs';

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeJsonScript(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function renderShellHtml(options = {}) {
  const scheme = options.scheme === 'light' ? 'light' : 'dark';
  const locale = normalizeShellLocale(options.locale || 'zh-CN');
  const dict = getShellDict(locale);
  const manifestVersion = String(options.manifestVersion || '0.37.1');
  const workspaceRoot = String(options.workspaceRoot || '');
  const initialView = options.view === 'templates' ? 'templates' : 'library';
  const initialType = String(options.type || '');

  const boot = {
    scheme,
    locale,
    dict,
    manifestVersion,
    workspaceRoot,
    initialView,
    initialType,
    types: SKILLS.map((s) => ({
      id: s.id,
      label: (dict.types && dict.types[s.id]) || s.nameEn,
      exports: s.exports
    }))
  };

  return `<!doctype html>
<html lang="${escHtml(locale)}" data-scheme="${escHtml(scheme)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escHtml(dict.title)}</title>
<style>
  :root {
    --bg: #101010;
    --card: #191919;
    --subtle: rgba(255, 255, 255, 0.05);
    --border: rgba(255, 255, 255, 0.11);
    --text: #e4e4e7;
    --muted: #a1a1aa;
    --primary-bg: #e4e4e7;
    --primary-fg: #101010;
    --danger: #f87171;
  }
  [data-scheme="light"] {
    --bg: #f6f6f7;
    --card: #ffffff;
    --subtle: rgba(0, 0, 0, 0.04);
    --border: rgba(0, 0, 0, 0.10);
    --text: #18181b;
    --muted: #52525b;
    --primary-bg: #18181b;
    --primary-fg: #ffffff;
    --danger: #dc2626;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--text);
    font: 13px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  }
  #app {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }
  .legacy-strip {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: var(--card);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    flex-shrink: 0;
  }
  .legacy-strip.visible { display: flex; }
  .legacy-list {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .btn {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--subtle);
    color: var(--text);
    border-radius: 7px;
    padding: 6px 12px;
    font: 500 12.5px/1.2 inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .btn:hover:not(:disabled) { border-color: var(--muted); }
  .btn:disabled { opacity: 0.55; cursor: default; }
  .btn-primary {
    background: var(--primary-bg);
    color: var(--primary-fg);
    border-color: transparent;
  }
  .btn-sm { padding: 3px 8px; font-size: 11.5px; }
  #embed-host {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    display: none;
  }
  #embed-host.active { display: block; }
  #oa-frame {
    width: 100%;
    height: 100%;
    border: 0;
    display: block;
    background: var(--bg);
  }
  #setup-view {
    flex: 1 1 auto;
    overflow: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px 16px;
  }
  #setup-view.hidden { display: none; }
  .setup-card {
    width: min(520px, 100%);
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 22px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .setup-eyebrow {
    font-size: 11.5px;
    color: var(--muted);
    letter-spacing: 0.02em;
  }
  .setup-title {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
  }
  .setup-desc {
    margin: 0;
    color: var(--muted);
    font-size: 12.5px;
  }
  .type-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .type-pill {
    padding: 4px 9px;
    border-radius: 999px;
    background: var(--subtle);
    border: 1px solid var(--border);
    font-size: 11.5px;
    color: var(--text);
  }
  .progress-wrap {
    display: none;
    flex-direction: column;
    gap: 6px;
  }
  .progress-wrap.visible { display: flex; }
  .progress-track {
    height: 6px;
    border-radius: 999px;
    background: var(--subtle);
    overflow: hidden;
  }
  .progress-bar {
    height: 100%;
    width: 0%;
    background: var(--primary-bg);
    transition: width 160ms ease;
  }
  .status-text {
    font-size: 12px;
    color: var(--muted);
    word-break: break-word;
  }
  .status-text.error { color: var(--danger); }
  .setup-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  details.offline-box {
    border-top: 1px solid var(--border);
    padding-top: 10px;
    font-size: 12px;
    color: var(--muted);
  }
  details.offline-box summary {
    cursor: pointer;
    user-select: none;
  }
  .offline-row {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  .offline-input {
    flex: 1 1 auto;
    min-width: 0;
    background: var(--subtle);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 6px 9px;
    font: 12px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .toast {
    position: fixed;
    bottom: 14px;
    right: 14px;
    background: var(--card);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 7px 12px;
    font-size: 12px;
    display: none;
    z-index: 20;
  }
  .toast.visible { display: block; }
</style>
</head>
<body>
<div id="app">
  <div id="legacy-strip" class="legacy-strip" role="region">
    <div id="legacy-list" class="legacy-list"></div>
    <button id="legacy-dismiss" type="button" class="btn btn-sm" aria-label="Close">×</button>
  </div>
  <div id="embed-host">
    <iframe id="oa-frame" title="${escHtml(dict.title)}" allow="clipboard-read; clipboard-write"></iframe>
  </div>
  <main id="setup-view">
    <section class="setup-card" aria-labelledby="setup-heading">
      <div class="setup-eyebrow">${escHtml(dict.poweredBy)} · v${escHtml(manifestVersion)}</div>
      <h1 id="setup-heading" class="setup-title">${escHtml(dict.setupHeading)}</h1>
      <p class="setup-desc">${escHtml(dict.setupDesc)}</p>
      <div id="type-grid" class="type-grid"></div>
      <div id="progress-wrap" class="progress-wrap">
        <div class="progress-track"><div id="progress-bar" class="progress-bar"></div></div>
      </div>
      <div id="status-text" class="status-text"></div>
      <div class="setup-actions">
        <button id="install-btn" type="button" class="btn btn-primary">${escHtml(dict.installBtn)}</button>
      </div>
      <details class="offline-box">
        <summary>${escHtml(dict.offlineToggle)}</summary>
        <div class="offline-row">
          <input id="offline-path" class="offline-input" type="text" placeholder="${escHtml(dict.offlinePlaceholder.replace('{version}', manifestVersion))}" />
          <button id="offline-btn" type="button" class="btn">${escHtml(dict.offlineImportBtn)}</button>
        </div>
      </details>
    </section>
  </main>
</div>
<div id="toast" class="toast" role="status" aria-live="polite"></div>

<script id="agy-boot" type="application/json">${safeJsonScript(boot)}</script>
<script type="module">
import { embedArtifact, embedLibrary } from '/api/oa/embed-kit.mjs';

const boot = JSON.parse(document.getElementById('agy-boot').textContent || '{}');
const dict = boot.dict || {};
const setupView = document.getElementById('setup-view');
const embedHost = document.getElementById('embed-host');
const iframe = document.getElementById('oa-frame');
const typeGrid = document.getElementById('type-grid');
const progressWrap = document.getElementById('progress-wrap');
const progressBar = document.getElementById('progress-bar');
const statusText = document.getElementById('status-text');
const installBtn = document.getElementById('install-btn');
const offlinePath = document.getElementById('offline-path');
const offlineBtn = document.getElementById('offline-btn');
const legacyStrip = document.getElementById('legacy-strip');
const legacyList = document.getElementById('legacy-list');
const legacyDismiss = document.getElementById('legacy-dismiss');
const toastEl = document.getElementById('toast');

let activeHandle = null;
let currentDaemonUrl = '';
let currentWorkspaceRoot = boot.workspaceRoot || '';
let pollTimer = null;
let legacyDismissed = false;

function fmt(tpl, vars = {}) {
  return String(tpl || '').replace(/\\{(\\w+)\\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
}

function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('visible');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.remove('visible'), 2600);
}

for (const item of boot.types || []) {
  const pill = document.createElement('span');
  pill.className = 'type-pill';
  pill.textContent = item.label;
  typeGrid.appendChild(pill);
}

async function apiJson(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const json = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON response' }));
  return { status: res.status, ok: res.ok, json };
}

function sendPromptToHost(starter) {
  const text = String(starter || '').trim();
  if (!text) return;
  try {
    window.parent?.postMessage?.({ type: 'agy-design:prompt-request', reqId: 'oa-' + Date.now(), starter: text }, '*');
  } catch {}
  void apiJson('/api/prompt', 'POST', { starter: text });
  showToast(dict.promptSent || 'Sent to Antigravity');
}

try {
  window.parent?.postMessage?.({ type: 'agy-design:ready', app: 'agy-plugin-design' }, '*');
} catch {}

function destroyActiveEmbed() {
  if (activeHandle) {
    try { activeHandle.destroy(); } catch {}
    activeHandle = null;
  }
}

function mountLibrary(daemonUrl, opts = {}) {
  if (!daemonUrl) return;
  currentDaemonUrl = daemonUrl.replace(/\\/+$/, '');
  destroyActiveEmbed();
  setupView.classList.add('hidden');
  embedHost.classList.add('active');

  const url = new URL(currentDaemonUrl + '/');
  if (opts.view === 'templates') url.searchParams.set('view', 'templates');
  if (opts.type) url.searchParams.set('type', opts.type);

  activeHandle = embedLibrary(iframe, {
    url: url.href,
    theme: boot.scheme,
    harness: 'agy-design',
    agentName: 'Antigravity',
    workspace: currentWorkspaceRoot || undefined,
    onOpenArtifact: (artifact) => {
      const targetUrl = artifact?.url && /^https?:/i.test(artifact.url)
        ? artifact.url
        : (artifact?.id ? currentDaemonUrl + '/a/' + encodeURIComponent(artifact.id) : '');
      if (targetUrl) mountArtifact(targetUrl);
    },
    onMessage: (message) => sendPromptToHost(message),
    onNewSession: ({ prompt }) => sendPromptToHost(prompt)
  });
}

function mountArtifact(viewUrl) {
  if (!viewUrl) return;
  destroyActiveEmbed();
  setupView.classList.add('hidden');
  embedHost.classList.add('active');

  activeHandle = embedArtifact(iframe, {
    url: viewUrl,
    theme: boot.scheme,
    harness: 'agy-design',
    agentName: 'Antigravity',
    home: true,
    switcher: false,
    onClose: () => mountLibrary(currentDaemonUrl),
    onCommentSent: ({ text }) => sendPromptToHost(text),
    onNewSession: ({ prompt }) => sendPromptToHost(prompt),
    onOpenBrowser: (url) => {
      try {
        window.parent?.postMessage?.({ type: 'agy-design:open-external', url: url || viewUrl }, '*');
      } catch {}
    }
  });
}

function renderLegacyStrip(artifacts = []) {
  if (legacyDismissed) return;
  const legacy = artifacts.filter((a) => a && a.source === 'legacy-design');
  if (!legacy.length) {
    legacyStrip.classList.remove('visible');
    return;
  }
  legacyList.textContent = '';
  const summary = document.createElement('span');
  summary.textContent = fmt(dict.legacyBanner, { count: legacy.length });
  legacyList.appendChild(summary);
  for (const item of legacy.slice(0, 4)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm';
    btn.textContent = item.title || item.type;
    btn.addEventListener('click', async () => {
      const res = await apiJson('/api/open', 'POST', { root: item.path, skill: item.type });
      if (res.json?.viewUrl) mountArtifact(res.json.viewUrl);
    });
    legacyList.appendChild(btn);
  }
  legacyStrip.classList.add('visible');
}

legacyDismiss.addEventListener('click', () => {
  legacyDismissed = true;
  legacyStrip.classList.remove('visible');
});

function renderSetupStatus(rt) {
  const state = rt?.state || 'idle';
  const ver = rt?.version || boot.manifestVersion;
  statusText.classList.remove('error');

  if (state === 'downloading') {
    const total = Number(rt.totalBytes) || 0;
    const recv = Number(rt.bytesReceived) || 0;
    const pct = total > 0 ? Math.min(99, Math.round((recv / total) * 100)) : 0;
    progressWrap.classList.add('visible');
    progressBar.style.width = pct + '%';
    statusText.textContent = fmt(dict.statusDownloading, { pct, version: ver, source: rt.source || 'npm' });
    installBtn.disabled = true;
    installBtn.textContent = dict.installingBtn || 'Installing...';
  } else if (state === 'extracting') {
    progressWrap.classList.add('visible');
    progressBar.style.width = '100%';
    statusText.textContent = dict.statusExtracting || 'Extracting...';
    installBtn.disabled = true;
    installBtn.textContent = dict.installingBtn || 'Installing...';
  } else if (state === 'error') {
    progressWrap.classList.remove('visible');
    statusText.classList.add('error');
    statusText.textContent = fmt(dict.statusError, { error: rt.error || 'Unknown error' });
    installBtn.disabled = false;
    installBtn.textContent = dict.retryBtn || 'Retry';
  } else {
    progressWrap.classList.remove('visible');
    statusText.textContent = fmt(dict.statusIdle, { version: ver });
    installBtn.disabled = false;
    installBtn.textContent = dict.installBtn || 'Install & Start';
  }
}

async function refreshStatus() {
  const { json } = await apiJson('/api/runtime/status');
  if (!json || !json.ok) return;
  if (json.workspaceRoot) currentWorkspaceRoot = json.workspaceRoot;

  if (json.daemon?.running && json.daemon?.url) {
    clearInterval(pollTimer);
    pollTimer = null;
    if (!activeHandle) {
      mountLibrary(json.daemon.url, { view: boot.initialView, type: boot.initialType });
    }
    const listRes = await apiJson('/api/list');
    if (listRes.json?.artifacts) renderLegacyStrip(listRes.json.artifacts);
    return;
  }

  if (json.runtime?.state === 'ready') {
    statusText.textContent = dict.statusConnecting || 'Connecting...';
    installBtn.disabled = true;
    installBtn.textContent = dict.connectingBtn || 'Starting...';
    const conn = await apiJson('/api/runtime/connect', 'POST', {});
    if (conn.json?.ok && conn.json?.daemon?.url) {
      mountLibrary(conn.json.daemon.url, { view: boot.initialView, type: boot.initialType });
      const listRes = await apiJson('/api/list');
      if (listRes.json?.artifacts) renderLegacyStrip(listRes.json.artifacts);
      return;
    }
    renderSetupStatus({ state: 'error', error: conn.json?.error || 'Daemon failed to start' });
    return;
  }

  renderSetupStatus(json.runtime);
}

installBtn.addEventListener('click', async () => {
  installBtn.disabled = true;
  installBtn.textContent = dict.installingBtn || 'Installing...';
  if (!pollTimer) pollTimer = setInterval(refreshStatus, 400);
  const res = await apiJson('/api/runtime/download', 'POST', {});
  await refreshStatus();
  if (!res.json?.ok) {
    clearInterval(pollTimer);
    pollTimer = null;
    renderSetupStatus({ state: 'error', error: res.json?.error || 'Download failed' });
  }
});

offlineBtn.addEventListener('click', async () => {
  const filePath = String(offlinePath.value || '').trim();
  if (!filePath) return;
  offlineBtn.disabled = true;
  offlineBtn.textContent = dict.offlineImportingBtn || 'Importing...';
  try {
    const res = await apiJson('/api/runtime/import-tgz', 'POST', { filePath });
    if (!res.json?.ok) {
      renderSetupStatus({ state: 'error', error: res.json?.error || 'Import failed' });
    } else {
      await refreshStatus();
    }
  } finally {
    offlineBtn.disabled = false;
    offlineBtn.textContent = dict.offlineImportBtn || 'Import .tgz';
  }
});

// Listen for theme/navigation commands from parent Antigravity sidebar
window.addEventListener('message', (ev) => {
  const msg = ev?.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'agy-design:set-scheme' && (msg.scheme === 'dark' || msg.scheme === 'light')) {
    boot.scheme = msg.scheme;
    document.documentElement.setAttribute('data-scheme', msg.scheme);
    try { activeHandle?.setTheme?.(msg.scheme); } catch {}
  } else if (msg.type === 'agy-design:open-url' && msg.viewUrl) {
    mountArtifact(msg.viewUrl);
  }
});

void refreshStatus();
</script>
</body>
</html>`;
}
