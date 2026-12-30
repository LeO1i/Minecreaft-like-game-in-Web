const test = require('node:test');
const assert = require('node:assert/strict');
const payload = require('../assets/models/creatures.json');
const { creatures } = payload;
const species = ['cow', 'pig', 'chicken', 'sheep', 'zombie', 'skeleton', 'spider',
  'creeper', 'blaze', 'ghast', 'zombified_piglin', 'enderman', 'ender_dragon'];

global.window = global;
require('../js/models.js');
const models = window.VoxelCraft.CreatureModels;
test.beforeEach(() => models.setModels(payload));

function render(name, entity = {}, opts = {}, spec = {}) {
  const vertices = [];
  assert.equal(models.buildEntityVertices({ species: name, x: 0, y: 0, z: 0, ...entity },
    { height: 1, ...spec }, { vertices, colorToTile: () => 7, ...opts }), true);
  return vertices;
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} should be close to ${expected}`);
}

test('Blender export contains all species with colored, shaded quads', () => {
  assert.match(payload.generator, /^Blender 5\.3\.1\b/);
  for (const name of species) {
    assert.ok(creatures[name]?.length, name);
    for (const part of creatures[name]) {
      assert.match(part.color, /^#[0-9a-f]{6}$/i);
      assert.ok(part.quads.length, part.name);
      for (const quad of part.quads) {
        assert.ok(Number.isFinite(quad.s));
        assert.equal(quad.v.length, 4);
        for (const point of quad.v) {
          assert.equal(point.length, 3);
          assert.ok(point.every(Number.isFinite));
        }
      }
    }
  }
});

test('wrapped and direct maps replace the registry; missing models leave the buffer alone', () => {
  assert.deepEqual(models.listSpecies(), Object.keys(creatures));
  models.setModels({ cow: creatures.cow });
  assert.deepEqual(models.listSpecies(), ['cow']);
  assert.equal(models.get('cow'), creatures.cow);
  assert.equal(models.get('constructor'), null);
  assert.equal(models.get('pig'), null);
  const vertices = [42];
  assert.equal(models.buildEntityVertices({ species: 'pig' }, {}, { vertices }), false);
  assert.deepEqual(vertices, [42]);
});

test('load uses default and custom URLs and installs the fetched map', async t => {
  t.after(() => { global.fetch = original; });
  const original = global.fetch;
  const urls = [];
  global.fetch = async url => {
    urls.push(url);
    return { ok: true, json: async () => payload };
  };
  models.setModels({});
  assert.equal(await models.load(), creatures);
  assert.equal(models.get('ghast'), creatures.ghast);
  assert.equal(await models.load('custom.json'), creatures);
  assert.deepEqual(urls, ['assets/models/creatures.json', 'custom.json']);
});

test('missing fetch, network, HTTP, parse and schema errors preserve loaded models', async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  for (const fetch of [undefined, async () => { throw Error('offline'); },
    async () => ({ ok: false, json: async () => payload }),
    async () => ({ json: async () => JSON.parse('{') }),
    ...[creatures, null, { creatures: [] }, { creatures: { pig: {} } }].map(value =>
      async () => ({ json: async () => value }))]) {
    global.fetch = fetch;
    assert.equal(await models.load(), null);
    assert.equal(models.get('pig'), creatures.pig);
  }
});

test('all species emit 24 finite floats per quad with palette UVs and original shading', () => {
  for (const name of species) {
    const colors = [];
    const vertices = render(name, { moving: true, walk: 1 }, {
      time: 0.6, atlasSize: 128, colorToTile: color => colors.push(color)
    });
    assert.ok(vertices.every(Number.isFinite), name);
    assert.deepEqual(colors, creatures[name].map(part => part.color));
    let offset = 0;
    creatures[name].forEach((part, index) => {
      for (const quad of part.quads) {
        for (let i = 0; i < 4; i++, offset += 6) {
          assert.deepEqual(vertices.slice(offset + 3, offset + 6),
            [(index + 1.5) / 128, 1 - 0.5 / 128, quad.s]);
        }
      }
    });
    assert.equal(vertices.length, offset);
    assert.equal(vertices.length % 24, 0);
  }
});

test('scale and quarter-turn yaw precede world translation', () => {
  const [x, y, z] = creatures.cow[0].quads[0].v[0];
  const v = render('cow', { x: 2, y: -3, z: 5, yaw: Math.PI / 2 }, {}, { height: 3 });
  near(v[0], 2 - z * 3);
  near(v[1], -3 + y * 3);
  near(v[2], 5 + x * 3);
});

const time = 0.37;
for (const [name, anim, axes, angle] of [
  ['blaze', 'orbit', [0, 2], phase => time * 2.4 + phase],
  ['blaze', 'orbit_rev', [0, 2], phase => -time * 1.9 + phase],
  ['ghast', 'tentacle', [1, 2], phase => Math.sin(time * 3.2 + phase) * 0.28],
  ['ender_dragon', 'tail', [0, 2], phase => Math.sin(time * 3 + phase) * 0.18],
  ['ender_dragon', 'wing_l', [0, 1], () => Math.sin(time * 5.5) * 0.48],
  ['ender_dragon', 'wing_r', [0, 1], () => -Math.sin(time * 5.5) * 0.48],
  ['cow', 'limb_l', [1, 2], () => 0.55],
  ['cow', 'limb_r', [1, 2], () => -0.55]
]) {
  test(`${name} ${anim} rotates around its exported pivot`, () => {
    const part = creatures[name].filter(p => p.anim === anim).at(-1);
    models.setModels({ [name]: [part] });
    const pose = { moving: true, walk: Math.PI / 2 };
    const before = render(name, { moving: true, walk: 0 });
    assert.deepEqual(render(name, { walk: pose.walk }), before);
    const after = render(name, pose, { time });
    assert.notDeepEqual(after, before);
    const [a, b] = axes, fixed = 3 - a - b;
    const point = part.quads[0].v[0], pivot = part.pivot;
    const dx = point[a] - pivot[a], dy = point[b] - pivot[b];
    const radius = Math.hypot(dx, dy);
    const theta = Math.atan2(dy, dx) + angle(part.phase);
    near(after[a], pivot[a] + radius * Math.cos(theta));
    near(after[b], pivot[b] + radius * Math.sin(theta));
    near(after[fixed], point[fixed]);
  });
}

test('Blaze bob adds a vertical offset', () => {
  const part = creatures.blaze.find(p => p.anim === 'bob');
  models.setModels({ blaze: [part] });
  const v = render('blaze', {}, { time });
  near(v[1], part.quads[0].v[0][1] + Math.sin(time * 3 + part.phase) * 0.04);
});

test('creeper fuse scales the model and pulses white over damage flash', () => {
  const spec = { fuseTime: 2 };
  const base = render('creeper');
  const damage = render('creeper', { flash: 1 });
  const pulse = render('creeper', { flash: 1, fuse: 0.1 }, {}, spec);
  const between = render('creeper', { fuse: 0.3 }, {}, spec);
  for (let i = 0; i < base.length; i += 6) {
    assert.equal(damage[i + 3], 4.5 / 256);
    assert.equal(pulse[i + 3], 1.5 / 256);
    assert.equal(between[i + 3], 7.5 / 256);
    for (let j = i; j < i + 3; j++) near(pulse[j], base[j] * 1.005);
  }
});

test('Blender export includes all 25 3D tool, weapon and bucket models with valid quads', () => {
  models.setModels(payload);
  const expectedTools = [
    ...['WOOD', 'STONE', 'IRON', 'GOLD', 'DIAMOND'].flatMap(t =>
      ['PICKAXE', 'AXE', 'SHOVEL', 'SWORD'].map(c => `${t}_${c}`)),
    'BOW', 'FLINT_AND_STEEL', 'BUCKET', 'WATER_BUCKET', 'LAVA_BUCKET'
  ];
  assert.deepEqual(models.listTools().sort(), expectedTools.sort());
  for (const key of expectedTools) {
    const verts = [];
    const ok = models.buildToolVertices(key, (...v) => verts.push(...v), { colorToTile: () => 5, atlasSize: 256 });
    assert.equal(ok, true, key);
    assert.ok(verts.length > 0 && verts.length % 24 === 0, key);
    assert.ok(verts.every(Number.isFinite), key);
  }
  assert.equal(models.buildToolVertices('MISSING_TOOL', () => {}, { colorToTile: () => 5 }), false);
});
