import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-hardening-'));
const wsDir = path.join(tmpDir, 'workspace');
const outsideDir = path.join(tmpDir, 'outside-secret');
const designHome = path.join(tmpDir, 'agy-baoyu-design');
const stateFile = path.join(tmpDir, 'runtime-state.json');

fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(outsideDir, { recursive: true });
fs.mkdirSync(designHome, { recursive: true });
fs.writeFileSync(path.join(outsideDir, 'secret.html'), '<h1>outside-secret</h1>');

process.env.AGY_DESIGN_HOME = designHome;
process.env.AGY_DESIGN_STATE_FILE = stateFile;
fs.writeFileSync(stateFile, JSON.stringify({ workspaceRoot: wsDir, workspaceName: 'workspace' }));

const { server, createExample, findArtifact } = await import('../src/gallery-server.mjs');

const port = 43000 + Math.floor(Math.random() * 2000);
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', resolve);
});

// fetch() 不允许改写 Host，这里用 http.request 模拟 DNS rebinding 场景下的 Host / Origin。
function raw(route, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const local = { host: `127.0.0.1:${port}` };
const post = (route, payload, extra = {}) => raw(route, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, ...local, ...extra },
  body: JSON.stringify(payload),
});

test('rejects DNS-rebinding Host headers on GET and POST', async () => {
  const evil = `attacker.example:${port}`;
  assert.equal((await raw('/api/list', { headers: { host: evil } })).status, 403);
  assert.equal((await raw('/api/health', { headers: { host: evil } })).status, 403);
  const del = await post('/api/delete', { root: wsDir }, { host: evil, origin: `http://${evil}` });
  assert.equal(del.status, 403);
  assert.equal((await raw('/api/health', { headers: { host: `localhost:${port}` } })).status, 200);
  assert.equal((await raw('/api/health', { headers: local })).status, 200);
});

test('/api/stop and /api/restart-editor reject unknown skills and roots outside the workspace', async () => {
  const traversal = await post('/api/stop', { skill: '../../../../tmp', root: outsideDir });
  assert.equal(traversal.status, 400);
  const outside = await post('/api/stop', { skill: 'claude-design', root: outsideDir });
  assert.equal(outside.status, 403);
  const restart = await post('/api/restart-editor', { skill: 'claude-design', root: outsideDir });
  assert.equal(restart.status, 403);
});

test('preview never serves files outside the project root and is sandboxed', async () => {
  const created = await createExample('claude-design', 'leaky-board');
  assert.equal(created.ok, true);
  const canvasFile = path.join(created.root, 'project', 'canvas.json');
  const canvas = JSON.parse(fs.readFileSync(canvasFile, 'utf8'));
  const rel = path.relative(path.join(created.root, 'project'), path.join(outsideDir, 'secret.html'));
  fs.writeFileSync(canvasFile, JSON.stringify({ ...canvas, order: [rel] }));

  const res = await raw(`/api/preview?skill=claude-design&root=${encodeURIComponent(created.root)}`, { headers: local });
  assert.doesNotMatch(res.text, /outside-secret/);
  if (res.status === 200) assert.match(String(res.headers['content-security-policy'] || ''), /sandbox/);
});

test('a failing mutation returns an error response instead of crashing the server', async () => {
  const created = await createExample('claude-design', 'vanishing-board');
  assert.equal(created.ok, true);
  assert.ok(findArtifact(created.root));
  fs.rmSync(created.root, { recursive: true, force: true });

  const res = await post('/api/update', { root: created.root, title: 'Renamed After Delete' });
  assert.ok(res.status >= 400 && res.status < 600, `expected error status, got ${res.status}`);
  assert.equal(JSON.parse(res.text).ok, false);
  assert.equal((await raw('/api/health', { headers: local })).status, 200);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
