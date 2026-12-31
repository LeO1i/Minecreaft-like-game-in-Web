const assert = require('node:assert/strict');
const { test } = require('node:test');

global.window = global;
for (const module of ['math','world','items','crafting','combat','hunger','drops','weather','textures','renderer','physics']) require('../js/'+module+'.js');
const initSqlJs = require('../vendor/sql-wasm.js');
for (const module of ['entities','storage','worker-client','audio','chunk-streamer','hud','input']) require('../js/' + module + '.js');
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
  assert.deepEqual([V.MIN_Y,V.MAX_Y,V.HEIGHT,V.WATER_LEVEL],[-64,319,384,62]);
  assert.equal(right.data.length, 16 * 384 * 16);
  assert.deepEqual(right.data, new V.World('check').load(0, 0).data);
  assert.notDeepEqual(right.data, new V.World('another seed').load(0, 0).data);
  assert.equal(world.getBlock(-1, V.MIN_Y, 0), V.BEDROCK);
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

test('world bounds, mesh coordinates, DDA and drops cover deep mines and tall builds',()=>{
  const world=new V.World('bounds'), c=world.load(0,0);
  assert.equal(V.worldIndex(0,-64,0),0);
  assert.equal(V.worldIndex(15,319,15),c.data.length-1);
  assert(!world.setBlock(0,-64,0,V.AIR));
  for (const y of [-65,320]) {
    assert(!world.setBlock(0,y,0,V.DIRT));
    assert.equal(world.getBlock(0,y,0),V.AIR);
    assert.equal(world.getFluidLevel(0,y,0),0);
    assert.equal(world.isSolid(0,y,0),false);
  }
  c.data.fill(0);
  const drops=new V.DropManager(world);
  for (const y of [-58,300]) {
    assert(world.setBlock(2,y,3,V.GLOWSTONE));
    assert.equal(c.data[V.worldIndex(2,y,3)],V.GLOWSTONE);
    assert.equal(V.raycast(world,[2.5,y+3,3.5],[0,-1,0]).y,y);
    drops.spawn(V.STONE,1,2.5,y+1.5,3.5,{vx:0,vy:0,vz:0});
  }
  const mesh=V.buildMesh(world,c).opaque[0];
  assert.deepEqual(new Set(mesh.vertices.filter((_,i)=>i%6===1)),new Set([-58,-57,300,301]));
  drops.update(null,1);
  assert.equal(drops.drops.length,2);
  assert.equal(new V.DropManager(world,drops.exportDrops()).drops.length,2);
});

test('camera follows facing, clears corners, passes liquids and leaves interaction rays at the eye',()=>{
  const w=flat(),p=new V.Player([5.95,1,5.5]);p.pitch=0;
  assert.deepEqual(V.CAMERA_MODES,['first','third-back','third-front']);
  assert.deepEqual(V.computeCamera(w,p),{mode:'first',eye:p.eye(),yaw:0,pitch:0,distance:0});
  w.setBlock(5,2,6,V.WATER);w.setBlock(5,2,7,V.LAVA);w.setBlock(5,2,3,V.STONE);
  const target=p.target(w);
  assert.equal(p.cycleCameraMode(),'third-back');
  assert.deepEqual(V.computeCamera(w,p).eye,[5.95,2.62,9.5]);
  w.setBlock(6,2,8,V.STONE);
  assert.equal(V.raycastSolid(w,p.eye(),[0,0,1],4),null);
  assert.equal(V.computeCamera(w,p).distance,2.5-.18);
  w.setBlock(5,2,8,V.STONE);
  assert.equal(V.raycastSolid(w,p.eye(),[0,0,1],4).distance,2.5);
  p.cycleCameraMode();
  assert.deepEqual(p.target(w),target);
  assert.equal(V.computeCamera(w,p).distance,1.5-.18);
  p.pitch=.3;
  const front=V.computeCamera(w,p);
  assert.equal(front.yaw,Math.PI);assert.equal(front.pitch,-.3);
  p.respawn({spawn:()=>[1,1,1]});assert.equal(p.cameraMode,'third-front');
  assert.equal(p.cycleCameraMode(),'first');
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
  world.load(0, 0).data.fill(V.AIR);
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
  assert(world.setBlock(0, 300, 0, 3));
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
  assert.deepEqual(loaded.player, { position: [2.5, 30.001, -1.5], yaw: 1.25, pitch: -0.3, hp:20, ...V.Hunger.createState() });

  const restoredWorld = new V.World('save-test');
  const importedCount = restoredWorld.importEdits(loaded.edits);
  assert.equal(importedCount, 2);
  restoredWorld.load(0, 0);
  restoredWorld.load(-1, 0);
  assert.equal(restoredWorld.getBlock(0, 300, 0), 3);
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
  assert(world.setBlock(0, V.MAX_Y, 0, 3));

  const replacementIndex = V.worldIndex(1,V.MAX_Y,0);
  assert.equal(world.importEdits({ '0,0': [[replacementIndex, 4]] }), 1);
  assert.equal(world.getBlock(0, V.MAX_Y, 0), V.AIR);
  assert.equal(world.getBlock(1, V.MAX_Y, 0), 4);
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

function flat() {
  const w=new V.World('flat');
  const c=w.load(0,0);
  c.data.fill(V.AIR);
  const y0=-V.MIN_Y*256;
  c.data.fill(V.GRASS,y0,y0+256);
  return w;
}

test('sand and gravel delay, accelerate and land through ordinary voxel edits',()=>{
  for (const id of [V.SAND,V.GRAVEL]) {
    const w=flat(), events=[], patches=[];
    const hooks={onFall:(...args)=>events.push(['fall',...args]),onLand:(...args)=>events.push(['land',...args])};
    w.onChunkMutated=(cx,cz,i,block)=>patches.push([i,block]);
    w.setBlock(3,8,4,id);
    for (const dt of [0,-1,Infinity,NaN,V.GRAVITY_DELAY/2]) w.tickGravity(dt,hooks);
    w.scheduleGravity(3,8,4);
    assert.equal(w.getBlock(3,8,4),id);
    w.tickGravity(V.GRAVITY_DELAY/2,hooks);
    assert.equal(w.getBlock(3,8,4),V.AIR);
    const [fb]=w.fallingBlocks;
    assert(fb.y<8 && fb.y>7 && fb.vy<0);
    const {y,vy}=fb;
    w.tickGravity(.05,hooks);
    assert(fb.y<y && fb.vy<vy);
    w.tickGravity(1,hooks);
    assert.equal(w.fallingBlocks.length,0);
    assert.equal(w.getBlock(3,1,4),id);
    assert.deepEqual(events,[['fall',3,8,4,id],['land',3,1,4,id]]);
    assert.deepEqual(patches.slice(1),[[V.worldIndex(3,8,4),V.AIR],[V.worldIndex(3,1,4),id]]);
  }
});

test('mining support cascades a mixed pillar one block per delay',()=>{
  const w=flat(), pillar=[V.GRAVEL,V.SAND,V.GRAVEL], falls=[], lands=[];
  const hooks={onFall:(x,y)=>falls.push(y),onLand:(x,y)=>lands.push(y)};
  w.setBlock(4,1,4,V.STONE);
  pillar.forEach((id,i)=>w.setBlock(4,i+2,4,id));
  w.setBlock(4,1,4,V.AIR);
  for (let i=1;i<=3;i++) {
    w.tickGravity(V.GRAVITY_DELAY,hooks);
    assert.equal(falls.length,i);
  }
  for (let i=0;i<60;i++) w.tickGravity(1/60,hooks);
  assert.deepEqual(falls,[2,3,4]);
  assert.deepEqual(lands,[1,2,3]);
  assert.deepEqual([1,2,3,4].map(y=>w.getBlock(4,y,4)),[...pillar,V.AIR]);
});

test('sand falls through water and lava and clears the displaced fluid level',()=>{
  for (const liquid of [V.WATER,V.LAVA]) {
    const w=flat();
    for (let y=1;y<=4;y++) w.setBlock(2,y,2,liquid,2);
    w.setBlock(2,5,2,V.SAND);
    w.tickGravity(.45);
    assert(w.fallingBlocks[0].y<4);
    w.tickGravity(.5);
    assert.equal(w.getBlock(2,1,2),V.SAND);
    assert.equal(w.getFluidLevel(2,1,2),0);
    assert.equal(w.getBlock(2,2,2),liquid);
  }
});

test('ordinary blocks stay suspended and loading terrain does not trigger gravity',()=>{
  const w=new V.World('overhang'), data=new Uint8Array(V.HEIGHT*256);
  data[V.worldIndex(1,8,1)]=V.SAND;
  w.attachChunk(0,0,data);
  const ids=[V.STONE,V.DIRT,V.GRASS,V.WOOD];
  ids.forEach((id,x)=>{
    w.setBlock(x,4,2,V.STONE);
    w.setBlock(x,5,2,id);
    w.setBlock(x,4,2,V.AIR);
  });
  w.tickGravity(1);
  assert.equal(w.getBlock(1,8,1),V.SAND);
  assert.deepEqual(ids.map((_,x)=>w.getBlock(x,5,2)),ids);
  assert.equal(w.fallingBlocks.length,0);
});

test('long frames respect thin floors; obstructions force a higher landing or item drop',()=>{
  const w=flat(), drops=[];
  w.setBlock(4,300,4,V.SAND);
  w.tickGravity(2);
  assert.equal(w.fallingBlocks[0].vy,-V.FALLING_MAX_SPEED);
  w.tickGravity(15);
  assert.equal(w.getBlock(4,1,4),V.SAND);
  for (const x of [5,6]) {
    w.setBlock(x,10,4,V.GRAVEL);
    w.tickGravity(V.GRAVITY_DELAY);
    for (let y=9;y<=x+5;y++) w.setBlock(x,y,4,V.STONE);
    w.tickGravity(.05,{onDrop:(...args)=>drops.push(args)});
  }
  assert.equal(w.getBlock(5,11,4),V.GRAVEL);
  assert.equal(w.getBlock(6,11,4),V.STONE);
  assert.deepEqual(drops,[[V.GRAVEL,6.5,10.5,4.5]]);
  assert.equal(w.fallingBlocks.length,0);
});

test('mid-fall saves settle a column without changing live edits, animation or loaded chunks',()=>{
  const w=new V.World('gravity');
  w.setBlock(-1,280,3,V.STONE);
  w.setBlock(-1,281,3,V.WATER,2);
  w.setBlock(-1,290,3,V.SAND);
  w.setBlock(-1,291,3,V.GRAVEL);
  w.tickGravity(V.GRAVITY_DELAY);
  w.tickGravity(V.GRAVITY_DELAY);
  const before=structuredClone(w.fallingBlocks), edits=structuredClone(w.edits);
  assert.equal(before.length,2);
  const saved=w.exportEdits(), copy=new V.World('gravity');
  copy.importEdits(saved);
  copy.load(-1,0);
  assert.deepEqual([281,282,290,291].map(y=>copy.getBlock(-1,y,3)),[V.SAND,V.GRAVEL,V.AIR,V.AIR]);
  assert.equal(w.getBlock(-1,281,3),V.WATER);
  w.unload(-1,0);
  assert.equal(w.gravityQueue.size,0);
  w.tickGravity(40);
  assert.deepEqual(w.exportEdits(),saved);
  assert.equal(w.chunks.size,0);
  assert.deepEqual(w.fallingBlocks,before);
  assert.deepEqual(w.edits,edits);
  w.load(-1,0);
  for (let i=0;i<90;i++) w.tickGravity(1/60);
  assert.equal(w.getBlock(-1,282,3),V.GRAVEL);
});

test('gravity retries at capacity and reset clears pending and active falls',()=>{
  const w=flat();
  for (let i=0;i<256;i++) w.setBlock(i%16,2,i>>4,V.SAND);
  w.setBlock(1,6,1,V.GRAVEL);
  w.tickGravity(V.GRAVITY_DELAY);
  assert.equal(w.fallingBlocks.length,V.MAX_FALLING_BLOCKS);
  assert.equal(w.getBlock(1,6,1),V.GRAVEL);
  w.tickGravity(.5);
  w.tickGravity(V.GRAVITY_DELAY);
  assert.deepEqual(w.fallingBlocks.map(f=>f.blockId),[V.GRAVEL]);
  w.resetEdits();
  assert.equal(w.fallingBlocks.length,0);
  assert.equal(w.gravityQueue.size,0);
  assert.equal(w.nextFallingId,1);
});

test('falling cubes match isolated voxel geometry and draw once before translucent water',()=>{
  const w=flat(), fallingBlocks=[V.SAND,V.GRAVEL].map((blockId,i)=>({blockId,x:2+i*3,y:7.25,z:3}));
  const vertices=V.buildFallingBlockVertices([...fallingBlocks,{blockId:999}]);
  assert.equal(vertices.length,288);
  const c=w.chunkAt(0,0);
  c.data.fill(V.AIR);
  for (const {blockId,x,z} of fallingBlocks) w.setBlock(x,7,z,blockId);
  const expected=V.buildMesh(w,c).opaque[0].vertices;
  for (let i=1;i<expected.length;i+=6) expected[i]+=.25;
  assert.deepEqual(new Float32Array(vertices),expected);
  const calls=[], gl=new Proxy({},{get:()=>()=>{}});
  const renderer=Object.assign(Object.create(V.Renderer.prototype),{gl,canvas:{clientWidth:800,clientHeight:600},
    uniforms:{},attributes:[],waterFaces:[],drawAnimals:()=>calls.push('animals'),drawDynamic:v=>calls.push(v),
    updateWater:()=>calls.push('water')});
  for (const extras of [{},{fallingBlocks:[]},{fallingBlocks}]) renderer.draw(w,[2,2,2],0,0,null,0,[],extras);
  assert.deepEqual(calls,['animals','water','animals','water','animals',vertices,'water']);
});

test('camera clears low ceilings and walls at the reach limit',()=>{
  const w=flat(), p=new V.Player([5.5,1,5]);
  p.pitch=0;
  assert.deepEqual(V.computeCamera(w,p,'unknown'),V.computeCamera(w,p,'first'));
  w.setBlock(5,2,9,V.STONE);
  assert.equal(V.computeCamera(w,p,'third-back',4).distance,4-.18);
  p.position[2]=5.5;
  w.setBlock(5,3,5,V.STONE);
  p.pitch=-1.3;
  const camera=V.computeCamera(w,p,'third-back');
  assert(camera.eye[1]<3 && camera.distance>=0 && camera.distance<.2);
});

test('swimming straight up costs exhaustion while floating is free',()=>{
  const w=flat();
  for (let y=1;y<=10;y++) w.setBlock(5,y,5,V.WATER);
  for (const active of [false,true]) {
    const p=new V.Player([5.5,3,5.5]), keys=new Set(active?['Space']:[]);
    for (let i=0;i<120;i++) p.step(w,keys);
    assert(Math.abs(p.hunger.exhaustion-(active ? .05 : 0))<1e-9);
  }
});

test('lethal sunlight stops a zombie before knockback and lava damage',()=>{
  const w=flat(), m=new V.EntityManager(w), e=m.spawn('zombie',5.5,1,5.5);
  w.setBlock(5,1,5,V.LAVA);
  Object.assign(e,{hp:1,fireTimer:1,fireTick:.98,burn:.48,vx:3});
  m.step(e,.05);
  assert.deepEqual([e.hp,e.x,e.y,e.z,e.burn],[0,5.5,1,5.5,.48]);
});

test('v1 local and SQLite edits retain world height across migration and reopen',async()=>{
  const seed='old', local=memoryLocal(), id=V.CRAFTING_TABLE;
  const check=s=>{
    assert.equal(s.version,2);
    assert.deepEqual(s.edits,{'0,0':[[82*256,id]]});
    const w=new V.World(seed);
    w.importEdits(s.edits); w.load(0,0);
    assert.equal(w.getBlock(0,18,0),id);
    assert.notEqual(w.getBlock(0,-46,0),id);
  };
  local.backend.setItem('voxelcraft.world.v1:old',JSON.stringify({version:1,seed,savedAt:1,
    edits:{'0,0':[[18*256,id],[48*256,id],[-1,id]]}}));
  const migrated=local.load(seed);
  check(migrated);
  assert(local.save(migrated).ok);
  check(new V.GameStorage(local.backend).load(seed));

  const SQL=await initSqlJs(), db=new SQL.Database(), fallback=new V.GameStorage(null);
  new V.SqliteStorage(db,undefined,fallback);
  db.run(`UPDATE meta SET value='1' WHERE key='schema_version';
    INSERT INTO worlds(seed,saved_at,play_seconds,selected_slot,hotbar_json) VALUES ('old',1,0,1,'[]');
    INSERT INTO block_edits VALUES ('old','0,0',4608,22,0);`);
  const backend=indexedBackend(db.export());
  check(new V.SqliteStorage(db,undefined,fallback).load(seed));
  const open=()=>V.SqliteStorage.connect(SQL,backend,fallback);
  const store=await open();
  check(store.load(seed));
  assert.equal(store.rows('SELECT value FROM meta WHERE key=?','schema_version')[0][0],'2');
  check((await open()).load(seed));
});

test('real SQLite serializes writes, migrates legacy data and isolates seeds',async()=>{
  const SQL=await initSqlJs(), data=new Map();
  const legacy=new V.GameStorage({getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)});
  legacy.save({seed:'old',selected:3,edits:{'1,1':[[400,3]]}});
  let active=0;
  const writes=[];
  const store=new V.SqliteStorage(new SQL.Database(),async bytes=>{
    assert.equal(++active,1);
    await new Promise(resolve=>setImmediate(resolve));
    writes.push(bytes); active--;
  },legacy);
  assert.equal(store.load('old').selected,3);
  const world=flat(), player=new V.Player([3,1,3]);
  // Exercise every registered species independently of the live hostile spawn cap.
  const animals={entities:Object.keys(V.species).map((species,i)=>({
    id:i+1,species,x:2,y:1,z:2,hp:V.species[species].hp,yaw:0
  }))};
  world.setBlock(1,1,1,V.LAVA,2);
  const state=new V.GameState({seed:'new',selected:9,dragonDefeated:true});
  state.hotbar[8]=V.GLOWSTONE;
  for (const hp of [17,13]) {
    player.hp=hp;
    const s=state.snapshot(world,player,animals);
    s.hotbar[0]=200;
    s.entities=[...s.entities,{species:'wolf',id:7,x:1,y:1,z:1,hp:1,yaw:0}];
    s.edits['1,0']=[[300,V.LAVA,6],[401,100]];
    assert((await store.save(s)).ok);
  }
  await store.pending;
  assert.equal(writes.length,3);
  const restored=new V.SqliteStorage(new SQL.Database(writes.at(-1)),undefined,legacy);
  assert.equal(restored.getLastSeed(),'new');
  const saved=restored.load('new');
  assert.equal(saved.dragonDefeated,true);
  assert.equal(saved.player.hp,13);
  assert.equal(saved.selected,9);
  assert.deepEqual(saved.hotbar,[1,2,3,9,10,4,12,7,21]);
  assert.deepEqual(saved.edits,world.exportEdits());
  assert.deepEqual(saved.entities.map(e=>e.species),Object.keys(V.species));
  assert.deepEqual(restored.load('old').edits,{'1,1':[[400,3]]});
  assert(await restored.clear('old'));
  assert.equal(restored.load('old'),null);
  assert.equal(restored.load('new').entities.length,Object.keys(V.species).length);
  assert(await restored.clear('new'));
  for (const table of ['worlds','world_entities','block_edits']) assert.deepEqual(restored.db.exec('SELECT * FROM '+table),[]);
});

test('seeded terrain includes all ores, tapered bedrock, beaches, snow and deep lava pools',()=>{
  assert.equal(V.blocks.length,41);
  const w=new V.World('mining'), seen=new Set();
  const layers=[0,0,0,0,0];
  let deep=0;
  for (let cx=-5;cx<6;cx++) for (let cz=-3;cz<4;cz++) {
    w.load(cx,cz).data.forEach((id,i)=>{
      const y=V.indexY(i);
      if (id===V.BEDROCK) layers[y-V.MIN_Y]++;
      if (id===V.LAVA && y<88) { assert(y>=-59 && y<=-54); deep++; }
      seen.add(id);
    });
  }
  assert(deep>0);
  assert.equal(layers.length,5);
  assert.equal(layers[0],77*256);
  layers.forEach((n,i)=>assert(Math.abs(n/layers[0]-(1-i/5))<.02));
  for (const id of [1,6,7,8,13,14,15,16,17,19,20,24,25,26,27]) assert(seen.has(id),V.blocks[id].name);
  w.setBlock(2,45,2,V.BEDROCK);
  assert(!w.setBlock(2,45,2,V.AIR));
});

for (const [id,period,max] of [[V.WATER,.2,7],[V.LAVA,.65,3]]) {
  test(`${V.blocks[id].name} falls, spreads, saves levels and drains`,()=>{
    const w=flat();
    w.setBlock(7,3,7,id);
    w.tickFluids(period-.01);
    assert.equal(w.getBlock(7,2,7),V.AIR);
    w.tickFluids(.01);
    assert.equal(w.getFluidLevel(7,2,7),8);
    assert.equal(w.getBlock(8,3,7),V.AIR);
    w.tickFluids(10);
    assert.equal(w.getFluidLevel(7+max,1,7),max);
    assert.equal(w.getBlock(8+max,1,7),V.AIR);
    const copy=new V.World('copy'); copy.importEdits(w.exportEdits()); copy.load(0,0);
    assert.equal(copy.getFluidLevel(7+max,1,7),max);
    w.setBlock(7,3,7,V.AIR);
    w.tickFluids(20);
    assert(!w.chunkAt(0,0).data.includes(id));
    assert(w.queues.every(q=>!q.cells.size));
  });
}

test('infinite water and three contact products',()=>{
  const w=flat();
  w.setBlock(4,1,5,V.WATER); w.setBlock(6,1,5,V.WATER);
  w.tickFluids(.2);
  assert.equal(w.getBlock(5,1,5),V.WATER);
  assert.equal(w.getFluidLevel(5,1,5),0);
  for (const [level,expected] of [[0,V.OBSIDIAN],[1,V.COBBLESTONE]]) {
    w.setBlock(5,1,6,V.LAVA,level); w.tickFluids(.2);
    assert.equal(w.getBlock(5,1,6),expected);
  }
  w.setBlock(5,3,5,V.LAVA); w.tickFluids(1.4);
  assert.equal(w.getBlock(5,1,5),V.STONE);
});

test('liquid mesh height and glass face culling',()=>{
  const w=flat(), c=w.chunkAt(0,0); c.data.fill(0);
  w.setBlock(1,4,1,V.WATER,6);
  const v=V.buildMesh(w,c).water[0].vertices;
  const top=Math.max(...v.filter((_,i)=>i%6===1));
  assert(top>4 && top<4.5);
  w.setBlock(1,5,1,V.WATER);
  assert.equal(w.fluidHeight(1,4,1),1);
  w.setBlock(1,4,1,V.GLASS); w.setBlock(1,5,1,V.GLASS); w.setBlock(2,4,1,V.GLOWSTONE);
  const mesh=V.buildMesh(w,c);
  assert.equal(mesh.water[0].indices.length,54);
  assert.equal(mesh.opaque[0].indices.length,36);
  assert(mesh.opaque[0].vertices.every((n,i)=>i%6!==5 || n===1));
});

test('a landed lava column spreads horizontally into water',()=>{
  const w=flat();
  w.setBlock(6,2,5,V.LAVA);
  w.setBlock(6,1,5,V.LAVA,8);
  w.setBlock(5,1,5,V.WATER);
  w.tickFluids(.65);
  assert.equal(w.getBlock(5,1,5),V.COBBLESTONE);
});

test('spawn distances are inclusive 3D spheres measured at the center of the feet',()=>{
  const w=flat();
  assert(Object.isFrozen(V.SPAWN_RULES));
  for (const type of ['cow','zombie']) {
    const allowed=(dx,dy,dz)=>V.canSpawnAt(w,type,5,1,5,[5.5+dx,1+dy,5.5+dz],
      {timeOfDay:type==='cow'?1:.2});
    assert(!allowed(23.9,0,0));
    assert(!allowed(12,12,16));
    assert(allowed(0,24,0));
    assert(allowed(24,0,0));
    assert(allowed(12,12,17));
    assert(allowed(0,0,44));
    assert(!allowed(0,1,44));
  }
  assert(!V.canSpawnAt(w,'constructor',5,1,5));
  assert(!V.canSpawnAt(w,'cow',16,1,5));
  assert(!V.canSpawnAt(w,'cow',5,V.MIN_Y,5));
  w.setBlock(5,V.MAX_Y-2,5,V.GRASS);
  assert(!V.canSpawnAt(w,'cow',5,V.MAX_Y-1,5));
  assert(V.canSpawnAt(w,'pig',5,V.MAX_Y-1,5));
});

test('open sky, daylight and storm intensity govern surface and shaded spawns',()=>{
  const w=flat(),allowed=(type,weather)=>V.canSpawnAt(w,type,5,1,5,null,weather);
  assert(allowed('cow',{timeOfDay:.5}));
  assert(!allowed('cow',{timeOfDay:.2}));
  assert(!allowed('zombie'));
  for (const type of ['clear','rain']) assert(!allowed('zombie',{type,timeOfDay:1,intensity:1}));
  assert(!allowed('zombie',{type:'thunder',intensity:.5}));
  assert(allowed('zombie',{type:'thunder',intensity:.8}));
  assert(allowed('zombie',{timeOfDay:.2}));
  w.setBlock(5,4,5,V.LEAVES);
  assert(!allowed('cow'));
  assert(allowed('zombie'));
});

test('hostile block light cutoff uses Manhattan distance across loaded chunk borders',()=>{
  const w=flat(),allowed=()=>V.canSpawnAt(w,'skeleton',14,1,5);
  w.load(1,0).data.fill(V.AIR);
  w.setBlock(14,5,5,V.STONE);
  assert(allowed());
  for (const source of [V.GLOWSTONE,V.LAVA]) {
    w.setBlock(17,3,7,source); // 3 + 2 + 2
    assert(!allowed());
    w.setBlock(17,3,7,V.AIR);
    w.setBlock(17,3,8,source);
    assert(allowed());
    w.setBlock(17,3,8,V.AIR);
  }
});

test('spawn floors must support mobs and only grass supports animals',()=>{
  const w=flat(),allowed=type=>V.canSpawnAt(w,type,5,1,5,null,{timeOfDay:type==='cow'?1:0});
  for (const id of [V.DIRT,V.STONE,V.SAND,V.SNOW,V.COBBLESTONE,V.GRAVEL,V.PLANKS,V.WOOD,V.BRICKS,V.OBSIDIAN]) {
    assert(w.setBlock(5,0,5,id));
    assert(allowed('zombie'));
    assert(!allowed('cow'));
  }
  for (const id of [V.AIR,V.GLASS,V.LEAVES,V.WATER,V.LAVA,V.BEDROCK]) {
    assert(w.setBlock(5,0,5,id));
    assert(!allowed('zombie'));
    assert(!allowed('cow'));
  }
});

test('spawn clearance covers headroom, liquids and the full spider footprint',()=>{
  const w=flat(),allowed=type=>V.canSpawnAt(w,type,5,1,5,null,{timeOfDay:0});
  w.setBlock(5,2,5,V.STONE);
  assert(!allowed('zombie'));
  assert(!allowed('skeleton'));
  assert(allowed('spider'));
  w.setBlock(5,2,5,V.AIR);
  for (const id of [V.WATER,V.LAVA,V.STONE]) {
    w.setBlock(5,1,5,id);
    assert(!allowed('zombie'));
    assert(!V.canSpawnAt(w,'pig',5,1,5));
  }
  w.setBlock(5,1,5,V.AIR);
  w.setBlock(4,1,4,V.WATER);
  assert(!allowed('spider'));
  w.setBlock(4,1,4,V.AIR);
  for (const x of [4,6]) w.setBlock(x,1,5,V.STONE);
  assert(!allowed('spider'));
  assert(allowed('zombie'));
});

test('population searches below roofs and passes weather through update',t=>{
  const w=flat(),pos=[-24.5,1,5.5];
  t.mock.method(Math,'random',()=>0); // Always sample (-1, 5) at radius 24.
  const chunk=w.load(-1,0);
  chunk.data.fill(V.AIR);
  w.setBlock(-1,0,5,V.GRASS);
  const manager=new V.EntityManager(w);
  assert.equal(manager.populate(pos,true),undefined);
  assert.equal(manager.populate(pos,true,{type:'rain',timeOfDay:1}),undefined);
  manager.update(pos,0,new V.Player(pos),null,{timeOfDay:.2});
  assert.deepEqual(manager.entities.map(e=>e.species),['zombie']);
  assert.equal(manager.populate(pos,true,{type:'thunder',intensity:.8}).y,1);
  w.setBlock(-1,5,5,V.LEAVES);
  assert.equal(manager.populate(pos,false),undefined);
  assert.equal(manager.populate(pos,true).y,1);
  w.setBlock(-1,0,5,V.STONE);
  w.setBlock(-1,-12,5,V.STONE);
  w.setBlock(-1,2,5,V.STONE);
  w.setBlock(-1,3,5,V.STONE);
  assert.equal(manager.populate(pos,true).y,-11);
  w.setBlock(-1,V.MAX_Y,5,V.STONE);
  w.setBlock(-1,V.MAX_Y-3,5,V.STONE);
  assert.equal(manager.populate([-24.5,V.MAX_Y-2,5.5],true).y,V.MAX_Y-2);
});

test('despawn distance includes vertical separation and retains mobs at 48 blocks',()=>{
  const manager=new V.EntityManager(flat());
  manager.timer=1;
  const near=manager.spawn('pig',5,1,5);
  manager.spawn('pig',6,1,5);
  manager.update([5,49,5],0);
  assert.deepEqual(manager.entities,[near]);
});

test('passive spawns use loaded grass, float, burn and restore',()=>{
  const w=flat(), manager=new V.EntityManager(w);
  for (let x=-2;x<=2;x++) for(let z=-2;z<=2;z++) {
    const c=w.load(x,z); c.data.fill(0); c.data.fill(V.GRASS,V.worldIndex(0,1,0),V.worldIndex(0,2,0));
  }
  for(let i=0;i<4;i++) manager.populate([0,1,0]);
  assert.deepEqual(manager.entities.map(e=>e.species),['cow','pig','chicken','sheep']);
  const mobs=new V.EntityManager(w);
  for (let i=0;i<6;i++) {
    assert(mobs.populate([0,1,0],true,{timeOfDay:.2}));
    assert(mobs.populate([0,1,0]));
  }
  assert.equal(mobs.populate([0,1,0],true,{timeOfDay:.2}),undefined);
  for (const e of [...manager.entities,...mobs.entities]) {
    const distance=Math.hypot(e.x,e.y-1,e.z);
    assert(distance>=24 && distance<=44);
  }
  const p=manager.entities[1];
  const x=Math.floor(p.x),z=Math.floor(p.z);
  p.decision=4;
  w.setBlock(x,2,z,V.WATER); manager.step(p,.05); assert(p.y>2);
  w.setBlock(x,2,z,V.LAVA);
  for(let i=0;i<12;i++) manager.step(p,.05);
  assert.equal(p.hp,6);
  const saved=new V.GameState().snapshot(w,new V.Player([1,1,1]),manager);
  const restored=new V.EntityManager(w,saved.entities);
  assert.equal(restored.entities[1].hp,6);
});

test('fall damage, recovery, water landing, drowning, lava death and respawn',()=>{
  const w=flat(), p=new V.Player([5,10,5]);
  const run=seconds=>{for(let i=0;i<seconds*120;i++) p.update(w,new Set(),1/120);};
  run(1); assert.equal(p.hp,14);
  run(8); assert.equal(p.hp,15); assert.equal(p.hunger.hunger,20);
  p.position=[5,10,5]; w.setBlock(5,1,5,V.WATER); run(2); assert.equal(p.hp,15);
  p.hp=20; w.setBlock(5,2,5,V.WATER); run(11); assert.equal(p.hp,18);
  run(10); assert.equal(p.cause,'Drowned');
  p.respawn(w); assert.equal(p.hp,20); assert.equal(p.air,10); assert.equal(p.fallDistance,0);
  p.position=[5.5,1,5.5]; w.setBlock(5,1,5,V.LAVA); run(.5); assert.equal(p.hp,16);
  run(2); assert.equal(p.hp,0); assert.match(p.cause,/lava/);
});

test('animal population, hopping, falling, ray occlusion, fleeing and death',()=>{
  const w=flat(), manager=new V.EntityManager(w);
  const cow=manager.spawn('cow',5.5,1,6.5);
  w.setBlock(5,1,5,V.STONE);
  Object.assign(cow,{moving:true,yaw:0,decision:4});
  for(let i=0;i<50;i++) manager.step(cow,1/60);
  assert(cow.z<6 && cow.y>=2);
  Object.assign(cow,{moving:false,y:8});
  for(let i=0;i<60;i++) manager.step(cow,1/60);
  assert.equal(cow.y,2); assert(cow.hp<10);
  const origin=[5.5,2.5,8],ray=[0,0,-1];
  assert(!manager.attack(origin,ray,1)); assert(manager.attack(origin,ray));
  assert(cow.flee>0 && cow.vy>0); assert(manager.attack(origin,ray));
  assert.equal(manager.entities.length,0);
  for (let i=0;i<20;i++) manager.spawn('pig',2,1,2);
  assert.equal(manager.entities.length,16);
  manager.update([100,1,100],.05); assert.equal(manager.entities.length,0);
});

function memoryLocal() {
  const data = new Map();
  return new V.GameStorage({
    getItem: k => data.get(k), setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)
  });
}

test('workstations register and mesh with distinct top, side and front tiles',()=>{
  assert.deepEqual([V.CRAFTING_TABLE,V.FURNACE],[22,23]);
  const w=flat(), c=w.chunkAt(0,0);
  c.data.fill(0);
  w.setBlock(3,1,3,V.CRAFTING_TABLE);
  w.setBlock(6,1,3,V.FURNACE);
  const {vertices,indices}=V.buildMesh(w,c).opaque[0];
  assert.equal(indices.length,72);
  const tiles=[];
  for (let i=0;i<vertices.length;i+=24) tiles.push(Math.floor(vertices[i+3]*16)+16*Math.floor(vertices[i+4]*16));
  assert.deepEqual(tiles,[24,24,23,11,25,24,27,27,26,26,28,27]);
});

test('sprint, exhaustion, hunger threshold, food, starvation and respawn',()=>{
  const w=flat(),p=new V.Player([8,1,13]),keys=new Set(['KeyW','ControlLeft']);
  for(let i=0;i<120;i++) p.step(w,keys);
  assert(p.sprinting && Math.abs(p.position[2]-6.2)<1e-6 && p.hunger.exhaustion>.14);
  p.hunger.hunger=6;
  p.step(w,keys);
  assert(!p.sprinting);
  assert(p.eat(V.getItemDef(V.ITEMS.BREAD).food));
  assert.equal(p.hunger.hunger,11);
  p.hunger=V.Hunger.createState({hunger:0});
  for(let i=0;i<481;i++) p.step(w,new Set());
  assert.equal(p.hp,19);
  p.respawn(w);
  assert.deepEqual(p.hunger,V.Hunger.createState());
  assert.equal(p.hp,20);
});

test('walking and taking damage cost no hunger during the four-second healing delay',()=>{
  const w=flat(),p=new V.Player([8,1,12]);
  for (let i=0;i<120;i++) p.step(w,new Set(['KeyW']));
  p.hurt(2,'Zombie'); assert.equal(p.healDelay,4);
  for (let i=0;i<480;i++) p.step(w,new Set());
  assert.equal(p.healDelay,0);
  assert.deepEqual(p.hunger,V.Hunger.createState());
  assert.equal(p.hp,18);
  for (let i=0;i<480;i++) p.step(w,new Set());
  assert.equal(p.hp,19);
  assert.equal(p.hunger.exhaustion,1);
});

test('undead ignite in daylight, take timed damage, show flickering flames and drop loot',()=>{
  const w=flat(),m=new V.EntityManager(w),loot=[];
  m.timer=20;
  const zombie=m.spawn('zombie',4,1,4), skeleton=m.spawn('skeleton',6,1,4), spider=m.spawn('spider',8,1,4);
  const draw=(e,t)=>{
    let result;
    V.Renderer.prototype.drawAnimals.call({drawDynamic:v=>result=v},[e],t);
    return result;
  };
  const plain=draw(zombie,0);
  const run=n=>{for(let i=0;i<n;i++) m.update([6,1,5],.05,null,s=>loot.push(s),{type:'clear',timeOfDay:1});};
  run(19);
  assert.equal(zombie.hp,20);assert.equal(zombie.fireTimer,7.95);
  assert(draw(zombie,0).length>plain.length);assert.notDeepEqual(draw(zombie,0),draw(zombie,1));
  run(1);
  assert.deepEqual([zombie.hp,skeleton.hp,spider.hp,spider.fireTimer],[19,15,14,0]);
  zombie.hp=skeleton.hp=1;run(20);
  assert.deepEqual(m.entities,[spider]);
  assert.deepEqual(loot.slice(0,2).map(s=>s.id),[127,106]);
  assert(loot.length===2 || (loot.length===3 && loot[2].id===V.ITEMS.ARROW && [1,2].includes(loot[2].count)));
});

test('night, shade and storms block ignition; rain and water extinguish burning undead',()=>{
  const w=flat(),m=new V.EntityManager(w),e=m.spawn('skeleton',4.5,1,4.5);
  const rain={type:'rain',intensity:.21};
  for (const weather of [{timeOfDay:.49},rain,{type:'thunder',intensity:1}]) {
    m.step(e,.05,weather);assert.equal(e.fireTimer,0);
  }
  w.setBlock(4,V.MAX_Y,4,V.LEAVES);
  m.step(e,.05);assert.equal(e.fireTimer,0);
  w.setBlock(4,V.MAX_Y,4,V.AIR);
  m.step(e,.05);assert(e.fireTimer>0);
  w.setBlock(4,4,4,V.STONE);
  m.step(e,.05,rain);assert(e.fireTimer>0 && e.fireTimer<7.95);
  w.setBlock(4,4,4,V.AIR);
  m.step(e,.05,rain);assert.equal(e.fireTimer+e.fireTick,0);
  m.step(e,.05);assert(e.fireTimer>0);
  w.setBlock(4,1,4,V.WATER);
  m.step(e,.05);assert.equal(e.fireTimer+e.fireTick,0);
});

test('hostile strikes, impulse, weapon hits and loot pickup',()=>{
  const w=flat(),m=new V.EntityManager(w),p=new V.Player([5,1,6]),drops=new V.DropManager(w);
  m.timer=10;
  const mob=m.spawn('zombie',5,1,5);
  m.update(p.position,.05,p);
  assert.equal(p.hp,17);
  assert(p.vz>0 && p.verticalSpeed>0);
  m.update(p.position,.05,p);
  assert.equal(p.hp,17);
  const opts=V.Combat.resolveAttack({attacker:p,heldStack:V.createStack(V.ITEMS.DIAMOND_SWORD),attackerPos:p.position,targetPos:[5,1,5]});
  opts.onDrop=(stack,e)=>drops.spawn(stack.id,stack.count,e.x,e.y+.5,e.z,{vx:0,vz:0});
  for(let i=0;i<3;i++) assert(m.attack(p.eye(),[0,0,-1],6,opts));
  assert(mob.vz<0 && mob.vy>0);
  assert.equal(m.entities.length,0);
  assert.equal(drops.drops.length,1);
  const slots=Array(36).fill(null);
  drops.update(p.position,.6,d=>V.addItemToSlots(slots,V.createStack(d.itemId,d.count)));
  assert.equal(slots[0].id,V.ITEMS.ROTTEN_FLESH);
  assert.equal(drops.drops.length,0);
});

test('streaming out a chunk leaves drops at their saved height until it reloads',()=>{
  const world=flat(), manager=new V.DropManager(world);
  const d=manager.spawn(V.DIRT,1,2,300,2,{vy:0});
  world.unload(0,0);
  manager.update(null,1);
  assert.equal(d.y,300);
  assert.equal(d.age,1);
  world.load(0,0);
  manager.update(null,.1);
  assert(d.y<300);
});

test('weather drives renderer sky, light, rain and fog with underwater override',()=>{
  const weather=new V.WeatherSystem({type:'thunder',intensity:1,lightningFlash:.4});
  const values={};
  const gl=new Proxy({clearColor:(...v)=>values.clear=v,drawArrays:(_,start,n)=>values.rain=n,
    uniform3fv:(k,v)=>values[k]=v,uniform2fv:(k,v)=>values[k]=v,uniform1f:(k,v)=>values[k]=v},
    {get:(obj,k)=>obj[k]??(()=>{})});
  const renderer=Object.assign(Object.create(V.Renderer.prototype),{gl,canvas:{clientWidth:800,clientHeight:600},
    uniforms:{Sky:'sky',Fog:'fog',Light:'light'},attributes:[],waterFaces:[],waterSources:[]});
  const world=flat();
  const draw=liquid=>renderer.draw(world,[8,2,8],0,0,null,liquid,[],{weather,time:1});
  draw(0);
  const a=weather.getAtmosphere();
  assert.deepEqual(values.clear,[...a.sky,1]);
  assert.deepEqual(values.sky,a.sky);
  assert.deepEqual(values.fog,[a.fogNear,a.fogFar]);
  assert.equal(values.light,a.lightScale);
  assert(values.rain>0);
  for (let x=0;x<16;x++) for (let z=0;z<16;z++) world.setBlock(x,10,z,V.STONE);
  draw(0);
  assert.equal(values.rain,0);
  draw(V.WATER);
  assert.deepEqual(values.fog,[1,19]);
  assert.equal(values.rain,0);
});

test('local and reopened SQLite preserve high and negative positions, fluids, drops and edits',async()=>{
  const SQL=await initSqlJs();
  let bytes;
  const open=()=>new V.SqliteStorage(new SQL.Database(bytes),async data=>{bytes=data;},new V.GameStorage(null));
  for (const y of [-58,300]) {
    const seed='height'+y,w=new V.World(seed),state=new V.GameState({seed}),p=new V.Player([2,y,2]);
    w.setBlock(4,y,4,V.WATER,3);w.setBlock(5,y,4,V.PLANKS);
    const drops=new V.DropManager(w);drops.spawn(V.DIRT,1,2,y,2);
    const snap=state.snapshot(w,p,null,null,drops);
    for (const store of [memoryLocal(),open()]) {
      assert((await store.save(snap)).ok);
      const saved=(store.db?open():store).load(seed),copy=new V.World(seed);
      assert.deepEqual(saved.player.position,p.position);assert.equal(saved.drops[0].y,y);
      copy.importEdits(saved.edits);copy.load(0,0);
      assert.equal(copy.getFluidLevel(4,y,4),3);assert.equal(copy.getBlock(5,y,4),V.PLANKS);
    }
  }
});

test('local and reopened SQLite worlds preserve survival stacks, vitals, drops, weather and edits',async()=>{
  const w=flat(),p=new V.Player([2,1,2]),s=new V.GameState({seed:'extended'});
  w.setBlock(4,1,4,V.FURNACE);
  s.inventory=Array(36).fill(null);
  s.inventory[0]=V.createStack(V.ITEMS.IRON_AXE,1,17);
  s.inventory[35]=V.createStack(V.ITEMS.BREAD,13);
  p.hunger=V.Hunger.createState({hunger:9,saturation:2,exhaustion:1.25});
  const drops=new V.DropManager(w),weather=new V.WeatherSystem({type:'rain',intensity:.65,timer:25});
  drops.spawn(V.ITEMS.WOOD_SWORD,1,3,2,1,{durability:12});
  const snapshot=s.snapshot(w,p,null,weather,drops);
  const SQL=await initSqlJs(),backend=indexedBackend();
  const open=()=>V.SqliteStorage.connect(SQL,backend,new V.GameStorage(null));
  for (const store of [memoryLocal(),await open()]) {
    assert((await store.save(snapshot)).ok);
    const db=store instanceof V.SqliteStorage?await open():store;
    const saved=db.load(s.seed);
    for(const key of ['inventory','player','weather','drops','edits']) assert.deepEqual(saved[key],snapshot[key]);
    assert(await db.clear(s.seed));
    if (db.db) assert.deepEqual(db.db.exec("SELECT * FROM meta WHERE key LIKE 'survival:%'"),[]);
  }
});

// Simulate the IndexedDB readwrite lock, including a possible abort after put.
function indexedBackend(bytes) {
  let tail = Promise.resolve();
  return {
    bytes,
    transaction(name, mode) {
      assert.equal(name,'db');
      assert.equal(mode,'readwrite');
      const request = {};
      let candidate, aborted = false;
      const tx = {
        objectStore: () => ({
          get(key) { assert.equal(key,'main'); return request; },
          put(value,key) { assert.equal(key,'main'); candidate = value; }
        }),
        abort() { aborted = true; }
      };
      tail = tail.then(async () => {
        request.result = this.bytes;
        request.onsuccess();
        await this.gate;
        if (aborted || this.fail) tx.onabort();
        else { this.bytes = candidate; tx.oncomplete(); }
      });
      return tx;
    }
  };
}

test('SQLite waits for commit, rolls back aborted writes and clears, then retries', async () => {
  const SQL = await initSqlJs(), backend = indexedBackend(), local = memoryLocal();
  const db = await V.SqliteStorage.connect(SQL, backend, local);
  let release, settled = false;
  backend.gate = new Promise(resolve => { release = resolve; });
  const save = db.save({seed:'A',playSeconds:8}).then(r => { settled=true; return r; });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(settled,false);
  assert.equal(db.load('A'),null);
  release();
  assert((await save).ok);
  const bytes=backend.bytes;
  backend.fail=true;
  assert.equal((await db.save({seed:'A',playSeconds:20})).ok,false);
  assert.equal(await db.clear('A'),false);
  assert.equal(await db.setLastSeed('bad'),false);
  assert.equal(db.load('A').playSeconds,8);
  assert.equal(local.load('A').playSeconds,8);
  assert.equal(backend.bytes,bytes);
  backend.fail=false;
  assert(await db.clear('A'));
  assert.equal(db.load('A'),null);
  const rejecting = new V.SqliteStorage(new SQL.Database(),async()=>{throw Error('quota');});
  assert.equal((await rejecting.save({seed:'x'})).ok,false);
  assert.equal(await rejecting.clear('x'),false);
});

test('two stale tabs merge different seeds, metadata and deletes under one readwrite lock',async()=>{
  const SQL=await initSqlJs(), backend=indexedBackend();
  const open=()=>V.SqliteStorage.connect(SQL,backend,new V.GameStorage(null));
  const a=await open(), b=await open();
  const results=await Promise.all([a.save({seed:'A',playSeconds:1}),b.save({seed:'B',playSeconds:2})]);
  assert(results.every(r=>r.ok));
  assert(await a.setLastSeed('C'));
  const c=await open();
  assert.equal(c.getLastSeed(),'C');
  assert.equal(c.load('A').playSeconds,1);
  assert.equal(c.load('B').playSeconds,2);
  assert(await b.clear('A'));
  await a.save({seed:'D'});
  const final=await open();
  assert.equal(final.load('A'),null);
  assert(final.load('B') && final.load('D'));
});

test('imports reject concurrent saves without advancing the revision seen by either backend',async()=>{
  const SQL=await initSqlJs(), backend=indexedBackend(), local=memoryLocal();
  const open=()=>V.SqliteStorage.connect(SQL,backend,new V.GameStorage(null));
  for (const connect of [()=>new V.GameStorage(local.backend),open]) {
    const writer=await connect(), seed='race';
    await writer.save({seed,savedAt:10});
    const reader=await connect(), old=reader.load(seed);
    const unseen=await connect(), expectedRevision=unseen.currentRevision(seed);
    assert.equal(unseen.seen.size,0);
    await writer.save({seed,savedAt:20,playSeconds:42});
    const stale={ok:false,reason:'stale'};
    assert.deepEqual(await reader.importSnapshot(old),stale);
    assert.equal(reader.seen.get(seed),10);
    assert.deepEqual(await reader.save({...old,savedAt:30}),stale);
    assert.deepEqual(await unseen.importSnapshot(old,{expectedRevision}),stale);
    assert.equal(unseen.seen.size,0);
    const fresh=await connect();
    assert.equal(fresh.load(seed).playSeconds,42);
    assert.equal((await fresh.importSnapshot(old)).savedAt,21);
    for (const store of [writer,reader,unseen,fresh]) store.db?.close();
  }
});

test('failed import persistence leaves unseen seeds untouched and SQLite rechecks legacy writes',async()=>{
  const SQL=await initSqlJs(), local=memoryLocal(), backend=indexedBackend();
  const snapshot={seed:'failed',version:2,savedAt:10};
  local.save(snapshot);
  const db=await V.SqliteStorage.connect(SQL,backend,local);
  const blocked=new V.GameStorage({...local.backend,setItem(){throw Error('quota');}});
  backend.fail=true;
  for (const store of [blocked,db]) {
    assert.equal((await store.importSnapshot(snapshot)).ok,false);
    assert.equal(store.seen.size,0);
  }
  backend.fail=false;
  const importing=db.importSnapshot(snapshot);
  local.save({...snapshot,savedAt:30});
  assert.deepEqual(await importing,{ok:false,reason:'stale'});
  assert.equal(db.seen.size,0);
  assert.equal(local.currentRevision(snapshot.seed),30);
  db.db.close();
});

test('stale inventories cannot replace a newer save or revive a reset seed',async()=>{
  const SQL=await initSqlJs(), backend=indexedBackend(), local=memoryLocal();
  const open=()=>V.SqliteStorage.connect(SQL,backend,new V.GameStorage(local.backend));
  const seed='inventory', a=await open();
  const inventory=count=>[V.createStack(V.ITEMS.BREAD,count)];
  assert((await a.save({seed,inventory:inventory(1)})).ok);
  const b=await open(), old=b.load(seed), fallback=local.load(seed);
  assert((await a.save({seed,inventory:inventory(3)})).ok);
  const stale={...old,savedAt:Date.now()+1000};
  assert.equal((await b.save(stale)).reason,'stale');
  assert.equal((await open()).load(seed).inventory[0].count,3);
  assert(await a.clear(seed));
  assert.equal(local.save({...fallback,savedAt:stale.savedAt}).reason,'stale');
  assert.equal((await b.save(stale)).reason,'stale');
  local.mirror(seed,old);
  const fresh=await open();
  assert.equal(fresh.load(seed),null);
  assert.deepEqual(fresh.rows('SELECT value FROM meta WHERE key=?','survival:'+seed),[]);
  assert((await fresh.save({seed,inventory:inventory(2)})).ok);
  assert.equal((await open()).load(seed).inventory[0].count,2);
});

test('a deletion wins a timestamp tie and purges leftover survival metadata on reopen',async()=>{
  const SQL=await initSqlJs(), backend=indexedBackend(), local=memoryLocal();
  const db=await V.SqliteStorage.connect(SQL,backend,local);
  const seed='tied', key='survival:'+seed;
  const {savedAt}=await db.save({seed,inventory:[V.createStack(V.ITEMS.BREAD,1)]});
  assert.equal(db.rows('SELECT value FROM meta WHERE key=?',key).length,1);
  await db.commit(copy=>copy.db.run('INSERT INTO meta VALUES (?,?)',['deleted:'+seed,String(savedAt)]));
  const fresh=await V.SqliteStorage.connect(SQL,backend,local);
  assert.equal(fresh.load(seed),null);
  assert.deepEqual(fresh.rows('SELECT value FROM meta WHERE key=?',key),[]);
  assert.equal((await fresh.save({seed,savedAt,inventory:[]})).reason,'stale');
});

test('SQLite and fallback reconcile newer saves and reset tombstones in either direction',async()=>{
  const SQL=await initSqlJs(), backend=indexedBackend(), local=memoryLocal();
  const open=()=>V.SqliteStorage.connect(SQL,backend,local);
  let db=await open();
  await db.save({seed:'sync',playSeconds:5});
  assert.equal(local.load('sync').playSeconds,5);
  local.save({seed:'sync',playSeconds:12});
  db=await open();
  assert.equal(db.load('sync').playSeconds,12);
  await db.pending;
  assert.equal(db.record('sync').playSeconds,12);
  local.clear('sync');
  assert.equal(db.load('sync'),null);
  await db.pending;
  assert(db.record('sync').deletedAt);
  local.save({seed:'sync',playSeconds:23});
  assert.equal(db.load('sync').playSeconds,23);
  await db.pending;
  const stale = local.load('sync');
  assert(await db.clear('sync'));
  assert.equal(local.load('sync'),null);
  local.mirror('sync',stale);
  db=await open();
  assert.equal(db.load('sync'),null);
  assert.equal(local.load('sync'),null);
  await db.save({seed:'sync',playSeconds:47});
  local.mirror('sync',stale);
  assert.equal(db.load('sync').playSeconds,47);
  assert.equal(local.load('sync').playSeconds,47);
});

test('malformed schema and invalid SQLite bytes recover on startup and retain fallback records',async()=>{
  const SQL=await initSqlJs(), malformed=new SQL.Database();
  malformed.run('CREATE TABLE worlds(seed TEXT PRIMARY KEY)');
  for (const bytes of [malformed.export(),Uint8Array.from([7,8,9])]) {
    const local=memoryLocal(), backend=indexedBackend(bytes);
    local.save({seed:'safe',playSeconds:42});
    const store=await V.SqliteStorage.connect(SQL,backend,local);
    assert.equal(store.load('safe').playSeconds,42);
    await store.pending;
    const recovered=new SQL.Database(backend.bytes);
    assert.equal(recovered.exec('SELECT play_seconds FROM worlds')[0].values[0][0],42);
    recovered.close();
  }
});

test('legacy Water selection migrates to the existing eighth slot',async()=>{
  const SQL=await initSqlJs(), local=memoryLocal();
  local.backend.setItem('voxelcraft.world.v1:water',JSON.stringify({version:1,seed:'water',selected:7,savedAt:10}));
  const db = new V.SqliteStorage(new SQL.Database(),undefined,local);
  const saved=db.load('water');
  await db.pending;
  assert.equal(saved.selected,8);
  assert.deepEqual(db.record('water').hotbar,V.DEFAULT_HOTBAR);
});

test('natural highland lava flows without player edits',()=>{
  const w=new V.World('mining');
  w.load(-1,3);
  assert.equal(w.editCount(),0);
  assert.equal(w.getBlock(-6,148,51),V.LAVA);
  assert.equal(w.getBlock(-7,148,51),V.AIR);
  w.tickFluids(.65);
  assert.equal(w.getBlock(-7,148,51),V.LAVA);
  assert.equal(w.getFluidLevel(-7,148,51),1);
});

test('fallback spawn avoids stacked bedrock and creates a safe floor above lava',()=>{
  const w=new V.World('ocean');
  w.terrain=()=>5;
  for (const [y,id] of [[62,V.LAVA],[63,V.BEDROCK],[64,V.BEDROCK],[65,V.STONE],[66,V.LAVA]]) w.setBlock(0,y,0,id);
  const [x,y,z]=w.spawn().map(Math.floor);
  assert(y>=65 && w.isSolid(x,y-1,z));
  assert.equal(w.getBlock(x,y,z),V.AIR);
  assert.equal(w.getBlock(x,y+1,z),V.AIR);
  assert.equal(w.getBlock(0,64,0),V.BEDROCK);
});

test('shallow fluids have no invisible upper hitbox and report actual top distance',()=>{
  for (const [id,level] of [[V.WATER,7],[V.LAVA,3]]) {
    const w=flat();
    w.setBlock(3,1,3,id,level); w.setBlock(4,1,3,V.STONE);
    assert.equal(V.raycast(w,[2.5,1.8,3.5],[1,0,0]).blockId,V.STONE);
    assert.equal(V.raycast(w,[2.5,1.1,3.5],[1,0,0]).blockId,id);
    const top=V.raycast(w,[3.5,2.5,3.5],[0,-1,0]);
    assert.equal(top.ny,1);
    assert(Math.abs(top.distance-(1.5-w.fluidHeight(3,1,3)))<1e-8);
    assert.equal(V.raycast(w,[3.5,2.5,3.5],[0,-1,0],1),null);
    w.setBlock(3,2,3,id);
    assert.equal(V.raycast(w,[2.5,1.8,3.5],[1,0,0]).blockId,id);
  }
});

test('tall animals cannot hop into low ceilings or clip them with the edge of their body',()=>{
  const w=flat(),manager=new V.EntityManager(w),cow=manager.spawn('cow',5.5,1,6.4);
  Object.assign(cow,{moving:true,yaw:0,decision:10});
  w.setBlock(5,1,5,V.STONE); w.setBlock(5,3,6,V.STONE);
  manager.step(cow,.05);
  assert.equal(cow.y,1);
  Object.assign(cow,{moving:false,x:6.2,z:6.5,vy:7});
  for(let i=0;i<20;i++) {
    manager.step(cow,.05);
    assert(cow.y+V.species.cow.height<=3+1e-8);
  }
  assert.equal(cow.y,1);
});

// Drive the real menu handlers without requesting a WebGL or pointer lock context.
async function menu({store,fetch,downloads,worker}={}) {
  const fs=require('node:fs'), vm=require('node:vm');
  const nodes=new Map();
  function element() {
    return {dataset:{},style:{setProperty(){}},children:[],append(...nodes){this.children.push(...nodes);},
      set textContent(value){this.text=value;this.children=[];},get textContent(){return this.text;},
      setAttribute(){},querySelector(){},focus(){document.activeElement=this;},
      addEventListener(type,callback){ this[type]=callback; }};
  }
  function get(id) {
    if (!nodes.has(id)) nodes.set(id,element());
    return nodes.get(id);
  }
  const game={...V,Renderer:class { gl={isContextLost:()=>false}; icon(){} dispose(){} rebuild(){} draw(){} }};
  if (worker) {
    game.ChunkWorkerClient=class { constructor(){return worker;} };
    game.Renderer.prototype.rebuild=()=>worker.rebuilds++;
  }
  const window={VoxelCraft:game,localStorage:memoryLocal().backend,addEventListener(){}};
  const document={createElement:element,getElementById:get,querySelector:q=>get(q.slice(1)),
    addEventListener(type,fn){this[type]=fn;},exitPointerLock(){this.pointerLockElement=null;this.pointerlockchange();}};
  if (downloads) {
    window.confirm=()=>true;
    window.innerWidth=1000;
    window.innerHeight=700;
    document.createElement=tag=>tag==='a' ? {click(){downloads.push(this);}} : element();
  }
  get('picker').hidden=true;
  const controls=()=>['belt','backpack','grid','output','choices'].flatMap(id=>get(id).children);
  get('picker').contains=node=>controls().includes(node);
  get('picker').querySelector=selector=>controls().find(b=>selector===`[data-focus-key="${b.dataset.focusKey}"]`);
  get('game-canvas').requestPointerLock=()=>{document.pointerLockElement=get('game-canvas');document.pointerlockchange();};
  get.document=document;
  const context=vm.createContext({window,document,location:{search:'?seed=A'},URLSearchParams,Blob,URL,
    performance,setTimeout,clearTimeout,fetch,requestAnimationFrame(fn){get.frame=fn;}});
  const run=name=>vm.runInContext(fs.readFileSync(require.resolve('../js/'+name+'.js'),'utf8'),context);
  run('storage');
  if (store) game.SqliteStorage.open=async()=>store;
  await run('main');
  return get;
}

test('death explains inventory safety and warns on respawn if a saved bed disappeared',async()=>{
  for (const bedSpawn of [null,[5.5,250.6,3.5]]) {
    const store=memoryLocal(),world=new V.World('A'),state=new V.GameState({seed:'A'});
    const player=new V.Player([5.5,250.001,6.5]);
    world.setBlock(5,249,6,V.STONE);
    player.hp=0;
    player.bedSpawn=bedSpawn;
    store.save(state.snapshot(world,player));
    const get=await menu({store});
    assert.equal(get('death-note').textContent,
      `Your inventory and armor are safe. You will respawn at ${bedSpawn?'your bed':'world spawn'}.`);
    get('respawn').onclick();
    assert.equal(get('death').hidden,true);
    if (bedSpawn) assert.equal(get('bed-note').textContent,'Your bed was missing — respawned at world spawn');
    else assert.ok(!get('bed-note').textContent);
  }
});

test('streaming bounds pending work, prioritizes nearby chunks and falls back after worker failure',async()=>{
  const worker={
    pendingGenerate:new Set(), pendingMesh:new Map(), rebuilds:0, active:true,
    reset(world){this.world=world;},isActive(){return this.active;},flushPatches(){},unload(){},
    queueGenerate(world,x,z){this.pendingGenerate.add(`${x},${z}`);},
    queueMesh(world,c){this.pendingMesh.set(`${c.cx},${c.cz}`,c.meshRev);}
  };
  const get=await menu({store:memoryLocal(),worker});
  const [px,,pz]=worker.world.spawn(), cx=V.chunkCoord(px),cz=V.chunkCoord(pz);
  for (const [dx,dz] of [[0,1],[1,0],[0,-1],[-1,0]]) worker.world.load(cx+dx,cz+dz);
  get.frame(performance.now());
  assert.equal(worker.pendingGenerate.size,2);
  assert.equal(worker.pendingMesh.size,3);
  assert.equal(worker.pendingMesh.keys().next().value,`${cx},${cz}`);
  for (const key of worker.pendingGenerate) {
    const [x,z]=key.split(',').map(Number);
    assert.equal((x-cx)**2+(z-cz)**2,2);
  }
  worker.world.chunkAt(cx,cz).urgent=true;
  get.frame(performance.now());
  assert.equal(worker.rebuilds,1);
  worker.active=false;
  const count=worker.world.chunks.size;
  get.frame(performance.now());
  assert.equal(worker.world.chunks.size,count+1);
});

test('placing and mining a corner immediately rebuilds both bordering chunks and the AO diagonal',async()=>{
  const store=memoryLocal(), world=new V.World('A'), player=new V.Player([-.5,250.001,3.5]);
  player.pitch=0;
  world.setBlock(-1,249,3,V.STONE);
  world.setBlock(-1,251,-1,V.STONE);
  const state=new V.GameState({seed:'A'});
  state.inventory=[V.createStack(V.DIRT,2)];
  store.save(state.snapshot(world,player));
  const worker={reset(w){this.world=w;},isActive:()=>true,patchCell(){},flushPatches(){},
    pendingGenerate:new Set(),pendingMesh:new Map(),queueGenerate(){},queueMesh(){},rebuilds:0};
  const get=await menu({store,worker});
  get('play').click();
  const click=button=>get.document.mousedown({button,preventDefault(){}});
  click(2);
  const urgent=()=>[...worker.world.chunks].filter(([,c])=>c.urgent).map(([key])=>key).sort();
  assert.deepEqual(urgent(),['-1,-1','-1,0','0,-1','0,0']);
  let now=performance.now();
  get.frame(now+=50);
  assert.equal(worker.rebuilds,4);
  assert.deepEqual(urgent(),[]);
  click(0);
  for (let i=0;i<40 && worker.rebuilds===4;i++) get.frame(now+=50);
  assert.equal(worker.world.getBlock(-1,251,0),V.AIR);
  assert.equal(worker.rebuilds,8);
});

function cardAction(get,seed,label) {
  const card=get('world-list').children.find(c=>c.children[0].textContent===seed);
  return card.children.find(b=>b.textContent===label).click();
}

test('repeated card Load cannot confirm discarding an unsaved world',async()=>{
  const store=memoryLocal();
  store.save({seed:'A',edits:{'0,0':[[11000,4]]}});
  store.save({seed:'B'});
  const get=await menu({store});
  store.save=()=>({ok:false});
  await get('save-world').click();
  for (let i=0;i<2;i++) {
    await cardAction(get,'B','Load');
    assert.equal(get('state-edits').textContent,'1 edit');
    assert.equal(get('state-saved').textContent,'Unsaved');
    assert.equal(get('load-seed').textContent,'Discard & load');
    assert.equal(get.document.activeElement,get('load-seed'));
  }
  await get('seed-form').submit({submitter:get('load-seed'),preventDefault(){}});
  assert.equal(get('state-edits').textContent,'0 edits');
  assert.equal(store.getLastSeed(),'B');
});

test('repeated active card Delete only arms the dedicated reset button',async()=>{
  const store=memoryLocal();
  store.save({seed:'A',edits:{'0,0':[[11000,4]]}});
  const get=await menu({store});
  await cardAction(get,'A','Delete');
  await cardAction(get,'A','Delete');
  assert.equal(get('reset-world').textContent,'Confirm reset?');
  assert.equal(get.document.activeElement,get('reset-world'));
  assert.equal(get('state-edits').textContent,'1 edit');
  assert(store.load('A'));
  await get('reset-world').click();
  assert.equal(store.load('A'),null);
  assert.equal(get('world-list').children.length,0);
});

test('world list caches enumeration through dirty renders and refreshes on save and pause',async()=>{
  const store=memoryLocal(), list=store.listWorlds.bind(store);
  store.save({seed:'B'});
  let calls=0;
  store.listWorlds=()=>{calls++; return list();};
  const get=await menu({store}), cards=get('world-list'), first=cards.children[0];
  assert.equal(calls,1);
  const saving=get('save-world').click();
  assert.equal(calls,1);
  assert.equal(cards.children[0],first);
  await saving;
  assert.equal(calls,2);
  assert.equal(cards.children.length,2);
  get('play').click();
  store.save({seed:'C'});
  get.document.exitPointerLock();
  assert.equal(calls,3);
  assert.equal(cards.children.length,3);
});

test('world manager downloads live saves, rejects broken files, switches, deletes and displays item details',async()=>{
  const store=memoryLocal(), downloads=[];
  store.save({seed:'B',playSeconds:4330});
  const get=await menu({store,downloads});
  const cards=()=>get('world-list').children;
  const action=(card,label)=>card.children.find(b=>b.textContent===label).click();
  assert.equal(cards()[0].children[0].textContent,'B');
  assert.match(cards()[0].children[1].textContent,/1h 12m/);
  await action(cards()[0],'Load');
  assert.equal(get('seed-input').value,'B');
  assert.equal(cards()[0].children[1].textContent,'Active');
  get('export-world').click();
  assert.equal(downloads[0].download,'voxelcraft-B.json');
  const text=await (await fetch(downloads[0].href)).text();
  const {snapshot}=V.parseWorldImport(text);
  assert.equal(snapshot.seed,'B');
  assert.equal(snapshot.dayPhase,.25);
  const input=get('import-file');
  let opened=false;
  input.click=()=>{opened=true;};
  get('import-world').click();
  assert(opened);
  input.files=[{text:async()=>'{'}];
  await input.change();
  assert.match(get('status').textContent,/Invalid JSON/);
  assert.equal(get('seed-input').value,'B');
  input.files=[{text:async()=>JSON.stringify({...snapshot,seed:'C',dayPhase:.75,
    inventory:[V.createStack(V.ITEMS.WOOD_PICKAXE,1,8),V.createStack(V.ITEMS.BREAD)]})}];
  await input.change();
  assert.match(get('status').textContent,/Imported/);
  assert.equal(get('seed-input').value,'C');
  assert.equal(cards().length,2);
  await action(cards().find(c=>c.children[0].textContent==='B'),'Delete');
  assert.equal(cards().length,1);
  assert.equal(store.load('B'),null);
  get('play').click();
  get.frame(performance.now());
  assert.equal(get('time-status').textContent,'Night · N');
  get.document.keydown({code:'KeyN'});
  get.frame(performance.now());
  assert.equal(get('time-status').textContent,'Dawn · N');
  get.document.keydown({code:'KeyE'});
  const [tool,food]=get('belt').children;
  const tip=get('slot-tooltip');
  tip.offsetWidth=200; tip.offsetHeight=80;
  tool.mousemove({clientX:100,clientY:100});
  assert.match(tip.textContent,/Mining tier 1.*\nSpeed 2.*Attack damage.*\nDurability 8\/59/);
  assert.equal(tool.children.at(-1).dataset.wear,'low');
  assert.equal(tip.style.left,'118px');
  tool.mouseleave();
  assert(tip.hidden);
  food.mousemove({clientX:200,clientY:200});
  assert.match(tip.textContent,/Bread\nHunger.*Saturation/);
});

test('inventory and crafting redraws restore keyboard focus to the same slot',async()=>{
  const get=await menu({store:memoryLocal()});
  get('play').click();
  get.document.keydown({code:'KeyE'});
  for (const [id,index] of [['belt',2],['grid',1],['backpack',4]]) {
    const before=get(id).children[index];
    before.focus();
    before.onclick();
    assert.notEqual(before,get(id).children[index]);
    assert.equal(get.document.activeElement,get(id).children[index]);
  }
});

test('game controls mine, craft, place and use stations, eat, drop and save',async()=>{
  const store=memoryLocal(),world=new V.World('A'),I=V.ITEMS;
  const player=new V.Player([5.5,250.001,6.5]);
  player.pitch=0;
  player.hunger.hunger=12;
  world.setBlock(5,249,6,V.STONE);
  world.setBlock(5,251,3,V.STONE);
  world.setBlock(5,251,2,V.STONE);
  const state=new V.GameState({seed:'A'});
  state.inventory=Array(36).fill(null);
  [I.WOOD_PICKAXE,I.CRAFTING_TABLE,I.BREAD,I.PLANKS,I.COBBLESTONE,I.WOOD,I.DIRT,I.GRASS,I.SAND].forEach((id,i)=>{
    state.inventory[i]=V.createStack(id,i===0?1:10);
  });
  store.save(state.snapshot(world,player));
  const get=await menu({store}),doc=get.document;
  const key=code=>doc.keydown({code,preventDefault(){}});
  const click=button=>doc.mousedown({button,preventDefault(){}});
  const slot=(id,i)=>get(id).children[i].onclick();
  get('play').click();
  click(0);
  let now=performance.now();
  get.frame(now+=50);
  assert.equal(get('mine-progress').hidden,false);
  for(let i=0;i<16;i++) get.frame(now+=50);
  doc.mouseup({button:0});
  key('Digit3'); click(2);
  key('KeyT'); key('KeyQ'); key('KeyE');
  await get('save-world').click();
  const dropped=store.load('A');
  assert.equal(dropped.inventory[2].count,8);
  assert(dropped.drops.some(d=>d.itemId===I.BREAD));
  assert.equal(get('grid').children.length,4);
  assert.equal(get('backpack').children.length,27);
  slot('belt',3); slot('grid',0); slot('grid',2); slot('output',0);
  assert.match(get('craft-note').textContent,/Stick/);
  key('KeyE'); key('Digit2'); click(2); click(2);
  assert.equal(get('grid').children.length,9);
  get('choices').children.find(b=>b.textContent.includes('Furnace')).onclick();
  slot('backpack',1); slot('belt',6);
  key('KeyE'); key('Digit1'); click(0);
  for(let i=0;i<123;i++) get.frame(now+=50);
  doc.mouseup({button:0});
  key('Digit7'); click(2); click(2);
  assert.equal(get('station').textContent,'Furnace');
  slot('belt',5); slot('grid',0); slot('belt',3); slot('grid',1); slot('output',0);
  await get('save-world').click();
  const save=store.load('A');
  assert.equal(save.inventory[0].durability,57);
  assert.equal(save.player.hunger,17);
  assert.equal(save.weather.type,'rain');
  assert(save.inventory.some(s=>s?.id===I.COAL));
});

test('missing, blocked or corrupt WASM falls back without detached rejections',async()=>{
  const unhandled=[];
  const listener=error=>unhandled.push(error);
  process.on('unhandledRejection',listener);
  try {
    for (const fetch of [async()=>({ok:false}),async()=>{throw Error('blocked');},
      async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(3)})]) {
      const get=await menu({fetch});
      assert.equal(get('engine').textContent,'Local');
      await get('save-world').click();
      assert.equal(get('status').textContent,'World saved.');
    }
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(unhandled,[]);
  } finally { process.off('unhandledRejection',listener); }
});

test('reset and switch wait for durable writes, preserve failed world, ignore stale save results',async()=>{
  const store=memoryLocal(), pending=[];
  store.save({seed:'A',edits:{'0,0':[[11000,4]]}});
  store.save({seed:'B',savedAt:12345});
  const get=await menu({store});
  store.clear=store.save=()=>new Promise(resolve=>pending.push(resolve));
  const save=()=>get('save-world').click();
  const submit=()=>get('seed-form').submit({submitter:get('load-seed'),preventDefault(){}});
  const reset=()=>get('reset-world').click();
  await reset();
  const clearing=reset();
  assert.equal(get('state-edits').textContent,'1 edit');
  pending.shift()(false);
  await clearing;
  assert.equal(get('state-edits').textContent,'1 edit');
  assert.match(get('status').textContent,/Could not clear/);

  const first=save(), second=save();
  assert.equal(get('status').textContent,'Saving…');
  pending.splice(1,1)[0]({ok:true,savedAt:100});
  await second;
  pending.shift()({ok:false});
  await first;
  assert.equal(get('status').textContent,'World saved.');
  const staleSuccess=save(), staleFailure=save();
  get('seed-input').value='B';
  const switching=submit();
  assert.equal(get('state-edits').textContent,'1 edit');
  pending.pop()({ok:false});
  await switching;
  assert.equal(get('load-seed').textContent,'Discard & load');
  assert.equal(get('state-edits').textContent,'1 edit');
  await submit();
  assert.equal(get('state-edits').textContent,'0 edits');
  const saved=get('state-saved').textContent, status=get('status').textContent;
  pending.shift()({ok:true,savedAt:999999});
  pending.shift()({ok:false});
  await Promise.all([staleSuccess,staleFailure]);
  assert.equal(get('state-saved').textContent,saved);
  assert.equal(get('status').textContent,status);
});
