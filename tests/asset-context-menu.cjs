'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { objectPath, hashFile } = require('../server/media.cjs');

(async () => {
  const root = path.resolve(__dirname, '..'),
    qa = path.join(root, '.qa/asset-context-menu');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const library = path.join(scratch, 'library');
  const files = [];
  for (const [index, color] of ['#967e63', '#7d897a', '#7e7785'].entries()) {
    const file = path.join(scratch, `参考图 ${index + 1}.png`);
    await sharp({ create: { width: 384, height: 512, channels: 3, background: color } })
      .png()
      .toFile(file);
    files.push(file);
  }
  let app;
  try {
    app = await electron.launch({
      executablePath: process.env.ASSET_TEST_EXECUTABLE || require('electron'),
      args: process.env.ASSET_TEST_EXECUTABLE ? [] : [root],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(scratch, 'config'),
        ASSET_LIBRARY_DIR: library,
      },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('.sidebar .brand').waitFor();
    await app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, files);
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    await page.getByText('导入结果', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭导入结果' }).click();
    const setup = await page.evaluate(async () => {
      const api = window.library.request;
      const project = (await api('/api/categories', 'POST', { name: '项目' })).id;
      const child = (await api('/api/categories', 'POST', { name: '原文件夹', parent_id: project }))
        .id;
      const outside = (await api('/api/categories', 'POST', { name: '保留归属' })).id;
      const target = (await api('/api/categories', 'POST', { name: '目标文件夹' })).id;
      const assets = (await api('/api/assets')).items;
      await api('/api/assets/batch', 'POST', {
        ids: assets.slice(0, 2).map((a) => a.id),
        categories: [child],
      });
      await api('/api/assets/batch', 'POST', { ids: [assets[0].id], categories: [outside] });
      return { project, child, outside, target, assets };
    });
    const [first, second, third] = setup.assets;
    const read = (id) => page.evaluate((id) => window.library.request(`/api/assets/${id}`), id);
    const categories = async (id) => (await read(id)).categories.map((c) => c.id).sort();
    await page.getByRole('button', { name: '刷新素材', exact: true }).click();
    await app.evaluate(({ ipcMain, shell }) => {
      global.__menuCopied = [];
      global.__menuRevealed = [];
      ipcMain.removeHandler('copy-image');
      ipcMain.handle('copy-image', (_event, id) => {
        global.__menuCopied.push(id);
        return { ok: true, data: { copied: true } };
      });
      shell.showItemInFolder = (file) => global.__menuRevealed.push(file);
    });
    const menu = page.getByRole('menu', { name: '素材操作', exact: true });
    const cards = page.locator('.asset-card');
    const card = (id) => page.locator(`.asset-card[data-asset-id="${id}"]`);
    const right = async (index = 0) => {
      await cards.nth(index).click({ button: 'right' });
      await menu.waitFor();
    };
    const action = (name) => menu.getByRole('menuitem', { name, exact: true }).click();
    const folder = (name) => page.locator(`.sidebar .branched-menu__item[title="${name}"]`);

    await folder('项目').click();
    await page.waitForFunction(() => document.querySelectorAll('.asset-card').length === 2);
    await cards.first().click();
    await page.keyboard.press('F2');
    await page
      .getByRole('dialog', { name: '重命名', exact: true })
      .getByRole('button', { name: '取消', exact: true })
      .click();
    await folder('项目').click();
    await page.keyboard.press('F2');
    await page.getByLabel('文件夹名称', { exact: true }).press('Escape');
    await right();
    assert.equal(await page.locator('.asset-card.selected').count(), 1);
    await action('复制图片');
    assert.deepEqual(
      await app.evaluate(() => global.__menuCopied),
      [first.id],
      'copy menu reaches the existing IPC without modifying the real clipboard',
    );
    await right();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    assert.equal(
      await page.locator('.asset-card.selected').count(),
      1,
      'Escape dismisses only the menu',
    );
    await cards.nth(1).click({ modifiers: ['Control'] });
    await right();
    assert.equal(
      await page.locator('.asset-card.selected').count(),
      2,
      'right-click preserves an existing group',
    );
    assert.equal(
      await menu.getByRole('menuitem', { name: '复制图片', exact: true }).isDisabled(),
      true,
    );
    assert.equal(
      await page.locator('.batchbar').count(),
      0,
      'redundant batch action bar is removed',
    );
    await menu.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    await page.screenshot({ path: path.join(qa, 'batch-context-menu.png') });
    assert.equal(await menu.getByRole('menuitem', { name: /导出/ }).count(), 0);
    await action('添加到文件夹…');
    const add = page.getByRole('dialog', { name: '添加到文件夹', exact: true });
    await add.getByRole('checkbox', { name: '原文件夹', exact: true }).waitFor();
    assert.equal(
      await add.getByRole('checkbox', { name: '原文件夹', exact: true }).isDisabled(),
      true,
    );
    const targetBox = add.getByRole('checkbox', { name: '目标文件夹', exact: true });
    await targetBox.click();
    await targetBox.click();
    assert(
      await add.getByRole('button', { name: '添加', exact: true }).isDisabled(),
      'undoing an add leaves no pending removal',
    );
    await targetBox.click();
    await add.getByRole('button', { name: '添加', exact: true }).click();
    await add.waitFor({ state: 'hidden' });
    assert.deepEqual(await categories(first.id), [setup.child, setup.outside, setup.target].sort());
    assert.deepEqual(await categories(second.id), [setup.child, setup.target].sort());
    await right();
    await action('移动到文件夹…');
    const move = page.getByRole('dialog', { name: '移动到文件夹', exact: true });
    await move.getByRole('radio', { name: '目标文件夹', exact: true }).click();
    await move.screenshot({ path: path.join(qa, 'move-tree.png') });
    await move.getByRole('button', { name: '移动', exact: true }).click();
    await move.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelectorAll('.asset-card').length === 0);
    assert.deepEqual(await categories(first.id), [setup.outside, setup.target].sort());
    assert.deepEqual(await categories(second.id), [setup.target]);
    await page.getByText('已选 0 / 0 项', { exact: true }).waitFor();
    await page.getByRole('button', { name: /^全部素材/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.asset-card').length === 3);
    await cards.nth(0).click();
    await cards.nth(1).click({ modifiers: ['Control'] });
    await right(2);
    assert.equal(
      await page.locator('.asset-card.selected').count(),
      1,
      'right-clicking outside the group targets only that image',
    );
    await page.keyboard.press('Escape');
    await card(first.id).click();
    await card(first.id).click({ button: 'right' });
    await menu.waitFor();
    assert.equal(await menu.locator('.asset-menu-caption').innerText(), first.name);
    await action('重命名…');
    const rename = page.getByRole('dialog', { name: '重命名', exact: true });
    await rename.getByLabel('新的素材名称', { exact: true }).fill('重命名参考');
    await rename.getByRole('button', { name: '保存', exact: true }).click();
    await rename.waitFor({ state: 'hidden' });
    assert.equal((await read(first.id)).name, '重命名参考');
    assert.equal(
      await page.locator('.details').getByLabel('素材名称', { exact: true }).inputValue(),
      '重命名参考',
    );
    await page.keyboard.press('F2');
    await rename.waitFor();
    await rename.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await page.locator('.details').getByRole('button', { name: /导出/ }).count(), 0);
    await page.locator('.details').getByRole('button', { name: '复制图片', exact: true }).click();
    assert.deepEqual(await app.evaluate(() => global.__menuCopied), [first.id, first.id]);
    await right();
    await action('在资源管理器中显示');
    assert.deepEqual(await app.evaluate(() => global.__menuRevealed), [
      objectPath(path.join(library, 'media'), first),
    ]);
    await right();
    await action('预览');
    await page.locator('.preview-overlay').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.preview-overlay').waitFor({ state: 'hidden' });
    await right();
    const referenceReady = app.waitForEvent('window');
    await action('独立参考窗口');
    await (await referenceReady).waitForLoadState();
    assert.equal((await app.windows()).length, 2);
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((w) => w.webContents.getURL().includes('preview='))
        .forEach((w) => w.close()),
    );
    await right();
    await action('添加标签…');
    const tags = page.getByRole('dialog', { name: '添加标签', exact: true });
    await tags.getByLabel('搜索或输入标签', { exact: true }).fill('菜单标签');
    await tags.getByRole('button', { name: '添加', exact: true }).click();
    await tags.waitFor({ state: 'hidden' });
    assert.deepEqual(
      (await read(first.id)).tags.map((t) => t.name),
      ['菜单标签'],
    );
    await right();
    await action('设置评分…');
    const rating = page.getByRole('dialog', { name: '设置我的评分', exact: true });
    await rating.getByRole('button', { name: '4 星', exact: true }).click();
    await rating.getByRole('button', { name: '保存评分', exact: true }).click();
    await rating.waitFor({ state: 'hidden' });
    assert.equal((await read(first.id)).rating, 4);
    await cards.first().dispatchEvent('contextmenu', { clientX: 1437, clientY: 916 });
    await menu.waitFor();
    const bounds = await menu.boundingBox(),
      viewport =
        page.viewportSize() ||
        (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    assert(
      bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= viewport.width &&
        bounds.y + bounds.height <= viewport.height,
      'menu fits the viewport edges',
    );
    await action('移入回收站');
    const confirm = page.getByRole('dialog', { name: '移入回收站？', exact: true });
    await confirm.getByRole('button', { name: '确认', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    assert((await read(first.id)).deleted_at);
    await page.getByRole('button', { name: /^回收站/ }).click();
    await cards.first().waitFor();
    await right();
    assert.equal(
      await menu.getByRole('menuitem', { name: '移动到文件夹…', exact: true }).count(),
      0,
    );
    assert.equal(await menu.getByRole('menuitem', { name: '彻底删除', exact: true }).count(), 1);
    await action('恢复素材');
    await page.waitForFunction(
      (id) => window.library.request(`/api/assets/${id}`).then((a) => !a.deleted_at),
      first.id,
    );
    await page.evaluate(
      ({ id, category }) =>
        window.library.request('/api/assets/batch', 'POST', { ids: [id], categories: [category] }),
      { id: first.id, category: setup.child },
    );
    await page.getByRole('button', { name: /^全部素材/ }).click();
    await page.getByRole('button', { name: '刷新素材', exact: true }).click();
    await folder('项目').click();
    await cards.first().waitFor();
    await right();
    await action('从当前文件夹移出');
    const remove = page.getByRole('dialog', { name: '从当前文件夹移出？', exact: true });
    await remove.getByRole('button', { name: '取消', exact: true }).click();
    assert((await categories(first.id)).includes(setup.child));
    await right();
    await action('从当前文件夹移出');
    await remove.getByRole('button', { name: '确认', exact: true }).click();
    await remove.waitFor({ state: 'hidden' });
    assert.deepEqual(await categories(first.id), [setup.outside, setup.target].sort());
    for (const asset of [first, second, third])
      assert.equal(await hashFile(objectPath(path.join(library, 'media'), asset)), asset.hash);
    assert.deepEqual(errors, []);
    const report = {
      passed: true,
      checks: [
        'single and group right-click targeting, dismissal and screen edges',
        'add retains memberships; source-branch move retains unrelated memberships and clears vanished selection',
        'export removed from menu and details; details retains copy image',
        'copy reaches intercepted IPC boundary; reveal resolves original path with Explorer call intercepted',
        'rename/F2, preview, reference window, tags and rating',
        'trash menu restore and correct action availability',
        'remove from current folder supports cancel and preserves unrelated memberships',
        'original file hashes retained and no renderer exceptions',
      ],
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
