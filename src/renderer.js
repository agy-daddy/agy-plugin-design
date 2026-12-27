'use strict';

const { DESIGN_STYLES, LEFT_SIDEBAR_NAV_STYLES } = require('./styles');
const { DEFAULT_LOCALE, extractLocaleFromPayload, t: tr } = require('./i18n');

const DEFAULT_SETTINGS = Object.freeze({
  showTopbarButton: true,
  showLeftSidebarEntry: true,
  showRightSidebarEntry: true,
  openMode: 'sidebar',
  shortcut: 'Mod+Alt+P',
  port: 3481,
  prewarmOnStartup: true
});

const DESIGN_ICON_SVG = '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<polygon points="12 2 2 7 12 12 22 7 12 2"/>'
  + '<polyline points="2 17 12 22 22 17"/>'
  + '<polyline points="2 12 12 17 22 12"/>'
  + '</svg>';

const SPIN_ICON_SVG = '<svg class="agy-design-spin" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
  + '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'
  + '</svg>';

const SIDEBAR_DESIGN_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<polygon points="12 2 2 7 12 12 22 7 12 2"/>'
  + '<polyline points="2 17 12 22 22 17"/>'
  + '<polyline points="2 12 12 17 22 12"/>'
  + '</svg>';

const SIDEBAR_SPIN_ICON_SVG = '<svg class="agy-design-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
  + '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'
  + '</svg>';

const LEFT_SIDEBAR_HOST_ID = 'agy-sidebar-enhanced-root';
const LEFT_SIDEBAR_NAV_BTN_ID = 'agy-design-sidebar-nav-btn';
const LEFT_SIDEBAR_NAV_STYLE_ID = 'agy-design-sidebar-nav-style';
const RIGHT_SIDEBAR_ENTRY_ID = 'design-studio';

const WORKBENCH_TIMEOUT_MS = 8000;
const SUCCESS_THROTTLE_MS = 2000;
const CSP_HANDSHAKE_TIMEOUT_MS = 1500;
const REOPEN_AFTER_GRANT_KEY = 'agy-design:reopen-after-grant';
const REOPEN_AFTER_GRANT_TTL_MS = 15000;

let disposers = [];

function normalizeSettings(raw = {}) {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw && typeof raw === 'object' ? raw : {}),
    showTopbarButton: raw?.showTopbarButton !== false,
    showLeftSidebarEntry: raw?.showLeftSidebarEntry !== false,
    showRightSidebarEntry: raw?.showRightSidebarEntry !== false,
    openMode: raw?.openMode === 'browser' ? 'browser' : 'sidebar',
    shortcut: typeof raw?.shortcut === 'string' ? raw.shortcut : DEFAULT_SETTINGS.shortcut
  };
}

function isAbsoluteWorkspaceHint(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 512) return false;
  if (/^file:(?:\/\/|\/)/i.test(s)) return true;
  if (/^(?:vscode-remote|ssh-remote|dev-container|attached-container|wsl\+):/i.test(s)) return true;
  if (/^[A-Za-z]:[\\/]/.test(s)) return true;
  if (s.startsWith('/') && !s.startsWith('//') && s.length > 1) return true;
  return false;
}

function collectWorkspaceContext(ctx, docRef, contextCascadeId = '') {
  const doc = docRef || globalThis.document;
  const cascadeId = String(ctx?.hostDom?.getSessionId?.() || '').trim();
  const ctxCid = String(contextCascadeId || '').trim();
  const pageUrl = String((globalThis.location && globalThis.location.href) || doc?.URL || '').trim();
  const pageTitle = String(doc?.title || '').trim();

  let activeConversationTitle = '';
  const sidebarRows = [];
  try {
    const fromHostDom = ctx?.hostDom?.getSidebarRows?.();
    if (Array.isArray(fromHostDom)) sidebarRows.push(...fromHostDom);
  } catch {}
  if (sidebarRows.length === 0 && typeof doc?.querySelectorAll === 'function') {
    try {
      const queried = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
      if (queried) sidebarRows.push(...Array.from(queried));
    } catch {}
  }
  for (const row of sidebarRows) {
    if (!row || typeof row.getAttribute !== 'function') continue;
    const isActive = row.getAttribute('aria-selected') === 'true'
      || row.getAttribute('aria-current') === 'true'
      || row.getAttribute('data-active') === 'true'
      || row.getAttribute('data-selected') === 'true'
      || row.getAttribute('data-state') === 'active';
    if (!isActive) continue;
    const txt = String(row.textContent || '').trim().split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    if (txt) {
      activeConversationTitle = txt.slice(0, 200);
      break;
    }
  }

  const domPaths = [];
  const pushDomPath = (raw) => {
    const s = String(raw || '').trim();
    if (!isAbsoluteWorkspaceHint(s) || domPaths.includes(s)) return;
    if (domPaths.length < 8) domPaths.push(s);
  };

  const titlebarPaths = [];
  const pushTitlebarPath = (raw) => {
    const s = String(raw || '').trim();
    if (!isAbsoluteWorkspaceHint(s) || domPaths.includes(s) || titlebarPaths.includes(s)) return;
    if (titlebarPaths.length < 8) titlebarPaths.push(s);
  };

  if (typeof doc?.querySelectorAll === 'function') {
    try {
      const wsNodes = doc.querySelectorAll('[data-workspace-path], [data-workspace-uri], [data-project-path], [data-cwd]');
      for (const el of Array.from(wsNodes || [])) {
        for (const attr of ['data-workspace-path', 'data-workspace-uri', 'data-project-path', 'data-cwd']) {
          pushDomPath(el?.getAttribute?.(attr));
        }
      }
    } catch {}
    try {
      const titlebarEls = doc.querySelectorAll('[class*="@container/titlebar"] [title], [class*="@container/titlebar"] [aria-label]');
      for (const el of Array.from(titlebarEls || [])) {
        if (typeof el?.closest === 'function' && el.closest('#agy-daddy-host')) continue;
        pushTitlebarPath(el?.getAttribute?.('title'));
        pushTitlebarPath(el?.getAttribute?.('aria-label'));
      }
    } catch {}
  }

  const titlebarTexts = [];
  const pushTitlebarText = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s.length > 120 || titlebarTexts.includes(s)) return;
    if (titlebarTexts.length < 12) titlebarTexts.push(s);
  };

  if (typeof doc?.querySelectorAll === 'function') {
    try {
      const bars = doc.querySelectorAll('[class*="@container/titlebar"]');
      for (const bar of Array.from(bars || [])) {
        if (typeof bar?.closest === 'function' && bar.closest('#agy-daddy-host')) continue;
        const leafCandidates = typeof bar.querySelectorAll === 'function'
          ? Array.from(bar.querySelectorAll('span, div, button, a, h1, h2'))
          : [];
        for (const node of leafCandidates) {
          if (typeof node?.closest === 'function' && node.closest('#agy-daddy-host')) continue;
          if (Array.isArray(node.children) && node.children.length > 0) continue;
          const txt = String(node.textContent || '').trim();
          if (txt && txt.length >= 2) pushTitlebarText(txt);
        }
      }
    } catch {}
  }

  const workspaceNameHints = [];
  const pushWsName = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s.length < 2 || s.length > 120 || workspaceNameHints.includes(s)) return;
    if (workspaceNameHints.length < 12) workspaceNameHints.push(s);
  };
  for (const t of titlebarTexts) pushWsName(t);
  if (pageTitle) {
    for (const seg of pageTitle.split(/\s+[—–\-|·]\s+|\s+-\s+/)) {
      pushWsName(seg);
    }
  }

  return {
    cascadeId: cascadeId || undefined,
    contextCascadeId: ctxCid || undefined,
    workspaceHints: {
      pageUrl,
      pageTitle,
      activeConversationTitle,
      domPaths,
      titlebarPaths,
      titlebarTexts,
      workspaceNameHints
    }
  };
}

function matchesShortcut(ev, shortcutStr) {
  const raw = String(shortcutStr || '').trim();
  if (!raw || !ev) return false;
  const parts = raw.split('+').map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) return false;

  const keyToken = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));

  const needMod = mods.has('mod');
  const needMeta = mods.has('cmd') || mods.has('meta');
  const needCtrl = mods.has('ctrl') || mods.has('control');
  const needAlt = mods.has('alt') || mods.has('option');
  const needShift = mods.has('shift');

  if (needMod) {
    if (!ev.metaKey && !ev.ctrlKey) return false;
  } else {
    if (Boolean(ev.metaKey) !== needMeta) return false;
    if (Boolean(ev.ctrlKey) !== needCtrl) return false;
  }
  if (Boolean(ev.altKey) !== needAlt) return false;
  if (Boolean(ev.shiftKey) !== needShift) return false;

  const evKey = String(ev.key || '').toLowerCase();
  const evCode = String(ev.code || '').toLowerCase();
  if (evKey === keyToken) return true;
  if (keyToken.length === 1 && evCode === `key${keyToken}`) return true;
  if (/^\d$/.test(keyToken) && evCode === `digit${keyToken}`) return true;
  return false;
}

async function mount(ctx, mountOptions = {}) {
  const doc = globalThis.document;
  let settings = normalizeSettings(ctx.settings?.get?.() || {});
  let effectiveScheme = 'dark';
  let activeLocale = DEFAULT_LOCALE;
  let hasExplicitLocale = false;
  let contextCascadeId = '';
  let stopUnit = null;
  let rightSidebarHandle = null;
  let lastRightSidebarSig = '';
  let leftSidebarHostEl = null;
  let leftSidebarShadowRoot = null;
  let leftSidebarNavEl = null;
  let leftSidebarNavStyleEl = null;
  let leftSidebarNavBtnEl = null;
  let leftSidebarNavIconEl = null;
  let leftSidebarNavLabelEl = null;
  let leftSidebarLastBusyIcon = null;
  let leftSidebarShadowObserver = null;
  let observedLeftSidebarShadowRoot = null;
  let leftSidebarDocObserver = null;
  let auxHostEl = null;
  let auxStripEl = null;
  let auxObserver = null;
  let sidebarHostEl = null;
  let workbenchEl = null;
  let workbenchBrandEl = null;
  let workbenchWsPill = null;
  let workbenchPermBtn = null;
  let workbenchPermLabelEl = null;
  let workbenchPermPopover = null;
  let workbenchExternalBtn = null;
  let workbenchCloseBtn = null;
  let workbenchBody = null;
  let workbenchIframe = null;
  let lastErrorRes = null;
  let lastWorkspaceName = '';
  let lastCandidateWorkspacePath = '';
  let workspacePermState = {
    sandboxed: false,
    read: false,
    write: false,
    level: 'no-workspace'
  };
  let isPermPopoverOpen = false;
  let isPermRequestBusy = false;
  let permFeedback = { text: '', tone: 'info' };
  let autoOpenedAuxSidebar = false;
  let isWorkbenchOpen = false;
  let isDisposed = false;
  let inFlightPromise = null;
  let lastSuccessOpenAt = 0;
  let lastReadyUrl = '';
  let lastWorkspaceRoot = '';
  let cspFallbackTimer = null;
  let wsDebounceTimer = null;
  let stopAuxStyle = null;
  const activeTimers = new Set();

  function getPermLevelKey(level) {
    if (level === 'read-write') return 'perm.statusReadWrite';
    if (level === 'read-only') return 'perm.statusReadOnly';
    if (level === 'none') return 'perm.statusNone';
    return 'perm.statusNoWorkspace';
  }

  function normalizePermSnapshot(rawPerm, hasPath) {
    if (!hasPath) {
      return { sandboxed: Boolean(rawPerm?.sandboxed), read: false, write: false, level: 'no-workspace' };
    }
    if (rawPerm && typeof rawPerm === 'object') {
      const read = Boolean(rawPerm.read);
      const write = read && Boolean(rawPerm.write);
      const level = rawPerm.level === 'read-write' || rawPerm.level === 'read-only' || rawPerm.level === 'none'
        ? rawPerm.level
        : (read ? (write ? 'read-write' : 'read-only') : 'none');
      return {
        sandboxed: Boolean(rawPerm.sandboxed),
        read,
        write,
        level
      };
    }
    return { sandboxed: false, read: true, write: true, level: 'read-write' };
  }

  function saveReopenGrantMarker(meta) {
    try {
      globalThis.sessionStorage?.setItem?.(REOPEN_AFTER_GRANT_KEY, JSON.stringify({
        ...meta,
        ts: Date.now()
      }));
    } catch {}
  }

  function consumeReopenGrantMarker() {
    try {
      const raw = globalThis.sessionStorage?.getItem?.(REOPEN_AFTER_GRANT_KEY);
      if (!raw) return null;
      globalThis.sessionStorage?.removeItem?.(REOPEN_AFTER_GRANT_KEY);
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if ((Date.now() - Number(parsed.ts || 0)) > REOPEN_AFTER_GRANT_TTL_MS) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function trackTimer(fn, ms) {
    const tid = setTimeout(() => {
      activeTimers.delete(tid);
      fn();
    }, ms);
    activeTimers.add(tid);
    return tid;
  }

  function clearTrackedTimer(tid) {
    if (!tid) return;
    clearTimeout(tid);
    activeTimers.delete(tid);
  }

  const stopShadowStyles = ctx.styles?.inject?.(DESIGN_STYLES, {
    scope: 'shadow',
    id: 'agy-design-styles'
  });

  async function invokeBackend(commandName, args = []) {
    if (typeof ctx.commands?.execute === 'function') {
      const res = await ctx.commands.execute(commandName, args);
      if (res && typeof res === 'object' && 'result' in res && res.ok === true) {
        return res.result;
      }
      return res;
    }
    const method = commandName.replace(/^design\./, '');
    return await ctx.services.call('design', method, args);
  }

  function setCapsuleBusy(busy) {
    if (isDisposed) return;
    syncEntryChromeState(busy);
    if (!stopUnit) return;
    try {
      void ctx.topbar.updateUnit('design', {
        label: busy ? tr(activeLocale, 'unit.opening') : tr(activeLocale, 'unit.label'),
        iconSvg: busy ? SPIN_ICON_SVG : DESIGN_ICON_SVG,
        tone: busy ? 'accent' : '',
        title: busy ? tr(activeLocale, 'unit.openingTitle') : tr(activeLocale, 'unit.title')
      }).catch?.(() => {});
    } catch {}
  }

  function isRightSidebarRailVisible() {
    const sr = getShadowRoot();
    const rail = /** @type {HTMLElement | null} */ (sr?.querySelector?.('#agy-right-sidebar-rail') || null);
    if (!rail || rail.hidden) return false;
    if (rail.getAttribute?.('data-entry-count') === '0') return false;
    if (rail.style?.getPropertyValue?.('display') === 'none' || rail.style?.display === 'none') return false;
    return true;
  }

  function syncWorkbenchRightRailClearance() {
    if (!workbenchEl) return;
    workbenchEl.setAttribute('data-right-rail-visible', isRightSidebarRailVisible() ? 'true' : 'false');
  }

  function closeConflictingRightSidebarPanel() {
    const sr = getShadowRoot();
    const panel = /** @type {HTMLElement | null} */ (sr?.querySelector?.('#agy-right-sidebar-panel') || null);
    if (!panel || panel.hidden) return;
    const closeBtn = /** @type {HTMLElement | null} */ (sr?.querySelector?.('#agy-right-panel-close-btn') || null);
    if (closeBtn && typeof closeBtn.click === 'function') {
      try { closeBtn.click(); } catch {}
    }
  }

  function handleEntryToggleClick() {
    if (inFlightPromise || lastErrorRes || settings.openMode === 'browser' || !isWorkbenchOpen) {
      void triggerOpen();
      return;
    }
    hideWorkbench();
  }

  function updateLeftSidebarNavChrome(busy) {
    if (!leftSidebarNavBtnEl) return;
    const active = Boolean(isWorkbenchOpen && settings.openMode !== 'browser');
    const labelText = busy ? tr(activeLocale, 'unit.opening') : tr(activeLocale, 'sidebarNav.label');
    const titleText = busy
      ? tr(activeLocale, 'unit.openingTitle')
      : (active ? tr(activeLocale, 'rightSidebar.closeTitle') : tr(activeLocale, 'sidebarNav.title'));
    leftSidebarNavBtnEl.setAttribute('data-active', active ? 'true' : 'false');
    leftSidebarNavBtnEl.setAttribute('data-busy', busy ? 'true' : 'false');
    leftSidebarNavBtnEl.setAttribute('aria-label', labelText);
    leftSidebarNavBtnEl.setAttribute('title', titleText);
    if (leftSidebarNavLabelEl) {
      leftSidebarNavLabelEl.textContent = labelText;
    }
    if (leftSidebarNavIconEl && leftSidebarLastBusyIcon !== busy) {
      leftSidebarLastBusyIcon = busy;
      leftSidebarNavIconEl.innerHTML = busy ? SIDEBAR_SPIN_ICON_SVG : SIDEBAR_DESIGN_ICON_SVG;
    }
  }

  function updateRightSidebarEntryChrome(busy) {
    if (isDisposed || !rightSidebarHandle || typeof rightSidebarHandle.update !== 'function') return;
    const active = Boolean(isWorkbenchOpen && settings.openMode !== 'browser');
    const label = tr(activeLocale, 'rightSidebar.label');
    const title = busy
      ? tr(activeLocale, 'unit.openingTitle')
      : (active ? tr(activeLocale, 'rightSidebar.closeTitle') : tr(activeLocale, 'sidebarNav.title'));
    const tone = (busy || active) ? 'accent' : '';
    const iconSvg = busy ? SPIN_ICON_SVG : DESIGN_ICON_SVG;
    const sig = `${activeLocale}|${busy ? '1' : '0'}|${active ? '1' : '0'}|${label}|${title}|${tone}`;
    if (sig === lastRightSidebarSig) return;
    lastRightSidebarSig = sig;
    try {
      const res = rightSidebarHandle.update({ label, title, iconSvg, tone });
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {}
  }

  function syncEntryChromeState(busyOverride) {
    const busy = typeof busyOverride === 'boolean' ? busyOverride : Boolean(inFlightPromise);
    updateLeftSidebarNavChrome(busy);
    updateRightSidebarEntryChrome(busy);
  }

  function getShadowRoot() {
    if (ctx.mountRoot) return ctx.mountRoot;
    const hostEl = doc?.getElementById?.('agy-daddy-host') || doc?.querySelector?.('#agy-daddy-host');
    return hostEl?.shadowRoot || null;
  }

  function appendQueryParams(baseUrl) {
    if (typeof URL !== 'undefined') {
      try {
        const u = new URL(baseUrl);
        u.searchParams.set('scheme', effectiveScheme);
        u.searchParams.set('lang', activeLocale);
        u.searchParams.set('embed', '1');
        return u.href;
      } catch {}
    }
    const sep = String(baseUrl || '').includes('?') ? '&' : '?';
    return `${baseUrl}${sep}scheme=${encodeURIComponent(effectiveScheme)}&lang=${encodeURIComponent(activeLocale)}&embed=1`;
  }

  function findAuxSidebarElements() {
    if (!doc?.querySelector) return { auxRoot: null, stripEl: null };
    let auxRoot = null;
    try {
      auxRoot = doc.querySelector('[data-side-panel-open], [data-aux-pane-open]');
    } catch {}
    const stripEl = auxRoot?.querySelector?.('[data-side-panel-strip="true"]')
      || doc.querySelector('[data-side-panel-strip="true"]')
      || null;
    if (!auxRoot && stripEl?.parentElement) {
      auxRoot = stripEl.parentElement;
    }
    return { auxRoot, stripEl };
  }

  function isAuxCollapsed(root) {
    if (!root || typeof root.getAttribute !== 'function') return false;
    return root.getAttribute('data-side-panel-open') === 'false'
      || root.getAttribute('data-aux-pane-open') === 'false';
  }

  function ensureAuxSidebarExpanded() {
    const { auxRoot } = findAuxSidebarElements();
    if (!auxRoot) return false;
    if (isAuxCollapsed(auxRoot)) {
      const toggleBtn = /** @type {HTMLElement | null} */ (doc?.querySelector?.('[data-testid="toggle-aux-sidebar"]'));
      if (toggleBtn && typeof toggleBtn.click === 'function') {
        autoOpenedAuxSidebar = true;
        toggleBtn.click();
        return true;
      }
    }
    return false;
  }

  function syncSidebarHostBounds() {
    if (!sidebarHostEl || !auxHostEl) return;
    let stripHeight = 40;
    try {
      const rect = auxStripEl?.getBoundingClientRect?.();
      if (rect && Number.isFinite(rect.height) && rect.height >= 16) {
        stripHeight = Math.round(rect.height);
      }
    } catch {}
    sidebarHostEl.style.setProperty('top', `${stripHeight}px`);
  }

  const onStripClick = (ev) => {
    const tab = ev?.target?.closest?.('.agy-aux-tab, [data-testid="side-panel-new-tab-button"]');
    if (tab && isWorkbenchOpen) {
      autoOpenedAuxSidebar = false;
      hideWorkbench({ fromNativeTab: true });
    }
  };

  function cleanupAuxListeners() {
    if (auxObserver) {
      try { auxObserver.disconnect(); } catch {}
      auxObserver = null;
    }
    if (auxStripEl && typeof auxStripEl.removeEventListener === 'function') {
      try { auxStripEl.removeEventListener('click', onStripClick, true); } catch {}
    }
    auxStripEl = null;
    if (auxHostEl && typeof auxHostEl.removeAttribute === 'function') {
      try { auxHostEl.removeAttribute('data-agy-design-aux-host'); } catch {}
    }
    auxHostEl = null;
  }

  function setPermPopoverOpen(nextOpen) {
    isPermPopoverOpen = Boolean(nextOpen);
    if (workbenchPermBtn) {
      workbenchPermBtn.setAttribute('aria-expanded', isPermPopoverOpen ? 'true' : 'false');
    }
    if (workbenchPermPopover) {
      workbenchPermPopover.setAttribute('data-hidden', isPermPopoverOpen ? 'false' : 'true');
      if (isPermPopoverOpen) {
        renderPermissionPopover();
      }
    }
  }

  function updatePermissionUiState(nextState = {}) {
    if (typeof nextState.candidatePath === 'string') {
      lastCandidateWorkspacePath = nextState.candidatePath;
    } else if (typeof nextState.workspaceRoot === 'string' && nextState.workspaceRoot) {
      lastCandidateWorkspacePath = nextState.workspaceRoot;
    }
    const targetPath = lastCandidateWorkspacePath || lastWorkspaceRoot;
    if (nextState.permission !== undefined) {
      workspacePermState = normalizePermSnapshot(nextState.permission, Boolean(targetPath));
    } else if (!targetPath) {
      workspacePermState = normalizePermSnapshot(null, false);
    }

    if (workbenchPermBtn) {
      workbenchPermBtn.setAttribute('data-perm-level', workspacePermState.level);
      workbenchPermBtn.setAttribute('title', tr(activeLocale, 'perm.entryTitle'));
      workbenchPermBtn.setAttribute('aria-label', `${tr(activeLocale, 'perm.entryTitle')}: ${tr(activeLocale, getPermLevelKey(workspacePermState.level))}`);
    }
    if (workbenchPermLabelEl) {
      workbenchPermLabelEl.textContent = tr(activeLocale, getPermLevelKey(workspacePermState.level));
    }
    if (workbenchPermPopover && isPermPopoverOpen) {
      renderPermissionPopover();
    }
  }

  async function refreshWorkspacePermissionState(opts = {}) {
    const clickCtx = collectWorkspaceContext(ctx, doc, contextCascadeId);
    try {
      const snap = await invokeBackend('design.getWorkspacePermission', [clickCtx]);
      if (snap && snap.ok) {
        const prevRoot = lastWorkspaceRoot;
        const prevLevel = workspacePermState.level;
        lastWorkspaceRoot = snap.workspaceRoot || '';
        lastWorkspaceName = snap.workspaceName || '';
        lastCandidateWorkspacePath = snap.candidatePath || snap.workspaceRoot || '';
        updatePermissionUiState({
          workspaceRoot: lastWorkspaceRoot,
          candidatePath: lastCandidateWorkspacePath,
          permission: snap.permission
        });
        if (workbenchWsPill) {
          workbenchWsPill.textContent = lastWorkspaceName || (isWorkbenchOpen ? tr(activeLocale, 'workbench.wsEmpty') : tr(activeLocale, 'workbench.wsDefault'));
        }
        if ((prevRoot !== lastWorkspaceRoot || prevLevel !== workspacePermState.level) && workbenchIframe?.contentWindow) {
          try {
            workbenchIframe.contentWindow.postMessage({
              type: 'agy-design:workspace-changed',
              workspaceRoot: lastWorkspaceRoot,
              workspaceName: lastWorkspaceName,
              workspacePermission: workspacePermState.level
            }, '*');
          } catch {}
        }
        return snap;
      }
    } catch {}
    if (opts.fallbackResolve) {
      try {
        const res = await invokeBackend('design.resolveWorkspace', [clickCtx]);
        if (res?.ok) {
          lastWorkspaceRoot = res.workspaceRoot || '';
          lastWorkspaceName = res.workspaceName || '';
          lastCandidateWorkspacePath = res.workspaceRoot || '';
          updatePermissionUiState({
            workspaceRoot: lastWorkspaceRoot,
            candidatePath: lastCandidateWorkspacePath,
            permission: res.permission || { sandboxed: false, read: true, write: true, level: 'read-write' }
          });
        }
      } catch {}
    }
    return null;
  }

  async function handleWorkspacePermissionAction(actionMode, access) {
    if (isPermRequestBusy || isDisposed) return;
    const targetPath = lastCandidateWorkspacePath || lastWorkspaceRoot;
    if (!targetPath) {
      permFeedback = { text: tr(activeLocale, 'perm.feedbackNoWorkspace'), tone: 'error' };
      renderPermissionPopover();
      return;
    }

    const permApi = ctx?.permissions;
    const isRevoke = actionMode === 'revoke';
    const invokeFn = isRevoke ? permApi?.revokeWorkspaceAccess : permApi?.requestWorkspaceAccess;

    if (typeof invokeFn !== 'function') {
      // 兼容旧宿主：自动跳转宿主设置页的插件详情「工作区读写授权」区块
      permFeedback = { text: tr(activeLocale, 'perm.feedbackOpenedSettings'), tone: 'info' };
      renderPermissionPopover();
      try {
        await ctx.settings?.open?.({ tab: 'plugins', pluginId: 'agy-daddy.design' });
      } catch {}
      return;
    }

    isPermRequestBusy = true;
    permFeedback = {
      text: tr(activeLocale, isRevoke ? 'perm.feedbackRevoking' : 'perm.feedbackRequesting'),
      tone: 'info'
    };
    renderPermissionPopover();

    // 记录短期重开标记，若用户同意触发宿主热重载本插件，新实例可平滑重开面板并反馈结果
    saveReopenGrantMarker({
      actionMode,
      access,
      path: targetPath
    });

    try {
      const res = await invokeFn(isRevoke
        ? { path: targetPath, access }
        : {
            path: targetPath,
            access,
            reason: tr(activeLocale, access === 'read' ? 'perm.requestReasonRead' : 'perm.requestReasonWrite')
          });

      if (isDisposed) return;

      if (res && res.ok && res.status === 'approved') {
        consumeReopenGrantMarker();
        const nextLevel = res.level || (isRevoke ? (access === 'write' ? 'read-only' : 'none') : (access === 'read' ? 'read-only' : 'read-write'));
        const nextPerm = {
          sandboxed: workspacePermState.sandboxed,
          read: nextLevel === 'read-only' || nextLevel === 'read-write',
          write: nextLevel === 'read-write',
          level: nextLevel
        };
        updatePermissionUiState({ candidatePath: targetPath, permission: nextPerm });
        permFeedback = {
          text: tr(
            activeLocale,
            isRevoke
              ? 'perm.feedbackRevoked'
              : (access === 'read' ? 'perm.feedbackApprovedRead' : 'perm.feedbackApprovedWrite')
          ),
          tone: 'info'
        };
        await refreshWorkspacePermissionState();
        if (lastReadyUrl && isWorkbenchOpen && workbenchIframe) {
          mountWorkbenchIframe(lastReadyUrl, lastWorkspaceName);
        }
      } else if (res && res.status === 'denied') {
        consumeReopenGrantMarker();
        permFeedback = {
          text: tr(activeLocale, access === 'read' ? 'perm.feedbackDeniedRead' : 'perm.feedbackDeniedWrite'),
          tone: 'error'
        };
      } else if (res && res.status === 'cancelled') {
        consumeReopenGrantMarker();
        permFeedback = { text: tr(activeLocale, 'perm.feedbackCancelled'), tone: 'info' };
      } else {
        consumeReopenGrantMarker();
        permFeedback = {
          text: tr(activeLocale, 'perm.feedbackFailed', { error: res?.error || res?.code || 'UNKNOWN_ERROR' }),
          tone: 'error'
        };
      }
    } catch (err) {
      consumeReopenGrantMarker();
      if (isDisposed) return;
      permFeedback = {
        text: tr(activeLocale, 'perm.feedbackFailed', { error: err?.message || String(err) }),
        tone: 'error'
      };
    } finally {
      isPermRequestBusy = false;
      if (!isDisposed) renderPermissionPopover();
    }
  }

  function renderPermissionPopover() {
    if (!workbenchPermPopover || !doc?.createElement) return;
    workbenchPermPopover.innerHTML = '';

    const head = doc.createElement('div');
    head.className = 'agy-design-perm-pop-head';
    const titleEl = doc.createElement('div');
    titleEl.className = 'agy-design-perm-pop-title';
    titleEl.textContent = tr(activeLocale, 'perm.entryTitle');
    const badgeEl = doc.createElement('span');
    badgeEl.className = 'agy-design-perm-pop-badge';
    badgeEl.setAttribute('data-perm-badge-level', workspacePermState.level);
    badgeEl.textContent = tr(activeLocale, getPermLevelKey(workspacePermState.level));
    head.appendChild(titleEl);
    head.appendChild(badgeEl);
    workbenchPermPopover.appendChild(head);

    const targetPath = lastCandidateWorkspacePath || lastWorkspaceRoot;
    const pathEl = doc.createElement('div');
    pathEl.className = 'agy-design-perm-path';
    pathEl.setAttribute('data-perm-path', 'true');
    pathEl.textContent = targetPath || tr(activeLocale, 'perm.noWorkspacePath');
    workbenchPermPopover.appendChild(pathEl);

    const rows = doc.createElement('div');
    rows.className = 'agy-design-perm-rows';

    // Row 1: Read permission (最小权限，独立申请)
    const readRow = doc.createElement('div');
    readRow.className = 'agy-design-perm-row';
    readRow.setAttribute('data-perm-row', 'read');
    const readInfo = doc.createElement('div');
    readInfo.className = 'agy-design-perm-row-info';
    const readLabel = doc.createElement('span');
    readLabel.className = 'agy-design-perm-row-label';
    readLabel.textContent = tr(activeLocale, 'perm.readLabel');
    const readState = doc.createElement('span');
    readState.className = 'agy-design-perm-row-state';
    readState.textContent = workspacePermState.read
      ? tr(activeLocale, 'perm.stateGranted')
      : tr(activeLocale, 'perm.stateNotGranted');
    readInfo.appendChild(readLabel);
    readInfo.appendChild(readState);
    readRow.appendChild(readInfo);

    if (targetPath && workspacePermState.sandboxed) {
      const readBtn = doc.createElement('button');
      readBtn.type = 'button';
      readBtn.disabled = isPermRequestBusy;
      if (!workspacePermState.read) {
        readBtn.className = 'agy-design-btn agy-design-btn-primary';
        readBtn.setAttribute('data-agy-perm-action', 'request-read');
        readBtn.textContent = tr(activeLocale, 'perm.requestReadBtn');
        readBtn.addEventListener('click', () => void handleWorkspacePermissionAction('grant', 'read'));
      } else {
        readBtn.className = 'agy-design-btn';
        readBtn.setAttribute('data-agy-perm-action', 'revoke-all');
        readBtn.textContent = tr(activeLocale, 'perm.revokeAllBtn');
        readBtn.addEventListener('click', () => void handleWorkspacePermissionAction('revoke', 'all'));
      }
      readRow.appendChild(readBtn);
    }
    rows.appendChild(readRow);

    // Row 2: Write permission (独立申请，与读取权限分离)
    const writeRow = doc.createElement('div');
    writeRow.className = 'agy-design-perm-row';
    writeRow.setAttribute('data-perm-row', 'write');
    const writeInfo = doc.createElement('div');
    writeInfo.className = 'agy-design-perm-row-info';
    const writeLabel = doc.createElement('span');
    writeLabel.className = 'agy-design-perm-row-label';
    writeLabel.textContent = tr(activeLocale, 'perm.writeLabel');
    const writeState = doc.createElement('span');
    writeState.className = 'agy-design-perm-row-state';
    writeState.textContent = workspacePermState.write
      ? tr(activeLocale, 'perm.stateGranted')
      : tr(activeLocale, 'perm.stateNotGranted');
    writeInfo.appendChild(writeLabel);
    writeInfo.appendChild(writeState);
    writeRow.appendChild(writeInfo);

    if (targetPath && workspacePermState.sandboxed) {
      const writeBtn = doc.createElement('button');
      writeBtn.type = 'button';
      writeBtn.disabled = isPermRequestBusy;
      if (!workspacePermState.write) {
        writeBtn.className = workspacePermState.read ? 'agy-design-btn agy-design-btn-primary' : 'agy-design-btn';
        writeBtn.setAttribute('data-agy-perm-action', 'request-write');
        writeBtn.textContent = tr(activeLocale, 'perm.requestWriteBtn');
        writeBtn.addEventListener('click', () => void handleWorkspacePermissionAction('grant', 'write'));
      } else {
        writeBtn.className = 'agy-design-btn';
        writeBtn.setAttribute('data-agy-perm-action', 'revoke-write');
        writeBtn.textContent = tr(activeLocale, 'perm.revokeWriteBtn');
        writeBtn.addEventListener('click', () => void handleWorkspacePermissionAction('revoke', 'write'));
      }
      writeRow.appendChild(writeBtn);
    }
    rows.appendChild(writeRow);
    workbenchPermPopover.appendChild(rows);

    const feedbackEl = doc.createElement('div');
    feedbackEl.className = 'agy-design-perm-feedback';
    feedbackEl.setAttribute('role', 'status');
    feedbackEl.setAttribute('aria-live', 'polite');
    feedbackEl.setAttribute('data-tone', permFeedback.tone || 'info');
    feedbackEl.setAttribute('data-hidden', permFeedback.text ? 'false' : 'true');
    feedbackEl.textContent = permFeedback.text || '';
    workbenchPermPopover.appendChild(feedbackEl);

    const footer = doc.createElement('div');
    footer.className = 'agy-design-perm-footer';

    const manageBtn = doc.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'agy-design-btn';
    manageBtn.setAttribute('data-agy-perm-action', 'open-host-settings');
    manageBtn.textContent = tr(activeLocale, 'perm.manageInSettingsBtn');
    manageBtn.addEventListener('click', () => {
      void ctx.settings?.open?.({ tab: 'plugins', pluginId: 'agy-daddy.design' }).catch?.(() => {});
    });
    footer.appendChild(manageBtn);

    const rightBtns = doc.createElement('div');
    rightBtns.className = 'agy-design-header-actions';

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'agy-design-btn';
    refreshBtn.setAttribute('data-agy-perm-action', 'refresh');
    refreshBtn.disabled = isPermRequestBusy;
    refreshBtn.textContent = tr(activeLocale, 'perm.refreshBtn');
    refreshBtn.addEventListener('click', () => {
      permFeedback = { text: '', tone: 'info' };
      void refreshWorkspacePermissionState();
    });
    rightBtns.appendChild(refreshBtn);

    const closePopBtn = doc.createElement('button');
    closePopBtn.type = 'button';
    closePopBtn.className = 'agy-design-btn';
    closePopBtn.setAttribute('data-agy-perm-action', 'close-popover');
    closePopBtn.textContent = tr(activeLocale, 'workbench.close');
    closePopBtn.addEventListener('click', () => setPermPopoverOpen(false));
    rightBtns.appendChild(closePopBtn);

    footer.appendChild(rightBtns);
    workbenchPermPopover.appendChild(footer);
  }

  function hideWorkbench(opts = {}) {
    isWorkbenchOpen = false;
    setPermPopoverOpen(false);
    lastErrorRes = null;
    clearTrackedTimer(cspFallbackTimer);
    cspFallbackTimer = null;
    if (workbenchEl) {
      workbenchEl.setAttribute('data-hidden', 'true');
    }
    if (sidebarHostEl) {
      sidebarHostEl.style.setProperty('display', 'none');
    }
    if (workbenchIframe) {
      try { workbenchIframe.src = 'about:blank'; } catch {}
      workbenchIframe = null;
    }
    if (!opts.fromAuxCollapse && !opts.fromNativeTab && !opts.disposing && autoOpenedAuxSidebar && auxHostEl) {
      const hasOtherActiveTab = Boolean(
        auxHostEl.querySelector?.('.agy-aux-tab[aria-selected="true"], [data-active="true"]')
      );
      if (!hasOtherActiveTab && !isAuxCollapsed(auxHostEl)) {
        const toggleBtn = /** @type {HTMLElement | null} */ (doc?.querySelector?.('[data-testid="toggle-aux-sidebar"]'));
        if (toggleBtn && typeof toggleBtn.click === 'function') {
          toggleBtn.click();
        }
      }
      autoOpenedAuxSidebar = false;
    }
    if (!opts.disposing) {
      syncEntryChromeState(Boolean(inFlightPromise));
    }
  }

  function showWorkbench() {
    isWorkbenchOpen = true;
    closeConflictingRightSidebarPanel();
    if (auxHostEl) {
      ensureAuxSidebarExpanded();
      syncSidebarHostBounds();
    }
    if (sidebarHostEl) {
      sidebarHostEl.style.setProperty('display', 'block');
    }
    if (workbenchEl) {
      workbenchEl.setAttribute('data-hidden', 'false');
    }
    syncWorkbenchRightRailClearance();
    syncEntryChromeState(Boolean(inFlightPromise));
  }

  function createWorkbenchPanel(surface) {
    const panel = doc.createElement('div');
    panel.id = 'agy-design-workbench';
    panel.className = 'agy-design-workbench';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', tr(activeLocale, 'workbench.title'));
    panel.setAttribute('data-hidden', 'true');
    panel.setAttribute('data-surface', surface);
    panel.setAttribute('data-agy-design-workbench', 'true');
    if (surface === 'fallback') {
      panel.setAttribute('data-browser-occluder', 'true');
    }

    const header = doc.createElement('div');
    header.className = 'agy-design-header';

    const left = doc.createElement('div');
    left.className = 'agy-design-header-left';
    const brand = doc.createElement('span');
    brand.className = 'agy-design-brand';
    brand.textContent = tr(activeLocale, 'workbench.title');
    const wsPill = doc.createElement('span');
    wsPill.className = 'agy-design-ws-pill';
    wsPill.textContent = tr(activeLocale, 'workbench.wsDefault');

    const permBtn = doc.createElement('button');
    permBtn.type = 'button';
    permBtn.className = 'agy-design-perm-trigger';
    permBtn.setAttribute('data-agy-action', 'workspace-permission');
    permBtn.setAttribute('data-perm-level', workspacePermState.level);
    permBtn.setAttribute('aria-expanded', 'false');
    permBtn.setAttribute('aria-haspopup', 'dialog');
    permBtn.setAttribute('title', tr(activeLocale, 'perm.entryTitle'));
    const permDot = doc.createElement('span');
    permDot.className = 'agy-design-perm-dot';
    permDot.setAttribute('aria-hidden', 'true');
    const permLabel = doc.createElement('span');
    permLabel.className = 'agy-design-perm-label';
    permLabel.textContent = tr(activeLocale, getPermLevelKey(workspacePermState.level));
    permBtn.appendChild(permDot);
    permBtn.appendChild(permLabel);
    permBtn.addEventListener('click', () => {
      const next = !isPermPopoverOpen;
      setPermPopoverOpen(next);
      if (next) {
        void refreshWorkspacePermissionState();
      }
    });

    left.appendChild(brand);
    left.appendChild(wsPill);
    left.appendChild(permBtn);

    const actions = doc.createElement('div');
    actions.className = 'agy-design-header-actions';

    const externalBtn = doc.createElement('button');
    externalBtn.type = 'button';
    externalBtn.className = 'agy-design-btn';
    externalBtn.setAttribute('data-agy-action', 'open-external');
    externalBtn.setAttribute('aria-label', tr(activeLocale, 'workbench.openExternal'));
    externalBtn.textContent = tr(activeLocale, 'workbench.openExternal');
    externalBtn.addEventListener('click', () => {
      if (lastReadyUrl) {
        void invokeBackend('design.openExternal', [appendQueryParams(lastReadyUrl)]).catch?.(() => {});
      } else {
        void invokeBackend('design.openBrowser', [collectWorkspaceContext(ctx, doc, contextCascadeId)]).catch?.(() => {});
      }
    });

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'agy-design-btn';
    closeBtn.setAttribute('data-agy-action', 'close');
    closeBtn.setAttribute('aria-label', tr(activeLocale, 'workbench.close'));
    closeBtn.textContent = tr(activeLocale, 'workbench.close');
    closeBtn.addEventListener('click', () => hideWorkbench());

    actions.appendChild(externalBtn);
    actions.appendChild(closeBtn);

    header.appendChild(left);
    header.appendChild(actions);

    const body = doc.createElement('div');
    body.className = 'agy-design-body';

    const permPopover = doc.createElement('div');
    permPopover.id = 'agy-design-perm-popover';
    permPopover.className = 'agy-design-perm-popover';
    permPopover.setAttribute('role', 'dialog');
    permPopover.setAttribute('aria-label', tr(activeLocale, 'perm.entryTitle'));
    permPopover.setAttribute('data-hidden', 'true');

    panel.appendChild(header);
    panel.appendChild(permPopover);
    panel.appendChild(body);

    workbenchEl = panel;
    workbenchBrandEl = brand;
    workbenchWsPill = wsPill;
    workbenchPermBtn = permBtn;
    workbenchPermLabelEl = permLabel;
    workbenchPermPopover = permPopover;
    workbenchExternalBtn = externalBtn;
    workbenchCloseBtn = closeBtn;
    workbenchBody = body;
    syncWorkbenchRightRailClearance();
    return panel;
  }

  function ensureWorkbenchDom() {
    if (isDisposed) return null;
    if (workbenchEl) return workbenchEl;
    if (!doc?.createElement) return null;

    const { auxRoot, stripEl } = findAuxSidebarElements();
    if (auxRoot && typeof auxRoot.appendChild === 'function' && typeof doc.createElement('div').attachShadow === 'function') {
      if (!stopAuxStyle && ctx.styles?.inject) {
        stopAuxStyle = ctx.styles.inject('[data-agy-design-aux-host="true"] { position: relative !important; }', {
          scope: 'document',
          id: 'agy-design-aux-host'
        });
      }
      auxRoot.setAttribute('data-agy-design-aux-host', 'true');
      auxHostEl = auxRoot;
      auxStripEl = stripEl;

      const sidebarHost = doc.createElement('div');
      sidebarHost.id = 'agy-design-sidebar-host';
      sidebarHost.setAttribute('data-browser-occluder', 'true');
      sidebarHost.style.setProperty('position', 'absolute');
      sidebarHost.style.setProperty('top', '40px');
      sidebarHost.style.setProperty('left', '0');
      sidebarHost.style.setProperty('right', '0');
      sidebarHost.style.setProperty('bottom', '0');
      sidebarHost.style.setProperty('z-index', '25');
      sidebarHost.style.setProperty('display', 'none');

      const sr = sidebarHost.attachShadow({ mode: 'open' });
      const styleNode = doc.createElement('style');
      styleNode.textContent = DESIGN_STYLES;
      sr.appendChild(styleNode);

      const panel = createWorkbenchPanel('sidebar');
      sr.appendChild(panel);
      auxRoot.appendChild(sidebarHost);
      sidebarHostEl = sidebarHost;
      syncSidebarHostBounds();

      if (stripEl && typeof stripEl.addEventListener === 'function') {
        stripEl.addEventListener('click', onStripClick, true);
      }
      if (typeof globalThis.MutationObserver === 'function') {
        try {
          auxObserver = new globalThis.MutationObserver(() => {
            if (isAuxCollapsed(auxHostEl) && isWorkbenchOpen) {
              hideWorkbench({ fromAuxCollapse: true });
            }
          });
          auxObserver.observe(auxRoot, {
            attributes: true,
            attributeFilter: ['data-side-panel-open', 'data-aux-pane-open']
          });
        } catch {}
      }
      return panel;
    }

    const shadow = getShadowRoot();
    if (!shadow) return null;
    const panel = createWorkbenchPanel('fallback');
    shadow.appendChild(panel);
    return panel;
  }

  function renderWorkbenchSkeleton() {
    ensureWorkbenchDom();
    if (!workbenchEl || !workbenchBody || !doc?.createElement) return;
    lastErrorRes = null;
    showWorkbench();
    workbenchIframe = null;
    workbenchBody.innerHTML = '';

    const skel = doc.createElement('div');
    skel.className = 'agy-design-skeleton';
    skel.setAttribute('data-agy-design-skeleton', 'true');

    const status = doc.createElement('div');
    status.className = 'agy-design-skel-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.innerHTML = `${SPIN_ICON_SVG}<span>${tr(activeLocale, 'workbench.loading')}</span>`;

    const bar1 = doc.createElement('div');
    bar1.className = 'agy-design-skel-bar';
    bar1.style.setProperty('width', '42%');

    const grid = doc.createElement('div');
    grid.className = 'agy-design-skel-grid';
    for (let i = 0; i < 6; i++) {
      const card = doc.createElement('div');
      card.className = 'agy-design-skel-card';
      grid.appendChild(card);
    }

    skel.appendChild(status);
    skel.appendChild(bar1);
    skel.appendChild(grid);
    workbenchBody.appendChild(skel);
  }

  function resolveLocalizedErrorMessage(res) {
    const code = res?.code || '';
    if (code === 'PORT_OCCUPIED_BY_OTHER') {
      return tr(activeLocale, 'error.portInUse');
    }
    if (code === 'START_TIMEOUT') {
      return tr(activeLocale, 'error.startTimeout');
    }
    if (code === 'REMOTE_OR_UNMOUNTED') {
      return tr(activeLocale, 'error.remoteWorkspace');
    }
    if (code === 'FORBIDDEN_WORKSPACE_PATH') {
      return tr(activeLocale, 'error.forbiddenPath');
    }
    if (code === 'WORKSPACE_ACCESS_DENIED') {
      return tr(activeLocale, 'error.workspaceAccessDenied');
    }
    if (code === 'NO_WORKSPACE') {
      return tr(activeLocale, 'error.noWorkspace');
    }
    return res?.error || tr(activeLocale, 'error.fallbackMsg');
  }

  function renderWorkbenchError(res) {
    ensureWorkbenchDom();
    if (!workbenchEl || !workbenchBody || !doc?.createElement) return;
    lastErrorRes = res || { code: 'ERROR' };
    showWorkbench();
    workbenchIframe = null;
    workbenchBody.innerHTML = '';

    const card = doc.createElement('div');
    card.className = 'agy-design-error-card';
    card.setAttribute('role', 'alert');
    card.setAttribute('data-error-code', String(res?.code || 'ERROR'));

    const title = doc.createElement('div');
    title.className = 'agy-design-error-title';
    title.textContent = res?.code === 'PORT_OCCUPIED_BY_OTHER'
      ? tr(activeLocale, 'error.titlePort')
      : (res?.code === 'REMOTE_OR_UNMOUNTED' || res?.code === 'FORBIDDEN_WORKSPACE_PATH' || res?.code === 'WORKSPACE_ACCESS_DENIED'
        ? tr(activeLocale, 'error.titleWorkspace')
        : tr(activeLocale, 'error.titleGeneric'));

    const msg = doc.createElement('div');
    msg.className = 'agy-design-error-msg';
    msg.textContent = resolveLocalizedErrorMessage(res);

    const actions = doc.createElement('div');
    actions.className = 'agy-design-error-actions';

    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'agy-design-btn agy-design-btn-primary';
    retryBtn.textContent = tr(activeLocale, 'workbench.retry');
    retryBtn.addEventListener('click', () => {
      void triggerOpen({ forceSidebar: true });
    });
    actions.appendChild(retryBtn);

    if (res?.code === 'PORT_OCCUPIED_BY_OTHER' || res?.code === 'START_TIMEOUT') {
      const settingsBtn = doc.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.className = 'agy-design-btn';
      settingsBtn.textContent = tr(activeLocale, 'workbench.openSettings');
      settingsBtn.addEventListener('click', () => {
        void ctx.settings?.open?.('plugins').catch?.(() => {});
      });
      actions.appendChild(settingsBtn);
    }

    if (res?.code === 'WORKSPACE_ACCESS_DENIED') {
      const grantBtn = doc.createElement('button');
      grantBtn.type = 'button';
      grantBtn.className = 'agy-design-btn';
      grantBtn.setAttribute('data-agy-action', 'open-perm-from-error');
      grantBtn.textContent = tr(activeLocale, 'perm.entryTitle');
      grantBtn.addEventListener('click', () => {
        if (typeof res?.path === 'string' && res.path.trim()) {
          updatePermissionUiState({
            candidatePath: res.path.trim(),
            permission: { sandboxed: true, read: false, write: false, level: 'none' }
          });
        }
        setPermPopoverOpen(true);
      });
      actions.appendChild(grantBtn);
    }

    card.appendChild(title);
    card.appendChild(msg);
    const rawPath = typeof res?.path === 'string' ? res.path.trim() : '';
    if (rawPath && (res?.code === 'REMOTE_OR_UNMOUNTED' || res?.code === 'FORBIDDEN_WORKSPACE_PATH' || res?.code === 'WORKSPACE_ACCESS_DENIED')) {
      const pathEl = doc.createElement('div');
      pathEl.className = 'agy-design-error-path';
      pathEl.setAttribute('data-error-path', 'true');
      const truncatedPath = rawPath.length > 240 ? `${rawPath.slice(0, 237)}...` : rawPath;
      pathEl.textContent = res?.source ? `${truncatedPath} (${res.source})` : truncatedPath;
      card.appendChild(pathEl);
    }
    card.appendChild(actions);
    workbenchBody.appendChild(card);
  }

  function mountWorkbenchIframe(url, workspaceName) {
    ensureWorkbenchDom();
    if (!workbenchEl || !workbenchBody || !doc?.createElement) return;
    lastErrorRes = null;
    lastWorkspaceName = workspaceName || '';
    showWorkbench();
    if (workbenchWsPill) {
      workbenchWsPill.textContent = lastWorkspaceName || tr(activeLocale, 'workbench.wsEmpty');
    }
    workbenchBody.innerHTML = '';

    const fullUrl = appendQueryParams(url);
    const frame = doc.createElement('iframe');
    frame.className = 'agy-design-iframe';
    frame.setAttribute('allow', 'clipboard-read; clipboard-write');
    frame.setAttribute('title', tr(activeLocale, 'workbench.title'));
    frame.src = fullUrl;
    workbenchIframe = frame;
    workbenchBody.appendChild(frame);

    // 1.5s CSP / iframe handshake fallback to system browser (real browser DOM only)
    clearTrackedTimer(cspFallbackTimer);
    if (typeof globalThis.window !== 'undefined' && mountOptions.disableCspFallback !== true) {
      cspFallbackTimer = trackTimer(() => {
        cspFallbackTimer = null;
        if (isWorkbenchOpen && workbenchIframe === frame) {
          void invokeBackend('design.openExternal', [fullUrl]).catch?.(() => {});
        }
      }, CSP_HANDSHAKE_TIMEOUT_MS);
    }
  }

  function refreshLocalizedChrome() {
    setCapsuleBusy(Boolean(inFlightPromise));
    if (workbenchBrandEl) {
      workbenchBrandEl.textContent = tr(activeLocale, 'workbench.title');
    }
    if (workbenchExternalBtn) {
      workbenchExternalBtn.textContent = tr(activeLocale, 'workbench.openExternal');
    }
    if (workbenchCloseBtn) {
      workbenchCloseBtn.textContent = tr(activeLocale, 'workbench.close');
    }
    if (workbenchWsPill && !lastWorkspaceName) {
      workbenchWsPill.textContent = isWorkbenchOpen
        ? tr(activeLocale, 'workbench.wsEmpty')
        : tr(activeLocale, 'workbench.wsDefault');
    }
    updatePermissionUiState();
    if (lastErrorRes && isWorkbenchOpen && !workbenchIframe) {
      renderWorkbenchError(lastErrorRes);
    } else if (isWorkbenchOpen && !workbenchIframe && workbenchBody?.querySelector?.('[data-agy-design-skeleton="true"]')) {
      renderWorkbenchSkeleton();
    }
    if (workbenchIframe?.contentWindow) {
      try {
        workbenchIframe.contentWindow.postMessage({
          type: 'agy-design:locale-changed',
          locale: activeLocale
        }, '*');
      } catch {}
    }
  }

  function applyLocalePayload(payload, markExplicit = true) {
    const next = extractLocaleFromPayload(payload);
    if (!next) return;
    if (markExplicit) hasExplicitLocale = true;
    if (next === activeLocale) return;
    activeLocale = next;
    refreshLocalizedChrome();
  }

  async function handlePromptDelivery(starter) {
    if (!starter) return { ok: false, fallback: 'clipboard' };
    const busy = Boolean(ctx.hostDom?.isAssistantBusy?.());
    if (!busy && typeof ctx.hostDom?.sendText === 'function') {
      const sent = ctx.hostDom.sendText(starter);
      if (sent) {
        // Keep right sidebar workbench open alongside left conversation pane
        return { ok: true, outcome: 'chat' };
      }
    }
    if (typeof globalThis.navigator?.clipboard?.writeText === 'function') {
      try {
        await globalThis.navigator.clipboard.writeText(starter);
      } catch {}
    }
    return { ok: false, fallback: 'clipboard', starter };
  }

  async function triggerOpen(opts = {}) {
    const mode = opts.forceSidebar ? 'sidebar' : settings.openMode;
    if (inFlightPromise) {
      if (mode !== 'browser' && workbenchEl && !isWorkbenchOpen) {
        showWorkbench();
      }
      return inFlightPromise;
    }

    // Success-only 2000ms throttle: immediately focus ready workbench
    if (lastSuccessOpenAt > 0 && (Date.now() - lastSuccessOpenAt) < SUCCESS_THROTTLE_MS && lastReadyUrl) {
      if (mode === 'browser') {
        void invokeBackend('design.openExternal', [appendQueryParams(lastReadyUrl)]).catch?.(() => {});
      } else {
        mountWorkbenchIframe(lastReadyUrl, lastWorkspaceName);
      }
      return { ok: true, throttled: true, url: lastReadyUrl };
    }

    // Immediate <=16ms synchronous visual feedback
    setCapsuleBusy(true);
    if (mode !== 'browser') {
      renderWorkbenchSkeleton();
    }

    inFlightPromise = (async () => {
      let timerId = null;
      try {
        // Yield a microtask so synchronous click feedback paints immediately
        // without blocking on DOM context scanning or bridge fetch() cold init.
        await Promise.resolve();
        if (isDisposed) {
          return { ok: false, code: 'DISPOSED' };
        }
        const clickCtx = collectWorkspaceContext(ctx, doc, contextCascadeId);
        const res = await Promise.race([
          invokeBackend('design.prepareWorkbench', [clickCtx]),
          new Promise((resolve) => {
            timerId = trackTimer(() => {
              resolve({
                ok: false,
                code: 'START_TIMEOUT',
                error: tr(activeLocale, 'error.startTimeout')
              });
            }, WORKBENCH_TIMEOUT_MS + 300);
          })
        ]);
        clearTrackedTimer(timerId);

        if (!hasExplicitLocale && res?.hostLocale) {
          applyLocalePayload({ locale: res.hostLocale }, false);
        }

        if (!res || !res.ok || !res.url) {
          lastSuccessOpenAt = 0;
          if (res?.code === 'WORKSPACE_ACCESS_DENIED') {
            updatePermissionUiState({
              candidatePath: res.path || '',
              permission: { sandboxed: true, read: false, write: false, level: 'none' }
            });
          }
          if (mode !== 'browser') {
            renderWorkbenchError(res);
          }
          return res || { ok: false, code: 'UNKNOWN_ERROR' };
        }

        lastReadyUrl = res.url;
        lastWorkspaceRoot = res.workspaceRoot || '';
        lastCandidateWorkspacePath = res.candidatePath || res.workspaceRoot || '';
        lastSuccessOpenAt = Date.now();
        updatePermissionUiState({
          workspaceRoot: lastWorkspaceRoot,
          candidatePath: lastCandidateWorkspacePath,
          permission: res.workspacePermission
        });

        if (mode === 'browser') {
          await invokeBackend('design.openExternal', [appendQueryParams(res.url)]);
        } else {
          mountWorkbenchIframe(res.url, res.workspaceName || '');
          if (res.warning?.code === 'WORKSPACE_ACCESS_DENIED' && opts.autoOpenPermPopover !== false) {
            permFeedback = { text: tr(activeLocale, 'perm.bannerUnauthedHint'), tone: 'info' };
            setPermPopoverOpen(true);
          }
        }
        return res;
      } catch (err) {
        clearTrackedTimer(timerId);
        lastSuccessOpenAt = 0;
        const failRes = {
          ok: false,
          code: 'OPEN_FAILED',
          error: err?.message || String(err)
        };
        if (mode !== 'browser') {
          renderWorkbenchError(failRes);
        }
        return failRes;
      } finally {
        inFlightPromise = null;
        setCapsuleBusy(false);
      }
    })();

    return inFlightPromise;
  }

  function syncTopbarUnit() {
    if (!settings.showTopbarButton) {
      if (typeof stopUnit === 'function') {
        try { stopUnit(); } catch {}
        stopUnit = null;
      }
      return;
    }
    if (!stopUnit) {
      stopUnit = ctx.topbar.registerUnit({
        id: 'design',
        order: 48,
        label: tr(activeLocale, 'unit.label'),
        iconSvg: DESIGN_ICON_SVG,
        title: tr(activeLocale, 'unit.title'),
        onClick() {
          void triggerOpen();
        }
      });
    }
  }

  function disposeRightSidebarEntry() {
    if (!rightSidebarHandle) {
      lastRightSidebarSig = '';
      return;
    }
    const handle = rightSidebarHandle;
    rightSidebarHandle = null;
    lastRightSidebarSig = '';
    try {
      const res = handle.dispose?.();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {}
  }

  function syncRightSidebarEntry() {
    if (isDisposed) return;
    if (!settings.showRightSidebarEntry || typeof ctx?.rightSidebar?.registerEntry !== 'function') {
      disposeRightSidebarEntry();
      syncWorkbenchRightRailClearance();
      return;
    }
    if (!rightSidebarHandle) {
      const busy = Boolean(inFlightPromise);
      const active = Boolean(isWorkbenchOpen && settings.openMode !== 'browser');
      const label = tr(activeLocale, 'rightSidebar.label');
      const title = busy
        ? tr(activeLocale, 'unit.openingTitle')
        : (active ? tr(activeLocale, 'rightSidebar.closeTitle') : tr(activeLocale, 'sidebarNav.title'));
      const tone = (busy || active) ? 'accent' : '';
      const iconSvg = busy ? SPIN_ICON_SVG : DESIGN_ICON_SVG;
      try {
        rightSidebarHandle = ctx.rightSidebar.registerEntry({
          id: RIGHT_SIDEBAR_ENTRY_ID,
          order: 48,
          label,
          title,
          iconSvg,
          tone,
          onClick() {
            handleEntryToggleClick();
          }
        });
        lastRightSidebarSig = `${activeLocale}|${busy ? '1' : '0'}|${active ? '1' : '0'}|${label}|${title}|${tone}`;
      } catch {
        rightSidebarHandle = null;
        lastRightSidebarSig = '';
      }
    } else {
      updateRightSidebarEntryChrome(Boolean(inFlightPromise));
    }
    syncWorkbenchRightRailClearance();
  }

  function findEnhancedSidebarNav() {
    if (!doc) return { hostEl: null, sr: null, navEl: null };
    const hostEl = doc.getElementById?.(LEFT_SIDEBAR_HOST_ID)
      || doc.querySelector?.(`#${LEFT_SIDEBAR_HOST_ID}`)
      || null;
    const sr = hostEl?.shadowRoot || null;
    const navEl = sr?.querySelector?.('nav.agy-sb-nav[data-section="sidebar-nav"]')
      || sr?.querySelector?.('nav.agy-sb-nav')
      || null;
    return { hostEl, sr, navEl };
  }

  function disconnectLeftSidebarShadowObserver() {
    if (leftSidebarShadowObserver) {
      try { leftSidebarShadowObserver.disconnect(); } catch {}
      leftSidebarShadowObserver = null;
    }
    observedLeftSidebarShadowRoot = null;
  }

  function disconnectLeftSidebarDocObserver() {
    if (leftSidebarDocObserver) {
      try { leftSidebarDocObserver.disconnect(); } catch {}
      leftSidebarDocObserver = null;
    }
  }

  function stopLeftSidebarWatchers() {
    disconnectLeftSidebarShadowObserver();
    disconnectLeftSidebarDocObserver();
  }

  function unmountLeftSidebarNavEntry() {
    disconnectLeftSidebarShadowObserver();
    if (leftSidebarNavBtnEl && typeof leftSidebarNavBtnEl.remove === 'function') {
      try { leftSidebarNavBtnEl.remove(); } catch {}
    }
    if (leftSidebarNavStyleEl && typeof leftSidebarNavStyleEl.remove === 'function') {
      try { leftSidebarNavStyleEl.remove(); } catch {}
    }
    if (leftSidebarShadowRoot && typeof leftSidebarShadowRoot.querySelector === 'function') {
      try {
        const staleBtn = leftSidebarShadowRoot.querySelector(`#${LEFT_SIDEBAR_NAV_BTN_ID}`);
        staleBtn?.remove?.();
        const staleStyle = leftSidebarShadowRoot.querySelector(`#${LEFT_SIDEBAR_NAV_STYLE_ID}`);
        staleStyle?.remove?.();
      } catch {}
    }
    leftSidebarHostEl = null;
    leftSidebarShadowRoot = null;
    leftSidebarNavEl = null;
    leftSidebarNavStyleEl = null;
    leftSidebarNavBtnEl = null;
    leftSidebarNavIconEl = null;
    leftSidebarNavLabelEl = null;
    leftSidebarLastBusyIcon = null;
  }

  function ensureLeftSidebarDocObserver() {
    if (isDisposed || !settings.showLeftSidebarEntry) return;
    if (leftSidebarDocObserver) return;
    if (typeof globalThis.MutationObserver !== 'function') return;
    if (doc?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1') return;
    const target = doc?.body || doc?.documentElement || null;
    if (!target) return;
    try {
      leftSidebarDocObserver = new globalThis.MutationObserver(() => {
        if (!isDisposed) syncLeftSidebarNavEntry();
      });
      leftSidebarDocObserver.observe(target, { childList: true, subtree: true });
    } catch {
      leftSidebarDocObserver = null;
    }
  }

  function ensureLeftSidebarShadowObserver(sr) {
    if (!sr || typeof globalThis.MutationObserver !== 'function') return;
    if (leftSidebarShadowObserver && observedLeftSidebarShadowRoot === sr) return;
    disconnectLeftSidebarShadowObserver();
    try {
      leftSidebarShadowObserver = new globalThis.MutationObserver(() => {
        if (!isDisposed) syncLeftSidebarNavEntry();
      });
      leftSidebarShadowObserver.observe(sr, { childList: true });
      observedLeftSidebarShadowRoot = sr;
    } catch {
      leftSidebarShadowObserver = null;
      observedLeftSidebarShadowRoot = null;
    }
  }

  function syncLeftSidebarNavEntry() {
    if (isDisposed) return false;
    if (!settings.showLeftSidebarEntry) {
      stopLeftSidebarWatchers();
      unmountLeftSidebarNavEntry();
      return false;
    }
    ensureLeftSidebarDocObserver();
    const { hostEl, sr, navEl } = findEnhancedSidebarNav();
    if (!sr || !navEl) {
      if (leftSidebarNavBtnEl) {
        unmountLeftSidebarNavEntry();
      }
      if (sr) {
        ensureLeftSidebarShadowObserver(sr);
      }
      return false;
    }
    if (
      leftSidebarNavBtnEl
      && (leftSidebarNavBtnEl.parentElement || leftSidebarNavBtnEl.parentNode) === navEl
      && leftSidebarShadowRoot === sr
    ) {
      ensureLeftSidebarShadowObserver(sr);
      updateLeftSidebarNavChrome(Boolean(inFlightPromise));
      return true;
    }
    if (!doc?.createElement) return false;
    if (typeof sr.querySelector === 'function') {
      try {
        sr.querySelector(`#${LEFT_SIDEBAR_NAV_BTN_ID}`)?.remove?.();
        sr.querySelector(`#${LEFT_SIDEBAR_NAV_STYLE_ID}`)?.remove?.();
      } catch {}
    }
    const styleEl = doc.createElement('style');
    styleEl.id = LEFT_SIDEBAR_NAV_STYLE_ID;
    styleEl.setAttribute('data-agy-plugin', 'agy-daddy.design');
    styleEl.textContent = LEFT_SIDEBAR_NAV_STYLES;
    sr.appendChild(styleEl);

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.id = LEFT_SIDEBAR_NAV_BTN_ID;
    btn.className = 'agy-sb-nav-btn';
    btn.setAttribute('data-agy-plugin', 'agy-daddy.design');
    btn.setAttribute('data-agy-design-nav', 'true');
    btn.setAttribute('data-action', 'open-design');
    btn.setAttribute('data-nav-item', 'design');
    btn.setAttribute('data-active', 'false');

    const iconSpan = doc.createElement('span');
    iconSpan.className = 'agy-sb-node-icon';
    iconSpan.setAttribute('data-agy-design-nav-icon', 'true');

    const labelSpan = doc.createElement('span');
    labelSpan.className = 'agy-sb-label';
    labelSpan.setAttribute('data-agy-design-nav-label', 'true');

    btn.appendChild(iconSpan);
    btn.appendChild(labelSpan);
    btn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      handleEntryToggleClick();
    });
    navEl.appendChild(btn);

    leftSidebarHostEl = hostEl;
    leftSidebarShadowRoot = sr;
    leftSidebarNavEl = navEl;
    leftSidebarNavStyleEl = styleEl;
    leftSidebarNavBtnEl = btn;
    leftSidebarNavIconEl = iconSpan;
    leftSidebarNavLabelEl = labelSpan;
    leftSidebarLastBusyIcon = null;
    ensureLeftSidebarShadowObserver(sr);
    updateLeftSidebarNavChrome(Boolean(inFlightPromise));
    return true;
  }

  // Subscribe to host locale + zh-cn plugin locale sticky state first
  const stopHostLocaleSub = ctx.state?.subscribe?.('state:host.locale@1', (val) => {
    applyLocalePayload(val, true);
  });
  const stopZhLangSub = ctx.state?.subscribe?.('state:zh-cn.lang@1', (val) => {
    applyLocalePayload(val, true);
  });

  if (typeof ctx.state?.get === 'function') {
    try {
      applyLocalePayload(ctx.state.get('state:host.locale@1'), true);
      if (!hasExplicitLocale) {
        applyLocalePayload(ctx.state.get('state:zh-cn.lang@1'), true);
      }
    } catch {}
  }

  syncTopbarUnit();
  syncRightSidebarEntry();
  syncLeftSidebarNavEntry();

  // Subscriptions: host theme, context cascadeId, prompt/workbench events, settings
  const stopThemeSub = ctx.state?.subscribe?.('state:host.theme@1', (val) => {
    if (val?.effectiveMode === 'dark' || val?.effectiveMode === 'light') {
      effectiveScheme = val.effectiveMode;
      if (workbenchIframe?.contentWindow) {
        try {
          workbenchIframe.contentWindow.postMessage({
            type: 'agy-design:set-scheme',
            scheme: effectiveScheme
          }, '*');
        } catch {}
      }
    }
  });

  const stopContextSub = ctx.state?.subscribe?.('state:context.snapshot@1', (snap) => {
    const cid = typeof snap?.cascadeId === 'string' ? snap.cascadeId.trim() : '';
    if (cid) contextCascadeId = cid;
  });

  const stopOpenEvent = ctx.events?.on?.('design:open-workbench@1', (payload) => {
    if (settings.openMode !== 'browser' && payload?.url) {
      lastReadyUrl = payload.url;
      mountWorkbenchIframe(payload.url, payload.workspaceName || '');
    }
  });

  const stopPromptEvent = ctx.events?.on?.('design:prompt-request@1', (payload) => {
    if (payload?.starter) {
      void handlePromptDelivery(payload.starter);
    }
  });

  const stopHostDomSub = ctx.events?.on?.('host:dom-mutated@1', () => {
    syncLeftSidebarNavEntry();
  });

  const stopSidebarViewSub = ctx.events?.on?.('sidebar:view-mode-changed@1', () => {
    syncLeftSidebarNavEntry();
  });

  const stopSidebarHealthSub = ctx.state?.subscribe?.('state:sidebar.health@1', () => {
    syncLeftSidebarNavEntry();
  });

  const stopSettingsSub = ctx.settings?.onChange?.((nextValues) => {
    settings = normalizeSettings(nextValues);
    syncTopbarUnit();
    syncRightSidebarEntry();
    syncLeftSidebarNavEntry();
  });

  const onMessage = (ev) => {
    const data = ev?.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'agy-design:ready') {
      clearTrackedTimer(cspFallbackTimer);
      cspFallbackTimer = null;
      if (workbenchIframe?.contentWindow) {
        try {
          workbenchIframe.contentWindow.postMessage({
            type: 'agy-design:locale-changed',
            locale: activeLocale
          }, '*');
        } catch {}
      }
      return;
    }
    if (data.type === 'agy-design:open-permission-panel') {
      if (data.access === 'write' && workspacePermState.level === 'read-only') {
        permFeedback = { text: tr(activeLocale, 'perm.writeRequiredHint'), tone: 'info' };
      } else if (workspacePermState.level === 'none') {
        permFeedback = { text: tr(activeLocale, 'perm.bannerUnauthedHint'), tone: 'info' };
      }
      setPermPopoverOpen(true);
      void refreshWorkspacePermissionState();
      return;
    }
    if (data.type === 'agy-design:open-external' && data.url) {
      void invokeBackend('design.openExternal', [data.url]);
      return;
    }
    if ((data.type === 'agy-design:prompt-request' || data.type === 'agy-design:prompt') && data.starter) {
      void handlePromptDelivery(data.starter).then((res) => {
        try {
          workbenchIframe?.contentWindow?.postMessage?.({
            type: 'agy-design:prompt-reply',
            reqId: data.reqId,
            ...res
          }, '*');
        } catch {}
      });
    }
  };

  const onKeyDown = (ev) => {
    if (ev?.key === 'Escape' && isWorkbenchOpen) {
      ev.preventDefault?.();
      if (isPermPopoverOpen) {
        setPermPopoverOpen(false);
        return;
      }
      hideWorkbench();
      return;
    }
    if (settings.shortcut && matchesShortcut(ev, settings.shortcut)) {
      ev.preventDefault?.();
      if (isWorkbenchOpen) hideWorkbench();
      else void triggerOpen();
    }
  };

  const scheduleWorkspaceRefresh = () => {
    clearTrackedTimer(wsDebounceTimer);
    wsDebounceTimer = trackTimer(() => {
      wsDebounceTimer = null;
      syncLeftSidebarNavEntry();
      void refreshWorkspacePermissionState({ fallbackResolve: true });
    }, 300);
  };

  // 若刚刚因授权/撤销触发宿主热重载，平滑重开工作台并展示结果提示
  const pendingReopen = consumeReopenGrantMarker();
  if (pendingReopen && settings.openMode !== 'browser') {
    trackTimer(() => {
      if (isDisposed) return;
      void triggerOpen({ forceSidebar: true, autoOpenPermPopover: false }).then(() => {
        if (isDisposed) return;
        const isRevoke = pendingReopen.actionMode === 'revoke';
        const level = workspacePermState.level;
        if (isRevoke) {
          permFeedback = { text: tr(activeLocale, 'perm.feedbackRevoked'), tone: 'info' };
        } else if (level === 'read-write' || (pendingReopen.access === 'read' && level === 'read-only')) {
          permFeedback = {
            text: tr(activeLocale, pendingReopen.access === 'read' ? 'perm.feedbackApprovedRead' : 'perm.feedbackApprovedWrite'),
            tone: 'info'
          };
        }
        if (permFeedback.text) setPermPopoverOpen(true);
      }).catch?.(() => {});
    }, 120);
  }

  const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null;
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('message', onMessage);
    win.addEventListener('focus', scheduleWorkspaceRefresh);
  }
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('keydown', onKeyDown, true);
  }

  disposers.push(
    stopHostLocaleSub,
    stopZhLangSub,
    stopThemeSub,
    stopContextSub,
    stopOpenEvent,
    stopPromptEvent,
    stopHostDomSub,
    stopSidebarViewSub,
    stopSidebarHealthSub,
    stopSettingsSub,
    stopShadowStyles,
    () => { if (typeof stopAuxStyle === 'function') stopAuxStyle(); stopAuxStyle = null; },
    () => { if (typeof stopUnit === 'function') stopUnit(); stopUnit = null; },
    () => { disposeRightSidebarEntry(); },
    () => {
      stopLeftSidebarWatchers();
      unmountLeftSidebarNavEntry();
    },
    () => {
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('message', onMessage);
        win.removeEventListener('focus', scheduleWorkspaceRefresh);
      }
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('keydown', onKeyDown, true);
      }
    },
    () => {
      for (const tid of Array.from(activeTimers)) {
        clearTimeout(tid);
      }
      activeTimers.clear();
      cspFallbackTimer = null;
      wsDebounceTimer = null;
    },
    () => {
      isDisposed = true;
      hideWorkbench({ disposing: true });
      cleanupAuxListeners();
      if (sidebarHostEl && typeof sidebarHostEl.remove === 'function') {
        sidebarHostEl.remove();
      }
      if (workbenchEl && typeof workbenchEl.remove === 'function') {
        workbenchEl.remove();
      }
      sidebarHostEl = null;
      workbenchEl = null;
      workbenchBrandEl = null;
      workbenchWsPill = null;
      workbenchPermBtn = null;
      workbenchPermLabelEl = null;
      workbenchPermPopover = null;
      workbenchExternalBtn = null;
      workbenchCloseBtn = null;
      workbenchBody = null;
      workbenchIframe = null;
    }
  );
}

function dispose() {
  for (const fn of disposers.splice(0)) {
    try { if (typeof fn === 'function') fn(); } catch {}
  }
}

module.exports = {
  mount,
  dispose,
  normalizeSettings,
  matchesShortcut,
  collectWorkspaceContext
};
