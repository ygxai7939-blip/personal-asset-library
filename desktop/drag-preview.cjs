'use strict';
const sharp = require('sharp');

// Electron 44's DragFileItems uses Chromium's LabelButton drag image, capped at
// 150px wide. A 96px icon leaves space for a hard-coded full-path label. Filling
// that width with the preview leaves no label area; inner padding keeps the
// photo clear of the native edge. Recheck this when changing Electron versions.
// https://github.com/electron/electron/blob/v44.12.0/shell/browser/ui/drag_util_views.cc
// https://github.com/chromium/chromium/blob/main/ui/views/button_drag_utils.cc
const WIDTH = 150;
const PADDING = 6;
const MAX_PHOTO_HEIGHT = 132;

async function createDragPreview(source) {
  const { data, info } = await sharp(source)
    .rotate()
    .resize(WIDTH - PADDING * 2, MAX_PHOTO_HEIGHT, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .png()
    .toBuffer({ resolveWithObject: true });
  const height = info.height + PADDING * 2;
  const imageMask = Buffer.from(
    `<svg width="${info.width}" height="${info.height}"><rect width="100%" height="100%" rx="10" fill="white"/></svg>`,
  );
  const rounded = await sharp(data)
    .composite([{ input: imageMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const background = Buffer.from(
    `<svg width="${WIDTH}" height="${height}"><rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${height - 1}" rx="14" fill="#303030" fill-opacity=".94" stroke="white" stroke-opacity=".12"/></svg>`,
  );
  return sharp({ create: { width: WIDTH, height, channels: 4, background: '#00000000' } })
    .composite([
      { input: background },
      { input: rounded, left: Math.floor((WIDTH - info.width) / 2), top: PADDING },
    ])
    .png()
    .toBuffer();
}

module.exports = { createDragPreview, WIDTH };
