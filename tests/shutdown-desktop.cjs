'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const sharp = require('sharp');
const { hashFile, objectPath } = require('../server/media.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const qa = path.join(root, '.qa', 'shutdown');
  await fs.mkdir(qa, { recursive: true });
  const testRoot = await fs.mkdtemp(path.join(qa, 'run-'));
  const library = path.join(testRoot, 'library');
  const source = path.join(testRoot, '退出时正在导入.png');
  await sharp({ create: { width: 240, height: 160, channels: 3, background: '#92806f' } })
    .png()
    .toFile(source);
  let app;
  try {
    app = await electron.launch({
      executablePath: process.env.ASSET_TEST_EXECUTABLE || require('electron'),
      args: process.env.ASSET_TEST_EXECUTABLE ? [] : [root],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(testRoot, 'config'),
        ASSET_LIBRARY_DIR: library,
      },
    });
    const page = await app.firstWindow();
    await page.locator('.sidebar .brand').waitFor();
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      const request = global.fetch;
      global.__shutdownImportStarted = false;
      global.fetch = async (...args) => {
        if (String(args[0]).endsWith('/api/assets/import')) {
          global.__shutdownImportStarted = true;
          // Hold an actual native IPC import open while quit is requested.
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
        return request(...args);
      };
    }, source);
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    for (let i = 0; i < 100; i++) {
      if (await app.evaluate(() => global.__shutdownImportStarted)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert(await app.evaluate(() => global.__shutdownImportStarted));
    await app.close();
    app = null;
    const db = new DatabaseSync(path.join(library, 'database', 'library.sqlite'), {
      readOnly: true,
    });
    let asset;
    try {
      const rows = db.prepare('SELECT * FROM assets').all();
      assert.equal(rows.length, 1, 'in-flight import commits before quit');
      asset = rows[0];
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally {
      db.close();
    }
    assert.equal(
      await hashFile(source),
      await hashFile(objectPath(path.join(library, 'media'), asset)),
    );
    assert.equal((await fs.readdir(path.join(library, 'database', 'uploads'))).length, 0);
    const report = {
      passed: true,
      packaged: !!process.env.ASSET_TEST_EXECUTABLE,
      checks: [
        'quit waits for in-flight native import',
        'metadata commits with SQLite integrity intact',
        'stored original matches source',
        'upload staging file removed',
      ],
    };
    await fs.writeFile(path.join(qa, 'result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally {
    await app?.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
