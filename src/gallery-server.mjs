#!/usr/bin/env node
// Agy Design Studio · Open Artifacts Host Shell Server
// Strictly bound to 127.0.0.1 with Host/Origin/Content-Type hardening.
// Bridges the Antigravity sidebar shell to the unified Open Artifacts daemon via @openartifactsai/harness-kit.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardPost, isLoopbackHost, MAX_BODY_BYTES } from './post-guard.mjs';
import { renderShellHtml } from './gallery-ui.mjs';
import { normalizeShellLocale } from './gallery-locales.mjs';
import {
  SKILLS,
  GALLERY_BUILD_ID,
  canAccessFs,
  normalizeTypeId,
  resolveAgyDesignHome,
  resolveAgyStateFile,
  resolveOpenArtifactsHome
} from './skills-meta.mjs';
import {
  ensureRuntime,
  importOfflineTgz,
  readRuntimeManifest
} from './runtime-manager.mjs';
import { createOpenArtifactsBridge } from './open-artifacts-bridge.mjs';

const __filename = fileURLToPath(import.meta.url);
const PLUGIN_ROOT = path.dirname(path.dirname(__filename));
const EMBED_KIT_PATH = path.join(PLUGIN_ROOT, 'src', 'vendor', 'harness-embed.mjs');
const APP_MARKER = 'agy-plugin-design';

function readJsonQuiet(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) || fallback;
  } catch {
    return fallback;
  }
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      req.resume();
      reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
      return;
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        req.resume();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON body must be an object'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Malformed JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(statusCode === 413 ? { Connection: 'close' } : {})
  });
  res.end(body);
}

function isPathInsideBase(candidatePath, baseDir) {
  if (!candidatePath || !baseDir) return false;
  try {
    const realBase = fs.realpathSync(baseDir);
    const realTarget = fs.realpathSync(candidatePath);
    const prefix = realBase.endsWith(path.sep) ? realBase : `${realBase}${path.sep}`;
    return realTarget === realBase || realTarget.startsWith(prefix);
  } catch {
    return false;
  }
}

export function createGalleryServer(options = {}) {
  const port = options.port !== undefined && options.port !== null
    ? Number(options.port)
    : (Number(process.env.AGY_DESIGN_PORT) || 3481);
  const permissionFingerprint = String(options.permissionFingerprint || process.env.AGY_DESIGN_PERM_FINGERPRINT || 'unrestricted');
  const stateFile = options.stateFile || resolveAgyStateFile();
  const designHome = options.designHome || resolveAgyDesignHome();
  const oaHome = options.oaHome || resolveOpenArtifactsHome({ preferIsolated: options.preferIsolated });
  const manifest = readRuntimeManifest(options.manifestPath);

  let actualPort = port;
  let server = null;
  let closing = false;
  const promptListeners = new Set();

  function getRuntimeStateSnapshot() {
    const s = readJsonQuiet(stateFile, {});
    return {
      workspaceRoot: typeof s.workspaceRoot === 'string' ? s.workspaceRoot : '',
      workspaceName: typeof s.workspaceName === 'string' ? s.workspaceName : '',
      workspacePermission: typeof s.workspacePermission === 'string' ? s.workspacePermission : 'none',
      hostScheme: s.hostScheme === 'light' || s.hostScheme === 'dark' ? s.hostScheme : (process.env.AGY_HOST_SCHEME || 'dark'),
      hostLocale: normalizeShellLocale(s.hostLocale || process.env.AGY_HOST_LOCALE || 'zh-CN')
    };
  }

  function dispatchPromptMessage(starter, workspaceRoot = '') {
    const clean = String(starter || '').trim();
    if (!clean) return false;
    const payload = {
      type: 'prompt-request',
      reqId: `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      starter: clean,
      workspaceRoot: workspaceRoot || getRuntimeStateSnapshot().workspaceRoot || ''
    };
    for (const fn of promptListeners) {
      try { fn(payload); } catch {}
    }
    if (typeof process.send === 'function') {
      try { process.send(payload); } catch {}
    }
    return true;
  }

  const bridge = options.bridge || createOpenArtifactsBridge({
    pluginDataDir: options.pluginDataDir,
    homeDir: options.homeDir,
    env: {
      ...process.env,
      OPEN_ARTIFACTS_HOME: oaHome
    },
    manifestPath: options.manifestPath,
    preferIsolated: options.preferIsolated,
    scanShared: options.scanShared,
    createHarnessFn: options.createHarnessFn,
    getShellOrigin: () => `http://127.0.0.1:${actualPort}`,
    onWake: async (wakePayload) => {
      const text = String(wakePayload?.text || '').trim();
      if (!text) return false;
      return dispatchPromptMessage(text, getRuntimeStateSnapshot().workspaceRoot);
    }
  });

  function validateLocalArtifactRoot(rawRoot) {
    const target = String(rawRoot || '').trim();
    if (!target || target.includes('\0')) {
      return { ok: false, statusCode: 400, error: 'Invalid artifact path' };
    }
    const resolved = path.resolve(target);
    const snap = getRuntimeStateSnapshot();
    const allowedRoots = [snap.workspaceRoot, designHome, oaHome].filter(Boolean);
    const withinAllowed = allowedRoots.some((base) => canAccessFs(base, 'read') && isPathInsideBase(resolved, base));
    if (!withinAllowed) {
      return { ok: false, statusCode: 403, error: 'Artifact path is outside authorized workspace or plugin data directory' };
    }
    return { ok: true, path: resolved };
  }

  async function handleRequest(req, res) {
    if (!isLoopbackHost(req)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden host header' });
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${actualPort}`);
    const pathname = reqUrl.pathname;

    // GET / — Agy Design Studio Host Shell
    if (req.method === 'GET' && pathname === '/') {
      const snap = getRuntimeStateSnapshot();
      const scheme = reqUrl.searchParams.get('scheme') || snap.hostScheme || 'dark';
      const locale = reqUrl.searchParams.get('lang') || snap.hostLocale || 'zh-CN';
      const view = reqUrl.searchParams.get('view') || 'library';
      const type = normalizeTypeId(reqUrl.searchParams.get('type') || '');
      const html = renderShellHtml({
        scheme,
        locale,
        view,
        type,
        manifestVersion: manifest.version,
        workspaceRoot: snap.workspaceRoot
      });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(html);
      return;
    }

    // GET /api/oa/embed-kit.mjs — Bundled @openartifactsai/harness-kit/embed browser ESM
    if (req.method === 'GET' && pathname === '/api/oa/embed-kit.mjs') {
      try {
        const js = fs.readFileSync(EMBED_KIT_PATH, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(js);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || 'Embed kit unavailable' });
      }
      return;
    }

    // GET /api/health
    if (req.method === 'GET' && pathname === '/api/health') {
      const snap = getRuntimeStateSnapshot();
      const oa = await bridge.getStatus();
      sendJson(res, 200, {
        ok: true,
        app: APP_MARKER,
        pid: process.pid,
        port: actualPort,
        buildId: GALLERY_BUILD_ID,
        permissionFingerprint,
        workspaceRoot: snap.workspaceRoot,
        workspaceName: snap.workspaceName,
        oa: {
          manifestVersion: oa.manifestVersion,
          runtimeState: oa.runtime?.state || 'idle',
          daemonRunning: Boolean(oa.daemon?.running),
          daemonUrl: oa.daemon?.url || '',
          connected: Boolean(oa.connected)
        }
      });
      return;
    }

    // GET /api/runtime/status
    if (req.method === 'GET' && pathname === '/api/runtime/status') {
      const snap = getRuntimeStateSnapshot();
      const oa = await bridge.getStatus();
      sendJson(res, 200, {
        ...oa,
        workspaceRoot: snap.workspaceRoot,
        workspaceName: snap.workspaceName,
        workspacePermission: snap.workspacePermission
      });
      return;
    }

    // GET /api/list
    if (req.method === 'GET' && pathname === '/api/list') {
      const snap = getRuntimeStateSnapshot();
      const oa = await bridge.getStatus();
      const artifacts = await bridge.listArtifacts({ workspaceRoot: snap.workspaceRoot });
      sendJson(res, 200, {
        ok: true,
        workspaceRoot: snap.workspaceRoot,
        workspaceName: snap.workspaceName,
        workspacePermission: snap.workspacePermission,
        oa,
        skills: SKILLS,
        artifacts
      });
      return;
    }

    // All mutating endpoints require strict POST + JSON + same-origin guard
    const postRoutes = new Set([
      '/api/shutdown',
      '/api/open',
      '/api/prompt',
      '/api/runtime/connect',
      '/api/runtime/download',
      '/api/runtime/import-tgz',
      '/api/runtime/restart'
    ]);

    if (postRoutes.has(pathname)) {
      const guardCode = guardPost(req);
      if (guardCode !== 0) {
        sendJson(res, guardCode, { ok: false, error: `Request blocked by POST guard (${guardCode})` });
        return;
      }

      let body = {};
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Invalid body' });
        return;
      }

      if (pathname === '/api/shutdown') {
        sendJson(res, 200, { ok: true, shuttingDown: true });
        if (!closing) {
          closing = true;
          setImmediate(async () => {
            try { await bridge.dispose(); } catch {}
            try { server?.close(); } catch {}
            if (options.exitOnShutdown !== false) process.exit(0);
          });
        }
        return;
      }

      if (pathname === '/api/prompt') {
        const starter = String(body.starter || '').trim();
        if (!starter) {
          sendJson(res, 400, { ok: false, error: 'Missing starter prompt' });
          return;
        }
        dispatchPromptMessage(starter, String(body.workspaceRoot || ''));
        sendJson(res, 200, { ok: true, dispatched: true });
        return;
      }

      if (pathname === '/api/runtime/connect') {
        const snap = getRuntimeStateSnapshot();
        const conn = await bridge.ensureConnected({ download: false });
        if (conn.ok && snap.workspaceRoot) {
          await bridge.attachWorkspace(snap.workspaceRoot, snap.workspaceName);
        }
        sendJson(res, conn.ok ? 200 : 503, conn);
        return;
      }

      if (pathname === '/api/runtime/download') {
        try {
          const installed = await ensureRuntime({
            home: oaHome,
            manifestPath: options.manifestPath,
            download: true,
            downloadFn: options.downloadFn
          });
          const conn = await bridge.ensureConnected({ download: false });
          const snap = getRuntimeStateSnapshot();
          if (conn.ok && snap.workspaceRoot) {
            await bridge.attachWorkspace(snap.workspaceRoot, snap.workspaceName);
          }
          sendJson(res, 200, { ok: true, runtime: installed, ...conn });
        } catch (err) {
          sendJson(res, 502, { ok: false, error: err?.message || String(err) });
        }
        return;
      }

      if (pathname === '/api/runtime/import-tgz') {
        const rawPath = String(body.filePath || '').trim();
        if (!rawPath || rawPath.includes('\0')) {
          sendJson(res, 400, { ok: false, error: 'Missing or invalid filePath' });
          return;
        }
        try {
          const installed = await importOfflineTgz(rawPath, {
            home: oaHome,
            manifestPath: options.manifestPath
          });
          const conn = await bridge.ensureConnected({ download: false });
          sendJson(res, 200, { ok: true, runtime: installed, ...conn });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || String(err) });
        }
        return;
      }

      if (pathname === '/api/runtime/restart') {
        const restarted = await bridge.restart();
        sendJson(res, restarted.ok ? 200 : 503, restarted);
        return;
      }

      if (pathname === '/api/open') {
        const snap = getRuntimeStateSnapshot();
        const rawRoot = typeof body.root === 'string' ? body.root.trim() : '';
        const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
        const rawSkill = typeof body.skill === 'string' ? body.skill.trim() : (typeof body.type === 'string' ? body.type.trim() : '');

        if (rawRoot) {
          const check = validateLocalArtifactRoot(rawRoot);
          if (!check.ok) {
            sendJson(res, check.statusCode, { ok: false, error: check.error });
            return;
          }
          const opened = await bridge.openArtifact(check.path, { workspaceRoot: snap.workspaceRoot });
          sendJson(res, opened.ok ? 200 : 503, opened);
          return;
        }

        if (rawUrl) {
          const opened = await bridge.openArtifact(rawUrl, { workspaceRoot: snap.workspaceRoot });
          sendJson(res, opened.ok ? 200 : 503, opened);
          return;
        }

        if (rawSkill) {
          const normalized = normalizeTypeId(rawSkill);
          const known = SKILLS.some((s) => s.id === normalized);
          if (!known) {
            sendJson(res, 400, { ok: false, error: `Unknown artifact type: ${rawSkill}` });
            return;
          }
          const opened = await bridge.openByType(normalized, { workspaceRoot: snap.workspaceRoot });
          sendJson(res, opened.ok ? 200 : 503, opened);
          return;
        }

        const opened = await bridge.openArtifact('', { workspaceRoot: snap.workspaceRoot });
        sendJson(res, opened.ok ? 200 : 503, opened);
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  }

  return {
    bridge,
    onPrompt(fn) {
      promptListeners.add(fn);
      return () => promptListeners.delete(fn);
    },
    start() {
      return new Promise((resolve, reject) => {
        server = http.createServer((req, res) => {
          void handleRequest(req, res).catch((err) => {
            if (!res.headersSent) {
              sendJson(res, 500, { ok: false, error: err?.message || 'Internal server error' });
            }
          });
        });
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          actualPort = (addr && typeof addr === 'object') ? addr.port : port;
          // Non-blocking background connect if runtime already exists locally
          if (options.autoConnect !== false) {
            void bridge.ensureConnected({ download: false }).then((conn) => {
              const snap = getRuntimeStateSnapshot();
              if (conn?.ok && snap.workspaceRoot) {
                return bridge.attachWorkspace(snap.workspaceRoot, snap.workspaceName);
              }
            }).catch(() => {});
          }
          resolve({ port: actualPort, url: `http://127.0.0.1:${actualPort}`, server });
        });
      });
    },
    async close() {
      closing = true;
      try { await bridge.dispose(); } catch {}
      if (!server) return;
      const srv = server;
      server = null;
      await new Promise((resolve) => srv.close(() => resolve(undefined)));
    }
  };
}

function isStandaloneEntry() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === __filename;
  }
}

// Standalone entry when spawned by src/node.js
if (isStandaloneEntry()) {
  const srv = createGalleryServer();
  srv.start().then(({ port }) => {
    process.stdout.write(`agy-plugin-design shell listening on http://127.0.0.1:${port}\n`);
  }).catch((err) => {
    process.stderr.write(`${err?.stack || err?.message || String(err)}\n`);
    process.exit(1);
  });
  const shutdown = async () => {
    await srv.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
