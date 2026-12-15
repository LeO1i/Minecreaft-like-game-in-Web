const assert = require('node:assert/strict');
const { test } = require('node:test');

global.window = global;
for (const module of ['math', 'world', 'renderer', 'physics']) require('../js/' + module + '.js');
const V = window.VoxelCraft;

test('negative grid coordinates, camera matrices and frustum culling', () => {
  for (const [x, chunk, local] of [[-33, -3, 15], [-17, -2, 15], [-16, -1, 0], [-1, -1, 15], [0, 0, 0], [16, 1, 0]]) {
    assert.equal(V.chunkCoord(x), chunk);
    assert.equal(V.localCoord(x), local);
  }
  const projection = V.perspective(Math.PI / 2, 1, 0.1, 90);
  assert.deepEqual(V.multiply(projection, V.view([0, 0, 0], 0, 0)), projection);
  const planes = V.frustum(V.multiply(projection, V.view([5, 2, 5], Math.PI / 2, 0)));
  assert(V.intersects(planes, [9, 1, 4], [10, 3, 6]));
  assert(!V.intersects(planes, [-5, 1, 4], [-4, 3, 6]));
  assert(!V.intersects(planes, [8, 1, 30], [9, 3, 31]));
});

test('seeded terrain, chunk seams, session edits and safe spawns', () => {
  const world = new V.World('check');
  const left = world.load(-1, 0);
  left.dirty = false;
  const right = world.load(0, 0);
  assert(left.dirty);
  assert.equal(right.data.length, 16 * 48 * 16);
  assert.deepEqual(right.data, new V.World('check').load(0, 0).data);
  assert.notDeepEqual(right.data, new V.World('another seed').load(0, 0).data);
  assert.equal(world.getBlock(-1, 0, 0), 3);
  left.dirty = false;
  assert(world.setBlock(0, 40, 0, 4));
  assert(left.dirty);
  assert.equal(world.getBlock(0, 40, 0), 4);
  assert(world.setBlock(-1, 40, 0, 5));
  world.unload(-1, 0);
  assert.equal(world.getBlock(-1, 40, 0), V.AIR);
  world.load(-1, 0);
  assert.equal(world.getBlock(-1, 40, 0), 5);

  for (let seed = 0; seed < 20; seed++) {
    const generated = new V.World('spawn-' + seed);
    const [x, y, z] = generated.spawn().map(Math.floor);
    assert.equal(generated.getBlock(x, y, z), V.AIR);
    assert.equal(generated.getBlock(x, y + 1, z), V.AIR);
    assert(generated.isSolid(x, y - 1, z));
  }
});

test('mesh winding, solid and water face culling, and Uint16 index bound', () => {
  const world = new V.World('mesh');
  const center = world.load(0, 0);
  const neighbor = world.load(-1, 0);
  center.data.fill(V.AIR);
  neighbor.data.fill(V.AIR);
  world.setBlock(0, 10, 0, 1);
  const { vertices, indices } = V.buildMesh(world, center).opaque[0];
  assert.equal(indices.length, 36);
  const normals = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const point = i => Array.from(vertices.slice(i * 6, i * 6 + 3));
  for (let i = 0; i < indices.length; i += 3) {
    const a = point(indices[i]), b = point(indices[i + 1]), c = point(indices[i + 2]);
    const u = b.map((value, axis) => value - a[axis]);
    const v = c.map((value, axis) => value - a[axis]);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    assert.deepEqual(normal.map(value => value || 0), normals[Math.floor(i / 6)]);
  }
  world.setBlock(-1, 10, 0, 1);
  assert.equal(V.buildMesh(world, center).opaque[0].indices.length, 30);

  center.data.fill(V.AIR);
  world.setBlock(2, 10, 2, V.WATER);
  world.setBlock(3, 10, 2, V.WATER);
  const water = V.buildMesh(world, center);
  assert.equal(water.opaque.length, 0);
  assert.equal(water.water[0].indices.length, 60);

  neighbor.data.fill(V.AIR);
  for (let y = 0; y < V.HEIGHT; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) center.data[(y * 16 + z) * 16 + x] = (x + y + z) % 2;
    }
  }
  const batches = V.buildMesh(world, center).opaque;
  assert(batches.length > 1);
  for (const batch of batches) {
    assert(batch.vertices.length / 6 <= 60000);
    assert(batch.indices instanceof Uint16Array);
    assert(batch.indices.every(i => i < batch.vertices.length / 6));
  }
});

test('water uploads quads in global camera depth order and reuses unchanged buffers', () => {
  const world = new V.World('water');
  const front = world.load(0, 0);
  const back = world.load(0, 1);
  front.data.fill(V.AIR);
  back.data.fill(V.AIR);
  for (const z of [2, 4, 20]) world.setBlock(2, 25, z, V.WATER);
  const sources = [front, back].flatMap(chunk => V.buildMesh(world, chunk).water.map(batch => batch.vertices));

  const uploads = [];
  const gl = {
    ARRAY_BUFFER: 1, ELEMENT_ARRAY_BUFFER: 2, STATIC_DRAW: 3, DYNAMIC_DRAW: 4,
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData(target, data) { uploads.push({ target, data: data.slice() }); }
  };
  const renderer = Object.assign(Object.create(V.Renderer.prototype), {
    gl, waterSources: [], waterFaces: [], waterBuffers: [], waterDirection: null
  });

  function depths(data, axis) {
    const result = [];
    for (let i = 0; i < data.length; i += 24) result.push((data[i + axis] + data[i + 12 + axis]) / 2);
    return result;
  }

  renderer.updateWater(sources, [0, 0, 1]);
  assert.deepEqual(depths(uploads.at(-1).data, 2), [
    21, 20.5, 20.5, 20.5, 20.5, 20,
    5, 4.5, 4.5, 4.5, 4.5, 4,
    3, 2.5, 2.5, 2.5, 2.5, 2
  ]);
  assert.equal(uploads.length, 2);
  renderer.updateWater([...sources], [0, 0, 1]);
  assert.equal(uploads.length, 2);
  renderer.updateWater(sources, [0, 0, -1]);
  assert.equal(uploads.length, 3);
  assert.equal(depths(uploads.at(-1).data, 2)[0], 2);

  const many = new Float32Array(15001 * 24);
  renderer.updateWater([many], [0, 0, -1]);
  assert.deepEqual(renderer.waterBuffers.map(batch => batch.count), [90000, 6]);
  assert(uploads[0].data instanceof Uint16Array);
  assert.equal(uploads[0].data[89999], 59999);

  renderer.updateWater([], [0, 0, -1]);
  assert.equal(renderer.waterFaces.length, 0);
});

test('placement against the player side cannot snap the player up on a physics tick', () => {
  const world = new V.World('placement');
  world.load(0, 0);
  const player = new V.Player([0.70075, 40, 0.5]);
  if (!V.overlapsBlock(player.position, 1, 40, 0)) world.setBlock(1, 40, 0, 3);
  assert.equal(world.getBlock(1, 40, 0), V.AIR);
  player.update(world, new Set(), 1 / 120);
  assert(player.position[1] < 40, 'the player should fall under gravity');
  assert(!V.overlapsBlock([0.7, 40, 0.5], 1, 40, 0), 'exact face contact is allowed');
});

test('DDA skips edge and corner-only hits and gives a stable face normal', () => {
  const field = (...cells) => ({ getBlock: (x, y, z) => (
    cells.some(([bx, by, bz]) => bx === x && by === y && bz === z) ? 3 : V.AIR
  ) });
  const origin = [0.5, 0.5, 0.5], diagonal = Math.SQRT1_2;
  const ray = [diagonal, 0, diagonal];
  assert.equal(V.raycast(field([1, 0, 0], [0, 0, 1]), origin, ray), null);
  const edge = V.raycast(field([1, 0, 0], [1, 0, 1]), origin, ray);
  assert.deepEqual([edge.x, edge.y, edge.z, edge.nx, edge.ny, edge.nz], [1, 0, 1, -1, 0, 0]);
  const nearTie = V.raycast(field([0, 0, 1], [1, 0, 1]), origin, [diagonal, 0, diagonal + 1e-11]);
  assert.deepEqual([nearTie.x, nearTie.z, nearTie.nx], [1, 1, -1]);
  const staggered = V.raycast(field([-2, 4, -3]), [0.3, 4, -0.68], [-diagonal, 0, -diagonal]);
  assert.deepEqual([staggered.x, staggered.y, staggered.z, staggered.nx, staggered.nz], [-2, 4, -3, 0, 1]);
  const component = Math.sqrt(1 / 3);
  const corner = V.raycast(field([0, -1, 0], [-1, -1, -1]), origin, [-component, -component, -component]);
  assert.deepEqual([corner.x, corner.y, corner.z, corner.nx, corner.ny, corner.nz], [-1, -1, -1, 1, 0, 0]);
});

test('raycast reach and normals, floor and wall collisions, and jumping', () => {
  const board = {
    getBlock(x, y) { return y === 0 || x === -2 || (x === 2 && y === 2) ? 3 : V.AIR; },
    isSolid(x, y, z) { return this.getBlock(x, y, z) !== V.AIR; }
  };
  assert.deepEqual(V.raycast(board, [-0.5, 2.5, 0.5], [-1, 0, 0]), {
    x: -2, y: 2, z: 0, nx: 1, ny: 0, nz: 0, blockId: 3, distance: 0.5
  });
  assert.deepEqual(V.raycast(board, [0.5, 2.5, 0.5], [1, 0, 0]), {
    x: 2, y: 2, z: 0, nx: -1, ny: 0, nz: 0, blockId: 3, distance: 1.5
  });
  assert.equal(V.raycast(board, [0.5, 7.5, 0.5], [0, -1, 0]), null);
  assert.equal(V.raycast(board, [0.5, 7, 0.5], [0, -1, 0]).distance, 6);

  const player = new V.Player([-0.5, 5, 0.5]);
  const settle = new Set(), left = new Set(['KeyA']);
  for (let i = 0; i < 240; i++) player.update(board, settle, 1 / 120);
  assert(player.grounded);
  assert(Math.abs(player.position[1] - 1.001) < 1e-6);
  for (let i = 0; i < 240; i++) player.update(board, left, 1 / 120);
  assert(Math.abs(player.position[0] - (-0.699)) < 1e-6);
  assert(V.overlapsBlock(player.position, -1, 1, 0));
  assert(!V.overlapsBlock(player.position, -2, 1, 0));
  player.update(board, new Set(['Space']), 1 / 60);
  assert(player.position[1] > 1.05);
});
