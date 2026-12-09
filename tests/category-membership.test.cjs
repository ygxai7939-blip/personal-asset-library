'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { LocalLibrary } = require('../desktop/local-library.cjs');

test('category edits retain untouched memberships and commit additions/removals atomically', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.category-membership-'));
  const library = new LocalLibrary(
    path.join(root, 'config', 'desktop.json'),
    path.join(root, 'library'),
  );
  const request = async (route, method = 'GET', body, expected = 200) => {
    const response = await fetch(library.server.url + route, {
      method,
      headers: {
        Authorization: `Bearer ${library.server.personalSession.token}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  try {
    await library.init();
    const parent = (await request('/api/categories', 'POST', { name: '项目' })).id;
    const common = (await request('/api/categories', 'POST', { name: '原归属', parent_id: parent }))
      .id;
    const partial = (await request('/api/categories', 'POST', { name: '部分共有' })).id;
    const target = (await request('/api/categories', 'POST', { name: '目标分类' })).id;
    for (let i = 0; i < 3; i++) {
      const form = new FormData();
      const bytes = await sharp({
        create: {
          width: 120,
          height: 80,
          channels: 3,
          background: ['#987f65', '#788a7b', '#8c7b90'][i],
        },
      })
        .png()
        .toBuffer();
      form.append('file', new Blob([bytes], { type: 'image/png' }), `图片${i}.png`);
      const response = await fetch(library.server.url + '/api/assets/import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${library.server.personalSession.token}` },
        body: form,
      });
      assert.equal(response.status, 200, await response.text());
    }
    const [first, second, untouched] = (await request('/api/assets')).items.map((item) => item.id);
    const categories = async (id) =>
      (await request(`/api/assets/${id}`)).categories.map((c) => c.id).sort();
    const original = library.server.store.getAsset(first);
    await request('/api/assets/batch', 'POST', {
      ids: [first, second, untouched],
      categories: [common],
      tags: ['保留标签'],
      rating: 4,
    });
    await request('/api/assets/batch', 'POST', { ids: [first, untouched], categories: [partial] });
    const summary = await request('/api/assets/categories/summary', 'POST', {
      ids: [first, second, first],
    });
    assert.equal(summary.total, 2, 'duplicate selections do not inflate membership counts');
    assert.deepEqual(Object.fromEntries(summary.counts.map((c) => [c.id, c.count])), {
      [common]: 2,
      [partial]: 1,
    });
    assert(
      !summary.counts.some((c) => c.id === parent),
      'ancestor aggregation is not a direct membership',
    );
    await request('/api/assets/batch', 'POST', {
      ids: [first, second],
      categories: [target],
      remove_categories: [common],
    });
    assert.deepEqual(await categories(first), [partial, target].sort());
    assert.deepEqual(await categories(second), [target]);
    assert.deepEqual(await categories(untouched), [common, partial].sort());
    await request(
      '/api/assets/batch',
      'POST',
      { ids: [first, second], categories: [common, 'missing-folder'], remove_categories: [target] },
      400,
    );
    assert.deepEqual(
      await categories(second),
      [target],
      'failed additions roll back and retain removals',
    );
    await request(
      '/api/assets/batch',
      'POST',
      { ids: [first, second], categories: [target], remove_categories: [target] },
      400,
    );
    await request('/api/assets/batch', 'POST', {
      ids: [first, second],
      remove_categories: [partial],
    });
    assert.deepEqual(await categories(first), [target]);
    await request('/api/assets/batch', 'POST', { ids: [second], remove_categories: [target] });
    assert.deepEqual(await categories(second), [], 'removing the final category is supported');
    await request('/api/assets/trash', 'POST', { ids: [untouched] });
    await request('/api/assets/categories/summary', 'POST', { ids: [first, untouched] }, 404);
    await request(
      '/api/assets/batch',
      'POST',
      { ids: [first, untouched], remove_categories: [target] },
      404,
    );
    const retained = await request(`/api/assets/${first}`);
    assert.deepEqual(
      retained.categories.map((c) => c.id),
      [target],
      'stale selected IDs abort the entire batch',
    );
    assert.equal(retained.hash, original.hash);
    assert.equal(retained.rating, 4);
    assert.deepEqual(
      retained.tags.map((t) => t.name),
      ['保留标签'],
    );
    assert.equal((await request('/api/summary')).categories.length, 4, 'folder definitions remain');
    const child = (
      await request('/api/categories', 'POST', { name: '子文件夹', parent_id: parent })
    ).id;
    await request('/api/assets/batch', 'POST', {
      ids: [first, second],
      categories: [common, child],
    });
    await request('/api/assets/relocate', 'POST', {
      ids: [first, second],
      mode: 'move',
      source: parent,
      target,
    });
    assert.deepEqual(await categories(first), [target]);
    assert.deepEqual(await categories(second), [target]);
    await request('/api/assets/batch', 'POST', { ids: [first], categories: [child, partial] });
    await request('/api/assets/relocate', 'POST', {
      ids: [first],
      mode: 'move',
      source: parent,
      target: child,
    });
    assert.deepEqual(
      await categories(first),
      [child, partial, target].sort(),
      'target inside source branch is retained and unrelated memberships survive',
    );
    await request(
      '/api/assets/relocate',
      'POST',
      { ids: [first], mode: 'move', source: parent, target: 'missing-folder' },
      400,
    );
    await request(
      '/api/assets/relocate',
      'POST',
      { ids: [first], mode: 'move', source: '', target },
      400,
    );
    await request(
      '/api/assets/relocate',
      'POST',
      { ids: [first, untouched], mode: 'move', source: parent, target },
      404,
    );
    assert.deepEqual(
      await categories(first),
      [child, partial, target].sort(),
      'invalid destination or stale selection leaves the source intact',
    );
    await request('/api/assets/relocate', 'POST', {
      ids: [first],
      mode: 'move',
      source: null,
      target: partial,
    });
    assert.deepEqual(
      await categories(first),
      [partial],
      'all-assets move explicitly replaces all memberships',
    );
    assert.deepEqual(await categories(second), [target]);
    await request('/api/assets/batch', 'POST', { ids: [first], categories: [child] });
    await request('/api/assets/relocate', 'POST', { ids: [first], mode: 'remove', source: parent });
    assert.deepEqual(
      await categories(first),
      [partial],
      'remove from aggregate folder removes child memberships only',
    );
    await request(
      '/api/assets/relocate',
      'POST',
      { ids: [first], mode: 'remove', source: null },
      400,
    );
  } finally {
    await library.close();
    assert.equal(path.dirname(root), __dirname);
    await fs.rm(root, { recursive: true, force: true });
  }
});
