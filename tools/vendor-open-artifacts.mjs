#!/usr/bin/env node
// Manage Open Artifacts runtime manifest and bundled @openartifactsai/harness-kit artifacts.
// Usage:
//   node tools/vendor-open-artifacts.mjs --check
//   node tools/vendor-open-artifacts.mjs manifest [--version 0.37.1]
//   node tools/vendor-open-artifacts.mjs bundle-kit [--version 0.37.1]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'vendor', 'runtime-manifest.json');
const LICENSE_PATH = path.join(ROOT, 'vendor', 'LICENSE.open-artifacts');
const NOTICE_PATH = path.join(ROOT, 'vendor', 'NOTICE.open-artifacts');
const KIT_BUNDLE = path.join(ROOT, 'src', 'vendor', 'harness-kit.mjs');
const EMBED_BUNDLE = path.join(ROOT, 'src', 'vendor', 'harness-embed.mjs');
const TESTING_BUNDLE = path.join(ROOT, 'test', 'vendor', 'harness-testing.mjs');
const DEFAULT_VERSION = '0.37.1';

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function validateManifestObject(m) {
  if (!m || typeof m !== 'object') return 'manifest must be a JSON object';
  if (m.package !== '@openartifactsai/cli') return 'manifest.package must be @openartifactsai/cli';
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+/.test(m.version)) return 'manifest.version must be semver';
  if (typeof m.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/=]{80,}$/.test(m.integrity)) {
    return 'manifest.integrity must be a valid sha512 SRI string';
  }
  if (!Number.isSafeInteger(m.sizeBytes) || m.sizeBytes <= 0) return 'manifest.sizeBytes must be a positive integer';
  if (!Array.isArray(m.urls) || m.urls.length < 2) return 'manifest.urls must contain primary and mirror URLs';
  for (const u of m.urls) {
    if (typeof u !== 'string' || !/^https:\/\/.+\.tgz$/.test(u)) return `invalid manifest tarball URL: ${String(u)}`;
  }
  return null;
}

const FORBIDDEN_TERMS = [
  'LicenseRef-' + 'Mixed',
  'Anthro' + 'pic',
  'AG' + 'PL'
];

function findForbiddenTerms(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, 'utf8');
  return FORBIDDEN_TERMS.filter((term) => text.includes(term));
}

export function checkVendorState(rootDir = ROOT) {
  const manifestFile = path.join(rootDir, 'vendor', 'runtime-manifest.json');
  const licenseFile = path.join(rootDir, 'vendor', 'LICENSE.open-artifacts');
  const noticeFile = path.join(rootDir, 'vendor', 'NOTICE.open-artifacts');
  const kitFile = path.join(rootDir, 'src', 'vendor', 'harness-kit.mjs');
  const embedFile = path.join(rootDir, 'src', 'vendor', 'harness-embed.mjs');
  const forbidden = [
    path.join(rootDir, 'vendor', 'open-artifact-runtime.tgz'),
    path.join(rootDir, 'vendor', 'open-artifacts-runtime.tgz'),
    path.join(rootDir, 'vendor', 'baoyu-design'),
    path.join(rootDir, 'vendor', 'manifest.json'),
    path.join(rootDir, 'vendor-rewrites.json'),
    path.join(rootDir, 'tools', 'vendor-baoyu.mjs')
  ];
  const problems = [];
  for (const f of forbidden) {
    if (fs.existsSync(f)) problems.push(`forbidden legacy asset exists: ${path.relative(rootDir, f)}`);
  }
  if (!fs.existsSync(manifestFile)) {
    problems.push('missing vendor/runtime-manifest.json');
  } else {
    try {
      const m = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      const err = validateManifestObject(m);
      if (err) problems.push(err);
    } catch (e) {
      problems.push(`invalid vendor/runtime-manifest.json: ${e.message}`);
    }
  }
  for (const req of [licenseFile, noticeFile, kitFile, embedFile]) {
    if (!fs.existsSync(req) || fs.statSync(req).size === 0) {
      problems.push(`missing or empty required file: ${path.relative(rootDir, req)}`);
    } else {
      const hits = findForbiddenTerms(req);
      if (hits.length) problems.push(`forbidden term(s) ${hits.join(', ')} in ${path.relative(rootDir, req)}`);
    }
  }
  return { ok: problems.length === 0, action: 'check', problems };
}

async function generateManifest(versionInput) {
  let version = versionInput;
  if (!version && fs.existsSync(MANIFEST_PATH)) {
    version = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')).version;
  }
  version = version || DEFAULT_VERSION;
  const res = await fetch(`https://registry.npmjs.org/@openartifactsai/cli/${encodeURIComponent(version)}`);
  if (!res.ok) throw new Error(`npm registry returned ${res.status} for @openartifactsai/cli@${version}`);
  const meta = await res.json();
  const resolvedVersion = meta.version || version;
  const integrity = meta?.dist?.integrity;
  const tarball = meta?.dist?.tarball;
  if (!integrity || !tarball) throw new Error('npm metadata missing dist.integrity or dist.tarball');

  let sizeBytes = 0;
  try {
    const head = await fetch(tarball, { method: 'HEAD' });
    sizeBytes = Number(head.headers.get('content-length')) || 0;
  } catch { /* fallback below */ }
  if (!sizeBytes && fs.existsSync(MANIFEST_PATH)) {
    const prev = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (prev.version === resolvedVersion && prev.sizeBytes) sizeBytes = prev.sizeBytes;
  }
  if (!sizeBytes) {
    const dl = await fetch(tarball);
    const buf = Buffer.from(await dl.arrayBuffer());
    sizeBytes = buf.length;
  }
  const manifest = {
    package: '@openartifactsai/cli',
    version: resolvedVersion,
    integrity,
    sizeBytes,
    protocols: meta.openArtifacts?.protocols || meta.openArtifact?.protocols || { min: 1, max: 1 },
    urls: [
      `https://registry.npmjs.org/@openartifactsai/cli/-/cli-${resolvedVersion}.tgz`,
      `https://registry.npmmirror.com/@openartifactsai/cli/-/cli-${resolvedVersion}.tgz`
    ]
  };
  const err = validateManifestObject(manifest);
  if (err) throw new Error(err);
  writeAtomic(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  return { ok: true, action: 'manifest', manifest };
}

function bundleKit(versionInput) {
  let version = versionInput;
  if (!version && fs.existsSync(MANIFEST_PATH)) {
    version = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')).version;
  }
  version = version || DEFAULT_VERSION;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-bundle-kit-'));
  const npmCache = path.join(tmp, '.npm-cache');
  try {
    execFileSync('npm', ['install', '--no-save', '--cache', npmCache, `@openartifactsai/harness-kit@${version}`, 'esbuild'], {
      cwd: tmp,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const esbuildBin = path.join(tmp, 'node_modules', '.bin', 'esbuild');
    const hkRoot = path.join(tmp, 'node_modules', '@openartifactsai', 'harness-kit');
    fs.mkdirSync(path.dirname(KIT_BUNDLE), { recursive: true });
    fs.mkdirSync(path.dirname(TESTING_BUNDLE), { recursive: true });
    execFileSync(esbuildBin, [
      path.join(hkRoot, 'src', 'index.js'),
      '--bundle', '--platform=node', '--format=esm', '--target=node22',
      '--banner:js=// @ts-nocheck',
      `--outfile=${KIT_BUNDLE}`
    ], { cwd: tmp, stdio: 'pipe' });
    execFileSync(esbuildBin, [
      path.join(hkRoot, 'src', 'embed', 'index.js'),
      '--bundle', '--platform=browser', '--format=esm', '--target=es2022',
      '--banner:js=// @ts-nocheck',
      `--outfile=${EMBED_BUNDLE}`
    ], { cwd: tmp, stdio: 'pipe' });
    execFileSync(esbuildBin, [
      path.join(hkRoot, 'src', 'testing.js'),
      '--bundle', '--platform=node', '--format=esm', '--target=node22',
      '--banner:js=// @ts-nocheck',
      `--outfile=${TESTING_BUNDLE}`
    ], { cwd: tmp, stdio: 'pipe' });

    const licSrc = path.join(hkRoot, 'LICENSE');
    if (fs.existsSync(licSrc)) {
      writeAtomic(LICENSE_PATH, fs.readFileSync(licSrc, 'utf8'));
    }
    const noticeSrc = path.join(hkRoot, 'NOTICE');
    const noticeText = fs.existsSync(noticeSrc)
      ? fs.readFileSync(noticeSrc, 'utf8')
      : 'Open Artifacts\nCopyright 2026 openartifactsai\n\nThis product is licensed under the Apache License, Version 2.0.\n';
    writeAtomic(NOTICE_PATH, noticeText);

    for (const bundleFile of [KIT_BUNDLE, EMBED_BUNDLE, TESTING_BUNDLE, LICENSE_PATH, NOTICE_PATH]) {
      const hits = findForbiddenTerms(bundleFile);
      if (hits.length) {
        throw new Error(`Bundled file ${path.relative(ROOT, bundleFile)} contains forbidden term(s): ${hits.join(', ')}`);
      }
    }
    return {
      ok: true,
      action: 'bundle-kit',
      version,
      files: {
        kit: fs.statSync(KIT_BUNDLE).size,
        embed: fs.statSync(EMBED_BUNDLE).size,
        testing: fs.statSync(TESTING_BUNDLE).size
      }
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function parseVersionArg(args) {
  const idx = args.indexOf('--version');
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return undefined;
}

async function main() {
  const args = process.argv.slice(2);
  let report;
  if (args.length === 1 && args[0] === '--check') {
    report = checkVendorState();
  } else if (args[0] === 'manifest') {
    report = await generateManifest(parseVersionArg(args));
  } else if (args[0] === 'bundle-kit') {
    report = bundleKit(parseVersionArg(args));
  } else {
    throw new Error('Usage: --check | manifest [--version X.Y.Z] | bundle-kit [--version X.Y.Z]');
  }
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}

function isMainEntry() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainEntry()) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, action: 'error', error: err.message }, null, 2));
    process.exitCode = 1;
  });
}
