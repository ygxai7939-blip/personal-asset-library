const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const qa = path.resolve(__dirname, '../.qa/remove-association');
  await fs.mkdir(qa, { recursive: true });
  const root = await fs.mkdtemp(path.join(qa, 'run-'));
  let app;
  try {
    app = await electron.launch({
      executablePath: process.env.ASSET_TEST_EXECUTABLE || require('electron'),
      args: process.env.ASSET_TEST_EXECUTABLE ? [] : [path.resolve(__dirname, '..')],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(root, 'config'),
        ASSET_LIBRARY_DIR: path.join(root, 'library'),
      },
      timeout: 60000,
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.locator('.sidebar .brand').waitFor();
    await app.evaluate(
      ({ dialog }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
      },
      [
        path.join(__dirname, 'fixtures/review/01.jpg'),
        path.join(__dirname, 'fixtures/review/02.jpg'),
      ],
    );
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    await page.getByText('导入结果', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭导入结果' }).click();
    const state = await page.evaluate(async () => {
      const req = window.library.request;
      const list = await req('/api/assets');
      const a = await req('/api/categories', 'POST', { name: '意向参考图' }),
        b = await req('/api/categories', 'POST', { name: '卡座' });
      const ids = list.items.map((i) => i.id);
      await req('/api/assets/batch', 'POST', {
        ids,
        categories: [a.id, b.id],
        tags: ['共同标签', '保留标签'],
      });
      return { ids, a: a.id, b: b.id };
    });
    await page.getByRole('button', { name: '刷新素材', exact: true }).click();
    await page.locator('.asset-card').first().click();
    const firstId = await page.evaluate(() =>
      window.library.request('/api/assets').then((r) => r.items[0].id),
    );
    const otherId = state.ids.find((id) => id !== firstId);
    await page.getByRole('button', { name: '移除标签：共同标签', exact: true }).click();
    await page
      .getByRole('button', { name: '移除标签：共同标签', exact: true })
      .waitFor({ state: 'hidden' });
    let data = await page.evaluate(
      async (ids) => Promise.all(ids.map((id) => window.library.request(`/api/assets/${id}`))),
      [firstId, otherId],
    );
    assert.deepEqual(
      data[0].tags.map((t) => t.name),
      ['保留标签'],
    );
    assert.equal(data[1].tags.length, 2);
    await page.getByRole('button', { name: '移出分类：意向参考图', exact: true }).click();
    await page
      .getByRole('button', { name: '移出分类：意向参考图', exact: true })
      .waitFor({ state: 'hidden' });
    data = await page.evaluate(
      async (ids) => Promise.all(ids.map((id) => window.library.request(`/api/assets/${id}`))),
      [firstId, otherId],
    );
    assert.deepEqual(
      data[0].categories.map((c) => c.id),
      [state.b],
    );
    assert.equal(data[1].categories.length, 2);
    const summary = await page.evaluate(() => window.library.request('/api/summary'));
    assert.equal(summary.stats.total, 2);
    assert.equal(summary.stats.trash, 0);
    assert(summary.categories.some((c) => c.id === state.a));
    assert(summary.tags.some((t) => t.name === '共同标签'));
    const original = await page.evaluate(
      (id) =>
        new Promise((resolve) => {
          const image = new Image();
          image.onload = () => resolve(image.naturalWidth > 0);
          image.onerror = () => resolve(false);
          image.src = `asset-media://library/${id}/file`;
        }),
      firstId,
    );
    assert(original);
    assert.equal(await page.getByText(/not valid JSON|Unexpected token/).count(), 0);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(qa, 'removed-links.png') });
    await fs.writeFile(
      path.join(qa, 'result.json'),
      JSON.stringify(
        {
          passed: true,
          packaged: !!process.env.ASSET_TEST_EXECUTABLE,
          checks: [
            'tag cross removes only current image link',
            'category cross removes only current image link',
            'other image associations unchanged',
            'tag and folder definitions retained',
            'original image readable',
            'no JSON parse error',
          ],
          errors,
        },
        null,
        2,
      ),
    );
    console.log('Remove tag and category association checks passed');
  } finally {
    if (app) await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
