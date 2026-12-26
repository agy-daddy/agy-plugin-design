import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createGalleryServer } from '../src/gallery-server.mjs';
import { renderShellHtml } from '../src/gallery-ui.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-http-'));
const wsDir = path.join(tmpDir, 'workspace');
const outsideDir = path.join(tmpDir, 'outside-secret');
const designHome = path.join(tmpDir, 'agy-oa-home');
const stateFile = path.join(tmpDir, 'runtime-state.json');

fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(outsideDir, { recursive: true });
fs.mkdirSync(designHome, { recursive: true });
fs.writeFileSync(path.join(outsideDir, 'secret.html'), '<h1>secret</h1>');

// Ensure Orca env vars do NOT affect agy-plugin-design
process.env.ORCA_DESIGN_HOME = path.join(tmpDir, 'orca-should-be-ignored');
process.env.ORCA_STATE_FILE = path.join(tmpDir, 'orca-state-should-be-ignored.json');

fs.writeFileSync(stateFile, JSON.stringify({
  workspaceRoot: wsDir,
  workspaceName: 'workspace',
  hostScheme: 'dark',
  updatedAt: Date.now()
}));

const instance = createGalleryServer({
  port: 0,
  designHome,
  oaHome: designHome,
  stateFile,
  autoConnect: false,
  scanShared: false,
  exitOnShutdown: false
});
const { port, url: base } = await instance.start();

const hit = async (route, { method = 'GET', headers = {}, body = '' } = {}) => {
  const r = await fetch(base + route, { method, headers, body: method === 'GET' ? undefined : body });
  return { status: r.status, text: await r.text(), headers: r.headers };
};
const postHeaders = (extra = {}) => ({
  'content-type': 'application/json',
  origin: base,
  host: `127.0.0.1:${port}`,
  ...extra
});

test('Shell HTML renders Agy Design Studio brand, Zero-FOUC dark scheme, and serves bundled harness-embed kit', async () => {
  const html = renderShellHtml({ locale: 'zh-CN', scheme: 'dark', manifestVersion: '0.37.1' });
  assert.match(html, /Agy Design Studio/);
  assert.match(html, /data-scheme="dark"/);
  assert.match(html, /embedLibrary/);
  assert.match(html, /embedArtifact/);

  const page = await hit('/?scheme=light&lang=en');
  assert.equal(page.status, 200);
  assert.match(page.text, /data-scheme="light"/);
  assert.match(page.text, /Initialize Open Artifacts Runtime/);

  const kit = await hit('/api/oa/embed-kit.mjs');
  assert.equal(kit.status, 200);
  assert.match(String(kit.headers.get('content-type') || ''), /javascript/);
  assert.match(kit.text, /embedLibrary/);
  assert.match(kit.text, /embedArtifact/);
});

test('GET /api/health returns agy-plugin-design identity and Open Artifacts metadata', async () => {
  const res = await hit('/api/health');
  assert.equal(res.status, 200);
  const json = JSON.parse(res.text);
  assert.equal(json.ok, true);
  assert.equal(json.app, 'agy-plugin-design');
  assert.ok(json.buildId);
  assert.equal(json.oa.manifestVersion, '0.37.1');
});

test('HTTP security guard blocks GET mutations, text/plain, cross-origin POST, >64KiB body, and symlink escape', async () => {
  assert.equal((await hit('/api/open?skill=design')).status, 405);
  assert.equal((await hit('/api/prompt', {
    method: 'POST',
    headers: { 'content-type': 'text/plain', origin: 'https://evil.example' },
    body: JSON.stringify({ starter: 'x' })
  })).status, 415);
  assert.equal((await hit('/api/prompt', {
    method: 'POST',
    headers: { ...postHeaders(), origin: 'https://evil.example' },
    body: JSON.stringify({ starter: 'x' })
  })).status, 403);
  assert.equal((await hit('/api/prompt', {
    method: 'POST',
    headers: postHeaders(),
    body: JSON.stringify({ starter: 'x'.repeat(70000) })
  })).status, 413);

  // Symlink inside .design pointing outside workspace must be rejected
  const designDir = path.join(wsDir, '.design');
  fs.mkdirSync(designDir, { recursive: true });
  const escapeLink = path.join(designDir, 'escaped-link');
  fs.symlinkSync(outsideDir, escapeLink);
  const openEscaped = await hit('/api/open', {
    method: 'POST',
    headers: postHeaders(),
    body: JSON.stringify({ skill: 'design', root: escapeLink })
  });
  assert.equal(openEscaped.status, 403);
  assert.equal(fs.existsSync(path.join(tmpDir, 'orca-should-be-ignored')), false);
});

test('GET /api/list returns all 9 Open Artifacts types and discovers legacy .design/ projects', async () => {
  const slideDir = path.join(wsDir, '.design', 'legacy-deck', 'project');
  fs.mkdirSync(slideDir, { recursive: true });
  fs.writeFileSync(path.join(slideDir, 'deck.json'), JSON.stringify({ title: 'Legacy Q4 Deck' }));

  const res = await hit('/api/list');
  assert.equal(res.status, 200);
  const json = JSON.parse(res.text);
  assert.equal(json.ok, true);
  assert.equal(json.skills.length, 9);
  assert.deepEqual(
    json.skills.map((s) => s.id),
    ['slides', 'design', 'design-system', 'whiteboard', 'sheets', 'data', 'docs', 'motion', 'page']
  );
  const legacy = json.artifacts.find((a) => a.title === 'Legacy Q4 Deck');
  assert.ok(legacy, 'Legacy .design/ deck should be discovered automatically');
  assert.equal(legacy.type, 'slides');
  assert.equal(legacy.source, 'legacy-design');
});

test.after(async () => {
  await instance.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
