const assert = require('node:assert/strict');
const { test } = require('node:test');

global.window = global;
const initSqlJs = require('../vendor/sql-wasm.js');
for (const module of ['math', 'world', 'renderer', 'physics', 'entities','storage']) require('../js/' + module + '.js');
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
  assert.equal(world.getBlock(-1, 0, 0), V.BEDROCK);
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
  assert.deepEqual(loaded.player, { position: [2.5, 30.001, -1.5], yaw: 1.25, pitch: -0.3, hp:20 });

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

function flat() {
  const w=new V.World('flat');
  const c=w.load(0,0);
  c.data.fill(V.AIR);
  c.data.fill(V.GRASS,0,256);
  return w;
}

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
  const world=flat(), player=new V.Player([3,1,3]), animals=new V.EntityManager(world);
  for (const type of Object.keys(V.species)) animals.spawn(type,2,1,2);
  world.setBlock(1,1,1,V.LAVA,2);
  const state=new V.GameState({seed:'new',selected:9});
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
  assert.equal(saved.player.hp,13);
  assert.equal(saved.selected,9);
  assert.deepEqual(saved.hotbar,[1,2,3,9,10,4,12,7,21]);
  assert.deepEqual(saved.edits,world.exportEdits());
  assert.deepEqual(saved.entities.map(e=>e.species),Object.keys(V.species));
  assert.deepEqual(restored.load('old').edits,{'1,1':[[400,3]]});
  assert(await restored.clear('old'));
  assert.equal(restored.load('old'),null);
  assert.equal(restored.load('new').entities.length,4);
  assert(await restored.clear('new'));
  for (const table of ['worlds','world_entities','block_edits']) assert.deepEqual(restored.db.exec('SELECT * FROM '+table),[]);
});

test('21 buildable blocks, ore depths, bedrock, snow and lava pools',()=>{
  assert.equal(V.blocks.length,22);
  const w=new V.World('mining'), seen=new Set();
  for (let cx=-5;cx<6;cx++) for (let cz=-3;cz<4;cz++) {
    w.load(cx,cz).data.forEach((id,i)=>{
      const y=i>>8;
      if (!y) assert.equal(id,V.BEDROCK);
      if (id>=14 && id<=17) assert(y<=[28,22,14,10][id-14]);
      if (id===V.LAVA && y<20) assert(y>=3 && y<=7);
      seen.add(id);
    });
  }
  for (const id of [8,14,15,16,17,19,20]) assert(seen.has(id));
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

test('passive spawns use loaded grass, float, burn and restore',()=>{
  const w=flat(), manager=new V.EntityManager(w);
  for (let x=-2;x<=2;x++) for(let z=-2;z<=2;z++) {
    const c=w.load(x,z); c.data.fill(0); c.data.fill(V.GRASS,256,512);
  }
  for(let i=0;i<4;i++) manager.populate([0,1,0]);
  assert.deepEqual(manager.entities.map(e=>e.species),['cow','pig','chicken','sheep']);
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
  run(4); assert.equal(p.hp,15);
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
  w.load(-10,-10);
  assert.equal(w.editCount(),0);
  assert.equal(w.getBlock(-153,22,-146),V.LAVA);
  assert.equal(w.getBlock(-154,22,-146),V.AIR);
  w.tickFluids(.65);
  assert.equal(w.getBlock(-154,22,-146),V.LAVA);
  assert.equal(w.getFluidLevel(-154,22,-146),1);
});

test('fallback spawn avoids stacked bedrock and creates a safe floor above lava',()=>{
  const w=new V.World('ocean');
  w.terrain=()=>5;
  for (const [y,id] of [[17,V.LAVA],[18,V.BEDROCK],[19,V.BEDROCK],[20,V.STONE],[21,V.LAVA]]) w.setBlock(0,y,0,id);
  const [x,y,z]=w.spawn().map(Math.floor);
  assert(y>=2 && w.isSolid(x,y-1,z));
  assert.equal(w.getBlock(x,y,z),V.AIR);
  assert.equal(w.getBlock(x,y+1,z),V.AIR);
  assert.equal(w.getBlock(0,19,0),V.BEDROCK);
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
async function menu({store,fetch}={}) {
  const fs=require('node:fs'), vm=require('node:vm');
  const nodes=new Map();
  function element() {
    return {dataset:{},append(){},setAttribute(){},querySelector(){},
      addEventListener(type,callback){ this[type]=callback; }};
  }
  function get(id) {
    if (!nodes.has(id)) nodes.set(id,element());
    return nodes.get(id);
  }
  const game={...V,Renderer:class { icon(){} dispose(){} }};
  const window={VoxelCraft:game,localStorage:memoryLocal().backend,addEventListener(){}};
  const document={createElement:element,getElementById:get,querySelector:q=>get(q.slice(1)),addEventListener(){}};
  const context=vm.createContext({window,document,location:{search:'?seed=A'},URLSearchParams,
    performance,setTimeout,clearTimeout,fetch,requestAnimationFrame(){}});
  const run=name=>vm.runInContext(fs.readFileSync(require.resolve('../js/'+name+'.js'),'utf8'),context);
  run('storage');
  if (store) game.SqliteStorage.open=async()=>store;
  await run('main');
  return get;
}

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
  const submit=()=>get('seed-form').submit({preventDefault(){}});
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
