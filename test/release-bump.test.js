'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(PLUGIN_ROOT, 'scripts', 'release-bump.js');

function createFixtureDir(initialPkgVersion = '0.2.0', initialManifestVersion = '0.2.0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-release-bump-'));
  const pkg = {
    name: 'agy-plugin-design',
    version: initialPkgVersion,
    private: false
  };
  const manifest = {
    schemaVersion: 1,
    id: 'agy-daddy.design',
    publisher: 'agy-daddy',
    version: initialManifestVersion
  };
  fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'agy-plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return dir;
}

function expectedSha512(filePath) {
  const buf = fs.readFileSync(filePath);
  return `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
}

test('release-bump updates plain semver version and computes manifestSha512', (t) => {
  const dir = createFixtureDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const out = execFileSync(process.execPath, [SCRIPT_PATH, '0.3.0', '--root', dir], {
    encoding: 'utf8'
  });
  const report = JSON.parse(out);

  assert.equal(report.ok, true);
  assert.equal(report.changed, true);
  assert.equal(report.idempotent, false);
  assert.equal(report.dryRun, false);
  assert.equal(report.version, '0.3.0');
  assert.equal(report.tag, 'v0.3.0');
  assert.equal(report.previousPackageVersion, '0.2.0');
  assert.equal(report.previousManifestVersion, '0.2.0');

  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8'));
  assert.equal(pkg.version, '0.3.0');
  assert.equal(manifest.version, '0.3.0');
  assert.equal(report.manifestSha512, expectedSha512(path.join(dir, 'agy-plugin.json')));
});

test('release-bump strips leading v prefix and supports prerelease versions', (t) => {
  const dir = createFixtureDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const out1 = execFileSync(process.execPath, [SCRIPT_PATH, 'v0.4.0', '--root', dir], {
    encoding: 'utf8'
  });
  const report1 = JSON.parse(out1);
  assert.equal(report1.version, '0.4.0');
  assert.equal(report1.tag, 'v0.4.0');

  const out2 = execFileSync(process.execPath, [SCRIPT_PATH, 'v0.5.0-rc.1', '--root', dir], {
    encoding: 'utf8'
  });
  const report2 = JSON.parse(out2);
  assert.equal(report2.version, '0.5.0-rc.1');
  assert.equal(report2.tag, 'v0.5.0-rc.1');
  assert.equal(report2.manifestSha512, expectedSha512(path.join(dir, 'agy-plugin.json')));

  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8'));
  assert.equal(pkg.version, '0.5.0-rc.1');
  assert.equal(manifest.version, '0.5.0-rc.1');
});

test('release-bump is idempotent when target version already matches', (t) => {
  const dir = createFixtureDir('0.3.0', '0.3.0');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const pkgBefore = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
  const manBefore = fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8');

  const out = execFileSync(process.execPath, [SCRIPT_PATH, 'v0.3.0', '--root', dir], {
    encoding: 'utf8'
  });
  const report = JSON.parse(out);

  assert.equal(report.ok, true);
  assert.equal(report.idempotent, true);
  assert.equal(report.changed, false);
  assert.equal(report.version, '0.3.0');
  assert.equal(report.manifestSha512, expectedSha512(path.join(dir, 'agy-plugin.json')));

  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), pkgBefore);
  assert.equal(fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8'), manBefore);
});

test('release-bump --dry-run previews changes without writing files', (t) => {
  const dir = createFixtureDir('0.2.0', '0.2.0');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const pkgBefore = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
  const manBefore = fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8');

  const out = execFileSync(process.execPath, [SCRIPT_PATH, 'v0.9.0-beta.2', '--dry-run', '--root', dir], {
    encoding: 'utf8'
  });
  const report = JSON.parse(out);

  assert.equal(report.ok, true);
  assert.equal(report.dryRun, true);
  assert.equal(report.changed, true);
  assert.equal(report.version, '0.9.0-beta.2');
  assert.match(report.manifestSha512, /^sha512-[A-Za-z0-9+/]+={0,2}$/);
  assert.notEqual(report.manifestSha512, expectedSha512(path.join(dir, 'agy-plugin.json')));

  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), pkgBefore);
  assert.equal(fs.readFileSync(path.join(dir, 'agy-plugin.json'), 'utf8'), manBefore);
});

test('release-bump rejects invalid versions and CLI arguments with non-zero exit', (t) => {
  const dir = createFixtureDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const invalidCases = [
    [],
    ['abc'],
    ['0.3'],
    ['v01.2.3'],
    ['0.3.0-'],
    ['0.3.0-01'],
    ['vv0.3.0'],
    ['0.3.0', '--unknown-flag']
  ];

  for (const args of invalidCases) {
    const res = spawnSync(process.execPath, [SCRIPT_PATH, ...args, '--root', dir], {
      encoding: 'utf8'
    });
    assert.notEqual(res.status, 0, `Expected non-zero exit for args: ${JSON.stringify(args)}`);
    assert.ok(res.stderr.length > 0, `Expected stderr message for args: ${JSON.stringify(args)}`);
  }
});
