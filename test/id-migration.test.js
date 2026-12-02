'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { migrateLegacyDesignHome } = require('../src/node.js');

test('agy-daddy.design copies legacy hubo1989.design gallery data once and keeps the legacy dir', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-design-test-migrate-'));
  try {
    const dataRoot = path.join(tmp, 'plugins-data');
    const legacyRecord = path.join(dataRoot, 'hubo1989.design', 'baoyu-design', 'artifacts', 'abc.json');
    fs.mkdirSync(path.dirname(legacyRecord), { recursive: true });
    fs.writeFileSync(legacyRecord, '{"v":1}');
    fs.writeFileSync(path.join(dataRoot, 'hubo1989.design', 'settings.json'), '{"port":3999}');
    const nextDir = path.join(dataRoot, 'agy-daddy.design');

    const first = migrateLegacyDesignHome(nextDir);
    assert.equal(first.migrated, true);
    assert.equal(fs.readFileSync(path.join(nextDir, 'settings.json'), 'utf8'), '{"port":3999}');
    assert.equal(fs.readFileSync(path.join(nextDir, 'baoyu-design', 'artifacts', 'abc.json'), 'utf8'), '{"v":1}');
    assert.equal(fs.existsSync(legacyRecord), true);

    fs.writeFileSync(path.join(nextDir, 'baoyu-design', 'artifacts', 'new.json'), '{}');
    fs.writeFileSync(path.join(nextDir, 'settings.json'), '{"port":4000}');
    const second = migrateLegacyDesignHome(nextDir);
    assert.deepEqual(second, { migrated: false, reason: 'target-exists' });
    assert.equal(fs.existsSync(path.join(nextDir, 'baoyu-design', 'artifacts', 'new.json')), true);
    assert.equal(fs.readFileSync(path.join(nextDir, 'settings.json'), 'utf8'), '{"port":4000}');

    assert.equal(migrateLegacyDesignHome(path.join(tmp, 'custom-storage')).reason, 'custom-dir');
    assert.equal(migrateLegacyDesignHome(path.join(tmp, 'empty', 'agy-daddy.design')).reason, 'no-legacy');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
