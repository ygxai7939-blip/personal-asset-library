'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = async (channel, ...args) => {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) {
    const error = new Error(result.error);
    error.status = result.status;
    throw error;
  }
  return result.data;
};
contextBridge.exposeInMainWorld('library', {
  windowState: () => call('window-state'),
  windowControl: (action) => call('window-control', action),
  onWindowState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('window-state-changed', listener);
    return () => ipcRenderer.removeListener('window-state-changed', listener);
  },
  init: () => call('init'),
  storageInfo: () => call('storage-info'),
  migrateStorage: (target) => call('migrate-storage', target),
  chooseDirectory: () => call('choose-directory'),
  request: (route, method, body) => call('request', route, method, body),
  chooseFiles: () => call('choose-files'),
  chooseImportDirectory: () => call('choose-import-directory'),
  prepareImport: (paths, parent) => call('prepare-import', paths, parent),
  dropped: async (files) => {
    const paths = Array.from(files).map((file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    });
    const registered = await call('register-drops', paths.filter(Boolean));
    if (registered === null) return null;
    return paths;
  },
  uploadBytes: (file, categories) => call('upload-bytes', file, categories),
  uploadFile: (file, categories) => call('upload-file', file, categories),
  pasteImage: (categories) => call('paste-image', categories),
  copyImage: (id) => call('copy-image', id),
  exportSelection: (payload) => call('export-selection', payload),
  onSelectionExportProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('selection-export-progress', listener);
    return () => ipcRenderer.removeListener('selection-export-progress', listener);
  },
  prepareImageDrag: (id) => call('prepare-image-drag', id),
  startImageDrag: (id) => ipcRenderer.send('start-image-drag', id),
  onImageDragStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('image-drag-status', listener);
    return () => ipcRenderer.removeListener('image-drag-status', listener);
  },
  revealAsset: (id) => call('reveal-asset', id),
  openSource: (url) => call('open-source', url),
  previewWindow: (id) => call('preview-window', id),
  pinPreview: (pinned) => call('pin-preview', pinned),
  closePreview: () => call('close-preview'),
});
