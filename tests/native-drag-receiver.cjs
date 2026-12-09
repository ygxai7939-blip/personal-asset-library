'use strict';
// Run, then drag the test card into the browser surface with a real OS mouse.
// No native boundary is mocked and no file is uploaded to an external service.
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { hashFile, objectPath } = require('../server/media.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const qa = path.join(root, '.qa', 'native-drag');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const source = path.join(scratch, '原图-拖出测试.png');
  await sharp({ create: { width: 1440, height: 960, channels: 4, background: '#7c8e7bcc' } })
    .png()
    .toFile(source);
  const expectedHash = await hashFile(source);
  const receiverPreload = path.join(scratch, 'receiver-preload.cjs');
  const receiverHtml = path.join(scratch, 'receiver.html');
  await fs.writeFile(
    receiverPreload,
    `const {contextBridge,ipcRenderer}=require('electron');
    contextBridge.exposeInMainWorld('testReceiver',{report:data=>ipcRenderer.send('qa-file-drop',data)});`,
  );
  await fs.writeFile(
    receiverHtml,
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <style>body{margin:0;height:100vh;display:grid;place-items:center;background:#303030;color:#eee;font:17px 'Microsoft YaHei UI';text-align:center}main{padding:28px;border-radius:24px;background:#3b3b3b}p{font-size:13px;color:#bbb}img{max-width:360px;max-height:360px;border-radius:16px}</style></head>
    <body><main><h2>本地浏览器接收区</h2><p>把左侧的测试图片拖到这里</p><div id="result">等待原生文件拖入</div></main>
    <script>document.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'});
    document.addEventListener('drop',async e=>{e.preventDefault();const file=e.dataTransfer.files[0];if(!file)return;
      const bytes=await file.arrayBuffer();const digest=await crypto.subtle.digest('SHA-256',bytes);
      const hash=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
      const image=await createImageBitmap(file);const data={trusted:e.isTrusted,name:file.name,type:file.type,size:file.size,hash,width:image.width,height:image.height};
      const result=document.getElementById('result');result.textContent='已收到：'+file.name+' · '+image.width+' × '+image.height;
      const img=document.createElement('img');img.src=URL.createObjectURL(file);result.appendChild(img);window.testReceiver.report(data);
    });</script></body></html>`,
  );
  let app;
  try {
    app = await electron.launch({
      executablePath: require('electron'),
      args: [root],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(scratch, 'config'),
        ASSET_LIBRARY_DIR: path.join(scratch, 'library'),
      },
    });
    const page = await app.firstWindow();
    await page.locator('.sidebar .brand').waitFor();
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, source);
    await page.getByRole('button', { name: '导入素材', exact: true }).click();
    await page.getByText('导入结果', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭导入结果' }).click();
    await page.waitForFunction(() => document.querySelector('.asset-card img')?.complete);
    const asset = (await page.evaluate(() => window.library.request('/api/assets'))).items[0];
    await page.evaluate((id) => window.library.prepareImageDrag(id), asset.id);
    await app.evaluate(
      async ({ BrowserWindow, WebContentsView, ipcMain }, receiver) => {
        const window = BrowserWindow.getAllWindows()[0];
        window.setBounds({ x: 10, y: 50, width: 1440, height: 920 });
        window.setTitle('素材库 · 原生拖出验证');
        global.__nativeImageDrop = null;
        global.__nativeDragCalls = [];
        const startDrag = window.webContents.startDrag.bind(window.webContents);
        window.webContents.startDrag = (item) => {
          global.__nativeDragCalls.push(item.file);
          return startDrag(item);
        };
        const view = new WebContentsView({
          webPreferences: { preload: receiver.preload, sandbox: true, contextIsolation: true },
        });
        window.contentView.addChildView(view);
        view.setBounds({ x: 900, y: 65, width: 520, height: 790 });
        ipcMain.on('qa-file-drop', (event, data) => {
          if (event.sender === view.webContents) global.__nativeImageDrop = data;
        });
        await view.webContents.loadFile(receiver.html);
        window.show();
        window.focus();
      },
      { preload: receiverPreload, html: receiverHtml },
    );
    console.log(
      JSON.stringify({
        ready: true,
        title: '素材库 · 原生拖出验证',
        source: await page.locator('.asset-card').boundingBox(),
        target: { x: 900, y: 65, width: 520, height: 790 },
      }),
    );
    let received;
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      received = await app.evaluate(() => global.__nativeImageDrop);
      if (received) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert(received, 'No real OS file drop received');
    assert.equal(received.trusted, true, 'the receiver must observe a trusted OS drop');
    assert.equal(received.name, path.basename(source));
    assert.equal(received.type, 'image/png');
    assert.equal(received.hash, expectedHash);
    assert.equal(received.width, 1440);
    assert.equal(received.height, 960);
    assert.equal(
      await hashFile(objectPath(path.join(scratch, 'library', 'media'), asset)),
      expectedHash,
    );
    const nativeCalls = await app.evaluate(() => global.__nativeDragCalls);
    assert(nativeCalls.length > 0, 'the actual native startDrag API was called');
    assert(
      nativeCalls.every(
        (file) =>
          file !== source && file !== objectPath(path.join(scratch, 'library', 'media'), asset),
      ),
    );
    await page.screenshot({ path: path.join(qa, 'received.png') });
    const report = {
      passed: true,
      nativeBoundaryIntercepted: false,
      received,
      checks: [
        'real OS drag delivers a native File to a separate Chromium surface',
        'original name, type, full dimensions and SHA-256 retained',
        'managed original remains intact',
      ],
      scratch,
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
