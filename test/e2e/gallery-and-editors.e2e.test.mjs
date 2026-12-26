import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from './cdp-helper.mjs';
import { createGalleryServer } from '../../src/gallery-server.mjs';
import { startFakeDaemon } from '../vendor/harness-testing.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-e2e-'));
const wsDir = path.join(tmpDir, 'workspace');
const oaHome = path.join(tmpDir, 'oa-home');
const stateFile = path.join(tmpDir, 'runtime-state.json');

fs.mkdirSync(path.join(wsDir, '.design', 'legacy-slides', 'project'), { recursive: true });
fs.writeFileSync(
  path.join(wsDir, '.design', 'legacy-slides', 'project', 'deck.json'),
  JSON.stringify({ title: 'Legacy Slides' })
);
fs.mkdirSync(oaHome, { recursive: true });
fs.writeFileSync(stateFile, JSON.stringify({
  workspaceRoot: wsDir,
  workspaceName: 'e2e-workspace',
  hostScheme: 'light',
  hostLocale: 'zh-CN',
  updatedAt: Date.now()
}));

const instance = createGalleryServer({
  port: 0,
  designHome: oaHome,
  oaHome,
  stateFile,
  autoConnect: false,
  scanShared: false,
  exitOnShutdown: false
});
const { url: BASE_URL } = await instance.start();
const browser = await launchBrowser();

function assertZeroErrors(page, context) {
  assert.deepEqual(page.pageErrors, [], `${context}: unexpected pageerror(s)`);
  assert.deepEqual(page.consoleErrors, [], `${context}: unexpected console.error(s)`);
}

test('E2E: Shell setup view renders cleanly in dark/light themes across viewports with all 9 types and zero overflow', async () => {
  const page = await browser.newPage({ width: 1280, height: 800 });
  try {
    await page.goto(`${BASE_URL}/?scheme=dark&lang=zh-CN`);
    await page.waitFor("document.querySelectorAll('#type-grid .type-pill').length === 9", { timeoutMs: 8000 });

    const metrics = await page.evaluate(`(() => ({
      scheme: document.documentElement.getAttribute('data-scheme'),
      pillCount: document.querySelectorAll('#type-grid .type-pill').length,
      hasInstallBtn: Boolean(document.getElementById('install-btn')),
      hasOfflineBox: Boolean(document.querySelector('details.offline-box')),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }))()`);

    assert.equal(metrics.scheme, 'dark');
    assert.equal(metrics.pillCount, 9);
    assert.equal(metrics.hasInstallBtn, true);
    assert.equal(metrics.hasOfflineBox, true);
    assert.ok(metrics.overflowX <= 1, `Unexpected horizontal overflow: ${metrics.overflowX}`);
    assertZeroErrors(page, 'dark-1280');

    // Light theme in narrow sidebar width (440px)
    await page.setViewport(440, 800);
    await page.goto(`${BASE_URL}/?scheme=light&lang=en`);
    await page.waitFor("document.querySelectorAll('#type-grid .type-pill').length === 9", { timeoutMs: 8000 });
    const narrow = await page.evaluate(`(() => ({
      scheme: document.documentElement.getAttribute('data-scheme'),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }))()`);
    assert.equal(narrow.scheme, 'light');
    assert.ok(narrow.overflowX <= 1, `Unexpected sidebar overflow: ${narrow.overflowX}`);
    assertZeroErrors(page, 'light-440');
  } finally {
    await page.close();
  }
});

test('E2E: When Open Artifacts daemon is running, shell switches seamlessly to embedded iframe with legacy .design/ strip', async () => {
  const fake = await startFakeDaemon();
  const connectedShell = createGalleryServer({
    port: 0,
    designHome: oaHome,
    oaHome: fake.home,
    stateFile,
    autoConnect: false,
    scanShared: false,
    exitOnShutdown: false
  });
  const { url: connectedUrl } = await connectedShell.start();
  const page = await browser.newPage({ width: 1024, height: 768 });
  try {
    await page.goto(`${connectedUrl}/?scheme=dark&lang=zh-CN`);
    await page.waitFor("Boolean(document.getElementById('embed-host')?.classList.contains('active') && document.getElementById('oa-frame')?.getAttribute('src')?.startsWith('http://127.0.0.1:'))", { timeoutMs: 8000 });

    const state = await page.evaluate(`(() => ({
      setupHidden: document.getElementById('setup-view')?.classList.contains('hidden'),
      embedActive: document.getElementById('embed-host')?.classList.contains('active'),
      frameSrc: document.getElementById('oa-frame')?.getAttribute('src') || '',
      legacyVisible: document.getElementById('legacy-strip')?.classList.contains('visible'),
      legacyText: document.getElementById('legacy-list')?.textContent || ''
    }))()`);

    assert.equal(state.setupHidden, true);
    assert.equal(state.embedActive, true);
    assert.match(state.frameSrc, /^http:\/\/127\.0\.0\.1:\d+\//);
    assert.equal(state.legacyVisible, true);
    assert.match(state.legacyText, /Legacy Slides/);
    assertZeroErrors(page, 'connected-embed');
  } finally {
    await page.close();
    await connectedShell.close();
    await fake.close();
  }
});

test.after(async () => {
  await browser.close();
  await instance.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
