import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

function isExecutable(file) {
  if (!file) return false;
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function findChromiumPath() {
  if (isExecutable(process.env.BROWSER_PATH)) return process.env.BROWSER_PATH;

  const candidates = [];
  const cacheDirs = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
  ];
  for (const cache of cacheDirs) {
    if (!fs.existsSync(cache)) continue;
    const builds = fs.readdirSync(cache, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^chromium-\d+$/.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const build of builds) {
      const dir = path.join(cache, build);
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('chrome-mac')) {
          candidates.push(path.join(dir, entry.name, 'Chromium.app/Contents/MacOS/Chromium'));
        } else if (entry.name.startsWith('chrome-linux')) {
          candidates.push(path.join(dir, entry.name, 'chrome'));
        }
      }
    }
  }

  candidates.push(
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  );

  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }
  throw new Error('No Chromium/Chrome binary found (set BROWSER_PATH)');
}

class CdpConnection {
  #ws;
  #nextId = 1;
  #pending = new Map();
  #listeners = new Map();

  constructor(ws) {
    this.#ws = ws;
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const entry = this.#pending.get(msg.id);
        if (!entry) return;
        this.#pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(`CDP ${entry.method}: ${msg.error.message}`);
          if (entry.callerStack) err.stack += `\nCaused by:\n${entry.callerStack}`;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
        return;
      }
      const key = `${msg.sessionId || ''}:${msg.method}`;
      const handlers = this.#listeners.get(key);
      if (handlers) {
        for (const fn of handlers) fn(msg.params);
      }
      const wildcard = this.#listeners.get(`*:${msg.method}`);
      if (wildcard) {
        for (const fn of wildcard) fn(msg.params, msg.sessionId);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.#nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    const callerStack = new Error().stack?.split('\n').slice(1, 6).join('\n') || '';
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, method, callerStack });
      this.#ws.send(JSON.stringify(payload));
    });
  }

  on(method, handler, sessionId = '') {
    const key = `${sessionId}:${method}`;
    let set = this.#listeners.get(key);
    if (!set) {
      set = new Set();
      this.#listeners.set(key, set);
    }
    set.add(handler);
    return () => set.delete(handler);
  }

  close() {
    for (const [, entry] of this.#pending) {
      entry.reject(new Error('CDP connection closed'));
    }
    this.#pending.clear();
    try {
      this.#ws.close();
    } catch {}
  }
}

export class PageSession {
  #conn;
  #targetId;
  #sessionId;
  #unsubs = [];
  pageErrors = [];
  consoleErrors = [];
  frames = new Map(); // sessionId -> { url }

  constructor(conn, targetId, sessionId) {
    this.#conn = conn;
    this.#targetId = targetId;
    this.#sessionId = sessionId;

    this.#unsubs.push(
      conn.on('Runtime.exceptionThrown', (params) => {
        const details = params?.exceptionDetails;
        const text = details?.exception?.description || details?.text || 'Uncaught exception';
        this.pageErrors.push(text);
      }, sessionId),
      conn.on('Runtime.consoleAPICalled', (params) => {
        if (params?.type === 'error') {
          const text = (params.args || [])
            .map((a) => a.value ?? a.description ?? '')
            .join(' ')
            .trim() || 'console.error';
          this.consoleErrors.push(text);
        }
      }, sessionId),
      conn.on('Target.attachedToTarget', (params) => {
        if (params?.sessionId && params?.targetInfo) {
          this.frames.set(params.sessionId, {
            url: params.targetInfo.url,
            type: params.targetInfo.type,
          });
          conn.send('Runtime.enable', {}, params.sessionId).catch(() => {});
          conn.send('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {});
        }
      }, sessionId),
    );
  }

  get sessionId() {
    return this.#sessionId;
  }

  async init({ width = 1280, height = 800, colorScheme = 'light' } = {}) {
    await this.#conn.send('Page.enable', {}, this.#sessionId);
    await this.#conn.send('Runtime.enable', {}, this.#sessionId);
    await this.#conn.send('DOM.enable', {}, this.#sessionId);
    await this.setViewport(width, height);
    await this.setColorScheme(colorScheme);
  }

  async setViewport(width, height) {
    await this.#conn.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    }, this.#sessionId);
  }

  async setColorScheme(scheme) {
    await this.#conn.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: scheme }],
    }, this.#sessionId);
  }

  async goto(url) {
    const loadPromise = new Promise((resolve) => {
      const off = this.#conn.on('Page.loadEventFired', () => {
        off();
        resolve();
      }, this.#sessionId);
    });
    const nav = await this.#conn.send('Page.navigate', { url }, this.#sessionId);
    if (nav?.errorText) {
      throw new Error(`Navigation error for ${url}: ${nav.errorText}`);
    }
    await Promise.race([
      loadPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout navigating to ${url}`)), 20000)),
    ]);
    await this.waitFor(
      () => document.readyState === 'complete' && location.href !== 'about:blank',
      { timeoutMs: 10000, label: `document ready for ${url}` },
    );
  }

  async reload({ ignoreCache = true } = {}) {
    const loadPromise = new Promise((resolve) => {
      const off = this.#conn.on('Page.loadEventFired', () => {
        off();
        resolve();
      }, this.#sessionId);
    });
    await this.#conn.send('Page.reload', { ignoreCache }, this.#sessionId);
    await Promise.race([
      loadPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout reloading page')), 20000)),
    ]);
  }

  async evaluate(expression, arg = undefined, sessionId = this.#sessionId) {
    const expr = typeof expression === 'function'
      ? `(${expression.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`
      : expression;
    const res = await this.#conn.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed');
    }
    return res.result?.value;
  }

  async waitFor(fnOrExpr, { timeoutMs = 15000, intervalMs = 100, label = 'condition', sessionId = this.#sessionId } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await this.evaluate(fnOrExpr, undefined, sessionId);
      if (val) return val;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`);
  }

  async click(selector, sessionId = this.#sessionId) {
    const box = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
    })()`, undefined, sessionId);
    if (!box || box.width <= 0 || box.height <= 0) {
      throw new Error(`Element not clickable: ${selector}`);
    }
    await this.#conn.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: box.x, y: box.y,
    }, this.#sessionId);
    await this.#conn.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1,
    }, this.#sessionId);
    await this.#conn.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1,
    }, this.#sessionId);
  }

  async fill(selector, text, sessionId = this.#sessionId) {
    await this.click(selector, sessionId);
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
      el.focus();
      if ('value' in el) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
        if (setter) setter.call(el, ${JSON.stringify(text)});
        else el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`, undefined, sessionId);
  }

  async type(text) {
    await this.#conn.send('Input.insertText', { text }, this.#sessionId);
  }

  async pressKey(key, code = key, keyCode = 0) {
    await this.#conn.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode,
    }, this.#sessionId);
    await this.#conn.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode,
    }, this.#sessionId);
  }

  async screenshot(filePath) {
    const { data } = await this.#conn.send('Page.captureScreenshot', { format: 'png' }, this.#sessionId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }

  clearErrors() {
    this.pageErrors.length = 0;
    this.consoleErrors.length = 0;
  }

  async close() {
    for (const off of this.#unsubs) off();
    this.#unsubs.length = 0;
    await this.#conn.send('Target.closeTarget', { targetId: this.#targetId }).catch(() => {});
  }
}

export async function launchBrowser() {
  const chromePath = findChromiumPath();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-e2e-chrome-'));
  const proc = spawn(chromePath, [
    '--headless=new',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-sandbox',
    '--disable-background-networking',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  let wsUrl = '';
  let stderrBuf = '';
  try {
    wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for DevTools URL. stderr:\n${stderrBuf}`));
      }, 15000);
      proc.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      proc.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early (${code ?? signal}). stderr:\n${stderrBuf}`));
      });
    });

    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket connect timeout')), 10000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', (err) => { clearTimeout(timer); reject(err.error || new Error('WebSocket error')); }, { once: true });
    });

    const conn = new CdpConnection(ws);
    return {
      async newPage(opts = {}) {
        const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
        const page = new PageSession(conn, targetId, sessionId);
        await page.init(opts);
        return page;
      },
      async close() {
        try {
          await Promise.race([
            conn.send('Browser.close'),
            new Promise((r) => setTimeout(r, 2000)),
          ]);
        } catch {}
        conn.close();
        if (proc.exitCode === null && proc.signalCode === null) {
          proc.kill('SIGKILL');
          await new Promise((r) => proc.once('exit', r));
        }
        fs.rmSync(userDataDir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill('SIGKILL');
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw err;
  }
}
