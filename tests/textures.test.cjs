const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = fs.readFileSync(path.join(__dirname, '../js/textures.js'), 'utf8');
function setup(globals = {}) {
  const window = globals.window || { VoxelCraft: {} };
  vm.runInNewContext(script, { window, setTimeout, clearTimeout, ...globals });
  return window.VoxelCraft.Textures;
}
const textures = setup();
const range = (start, count) => Array.from({ length: count }, (_, i) => start + i);

test('all bundled images have PNG signatures and valid tile dimensions', () => {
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
  assert.equal(paths.size, 92);
});

test('file: publishes a readable atlas from exact embedded PNGs, including overlays', async () => {
  const window = { location: { protocol: 'file:' }, VoxelCraft: { textureCdnBase: 'https://cdn.example/' } };
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(html, /src="js\/texture-bundle.js"><\/script>\s*<script defer src="js\/textures.js"/);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/texture-bundle.js'), 'utf8'), { window });
  const bundle = window.VoxelCraft.BUNDLED_TEXTURES;
  const root = path.join(__dirname, '..', textures.LOCAL_BASE);
  for (const dir of ['block', 'item']) {
    for (const name of fs.readdirSync(path.join(root, dir)).filter(n => n.endsWith('.png'))) {
      const file = `${dir}/${name}`;
      assert.equal(bundle[file], 'data:image/png;base64,' + fs.readFileSync(path.join(root, file), 'base64'), file);
    }
  }
  const requests = [];
  class Image {
    set src(url) { requests.push(url); this.tainted = !url.startsWith('data:image/png;base64,'); this.onload(); }
  }
  const document = { createElement() {
    const canvas = { getContext: () => ({
      clearRect() {}, putImageData() {},
      drawImage(source) { canvas.tainted ||= source.tainted; canvas.drawn = true; },
      getImageData() {
        if (canvas.tainted) throw new DOMException('Local file', 'SecurityError');
        return { data: new Uint8ClampedArray(4) };
      }
    }) };
    return canvas;
  } };
  const api = setup({ window, Image, document }), atlas = document.createElement('canvas');
  const expected = Object.values(api.TILE_SOURCES).flatMap(s => [s.path, s.overlay].filter(Boolean));
  for (const file of expected) assert.ok(bundle[file], file);
  const result = await api.loadOfficialAtlas(atlas);
  assert.deepEqual(requests.sort(), expected.map(file => bundle[file]).sort());
  assert.equal(result.loaded, result.total);
  assert.ok(atlas.drawn);
  atlas.getContext('2d').getImageData(0, 0, 1, 1);

  // Hosted files that fail CORS or are missing must use the same readable bytes.
  window.location.protocol = 'https:';
  window.VoxelCraft.textureCdnBase = '';
  requests.length = 0;
  const modes = [];
  class MissingFiles extends Image {
    set src(url) {
      if (url.startsWith(api.LOCAL_BASE)) {
        modes.push(this.crossOrigin);
        return this.onerror();
      }
      super.src = url;
    }
  }
  const hosted = setup({ window, Image: MissingFiles, document });
  assert.equal((await hosted.loadOfficialAtlas(atlas)).failed, 0);
  assert.deepEqual(modes, Array(expected.length).fill('anonymous'));
  assert.deepEqual(requests.sort(), expected.map(file => bundle[file]).sort());
});

test('every item definition resolves to its bundled inventory texture', () => {
  const window = {};
  for (const file of ['math', 'world', 'items']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, `../js/${file}.js`), 'utf8'), { window });
  }
  const game = window.VoxelCraft;
  for (const { id, key, isBlock } of Object.values(game.ITEM_DEFS)) {
    const tile = textures.getTileForItem(id);
    assert.equal(textures.ITEM_TILE_BY_ID[id], tile, key);
    if (isBlock) assert.equal(tile, game.blocks[id].top, key);
    const source = textures.TILE_SOURCES[tile];
    assert.ok(source && fs.existsSync(path.join(__dirname, '..', textures.LOCAL_BASE, source.path)), key);
    if (tile >= 98 || (tile >= 29 && tile <= 32)) {
      const name = key.toLowerCase().replace(/^gold_/, 'golden_');
      assert.equal(source.path, `${isBlock ? 'block' : 'item'}/${name}.png`);
      const png = fs.readFileSync(path.join(__dirname, '..', textures.LOCAL_BASE, source.path));
      assert.equal(png[25], 6, `${key} must be RGBA`);
    }
  }
});

test('block faces and inventory IDs occupy distinct slots below the mob palette', () => {
  const ids = [...range(100, 9), ...range(120, 9), ...range(140, 16), ...range(109, 4), ...range(156, 20)];
  const tiles = [...range(0, 33), ...ids.map(textures.getTileForItem)];
  assert.deepEqual(tiles, [...range(0, 33), ...range(64, 58)]);
  assert.deepEqual(Object.keys(textures.TILE_SOURCES).map(Number), tiles);
  assert.equal(new Set(tiles).size, tiles.length);
  assert.ok(tiles.every(tile => tile >= 0 && tile < 240));
  assert.deepEqual(range(1, 23).map(textures.getTileForItem), [0, 2, 3, ...range(5, 18), 23, 26]);
});

test('loading without Image requires no canvas or DOM', async () => {
  const result = await textures.loadOfficialAtlas(null);
  assert.deepEqual({ ...result }, { loaded: 0, failed: 0, total: 91 });
});

test('procedural atlas paints all block and item slots before images load', () => {
  const tiles = new Set();
  const ctx = { fillRect(x,y,w,h) {
    assert.ok(x % 16 + w <= 16 && y % 16 + h <= 16);
    tiles.add(Math.floor(y/16)*16 + Math.floor(x/16));
  } };
  const window = { VoxelCraft: {} };
  const document = { createElement: () => ({ getContext: () => ctx }) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/renderer.js'),'utf8'), { window, document });
  window.VoxelCraft.createAtlas();
  assert.deepEqual([...tiles].filter(i=>i<240), [...range(0,33), ...range(64,58)]);
});

test('stalled CDN requests fall back to local images after four seconds', async () => {
  const requests = [];
  class Image {
    set src(url) {
      requests.push(url);
      if (url.startsWith('assets/')) this.onerror();
    }
  }
  const canvas = { getContext: () => ({}) };
  const api = setup({ Image, document: { createElement: () => canvas },
    window: { VoxelCraft: { textureCdnBase: 'https://textures.example/' } },
    setTimeout(fn, ms) { assert.equal(ms,4000); queueMicrotask(fn); return 1; } });
  assert.equal((await api.loadOfficialAtlas(canvas)).failed,91);
  assert.equal(requests.length,184);
  assert.deepEqual(requests.slice(92),requests.slice(0,92).map(url=>url.replace(api.CDN_BASE,api.LOCAL_BASE)));
});

test('browser loading retries missing images, preserves failed slots and crops both fluids', async () => {
  const requests = [], crops = [], draws = [], updates = [], colors = [];
  class Image {
    set src(url) {
      requests.push([url, this.crossOrigin]);
      if (url.endsWith('/coal.png') || url === 'https://cdn.example/item/apple.png') this.onerror();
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
  const api = setup({ Image, document, window: { VoxelCraft: { textureCdnBase: 'https://cdn.example/' } } });
  const result = await api.loadOfficialAtlas(canvas, (...args) => updates.push(args));
  assert.deepEqual({ ...result }, { loaded: 90, failed: 1, total: 91 });
  assert.deepEqual(updates, [[90, 91]]);
  assert.ok(requests.every(([url, mode]) => mode === (url.startsWith(api.CDN_BASE) ? 'anonymous' : undefined)));
  assert.equal(requests.length, 94);
  assert.deepEqual(requests.map(([url]) => url).filter(url => url.endsWith('/apple.png')),
    ['https://cdn.example/item/apple.png', 'assets/textures/item/apple.png']);
  assert.deepEqual(crops, Array(2).fill([0, 0, 16, 16, 0, 0, 16, 16]));
  assert.equal(draws.filter(([x, y]) => x === 16 && y === 0).length, 2);
  assert.ok(!draws.some(([x, y]) => x === 16 && y === 64));
  assert.deepEqual(colors.sort(), [[121, 192, 90, 75], [121, 192, 90, 75], [63, 118, 228, 75], [89, 169, 60, 75]].sort());
});

for (const blocked of [false, true]) {
  test(`file URLs leave crossOrigin unset and ${blocked ? 'protect WebGL from tainted tiles' : 'publish readable tiles'}`, async () => {
    const modes = [], fills = [], published = [];
    class Image {
      set src(url) { modes.push(this.crossOrigin); this.onload(); }
    }
    const document = { createElement() {
      const ctx = {
        clearRect() {}, drawImage() {}, putImageData() {},
        getImageData() {
          if (blocked) throw new DOMException('Local file', 'SecurityError');
          return { data: new Uint8ClampedArray(4) };
        },
        save() {}, restore() {},
        fillRect() { fills.push([this.globalCompositeOperation, this.fillStyle]); }
      };
      return { getContext: () => ctx };
    } };
    const api = setup({ window: { location: { protocol: 'file:' } }, Image, document });
    const result = await api.loadOfficialAtlas({ width: 256, height: 256, getContext: () => ({
      clearRect() { published.push('clear'); }, drawImage() { published.push('draw'); }
    }) });
    assert.deepEqual(modes, Array(92).fill(undefined));
    assert.deepEqual(fills.sort(), blocked ? ['#3f76e4', '#59a93c', '#79c05a', '#79c05a'].map(t => ['source-atop', t]) : []);
    assert.deepEqual(published, blocked ? [] : ['clear', 'draw']);
    assert.equal(result.loaded, blocked ? 0 : 91);
  });
}
