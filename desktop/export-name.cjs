'use strict';

// Keep native drag files and ZIP entries consistent without coupling their lifecycles.
function exportName(asset) {
  const extension = asset.extension.toLowerCase();
  let name = String(asset.name || '图片').normalize('NFC');
  if (name.toLowerCase().endsWith(`.${extension}`)) name = name.slice(0, -extension.length - 1);
  name =
    Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, ''))
      .slice(0, 100)
      .join('') || '图片';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = '_' + name;
  return `${name}.${extension}`;
}

module.exports = { exportName };
