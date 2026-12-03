const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const assert = require('node:assert/strict');
(async () => {
  const qa = path.resolve(__dirname, '../.qa/copy-preview');
  await fs.mkdir(qa, { recursive: true });
  const root = await fs.mkdtemp(path.join(qa, 'run-'));
  let app;
  try {
    const landscape = path.join(root, '横图.jpg'),
      portrait = path.join(root, '竖图.jpg');
    await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#908070' } })
      .jpeg()
      .toFile(landscape);
    await sharp({ create: { width: 800, height: 1400, channels: 3, background: '#707e90' } })
      .jpeg()
      .toFile(portrait);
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
    await app.evaluate(async ({ clipboard }) => {
      global.__previousCopyClipboard = await clipboard.read();
      global.__lastCopyFingerprint = null;
    });
    await app.evaluate(
      ({ dialog }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
      },
      [landscape, portrait],
    );
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    await page.getByText('导入结果', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭导入结果' }).click();
    await page.locator('.asset-card').filter({ hasText: '横图' }).click();
    await page.keyboard.press('Control+c');
    await page.getByText('图片已复制', { exact: true }).waitFor();
    assert.equal(
      await page.locator('.copy-toast').evaluate((e) => getComputedStyle(e).backgroundColor),
      'rgba(40, 40, 40, 0.48)',
    );
    const checkImage = async (width, height) => {
      const bytes = await app.evaluate(async ({ clipboard }) => {
        const items = await clipboard.read();
        const item = items.find((i) => i.types.includes('image/png'));
        if (!item) throw new Error('No PNG on system clipboard');
        const bytes = Buffer.from(await (await item.getType('image/png')).arrayBuffer());
        global.__lastCopyFingerprint = bytes.toString('base64');
        return bytes.toString('base64');
      });
      const meta = await sharp(Buffer.from(bytes, 'base64')).metadata();
      assert.equal(meta.width, width);
      assert.equal(meta.height, height);
    };
    await checkImage(1600, 1000);
    const colors = await page.locator('.asset-card.selected').evaluate((e) => ({
      border: getComputedStyle(e).borderColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent'),
    }));
    assert.equal(colors.border, 'rgb(163, 163, 163)');
    const input = page.getByPlaceholder('添加来源网址');
    await input.fill('https://example.com/test');
    await input.press('Control+a');
    await input.press('Control+c');
    assert.equal(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
      'https://example.com/test',
    );
    const focus = await input.evaluate((e) => ({
      outline: getComputedStyle(e).outlineStyle,
      parentShadow: getComputedStyle(e.parentElement).boxShadow,
    }));
    assert.equal(focus.outline, 'none');
    assert(!focus.parentShadow.includes('100, 186, 255'));
    await input.press('Tab');
    await page.locator('.asset-card').filter({ hasText: '竖图' }).dblclick();
    await page.locator('.preview-image-main').waitFor();
    await page.keyboard.press('Control+c');
    await page.locator('.preview-copy-status').filter({ hasText: '图片已复制' }).waitFor();
    await checkImage(800, 1400);
    const windowPromise = app.waitForEvent('window');
    await page.getByRole('button', { name: '独立参考窗口', exact: true }).click();
    const reference = await windowPromise;
    await reference.locator('.preview-image-main').waitFor();
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('素材参考'));
      w.setSize(400, 500);
    });
    await reference.waitForFunction(
      () => document.querySelector('.preview-image-main')?.naturalWidth > 0,
    );
    await reference.waitForTimeout(300);
    const layout = await reference.evaluate(() => {
      const image = document.querySelector('.preview-image-main').getBoundingClientRect(),
        viewport = document.querySelector('.preview-media-viewport').getBoundingClientRect();
      return {
        imageHeight: image.height,
        imageBottom: image.bottom,
        viewportTop: viewport.top,
        viewportBottom: viewport.bottom,
        height: innerHeight,
      };
    });
    assert(layout.imageHeight / layout.height > 0.74, JSON.stringify(layout));
    assert.equal(await reference.locator('.preview-dock,.preview-meta').count(), 0);
    assert(layout.imageBottom <= layout.viewportBottom + 1, JSON.stringify(layout));
    await reference.getByRole('button', { name: '置顶', exact: true }).click();
    assert(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.getTitle().includes('素材参考'))
          .isAlwaysOnTop(),
      ),
    );
    await reference.keyboard.press('Control+c');
    await reference.getByRole('status').waitFor();
    await checkImage(800, 1400);
    await reference.screenshot({ path: path.join(qa, 'reference-portrait.png') });
    await reference.close();
    await page.keyboard.press('Escape');
    await page.screenshot({ path: path.join(qa, 'neutral-library.png') });
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(qa, 'result.json'),
      JSON.stringify(
        {
          passed: true,
          packaged: !!process.env.ASSET_TEST_EXECUTABLE,
          checks: [
            'Ctrl+C copies full-resolution PNG to native system clipboard',
            'text fields keep native copy',
            'preview and reference Ctrl+C',
            'neutral selection and input focus',
            '400x500 portrait image occupies over 74% window height',
            'reference controls in title bar without bottom dock',
            'native always-on-top',
          ],
          layout,
          errors,
        },
        null,
        2,
      ),
    );
    console.log('Copy and compact reference preview checks passed', layout);
  } finally {
    if (app) {
      await app
        .evaluate(async ({ clipboard }) => {
          if (!global.__lastCopyFingerprint) return;
          const items = await clipboard.read();
          let matches = false;
          for (const i of items)
            if (i.types.includes('image/png')) {
              const bytes = Buffer.from(await (await i.getType('image/png')).arrayBuffer());
              matches = bytes.toString('base64') === global.__lastCopyFingerprint;
            }
          if (matches) {
            if (global.__previousCopyClipboard.length)
              await clipboard.write(global.__previousCopyClipboard);
            else clipboard.clear();
          }
        })
        .catch(() => {});
      await app.close();
    }
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
