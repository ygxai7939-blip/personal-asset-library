'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const sharp = require('sharp');
const { LocalLibrary } = require('../desktop/local-library.cjs');
const { objectPath, thumbPath, hashFile } = require('../server/media.cjs');
const readZip = require('./helpers/read-zip.cjs');

(async () => {
  const root = path.resolve(__dirname, '..'),
    qa = path.join(root, '.qa/selection-export');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const config = path.join(scratch, 'config'),
    library = path.join(scratch, 'library');
  const singleDir = path.join(scratch, 'single'),
    bulkDir = path.join(scratch, 'bulk'),
    partialDir = path.join(scratch, 'partial');
  for (const directory of [singleDir, bulkDir, partialDir]) await fs.mkdir(directory);
  const singleZip = path.join(singleDir, '手动命名.zip'),
    bulkZip = path.join(bulkDir, '所选205张.zip'),
    partialZip = path.join(partialDir, '部分成功.zip');
  const seed = new LocalLibrary(path.join(config, 'desktop.json'), library);
  const assets = [],
    folder = randomUUID(),
    child = randomUUID(),
    outside = randomUUID();
  let app;
  try {
    await seed.init();
    const store = seed.server.store,
      owner = seed.server.personalSession.user.id;
    const now = '2026-12-09T00:00:00.000Z';
    for (const [id, name, parent] of [
      [folder, '项目', null],
      [child, '参考图', folder],
      [outside, '其他分类', null],
    ])
      store.db.prepare('INSERT INTO categories VALUES(?,?,?,?)').run(id, name, parent, now);
    for (let i = 0; i < 206; i++) {
      const bytes = await sharp({
        create: {
          width: 128,
          height: 160,
          channels: 3,
          background: { r: 105 + (i % 100), g: 108 + Math.floor(i / 100), b: 104 },
        },
      })
        .png()
        .toBuffer();
      const asset = {
        id: randomUUID(),
        hash: createHash('sha256').update(bytes).digest('hex'),
        extension: 'png',
        name: i < 2 ? '同名图片' : i === 205 ? '范围外素材' : `参考图-${i}`,
      };
      const original = objectPath(path.join(library, 'media'), asset),
        thumb = thumbPath(path.join(library, 'database'), asset);
      await fs.mkdir(path.dirname(original), { recursive: true });
      await fs.mkdir(path.dirname(thumb), { recursive: true });
      await fs.writeFile(original, bytes);
      await sharp(bytes).jpeg().toFile(thumb);
      const stamp = new Date(Date.parse(now) - i * 1000).toISOString();
      store.db
        .prepare(
          'INSERT INTO assets(id,hash,name,original_name,extension,mime,kind,size,width,height,thumb_status,created_by,created_at,updated_at,rating) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          asset.id,
          asset.hash,
          asset.name,
          `${i}.png`,
          'png',
          'image/png',
          'image',
          bytes.length,
          128,
          160,
          'ready',
          owner,
          stamp,
          stamp,
          4,
        );
      store.addRelations([asset.id], [i === 205 ? outside : child]);
      assets.push(asset);
    }
    store.addRelations([assets[0].id], [outside], ['保留标签']);
    await seed.close();
    app = await electron.launch({
      executablePath: process.env.ASSET_TEST_EXECUTABLE || require('electron'),
      args: process.env.ASSET_TEST_EXECUTABLE ? [] : [root],
      env: { ...process.env, ASSET_CONFIG_DIR: config, ASSET_LIBRARY_DIR: library },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cards = page.locator('.asset-card'),
      card = (id) => page.locator(`.asset-card[data-asset-id="${id}"]`);
    const button = page
      .locator('.details footer')
      .getByRole('button', { name: '导出为文件', exact: true });
    const toolbar = page.getByRole('toolbar', { name: '素材选择操作' });
    await cards.first().waitFor();
    await card(assets[0].id).click();
    assert.equal(await button.count(), 0, 'export is not restored to all-assets view');
    await page.locator('.sidebar .branched-menu__item[title="项目"]').click();
    await toolbar.getByText('已选 0 / 205 项', { exact: true }).waitFor();
    assert.equal(await button.count(), 0, 'no export before selecting');
    await card(assets[0].id).click();
    await button.waitFor();
    await app.evaluate(({ dialog }) => {
      global.__exportDialogCalls = 0;
      dialog.showOpenDialog = async () => {
        throw new Error('Export must use a Save As dialog');
      };
      dialog.showSaveDialog = async (_window, options) => {
        global.__exportSaveOptions = options;
        global.__exportDialogCalls++;
        return { canceled: true, filePath: undefined };
      };
    });
    await button.click();
    await page.waitForFunction(() => !document.querySelector('.selection-export-button')?.disabled);
    assert.deepEqual(await fs.readdir(singleDir), []);
    assert.equal(await app.evaluate(() => global.__exportDialogCalls), 1);
    const saveOptions = await app.evaluate(() => global.__exportSaveOptions);
    assert.equal(saveOptions.title, '导出为文件');
    assert.deepEqual(saveOptions.filters, [{ name: 'ZIP 压缩包', extensions: ['zip'] }]);
    assert.match(path.basename(saveOptions.defaultPath), /^项目-素材-\d{4}-\d{2}-\d{2}\.zip$/);
    await fs.writeFile(path.join(singleDir, '同名图片.png'), 'existing file');
    const setDestination = (filePath) =>
      app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async (_window, options) => {
          global.__exportSaveOptions = options;
          global.__exportDialogCalls++;
          return { canceled: false, filePath };
        };
      }, filePath);
    await setDestination(singleZip);
    await button.click();
    await page.getByText('已导出 1 项', { exact: true }).waitFor();
    assert.equal((await readZip(singleZip)).get('同名图片.png').hash, assets[0].hash);
    assert.equal(await fs.readFile(path.join(singleDir, '同名图片.png'), 'utf8'), 'existing file');
    await page.screenshot({ path: path.join(qa, 'single-export-footer.png') });
    await button.click();
    await page.waitForFunction(() => !document.querySelector('.selection-export-button')?.disabled);
    assert.equal(
      (await readZip(singleZip)).size,
      1,
      'a confirmed Save As can replace an existing ZIP',
    );
    await toolbar.getByRole('button', { name: '全部取消', exact: true }).click();
    await toolbar.getByRole('button', { name: '全部选择', exact: true }).click();
    await toolbar.getByText('已选 205 / 205 项', { exact: true }).waitFor();
    assert.equal(await cards.count(), 120);
    await page.locator('.empty-details').getByText('已选择 205 项', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(qa, 'batch-export-footer.png') });
    await app.evaluate(({ dialog }) => {
      global.__exportDirectoryReply = null;
      dialog.showSaveDialog = (_window, options) => {
        global.__exportSaveOptions = options;
        return new Promise((resolve) => {
          global.__exportDirectoryReply = resolve;
        });
      };
    });
    await page.evaluate(() => {
      window.__exportProgress = [];
      window.library.onSelectionExportProgress((p) => window.__exportProgress.push(p));
    });
    await button.click();
    assert(await app.evaluate(() => typeof global.__exportDirectoryReply === 'function'));
    assert.equal(
      path.dirname(await app.evaluate(() => global.__exportSaveOptions.defaultPath)),
      singleDir,
    );
    const blocked = await page.evaluate(async (category) => {
      const invoke = async (fn) => {
        try {
          await fn();
          return '';
        } catch (e) {
          return e.message;
        }
      };
      return {
        duplicate: await invoke(() =>
          window.library.exportSelection({ category, ids: [], requestId: crypto.randomUUID() }),
        ),
        migration: await invoke(() => window.library.migrateStorage('unused-test-target')),
      };
    }, folder);
    assert.match(blocked.duplicate, /正在导出/);
    assert.match(blocked.migration, /当前导入或整理/);
    await app.evaluate(
      (_electron, filePath) => global.__exportDirectoryReply({ canceled: false, filePath }),
      bulkZip,
    );
    await page.getByText('已导出 205 项', { exact: true }).waitFor();
    const bulk = await readZip(bulkZip);
    assert.equal(bulk.size, 205, 'off-page selections are included');
    assert(
      ![...bulk.keys()].some(
        (name) => name.includes('范围外') || name.includes('/') || name.includes('\\'),
      ),
    );
    assert.equal(bulk.get('同名图片.png').hash, assets[0].hash);
    assert.equal(bulk.get('同名图片 (1).png').hash, assets[1].hash);
    assert.equal(bulk.get('参考图-204.png').hash, assets[204].hash);
    assert.deepEqual(
      [...bulk.values()].map((entry) => entry.hash).sort(),
      assets
        .slice(0, 205)
        .map((asset) => asset.hash)
        .sort(),
    );
    assert.deepEqual(
      await fs.readdir(bulkDir),
      [path.basename(bulkZip)],
      'only one complete ZIP is saved',
    );
    const progress = await page.evaluate(() => window.__exportProgress);
    assert.equal(progress.at(-1).completed, 205);
    assert.equal(progress.at(-1).total, 205);
    await toolbar.getByText('已选 205 / 205 项', { exact: true }).waitFor();
    await toolbar.getByRole('button', { name: '全部取消', exact: true }).click();
    for (const asset of assets.slice(0, 3)) await card(asset.id).click({ modifiers: ['Control'] });
    const missing = objectPath(path.join(library, 'media'), assets[2]),
      backup = await fs.readFile(missing);
    await fs.unlink(missing);
    await setDestination(partialZip);
    await button.click();
    const result = page.getByRole('dialog', { name: '导出结果', exact: true });
    await result.getByText('已导出 2 项，1 项未完成', { exact: true }).waitFor();
    await result
      .getByLabel('导出失败项', { exact: true })
      .getByText('参考图-2.png', { exact: true })
      .waitFor();
    assert.equal((await readZip(partialZip)).size, 2);
    await result.screenshot({ path: path.join(qa, 'partial-result.png') });
    await result.getByRole('button', { name: '完成', exact: true }).click();
    await fs.writeFile(missing, backup);
    const before = await app.evaluate(() => global.__exportDialogCalls);
    const invalid = await page.evaluate(
      async ({ folder, outside }) => {
        try {
          await window.library.exportSelection({
            category: folder,
            ids: [outside],
            requestId: crypto.randomUUID(),
          });
          return '';
        } catch (e) {
          return e.message;
        }
      },
      { folder, outside: assets[205].id },
    );
    assert.match(invalid, /移出当前文件夹/);
    assert.equal(
      await app.evaluate(() => global.__exportDialogCalls),
      before,
      'invalid scope is rejected before asking a destination',
    );
    await setDestination(path.join(library, 'invalid.zip'));
    await button.click();
    await page.getByText('请导出到素材库之外的文件夹', { exact: true }).waitFor();
    await toolbar.getByRole('button', { name: '全部取消', exact: true }).click();
    await page.getByRole('button', { name: /^全部素材/ }).click();
    await card(assets[0].id).click();
    assert.equal(await button.count(), 0);
    await card(assets[0].id).click({ button: 'right' });
    assert.equal(
      await page
        .getByRole('menu', { name: '素材操作', exact: true })
        .getByRole('menuitem', { name: /导出/ })
        .count(),
      0,
      'context menu keeps the previous removal',
    );
    const original = await page.evaluate(
      (id) => window.library.request(`/api/assets/${id}`),
      assets[0].id,
    );
    assert.equal(original.categories.length, 2);
    assert.equal(original.rating, 4);
    assert.equal(original.tags[0].name, '保留标签');
    for (const asset of [assets[0], assets[1], assets[2], assets[204]])
      assert.equal(await hashFile(objectPath(path.join(library, 'media'), asset)), asset.hash);
    assert.deepEqual(errors, []);
    const report = {
      passed: true,
      checks: [
        'footer only in a folder with a selection; works without an active detail item',
        'Save As dialog title/default ZIP filename/type, cancel and confirmed overwrite',
        '205 selected items across 120 loaded cards are stored flat inside one ZIP; every hash matches',
        'matching progress events and duplicate/migration guards',
        'partial failure result identifies the missing original; managed root and out-of-scope IDs rejected',
        'selection, metadata and originals retained; no context-menu export or renderer exceptions',
      ],
      errors,
    };
    await fs.writeFile(path.join(qa, 'result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await seed.close();
    await app?.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
