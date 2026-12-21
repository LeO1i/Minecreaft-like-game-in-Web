const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = fs.readFileSync(path.join(__dirname, '../js/textures.js'), 'utf8');
function setup(globals = {}) {
  const window = globals.window || { VoxelCraft: {} };
  vm.runInNewContext(script, { window, ...globals });
  return window.VoxelCraft.Textures;
}
const textures = setup();
const range = (start, count) => Array.from({ length: count }, (_, i) => start + i);

test('all 64 local images have PNG signatures and valid tile dimensions', () => {
  const paths = new Set();
  for (const { path: file, overlay, cropFrame } of Object.values(textures.TILE_SOURCES)) {
    for (const name of [file, overlay].filter(Boolean)) {
      paths.add(name);
      const png = fs.readFileSync(path.join(__dirname, '..', textures.LOCAL_BASE, name));
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name);
      assert.equal(png.readUInt32BE(16), 16, name);
      const height = png.readUInt32BE(20);
      assert.ok(height === 16 || (cropFrame && height > 16 && height % 16 === 0), name);
    }
  }
  assert.equal(paths.size, 64);
});

test('block faces and inventory IDs occupy distinct slots below the mob palette', () => {
  const ids = [...range(100, 9), ...range(120, 9), ...range(140, 16)];
  const tiles = [...range(0, 29), ...ids.map(textures.getTileForItem)];
  assert.deepEqual(tiles, [...range(0, 29), ...range(64, 34)]);
  assert.deepEqual(Object.keys(textures.TILE_SOURCES).map(Number), tiles);
  assert.equal(new Set(tiles).size, tiles.length);
  assert.ok(tiles.every(tile => tile >= 0 && tile < 240));
  assert.deepEqual(range(1, 23).map(textures.getTileForItem), [0, 2, 3, ...range(5, 18), 23, 26]);
});

test('loading without Image requires no canvas or DOM', async () => {
  const result = await textures.loadOfficialAtlas(null);
  assert.deepEqual({ ...result }, { loaded: 0, failed: 0, total: 63 });
});

test('browser loading retries missing images, preserves failed slots and crops both fluids', async () => {
  const requests = [], crops = [], draws = [], updates = [], colors = [];
  class Image {
    set src(url) {
      requests.push([url, this.crossOrigin]);
      if (url.endsWith('/coal.png') || url === 'assets/textures/item/apple.png') this.onerror();
      else this.onload();
    }
  }
  const brush = {
    clearRect() {},
    drawImage(img, ...args) { if (args.length === 8) crops.push(args); },
    getImageData() { return { data: new Uint8ClampedArray([255, 255, 255, 75]) }; },
    putImageData({ data }) { colors.push([...data]); }
  };
  const document = { createElement: () => ({ getContext: () => brush }) };
  const canvas = { getContext: () => ({ clearRect() {}, drawImage(_, x, y) { draws.push([x, y]); } }) };
  const api = setup({ Image, document, window: { VoxelCraft: { textureCdnBase: '/backup/' } } });
  const result = await api.loadOfficialAtlas(canvas, (...args) => updates.push(args));
  assert.deepEqual({ ...result }, { loaded: 62, failed: 1, total: 63 });
  assert.deepEqual(updates, [[62, 63]]);
  assert.ok(requests.every(([, mode]) => mode === 'anonymous'));
  assert.equal(requests.length, 66);
  assert.deepEqual(requests.map(([url]) => url).filter(url => url.endsWith('/apple.png')),
    ['assets/textures/item/apple.png', '/backup/item/apple.png']);
  assert.deepEqual(crops, Array(2).fill([0, 0, 16, 16, 0, 0, 16, 16]));
  assert.equal(draws.filter(([x, y]) => x === 16 && y === 0).length, 2);
  assert.ok(!draws.some(([x, y]) => x === 16 && y === 64));
  assert.deepEqual(colors.sort(), [[121, 192, 90, 75], [121, 192, 90, 75], [63, 118, 228, 75], [89, 169, 60, 75]].sort());
});
