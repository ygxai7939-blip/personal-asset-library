'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const sharp = require('sharp');
const { LocalLibrary } = require('../desktop/local-library.cjs');
const { objectPath, thumbPath, hashFile } = require('../server/media.cjs');

(async () => {
  const root = path.resolve(__dirname, '..'),
    qa = path.join(root, '.qa/tag-assignment');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const config = path.join(scratch, 'config'),
    library = path.join(scratch, 'library');
  const seed = new LocalLibrary(path.join(config, 'desktop.json'), library);
  const assets = [];
  let app;
  try {
    await seed.init();
    const store = seed.server.store,
      owner = seed.server.personalSession.user.id;
    for (let i = 0; i < 205; i++) {
      const image = await sharp({
        create: {
          width: 128,
          height: 160,
          channels: 3,
          background: { r: 105 + (i % 100), g: 107 + Math.floor(i / 100), b: 102 },
        },
      })
        .png()
        .toBuffer();
      const asset = {
        id: randomUUID(),
        hash: createHash('sha256').update(image).digest('hex'),
        extension: 'png',
      };
      const original = objectPath(path.join(library, 'media'), asset),
        thumb = thumbPath(path.join(library, 'database'), asset);
      await fs.mkdir(path.dirname(original), { recursive: true });
      await fs.mkdir(path.dirname(thumb), { recursive: true });
      await fs.writeFile(original, image);
      await sharp(image).jpeg().toFile(thumb);
      const stamp = new Date(Date.parse('2026-12-09T00:00:00.000Z') - i * 1000).toISOString();
      store.db
        .prepare(
          'INSERT INTO assets(id,hash,name,original_name,extension,mime,kind,size,width,height,thumb_status,created_by,created_at,updated_at,rating,description) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          asset.id,
          asset.hash,
          `参考图 ${i + 1}`,
          `${i}.png`,
          'png',
          'image/png',
          'image',
          image.length,
          128,
          160,
          'ready',
          owner,
          stamp,
          stamp,
          4,
          '保留备注',
        );
      assets.push(asset);
    }
    store.addRelations(
      assets.slice(0, 2).map((a) => a.id),
      [],
      ['共同标签'],
    );
    store.addRelations([assets[0].id], [], ['部分标签']);
    store.addRelations([assets[2].id], [], ['灵感']);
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
    await page.locator('.asset-card').first().waitFor();
    const card = (id) => page.locator(`.asset-card[data-asset-id="${id}"]`);
    const dialog = page.getByRole('dialog', { name: '添加标签', exact: true });
    const field = dialog.getByLabel('搜索或输入标签', { exact: true });
    const add = dialog.getByRole('button', { name: '添加', exact: true });
    const pending = dialog.getByRole('region', { name: '待添加标签', exact: true });
    const read = (id) => page.evaluate((id) => window.library.request(`/api/assets/${id}`), id);
    const names = async (id) => (await read(id)).tags.map((t) => t.name).sort();
    const paste = async (value) =>
      field.evaluate((element, value) => {
        const data = new DataTransfer();
        data.setData('text/plain', value);
        element.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
        );
      }, value);
    const openSingle = async () => {
      await card(assets[0].id).click();
      await page.locator('.details').getByRole('button', { name: '添加标签', exact: true }).click();
      await dialog.getByRole('checkbox', { name: '共同标签', exact: true }).waitFor();
    };
    const openGroup = async () => {
      await card(assets[0].id).click({ button: 'right' });
      await page
        .getByRole('menu', { name: '素材操作', exact: true })
        .getByRole('menuitem', { name: '添加标签…', exact: true })
        .click();
      await dialog.getByRole('checkbox', { name: '共同标签', exact: true }).waitFor();
    };

    await openSingle();
    assert(await add.isDisabled());
    assert(await dialog.getByRole('checkbox', { name: '共同标签', exact: true }).isDisabled());
    await field.fill('字'.repeat(51));
    assert(await add.isDisabled());
    await dialog.getByRole('alert').getByText('每个标签最多 50 个字符', { exact: true }).waitFor();
    await field.fill('暖色');
    await field.press('Enter');
    await field.fill('现代，木饰面；暖色');
    await field.press('Enter');
    assert.equal(
      await pending.getByRole('listitem').count(),
      3,
      'separators and duplicates produce unique pending chips',
    );
    await pending.getByRole('button', { name: '移除待添加标签：暖色', exact: true }).click();
    await field.press('Backspace');
    assert.equal(
      await pending.getByRole('listitem').count(),
      1,
      'Backspace removes only the last pending chip',
    );
    await dialog.getByRole('button', { name: '清空待添加标签', exact: true }).click();
    assert(await add.isDisabled());
    await field.fill('输入法标签');
    await field.dispatchEvent('compositionstart', { data: '输入法标签' });
    await field.press('Enter');
    assert.equal(await pending.count(), 0, 'IME Enter must not commit a composing value');
    await field.dispatchEvent('compositionend', { data: '输入法标签' });
    await field.press('Enter');
    await paste('粘贴甲\n粘贴乙，粘贴甲');
    await field.press('Enter');
    assert.equal(await pending.getByRole('listitem').count(), 3);
    const header = await dialog.locator('header').boundingBox(),
      inputBox = await field.boundingBox();
    assert(inputBox.y >= header.y + header.height + 16, 'heading and input do not crowd together');
    await dialog.screenshot({ path: path.join(qa, 'pending-tags.png') });
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    assert.deepEqual(
      await names(assets[0].id),
      ['共同标签', '部分标签'].sort(),
      'cancel performs no writes',
    );

    await openSingle();
    await dialog.getByRole('checkbox', { name: '灵感', exact: true }).click();
    await field.fill('直接保存');
    await add.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(
      await names(assets[0].id),
      ['共同标签', '部分标签', '灵感', '直接保存'].sort(),
      'save includes uncommitted typed input',
    );
    await card(assets[1].id).click({ modifiers: ['Control'] });
    await openGroup();
    const partial = dialog.getByRole('checkbox', { name: '部分标签', exact: true });
    assert.equal(await partial.getAttribute('aria-checked'), 'mixed');
    await partial.click();
    await pending.getByRole('button', { name: '移除待添加标签：部分标签', exact: true }).click();
    assert.equal(await partial.getAttribute('aria-checked'), 'mixed');
    assert.deepEqual(
      await names(assets[1].id),
      ['共同标签'],
      'removing a pending chip does not remove existing tags',
    );
    await partial.click();
    await field.fill('批量标签');
    await add.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await names(assets[1].id), ['共同标签', '部分标签', '批量标签'].sort());
    assert((await names(assets[0].id)).includes('直接保存'));
    assert.deepEqual(await names(assets[2].id), ['灵感'], 'unselected image is unaffected');

    await page
      .getByRole('toolbar', { name: '素材选择操作' })
      .getByRole('button', { name: '全部选择', exact: true })
      .click();
    await page.getByText('已选 205 / 205 项', { exact: true }).waitFor();
    await openGroup();
    const bulk = Array.from({ length: 64 }, (_, index) => `批量-${index}`);
    await paste(bulk.join('\n') + '\n');
    assert.equal(await pending.getByRole('listitem').count(), 64);
    await add.click();
    await dialog.waitFor({ state: 'hidden' });
    const firstTags = await names(assets[0].id),
      lastTags = await names(assets.at(-1).id);
    assert(bulk.every((name) => firstTags.includes(name)));
    assert.deepEqual(
      lastTags,
      bulk.slice().sort(),
      '205 image / 64 tag save crosses both request limits',
    );
    assert(firstTags.includes('直接保存'));
    await openSingle();
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.setMinimumSize(420, 400);
      window.setSize(650, 500);
    });
    const footer = await dialog.locator('.modal-actions').boundingBox();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    assert(
      footer.y + footer.height <= viewport.height && footer.x >= 0,
      'actions remain reachable in a short window',
    );
    await dialog.screenshot({ path: path.join(qa, 'compact-tags.png') });
    await field.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    const firstAsset = await read(assets[0].id);
    assert.equal(firstAsset.rating, 4);
    assert.equal(firstAsset.description, '保留备注');
    assert.equal(
      await hashFile(objectPath(path.join(library, 'media'), assets[0])),
      assets[0].hash,
    );
    assert.deepEqual(errors, []);
    const report = {
      passed: true,
      checks: [
        'heading/input spacing and compact-window actions',
        'already applied and partially applied tag states',
        'empty/invalid input, unique pending chips, remove/clear/Backspace',
        'IME Enter does not commit mid-composition; multiline paste',
        'cancel does not write; save includes typed input without Enter',
        'multi-image append preserves existing tags and unselected images',
        '205 selected images and 64 tags cross both request batch limits',
        'Escape from input closes; original hash and metadata retained; no renderer exceptions',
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
