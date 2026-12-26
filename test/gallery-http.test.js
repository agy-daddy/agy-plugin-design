'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { pathToFileURL } = require('node:url');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

const FORBIDDEN_COLOR_PATTERNS = [
  /#10b981/i,
  /#34d399/i,
  /#059669/i,
  /#38bdf8/i,
  /#7dd3fc/i,
  /#0369a1/i,
  /#0c4a6e/i,
  /#fb923c/i,
  /#c2410c/i
];

let instance;
let started;
let renderShellHtml;
let tmpDir;
let wsDir;
let outsideDir;

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-http-sec-'));
  wsDir = path.join(tmpDir, 'ws');
  outsideDir = path.join(tmpDir, 'outside');
  const designHome = path.join(tmpDir, 'agy-home');
  const oaHome = path.join(tmpDir, 'oa-home');
  const stateFile = path.join(tmpDir, 'runtime-state.json');

  fs.mkdirSync(path.join(wsDir, '.design'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(designHome, { recursive: true });
  fs.mkdirSync(oaHome, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'leak.html'), '<h1>outside</h1>');

  fs.writeFileSync(stateFile, JSON.stringify({
    workspaceRoot: wsDir,
    workspaceName: 'ws',
    hostScheme: 'dark',
    updatedAt: Date.now()
  }));

  const serverMod = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'src', 'gallery-server.mjs')).href);
  const uiMod = await import(pathToFileURL(path.join(PLUGIN_ROOT, 'src', 'gallery-ui.mjs')).href);
  renderShellHtml = uiMod.renderShellHtml;

  instance = serverMod.createGalleryServer({
    port: 0,
    designHome,
    oaHome,
    stateFile,
    autoConnect: false,
    scanShared: false,
    exitOnShutdown: false
  });
  started = await instance.start();
});

test('AC-12: Host Shell HTTP server binds 127.0.0.1 and enforces method/content-type/Origin/64KiB/path-traversal guards', async () => {
  const addr = started.server.address();
  assert.equal(addr.address, '127.0.0.1', 'Server must strictly bind 127.0.0.1');

  const port = started.port;
  const base = `http://127.0.0.1:${port}`;
  const validHeaders = {
    'content-type': 'application/json',
    origin: base,
    host: `127.0.0.1:${port}`
  };

  // (a) GET on all mutation/control routes must be rejected (405)
  for (const route of ['/api/open', '/api/prompt', '/api/runtime/download', '/api/runtime/import-tgz', '/api/shutdown']) {
    const r = await fetch(`${base}${route}?root=${encodeURIComponent(wsDir)}`);
    assert.equal(r.status, 405, `GET ${route} must return 405`);
  }

  // (b) text/plain POST must return 415
  const rText = await fetch(`${base}/api/prompt`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain', origin: base },
    body: JSON.stringify({ starter: 'blocked' })
  });
  assert.equal(rText.status, 415);

  // (c) Forged cross-site Origin must return 403
  const rOrigin = await fetch(`${base}/api/prompt`, {
    method: 'POST',
    headers: { ...validHeaders, origin: 'https://evil.example' },
    body: JSON.stringify({ starter: 'evil' })
  });
  assert.equal(rOrigin.status, 403);

  // (d) > 65536 bytes payload (both declared Content-Length and chunked stream) must return 413
  const oversized = JSON.stringify({ starter: 'a'.repeat(70000) });
  const rLargeDeclared = await fetch(`${base}/api/prompt`, {
    method: 'POST',
    headers: validHeaders,
    body: oversized
  });
  assert.equal(rLargeDeclared.status, 413);

  const chunkedStatus = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api/prompt',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        host: `127.0.0.1:${port}`,
        'transfer-encoding': 'chunked'
      }
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.write('{"starter":"');
    req.write('b'.repeat(66000));
    req.end('"}');
  });
  assert.equal(chunkedStatus, 413);

  // (e) Lexical ../ traversal and outward symlink inside .design must be blocked
  const traversalRoot = path.join(wsDir, '.design', '..', '..', 'outside');
  const rTraversal = await fetch(`${base}/api/open`, {
    method: 'POST',
    headers: validHeaders,
    body: JSON.stringify({ skill: 'design', root: traversalRoot })
  });
  assert.equal(rTraversal.status, 403);

  const escapeSymlink = path.join(wsDir, '.design', 'escape-symlink');
  fs.symlinkSync(outsideDir, escapeSymlink);
  const rSymlink = await fetch(`${base}/api/open`, {
    method: 'POST',
    headers: validHeaders,
    body: JSON.stringify({ skill: 'design', root: escapeSymlink })
  });
  assert.equal(rSymlink.status, 403);
});

test('AC-13: Zero-FOUC dark/light scheme SSR injection, --ag-* CSS variables, and static 9-color gate', () => {
  const darkHtml = renderShellHtml({ locale: 'zh-CN', scheme: 'dark' });
  const lightHtml = renderShellHtml({ locale: 'zh-CN', scheme: 'light' });
  assert.match(darkHtml, /<html[^>]*data-scheme="dark"/);
  assert.match(lightHtml, /<html[^>]*data-scheme="light"/);
  assert.match(darkHtml, /\/api\/oa\/embed-kit\.mjs/);

  const { DESIGN_STYLES } = require(path.join(PLUGIN_ROOT, 'src', 'styles.js'));
  assert.match(DESIGN_STYLES, /--ag-bg-panel/);
  assert.match(DESIGN_STYLES, /--ag-text-primary/);

  const srcDir = path.join(PLUGIN_ROOT, 'src');
  for (const file of fs.readdirSync(srcDir)) {
    const p = path.join(srcDir, file);
    if (!fs.statSync(p).isFile()) continue;
    const text = fs.readFileSync(p, 'utf8');
    for (const re of FORBIDDEN_COLOR_PATTERNS) {
      assert.equal(re.test(text), false, `Forbidden color ${re} found in src/${file}`);
    }
    assert.equal(text.includes('registerSection'), false, `Forbidden API registerSection in src/${file}`);
  }
});

test.after(async () => {
  if (instance) await instance.close();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});
