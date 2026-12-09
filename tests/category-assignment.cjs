'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const sharp = require('sharp');
const { LocalLibrary } = require('../desktop/local-library.cjs');
const { objectPath, thumbPath } = require('../server/media.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const qa = path.join(root, '.qa/category-assignment');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const config = path.join(scratch, 'config'),
    library = path.join(scratch, 'library');
  const seed = new LocalLibrary(path.join(config, 'desktop.json'), library);
  let app;
  const ids = [],
    folders = {};
  try {
    await seed.init();
    const store = seed.server.store,
      owner = seed.server.personalSession.user.id;
    const stamp = '2026-12-09T00:00:00.000Z';
    for (const [key, name, parent] of [
      ['project', '空间参考', null],
      ['rooms', '室内空间', 'project'],
      ['living', '客厅', 'rooms'],
      ['dining', '餐厅', 'rooms'],
      ['partial', '待整理', null],
      ['other', '建筑参考', null],
    ]) {
      folders[key] = randomUUID();
      store.db
        .prepare('INSERT INTO categories VALUES(?,?,?,?)')
        .run(folders[key], name, folders[parent] || null, stamp);
    }
    for (let i = 0; i < 205; i++) {
      const image = await sharp({
        create: {
          width: 128,
          height: 160,
          channels: 3,
          background: { r: 100 + (i % 100), g: 105 + Math.floor(i / 100), b: 100 },
        },
      })
        .png()
        .toBuffer();
      const asset = {
        id: randomUUID(),
        hash: createHash('sha256').update(image).digest('hex'),
        extension: 'png',
      };
      const original = objectPath(path.join(library, 'media'), asset);
      const thumb = thumbPath(path.join(library, 'database'), asset);
      await fs.mkdir(path.dirname(original), { recursive: true });
      await fs.mkdir(path.dirname(thumb), { recursive: true });
      await fs.writeFile(original, image);
      await sharp(image).jpeg().toFile(thumb);
      store.db
        .prepare(
          'INSERT INTO assets(id,hash,name,original_name,extension,mime,kind,size,width,height,thumb_status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          asset.id,
          asset.hash,
          `参考图 ${String(i + 1).padStart(3, '0')}`,
          `${i}.png`,
          'png',
          'image/png',
          'image',
          image.length,
          128,
          160,
          'ready',
          owner,
          new Date(Date.parse(stamp) - i * 1000).toISOString(),
          stamp,
        );
      ids.push(asset.id);
    }
    store.addRelations(ids.slice(0, 2), [folders.living]);
    store.addRelations([ids[0]], [folders.partial]);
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
    const cards = page.locator('.asset-card');
    const dialog = page.getByRole('dialog', { name: '整理分类', exact: true });
    const openGroup = async () => {
      await cards.first().click({ button: 'right' });
      await page
        .getByRole('menu', { name: '素材操作', exact: true })
        .getByRole('menuitem', { name: '整理分类…', exact: true })
        .click();
    };
    const box = (name) => dialog.getByRole('checkbox', { name, exact: true });
    const state = (name) => box(name).getAttribute('aria-checked');
    const openSingle = async () => {
      await cards.first().click();
      await page.locator('.details').getByRole('button', { name: '整理分类', exact: true }).click();
      await box('客厅').waitFor();
    };
    const memberships = (id) =>
      page.evaluate(
        (id) =>
          window.library
            .request(`/api/assets/${id}`)
            .then((a) => a.categories.map((c) => c.id).sort()),
        id,
      );

    await openSingle();
    assert.equal(await state('客厅'), 'true');
    assert.equal(
      await state('室内空间'),
      'false',
      'parent aggregation is not persisted as membership',
    );
    assert.equal(
      await dialog.getByRole('button', { name: '保存', exact: true }).isDisabled(),
      true,
    );
    assert.equal(
      await dialog.locator('.category-more').count(),
      0,
      'assignment view cannot edit folder definitions',
    );
    await dialog.getByRole('button', { name: '折叠分类：室内空间', exact: true }).click();
    await box('客厅').waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: '展开分类：室内空间', exact: true }).click();
    await box('客厅').waitFor();
    await dialog.getByLabel('搜索分类', { exact: true }).fill('  餐厅  ');
    assert.equal(await box('空间参考').count(), 1);
    assert.equal(await box('室内空间').count(), 1);
    await box('餐厅').click();
    await dialog.getByRole('button', { name: '清除分类搜索' }).click();
    assert.equal(await state('餐厅'), 'true');
    assert.equal(await state('客厅'), 'true', 'search preserves hidden selections');
    await dialog.screenshot({ path: path.join(qa, 'single-tree.png') });
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    assert.deepEqual(await memberships(ids[0]), [folders.living, folders.partial].sort());
    await openSingle();
    assert.equal(await state('餐厅'), 'false', 'cancel discards draft edits');
    await box('客厅').click();
    await box('餐厅').click();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await memberships(ids[0]), [folders.dining, folders.partial].sort());
    assert.deepEqual(await memberships(ids[1]), [folders.living]);

    await cards.nth(1).click({ modifiers: ['Control'] });
    await openGroup();
    await box('待整理').waitFor();
    assert.equal(await state('待整理'), 'mixed');
    assert.equal(await state('客厅'), 'mixed');
    assert.equal(await state('餐厅'), 'mixed');
    await box('建筑参考').click();
    await dialog.screenshot({ path: path.join(qa, 'multi-tree.png') });
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(
      await memberships(ids[0]),
      [folders.dining, folders.partial, folders.other].sort(),
    );
    assert.deepEqual(await memberships(ids[1]), [folders.living, folders.other].sort());

    await page
      .getByRole('toolbar', { name: '素材选择操作' })
      .getByRole('button', { name: '全部选择', exact: true })
      .click();
    await page.getByText('已选 205 / 205 项', { exact: true }).waitFor();
    assert.equal(await cards.count(), 120, 'selected images extend past the loaded page');
    await openGroup();
    await box('待整理').waitFor();
    assert.equal(await state('待整理'), 'mixed');
    await box('建筑参考').click();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(
      await memberships(ids.at(-1)),
      [folders.other],
      'save applies to selections beyond the loaded page and second server batch',
    );
    assert.deepEqual(
      await memberships(ids[0]),
      [folders.dining, folders.partial, folders.other].sort(),
    );
    await openGroup();
    await box('建筑参考').waitFor();
    assert.equal(await state('建筑参考'), 'true');
    await box('待整理').click();
    await box('待整理').click();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await memberships(ids[0]), [folders.dining, folders.other].sort());
    assert.deepEqual(await memberships(ids.at(-1)), [folders.other]);
    await cards.first().click({ button: 'right' });
    await page
      .getByRole('menu', { name: '素材操作', exact: true })
      .getByRole('menuitem', { name: '移动到文件夹…', exact: true })
      .click();
    const move = page.getByRole('dialog', { name: '移动到文件夹', exact: true });
    await move.getByText(/替换全部原有分类/).waitFor();
    await move.getByRole('radio', { name: '客厅', exact: true }).click();
    await move.getByRole('button', { name: '移动', exact: true }).click();
    await move.waitFor({ state: 'hidden' });
    assert.deepEqual(await memberships(ids[0]), [folders.living]);
    assert.deepEqual(await memberships(ids.at(-1)), [folders.living]);
    await page.getByText('已选 0 / 205 项', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    const report = {
      passed: true,
      checks: [
        'existing memberships checked without checking parents',
        'shared sidebar branch UI, folding and contextual search',
        'cancel retains original memberships',
        'save changes only explicitly edited memberships',
        'mixed multi-image assignments preserve untouched differences',
        '205 selected images across 120 loaded cards and 200-ID server batches',
        'explicit removal of partial membership',
        'context menu move replaces all memberships across 205 selections and clears selection',
        'no renderer exceptions',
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
