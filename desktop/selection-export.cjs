'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { ZipFile } = require('yazl');
const { exportName } = require('./export-name.cjs');
const { fileKind } = require('../server/media-formats.cjs');
const { objectPath, hashFile } = require('../server/media.cjs');
const uuid = /^[a-f0-9-]{36}$/;

function collectSelection(store, category, selected) {
  if (
    typeof category !== 'string' ||
    !uuid.test(category) ||
    !Array.isArray(selected) ||
    !selected.length ||
    selected.length > 10000 ||
    selected.some((id) => typeof id !== 'string' || !uuid.test(id))
  )
    throw new Error('请在文件夹中选择 1–10000 份素材');
  const ids = [...new Set(selected)];
  return store.tx(() => {
    if (!store.db.prepare('SELECT id FROM categories WHERE id=?').get(category))
      throw new Error('当前文件夹已不存在，请刷新后重试');
    const found = new Map();
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      const rows = store.db
        .prepare(
          `WITH RECURSIVE branch(id) AS (SELECT id FROM categories WHERE id=? UNION SELECT c.id FROM categories c JOIN branch b ON c.parent_id=b.id)
         SELECT a.id,a.hash,a.name,a.original_name,a.extension,a.kind,a.size FROM assets a WHERE a.id IN (${batch.map(() => '?').join(',')}) AND a.deleted_at IS NULL AND EXISTS (SELECT 1 FROM asset_categories ac WHERE ac.asset_id=a.id AND ac.category_id IN (SELECT id FROM branch))`,
        )
        .all(category, ...batch);
      rows.forEach((asset) => found.set(asset.id, asset));
    }
    if (found.size !== ids.length)
      throw new Error('部分所选素材已移出当前文件夹或进入回收站，请重新选择');
    const assets = ids.map((id) => found.get(id));
    if (assets.some((asset) => !/^[a-f0-9]{64}$/.test(asset.hash) || !fileKind(asset.extension)))
      throw new Error('部分素材信息异常，无法导出');
    return assets;
  });
}

async function exportArchivePath(libraryRoot, chosen) {
  if (
    typeof chosen !== 'string' ||
    !path.isAbsolute(chosen) ||
    path.extname(chosen).toLowerCase() !== '.zip'
  )
    throw new Error('请保存为 ZIP（.zip）文件');
  const directory = await fsp.realpath(path.dirname(chosen)),
    root = await fsp.realpath(libraryRoot);
  if (!(await fsp.stat(directory)).isDirectory()) throw new Error('请选择保存文件夹');
  const relative = path.relative(root.toLowerCase(), directory.toLowerCase());
  if (
    !relative ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  )
    throw new Error('请导出到素材库之外的文件夹');
  return path.join(directory, path.basename(chosen));
}

function failureMessage(error) {
  if (error.code === 'ENOENT') return '原文件或保存位置不可访问';
  if (error.code === 'ENOSPC') return '保存位置空间不足';
  if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) return '保存位置不可写';
  if (error.code === 'ENAMETOOLONG') return '保存路径过长';
  if (error.code === 'EXPORT_HASH_MISMATCH') return '原文件内容与入库记录不一致';
  return '文件导出失败';
}

async function exportSelectionZip(assets, mediaDir, filePath, onProgress = () => {}) {
  const occupied = new Set(),
    nextSuffix = new Map(),
    prepared = [];
  const report = {
    filePath,
    total: assets.length,
    exported: 0,
    files: [],
    failed: [],
    saved: false,
  };
  const progress = (completed, phase) =>
    onProgress({
      completed,
      phase,
      total: assets.length,
      exported: report.exported,
      failed: report.failed.length,
    });
  progress(0, 'preparing');
  for (const asset of assets) {
    const name = exportName(asset),
      parsed = path.parse(name),
      key = name.toLowerCase();
    try {
      const source = objectPath(mediaDir, asset),
        stat = await fsp.stat(source);
      if (!stat.isFile() || (await hashFile(source)) !== asset.hash)
        throw Object.assign(new Error('hash mismatch'), { code: 'EXPORT_HASH_MISMATCH' });
      let candidate;
      let suffix = nextSuffix.get(key) || 0;
      for (;;) {
        candidate = suffix ? `${parsed.name} (${suffix})${parsed.ext}` : name;
        suffix++;
        if (occupied.has(candidate.toLowerCase())) continue;
        occupied.add(candidate.toLowerCase());
        nextSuffix.set(key, suffix);
        break;
      }
      prepared.push({ asset, source, name: candidate, stat });
    } catch (error) {
      report.failed.push({ id: asset.id, name, message: failureMessage(error) });
    }
    progress(prepared.length + report.failed.length, 'preparing');
  }
  if (!prepared.length) return report;

  const temporary = path.join(path.dirname(filePath), `.asset-export-${randomUUID()}.part`);
  const archive = new ZipFile(),
    active = new Set();
  const output = fs.createWriteStream(temporary, { flags: 'wx' });
  let created = false;
  output.once('open', () => {
    created = true;
  });
  archive.on('error', (error) => archive.outputStream.destroy(error));
  const written = pipeline(archive.outputStream, output);
  written.catch(() => {});
  progress(report.failed.length, 'packing');
  try {
    for (const entry of prepared) {
      archive.addReadStreamLazy(
        entry.name,
        { size: entry.stat.size, mtime: entry.stat.mtime, compress: false },
        (callback) => {
          const source = fs.createReadStream(entry.source),
            hash = createHash('sha256');
          const verified = new Transform({
            transform(chunk, _encoding, next) {
              hash.update(chunk);
              next(null, chunk);
            },
            flush(next) {
              if (hash.digest('hex') !== entry.asset.hash)
                return next(
                  Object.assign(new Error('原文件在导出期间发生变化，请重试'), {
                    code: 'EXPORT_HASH_MISMATCH',
                  }),
                );
              report.exported++;
              report.files.push({ id: entry.asset.id, name: entry.name });
              progress(report.exported + report.failed.length, 'packing');
              next();
            },
          });
          active.add(source);
          active.add(verified);
          source.once('close', () => active.delete(source));
          verified.once('close', () => active.delete(verified));
          source.on('error', (error) => verified.destroy(error));
          verified.on('error', (error) => archive.emit('error', error));
          source.pipe(verified);
          callback(null, verified);
        },
      );
    }
    archive.end();
    await written;
    // Publish only a complete archive, leaving an existing destination intact on failure.
    await fsp.rename(temporary, filePath);
    report.saved = true;
  } catch (error) {
    archive.outputStream.destroy();
    for (const stream of active) stream.destroy();
    output.destroy();
    await written.catch(() => {});
    if (created) await fsp.unlink(temporary).catch(() => {});
    throw new Error(`${failureMessage(error)}，压缩包未保存，请重试`);
  }
  return report;
}

module.exports = { collectSelection, exportArchivePath, exportSelectionZip };
