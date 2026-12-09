'use strict';
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  protocol,
  net,
  shell,
  clipboard,
  ClipboardItem,
  screen,
  Menu,
  nativeImage,
} = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { MEDIA_EXTENSIONS, MAX_FILE_BYTES } = require('../server/media-formats.cjs');
if (process.env.ASSET_CONFIG_DIR) {
  app.setPath(
    'userData',
    path.join(path.resolve(process.env.ASSET_CONFIG_DIR), 'electron-profile'),
  );
}
const { openAsBlob } = require('node:fs');
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'asset-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);
let mainWindow,
  previewWindow,
  server,
  token = '',
  baseUrl = '',
  currentUser = null;
const pendingPaths = new Set();
let activeWrites = 0;
let shuttingDown = false;
const operations = new Set();
const configDir = process.env.ASSET_CONFIG_DIR || path.join(app.getPath('userData'), 'config');
const configPath = path.join(configDir, 'desktop.json');
const chosenDirectories = new Set();
const { bindWindowChrome, registerWindowChrome } = require('./window-chrome.cjs');
const { LocalLibrary } = require('./local-library.cjs');
const { DragExportCache } = require('./drag-export.cjs');
const { exportName } = require('./export-name.cjs');
const { createDragPreview } = require('./drag-preview.cjs');
const {
  collectSelection,
  exportArchivePath,
  exportSelectionZip,
} = require('./selection-export.cjs');
const { objectPath, thumbPath } = require('../server/media.cjs');
const dragExports = new DragExportCache(
  process.env.ASSET_CONFIG_DIR
    ? path.join(configDir, 'drag-exports')
    : path.join(app.getPath('temp'), 'personal-asset-library-drag'),
);
const localLibrary = new LocalLibrary(
  configPath,
  process.env.ASSET_LIBRARY_DIR || path.join(app.getPath('userData'), 'library'),
);
async function request(route, method = 'GET', body) {
  if (localLibrary.busy) throw new Error('正在迁移素材库，请稍后重试');
  if (!baseUrl) throw new Error('本地素材库未启动');
  if (
    typeof route !== 'string' ||
    !route.startsWith('/api/') ||
    route.includes('..') ||
    /[\r\n#]/.test(route)
  )
    throw new Error('无效请求');
  const target = new URL(route, baseUrl);
  if (target.origin !== baseUrl || !target.pathname.startsWith('/api/'))
    throw new Error('无效请求');
  const response = await fetch(target, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(route.includes('/backup') ? 3600000 : 30000),
  });
  const data = await response.json().catch(() => ({ error: '服务响应异常' }));
  if (!response.ok)
    throw Object.assign(new Error(data.error || `请求失败 ${response.status}`), {
      status: response.status,
    });
  return data;
}
async function initSession() {
  await localLibrary.init();
  server = localLibrary.server;
  baseUrl = server.url;
  token = server.personalSession.token;
  currentUser = server.personalSession.user;
  return { configured: true, user: currentUser, mode: 'local', version: app.getVersion() };
}
function makeWindow() {
  mainWindow = new BrowserWindow({
    frame: false,
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    show: true,
    title: '素材库',
    icon: path.join(__dirname, '../ui/assets/logo.png'),
    backgroundColor: '#191919',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  bindWindowChrome(mainWindow);
  mainWindow.loadFile(path.join(__dirname, '../ui/index.html'));
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
}
function guard(event) {
  const filename = event.senderFrame?.url || '';
  const allowed = require('node:url').pathToFileURL(path.join(__dirname, '../ui/index.html'));
  const actual = new URL(filename);
  if (
    actual.protocol !== 'file:' ||
    decodeURIComponent(actual.pathname).toLowerCase() !==
      decodeURIComponent(allowed.pathname).toLowerCase()
  )
    throw new Error('仅允许应用页面访问');
}
function handle(channel, action) {
  ipcMain.handle(channel, async (event, ...args) => {
    let write = false;
    let operation;
    try {
      guard(event);
      if (shuttingDown) throw new Error('应用正在关闭，请稍候');
      if (localLibrary.busy) throw new Error('正在迁移素材库，请稍后重试');
      if (channel === 'migrate-storage' && activeWrites)
        throw new Error('请等当前导入或整理操作完成后再迁移');
      write =
        [
          'upload-file',
          'upload-bytes',
          'paste-image',
          'prepare-import',
          'prepare-image-drag',
          'export-selection',
        ].includes(channel) ||
        (channel === 'request' && args[1] && args[1] !== 'GET');
      if (write) activeWrites++;
      operation = Promise.resolve().then(() => action(...args));
      operations.add(operation);
      return { ok: true, data: await operation };
    } catch (error) {
      return { ok: false, error: error.message, status: error.status };
    } finally {
      if (write) activeWrites--;
      if (operation) operations.delete(operation);
    }
  });
}
registerWindowChrome(guard);
handle('init', initSession);
handle('choose-directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled) return null;
  chosenDirectories.add(path.resolve(result.filePaths[0]));
  return result.filePaths[0];
});
handle('storage-info', async () => {
  await initSession();
  return localLibrary.info();
});
handle('migrate-storage', async (target) => {
  if (typeof target !== 'string' || !chosenDirectories.has(path.resolve(target)))
    throw new Error('请通过选择文件夹指定位置');
  previewWindow?.close();
  const result = await localLibrary.migrate(target);
  await initSession();
  return result;
});
handle('request', (route, method, body) => request(route, method, body));
handle('choose-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '图片与视频',
        extensions: MEDIA_EXTENSIONS,
      },
    ],
  });
  for (const p of result.filePaths) pendingPaths.add(p);
  return result.filePaths;
});
// Paths submitted by the preload come only from the dropped File objects, never from parsed clipboard text.
handle('register-drops', (paths) => {
  if (!Array.isArray(paths) || paths.length > 500) throw new Error('一次最多添加 500 个文件');
  // Dragging a library image back over this same window is not a new import.
  if (paths.some((p) => typeof p === 'string' && dragExports.owns(p))) return null;
  for (const p of paths) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('文件路径不正确');
    pendingPaths.add(p);
  }
  return paths;
});
handle('choose-import-directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled) return [];
  for (const file of result.filePaths) pendingPaths.add(file);
  return result.filePaths;
});
handle('prepare-import', async (paths, parentId = '') => {
  if (
    !Array.isArray(paths) ||
    paths.length > 500 ||
    paths.some((p) => typeof p !== 'string' || !pendingPaths.has(p))
  )
    throw new Error('请通过文件选择或拖拽添加文件夹');
  const { scanImports } = require('./scan-imports.cjs');
  const result = await scanImports(paths);
  const meta = await request('/api/summary');
  const categories = new Map(
    meta.categories.map((c) => [JSON.stringify([c.parent_id || null, c.name]), c.id]),
  );
  if (parentId && !meta.categories.some((c) => c.id === parentId))
    throw new Error('目标文件夹已不存在，请重新选择');
  for (const file of result.files) {
    let parent = parentId || null;
    for (const name of file.folders) {
      const key = JSON.stringify([parent, name]);
      let id = categories.get(key);
      if (!id) {
        const made = await request('/api/categories', 'POST', { name, parent_id: parent });
        id = made.id;
        categories.set(key, id);
      }
      parent = id;
    }
    file.categories = parent ? [parent] : [];
    pendingPaths.add(file.path);
    delete file.folders;
  }
  return result;
});
handle('upload-file', async (file, categories = []) => {
  if (!pendingPaths.has(file)) throw new Error('请通过文件选择或拖拽添加');
  const stat = await fsp.stat(file);
  if (!stat.isFile()) throw new Error('此项目不是普通文件；文件夹请通过文件夹导入自动扫描');
  if (stat.size > MAX_FILE_BYTES) throw new Error('单个文件超过 2 GB 上限，请使用较小的文件');
  const form = new FormData();
  form.append('name', path.basename(file));
  form.append('categories', JSON.stringify(categories));
  form.append('file', await openAsBlob(file), path.basename(file));
  const response = await fetch(`${baseUrl}/api/assets/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
});
async function importBytes(bytes, name, categories, type = 'application/octet-stream') {
  const form = new FormData();
  form.append('name', name);
  form.append('categories', JSON.stringify(categories));
  form.append('file', new Blob([bytes], { type }), name);
  const response = await fetch(`${baseUrl}/api/assets/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
handle('upload-bytes', async (file, categories = []) => {
  const { LIMIT } = require('./clipboard-image.cjs');
  if (
    !file ||
    typeof file.name !== 'string' ||
    !(file.bytes instanceof Uint8Array) ||
    !file.bytes.byteLength ||
    file.bytes.byteLength > LIMIT
  )
    throw new Error('未能读取拖入文件，或文件超过 64 MB；请另存为本地文件后导入');
  const name = path.basename(file.name);
  return importBytes(file.bytes, name, categories);
});
handle('paste-image', async (categories = []) => {
  const { readClipboardImage } = require('./clipboard-image.cjs');
  const image = await readClipboardImage(clipboard);
  const name = `粘贴图片_${new Date().toISOString().replace(/[:.]/g, '-')}.${image.extension}`;
  return importBytes(image.bytes, name, categories, image.type);
});
function imageForDrag(id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('素材标识不正确');
  const asset = localLibrary.server?.store.getAsset(id);
  if (!asset || asset.kind !== 'image' || asset.deleted_at)
    throw new Error('请选择未删除的图片拖出');
  return asset;
}
handle('prepare-image-drag', async (id) => {
  const asset = imageForDrag(id);
  await dragExports.prepare(asset, objectPath(localLibrary.info().mediaDir, asset));
  return { ready: true };
});
let draggingImage = false;
ipcMain.on('start-image-drag', (event, id) => {
  const sendStatus = (status) => {
    try {
      if (!event.sender.isDestroyed()) event.sender.send('image-drag-status', status);
    } catch {}
  };
  try {
    guard(event);
    if (shuttingDown || localLibrary.busy) throw new Error('正在关闭或迁移素材库，请稍后拖出');
    if (draggingImage) return;
    imageForDrag(id);
  } catch (error) {
    sendStatus({ active: false, error: error.message });
    return;
  }
  draggingImage = true;
  activeWrites++;
  sendStatus({ active: true });
  const operation = (async () => {
    try {
      const asset = imageForDrag(id);
      const location = localLibrary.info();
      const prepared = await dragExports.prepare(asset, objectPath(location.mediaDir, asset));
      imageForDrag(id); // A pending copy must not export an image trashed meanwhile.
      if (event.sender.isDestroyed()) return;
      const preview = await createDragPreview(thumbPath(location.dataDir, asset)).catch(() =>
        createDragPreview(path.join(__dirname, '../ui/assets/logo.png')),
      );
      const icon = nativeImage.createFromBuffer(preview);
      event.sender.startDrag({ file: prepared.file, icon });
      sendStatus({ active: false });
    } catch (error) {
      sendStatus({ active: false, error: error.message || '图片拖出失败，请重试' });
    } finally {
      draggingImage = false;
      activeWrites--;
    }
  })();
  operations.add(operation);
  operation.finally(() => operations.delete(operation));
});
let copyingImage = false;
handle('copy-image', async (id) => {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('素材标识不正确');
  if (copyingImage) throw new Error('正在复制图片，请稍候');
  copyingImage = true;
  try {
    const asset = await request(`/api/assets/${id}`);
    if (asset.kind !== 'image' || asset.deleted_at) throw new Error('请选择未删除的图片复制');
    const response = await fetch(`${baseUrl}/api/assets/${id}/file`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error('无法读取原图，请检查素材库位置');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 128 * 1024 * 1024) throw new Error('图片文件过大，请拖出原图后插入文档');
      chunks.push(chunk);
    }
    const sharp = require('sharp');
    const png = await sharp(Buffer.concat(chunks), { limitInputPixels: 32000000 })
      .rotate()
      .png()
      .toBuffer()
      .catch(() => {
        throw new Error('此图片无法转换为剪贴板图像，或尺寸过大，请拖出原图后插入');
      });
    if (png.length > 64 * 1024 * 1024) throw new Error('剪贴板图片过大，请拖出原图后插入文档');
    await clipboard.write([
      new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) }),
    ]);
    return { copied: true };
  } finally {
    copyingImage = false;
  }
});
let exportingSelection = false,
  lastExportPath = '';
handle('export-selection', async (payload) => {
  if (exportingSelection) throw new Error('正在导出，请稍候');
  if (
    !payload ||
    typeof payload.requestId !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(payload.requestId)
  )
    throw new Error('导出请求无效');
  exportingSelection = true;
  try {
    const assets = collectSelection(localLibrary.server.store, payload.category, payload.ids);
    const folder = localLibrary.server.store.db
      .prepare('SELECT name FROM categories WHERE id=?')
      .get(payload.category);
    const today = new Date();
    const date = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0'),
    ].join('-');
    const name = exportName({ name: `${folder.name}-素材-${date}`, extension: 'zip' });
    const chosen = await dialog.showSaveDialog(mainWindow, {
      title: '导出为文件',
      buttonLabel: '保存',
      defaultPath: path.join(
        lastExportPath ? path.dirname(lastExportPath) : app.getPath('downloads'),
        name,
      ),
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
    });
    if (chosen.canceled || !chosen.filePath) return null;
    const filePath = await exportArchivePath(localLibrary.root, chosen.filePath);
    lastExportPath = filePath;
    let lastProgress = 0,
      lastPhase = '';
    const notifyProgress = (progress) => {
      const now = Date.now();
      if (
        progress.completed !== 0 &&
        progress.completed !== progress.total &&
        progress.phase === lastPhase &&
        now - lastProgress < 80
      )
        return;
      lastProgress = now;
      lastPhase = progress.phase;
      try {
        mainWindow?.webContents.send('selection-export-progress', {
          requestId: payload.requestId,
          ...progress,
        });
      } catch {
        /* The file operation still drains during shutdown. */
      }
    };
    return await exportSelectionZip(assets, localLibrary.info().mediaDir, filePath, notifyProgress);
  } finally {
    exportingSelection = false;
  }
});
handle('open-source', async (url) => {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('仅支持网页地址');
  await shell.openExternal(parsed.href);
});
handle('reveal-asset', async (id) => {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('素材标识不正确');
  const asset = await request(`/api/assets/${id}`);
  if (asset.deleted_at) throw new Error('请先恢复素材');
  const file = objectPath(localLibrary.info().mediaDir, asset);
  await fsp.access(file);
  shell.showItemInFolder(file);
  return { shown: true };
});
handle('preview-window', async (id) => {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('素材标识不正确');
  const asset = await request(`/api/assets/${id}`);
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  const ratio = asset.width && asset.height ? asset.width / asset.height : 1.4;
  const mediaHeight = Math.min(
    620,
    area.height - 130,
    (Math.min(940, area.width - 60) - 24) / ratio,
  );
  const initialWidth = Math.min(
    area.width - 30,
    Math.max(360, Math.round(mediaHeight * ratio + 24)),
  );
  const initialHeight = Math.min(area.height - 30, Math.max(280, Math.round(mediaHeight + 38)));
  if (previewWindow && !previewWindow.isDestroyed()) {
    previewWindow.close();
  }
  previewWindow = new BrowserWindow({
    frame: false,
    width: initialWidth,
    height: initialHeight,
    minWidth: 340,
    minHeight: 260,
    title: '素材参考',
    backgroundColor: '#191919',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  bindWindowChrome(previewWindow);
  previewWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  previewWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  await previewWindow.loadFile(path.join(__dirname, '../ui/index.html'), {
    query: { preview: id },
  });
  previewWindow.setTitle('素材参考 · 素材库');
  previewWindow.on('closed', () => {
    previewWindow = null;
  });
  return true;
});
handle('pin-preview', (pinned) => {
  if (!previewWindow) throw new Error('请先打开参考窗口');
  previewWindow.setAlwaysOnTop(!!pinned);
  return previewWindow.isAlwaysOnTop();
});
handle('close-preview', () => {
  previewWindow?.close();
  return true;
});
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle('asset-media', async (request) => {
      try {
        const url = new URL(request.url);
        const match = /^\/(?:asset\/)?([a-f0-9-]{36})\/(thumb|file)$/.exec(url.pathname);
        if (!match || !token || !baseUrl) return new Response('', { status: 404 });
        const headers = { Authorization: `Bearer ${token}` };
        const range = request.headers.get('range');
        if (range) headers.Range = range;
        const response = await net.fetch(`${baseUrl}/api/assets/${match[1]}/${match[2]}`, {
          headers,
        });
        return response;
      } catch {
        return new Response('', { status: 503 });
      }
    });
    makeWindow();
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
  let closing = false;
  app.on('before-quit', (event) => {
    if (closing) return;
    event.preventDefault();
    if (shuttingDown) return;
    shuttingDown = true;
    // Finish the current import/export/config write before closing SQLite. This
    // also covers quitting while the initial library is still being opened.
    Promise.allSettled([...operations])
      .then(() => localLibrary.waitForMigration())
      .then(() => localLibrary.close())
      .catch(console.error)
      .finally(() => {
        closing = true;
        app.quit();
      });
  });
}
