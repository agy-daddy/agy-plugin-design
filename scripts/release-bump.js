#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SEMVER_RE = /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?)$/;

function parseSemver(input) {
  if (typeof input !== 'string') {
    throw new Error('Version argument must be a non-empty string');
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed !== input) {
    throw new Error(`Invalid version format (unexpected whitespace): ${JSON.stringify(input)}`);
  }
  const match = SEMVER_RE.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid semver version "${input}". Expected format like "0.3.0", "v0.3.0", or "v0.3.0-rc.1".`
    );
  }
  const version = match[1];
  return {
    version,
    tag: `v${version}`
  };
}

function serializeJsonPreservingStyle(obj, originalRaw) {
  const eol = originalRaw.includes('\r\n') ? '\r\n' : '\n';
  const hasTrailingNewline = originalRaw.endsWith('\n');
  let body = JSON.stringify(obj, null, 2);
  if (eol !== '\n') {
    body = body.replace(/\n/g, eol);
  }
  if (hasTrailingNewline) {
    body += eol;
  }
  return Buffer.from(body, 'utf8');
}

function computeSha512Base64(buf) {
  return `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
}

function bumpVersion({ rootDir, target, dryRun = false }) {
  const resolvedRoot = path.resolve(rootDir || path.resolve(__dirname, '..'));
  const { version, tag } = parseSemver(target);

  const pkgPath = path.join(resolvedRoot, 'package.json');
  const manPath = path.join(resolvedRoot, 'agy-plugin.json');

  if (!fs.existsSync(pkgPath)) {
    throw new Error(`Missing package.json at ${pkgPath}`);
  }
  if (!fs.existsSync(manPath)) {
    throw new Error(`Missing agy-plugin.json at ${manPath}`);
  }

  const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
  const manRawBuf = fs.readFileSync(manPath);
  const manRaw = manRawBuf.toString('utf8');

  const pkg = JSON.parse(pkgRaw);
  const manifest = JSON.parse(manRaw);

  const previousPackageVersion = pkg.version;
  const previousManifestVersion = manifest.version;

  const pkgNeedsUpdate = previousPackageVersion !== version;
  const manNeedsUpdate = previousManifestVersion !== version;

  if (!pkgNeedsUpdate && !manNeedsUpdate) {
    return {
      ok: true,
      idempotent: true,
      changed: false,
      dryRun: Boolean(dryRun),
      tag,
      version,
      previousPackageVersion,
      previousManifestVersion,
      manifestSha512: computeSha512Base64(manRawBuf),
      message: `Already at version ${version} (no files modified).`
    };
  }

  let nextManBuf = manRawBuf;
  if (pkgNeedsUpdate) {
    pkg.version = version;
    const nextPkgBuf = serializeJsonPreservingStyle(pkg, pkgRaw);
    if (!dryRun) {
      fs.writeFileSync(pkgPath, nextPkgBuf);
    }
  }
  if (manNeedsUpdate) {
    manifest.version = version;
    nextManBuf = serializeJsonPreservingStyle(manifest, manRaw);
    if (!dryRun) {
      fs.writeFileSync(manPath, nextManBuf);
    }
  }

  return {
    ok: true,
    idempotent: false,
    changed: true,
    dryRun: Boolean(dryRun),
    tag,
    version,
    previousPackageVersion,
    previousManifestVersion,
    manifestSha512: computeSha512Base64(nextManBuf),
    message: dryRun
      ? `Dry run: would update version to ${version} in ${[pkgNeedsUpdate && 'package.json', manNeedsUpdate && 'agy-plugin.json'].filter(Boolean).join(', ')}.`
      : `Updated version to ${version} in ${[pkgNeedsUpdate && 'package.json', manNeedsUpdate && 'agy-plugin.json'].filter(Boolean).join(', ')}.`
  };
}

function parseCliArgs(argv) {
  let target = null;
  let dryRun = false;
  let rootDir = path.resolve(__dirname, '..');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--root') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing directory argument after --root');
      }
      rootDir = next;
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (target === null) {
      target = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }

  if (!target) {
    throw new Error('Usage: node scripts/release-bump.js <tag-or-version> [--dry-run]');
  }

  return { target, dryRun, rootDir };
}

if (require.main === module) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = bumpVersion(opts);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
    process.exitCode = 1;
  }
}

module.exports = {
  parseSemver,
  bumpVersion,
  parseCliArgs,
  computeSha512Base64
};
