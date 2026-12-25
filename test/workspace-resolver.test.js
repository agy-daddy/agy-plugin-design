'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  isRemoteWorkspaceUri,
  normalizeWorkspaceUri,
  isForbiddenWorkspacePath,
  validateWorkspacePath,
  extractRawWorkspaceCandidates,
  resolveWorkspace
} = require('../src/workspace-resolver');
const { collectWorkspaceContext, mount, dispose } = require('../src/renderer');

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-ws-'));
const wsA = path.join(tmpBase, 'project-alpha');
const wsB = path.join(tmpBase, 'project-beta');
const fakePluginRoot = path.join(tmpBase, 'fake-plugin-root');
fs.mkdirSync(wsA, { recursive: true });
fs.mkdirSync(wsB, { recursive: true });
fs.mkdirSync(fakePluginRoot, { recursive: true });

const realWsA = fs.realpathSync.native ? fs.realpathSync.native(wsA) : fs.realpathSync(wsA);
const realWsB = fs.realpathSync.native ? fs.realpathSync.native(wsB) : fs.realpathSync(wsB);

test('L1 resolves exact active cascadeId workspace from GetAllCascadeTrajectories', async () => {
  const res = await resolveWorkspace({
    cascadeId: 'conv-b',
    rpc: {
      call: async (method) => {
        assert.equal(method, 'GetAllCascadeTrajectories');
        return {
          trajectorySummaries: {
            'conv-a': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsA}` }] },
            'conv-b': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsB}` }] }
          }
        };
      }
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.workspaceRoot, realWsB);
  assert.equal(res.source, 'L1-rpc-cascade');
});

test('L2 resolves explicit DOM path hints when cascadeId is absent', async () => {
  const res = await resolveWorkspace({
    workspaceHints: { domPaths: [`file://${wsA}`] },
    rpc: { call: async () => ({ trajectorySummaries: {} }) }
  });
  assert.equal(res.ok, true);
  assert.equal(res.workspaceRoot, realWsA);
  assert.equal(res.source, 'L2-dom-path');
});

test('L3 matches active conversation title / titlebar name across multiple workspaces', async () => {
  const res = await resolveWorkspace({
    workspaceHints: {
      activeConversationTitle: 'Design Beta Cards',
      workspaceNameHints: ['project-beta']
    },
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'conv-a': {
            workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsA}` }],
            annotations: { title: 'Alpha Refactor' }
          },
          'conv-b': {
            workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsB}` }],
            annotations: { title: 'Design Beta Cards' }
          }
        }
      })
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.workspaceRoot, realWsB);
  assert.equal(res.source, 'L3-dom-title');
});

test('L4 falls back to single active workspace, and refuses ambiguous multi-workspace guess (no process.cwd fallback)', async () => {
  const single = await resolveWorkspace({
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'only-one': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsA}` }] }
        }
      })
    }
  });
  assert.equal(single.ok, true);
  assert.equal(single.workspaceRoot, realWsA);
  assert.equal(single.source, 'L4-single-active');

  const ambiguous = await resolveWorkspace({
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'conv-1': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsA}` }] },
          'conv-2': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsB}` }] }
        }
      })
    }
  });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.reason, 'NO_WORKSPACE');
  assert.equal(ambiguous.workspaceRoot, '');
});

test('rejects remote URIs (ssh-remote, vscode-remote, dev-container, wsl+) and missing directories', async () => {
  for (const uri of [
    'vscode-remote://ssh-remote+prod/srv/app',
    'ssh-remote://devbox/home/user/repo',
    'dev-container://attached/app',
    'wsl+Ubuntu/home/dev/app',
    path.join(tmpBase, 'nonexistent-folder')
  ]) {
    if (!uri.startsWith(tmpBase)) {
      assert.equal(isRemoteWorkspaceUri(uri), true, `Expected remote URI: ${uri}`);
    }
    const v = validateWorkspacePath(uri);
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'REMOTE_OR_UNMOUNTED');
  }

  const rpcRemote = await resolveWorkspace({
    cascadeId: 'remote-conv',
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'remote-conv': { workspaces: [{ workspaceFolderAbsoluteUri: 'vscode-remote://ssh-remote+box/workspace' }] }
        }
      })
    }
  });
  assert.equal(rpcRemote.ok, false);
  assert.equal(rpcRemote.reason, 'REMOTE_OR_UNMOUNTED');
});

test('rejects plugin install dir, system roots, home dir, and symlinked plugin paths', () => {
  // /System、/Applications 是 macOS 目录，在 Windows 上会被解析成 <当前盘>:\System，不代表系统目录；按平台校验真实系统目录。
  const systemDirs = process.platform === 'win32'
    ? [process.env.SystemRoot || 'C:\\Windows', process.env.ProgramFiles || 'C:\\Program Files', 'C:\\']
    : ['/System', '/Applications'];
  for (const p of ['/', os.homedir(), ...systemDirs, fakePluginRoot]) {
    assert.equal(isForbiddenWorkspacePath(p, { pluginRoot: fakePluginRoot }), true, `Expected forbidden: ${p}`);
  }
  const v = validateWorkspacePath(fakePluginRoot, { pluginRoot: fakePluginRoot });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'FORBIDDEN_WORKSPACE_PATH');

  const linkToPlugin = path.join(tmpBase, 'symlink-to-plugin');
  fs.symlinkSync(fakePluginRoot, linkToPlugin);
  const vLink = validateWorkspacePath(linkToPlugin, { pluginRoot: fakePluginRoot });
  assert.equal(vLink.ok, false);
  assert.equal(vLink.reason, 'FORBIDDEN_WORKSPACE_PATH');
});

test('normalizes Windows file:///c%3A URIs, single-slash file:/, double encoding, and #/? directory names', () => {
  const winOpts = {
    platform: 'win32',
    existsSync: (p) => p === 'c:\\Users\\Alice\\My App' || p === 'C:\\Users\\Alice\\My App',
    statSync: () => ({ isDirectory: () => true, isFile: () => false }),
    realpathSync: (p) => p
  };
  assert.equal(
    normalizeWorkspaceUri('file:///c%3A/Users/Alice/My%20App', winOpts),
    'c:\\Users\\Alice\\My App'
  );
  assert.equal(
    normalizeWorkspaceUri('file:///C:/Users/Alice/My%2520App', winOpts),
    'C:\\Users\\Alice\\My App'
  );
  assert.equal(
    normalizeWorkspaceUri('file:/C:/Users/Alice/My%20App', winOpts),
    'C:\\Users\\Alice\\My App'
  );
  const winValid = validateWorkspacePath('file:///c%3A/Users/Alice/My%20App', winOpts);
  assert.equal(winValid.ok, true);
  assert.equal(winValid.workspaceRoot, 'c:\\Users\\Alice\\My App');

  // Local directory with spaces, Chinese characters, and # / ? characters.
  // '#' and '?' are illegal in NTFS file names, so this case uses an in-memory
  // fs mock instead of touching disk; it must stay runnable on windows-latest.
  // A virtual win32 drive keeps path.win32.resolve deterministic on every host.
  const specialName = '中文 目录#1?v=2';
  const specialDir = 'C:\\Users\\Alice\\中文 目录#1?v=2';
  // NTFS accepts both separators and is case-insensitive; mirror that here.
  const winKey = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
  const specialKey = winKey(specialDir);
  const virtualOpts = {
    platform: 'win32',
    existsSync: (p) => winKey(p) === specialKey,
    statSync: () => ({ isDirectory: () => true, isFile: () => false }),
    realpathSync: (p) => p
  };

  assert.equal(
    normalizeWorkspaceUri(`file:/C:/Users/Alice/${specialName}`, virtualOpts),
    specialDir
  );
  const doubleEncoded = `file:///C:/Users/Alice/${encodeURIComponent(encodeURIComponent(specialName))}`;
  const vDouble = validateWorkspacePath(doubleEncoded, virtualOpts);
  assert.equal(vDouble.ok, true);
  assert.equal(vDouble.workspaceRoot, specialDir);

  const vHash = validateWorkspacePath(`file://${specialDir}`, virtualOpts);
  assert.equal(vHash.ok, true);
  assert.equal(vHash.workspaceRoot, specialDir);

  // Real-disk coverage for the same branch, only on filesystems where '#' / '?'
  // are legal in file names. Detected by actually trying, so windows-latest and
  // any other restrictive filesystem skip this block instead of failing on ENOENT.
  const realSpecialDir = path.join(tmpBase, specialName);
  let diskSupportsHashQuery = false;
  try {
    fs.mkdirSync(realSpecialDir, { recursive: true });
    diskSupportsHashQuery = true;
  } catch {}
  if (diskSupportsHashQuery) {
    const realSpecial = fs.realpathSync.native ? fs.realpathSync.native(realSpecialDir) : fs.realpathSync(realSpecialDir);
    const realDoubleEncoded = `file://${encodeURI(tmpBase)}/${encodeURIComponent(encodeURIComponent(specialName))}`;
    const vRealDouble = validateWorkspacePath(realDoubleEncoded);
    assert.equal(vRealDouble.ok, true);
    assert.equal(vRealDouble.workspaceRoot, realSpecial);
    const vRealHash = validateWorkspacePath(`file://${realSpecialDir}`);
    assert.equal(vRealHash.ok, true);
    assert.equal(vRealHash.workspaceRoot, realSpecial);
  }
});

test('resolves local .code-workspace file to first valid folder or parent dir and enforces forbidden guard', () => {
  const wsFolder = path.join(tmpBase, 'cw-target');
  fs.mkdirSync(wsFolder, { recursive: true });
  const realCwTarget = fs.realpathSync.native ? fs.realpathSync.native(wsFolder) : fs.realpathSync(wsFolder);

  const cwFile = path.join(tmpBase, 'app.code-workspace');
  fs.writeFileSync(cwFile, '// JSONC comment\n{\n  "folders": [\n    { "path": "./missing-dir" },\n    { "path": "./cw-target" },\n  ],\n}\n');
  const vCw = validateWorkspacePath(`file://${cwFile}`);
  assert.equal(vCw.ok, true);
  assert.equal(vCw.workspaceRoot, realCwTarget);

  // Fallback to parent directory when folders has no valid directory
  const subDir = path.join(tmpBase, 'cw-parent');
  fs.mkdirSync(subDir, { recursive: true });
  const realSubDir = fs.realpathSync.native ? fs.realpathSync.native(subDir) : fs.realpathSync(subDir);
  const cwFallback = path.join(subDir, 'empty.code-workspace');
  fs.writeFileSync(cwFallback, '{ "folders": [{ "path": "./does-not-exist" }] }');
  const vFallback = validateWorkspacePath(cwFallback);
  assert.equal(vFallback.ok, true);
  assert.equal(vFallback.workspaceRoot, realSubDir);

  // Forbidden folder inside .code-workspace must still be rejected
  const cwForbidden = path.join(tmpBase, 'forbidden.code-workspace');
  fs.writeFileSync(cwForbidden, JSON.stringify({ folders: [{ path: fakePluginRoot }] }));
  const vForbidden = validateWorkspacePath(cwForbidden, { pluginRoot: fakePluginRoot });
  assert.equal(vForbidden.ok, false);
  assert.equal(vForbidden.reason, 'FORBIDDEN_WORKSPACE_PATH');
});

test('extractRawWorkspaceCandidates extracts workspaceFolderPath, folderUri, and gitRootAbsoluteUri in priority order', () => {
  const cands = extractRawWorkspaceCandidates({
    workspaces: [{
      workspaceFolderAbsoluteUri: 'file:///a/folder',
      workspaceFolderPath: '/a/folder-path',
      folderUri: 'file:///a/folder-uri',
      gitRootAbsoluteUri: 'file:///a/git-root'
    }]
  });
  assert.equal(cands[0], 'file:///a/folder');
  assert.ok(cands.includes('/a/folder-path'));
  assert.ok(cands.includes('file:///a/folder-uri'));
  assert.ok(cands.indexOf('file:///a/folder') < cands.indexOf('file:///a/git-root'));
});

test('isolates titlebar DOM noise from domPaths and falls back to L3/L4 without short-circuiting', async () => {
  const mockDoc = {
    title: 'project-beta — Antigravity',
    querySelectorAll: (selector) => {
      if (selector.includes('data-workspace-path')) return [];
      if (selector.includes('@container/titlebar') && selector.includes('[title]')) {
        return [
          {
            getAttribute: (attr) => (attr === 'title' ? '/plan' : '/Users/missing/file.ts'),
            closest: () => null
          }
        ];
      }
      if (selector === '[class*="@container/titlebar"]') return [];
      return [];
    }
  };
  const ctx = collectWorkspaceContext({}, mockDoc);
  assert.deepEqual(ctx.workspaceHints.domPaths, []);
  assert.deepEqual(ctx.workspaceHints.titlebarPaths, ['/plan', '/Users/missing/file.ts']);

  // Non-remote invalid L2 domPaths + titlebarPaths must not block L3/L4 fallback
  const res = await resolveWorkspace({
    workspaceHints: {
      domPaths: ['/nonexistent/file.ts'],
      titlebarPaths: ['/plan'],
      activeConversationTitle: 'Design Beta Cards'
    },
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'conv-stale': {
            workspaces: [{ workspaceFolderAbsoluteUri: `file://${path.join(tmpBase, 'deleted-worktree')}` }],
            annotations: { title: 'Design Beta Cards' },
            lastUserViewTime: '2026-12-18T05:00:00Z'
          },
          'conv-valid': {
            workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsB}` }],
            annotations: { title: 'Design Beta Cards' },
            lastUserViewTime: '2026-12-17T05:00:00Z'
          }
        }
      })
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.workspaceRoot, realWsB);
  assert.equal(res.source, 'L3-dom-title');

  // Explicit remote URI in L2 domPaths must still be rejected immediately
  const remoteRes = await resolveWorkspace({
    workspaceHints: {
      domPaths: ['vscode-remote://ssh-remote+prod/srv/app']
    },
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'only-local': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsA}` }] }
        }
      })
    }
  });
  assert.equal(remoteRes.ok, false);
  assert.equal(remoteRes.reason, 'REMOTE_OR_UNMOUNTED');
});

test('L3b decodes percent-encoded Chinese/space basename and skips stale trajectories', async () => {
  const cnSpaceDir = path.join(tmpBase, '设计 工作区');
  fs.mkdirSync(cnSpaceDir, { recursive: true });
  const realCnSpace = fs.realpathSync.native ? fs.realpathSync.native(cnSpaceDir) : fs.realpathSync(cnSpaceDir);

  const res = await resolveWorkspace({
    workspaceHints: {
      workspaceNameHints: ['设计 工作区']
    },
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'stale': {
            workspaces: [{ workspaceFolderAbsoluteUri: `file://${encodeURI(path.join(tmpBase, 'old', '设计 工作区'))}` }],
            lastUserViewTime: '2026-12-18T06:00:00Z'
          },
          'active': {
            workspaces: [{ workspaceFolderAbsoluteUri: `file://${encodeURI(cnSpaceDir)}` }],
            lastUserViewTime: '2026-12-18T05:00:00Z'
          }
        }
      })
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.workspaceRoot, realCnSpace);
  assert.equal(res.source, 'L3-workspace-name');
});

test('renderer error card safely displays diagnostic path via textContent for REMOTE_OR_UNMOUNTED', async () => {
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      children: [],
      attrs: {},
      style: { setProperty: () => {} },
      listeners: {},
      _text: '',
      _html: '',
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      removeEventListener() {},
      querySelector(sel) {
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          const walk = (n) => {
            if (String(n.className || '').split(/\s+/).includes(cls)) return n;
            for (const ch of n.children || []) {
              const hit = walk(ch);
              if (hit) return hit;
            }
            return null;
          };
          return walk(this);
        }
        return null;
      },
      closest() { return null; },
      remove() {},
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v ?? ''); },
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v ?? ''); this.children = []; }
    };
    return el;
  };
  const root = makeEl('div');
  const mockDoc = {
    body: root,
    documentElement: root,
    createElement: makeEl,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  let registeredUnit = null;
  const badPath = 'vscode-remote://ssh-remote+<img src=x onerror=alert(1)>/repo';
  const prevDoc = globalThis.document;
  globalThis.document = mockDoc;
  try {
    await mount({
      mountRoot: root,
      topbar: {
        registerUnit: (def) => {
          registeredUnit = def;
          return () => {};
        }
      },
      hostDom: { getSessionId: () => 'c1', getShadowRoot: () => root },
      settings: { get: () => ({ openMode: 'sidebar' }), onChange: () => () => {} },
      locale: { get: () => 'zh-CN', onChange: () => () => {} },
      theme: { get: () => 'dark', onChange: () => () => {} },
      commands: {
        execute: async (cmd) => {
          if (cmd === 'design.prepareWorkbench') {
            return { ok: false, code: 'REMOTE_OR_UNMOUNTED', path: badPath, source: 'L2-dom-path' };
          }
          return { ok: true };
        }
      }
    }, { disableCspFallback: true });

    assert.ok(registeredUnit && typeof registeredUnit.onClick === 'function', 'Expected topbar unit to register');
    registeredUnit.onClick();
    await new Promise((r) => setTimeout(r, 30));

    const card = root.querySelector('.agy-design-error-card');
    assert.ok(card, 'Expected error card to render');
    const pathEl = card.querySelector('.agy-design-error-path');
    assert.ok(pathEl, 'Expected .agy-design-error-path to render');
    assert.equal(pathEl.textContent, `${badPath} (L2-dom-path)`);
    assert.equal(pathEl.innerHTML, '', 'Must use textContent instead of innerHTML');
  } finally {
    dispose();
    globalThis.document = prevDoc;
  }
});

test('surfaces WORKSPACE_ACCESS_DENIED instead of REMOTE_OR_UNMOUNTED when Node --permission throws ERR_ACCESS_DENIED', async () => {
  const deniedErr = Object.assign(new Error('Access to this API has been restricted'), {
    code: 'ERR_ACCESS_DENIED',
    permission: 'FileSystemRead'
  });
  const permOpts = {
    existsSync: () => { throw deniedErr; },
    statSync: () => { throw deniedErr; },
    realpathSync: () => { throw deniedErr; }
  };

  // Percent-encoded and #/? local paths still normalize cleanly when existsSync throws ERR_ACCESS_DENIED
  const resEncoded = validateWorkspacePath('file:///Volumes/external/My%20Project', permOpts);
  assert.equal(resEncoded.ok, false);
  assert.equal(resEncoded.reason, 'WORKSPACE_ACCESS_DENIED');
  assert.equal(resEncoded.path, path.resolve('/Volumes/external/My Project'));

  // Forbidden paths remain FORBIDDEN_WORKSPACE_PATH even when existsSync throws ERR_ACCESS_DENIED
  const forbiddenSysDir = process.platform === 'win32'
    ? (process.env.SystemRoot || 'C:\\Windows')
    : '/System';
  const resForbidden = validateWorkspacePath(forbiddenSysDir, permOpts);
  assert.equal(resForbidden.ok, false);
  assert.equal(resForbidden.reason, 'FORBIDDEN_WORKSPACE_PATH');

  // L1 RPC active local workspace denied by sandbox returns WORKSPACE_ACCESS_DENIED instead of REMOTE_OR_UNMOUNTED
  const resolved = await resolveWorkspace({
    cascadeId: 'sandbox-conv',
    ...permOpts,
    rpc: {
      call: async () => ({
        trajectorySummaries: {
          'sandbox-conv': { workspaces: [{ workspaceFolderAbsoluteUri: `file://${wsA}` }] }
        }
      })
    }
  });
  assert.equal(resolved.ok, false);
  assert.equal(resolved.reason, 'WORKSPACE_ACCESS_DENIED');
  assert.equal(resolved.path, path.resolve(wsA));
  assert.equal(resolved.source, 'L1-rpc-cascade');
});

test('renderer error card renders WORKSPACE_ACCESS_DENIED message and diagnostic path', async () => {
  const makeEl = (tag) => ({
    tagName: String(tag || 'div').toUpperCase(),
    className: '',
    children: [],
    attrs: {},
    style: { setProperty: () => {} },
    listeners: {},
    _text: '',
    _html: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
    removeEventListener() {},
    querySelector(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        const walk = (n) => {
          if (String(n.className || '').split(/\s+/).includes(cls)) return n;
          for (const ch of n.children || []) {
            const hit = walk(ch);
            if (hit) return hit;
          }
          return null;
        };
        return walk(this);
      }
      return null;
    },
    closest() { return null; },
    remove() {},
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v ?? ''); },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; }
  });
  const root = makeEl('div');
  const mockDoc = {
    body: root,
    documentElement: root,
    createElement: makeEl,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  let registeredUnit = null;
  const prevDoc = globalThis.document;
  globalThis.document = mockDoc;
  try {
    await mount({
      mountRoot: root,
      topbar: {
        registerUnit: (def) => {
          registeredUnit = def;
          return () => {};
        }
      },
      hostDom: { getSessionId: () => 'c2', getShadowRoot: () => root },
      settings: { get: () => ({ openMode: 'sidebar' }), onChange: () => () => {} },
      locale: { get: () => 'zh-CN', onChange: () => () => {} },
      theme: { get: () => 'dark', onChange: () => () => {} },
      commands: {
        execute: async (cmd) => {
          if (cmd === 'design.prepareWorkbench') {
            return { ok: false, code: 'WORKSPACE_ACCESS_DENIED', path: wsA, source: 'L1-rpc-cascade' };
          }
          return { ok: true };
        }
      }
    }, { disableCspFallback: true });

    assert.ok(registeredUnit && typeof registeredUnit.onClick === 'function');
    registeredUnit.onClick();
    await new Promise((r) => setTimeout(r, 30));

    const card = root.querySelector('.agy-design-error-card');
    assert.ok(card);
    assert.equal(card.getAttribute('data-error-code'), 'WORKSPACE_ACCESS_DENIED');
    const msgEl = card.querySelector('.agy-design-error-msg');
    assert.ok(msgEl && msgEl.textContent.includes('--permission'));
    const pathEl = card.querySelector('.agy-design-error-path');
    assert.ok(pathEl && pathEl.textContent === `${wsA} (L1-rpc-cascade)`);
  } finally {
    dispose();
    globalThis.document = prevDoc;
  }
});

test('never accesses workspace disk before fs.read is granted and accurately distinguishes none / read-only / read-write', async () => {
  let fsTouchCount = 0;
  const nativeRealpath = fs.realpathSync.native || fs.realpathSync;
  const countingOpts = (permMap) => ({
    permissionCheck: (scope) => Boolean(permMap[scope]),
    existsSync: (p) => { fsTouchCount++; return fs.existsSync(p); },
    statSync: (p) => { fsTouchCount++; return fs.statSync(p); },
    realpathSync: (p) => { fsTouchCount++; return nativeRealpath(p); }
  });

  // 1. None: zero disk access
  const resNone = validateWorkspacePath(`file://${wsA}`, countingOpts({ 'fs.read': false, 'fs.write': false }));
  assert.equal(resNone.ok, false);
  assert.equal(resNone.reason, 'WORKSPACE_ACCESS_DENIED');
  assert.equal(resNone.permission.level, 'none');
  assert.equal(resNone.permission.read, false);
  assert.equal(resNone.permission.write, false);
  assert.equal(fsTouchCount, 0, 'Must not touch workspace filesystem before fs.read is granted');

  // 2. Read-only: read=true, write=false
  const resRo = validateWorkspacePath(`file://${wsA}`, countingOpts({ 'fs.read': true, 'fs.write': false }));
  assert.equal(resRo.ok, true);
  assert.equal(resRo.workspaceRoot, realWsA);
  assert.equal(resRo.permission.level, 'read-only');
  assert.equal(resRo.permission.read, true);
  assert.equal(resRo.permission.write, false);

  // 3. Read-write: read=true, write=true
  const resRw = validateWorkspacePath(`file://${wsA}`, countingOpts({ 'fs.read': true, 'fs.write': true }));
  assert.equal(resRw.ok, true);
  assert.equal(resRw.permission.level, 'read-write');
  assert.equal(resRw.permission.read, true);
  assert.equal(resRw.permission.write, true);
});

test('renderer panel workspace permission entry handles none -> read-only -> read-write -> revoke and deny/cancel/error non-blocking', async () => {
  const makeEl = (tag) => ({
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    children: [],
    attrs: {},
    style: { setProperty: () => {} },
    listeners: {},
    disabled: false,
    _text: '',
    _html: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
    removeEventListener() {},
    click() {
      if (this.disabled) return;
      for (const fn of this.listeners.click || []) fn({ target: this });
    },
    querySelector(sel) {
      const walk = (n) => {
        if (sel.startsWith('#') && n.id === sel.slice(1)) return n;
        if (sel.startsWith('.') && String(n.className || '').split(/\s+/).includes(sel.slice(1))) return n;
        const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch && n.attrs?.[attrMatch[1]] === attrMatch[2]) return n;
        for (const ch of n.children || []) {
          const hit = walk(ch);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    },
    closest() { return null; },
    remove() {},
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v ?? ''); },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; }
  });

  const root = makeEl('div');
  const mockDoc = {
    body: root,
    documentElement: root,
    createElement: makeEl,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  let registeredUnit = null;
  let currentLevel = 'none';
  let nextOutcome = { ok: true, status: 'denied' };
  const permCalls = [];
  const prevDoc = globalThis.document;
  globalThis.document = mockDoc;

  const currentPermObj = () => ({
    sandboxed: true,
    read: currentLevel === 'read-only' || currentLevel === 'read-write',
    write: currentLevel === 'read-write',
    level: currentLevel
  });

  try {
    await mount({
      mountRoot: root,
      topbar: {
        registerUnit: (def) => {
          registeredUnit = def;
          return () => {};
        }
      },
      hostDom: { getSessionId: () => 'perm-conv', getShadowRoot: () => root },
      settings: { get: () => ({ openMode: 'sidebar' }), onChange: () => () => {} },
      locale: { get: () => 'zh-CN', onChange: () => () => {} },
      theme: { get: () => 'dark', onChange: () => () => {} },
      permissions: {
        requestWorkspaceAccess: async (req) => {
          permCalls.push({ kind: 'request', ...req });
          if (nextOutcome.throwErr) throw new Error(nextOutcome.throwErr);
          if (nextOutcome.status === 'approved') {
            currentLevel = req.access === 'read' ? 'read-only' : 'read-write';
            return { ok: true, status: 'approved', access: req.access, level: currentLevel };
          }
          return nextOutcome;
        },
        revokeWorkspaceAccess: async (req) => {
          permCalls.push({ kind: 'revoke', ...req });
          if (req.access === 'write') {
            currentLevel = 'read-only';
          } else {
            currentLevel = 'none';
          }
          return { ok: true, status: 'approved', access: req.access, level: currentLevel };
        }
      },
      commands: {
        execute: async (cmd) => {
          if (cmd === 'design.prepareWorkbench') {
            return {
              ok: true,
              url: 'http://127.0.0.1:3481',
              port: 3481,
              warm: true,
              hostLocale: 'zh-CN',
              workspaceRoot: currentLevel === 'none' ? '' : wsA,
              workspaceName: 'project-alpha',
              candidatePath: wsA,
              workspacePermission: currentPermObj(),
              ...(currentLevel === 'none' ? { warning: { code: 'WORKSPACE_ACCESS_DENIED', path: wsA } } : {})
            };
          }
          if (cmd === 'design.getWorkspacePermission') {
            return {
              ok: true,
              workspaceRoot: currentLevel === 'none' ? '' : wsA,
              workspaceName: 'project-alpha',
              candidatePath: wsA,
              permission: currentPermObj()
            };
          }
          return { ok: true };
        }
      }
    }, { disableCspFallback: true });

    registeredUnit.onClick();
    await new Promise((r) => setTimeout(r, 40));

    // 1. 未授权状态：不阻塞面板打开（iframe 正常挂载）且顶栏显示「未授权」并自动展开浮层
    const trigger = root.querySelector('[data-agy-action="workspace-permission"]');
    assert.ok(trigger, 'Workspace permission entry button must exist in panel header');
    assert.equal(trigger.getAttribute('data-perm-level'), 'none');
    assert.ok(root.querySelector('.agy-design-iframe'), 'Panel must stay non-blocking when workspace is unauthorized');
    const pop = root.querySelector('#agy-design-perm-popover');
    assert.equal(pop.getAttribute('data-hidden'), 'false');

    // 2. 拒绝读取权限 -> 明确提示且保持 none
    nextOutcome = { ok: true, status: 'denied' };
    pop.querySelector('[data-agy-perm-action="request-read"]').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(trigger.getAttribute('data-perm-level'), 'none');
    assert.equal(permCalls[0].access, 'read');
    assert.ok(pop.querySelector('.agy-design-perm-feedback').textContent.includes('拒绝'));

    // 3. 取消读取权限 -> 明确提示且保持 none
    nextOutcome = { ok: true, status: 'cancelled' };
    pop.querySelector('[data-agy-perm-action="request-read"]').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(trigger.getAttribute('data-perm-level'), 'none');
    assert.ok(pop.querySelector('.agy-design-perm-feedback').textContent.includes('取消'));

    // 4. 异常失败 -> 明确错误反馈且不阻塞面板
    nextOutcome = { throwErr: 'HOST_UNAVAILABLE' };
    pop.querySelector('[data-agy-perm-action="request-read"]').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(pop.querySelector('.agy-design-perm-feedback').getAttribute('data-tone'), 'error');

    // 5. 同意读取权限 -> 跃迁至 read-only（仅可读）
    nextOutcome = { ok: true, status: 'approved' };
    pop.querySelector('[data-agy-perm-action="request-read"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(trigger.getAttribute('data-perm-level'), 'read-only');
    assert.ok(trigger.querySelector('.agy-design-perm-label').textContent.includes('仅可读'));

    // 6. 分开申请写入权限 -> 跃迁至 read-write（可读写）
    nextOutcome = { ok: true, status: 'approved' };
    pop.querySelector('[data-agy-perm-action="request-write"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(trigger.getAttribute('data-perm-level'), 'read-write');
    assert.ok(trigger.querySelector('.agy-design-perm-label').textContent.includes('可读写'));

    // 7. 撤销写入权限 -> 平滑回落至 read-only
    pop.querySelector('[data-agy-perm-action="revoke-write"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(trigger.getAttribute('data-perm-level'), 'read-only');

    // 8. 撤销全部权限 -> 回落至 none
    pop.querySelector('[data-agy-perm-action="revoke-all"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(trigger.getAttribute('data-perm-level'), 'none');
  } finally {
    dispose();
    globalThis.document = prevDoc;
  }
});

test.after(() => {
  fs.rmSync(tmpBase, { recursive: true, force: true });
});
