'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const assert = require('node:assert/strict');

(async () => {
  const root = path.resolve(__dirname, '..');
  const qa = path.join(root, '.qa/preview-zoom');
  await fs.mkdir(qa, { recursive: true });
  const testRoot = await fs.mkdtemp(path.join(qa, 'run-'));
  let app;
  const errors = [];
  const checks = [];
  async function ready(page) {
    await page.waitForFunction(() => {
      const image = document.querySelector('.preview-image-main');
      return (
        image?.complete &&
        image.naturalWidth > 0 &&
        document.querySelector('.preview-zoom')?.textContent.includes('%')
      );
    });
  }
  async function geometry(page) {
    return page.evaluate(() => {
      const image = document.querySelector('.preview-image-main');
      const viewport = document.querySelector('.preview-media-viewport');
      const dock = document.querySelector('.preview-dock');
      const rect = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      return {
        image: rect(image.getBoundingClientRect()),
        viewport: rect(viewport.getBoundingClientRect()),
        dock: dock ? rect(dock.getBoundingClientRect()) : null,
        chrome: rect(document.querySelector('.window-chrome').getBoundingClientRect()),
        naturalWidth: image.naturalWidth,
        source: image.src,
      };
    });
  }
  const near = (a, b, message) => assert(Math.abs(a - b) < 1.5, `${message}: ${a} vs ${b}`);
  async function wheel(page, delta, at) {
    const g = await geometry(page);
    await page.mouse.move(
      at?.x ?? g.viewport.x + g.viewport.width / 2,
      at?.y ?? g.viewport.y + g.viewport.height / 2,
    );
    await page.mouse.wheel(0, delta);
  }
  async function waitWidth(page, previous, larger) {
    await page.waitForFunction(
      ({ previous, larger }) => {
        const width = document.querySelector('.preview-image-main').getBoundingClientRect().width;
        return larger ? width > previous * 1.05 : width < previous * 0.95;
      },
      { previous, larger },
    );
  }
  try {
    const files = [];
    for (const [name, width, height, color] of [
      ['缩放测试横图', 1600, 1000, '#788778'],
      ['缩放测试竖图', 900, 1500, '#7c8595'],
      ['缩放测试小图', 80, 60, '#b09078'],
    ]) {
      const file = path.join(testRoot, name + '.png');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><pattern id="grid" width="${width / 8}" height="${height / 8}" patternUnits="userSpaceOnUse"><path d="M ${width / 8} 0 H 0 V ${height / 8}" fill="none" stroke="#ffffff" stroke-opacity=".3" stroke-width="2"/></pattern></defs><rect width="100%" height="100%" fill="${color}"/><rect width="100%" height="100%" fill="url(#grid)"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 5}" fill="#d5c5a0"/><path d="M0 0L${width} ${height}M${width} 0L0 ${height}" stroke="#ffffff" stroke-width="3"/></svg>`;
      await sharp(Buffer.from(svg)).png().toFile(file);
      files.push(file);
    }
    app = await electron.launch({
      executablePath: process.env.ASSET_TEST_EXECUTABLE || require('electron'),
      args: process.env.ASSET_TEST_EXECUTABLE ? [] : [root],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(testRoot, 'config'),
        ASSET_LIBRARY_DIR: path.join(testRoot, 'library'),
      },
      timeout: 60000,
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.locator('.sidebar .brand').waitFor();
    await app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, files);
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    await page.getByText('导入结果', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭导入结果' }).click();
    const thumbSize = await page.getByRole('slider', { name: '缩略图大小' }).inputValue();
    await page.locator('.asset-card').filter({ hasText: '缩放测试横图' }).dblclick();
    await ready(page);
    let before = await geometry(page);
    const cursor = {
      x: before.viewport.x + before.viewport.width / 2 + 20,
      y: before.viewport.y + before.viewport.height / 2,
    };
    const point = (cursor.x - before.image.x) / before.image.width;
    await wheel(page, -120, cursor);
    await waitWidth(page, before.image.width, true);
    let after = await geometry(page);
    near(
      after.image.x + point * after.image.width,
      cursor.x,
      'Mouse anchor stays on same image point',
    );
    near(after.dock.y, before.dock.y, 'Dock stays below canvas while zooming');
    await wheel(page, 120);
    await waitWidth(page, after.image.width, false);
    after = await geometry(page);
    near(after.image.width, before.image.width, 'Wheel down returns to previous scale');
    checks.push('main preview wheel up/down with cursor anchor; dock fixed');
    await wheel(page, -120);
    await waitWidth(page, after.image.width, true);
    after = await geometry(page);
    await wheel(page, -120);
    await waitWidth(page, after.image.width, true);
    before = await geometry(page);
    const cx = before.viewport.x + before.viewport.width / 2,
      cy = before.viewport.y + before.viewport.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 25, cy + 18, { steps: 8 });
    await page.mouse.up();
    after = await geometry(page);
    near(after.image.x - before.image.x, 25, 'Pan horizontal');
    near(after.image.y - before.image.y, 18, 'Pan vertical');
    near(after.dock.y, before.dock.y, 'Dock stays fixed while panning');
    await page.screenshot({ path: path.join(qa, '01-main-zoomed.png') });
    const oldSource = after.source;
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(
      (old) => document.querySelector('.preview-image-main')?.src !== old,
      oldSource,
    );
    await ready(page);
    after = await geometry(page);
    assert.equal(after.naturalWidth, 900);
    assert.equal(await page.locator('.preview-media-viewport.zoomed').count(), 0);
    checks.push('drag pans enlarged image; switching image resets to fit');
    const windowPromise = app.waitForEvent('window');
    await page.getByRole('button', { name: '独立参考窗口', exact: true }).click();
    const reference = await windowPromise;
    reference.on('pageerror', (e) => errors.push(e.message));
    await ready(reference);
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('preview='),
      );
      w.setSize(400, 500);
    });
    await reference.waitForFunction(
      () =>
        innerWidth === 400 &&
        document.querySelector('.preview-image-main').getBoundingClientRect().height <=
          innerHeight - 38 + 1,
    );
    before = await geometry(reference);
    assert(before.image.height >= 360, 'Small reference window still prioritizes the image');
    await wheel(reference, -120);
    await waitWidth(reference, before.image.width, true);
    after = await geometry(reference);
    near(after.chrome.height, before.chrome.height, 'Reference title bar stays fixed');
    await wheel(reference, 120);
    await waitWidth(reference, after.image.width, false);
    assert.equal(
      await reference.locator('.preview-dock,.preview-meta,.preview-shortcuts').count(),
      0,
    );
    assert.equal(await reference.getByRole('button', { name: '关闭窗口', exact: true }).count(), 1);
    const pinBounds = await reference
      .getByRole('button', { name: '置顶', exact: true })
      .boundingBox();
    const minimizeBounds = await reference
      .getByRole('button', { name: '最小化窗口', exact: true })
      .boundingBox();
    const zoomBounds = await reference.locator('.preview-zoom').boundingBox();
    assert(pinBounds.x + pinBounds.width <= minimizeBounds.x);
    assert(zoomBounds.x + zoomBounds.width <= pinBounds.x);
    assert(zoomBounds.y + zoomBounds.height <= before.chrome.height);
    await reference.getByRole('button', { name: '置顶', exact: true }).click();
    assert(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('preview='))
          .isAlwaysOnTop(),
      ),
    );
    await reference.getByRole('button', { name: '最小化窗口', exact: true }).click();
    assert(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('preview='))
          .isMinimized(),
      ),
    );
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('preview='),
      );
      w.restore();
      w.focus();
    });
    checks.push(
      'reference has no bottom toolbar or metadata; ratio and working pin button beside minimize',
    );
    await reference.keyboard.down('Control');
    await wheel(reference, -120);
    await reference.keyboard.up('Control');
    await waitWidth(reference, before.image.width, true);
    assert(
      (
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().map((w) => w.webContents.getZoomFactor()),
        )
      ).every((z) => z === 1),
    );
    await reference.getByRole('button', { name: '切换原始尺寸与适应窗口', exact: true }).click();
    await reference.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('.preview-image-main').getBoundingClientRect().width -
            document.querySelector('.preview-image-main').naturalWidth,
        ) < 1,
    );
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes('preview='))
        .setSize(600, 600);
    });
    await reference.waitForFunction(
      () =>
        innerWidth === 600 &&
        Math.abs(
          document.querySelector('.preview-image-main').getBoundingClientRect().width -
            document.querySelector('.preview-image-main').naturalWidth,
        ) < 1,
    );
    before = await geometry(reference);
    await reference.mouse.dblclick(
      before.viewport.x + before.viewport.width / 2,
      before.viewport.y + before.viewport.height / 2,
    );
    await reference.waitForFunction(
      () => !document.querySelector('.preview-media-viewport.zoomed'),
    );
    checks.push(
      'Ctrl+wheel cannot change page zoom; original size persists after resize; double-click resets',
    );
    await reference.getByRole('button', { name: '最大化窗口', exact: true }).click();
    await reference.getByRole('button', { name: '还原窗口', exact: true }).waitFor();
    const canvas = await geometry(reference);
    const windowSize = await reference.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    near(canvas.viewport.x, 0, 'Canvas uses full maximized width');
    near(canvas.viewport.width, windowSize.width, 'No 1500px canvas width limit');
    near(canvas.viewport.y, canvas.chrome.height, 'Canvas starts immediately below title bar');
    near(
      canvas.viewport.height,
      windowSize.height - canvas.chrome.height,
      'Canvas uses remaining height',
    );
    for (let i = 0; i < 30; i++) await wheel(reference, -120);
    await reference.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('.preview-image-main').getBoundingClientRect().width /
            document.querySelector('.preview-image-main').naturalWidth -
            8,
        ) < 0.01,
    );
    const filled = await geometry(reference);
    assert(filled.image.x <= filled.viewport.x && filled.image.y <= filled.viewport.y);
    assert(filled.image.x + filled.image.width >= filled.viewport.x + filled.viewport.width);
    assert(filled.image.y + filled.image.height >= filled.viewport.y + filled.viewport.height);
    assert(
      Math.abs(filled.image.width / filled.image.height - 900 / 1500) < 0.001,
      'Zoom keeps image aspect ratio',
    );
    await reference.screenshot({ path: path.join(qa, '04-reference-full-window.png') });
    checks.push(
      'maximized reference canvas fills all space below title bar; enlarged image covers canvas',
    );
    for (let i = 0; i < 45; i++) await wheel(reference, 120);
    await reference.waitForFunction(
      (height) =>
        document.querySelector('.preview-image-main').getBoundingClientRect().height <=
        height * 0.11,
      canvas.image.height,
    );
    before = await geometry(reference);
    assert(before.image.width > 5, 'Minimum scale remains visible');
    await reference.mouse.dblclick(
      before.viewport.x + before.viewport.width / 2,
      before.viewport.y + before.viewport.height / 2,
    );
    await reference.waitForFunction(
      () => !document.querySelector('.preview-media-viewport.zoomed'),
    );
    await reference.getByRole('button', { name: '还原窗口', exact: true }).click();
    await reference.getByRole('button', { name: '最大化窗口', exact: true }).waitFor();
    await reference.screenshot({ path: path.join(qa, '02-reference-fit.png') });
    before = await geometry(reference);
    await wheel(reference, -120);
    await waitWidth(reference, before.image.width, true);
    await reference.screenshot({ path: path.join(qa, '03-reference-zoomed.png') });
    checks.push('zoom limits 10% of fit to 800% original; reset works at extremes');
    await Promise.all([
      reference.waitForEvent('close'),
      reference.getByRole('button', { name: '关闭窗口', exact: true }).click(),
    ]);
    await page.bringToFront();
    await page.keyboard.press('Escape');
    await page.locator('.asset-card').filter({ hasText: '缩放测试小图' }).dblclick();
    await ready(page);
    before = await geometry(page);
    near(before.image.width, 80, 'Small image starts at native size');
    await wheel(page, -120);
    await waitWidth(page, before.image.width, true);
    checks.push('small images can zoom above native size');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('slider', { name: '缩略图大小' }).inputValue(), thumbSize);
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(qa, 'result.json'),
      JSON.stringify({ passed: true, version: '1.2.3', checks, errors }, null, 2),
    );
    console.log(JSON.stringify({ passed: true, checks, errors }, null, 2));
  } catch (error) {
    if (app) {
      const pages = app.windows();
      for (let i = 0; i < pages.length; i++)
        await pages[i].screenshot({ path: path.join(qa, `failure-${i}.png`) }).catch(() => {});
    }
    throw error;
  } finally {
    if (app) await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
