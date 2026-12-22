const assert = require('node:assert/strict');
const { test } = require('node:test');

global.window = global;
for (const module of ['math','world','items','combat','hunger','entities','storage']) require('../js/' + module + '.js');
const V = window.VoxelCraft;
const size = V.CHUNK_SIZE, layer = size * size;

test('expanded chunks have unbreakable bedrock and deterministic caves below intact roofs', () => {
  assert.equal(V.HEIGHT, 112);
  assert.equal(V.WATER_LEVEL, 36);
  const world = new V.World('atlas');
  const limits = new Map([
    [V.COAL_ORE,72], [V.COPPER_ORE,72], [V.IRON_ORE,54], [V.LAPIS_ORE,54],
    [V.GOLD_ORE,34], [V.REDSTONE_ORE,34], [V.DIAMOND_ORE,20], [V.EMERALD_ORE,20], [V.LAVA,10]
  ]);
  const seen = new Set();
  let caves = 0, water = 0;
  for (const [cx,cz] of [[-1,0],[0,0],[1,0],[39,37],[-4,-3],[8,8]]) {
    const { data } = world.load(cx,cz);
    assert.equal(data.length, layer * 112);
    assert.deepEqual(data, new V.World('atlas').generateChunkData(cx,cz));
    for (let i=0; i<layer; i++) {
      const x = cx*size + i%size, z = cz*size + Math.floor(i/size);
      const h = world.terrain(x,z);
      assert.equal(data[i], V.BEDROCK);
      for (let y=1; y<=h; y++) {
        const id = data[y*layer+i];
        if (limits.has(id)) {
          assert(y <= limits.get(id), `${V.blocks[id].name} at ${y}`);
          seen.add(id);
        }
        if (y >= h-3) assert(V.blocks[id].solid);
        if (id === V.AIR && y < 30) caves++;
      }
      if (h < V.WATER_LEVEL) {
        water++;
        assert.equal(data[(h+1)*layer+i], V.WATER);
      }
    }
  }
  assert.equal(world.setBlock(0,0,0,V.AIR), false);
  assert(caves > 100);
  assert(water > 0);
  assert.deepEqual(seen, new Set(limits.keys()));
});

test('exposed natural lava flows into a cave without player edits', () => {
  const world = new V.World('mining');
  const {data,fluid} = world.load(-5,-1);
  const opening = data.findIndex((id,i) => id === V.AIR && data[i+layer] === V.LAVA);
  assert(opening >= 0);
  assert.equal(world.editCount(), 0);
  world.tickFluids(.65);
  assert.equal(data[opening], V.LAVA);
  assert.equal(fluid[opening], V.FALLING_FLUID);
});

test('seeded climate spans all six biomes with smooth chunk boundaries and snow caps', () => {
  const world = new V.World('atlas'), copy = new V.World('atlas');
  const names = { plains:'Plains', forest:'Forest', desert:'Desert', snowy_peaks:'Snowy Peaks', taiga:'Taiga', swamp:'Swamp' };
  const seen = new Set();
  let summit = 0;
  for (let x=-768; x<=768; x+=size) for (let z=-768; z<=768; z+=size) {
    const biome = world.biomeAt(x,z);
    assert.deepEqual(biome, copy.biomeAt(x,z));
    assert.equal(biome.name, names[biome.id]);
    for (const v of [biome.temperature,biome.moisture]) assert(v >= 0 && v <= 1);
    seen.add(biome.id);
    const h = world.terrain(x,z);
    assert(Math.abs(h-world.terrain(x-1,z)) <= 5);
    assert(Math.abs(h-world.terrain(x,z-1)) <= 5);
    if (biome.id === 'snowy_peaks' && h > summit) {
      summit = h;
      if (h >= 85) {
        world.load(x/size,z/size);
        assert.equal(world.getBlock(x,h,z), V.SNOW);
      }
    }
  }
  assert.deepEqual(seen, new Set(Object.keys(names)));
  assert(summit >= 85 && summit <= 100);
});

test('spawn has a solid floor and dry headroom, even in open water with a blocked origin', () => {
  for (let i=0; i<32; i++) {
    const w = new V.World('spawn-' + i);
    if (!i) {
      w.terrain = () => 30;
      w.setBlock(0,V.HEIGHT-1,0,V.BEDROCK);
    }
    const [x,y,z] = w.spawn().map(Math.floor);
    assert(y > V.WATER_LEVEL && y+1 < V.HEIGHT);
    assert(w.isSolid(x,y-1,z));
    assert.equal(w.getBlock(x,y,z), V.AIR);
    assert.equal(w.getBlock(x,y+1,z), V.AIR);
  }
});

test('local and reopened SQLite snapshots preserve the highest layer and player position', async () => {
  const seed = 'summit', world = new V.World(seed);
  world.setBlock(-1,111,-1,V.GLASS);
  const player = { position:[0,112,0], yaw:0, pitch:0 };
  const snapshot = new V.GameState({seed}).snapshot(world,player);
  assert.equal(snapshot.worldHeight, 112);
  assert(V.isValidPlayerPosition([0,128,0]));
  assert(!V.isValidPlayerPosition([0,129,0]));
  const map = new Map();
  const local = new V.GameStorage({getItem:k=>map.get(k), setItem:(k,v)=>map.set(k,v)});
  const SQL = await require('../vendor/sql-wasm.js')();
  const sqlite = db => new V.SqliteStorage(db,undefined,new V.GameStorage(null));
  const sql = sqlite(new SQL.Database());
  for (const store of [local,sql]) {
    assert((await store.save(snapshot)).ok);
    const saved = (store === sql ? sqlite(new SQL.Database(sql.db.export())) : local).load(seed);
    assert.equal(saved.worldHeight, 112);
    assert.deepEqual(saved.player.position, player.position);
    assert.deepEqual(saved.edits, {'-1,-1':[[112*layer-1,V.GLASS]]});
  }
});

test('legacy saves preserve buildings and survival state and relocate buried mobs', () => {
  for (const worldHeight of [undefined,48]) {
    const raw = { version:1, seed:'legacy', worldHeight, selected:2, hotbar:[V.WOOD,V.GLASS],
      inventory:[V.createStack(V.ITEMS.BREAD,5)], armor:[V.createStack(V.ITEMS.IRON_HELMET,1,42)],
      player:{position:[3.5,47,3.5],yaw:1,pitch:0,hp:8,hunger:13,saturation:2},
      drops:[{itemId:V.ITEMS.BREAD,count:2,durability:null,x:4,y:47,z:4,age:13}],
      entities:[{id:7,species:'pig',x:.5,y:1,z:.5,yaw:1,hp:5}],
      edits:{'0,0':[[layer,V.WOOD],[46*layer+3*size+3,V.WOOD],[48*layer-1,V.GLASS],[48*layer,V.WOOD]]} };
    const saved = new V.GameStorage({getItem:()=>JSON.stringify(raw)}).load(raw.seed);
    assert.equal(saved.worldHeight,V.HEIGHT);
    assert.equal(saved.selected,2);
    assert.deepEqual(saved.hotbar.slice(0,2),raw.hotbar);
    assert.deepEqual(saved.inventory[0],raw.inventory[0]);
    assert.deepEqual(saved.armor[0],raw.armor[0]);
    assert.deepEqual(saved.drops,raw.drops);
    assert.deepEqual(saved.entities,raw.entities);
    for (const [field,value] of Object.entries(raw.player)) assert.deepEqual(saved.player[field],value);
    const world = new V.World(raw.seed);
    assert.equal(world.importEdits(saved.edits), 3);
    const [pig] = new V.EntityManager(world,saved.entities).entities;
    assert.equal(pig.hp,5);
    assert.ok(pig.y>1 && !world.isSolid(0,pig.y,0));
    assert.equal(world.getBlock(3,46,3), V.WOOD);
    assert.equal(world.getBlock(size-1,47,size-1), V.GLASS);
  }
});

test('unsupported and malformed save heights are rejected', () => {
  for (const worldHeight of [0,-1,999,48.5,'bad','48','112',null,false,{},[]]) {
    const raw = {version:1,seed:'invalid',worldHeight};
    const store = new V.GameStorage({getItem:()=>JSON.stringify(raw)});
    assert.equal(store.load(raw.seed),null);
    assert.deepEqual(store.save(raw),{ok:false,reason:'invalid'});
  }
});
