'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { hashFile } = require('../server/media.cjs');
const { fileKind } = require('../server/media-formats.cjs');
const { exportName } = require('./export-name.cjs');

const RETENTION_MS = 24 * 60 * 60 * 1000;
const SESSION_NAME = /^session-[a-f0-9-]{36}$/;
function fingerprint(file) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return stat.isFile() ? `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.ino}` : null;
  } catch {
    return null;
  }
}

// Native drop targets can move or edit their source file. Always hand them an
// independent copy, never the managed original or a hard link to that original.
class DragExportCache {
  constructor(root) {
    this.root = path.resolve(root);
    this.session = path.join(this.root, `session-${randomUUID()}`);
    this.entries = new Map();
    this.pending = new Map();
    this.initializing = null;
  }
  async init() {
    if (!this.initializing)
      this.initializing = (async () => {
        await fsp.mkdir(this.root, { recursive: true });
        const cutoff = Date.now() - RETENTION_MS;
        for (const entry of await fsp.readdir(this.root, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.isSymbolicLink() || !SESSION_NAME.test(entry.name))
            continue;
          const target = path.resolve(this.root, entry.name);
          // Remove only expired cache sessions within this exact application root.
          if (path.dirname(target) !== this.root || target === this.session) continue;
          const stat = await fsp.lstat(target).catch(() => null);
          if (stat && !stat.isSymbolicLink() && stat.mtimeMs < cutoff)
            await fsp.rm(target, { recursive: true, force: true }).catch(() => {});
        }
        await fsp.mkdir(this.session, { recursive: true });
      })().catch((error) => {
        this.initializing = null;
        throw error;
      });
    return this.initializing;
  }
  key(asset, source) {
    if (
      asset?.kind !== 'image' ||
      asset.deleted_at ||
      !/^[a-f0-9-]{36}$/.test(asset.id) ||
      !/^[a-f0-9]{64}$/.test(asset.hash) ||
      fileKind(asset.extension) !== 'image'
    )
      throw new Error('请选择未删除的图片拖出');
    return JSON.stringify([path.resolve(source), asset.id, asset.hash, exportName(asset)]);
  }
  owns(file) {
    const relative = path.relative(this.session, path.resolve(file));
    return (
      relative !== '' &&
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    );
  }
  async prepare(asset, source) {
    const key = this.key(asset, source);
    const entry = this.entries.get(key);
    if (entry?.fingerprint && fingerprint(entry.file) === entry.fingerprint) {
      await fsp.utimes(this.session, new Date(), new Date()).catch(() => {});
      return entry;
    }
    if (this.pending.has(key)) return this.pending.get(key);
    const task = (async () => {
      await this.init();
      const directory = await fsp.mkdtemp(path.join(this.session, 'image-'));
      const file = path.join(directory, exportName(asset));
      const staging = file + '.part';
      try {
        await fsp.copyFile(source, staging, fs.constants.COPYFILE_EXCL);
        if (
          (await fsp.stat(staging)).size !== asset.size ||
          (await hashFile(staging)) !== asset.hash
        )
          throw new Error('原图校验失败，请检查素材文件');
        await fsp.rename(staging, file);
        const result = { file, fingerprint: fingerprint(file) };
        this.entries.set(key, result);
        await fsp.utimes(this.session, new Date(), new Date()).catch(() => {});
        return result;
      } catch (error) {
        await fsp.rm(staging, { force: true }).catch(() => {});
        await fsp.rmdir(directory).catch(() => {});
        if (error.code === 'ENOENT') throw new Error('原图暂时无法读取，请检查素材库位置');
        if (error.code === 'ENOSPC') throw new Error('临时目录空间不足，无法拖出图片');
        throw error;
      }
    })();
    this.pending.set(key, task);
    try {
      return await task;
    } finally {
      this.pending.delete(key);
    }
  }
}
module.exports = { DragExportCache };
