'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { createDragPreview, WIDTH } = require('../desktop/drag-preview.cjs');

test('drag preview uses the caption width, rounded transparent corners and an undistorted photo', async () => {
  for (const [width, height] of [
    [1440, 960],
    [900, 1500],
    [80, 60],
  ]) {
    const source = await sharp({ create: { width, height, channels: 3, background: '#92765c' } })
      .png()
      .toBuffer();
    const preview = await createDragPreview(source);
    const { data, info } = await sharp(preview).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, WIDTH);
    assert(info.height <= 144);
    assert.equal(info.channels, 4);
    assert.equal(data[3], 0, 'top-left corner is transparent');
    assert.equal(data[(info.width - 1) * 4 + 3], 0, 'top-right corner is transparent');
    const center = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
    assert.equal(data[center + 3], 255);
    assert.deepEqual([...data.subarray(center, center + 3)], [0x92, 0x76, 0x5c]);
    const scale = Math.min(1, 138 / width, 132 / height);
    assert(
      Math.abs(info.height - 12 - Math.round(height * scale)) <= 1,
      'photo keeps its aspect ratio',
    );
  }
});
