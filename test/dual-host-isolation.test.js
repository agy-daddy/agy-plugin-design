'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

async function listenWithFallback(srv, preferredPort) {
  return await new Promise((resolve, reject) => {
    srv.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && preferredPort !== 0) {
        srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
      } else {
        reject(err);
      }
    });
    srv.listen(preferredPort, '127.0.0.1', () => resolve(srv.address().port));
  });
}

test('AC-10: Dual-host coexistence (Orca 3480/ORCA_DESIGN_HOME vs Agy 3481/AGY_DESIGN_HOME), shared .design/ discovery, and non-destructive shutdown', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-dual-host-'));
  const wsDir = path.join(tempRoot, 'shared-workspace');
  const orcaHome = path.join(tempRoot, 'orca-open-artifacts');
  const orcaStateFile = path.join(tempRoot, 'orca-state.json');
  const agyHome = path.join(tempRoot, 'agy-open-artifacts');
  const agyStateFile = path.join(tempRoot, 'agy-state.json');

  fs.mkdirSync(path.join(orcaHome, 'artifacts'), { recursive: true });
  fs.mkdirSync(agyHome, { recursive: true });

  // Seed an Orca-created canvas project inside shared <workspace>/.design/
  const orcaCanvasRoot = path.join(wsDir, '.design', 'orca-seeded-board');
  fs.mkdirSync(path.join(orcaCanvasRoot, 'project'), { recursive: true });
  fs.writeFileSync(
    path.join(orcaCanvasRoot, 'project', 'canvas.json'),
    JSON.stringify({ title: 'Orca Seeded Canvas' }, null, 2)
  );

  // Record index inside ORCA_DESIGN_HOME to assert Agy never modifies or deletes it
  const orcaRecordPath = path.join(orcaHome, 'artifacts', 'orca-index.json');
  const orcaIndexSnapshot = JSON.stringify({ v: 1, root: orcaCanvasRoot, type: 'design', title: 'Orca Seeded Canvas' });
  fs.writeFileSync(orcaRecordPath, orcaIndexSnapshot);
  fs.writeFileSync(orcaStateFile, JSON.stringify({ workspaceRoot: wsDir, workspaceName: 'shared-workspace' }));
  fs.writeFileSync(agyStateFile, JSON.stringify({ workspaceRoot: wsDir, workspaceName: 'shared-workspace', hostScheme: 'dark' }));

  const nodeMod = require(path.join(PLUGIN_ROOT, 'src', 'node.js'));
  assert.equal(nodeMod.normalizeSettings({}).port, 3481);

  const orcaServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('content-type', 'application/json');
    if (u.pathname === '/api/health') {
      return res.end(JSON.stringify({ ok: true, app: 'orca-plugin-design', port: orcaServer.address().port }));
    }
    res.statusCode = 404;
    res.end('{}');
  });

  const orcaPort = await listenWithFallback(orcaServer, 3480);

  const probeSrv = http.createServer();
  const agyPort = await listenWithFallback(probeSrv, 3481);
  await new Promise((r) => probeSrv.close(r));

  const agyChild = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'src', 'gallery-server.mjs')], {
    cwd: PLUGIN_ROOT,
    env: {
      ...process.env,
      AGY_DESIGN_PORT: String(agyPort),
      AGY_DESIGN_HOME: agyHome,
      AGY_DESIGN_STATE_FILE: agyStateFile,
      OPEN_ARTIFACTS_HOME: agyHome,
      ORCA_DESIGN_HOME: orcaHome,
      ORCA_STATE_FILE: orcaStateFile
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const agyBase = `http://127.0.0.1:${agyPort}`;
  const postHeaders = {
    'content-type': 'application/json',
    origin: agyBase,
    host: `127.0.0.1:${agyPort}`
  };

  try {
    let healthy = false;
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${agyBase}/api/health`);
        if (r.ok) {
          const j = await r.json();
          if (j.app === 'agy-plugin-design') {
            healthy = true;
            break;
          }
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.equal(healthy, true, 'Agy shell server must become healthy');

    // Agy discovers Orca-created .design/ project without mutating ORCA_DESIGN_HOME
    const agyList = await (await fetch(`${agyBase}/api/list`)).json();
    assert.equal(agyList.ok, true);
    assert.ok(agyList.artifacts.some((a) => a.title === 'Orca Seeded Canvas' && a.type === 'design'));

    // Shutdown Agy server gracefully and confirm Orca server & data stay untouched
    await fetch(`${agyBase}/api/shutdown`, { method: 'POST', headers: postHeaders, body: '{}' });
    await new Promise((resolve) => {
      if (agyChild.exitCode !== null) return resolve();
      agyChild.once('exit', resolve);
      setTimeout(resolve, 2000);
    });

    const orcaHealth = await (await fetch(`http://127.0.0.1:${orcaPort}/api/health`)).json();
    assert.equal(orcaHealth.ok, true);
    assert.equal(fs.readFileSync(orcaRecordPath, 'utf8'), orcaIndexSnapshot);
  } finally {
    try { agyChild.kill('SIGTERM'); } catch {}
    await new Promise((r) => orcaServer.close(r));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
