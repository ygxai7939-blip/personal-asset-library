'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { DragExportCache } = require('../desktop/drag-export.cjs');
const { exportName } = require('../desktop/export-name.cjs');
const { hashFile } = require('../server/media.cjs');

test('drag exports preserve originals, repair modified or moved copies, and clean only expired cache sessions', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.drag-'));
  try {
    const source = path.join(root, '原图.png');
    await sharp({ create: { width: 120, height: 180, channels: 4, background: '#887766' } })
      .png()
      .toFile(source);
    const original = await fs.readFile(source);
    const asset = {
      id: randomUUID(),
      hash: await hashFile(source),
      size: original.length,
      name: '客厅参考',
      extension: 'png',
      kind: 'image',
      deleted_at: null,
    };
    const cacheRoot = path.join(root, 'cache');
    const old = path.join(cacheRoot, `session-${randomUUID()}`);
    const unrelated = path.join(cacheRoot, 'keep-user-folder');
    await fs.mkdir(old, { recursive: true });
    await fs.mkdir(unrelated);
    await fs.writeFile(path.join(old, 'expired.txt'), 'expired cache');
    await fs.writeFile(path.join(unrelated, 'keep.txt'), 'keep');
    const then = new Date(Date.now() - 26 * 60 * 60 * 1000);
    await fs.utimes(old, then, then);

    const cache = new DragExportCache(cacheRoot);
    const [first, simultaneous] = await Promise.all([
      cache.prepare(asset, source),
      cache.prepare(asset, source),
    ]);
    assert.equal(first.file, simultaneous.file, 'concurrent preparation shares one copy');
    assert.notEqual(first.file, source);
    assert.equal(path.basename(first.file), '客厅参考.png');
    assert.deepEqual(await fs.readFile(first.file), original);
    assert.equal(cache.owns(first.file), true);
    assert.equal(cache.owns(source), false);
    assert.equal(cache.owns(cache.session + '-other/foreign.png'), false);
    await assert.rejects(fs.access(old), { code: 'ENOENT' });
    assert.equal(await fs.readFile(path.join(unrelated, 'keep.txt'), 'utf8'), 'keep');

    await fs.writeFile(first.file, 'external target changed its copy');
    const repaired = await cache.prepare(asset, source);
    assert.notEqual(repaired.file, first.file);
    assert.deepEqual(
      await fs.readFile(source),
      original,
      'target changes cannot modify the managed original',
    );
    assert.deepEqual(await fs.readFile(repaired.file), original);
    await fs.rename(repaired.file, path.join(root, '拖到桌面的图片.png'));
    const restored = await cache.prepare(asset, source);
    assert.deepEqual(
      await fs.readFile(restored.file),
      original,
      'a target moving its copy does not break the next drag',
    );
    assert.equal(
      (await cache.prepare(asset, source)).file,
      restored.file,
      'unchanged copies are reused',
    );
    const renamed = await cache.prepare({ ...asset, name: '重命名图片' }, source);
    assert.equal(path.basename(renamed.file), '重命名图片.png');

    await assert.rejects(
      cache.prepare({ ...asset, deleted_at: new Date().toISOString() }, source),
      /未删除/,
    );
    await assert.rejects(cache.prepare({ ...asset, kind: 'video' }, source), /图片/);
    await assert.rejects(cache.prepare({ ...asset, hash: '0'.repeat(64) }, source), /校验失败/);
    const files = await fs.readdir(cache.session, { recursive: true });
    assert.equal(
      files.some((name) => name.endsWith('.part')),
      false,
    );
    assert.deepEqual(await fs.readFile(source), original);
    assert.equal(exportName({ ...asset, name: '../CON', extension: 'jpg' }).includes('/'), false);
    assert.equal(exportName({ ...asset, name: 'CON', extension: 'jpg' }), '_CON.jpg');
    assert.equal(exportName({ ...asset, name: '标题.png' }), '标题.png');
  } finally {
    assert.equal(path.dirname(root), __dirname);
    await fs.rm(root, { recursive: true, force: true });
  }
});
