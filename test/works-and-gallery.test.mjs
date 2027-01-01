import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  SKILLS,
  normalizeTypeId,
  detectArtifactTypeInDir,
  resolveOpenArtifactsHome
} from '../src/skills-meta.mjs';
import {
  extractTgzSafe,
  verifySha512Integrity,
  importOfflineTgz,
  discoverLocalRuntime,
  ensureRuntime,
  resetRuntimeStatusForTest
} from '../src/runtime-manager.mjs';
import { createOpenArtifactsBridge, ensureSandboxSafeOpenArtifactsConfig } from '../src/open-artifacts-bridge.mjs';
import { createGalleryServer } from '../src/gallery-server.mjs';
import { startFakeDaemon } from './vendor/harness-testing.mjs';

function makeTarHeader(name, size, typeFlag = '0', mode = 0o644) {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, 100, 'utf8');
  header.write(mode.toString(8).padStart(7, '0'), 100, 7, 'utf8');
  header.write('0000000', 108, 7, 'utf8');
  header.write('0000000', 116, 7, 'utf8');
  header.write(size.toString(8).padStart(11, '0'), 124, 11, 'utf8');
  header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0'), 136, 11, 'utf8');
  header.fill(0x20, 148, 156);
  header.write(typeFlag, 156, 1, 'utf8');
  header.write('ustar\0', 257, 6, 'utf8');
  header.write('00', 263, 2, 'utf8');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
  return header;
}

function buildTgz(entries) {
  const chunks = [];
  for (const ent of entries) {
    const data = Buffer.from(ent.content || '', 'utf8');
    chunks.push(makeTarHeader(ent.name, ent.typeFlag === '2' ? 0 : data.length, ent.typeFlag || '0', ent.mode || 0o644));
    if (data.length > 0 && ent.typeFlag !== '2') {
      chunks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) chunks.push(Buffer.alloc(pad, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(chunks));
}

function sha512Sri(buf) {
  return 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64');
}

test('All 9 Open Artifacts types, legacy claude-* aliases, and folder markers are supported', () => {
  assert.equal(SKILLS.length, 9);
  assert.equal(normalizeTypeId('claude-slides'), 'slides');
  assert.equal(normalizeTypeId('claude-design'), 'design');
  assert.equal(normalizeTypeId('claude-design-system'), 'design-system');
  assert.equal(normalizeTypeId('claude-dashboard'), 'data');
  assert.equal(normalizeTypeId('claude-motion'), 'motion');
  assert.equal(normalizeTypeId('whiteboard'), 'whiteboard');
  assert.equal(normalizeTypeId('sheets'), 'sheets');
  assert.equal(normalizeTypeId('docs'), 'docs');
  assert.equal(normalizeTypeId('page'), 'page');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-oa-types-'));
  try {
    for (const s of SKILLS) {
      const dir = path.join(tmp, s.id);
      const markerPath = path.join(dir, s.marker);
      fs.mkdirSync(path.dirname(markerPath), { recursive: true });
      fs.writeFileSync(markerPath, s.marker.endsWith('.json') ? '{}' : '<h1>hi</h1>');
      if (s.id === 'page') {
        fs.writeFileSync(path.join(dir, '.artifact.json'), '{"type":"page","title":"Demo Page"}');
      }
      assert.equal(detectArtifactTypeInDir(dir), s.id, `Should detect ${s.id}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runtime-manager enforces SHA-512 integrity, blocks tar zip-slip & symlinks, supports offline import and mirror fallback', async () => {
  resetRuntimeStatusForTest();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-oa-runtime-'));
  const home = path.join(tmp, 'oa-home');
  const manifestPath = path.join(tmp, 'runtime-manifest.json');

  try {
    const validTgz = buildTgz([
      {
        name: 'package/package.json',
        content: JSON.stringify({
          name: '@openartifactsai/cli',
          version: '0.37.1',
          openArtifacts: { protocols: { min: 1, max: 1 } }
        })
      },
      {
        name: 'package/scripts/open-artifacts.mjs',
        content: '#!/usr/bin/env node\nconsole.log("ok");\n',
        mode: 0o755
      }
    ]);
    const integrity = sha512Sri(validTgz);

    assert.equal(verifySha512Integrity(validTgz, integrity), integrity);
    assert.throws(() => verifySha512Integrity(Buffer.concat([validTgz, Buffer.from('x')]), integrity), /mismatch/i);

    const slipTgz = buildTgz([{ name: 'package/../../evil.txt', content: 'bad' }]);
    assert.throws(() => extractTgzSafe(slipTgz, path.join(tmp, 'slip-out')), /Unsafe tar entry/i);

    const linkTgz = buildTgz([{ name: 'package/bad-link', typeFlag: '2' }]);
    assert.throws(() => extractTgzSafe(linkTgz, path.join(tmp, 'link-out')), /symlink/i);

    fs.writeFileSync(manifestPath, JSON.stringify({
      package: '@openartifactsai/cli',
      version: '0.37.1',
      integrity,
      sizeBytes: validTgz.length,
      protocols: { min: 1, max: 1 },
      urls: [
        'https://registry.npmjs.org/@openartifactsai/cli/-/cli-0.37.1.tgz',
        'https://registry.npmmirror.com/@openartifactsai/cli/-/cli-0.37.1.tgz'
      ]
    }));

    // Test download mirror fallback (primary fails -> mirror succeeds)
    const triedUrls = [];
    const installed = await ensureRuntime({
      home,
      manifestPath,
      scanShared: false,
      download: true,
      downloadFn: async (url) => {
        triedUrls.push(url);
        if (url.includes('npmjs.org')) throw new Error('primary timeout');
        return validTgz;
      }
    });
    assert.equal(triedUrls.length, 2);
    assert.equal(installed.version, '0.37.1');
    assert.ok(fs.existsSync(installed.entry));

    // Subsequent discovery reuses local runtime with 0 downloads
    const reused = discoverLocalRuntime({ home, manifestPath, scanShared: false });
    assert.ok(reused);
    assert.equal(reused.version, '0.37.1');

    // Offline .tgz import into a fresh home
    const offlineHome = path.join(tmp, 'oa-offline');
    const tgzPath = path.join(tmp, 'cli-0.37.1.tgz');
    fs.writeFileSync(tgzPath, validTgz);
    const offlineRes = await importOfflineTgz(tgzPath, { home: offlineHome, manifestPath });
    assert.equal(offlineRes.source, 'offline-tgz');
    assert.ok(fs.existsSync(offlineRes.entry));

    // Sandbox-safe home resolution stays inside pluginDataDir when preferIsolated is set
    const isoHome = resolveOpenArtifactsHome({ pluginDataDir: path.join(tmp, 'pdata'), preferIsolated: true, env: {} });
    assert.equal(isoHome, path.join(tmp, 'pdata', 'open-artifacts'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Open Artifacts bridge + Host Shell server integrate end-to-end with startFakeDaemon (attach, wake, list, open)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-oa-fake-'));
  const wsDir = path.join(tmp, 'project-ws');
  const oaHome = path.join(tmp, 'oa-home');
  const stateFile = path.join(tmp, 'runtime-state.json');

  fs.mkdirSync(path.join(wsDir, '.design', 'brand-book', 'project'), { recursive: true });
  fs.writeFileSync(
    path.join(wsDir, '.design', 'brand-book', 'project', 'design-system.json'),
    JSON.stringify({ title: 'Acme Design System' })
  );
  fs.mkdirSync(oaHome, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({
    workspaceRoot: wsDir,
    workspaceName: 'project-ws',
    hostScheme: 'dark',
    hostLocale: 'zh-CN'
  }));

  const fake = await startFakeDaemon({
    types: ['slides', 'design', 'design-system', 'whiteboard', 'sheets', 'data', 'docs', 'motion', 'page']
  });

  const receivedPrompts = [];
  const bridge = createOpenArtifactsBridge({
    env: { ...process.env, OPEN_ARTIFACTS_HOME: fake.home },
    scanShared: false,
    onWake: async (payload) => {
      receivedPrompts.push(payload.text);
      return true;
    }
  });

  const shell = createGalleryServer({
    port: 0,
    designHome: oaHome,
    oaHome: fake.home,
    stateFile,
    bridge,
    autoConnect: false,
    exitOnShutdown: false
  });
  shell.onPrompt((msg) => receivedPrompts.push(msg.starter));

  try {
    const { port, url: base } = await shell.start();
    const postHeaders = {
      'content-type': 'application/json',
      origin: base,
      host: `127.0.0.1:${port}`
    };

    // Connect to fake daemon via HTTP API
    const connRes = await fetch(`${base}/api/runtime/connect`, {
      method: 'POST',
      headers: postHeaders,
      body: '{}'
    });
    assert.equal(connRes.status, 200);
    const connJson = await connRes.json();
    assert.equal(connJson.ok, true);
    assert.equal(connJson.connected, true);
    assert.match(connJson.daemon.url, /^http:\/\/127\.0\.0\.1:\d+/);

    // Health reflects live connected Open Artifacts daemon
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.oa.daemonRunning, true);
    assert.equal(health.oa.connected, true);

    // List merges legacy .design/ design-system project
    const list = await (await fetch(`${base}/api/list`)).json();
    assert.equal(list.ok, true);
    assert.equal(list.skills.length, 9);
    assert.ok(list.artifacts.some((a) => a.title === 'Acme Design System' && a.type === 'design-system'));

    // Open by type (new type whiteboard + legacy alias claude-design-system)
    const openWb = await (await fetch(`${base}/api/open`, {
      method: 'POST',
      headers: postHeaders,
      body: JSON.stringify({ type: 'whiteboard' })
    })).json();
    assert.equal(openWb.ok, true);
    assert.match(openWb.viewUrl, /type=whiteboard/);

    // Fake daemon wakes our harness with a page comment -> forwarded to Antigravity prompt listener
    await fake.wake({
      session: 'agy-design-default',
      text: 'Please refine the Design System color contrast for Dark theme.'
    });
    assert.ok(
      receivedPrompts.some((p) => p.includes('Design System color contrast')),
      'Comment wake from Open Artifacts daemon must reach Antigravity prompt dispatcher'
    );
  } finally {
    await shell.close();
    await fake.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ensureSandboxSafeOpenArtifactsConfig keeps Open Artifacts paths inside plugin home and preserves settings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-oa-sandbox-cfg-'));
  const home = path.join(tmp, 'oa-home');
  fs.mkdirSync(home, { recursive: true });
  const settingsPath = path.join(home, 'settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify({ statistics: false }, null, 2));

  try {
    const env = {};
    const out = ensureSandboxSafeOpenArtifactsConfig(home, env);
    assert.equal(out.homeWorkspace, path.join(home, 'home-workspace'));
    assert.equal(out.userTypes, path.join(home, 'user-types'));
    assert.equal(env.OPEN_ARTIFACTS_HOME_WORKSPACE, out.homeWorkspace);
    assert.equal(env.OPEN_ARTIFACTS_USER_TYPES, out.userTypes);
    assert.equal(env.OPEN_ARTIFACTS_RUNTIME_UPDATE, 'off');
    assert.equal(fs.existsSync(out.homeWorkspace), true);
    assert.equal(fs.existsSync(out.userTypes), true);

    const saved = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(saved.statistics, false);
    assert.equal(saved.homeWorkspace, out.homeWorkspace);
    assert.equal(saved.typeRoots.user, out.userTypes);

    // Existing tilde paths should be replaced with sandbox-safe paths inside home
    fs.writeFileSync(settingsPath, JSON.stringify({
      statistics: false,
      homeWorkspace: '~/OpenArtifacts',
      typeRoots: { user: '~/.agents/artifact-types', extra: [] }
    }, null, 2));
    ensureSandboxSafeOpenArtifactsConfig(home, {});
    const updated = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(updated.statistics, false);
    assert.equal(updated.homeWorkspace, out.homeWorkspace);
    assert.equal(updated.typeRoots.user, out.userTypes);
    assert.deepEqual(updated.typeRoots.extra, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
