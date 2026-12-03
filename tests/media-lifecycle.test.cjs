'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { openStore } = require('../server/store.cjs');
const { importFile, objectPath, createPreviewQueue } = require('../server/media.cjs');

test('rotated originals, failed metadata writes and thumbnail shutdown preserve library consistency', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.media-'));
  const dataDir = path.join(root, 'database');
  const mediaDir = path.join(root, 'media');
  const store = openStore(dataDir, mediaDir);
  const user = store.addUser('local-test', '测试', 'test-password', 'admin');
  const options = { dataDir, mediaDir, user, name: '定向图片.jpg' };
  const input = path.join(root, 'source.jpg');
  let queue;
  try {
    await sharp({ create: { width: 120, height: 80, channels: 3, background: '#81765a' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toFile(input);
    const original = await fs.readFile(input);
    const imported = (await importFile(store, input, options)).asset;
    assert.equal(imported.width, 80, 'display width accounts for EXIF rotation');
    assert.equal(imported.height, 120);
    assert.deepEqual(await fs.readFile(objectPath(mediaDir, imported)), original);

    // Invalid labels must fail before any original is published.
    const invalid = path.join(root, 'invalid.png');
    await sharp({ create: { width: 50, height: 50, channels: 3, background: '#448811' } })
      .png()
      .toFile(invalid);
    await assert.rejects(
      importFile(store, invalid, { ...options, name: 'invalid.png', tags: [' '] }),
      /标签/,
    );

    // Reproduce a category disappearing while the original is being copied.
    const transaction = store.tx;
    store.tx = () => {
      throw new Error('分类已删除');
    };
    await assert.rejects(
      importFile(store, invalid, { ...options, name: 'invalid.png' }),
      /分类已删除/,
    );
    store.tx = transaction;
    const originals = await fs.readdir(path.join(mediaDir, 'originals'), { recursive: true });
    assert.equal(originals.filter((name) => /\.(jpg|png)$/.test(name)).length, 1);
    assert.deepEqual(await fs.readFile(input), original, 'source remains unchanged');

    queue = createPreviewQueue(store, { dataDir, mediaDir });
    queue.enqueue(imported.id);
    // Discard/purge waits for an active thumbnail read rather than racing unlink.
    await queue.discard([imported.id]);
    assert.equal(store.getAsset(imported.id).thumb_status, 'ready');
    const metadata = await sharp(path.join(dataDir, 'thumbs', `${imported.id}.jpg`)).metadata();
    assert.equal(metadata.width, 80);
    assert.equal(metadata.height, 120);
    await fs.unlink(path.join(dataDir, 'thumbs', `${imported.id}.jpg`));
    await fs.writeFile(objectPath(mediaDir, imported), 'broken image for decoder failure');
    queue.enqueue(imported.id);
    await queue.idle();
    assert.equal(store.getAsset(imported.id).thumb_status, 'unavailable');
    assert.equal(
      (await fs.readdir(path.join(dataDir, 'thumbs'))).length,
      0,
      'failed thumbnail leaves no temporary file',
    );
    await queue.stop();
    queue.enqueue(imported.id);
    await queue.idle();
  } finally {
    await queue?.stop();
    store.close();
    assert.equal(path.dirname(root), __dirname);
    await fs.rm(root, { recursive: true, force: true });
  }
});
