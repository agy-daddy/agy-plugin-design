import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { launchBrowser, findChromiumPath } from './cdp-helper.mjs';

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SCREENSHOT_DIR = process.env.AGY_E2E_SCREENSHOT_DIR || '';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-e2e-'));
const wsDir = path.join(tmpDir, 'workspace');
const designHome = path.join(tmpDir, 'agy-design-home');
const stateFile = path.join(tmpDir, 'runtime-state.json');

fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(designHome, { recursive: true });
fs.writeFileSync(stateFile, JSON.stringify({
  workspaceRoot: wsDir,
  workspaceName: 'e2e-workspace',
  hostScheme: 'light',
  updatedAt: Date.now(),
}));

process.env.AGY_DESIGN_HOME = designHome;
process.env.AGY_DESIGN_STATE_FILE = stateFile;

const {
  server,
  stopOwnedEditors,
} = await import('../../src/gallery-server.mjs');

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});

const addr = server.address();
const BASE_URL = `http://127.0.0.1:${addr.port}`;
const browser = await launchBrowser();

function assertZeroErrors(page, context) {
  assert.deepEqual(page.pageErrors, [], `${context}: unexpected pageerror(s)`);
  assert.deepEqual(page.consoleErrors, [], `${context}: unexpected console.error(s)`);
}

async function assertGeometryInvariants(page, { viewportWidth, viewportHeight, label, expectPreviewModal = false }) {
  const metrics = await page.evaluate(`(() => {
    const docEl = document.documentElement;
    const scrollEl = document.getElementById('mainScroll');
    const imgs = [...document.querySelectorAll('img.bda-thumb')].map((img) => {
      const r = img.getBoundingClientRect();
      return {
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        width: r.width,
        height: r.height,
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
      };
    });
    const dlg = document.querySelector('#dialogScrim:not(.hidden) .bda-dialog');
    let modal = null;
    if (dlg) {
      const dr = dlg.getBoundingClientRect();
      const preview = dlg.querySelector('#examplePreview');
      const pr = preview ? preview.getBoundingClientRect() : null;
      const buttons = [...dlg.querySelectorAll('.bda-dialog-actions button')].map((b) => {
        const br = b.getBoundingClientRect();
        const style = getComputedStyle(b);
        return {
          id: b.id,
          visible: style.display !== 'none' && style.visibility !== 'hidden' && br.width > 0 && br.height > 0,
          top: br.top,
          bottom: br.bottom,
          left: br.left,
          right: br.right,
        };
      });
      modal = {
        top: dr.top,
        bottom: dr.bottom,
        left: dr.left,
        right: dr.right,
        preview: pr ? { width: pr.width, height: pr.height, top: pr.top, bottom: pr.bottom, left: pr.left, right: pr.right } : null,
        buttons,
      };
    }
    return {
      docScrollWidth: docEl.scrollWidth,
      docClientWidth: docEl.clientWidth,
      mainScrollWidth: scrollEl ? scrollEl.scrollWidth : 0,
      mainClientWidth: scrollEl ? scrollEl.clientWidth : 0,
      scheme: docEl.dataset.scheme || docEl.dataset.hostScheme || '',
      imgs,
      modal,
    };
  })()`);

  assert.ok(
    metrics.docScrollWidth <= metrics.docClientWidth + 1,
    `${label}: document horizontal overflow (${metrics.docScrollWidth} > ${metrics.docClientWidth + 1})`,
  );
  assert.ok(
    metrics.mainScrollWidth <= metrics.mainClientWidth + 1,
    `${label}: mainScroll horizontal overflow (${metrics.mainScrollWidth} > ${metrics.mainClientWidth + 1})`,
  );

  for (const img of metrics.imgs) {
    assert.equal(img.complete, true, `${label}: thumbnail img did not finish loading`);
    assert.ok(img.naturalWidth > 0 && img.naturalHeight > 0, `${label}: thumbnail img has zero natural dimensions`);
    const naturalRatio = img.naturalWidth / img.naturalHeight;
    const renderedRatio = img.width / img.height;
    const diff = Math.abs(renderedRatio - naturalRatio) / naturalRatio;
    assert.ok(diff <= 0.02, `${label}: thumbnail aspect ratio drift ${(diff * 100).toFixed(2)}% > 2%`);
    assert.ok(img.left >= 0 && img.right <= viewportWidth + 1, `${label}: thumbnail overflows viewport horizontally`);
  }

  if (expectPreviewModal) {
    assert.ok(metrics.modal, `${label}: expected preview modal to be open`);
    assert.ok(metrics.modal.top >= 0, `${label}: modal top (${metrics.modal.top}) < 0`);
    assert.ok(metrics.modal.bottom <= viewportHeight + 1, `${label}: modal bottom (${metrics.modal.bottom}) > ${viewportHeight}`);
    assert.ok(metrics.modal.left >= 0 && metrics.modal.right <= viewportWidth + 1, `${label}: modal overflows horizontally`);
    assert.ok(metrics.modal.buttons.length >= 2, `${label}: modal action buttons missing`);
    for (const btn of metrics.modal.buttons) {
      assert.equal(btn.visible, true, `${label}: button ${btn.id} is not visible`);
      assert.ok(btn.top >= 0 && btn.bottom <= viewportHeight + 1, `${label}: button ${btn.id} outside vertical viewport`);
      assert.ok(btn.left >= 0 && btn.right <= viewportWidth + 1, `${label}: button ${btn.id} outside horizontal viewport`);
    }
    if (metrics.modal.preview) {
      const targetRatio = 1200 / 750;
      const renderedRatio = metrics.modal.preview.width / metrics.modal.preview.height;
      const diff = Math.abs(renderedRatio - targetRatio) / targetRatio;
      assert.ok(diff <= 0.02, `${label}: preview stage aspect ratio drift ${(diff * 100).toFixed(2)}% > 2%`);
    }
  }
}

test('E2E 1: Gallery loads built-in examples, searches, filters, and toggles view without errors', async () => {
  const page = await browser.newPage({ width: 1280, height: 800, colorScheme: 'light' });
  try {
    await page.goto(`${BASE_URL}/?lang=zh-CN&scheme=light`);
    await page.waitFor(() => document.querySelectorAll('#examples .bda-example').length >= 3, {
      label: 'built-in examples rendered',
    });

    const exampleCount = await page.evaluate(() => document.querySelectorAll('#examples .bda-example').length);
    assert.ok(exampleCount >= 3, `Expected >= 3 built-in examples, got ${exampleCount}`);

    // Create two works via UI ("Use template" on first two examples) to test search & filter
    // Instantiating with openAfter=true opens #editorView; click #backBtn to return to gallery
    await page.click('#examples .bda-example:nth-child(1) button[data-act="instantiate"]');
    await page.waitFor(() => !document.getElementById('editorView').classList.contains('hidden'), {
      label: 'editorView opened after first instantiate',
    });
    await page.click('#backBtn');
    await page.waitFor(() => !document.getElementById('listView').classList.contains('hidden') && document.querySelectorAll('#container .bda-item').length >= 1, {
      label: 'first instantiated work appears after returning from editor',
    });
    await page.click('#examples .bda-example:nth-child(2) button[data-act="instantiate"]');
    await page.waitFor(() => !document.getElementById('editorView').classList.contains('hidden'), {
      label: 'editorView opened after second instantiate',
    });
    await page.click('#backBtn');
    await page.waitFor(() => !document.getElementById('listView').classList.contains('hidden') && document.querySelectorAll('#container .bda-item').length >= 2, {
      label: 'second instantiated work appears after returning from editor',
    });

    // Search filter
    const firstTitle = await page.evaluate(() => document.querySelector('#container .bda-item .bda-name')?.textContent?.trim() || '');
    assert.ok(firstTitle.length > 0, 'First work title should be non-empty');
    await page.fill('#q', firstTitle);
    const filteredCount = await page.evaluate(() => document.querySelectorAll('#container .bda-item').length);
    assert.ok(filteredCount >= 1 && filteredCount <= 2);

    // Clear search
    await page.click('#clearSearch');
    const restoredCount = await page.evaluate(() => document.querySelectorAll('#container .bda-item').length);
    assert.ok(restoredCount >= 2, 'Clearing search should restore all works');

    // Search non-existent -> empty state -> clear filters button
    await page.fill('#q', 'nonexistent-query-xyz-999');
    await page.waitFor(() => Boolean(document.getElementById('clearFilterBtn')), {
      label: 'empty search state clear button',
    });
    await page.click('#clearFilterBtn');
    await page.waitFor(() => document.querySelectorAll('#container .bda-item').length >= 2, {
      label: 'works restored after clearFilterBtn',
    });

    // Toggle grid/list view mode
    await page.click('#viewModeBtn');
    await page.waitFor(() => Boolean(document.querySelector('#container .bda-list')), {
      label: 'switched to list view',
    });
    await page.click('#viewModeBtn');
    await page.waitFor(() => Boolean(document.querySelector('#container .bda-grid')), {
      label: 'switched back to grid view',
    });

    assertZeroErrors(page, 'Gallery workflow');
  } finally {
    await page.close();
  }
});

test('E2E 2: Slides editor create, edit, sync to disk, reload persistence, rename, and delete', async () => {
  const page = await browser.newPage({ width: 1280, height: 800, colorScheme: 'light' });
  try {
    await page.goto(`${BASE_URL}/?lang=zh-CN&scheme=light`);
    await page.waitFor(() => document.querySelectorAll('#tiles .bda-tile').length >= 2, {
      label: 'create tiles rendered',
    });

    // Create new Slides project via Create Dialog
    await page.click('#tiles .bda-tile[data-skill="claude-slides"]');
    await page.waitFor(() => Boolean(document.getElementById('createScaffoldBtn')), {
      label: 'slides create dialog opened',
    });
    await page.click('#createScaffoldBtn');

    // Wait for Slides item to appear in gallery and open editor
    const slideRoot = await page.waitFor(() => {
      const el = document.querySelector('#container .bda-item[data-skill="claude-slides"]');
      return el ? el.getAttribute('data-root') : null;
    }, { label: 'slides work created in gallery' });

    const deckPath = path.join(slideRoot, 'project', 'deck.json');
    assert.equal(fs.existsSync(deckPath), true, 'deck.json should exist on disk');
    const initialDeck = JSON.parse(fs.readFileSync(deckPath, 'utf8'));
    const initialSlideCount = initialDeck.order?.length || 1;

    // Open in gallery editor view first to verify iframe launch, then open editor URL directly for full edit + reload test
    const openRes = await page.evaluate(async (r) => {
      const resp = await fetch('/api/open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ skill: 'claude-slides', root: r }),
      });
      return resp.json();
    }, slideRoot);
    assert.equal(openRes.ok, true, `Failed to open slides editor: ${JSON.stringify(openRes)}`);

    const editorPage = await browser.newPage({ width: 1280, height: 800, colorScheme: 'light' });
    try {
      await editorPage.goto(openRes.url);
      await editorPage.waitFor(() => Boolean(document.querySelector('button[aria-label="Add slide"]')), {
        label: 'slides editor Add slide button',
      });

      // Click "Add slide" then pick "Blank" layout in the New slide picker
      await editorPage.click('button[aria-label="Add slide"]');
      await editorPage.waitFor(() => {
        const btns = [...document.querySelectorAll('button')];
        const blank = btns.find((b) => /\bBlank\b/.test(b.textContent || ''));
        if (blank) blank.setAttribute('data-e2e-blank-slide', '1');
        return Boolean(blank);
      }, { label: 'New slide layout picker opened' });
      await editorPage.click('button[data-e2e-blank-slide="1"]');

      // Wait for disk persistence (deck.json order count increases)
      await editorPage.waitFor(() => {
        const dot = document.querySelector('.tb-sync-dot');
        return dot && /saved|synced/i.test(dot.getAttribute('aria-label') || '');
      }, { label: 'slides sync dot reports saved' });

      const deadline = Date.now() + 10000;
      let updatedDeck = initialDeck;
      while (Date.now() < deadline) {
        updatedDeck = JSON.parse(fs.readFileSync(deckPath, 'utf8'));
        if ((updatedDeck.order?.length || 0) > initialSlideCount) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(
        updatedDeck.order.length,
        initialSlideCount + 1,
        'deck.json on disk should persist added slide',
      );

      // Force reload editor page and verify UI reflects persisted slide count
      await editorPage.reload({ ignoreCache: true });
      await editorPage.waitFor(() => {
        return document.body.innerText.includes('2') && Boolean(document.querySelector('button[aria-label="Add slide"]'));
      }, { label: 'reloaded slides editor shows 2 slides' });

      assertZeroErrors(editorPage, 'Slides editor');
    } finally {
      await editorPage.close();
    }

    // Rename and Delete from Gallery UI
    await page.reload({ ignoreCache: true });
    await page.waitFor(`Boolean(document.querySelector('#container .bda-item[data-root=' + JSON.stringify(${JSON.stringify(slideRoot)}) + ']'))`, {
      label: 'slides item visible after gallery reload',
    });

    await page.click(`#container .bda-item[data-root=${JSON.stringify(slideRoot)}] button[data-act="more"]`);
    await page.waitFor(() => Boolean(document.querySelector('[data-menu-action="rename"]')), {
      label: 'more actions menu opened',
    });
    await page.click('[data-menu-action="rename"]');
    await page.waitFor(() => Boolean(document.getElementById('renameInput')), {
      label: 'rename dialog opened',
    });
    await page.fill('#renameInput', 'E2E Renamed Deck');
    await page.click('#renameSave');

    const renamedRoot = await page.waitFor(() => {
      const items = [...document.querySelectorAll('#container .bda-item[data-skill="claude-slides"]')];
      const match = items.find((el) => el.querySelector('.bda-name')?.textContent?.trim() === 'E2E Renamed Deck');
      return match ? match.getAttribute('data-root') : null;
    }, { label: 'renamed deck appears in gallery' });
    assert.ok(fs.existsSync(path.join(renamedRoot, 'project', 'deck.json')), 'renamed deck.json exists on disk');

    // Delete renamed deck via UI
    await page.click(`#container .bda-item[data-root=${JSON.stringify(renamedRoot)}] button[data-act="more"]`);
    await page.waitFor(() => Boolean(document.querySelector('[data-menu-action="delete"]')), {
      label: 'delete menu item visible',
    });
    await page.click('[data-menu-action="delete"]');
    await page.waitFor(() => Boolean(document.getElementById('deleteConfirm')), {
      label: 'delete confirm dialog opened',
    });
    await page.click('#deleteConfirm');
    await page.waitFor(`!document.querySelector('#container .bda-item[data-root=' + JSON.stringify(${JSON.stringify(renamedRoot)}) + ']')`, {
      label: 'deleted deck removed from gallery',
    });
    assert.equal(fs.existsSync(renamedRoot), false, 'deleted deck folder should be moved to trash');

    assertZeroErrors(page, 'Gallery slides lifecycle');
  } finally {
    await page.close();
  }
});

test('E2E 3: Canvas (claude-design) editor create, edit, sync to disk, and reload persistence', async () => {
  const page = await browser.newPage({ width: 1280, height: 800, colorScheme: 'light' });
  try {
    await page.goto(`${BASE_URL}/?lang=zh-CN&scheme=light`);
    await page.waitFor(() => document.querySelectorAll('#tiles .bda-tile').length >= 2, {
      label: 'create tiles rendered',
    });

    await page.click('#tiles .bda-tile[data-skill="claude-design"]');
    await page.waitFor(() => Boolean(document.getElementById('createScaffoldBtn')), {
      label: 'canvas create dialog opened',
    });
    await page.click('#createScaffoldBtn');

    const canvasRoot = await page.waitFor(() => {
      const el = document.querySelector('#container .bda-item[data-skill="claude-design"]');
      return el ? el.getAttribute('data-root') : null;
    }, { label: 'canvas work created in gallery' });

    const canvasJsonPath = path.join(canvasRoot, 'project', 'canvas.json');
    assert.equal(fs.existsSync(canvasJsonPath), true, 'canvas.json should exist on disk');
    const initialCanvas = JSON.parse(fs.readFileSync(canvasJsonPath, 'utf8'));
    const initialNodesCount = JSON.stringify(initialCanvas).length;

    const openRes = await page.evaluate(async (r) => {
      const resp = await fetch('/api/open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ skill: 'claude-design', root: r }),
      });
      return resp.json();
    }, canvasRoot);
    assert.equal(openRes.ok, true, `Failed to open canvas editor: ${JSON.stringify(openRes)}`);

    const editorPage = await browser.newPage({ width: 1280, height: 800, colorScheme: 'light' });
    try {
      await editorPage.goto(openRes.url);
      await editorPage.waitFor(() => Boolean(document.querySelector('button[aria-label="Note"]')), {
        label: 'canvas editor Note tool button',
      });

      // Select Sticky Note tool and click on canvas to add a note
      await editorPage.click('button[aria-label="Note"]');
      await editorPage.click('main, [role="application"], canvas');

      // Wait for sync dot to report synced/saved
      await editorPage.waitFor(() => {
        const dot = document.querySelector('.tb-sync-dot');
        return dot && /saved|synced/i.test(dot.getAttribute('aria-label') || '');
      }, { label: 'canvas sync dot reports synced' });

      // Wait for canvas.json on disk to grow / change
      const deadline = Date.now() + 10000;
      let persistedContent = '';
      while (Date.now() < deadline) {
        persistedContent = fs.readFileSync(canvasJsonPath, 'utf8');
        if (persistedContent.length !== initialNodesCount) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.notEqual(persistedContent.length, initialNodesCount, 'canvas.json on disk should persist added note');

      // Force reload and verify persisted content survives reload
      await editorPage.reload({ ignoreCache: true });
      await editorPage.waitFor(() => Boolean(document.querySelector('button[aria-label="Select"]')), {
        label: 'reloaded canvas editor rendered',
      });
      const afterReloadContent = fs.readFileSync(canvasJsonPath, 'utf8');
      assert.equal(afterReloadContent, persistedContent, 'canvas.json should remain identical after reload');

      assertZeroErrors(editorPage, 'Canvas editor');
    } finally {
      await editorPage.close();
    }

    assertZeroErrors(page, 'Gallery canvas lifecycle');
  } finally {
    await page.close();
  }
});

test('E2E 4: Light/dark themes & 1280x800 / 1024x680 geometry, modal bounds, and <=2% image aspect ratio invariants', async () => {
  // Ensure at least one work has a real generated PNG thumbnail so .bda-thumb geometry is tested
  const res = await fetch(`${BASE_URL}/api/list`).then((r) => r.json());
  const firstWork = res.artifacts?.[0];
  assert.ok(firstWork, 'Expected at least one work in gallery for thumbnail geometry test');

  const thumbOut = path.join(designHome, 'thumbs', `${await import('node:crypto').then((c) => c.createHash('sha256').update(firstWork.root).digest('hex').slice(0, 24))}.png`);
  const previewUrl = `${BASE_URL}/api/preview?skill=${encodeURIComponent(firstWork.skill)}&root=${encodeURIComponent(firstWork.root)}`;
  await execFileAsync(process.execPath, [path.join(REPO_ROOT, 'tools/thumb.mjs'), previewUrl, thumbOut], {
    env: { ...process.env, BROWSER_PATH: findChromiumPath() },
    timeout: 30000,
  });
  assert.equal(fs.existsSync(thumbOut), true, 'Real PNG thumbnail should be generated');

  const matrix = [
    { scheme: 'light', width: 1280, height: 800 },
    { scheme: 'dark', width: 1280, height: 800 },
    { scheme: 'light', width: 1024, height: 680 },
    { scheme: 'dark', width: 1024, height: 680 },
  ];

  for (const { scheme, width, height } of matrix) {
    const label = `${scheme}-${width}x${height}`;
    const page = await browser.newPage({ width, height, colorScheme: scheme });
    try {
      await page.goto(`${BASE_URL}/?lang=zh-CN&scheme=${scheme}`);
      await page.waitFor(() => {
        const imgs = [...document.querySelectorAll('img.bda-thumb')];
        return imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      }, { label: `${label} gallery thumbnail loaded` });

      const activeScheme = await page.evaluate(() => document.documentElement.dataset.scheme);
      assert.equal(activeScheme, scheme, `${label}: expected data-scheme="${scheme}"`);

      await assertGeometryInvariants(page, { viewportWidth: width, viewportHeight: height, label, expectPreviewModal: false });
      if (SCREENSHOT_DIR) {
        await page.screenshot(path.join(SCREENSHOT_DIR, `gallery-${label}.png`));
      }

      // Open example preview modal (enlarged preview state) and check modal + action buttons + aspect ratio
      await page.click('#examples .bda-example:nth-child(1) button[data-act="preview"]');
      await page.waitFor(() => Boolean(document.querySelector('#dialogScrim:not(.hidden) .bda-dialog')), {
        label: `${label} preview modal opened`,
      });
      await assertGeometryInvariants(page, { viewportWidth: width, viewportHeight: height, label: `${label}-modal`, expectPreviewModal: true });
      if (SCREENSHOT_DIR && width === 1024 && height === 680) {
        await page.screenshot(path.join(SCREENSHOT_DIR, `modal-${label}.png`));
      }
      await page.click('#exampleClose');
      await page.waitFor(() => document.getElementById('dialogScrim').classList.contains('hidden'), {
        label: `${label} preview modal closed`,
      });

      assertZeroErrors(page, label);
    } finally {
      await page.close();
    }
  }
});

test.after(async () => {
  await stopOwnedEditors();
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
