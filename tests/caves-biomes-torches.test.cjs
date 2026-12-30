const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
for (const name of ['math','world','items','crafting','combat','weather','renderer','physics','entities','textures']) {
  require('../js/'+name+'.js');
}
const {createChunkWorkerHandler}=require('../js/chunk-worker.js');
const V=global.VoxelCraft, I=V.ITEMS;

test('seeded biomes produce dunes, grassy woodland, plains and snowy rocky peaks',()=>{
  const w=new V.World('biomes'), other=new V.World('biomes');
  const land={forest:0,plains:0}, trees={forest:0,plains:0};
  let sand=0,snow=0,stone=0;
  for (let cx=-5;cx<=5;cx++) for (let cz=-5;cz<=5;cz++) {
    const data=w.generateChunkData(cx*4,cz*4);
    for (let x=0;x<16;x++) for (let z=0;z<16;z++) {
      const wx=cx*64+x,wz=cz*64+z,h=w.terrain(wx,wz),biome=w.biomeAt(wx,wz);
      assert.equal(biome,other.biomeAt(wx,wz));
      const at=y=>data[V.worldIndex(x,y,z)];
      if (biome==='desert') {
        for (let y=h-3;y<=h;y++) assert.equal(at(y),V.SAND);
        assert.notEqual(at(h+1),V.WOOD);
        sand++;
      } else if (biome==='mountains') {
        if (h>=92 && at(h)!==V.LAVA) { assert.equal(at(h),V.SNOW); snow++; }
        if (at(h)===V.STONE) stone++;
      } else if (h>V.WATER_LEVEL+1) {
        assert.equal(at(h),V.GRASS);
        land[biome]++;
        if (at(h+1)===V.WOOD) trees[biome]++;
      }
    }
  }
  assert(sand && snow && stone);
  assert(trees.plains>0 && trees.forest/land.forest>2*trees.plains/land.plains);
});

test('caves cross chunk boundaries, preserve bedrock and surface layers, and match worker data',()=>{
  const seed='ocean',w=new V.World(seed),worker=createChunkWorkerHandler(V);
  let air=0,seams=0,ocean=0;
  for (let cx=-2;cx<=2;cx++) w.load(cx,0);
  for (let cx=2;cx>=-2;cx--) {
    const reply=worker({type:'generate',seed,worldRev:1,cx,cz:0});
    assert.deepEqual(new Uint8Array(reply.message.data),w.chunkAt(cx,0).data);
    for (let x=cx*16;x<cx*16+16;x++) for (let z=0;z<16;z++) {
      const h=w.terrain(x,z);
      assert.equal(w.getBlock(x,V.MIN_Y,z),V.BEDROCK);
      if (h<V.WATER_LEVEL) { ocean++; assert.equal(w.getBlock(x,h+1,z),V.WATER); }
      for (let y=V.MIN_Y;y<=h;y++) {
        if (w.getBlock(x,y,z)!==V.AIR) continue;
        assert(y>=V.MIN_Y+6 && y<=Math.min(h-3,V.WATER_LEVEL-3));
        air++;
        if (cx>-2 && x===cx*16 && w.getBlock(x-1,y,z)===V.AIR) seams++;
      }
    }
  }
  assert(air>100 && ocean && seams);
});

test('coal above a stick crafts four mineable torches in either inventory column',()=>{
  for (const i of [0,1]) {
    const grid=Array(4).fill(null);
    grid[i]=V.createStack(I.COAL); grid[i+2]=V.createStack(I.STICK);
    assert.deepEqual(V.Crafting.craftOnce(grid,2),V.createStack(V.TORCH,4));
    assert(grid.every(cell=>!cell));
  }
  assert.equal(V.Textures.getTileForItem(I.TORCH),33);
  assert.deepEqual(V.getBlockDrop(I.TORCH,null),V.createStack(V.TORCH));
  assert.equal(V.BLOCK_MINING[I.TORCH].hardness,.05);
});

function empty() {
  const w=new V.World('test');
  for (const cx of [0,1]) w.attachChunk(cx,0,new Uint8Array(256*V.HEIGHT));
  return w;
}

test('torch is a centered emissive post hit by mining rays and ignored by collision',()=>{
  const w=empty();
  w.setBlock(2,1,3,V.TORCH);
  assert(!w.isSolid(2,1,3));
  assert.equal(V.raycast(w,[.5,1.4,3.5],[1,0,0]).blockId,V.TORCH);
  const v=V.buildMesh(w,w.chunkAt(0,0)).opaque[0].vertices;
  const values=i=>[...new Set(v.filter((_,j)=>j%6===i))].sort();
  assert.deepEqual(values(0),[2.4375,2.5625]);
  assert.deepEqual(values(1),[1,1.625]);
  assert.deepEqual(values(2),[3.4375,3.5625]);
  assert.deepEqual(values(5),[1]);
});

test('underground faces brighten across seams and torch light suppresses hostile spawning',()=>{
  const w=empty(),c=w.chunkAt(0,0);
  w.setBlock(14,0,5,V.STONE);
  const top=()=>V.buildMesh(w,c).opaque[0].vertices[53];
  assert.equal(top(),1);
  w.setBlock(14,5,5,V.STONE);
  const dark=top(),allowed=()=>V.canSpawnAt(w,'zombie',14,1,5);
  assert(dark>.4 && dark<.55 && allowed());
  w.setBlock(18,0,5,V.STONE);
  for (const id of [V.TORCH,V.GLOWSTONE,V.LAVA]) {
    c.dirty=false;
    w.setBlock(18,1,5,id);
    assert(c.dirty && top()>dark && !allowed());
    c.dirty=false;
    w.setBlock(18,1,5,V.AIR);
    assert(c.dirty && top()===dark && allowed());
  }
});
