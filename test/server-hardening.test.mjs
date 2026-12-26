import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { createGalleryServer } from '../src/gallery-server.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-hardening-'));
const wsDir = path.join(tmpDir, 'workspace');
const outsideDir = path.join(tmpDir, 'outside-secret');
const designHome = path.join(tmpDir, 'agy-oa-home');
const stateFile = path.join(tmpDir, 'runtime-state.json');

fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(outsideDir, { recursive: true });
fs.mkdirSync(designHome, { recursive: true });
fs.writeFileSync(path.join(outsideDir, 'secret.html'), '<h1>outside-secret</h1>');
fs.writeFileSync(stateFile, JSON.stringify({ workspaceRoot: wsDir, workspaceName: 'workspace' }));

const instance = createGalleryServer({
  port: 0,
  designHome,
  oaHome: designHome,
  stateFile,
  autoConnect: false,
  scanShared: false,
  exitOnShutdown: false
});
const { port } = await instance.start();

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
  body: JSON.stringify(payload)
});

test('rejects DNS-rebinding Host headers on GET and POST', async () => {
  const evil = `attacker.example:${port}`;
  assert.equal((await raw('/api/list', { headers: { host: evil } })).status, 403);
  assert.equal((await raw('/api/health', { headers: { host: evil } })).status, 403);
  const p = await post('/api/prompt', { starter: 'hi' }, { host: evil, origin: `http://${evil}` });
  assert.equal(p.status, 403);
  assert.equal((await raw('/api/health', { headers: { host: `localhost:${port}` } })).status, 200);
  assert.equal((await raw('/api/health', { headers: local })).status, 200);
});

test('/api/open rejects unknown artifact types and roots outside workspace', async () => {
  const badType = await post('/api/open', { skill: '../../../../tmp' });
  assert.equal(badType.status, 400);
  const outside = await post('/api/open', { skill: 'design', root: outsideDir });
  assert.equal(outside.status, 403);
});

test('malformed JSON or missing import-tgz path returns 400 without crashing server', async () => {
  const malformed = await raw('/api/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, ...local },
    body: '{not-valid-json'
  });
  assert.equal(malformed.status, 400);
  const badImport = await post('/api/runtime/import-tgz', { filePath: '/nonexistent/path/bad.tgz' });
  assert.equal(badImport.status, 400);
  assert.equal(JSON.parse(badImport.text).ok, false);
  assert.equal((await raw('/api/health', { headers: local })).status, 200);
});

test.after(async () => {
  await instance.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
