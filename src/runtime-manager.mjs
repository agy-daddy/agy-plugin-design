// Open Artifacts Runtime Manager (Split Distribution for Agy-Daddy T1 Sandbox)
// 3-layer discovery:
//   1. Env override ($AGY_DESIGN_OA_RUNTIME / $OPEN_ARTIFACTS_RUNTIME_DIR / $OPEN_ARTIFACT_RUNTIME_DIR)
//      + local / shared runtime reuse (0 download when permitted)
//   2. Offline .tgz import (file path or uploaded buffer, strict SHA-512 + atomic pure-JS tar extract)
//   3. On-demand background download (single-flight + cross-process lock, proxy env, SHA-512, mirror fallback)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  RUNTIME_ENTRY,
  compareVersions,
  rangesMeet,
  readRuntimePin,
  runtimeCandidates,
  runtimeInfo,
  selectRuntime
} from './vendor/harness-kit.mjs';
import { canAccessFs, resolveOpenArtifactsHome } from './skills-meta.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MANIFEST_PATH = path.join(PLUGIN_ROOT, 'vendor', 'runtime-manifest.json');
const MAX_TARBALL_BYTES = 160 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 320 * 1024 * 1024;
const LOCK_STALE_MS = 5 * 60 * 1000;

const inFlight = new Map();
const statusByHome = new Map();
const listeners = new Set();

export function readRuntimeManifest(manifestPath = DEFAULT_MANIFEST_PATH) {
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return {
    package: raw.package || '@openartifactsai/cli',
    version: String(raw.version || '0.37.1'),
    integrity: String(raw.integrity || ''),
    sizeBytes: Number(raw.sizeBytes || 0),
    protocols: raw.protocols || { min: 1, max: 1 },
    urls: Array.isArray(raw.urls) ? raw.urls.filter((u) => typeof u === 'string' && u) : []
  };
}

function defaultStatus(manifest) {
  return {
    state: 'idle',
    version: manifest.version,
    bytesReceived: 0,
    totalBytes: manifest.sizeBytes || 0,
    source: '',
    error: null,
    runtimeDir: '',
    entry: '',
    reused: false,
    updatedAt: new Date().toISOString()
  };
}

function setStatus(home, manifest, patch) {
  const prev = statusByHome.get(home) || defaultStatus(manifest);
  const next = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  statusByHome.set(home, next);
  for (const fn of listeners) {
    try {
      fn({ home, ...next });
    } catch { /* ignore subscriber errors */ }
  }
  return next;
}

export function onRuntimeProgress(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function resolveTargetHome(options = {}) {
  if (options.home) return path.resolve(options.home);
  return resolveOpenArtifactsHome({
    pluginDataDir: options.pluginDataDir,
    env: options.env || process.env,
    homeDir: options.homeDir,
    preferIsolated: options.preferIsolated
  });
}

function safeRuntimeCandidates(homeDir) {
  if (!homeDir || !canAccessFs(homeDir, 'read')) return [];
  try {
    return runtimeCandidates(homeDir);
  } catch {
    return [];
  }
}

export function discoverLocalRuntime(options = {}) {
  const env = options.env || process.env;
  const manifest = options.manifest || readRuntimeManifest(options.manifestPath);
  const home = resolveTargetHome(options);

  // Layer 1A: explicit environment variable overrides
  for (const key of ['AGY_DESIGN_OA_RUNTIME', 'OPEN_ARTIFACTS_RUNTIME_DIR', 'OPEN_ARTIFACT_RUNTIME_DIR']) {
    const val = env[key]?.trim();
    if (!val) continue;
    if (!canAccessFs(val, 'read')) continue;
    let resolved;
    try { resolved = fs.realpathSync(val); } catch { resolved = path.resolve(val); }
    const info = runtimeInfo(resolved);
    if (info && fs.existsSync(info.bin)) {
      return {
        source: 'env',
        dir: resolved,
        entry: info.bin,
        version: info.version || manifest.version,
        protocols: info.protocols || manifest.protocols
      };
    }
  }

  // Layer 1B: scan target home + optional shared home (when readable)
  const homesToScan = [home];
  if (options.scanShared !== false) {
    const userHome = options.homeDir || os.homedir();
    const sharedPrimary = path.join(userHome, '.agents', 'open-artifacts');
    const sharedLegacy = path.join(userHome, '.agents', 'open-artifact');
    for (const candidateHome of [sharedPrimary, sharedLegacy]) {
      if (candidateHome !== home && canAccessFs(candidateHome, 'read')) {
        homesToScan.push(candidateHome);
      }
    }
  }

  const allCandidates = [];
  const seenDirs = new Set();
  for (const h of homesToScan) {
    for (const c of safeRuntimeCandidates(h)) {
      const dir = c.dir || (c.bin ? path.dirname(path.dirname(c.bin)) : '');
      if (!dir || seenDirs.has(dir) || !canAccessFs(dir, 'read')) continue;
      seenDirs.add(dir);
      allCandidates.push(c);
    }
  }

  const compatible = allCandidates.filter((c) => {
    if (!c.version || compareVersions(c.version, manifest.version) < 0) return false;
    return rangesMeet(c.protocols || { min: 1, max: 1 }, manifest.protocols || { min: 1, max: 1 });
  });

  let pin = null;
  if (canAccessFs(home, 'read')) {
    try { pin = readRuntimePin(home); } catch { pin = null; }
  }
  const chosen = selectRuntime(compatible, {
    protocols: manifest.protocols || { min: 1, max: 1 },
    pin
  });
  if (chosen && chosen.bin && canAccessFs(chosen.bin, 'read') && fs.existsSync(chosen.bin)) {
    return {
      source: chosen.source || 'shared',
      dir: chosen.dir || path.dirname(path.dirname(chosen.bin)),
      entry: chosen.bin,
      version: chosen.version,
      protocols: chosen.protocols
    };
  }
  return null;
}

export function getRuntimeStatus(options = {}) {
  const home = resolveTargetHome(options);
  const manifest = readRuntimeManifest(options.manifestPath);
  const existing = statusByHome.get(home);
  const local = discoverLocalRuntime({ ...options, home, manifest });
  if (local) {
    return {
      ...(existing || defaultStatus(manifest)),
      state: 'ready',
      home,
      version: local.version || manifest.version,
      runtimeDir: local.dir,
      entry: local.entry,
      source: local.source,
      reused: local.source !== 'downloaded',
      error: null
    };
  }
  return {
    ...(existing || defaultStatus(manifest)),
    home
  };
}

// ---- Integrity & Pure-JS Tar Extraction ----

export function verifySha512Integrity(buffer, expectedIntegrity) {
  if (typeof expectedIntegrity !== 'string' || !expectedIntegrity.startsWith('sha512-')) {
    throw new Error('Missing or unsupported integrity format (expected sha512-...)');
  }
  const actual = 'sha512-' + crypto.createHash('sha512').update(buffer).digest('base64');
  const aBuf = Buffer.from(actual, 'utf8');
  const bBuf = Buffer.from(expectedIntegrity.trim(), 'utf8');
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
    throw new Error(`SHA-512 integrity mismatch (expected ${expectedIntegrity.slice(0, 24)}..., got ${actual.slice(0, 24)}...)`);
  }
  return actual;
}

function parseOctal(buf, start, len) {
  const raw = buf.subarray(start, start + len).toString('utf8').replace(/\0.*$/, '').trim();
  if (!raw) return 0;
  return parseInt(raw, 8);
}

function parseTarString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const zero = slice.indexOf(0);
  return (zero >= 0 ? slice.subarray(0, zero) : slice).toString('utf8');
}

function parsePaxHeaders(buf) {
  const out = {};
  let offset = 0;
  const text = buf.toString('utf8');
  while (offset < text.length) {
    const spaceIdx = text.indexOf(' ', offset);
    if (spaceIdx < 0) break;
    const len = parseInt(text.slice(offset, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(spaceIdx + 1, offset + len - 1);
    const eq = record.indexOf('=');
    if (eq > 0) {
      out[record.slice(0, eq)] = record.slice(eq + 1);
    }
    offset += len;
  }
  return out;
}

function normalizeTarEntryPath(rawPath, stripPrefix = 'package/') {
  let clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (stripPrefix && clean.startsWith(stripPrefix)) {
    clean = clean.slice(stripPrefix.length);
  }
  clean = clean.replace(/^\/+/, '');
  if (!clean || clean === '.') return '';
  const parts = clean.split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw new Error(`Unsafe tar entry path: ${rawPath}`);
    }
  }
  return parts.join('/');
}

export function extractTgzSafe(tgzBuffer, destDir, options = {}) {
  const maxUnpackedBytes = Number(options.maxUnpackedBytes) || MAX_UNPACKED_BYTES;
  const stripPrefix = options.stripPrefix !== undefined ? options.stripPrefix : 'package/';
  const tarBuf = zlib.gunzipSync(tgzBuffer);
  fs.mkdirSync(destDir, { recursive: true });
  const rootReal = fs.realpathSync(destDir);
  const rootPrefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;

  let offset = 0;
  let totalWritten = 0;
  let filesWritten = 0;
  let nextLongName = null;
  let nextPax = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) { allZero = false; break; }
    }
    if (allZero) break;

    const typeFlag = String.fromCharCode(header[156]);
    const size = parseOctal(header, 124, 12);
    const mode = parseOctal(header, 100, 8) & 0o777;
    const prefix = parseTarString(header, 345, 155);
    const nameRaw = parseTarString(header, 0, 100);
    const dataEnd = offset + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('Truncated tar archive');
    }
    const content = tarBuf.subarray(offset, dataEnd);
    offset += Math.ceil(size / 512) * 512;

    if (typeFlag === 'L') {
      nextLongName = content.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (typeFlag === 'x') {
      nextPax = parsePaxHeaders(content);
      continue;
    }
    if (typeFlag === 'g') {
      continue;
    }

    const combinedName = nextPax?.path || nextLongName || (prefix ? `${prefix}/${nameRaw}` : nameRaw);
    nextLongName = null;
    nextPax = null;

    const rel = normalizeTarEntryPath(combinedName, stripPrefix);
    if (!rel) continue;

    if (typeFlag === '2' || typeFlag === '1') {
      throw new Error(`Refusing symlink/hardlink entry in runtime tarball: ${combinedName}`);
    }

    const outPath = path.resolve(rootReal, rel);
    if (!outPath.startsWith(rootPrefix)) {
      throw new Error(`Tar entry escapes target directory: ${combinedName}`);
    }

    if (typeFlag === '5') {
      fs.mkdirSync(outPath, { recursive: true });
      continue;
    }
    if (typeFlag === '0' || typeFlag === '\0') {
      totalWritten += content.length;
      if (totalWritten > maxUnpackedBytes) {
        throw new Error(`Unpacked runtime exceeds limit (${maxUnpackedBytes} bytes)`);
      }
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, content);
      if (mode) {
        try { fs.chmodSync(outPath, mode); } catch {}
      }
      filesWritten++;
    }
  }

  return { filesWritten, totalWritten };
}

// ---- HTTP/HTTPS Download with Proxy + Redirect + Progress ----

function resolveProxyUrl(targetUrl, env = process.env) {
  const noProxy = String(env.NO_PROXY || env.no_proxy || '');
  const host = new URL(targetUrl).hostname.toLowerCase();
  if (noProxy) {
    const items = noProxy.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const item of items) {
      if (item === '*' || host === item || (item.startsWith('.') && host.endsWith(item)) || host.endsWith(`.${item}`)) {
        return '';
      }
    }
  }
  const proto = new URL(targetUrl).protocol;
  if (proto === 'https:') {
    return env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || '';
  }
  return env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy || '';
}

function downloadBuffer(urlStr, options = {}, redirectCount = 0) {
  if (redirectCount > 5) {
    return Promise.reject(new Error('Too many HTTP redirects while downloading runtime'));
  }
  const maxBytes = Number(options.maxBytes) || MAX_TARBALL_BYTES;
  const timeoutMs = Number(options.timeoutMs) || 45_000;
  const env = options.env || process.env;
  const parsed = new URL(urlStr);
  const proxyRaw = resolveProxyUrl(urlStr, env);

  const handleResponse = (res, resolve, reject) => {
    const status = res.statusCode || 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      const nextUrl = new URL(res.headers.location, urlStr).href;
      downloadBuffer(nextUrl, options, redirectCount + 1).then(resolve, reject);
      return;
    }
    if (status !== 200) {
      res.resume();
      reject(new Error(`HTTP ${status} downloading ${parsed.host}`));
      return;
    }
    const contentLength = Number(res.headers['content-length']) || 0;
    const chunks = [];
    let received = 0;
    res.on('data', (chunk) => {
      received += chunk.length;
      if (received > maxBytes) {
        res.destroy();
        reject(new Error(`Tarball exceeds maximum allowed size (${maxBytes} bytes)`));
        return;
      }
      chunks.push(chunk);
      try {
        options.onProgress?.(received, contentLength);
      } catch {}
    });
    res.on('end', () => resolve(Buffer.concat(chunks)));
    res.on('error', reject);
  };

  return new Promise((resolve, reject) => {
    if (proxyRaw && /^https?:\/\//i.test(proxyRaw) && parsed.protocol === 'https:') {
      const proxyUrl = new URL(proxyRaw);
      const targetPort = Number(parsed.port) || 443;
      const proxyPort = Number(proxyUrl.port) || (proxyUrl.protocol === 'https:' ? 443 : 80);
      const connectHeaders = { Host: `${parsed.hostname}:${targetPort}` };
      if (proxyUrl.username || proxyUrl.password) {
        const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
        connectHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
      }
      const proxyReq = (proxyUrl.protocol === 'https:' ? https : http).request({
        host: proxyUrl.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: `${parsed.hostname}:${targetPort}`,
        headers: connectHeaders,
        timeout: timeoutMs
      });
      proxyReq.on('connect', (proxyRes, socket) => {
        if (proxyRes.statusCode !== 200) {
          socket.destroy();
          reject(new Error(`Proxy CONNECT failed with HTTP ${proxyRes.statusCode}`));
          return;
        }
        const tlsSocket = tls.connect({ socket, servername: parsed.hostname });
        const req = https.request({
          hostname: parsed.hostname,
          port: targetPort,
          path: parsed.pathname + parsed.search,
          method: 'GET',
          headers: { 'User-Agent': 'agy-plugin-design/open-artifacts-runtime' },
          createConnection: () => tlsSocket,
          timeout: timeoutMs
        }, (res) => handleResponse(res, resolve, reject));
        req.on('timeout', () => { req.destroy(); reject(new Error('Runtime download timed out')); });
        req.on('error', reject);
        req.end();
      });
      proxyReq.on('timeout', () => { proxyReq.destroy(); reject(new Error('Proxy connection timed out')); });
      proxyReq.on('error', reject);
      proxyReq.end();
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request({
      hostname: parsed.hostname,
      port: parsed.port || undefined,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: { 'User-Agent': 'agy-plugin-design/open-artifacts-runtime' },
      timeout: timeoutMs
    }, (res) => handleResponse(res, resolve, reject));
    req.on('timeout', () => { req.destroy(); reject(new Error('Runtime download timed out')); });
    req.on('error', reject);
    req.end();
  });
}

function acquireInstallLock(lockFile) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  try {
    const fd = fs.openSync(lockFile, 'wx');
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
    fs.closeSync(fd);
    return () => { try { fs.rmSync(lockFile, { force: true }); } catch {} };
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    try {
      const stat = fs.statSync(lockFile);
      if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
        fs.rmSync(lockFile, { force: true });
        return acquireInstallLock(lockFile);
      }
    } catch {}
    return null;
  }
}

function installTarballBuffer(tgzBuffer, { home, manifest, source }) {
  verifySha512Integrity(tgzBuffer, manifest.integrity);
  const runtimeRoot = path.join(home, 'runtime');
  const finalDir = path.join(runtimeRoot, manifest.version);
  const staging = path.join(runtimeRoot, `.staging-${manifest.version}-${process.pid}-${Date.now()}`);
  fs.mkdirSync(runtimeRoot, { recursive: true });

  try {
    extractTgzSafe(tgzBuffer, staging);
    const entry = path.join(staging, RUNTIME_ENTRY);
    if (!fs.existsSync(entry)) {
      throw new Error(`Extracted runtime missing entry ${RUNTIME_ENTRY}`);
    }
    if (fs.existsSync(finalDir)) {
      const backup = `${finalDir}.old-${process.pid}-${Date.now()}`;
      fs.renameSync(finalDir, backup);
      try {
        fs.renameSync(staging, finalDir);
      } catch (err) {
        fs.renameSync(backup, finalDir);
        throw err;
      }
      fs.rmSync(backup, { recursive: true, force: true });
    } else {
      fs.renameSync(staging, finalDir);
    }
    const finalEntry = path.join(finalDir, RUNTIME_ENTRY);
    return {
      source,
      dir: finalDir,
      entry: finalEntry,
      version: manifest.version,
      protocols: manifest.protocols
    };
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

export async function importOfflineTgz(filePathOrBuffer, options = {}) {
  const home = resolveTargetHome(options);
  const manifest = readRuntimeManifest(options.manifestPath);
  const buf = Buffer.isBuffer(filePathOrBuffer)
    ? filePathOrBuffer
    : fs.readFileSync(path.resolve(String(filePathOrBuffer || '')));
  if (buf.length > MAX_TARBALL_BYTES) {
    throw new Error(`Tarball exceeds maximum allowed size (${MAX_TARBALL_BYTES} bytes)`);
  }
  setStatus(home, manifest, {
    state: 'extracting',
    bytesReceived: buf.length,
    totalBytes: buf.length,
    source: 'offline-tgz',
    error: null
  });
  try {
    const installed = installTarballBuffer(buf, { home, manifest, source: 'offline-tgz' });
    setStatus(home, manifest, {
      state: 'ready',
      version: installed.version,
      runtimeDir: installed.dir,
      entry: installed.entry,
      source: 'offline-tgz',
      reused: false,
      error: null
    });
    return installed;
  } catch (err) {
    setStatus(home, manifest, {
      state: 'error',
      error: err?.message || String(err)
    });
    throw err;
  }
}

export async function ensureRuntime(options = {}) {
  const home = resolveTargetHome(options);
  const manifest = readRuntimeManifest(options.manifestPath);

  const local = discoverLocalRuntime({ ...options, home, manifest });
  if (local) {
    setStatus(home, manifest, {
      state: 'ready',
      version: local.version,
      runtimeDir: local.dir,
      entry: local.entry,
      source: local.source,
      reused: local.source !== 'downloaded',
      error: null
    });
    return local;
  }

  if (options.download === false) {
    return null;
  }

  if (inFlight.has(home)) {
    return inFlight.get(home);
  }

  const run = (async () => {
    const lockFile = path.join(home, 'runtime', `.install-${manifest.version}.lock`);
    const release = acquireInstallLock(lockFile);
    if (!release) {
      setStatus(home, manifest, {
        state: 'downloading',
        source: 'locked',
        error: null
      });
      throw new Error('Another runtime installation is already in progress');
    }

    try {
      const fetchFn = options.downloadFn || downloadBuffer;
      const errors = [];
      for (let i = 0; i < manifest.urls.length; i++) {
        const url = manifest.urls[i];
        const sourceLabel = i === 0 ? 'primary' : `mirror-${i}`;
        setStatus(home, manifest, {
          state: 'downloading',
          bytesReceived: 0,
          totalBytes: manifest.sizeBytes || 0,
          source: sourceLabel,
          error: null
        });
        try {
          const buf = await fetchFn(url, {
            env: options.env || process.env,
            timeoutMs: options.timeoutMs,
            onProgress: (received, total) => {
              setStatus(home, manifest, {
                state: 'downloading',
                bytesReceived: received,
                totalBytes: total || manifest.sizeBytes || 0,
                source: sourceLabel
              });
            }
          });
          setStatus(home, manifest, {
            state: 'extracting',
            bytesReceived: buf.length,
            totalBytes: buf.length,
            source: sourceLabel
          });
          const installed = installTarballBuffer(buf, { home, manifest, source: 'downloaded' });
          setStatus(home, manifest, {
            state: 'ready',
            version: installed.version,
            runtimeDir: installed.dir,
            entry: installed.entry,
            source: 'downloaded',
            reused: false,
            error: null
          });
          return installed;
        } catch (err) {
          errors.push(`${sourceLabel}: ${err?.message || String(err)}`);
        }
      }
      const message = `Failed to download Open Artifacts runtime v${manifest.version} (${errors.join('; ')})`;
      setStatus(home, manifest, {
        state: 'error',
        error: message
      });
      throw new Error(message);
    } finally {
      release();
    }
  })();

  inFlight.set(home, run);
  try {
    return await run;
  } finally {
    inFlight.delete(home);
  }
}

export function resetRuntimeStatusForTest() {
  inFlight.clear();
  statusByHome.clear();
}
