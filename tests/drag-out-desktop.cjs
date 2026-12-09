'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { objectPath, hashFile } = require('../server/media.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const qa = path.join(root, '.qa', 'drag-out');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const source = path.join(scratch, '中文 原图（1）.png');
  const second = path.join(scratch, '另一张图片.jpg');
  await sharp({ create: { width: 1440, height: 960, channels: 4, background: '#a09587aa' } })
    .png()
    .toFile(source);
  await sharp({ create: { width: 720, height: 1080, channels: 3, background: '#718879' } })
    .jpeg()
    .toFile(second);
  let app;
  const errors = [];
  const checks = [];
  try {
    app = await electron.launch({
      executablePath: process.env.ASSET_TEST_EXECUTABLE || require('electron'),
      args: process.env.ASSET_TEST_EXECUTABLE ? [] : [root],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(scratch, 'config'),
        ASSET_LIBRARY_DIR: path.join(scratch, 'library'),
      },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('.sidebar .brand').waitFor();
    await app.evaluate(
      ({ dialog, BrowserWindow }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
        global.__dragOutCalls = [];
        const window = BrowserWindow.getAllWindows()[0];
        // Capture the real IPC handler's native boundary. A separate OS-drop check
        // exercises startDrag itself; this test can inspect the exact file/icon.
        window.webContents.startDrag = (item) => {
          global.__dragOutCalls.push({
            file: item.file,
            iconEmpty: item.icon.isEmpty(),
            iconSize: item.icon.getSize(),
          });
        };
      },
      [source, second],
    );
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    await page.getByText('导入结果', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭导入结果' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.asset-card').length === 2);
    const assets = await page.evaluate(() => window.library.request('/api/assets'));
    const asset = assets.items.find((item) => item.name === '中文 原图（1）');
    const managed = objectPath(path.join(scratch, 'library', 'media'), asset);
    const card = page.locator('.asset-card').filter({ hasText: asset.name });
    assert.equal(await card.getAttribute('draggable'), 'true');
    assert.equal(await card.locator('.thumbnail img').getAttribute('draggable'), 'false');
    const count = async () => (await app.evaluate(() => global.__dragOutCalls)).length;
    const dragStart = async (locator, expected) => {
      await locator.dispatchEvent('dragstart');
      for (let i = 0; i < 200 && (await count()) < expected; i++)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(await count(), expected);
      return (await app.evaluate(() => global.__dragOutCalls)).at(-1);
    };
    const first = await dragStart(card, 1);
    assert.equal(path.basename(first.file), '中文 原图（1）.png');
    assert.notEqual(first.file, managed);
    assert.equal(first.iconEmpty, false);
    assert.equal(first.iconSize.width, 150, 'preview occupies the native caption width');
    assert(first.iconSize.height <= 144);
    assert.equal(await hashFile(first.file), await hashFile(source));
    assert.equal(await hashFile(managed), asset.hash);
    checks.push(
      'card drag passes a named, full-resolution original copy and thumbnail icon to native startDrag',
    );

    await page.waitForFunction(() => !!document.querySelector('.detail-preview'));
    await fs.writeFile(first.file, 'external target modified its copy');
    const detail = await dragStart(page.locator('.detail-preview'), 2);
    assert.notEqual(detail.file, first.file);
    assert.equal(await hashFile(detail.file), asset.hash);
    assert.equal(await hashFile(managed), asset.hash);
    assert.equal(await page.locator('.preview-overlay').count(), 0);
    checks.push(
      'detail image also exports; changing an exported copy never changes the managed original',
    );

    const info = await page.evaluate((id) => window.library.prepareImageDrag(id), asset.id);
    assert.deepEqual(info, { ready: true }, 'the renderer receives no local filesystem paths');
    await page.evaluate(() => window.library.startImageDrag('../../outside.png'));
    await page.getByText('素材标识不正确', { exact: true }).waitFor();
    assert.equal(await count(), 2);
    checks.push('drag IPC accepts library image IDs and rejects arbitrary paths');

    // Feed a real native File back through Chromium's drop handling. Own exports
    // must be ignored rather than imported again or assigned another category.
    const client = await page.context().newCDPSession(page);
    const bounds = await page.locator('.workspace').boundingBox();
    const data = { items: [], files: [detail.file], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await client.send('Input.dispatchDragEvent', {
        type,
        x: bounds.x + 50,
        y: bounds.y + bounds.height - 70,
        data,
      });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await page.getByText('导入结果', { exact: true }).count(), 0);
    assert.equal((await page.evaluate(() => window.library.request('/api/assets'))).total, 2);
    checks.push('dropping an exported image back into the same window does not start an import');

    await page.evaluate(
      (id) => window.library.request('/api/assets/trash', 'POST', { ids: [id] }),
      asset.id,
    );
    await page.evaluate((id) => window.library.startImageDrag(id), asset.id);
    await page.getByText('请选择未删除的图片拖出', { exact: true }).waitFor();
    assert.equal(await count(), 2);
    await page
      .locator('nav')
      .getByRole('button', { name: /回收站/ })
      .click();
    await page.waitForFunction(
      () => document.querySelector('.asset-card')?.getAttribute('draggable') === 'false',
    );
    checks.push('trashed images are blocked at both UI and main-process boundaries');
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(qa, 'drag-out.png') });
    const report = {
      passed: true,
      version: await app.evaluate(({ app }) => app.getVersion()),
      nativeBoundaryIntercepted: true,
      checks,
      errors,
    };
    await fs.writeFile(path.join(qa, 'result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await app?.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
