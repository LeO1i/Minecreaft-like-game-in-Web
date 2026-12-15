const assert = require('node:assert/strict');
const { test } = require('node:test');

global.window = global;
for (const module of ['math', 'world', 'renderer', 'physics', 'storage']) require('../js/' + module + '.js');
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

test('world edit serialization, storage round-trip, sanitization and game state transitions', () => {
  const store = new Map();
  const mockBackend = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  const storage = new V.GameStorage(mockBackend);
  assert(storage.isAvailable());

  const world = new V.World('save-test');
  world.load(0, 0);
  world.load(-1, 0);
  assert(world.setBlock(0, 35, 0, 3));
  assert(world.setBlock(-1, 36, 0, 4));
  assert.equal(world.editCount(), 2);

  const player = new V.Player([2.5, 30.001, -1.5]);
  player.yaw = 1.25;
  player.pitch = -0.3;

  const state = new V.GameState({ seed: 'save-test', selected: 4 });
  const events = [];
  state.subscribe(current => events.push([current.phase, current.dirty]));
  assert.equal(state.phase, V.PHASES.MENU);
  state.setPhase(V.PHASES.PLAYING);
  assert.equal(state.played, true);
  state.tick(2.5);
  state.setSelected(6);
  assert.equal(state.dirty, true);

  const saved = storage.save(state.snapshot(world, player));
  assert.equal(saved.ok, true);
  state.markSaved(saved.savedAt);
  assert.equal(state.dirty, false);
  assert.equal(storage.getLastSeed(), 'save-test');
  assert(events.length >= 3);

  const loaded = storage.load('save-test');
  assert(loaded);
  assert.equal(loaded.seed, 'save-test');
  assert.equal(loaded.selected, 6);
  assert.deepEqual(loaded.player, { position: [2.5, 30.001, -1.5], yaw: 1.25, pitch: -0.3 });

  const restoredWorld = new V.World('save-test');
  const importedCount = restoredWorld.importEdits(loaded.edits);
  assert.equal(importedCount, 2);
  restoredWorld.load(0, 0);
  restoredWorld.load(-1, 0);
  assert.equal(restoredWorld.getBlock(0, 35, 0), 3);
  assert.equal(restoredWorld.getBlock(-1, 36, 0), 4);

  // Per-seed isolation
  assert.equal(storage.load('other-seed'), null);

  // Sanitization rejects corrupt JSON and invalid entries
  mockBackend.setItem('voxelcraft.world.v1:corrupt', '{not-json');
  assert.equal(storage.load('corrupt'), null);
  mockBackend.setItem('voxelcraft.world.v1:partial', JSON.stringify({
    version: V.STORAGE_VERSION,
    seed: 'partial',
    selected: 99,
    player: { position: [NaN, 10, 0], yaw: 0, pitch: 0 },
    edits: {
      'bad-key': [[0, 1]],
      '0,0': [[-1, 1], [10, 999], [16, 2]]
    }
  }));
  const sanitized = storage.load('partial');
  assert(sanitized);
  assert.equal(sanitized.selected, 1);
  assert.equal(sanitized.player, null);
  assert.deepEqual(sanitized.edits, { '0,0': [[16, 2]] });

  // Reset & clear
  restoredWorld.resetEdits();
  assert.equal(restoredWorld.editCount(), 0);
  assert.equal(storage.clear('save-test'), true);
  assert.equal(storage.load('save-test'), null);

  // Graceful quota & unavailable handling
  const quotaStorage = new V.GameStorage({
    getItem: () => null,
    setItem: () => { const err = new Error('full'); err.name = 'QuotaExceededError'; throw err; },
    removeItem: () => {}
  });
  assert.equal(quotaStorage.save(state.snapshot(world, player)).reason, 'quota');
  const offlineStorage = new V.GameStorage(null);
  assert.equal(offlineStorage.isAvailable(), false);
  assert.equal(offlineStorage.save(state.snapshot(world, player)).reason, 'unavailable');
});

test('huge saved positions are dropped while preserving other world progress', () => {
  const snapshot = {
    version: V.STORAGE_VERSION,
    seed: 'coordinates',
    selected: 3,
    player: { yaw: 0, pitch: 0 }
  };
  const storage = new V.GameStorage({ getItem: () => JSON.stringify(snapshot) });
  for (const position of [[1e20, 55, 0], [0, 55, -1e20]]) {
    snapshot.player.position = position;
    const loaded = storage.load('coordinates');
    assert.equal(loaded.player, null);
    assert.equal(loaded.selected, 3);
  }
  snapshot.player.position = [1e6, 55, -1e6];
  assert.deepEqual(storage.load('coordinates').player.position, snapshot.player.position);
});

test('storage rejects a snapshot filed under a different seed', () => {
  const snapshot = { version: V.STORAGE_VERSION, seed: 'B' };
  const storage = new V.GameStorage({
    getItem: key => key === 'voxelcraft.world.v1:A' ? JSON.stringify(snapshot) : null
  });
  assert.equal(storage.load('A'), null);
  snapshot.seed = ' A ';
  assert.equal(storage.load('A').seed, 'A');
  delete snapshot.seed;
  assert.equal(storage.load('A').seed, 'A');
});

test('importing edits refreshes loaded terrain and invalidates neighboring meshes', () => {
  const world = new V.World('import-test');
  const center = world.load(0, 0);
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([x, z]) => world.load(x, z));
  const distant = world.load(2, 2);
  const original = center.data.slice();
  const mesh = {};
  center.mesh = mesh;
  assert(world.setBlock(0, 47, 0, 3));

  const replacementIndex = 47 * V.CHUNK_SIZE * V.CHUNK_SIZE + 1;
  assert.equal(world.importEdits({ '0,0': [[replacementIndex, 4]] }), 1);
  assert.equal(world.getBlock(0, 47, 0), V.AIR);
  assert.equal(world.getBlock(1, 47, 0), 4);
  for (const chunk of world.chunks.values()) chunk.dirty = false;

  assert.equal(world.importEdits({}), 0);
  assert.equal(world.editCount(), 0);
  assert.equal(world.chunkAt(0, 0), center);
  assert.deepEqual(center.data, original);
  assert.equal(center.mesh, mesh);
  assert(center.dirty);
  assert(neighbors.every(chunk => chunk.dirty));
  assert.equal(distant.dirty, false);
});

test('storage clear reports when the backend cannot remove a saved world', () => {
  const raw = JSON.stringify({ version: V.STORAGE_VERSION, seed: 'saved' });
  const storage = new V.GameStorage({
    getItem: () => raw,
    removeItem: () => { throw new Error('Read-only storage'); }
  });
  assert.equal(storage.clear('saved'), false);
  assert.equal(storage.load('saved').seed, 'saved');
});
