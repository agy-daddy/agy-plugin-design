// Open Artifacts Harness Bridge for Agy Design Studio
// Connects Agy-Daddy host plugin to the unified local Open Artifacts daemon via @openartifactsai/harness-kit.
import fs from 'node:fs';
import path from 'node:path';
import {
  createHarness,
  daemonHealth,
  readDaemon,
  restartDaemon,
  stopDaemon
} from './vendor/harness-kit.mjs';
import {
  discoverLocalRuntime,
  ensureRuntime,
  getRuntimeStatus,
  readRuntimeManifest
} from './runtime-manager.mjs';
import {
  SKILLS,
  canAccessFs,
  detectArtifactTypeInDir,
  normalizeTypeId,
  resolveOpenArtifactsHome
} from './skills-meta.mjs';

const HARNESS_ID = 'agy-design';
const AGENT_NAME = 'Antigravity';

function readJsonQuiet(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Keep Open Artifacts default homeWorkspace / user type root / runtime update policy
 * strictly inside the authorized plugin data directory so Node --permission never
 * hits ERR_ACCESS_DENIED on ~/OpenArtifacts, ~/.agents/artifact-types, or /Library.
 */
export function ensureSandboxSafeOpenArtifactsConfig(home, envObj = process.env) {
  if (!home) return { homeWorkspace: '', userTypes: '' };
  const targetEnv = envObj && typeof envObj === 'object' ? envObj : process.env;
  const homeWorkspace = String(targetEnv.OPEN_ARTIFACTS_HOME_WORKSPACE || '').trim() || path.join(home, 'home-workspace');
  const userTypes = String(targetEnv.OPEN_ARTIFACTS_USER_TYPES || '').trim() || path.join(home, 'user-types');

  if (!targetEnv.OPEN_ARTIFACTS_HOME_WORKSPACE) targetEnv.OPEN_ARTIFACTS_HOME_WORKSPACE = homeWorkspace;
  if (!targetEnv.OPEN_ARTIFACTS_USER_TYPES) targetEnv.OPEN_ARTIFACTS_USER_TYPES = userTypes;
  if (!targetEnv.OPEN_ARTIFACTS_RUNTIME_UPDATE) targetEnv.OPEN_ARTIFACTS_RUNTIME_UPDATE = 'off';

  if (canAccessFs(home, 'write')) {
    try { fs.mkdirSync(homeWorkspace, { recursive: true }); } catch {}
    try { fs.mkdirSync(userTypes, { recursive: true }); } catch {}
    const settingsPath = path.join(home, 'settings.json');
    const saved = readJsonQuiet(settingsPath);
    const next = saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...saved } : {};
    let dirty = false;

    const existingHomeWs = typeof next.homeWorkspace === 'string' ? next.homeWorkspace.trim() : '';
    if (!existingHomeWs || existingHomeWs.startsWith('~') || !canAccessFs(existingHomeWs, 'read')) {
      next.homeWorkspace = homeWorkspace;
      dirty = true;
    }

    const existingTypeRoots = next.typeRoots && typeof next.typeRoots === 'object' && !Array.isArray(next.typeRoots)
      ? { ...next.typeRoots }
      : {};
    const existingUserTypes = typeof existingTypeRoots.user === 'string' ? existingTypeRoots.user.trim() : '';
    if (!existingUserTypes || existingUserTypes.startsWith('~') || !canAccessFs(existingUserTypes, 'read')) {
      existingTypeRoots.user = userTypes;
      next.typeRoots = existingTypeRoots;
      dirty = true;
    }

    if (dirty) {
      try { writeJsonAtomic(settingsPath, next); } catch {}
    }
  }

  return { homeWorkspace, userTypes };
}

async function probeDaemonTypesAccessDenied(info) {
  if (!info?.url) return false;
  try {
    const resp = await fetch(`${String(info.url).replace(/\/+$/, '')}/api/open-artifacts.types`, {
      signal: AbortSignal.timeout(700)
    });
    if (resp.ok) return false;
    const json = await resp.json().catch(() => null);
    return Boolean(json && typeof json === 'object' && 'code' in json && json.code === 'ERR_ACCESS_DENIED');
  } catch {
    return false;
  }
}

export function scanLegacyDesignProjects(workspaceRoot) {
  if (!workspaceRoot || !canAccessFs(workspaceRoot, 'read')) return [];
  const out = [];
  const roots = [
    path.join(workspaceRoot, '.design'),
    path.join(workspaceRoot, 'artifacts')
  ];
  const seen = new Set();

  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const full = path.join(base, ent.name);
      if (seen.has(full)) continue;
      const typeId = detectArtifactTypeInDir(full);
      if (!typeId) continue;
      seen.add(full);

      const meta = SKILLS.find((s) => s.id === typeId);
      let title = ent.name;
      if (meta?.titlePath) {
        const json = readJsonQuiet(path.join(full, meta.titlePath[0]));
        if (json && typeof json[meta.titlePath[1]] === 'string' && json[meta.titlePath[1]].trim()) {
          title = json[meta.titlePath[1]].trim();
        }
      }
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(full).mtimeMs; } catch {}
      out.push({
        id: `local:${Buffer.from(full).toString('base64url')}`,
        url: '',
        viewUrl: '',
        title,
        type: typeId,
        skill: meta?.legacyId || typeId,
        path: full,
        workspaceRoot,
        inCurrentWorkspace: true,
        source: base.endsWith(`${path.sep}.design`) ? 'legacy-design' : 'workspace-artifacts',
        updatedAt: mtimeMs
      });
    }
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

export function createOpenArtifactsBridge(options = {}) {
  const getHome = () => resolveOpenArtifactsHome({
    pluginDataDir: options.pluginDataDir,
    env: options.env || process.env,
    homeDir: options.homeDir,
    preferIsolated: options.preferIsolated
  });

  let harness = null;
  let connectPromise = null;
  let daemonInfo = null;
  let lastError = '';
  let activeSessionId = 'agy-design-default';
  let activeWorkspaceRoot = '';
  let activeWorkspaceTitle = '';
  let lastOpenedArtifact = null;

  function buildEmbedOrigins() {
    const origins = [];
    const shellOrigin = typeof options.getShellOrigin === 'function' ? options.getShellOrigin() : (options.shellOrigin || '');
    if (shellOrigin) origins.push(shellOrigin);
    if (Array.isArray(options.extraOrigins)) {
      for (const o of options.extraOrigins) {
        if (o && !origins.includes(o)) origins.push(o);
      }
    }
    return origins;
  }

  async function probeDaemonQuick() {
    const home = getHome();
    if (!canAccessFs(home, 'read')) return null;
    try {
      const info = await readDaemon(home);
      if (!info?.url) return null;
      const health = await daemonHealth(info, 700);
      if (health && (health.ok === true || health.openArtifacts || health.openArtifact || health.version)) {
        daemonInfo = { ...info, version: health.version || info.version || '' };
        return daemonInfo;
      }
    } catch {}
    return null;
  }

  async function ensureConnected(connectOpts = {}) {
    if (harness) {
      const alive = await probeDaemonQuick();
      if (alive) {
        return { ok: true, connected: true, daemon: alive, home: getHome() };
      }
      try { await harness.close(); } catch {}
      harness = null;
      daemonInfo = null;
    }

    if (connectPromise) return connectPromise;

    connectPromise = (async () => {
      const home = getHome();
      const manifest = readRuntimeManifest(options.manifestPath);
      ensureSandboxSafeOpenArtifactsConfig(home, options.env || process.env);

      // 1. Check if a daemon is already running (e.g. fake daemon in tests or existing shared daemon)
      let running = await probeDaemonQuick();
      if (running && await probeDaemonTypesAccessDenied(running)) {
        try { await stopDaemon({ home }); } catch {}
        running = null;
        daemonInfo = null;
      }
      let runtime = null;

      if (!running) {
        runtime = discoverLocalRuntime({
          home,
          manifest,
          env: options.env || process.env,
          homeDir: options.homeDir,
          scanShared: options.scanShared
        });
        if (!runtime && connectOpts.download === true) {
          runtime = await ensureRuntime({
            home,
            manifestPath: options.manifestPath,
            env: options.env || process.env,
            homeDir: options.homeDir,
            scanShared: options.scanShared,
            download: true
          });
        }
        if (!runtime) {
          lastError = 'RUNTIME_NOT_INSTALLED';
          return {
            ok: false,
            code: 'RUNTIME_NOT_INSTALLED',
            home,
            runtimeStatus: getRuntimeStatus({
              home,
              manifestPath: options.manifestPath,
              env: options.env || process.env,
              homeDir: options.homeDir,
              scanShared: options.scanShared
            })
          };
        }
      }

      try {
        const harnessFactory = options.createHarnessFn || createHarness;
        const client = await harnessFactory({
          harness: HARNESS_ID,
          agentName: AGENT_NAME,
          home,
          ...(runtime ? { runtime: { dir: runtime.dir, version: runtime.version, update: 'bundled' } } : {}),
          daemon: { endWithApp: process.platform === 'win32' },
          embed: {
            origins: buildEmbedOrigins(),
            mode: 'frame',
            remote: 'ask'
          },
          wake: async (payload) => {
            try {
              const delivered = await options.onWake?.(payload);
              return delivered === false ? 'failed' : 'delivered';
            } catch {
              return 'failed';
            }
          },
          open: async (request) => {
            lastOpenedArtifact = {
              url: request?.url || '',
              viewUrl: request?.viewUrl || '',
              embedUrl: request?.embedUrl || request?.viewUrl || '',
              title: request?.title || '',
              session: request?.session || null,
              openedAt: Date.now()
            };
            try {
              const handled = await options.onOpen?.(lastOpenedArtifact);
              return handled !== false;
            } catch {
              return false;
            }
          }
        });

        harness = client;
        lastError = '';
        const fallbackInfo = await readDaemon(home).catch(() => null);
        running = (await probeDaemonQuick()) || {
          url: client?.daemon?.url || fallbackInfo?.url || '',
          port: client?.daemon?.port || fallbackInfo?.port || 0,
          version: client?.daemon?.version || runtime?.version || manifest.version
        };
        daemonInfo = running;

        if (activeWorkspaceRoot) {
          await attachWorkspace(activeWorkspaceRoot, activeWorkspaceTitle, activeSessionId);
        }

        return { ok: true, connected: true, daemon: daemonInfo, home };
      } catch (err) {
        lastError = err?.message || String(err);
        return {
          ok: false,
          code: 'DAEMON_CONNECT_FAILED',
          error: lastError,
          home
        };
      }
    })();

    try {
      return await connectPromise;
    } finally {
      connectPromise = null;
    }
  }

  async function attachWorkspace(workspaceRoot, title = '', sessionId = '') {
    activeWorkspaceRoot = String(workspaceRoot || '').trim();
    activeWorkspaceTitle = String(title || (activeWorkspaceRoot ? path.basename(activeWorkspaceRoot) : '')).trim();
    if (sessionId) activeSessionId = String(sessionId).trim();
    if (!harness || !activeWorkspaceRoot) return { ok: false, skipped: true };
    try {
      await harness.attach({
        session: activeSessionId,
        workspace: activeWorkspaceRoot,
        title: activeWorkspaceTitle || 'Antigravity'
      });
      return { ok: true, session: activeSessionId, workspace: activeWorkspaceRoot };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  async function listArtifacts({ workspaceRoot = '' } = {}) {
    const ws = String(workspaceRoot || activeWorkspaceRoot || '').trim();
    const legacyItems = ws ? scanLegacyDesignProjects(ws) : [];
    const daemonItems = [];

    if (harness) {
      try {
        const res = await harness.call('Artifact', { action: 'list' }, {
          session: activeSessionId,
          ...(ws ? { workspace: ws } : {})
        });
        const rawList = Array.isArray(res?.artifacts)
          ? res.artifacts
          : (Array.isArray(res?.items) ? res.items : []);
        for (const item of rawList) {
          if (!item || typeof item !== 'object') continue;
          const itemPath = String(item.root || item.path || '');
          const typeId = normalizeTypeId(item.type || item.kind || '');
          const meta = SKILLS.find((s) => s.id === typeId);
          daemonItems.push({
            id: String(item.id || item.url || itemPath),
            url: item.url || (item.id ? `open-artifacts://artifact/${item.id}` : ''),
            viewUrl: item.viewUrl || (daemonInfo?.url && item.id ? `${daemonInfo.url.replace(/\/+$/, '')}/a/${encodeURIComponent(item.id)}` : ''),
            title: String(item.title || item.name || path.basename(itemPath || 'Untitled')),
            type: typeId || String(item.type || ''),
            skill: meta?.legacyId || typeId,
            path: itemPath,
            workspaceRoot: item.workspace || '',
            inCurrentWorkspace: Boolean(ws && itemPath && path.resolve(itemPath).startsWith(path.resolve(ws))),
            source: 'open-artifacts',
            updatedAt: Number(item.updatedAt || 0)
          });
        }
      } catch {
        // Fallback cleanly to legacy items if daemon list call is unavailable
      }
    }

    const seenPaths = new Set(daemonItems.map((i) => i.path).filter(Boolean));
    const merged = [...daemonItems];
    for (const leg of legacyItems) {
      if (!seenPaths.has(leg.path)) merged.push(leg);
    }
    return merged;
  }

  async function openArtifact(urlOrPath, { workspaceRoot = '' } = {}) {
    const conn = await ensureConnected({ download: false });
    if (!conn.ok) return conn;

    const target = String(urlOrPath || '').trim();
    if (!target) {
      return {
        ok: true,
        url: conn.daemon?.url || '',
        viewUrl: conn.daemon?.url || '',
        mode: 'library'
      };
    }

    if (target.startsWith('open-artifacts://') || target.startsWith('open-artifact://') || /^https?:\/\//i.test(target)) {
      if (typeof harness?.view === 'function' && harness?.features?.includes?.('view.open')) {
        const viewed = await harness.view(target);
        return {
          ok: true,
          url: viewed.url || target,
          viewUrl: viewed.viewUrl || viewed.embedUrl || target,
          embedUrl: viewed.embedUrl || viewed.viewUrl || target,
          title: viewed.title || ''
        };
      }
      if (typeof harness?.open === 'function') {
        await harness.open(target);
      }
      return {
        ok: true,
        url: target,
        viewUrl: target.startsWith('http') ? target : `${String(conn.daemon?.url || '').replace(/\/+$/, '')}/a/${encodeURIComponent(target.replace(/^open-artifacts?:\/\/artifact\//, ''))}`
      };
    }

    // Local folder path (including legacy .design/<name> folders)
    const ws = String(workspaceRoot || activeWorkspaceRoot || '').trim();
    const res = await harness.call('Artifact', { action: 'open', root: target }, {
      session: activeSessionId,
      ...(ws ? { workspace: ws } : {})
    });
    const viewUrl = res?.viewUrl || res?.url || (res?.id && conn.daemon?.url
      ? `${conn.daemon.url.replace(/\/+$/, '')}/a/${encodeURIComponent(res.id)}`
      : conn.daemon?.url || '');
    return {
      ok: true,
      id: res?.id || '',
      url: res?.artifactUrl || res?.url || viewUrl,
      viewUrl,
      title: res?.title || path.basename(target)
    };
  }

  async function openByType(rawTypeId, { workspaceRoot = '' } = {}) {
    const typeId = normalizeTypeId(rawTypeId);
    const conn = await ensureConnected({ download: false });
    if (!conn.ok) return conn;
    const base = String(conn.daemon?.url || '').replace(/\/+$/, '');
    const items = await listArtifacts({ workspaceRoot });
    const match = items.find((item) => item.type === typeId && (!workspaceRoot || item.inCurrentWorkspace));
    if (match) {
      if (match.viewUrl) return { ok: true, type: typeId, url: match.viewUrl, viewUrl: match.viewUrl, title: match.title };
      if (match.path) return await openArtifact(match.path, { workspaceRoot });
    }
    const libUrl = typeId ? `${base}/?type=${encodeURIComponent(typeId)}` : `${base}/`;
    return { ok: true, type: typeId, url: libUrl, viewUrl: libUrl, mode: 'library' };
  }

  async function getStatus() {
    const home = getHome();
    const manifest = readRuntimeManifest(options.manifestPath);
    const runtimeStatus = getRuntimeStatus({
      home,
      manifestPath: options.manifestPath,
      env: options.env || process.env,
      homeDir: options.homeDir,
      scanShared: options.scanShared
    });
    const alive = await probeDaemonQuick();
    return {
      ok: true,
      home,
      manifestVersion: manifest.version,
      runtime: runtimeStatus,
      connected: Boolean(harness && alive),
      daemon: alive ? {
        running: true,
        url: alive.url,
        port: alive.port,
        version: alive.version || runtimeStatus.version || manifest.version,
        pid: alive.pid || null
      } : {
        running: false,
        url: '',
        port: 0,
        version: ''
      },
      lastOpenedArtifact,
      lastError
    };
  }

  async function restart() {
    const home = getHome();
    if (harness) {
      try { await harness.close(); } catch {}
      harness = null;
    }
    try {
      await restartDaemon({ home });
    } catch {
      try { await stopDaemon({ home }); } catch {}
    }
    daemonInfo = null;
    return await ensureConnected({ download: false });
  }

  async function dispose() {
    if (harness) {
      const h = harness;
      harness = null;
      try { await h.close(); } catch {}
    }
    daemonInfo = null;
  }

  return {
    getHome,
    getStatus,
    ensureConnected,
    attachWorkspace,
    listArtifacts,
    openArtifact,
    openByType,
    restart,
    dispose
  };
}
