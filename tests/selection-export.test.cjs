'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { LocalLibrary } = require('../desktop/local-library.cjs');
const {
  collectSelection,
  exportArchivePath,
  exportSelectionZip,
} = require('../desktop/selection-export.cjs');
const { objectPath, hashFile } = require('../server/media.cjs');
const readZip = require('./helpers/read-zip.cjs');
const syncFs = require('node:fs');

test('folder selection ZIP keeps scope, names, original hashes and complete-save semantics', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.selection-export-'));
  const libraryRoot = path.join(root, 'library');
  const library = new LocalLibrary(path.join(root, 'config/desktop.json'), libraryRoot);
  try {
    await library.init();
    const store = library.server.store,
      owner = library.server.personalSession.user.id,
      stamp = new Date().toISOString();
    const parent = randomUUID(),
      child = randomUUID(),
      outside = randomUUID();
    for (const [id, name, p] of [
      [parent, '项目', null],
      [child, '子文件夹', parent],
      [outside, '其他', null],
    ])
      store.db.prepare('INSERT INTO categories VALUES(?,?,?,?)').run(id, name, p, stamp);
    const assets = [];
    for (let i = 0; i < 4; i++) {
      const bytes = Buffer.from(`original-${i}`),
        hash = createHash('sha256').update(bytes).digest('hex');
      const asset = {
        id: randomUUID(),
        hash,
        name: i < 2 ? '同名图片' : i === 2 ? 'CON' : '范围外',
        extension: 'png',
        kind: 'image',
        size: bytes.length,
      };
      store.db
        .prepare(
          'INSERT INTO assets(id,hash,name,original_name,extension,mime,kind,size,thumb_status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          asset.id,
          hash,
          asset.name,
          `${i}.png`,
          'png',
          'image/png',
          'image',
          bytes.length,
          'ready',
          owner,
          stamp,
          stamp,
        );
      store.addRelations([asset.id], [i === 3 ? outside : child]);
      const original = objectPath(path.join(libraryRoot, 'media'), asset);
      await fs.mkdir(path.dirname(original), { recursive: true });
      await fs.writeFile(original, bytes);
      assets.push(asset);
    }
    const ids = assets.slice(0, 3).map((a) => a.id);
    assert.equal(
      collectSelection(store, parent, [...ids, ids[0]]).length,
      3,
      'aggregate folder membership and duplicate selections are handled',
    );
    assert.throws(() => collectSelection(store, parent, [assets[3].id]), /移出当前文件夹/);
    assert.throws(() => collectSelection(store, '', ids), /文件夹中选择/);
    assert.throws(() => collectSelection(store, parent, ['C:/private.png']), /文件夹中选择/);
    const output = path.join(root, 'output');
    await fs.mkdir(output);
    const archivePath = path.join(output, '所选图片.zip');
    assert.equal(
      await exportArchivePath(libraryRoot, archivePath),
      path.join(await fs.realpath(output), '所选图片.zip'),
    );
    await assert.rejects(
      exportArchivePath(libraryRoot, path.join(libraryRoot, 'test.zip')),
      /素材库之外/,
    );
    await assert.rejects(
      exportArchivePath(libraryRoot, path.join(libraryRoot, 'media', 'test.zip')),
      /素材库之外/,
    );
    await assert.rejects(exportArchivePath(libraryRoot, path.join(output, 'wrong.txt')), /ZIP/);
    await fs.writeFile(path.join(output, '同名图片.png'), 'keep existing');
    const progress = [];
    const result = await exportSelectionZip(
      collectSelection(store, parent, ids),
      path.join(libraryRoot, 'media'),
      archivePath,
      (p) => progress.push(p),
    );
    assert.equal(result.exported, 3);
    assert.deepEqual(result.failed, []);
    assert.deepEqual(
      result.files.map((file) => file.name),
      ['同名图片.png', '同名图片 (1).png', '_CON.png'],
    );
    assert.equal(await fs.readFile(path.join(output, '同名图片.png'), 'utf8'), 'keep existing');
    assert.equal(progress.at(-1).completed, 3);
    assert(result.saved);
    const entries = await readZip(archivePath);
    assert.equal(entries.size, 3);
    for (const file of result.files) {
      const asset = assets.find((a) => a.id === file.id);
      assert.equal(entries.get(file.name).hash, asset.hash);
      assert.equal(
        await hashFile(objectPath(path.join(libraryRoot, 'media'), asset)),
        asset.hash,
        'exported copy is independent',
      );
    }
    await fs.writeFile(archivePath, 'recipient edit');
    assert.equal(
      await hashFile(objectPath(path.join(libraryRoot, 'media'), assets[0])),
      assets[0].hash,
    );
    await fs.unlink(objectPath(path.join(libraryRoot, 'media'), assets[1]));
    await fs.writeFile(
      objectPath(path.join(libraryRoot, 'media'), assets[2]),
      'modified outside library',
    );
    const partialPath = path.join(output, '部分成功.zip');
    const partial = await exportSelectionZip(
      assets.slice(0, 3),
      path.join(libraryRoot, 'media'),
      partialPath,
    );
    assert.equal(partial.exported, 1);
    assert.equal(partial.failed.length, 2);
    assert(partial.failed.some((item) => /入库记录不一致/.test(item.message)));
    assert.equal(
      (await readZip(partialPath)).size,
      1,
      'invalid originals are excluded from a valid partial ZIP',
    );
    const keepPath = path.join(output, '保留旧文件.zip');
    await fs.writeFile(keepPath, 'previous archive');
    const failed = await exportSelectionZip(
      assets.slice(1, 3),
      path.join(libraryRoot, 'media'),
      keepPath,
    );
    assert.equal(failed.saved, false);
    assert.equal(
      await fs.readFile(keepPath, 'utf8'),
      'previous archive',
      'all failed does not overwrite an existing archive',
    );
    await assert.rejects(
      exportSelectionZip([assets[0]], path.join(libraryRoot, 'media'), keepPath, (p) => {
        if (p.phase === 'packing' && p.completed === 0)
          syncFs.writeFileSync(
            objectPath(path.join(libraryRoot, 'media'), assets[0]),
            Buffer.alloc(assets[0].size, 65),
          );
      }),
      /压缩包未保存/,
    );
    assert.equal(
      await fs.readFile(keepPath, 'utf8'),
      'previous archive',
      'a source change while streaming aborts safely',
    );
    assert.equal(
      (await fs.readdir(output)).some((name) => name.endsWith('.part')),
      false,
    );
    store.db.prepare('UPDATE assets SET deleted_at=? WHERE id=?').run(stamp, assets[0].id);
    assert.throws(() => collectSelection(store, parent, [assets[0].id]), /回收站/);
  } finally {
    await library.close();
    assert.equal(path.dirname(root), __dirname);
    await fs.rm(root, { recursive: true, force: true });
  }
});
