const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
for (const name of ['math','world','items','crafting','textures','combat','hunger','weather','physics','entities',
  'renderer','storage','input','worker-client','chunk-streamer']) require('../js/'+name+'.js');
const V=window.VoxelCraft, I=V.ITEMS;
const {createChunkWorkerHandler}=require('../js/chunk-worker.js');
const initSqlJs=require('../vendor/sql-wasm.js');

for (const mode of ['survival','creative']) test(`${mode} falls through the End void and takes unarmored half-second ticks`,()=>{
  const w=new V.World('abyss','end');
  w.load(3,0);
  const p=new V.Player([52.5,-63,2.5]);
  p.gameMode=mode;
  p.armor=V.ARMOR_SLOTS.map(slot=>V.createStack(I['DIAMOND_'+slot.toUpperCase()]));
  const armor=structuredClone(p.armor);
  while (p.position[1]>=-72 && p.verticalSpeed>-30) p.step(w,new Set());
  assert(p.position[1]<-72);
  assert.equal(p.hp,20);
  for (let n=1;n<=300;n++) {
    assert.equal(p.hp,20-4*Math.floor(n/60));
    if (n<300) p.step(w,new Set());
  }
  assert.equal(p.cause,'Fell out of the world');
  assert.deepEqual(p.armor,armor);
});

test('entities below the void threshold immediately despawn without drops',()=>{
  const w=new V.World('abyss','end'),m=new V.EntityManager(w);
  w.load(3,0);
  m.timer=10;
  const e=m.spawn('cow',52,-81,3);
  m.step(e,.05);
  assert.equal(e.hp,0);
  m.update([52,-80,3],.05,null,()=>assert.fail('void loot'));
  assert.equal(m.entities.length,0);
});

test('Soul Sand reduces grounded walking speed to 60 percent',()=>{
  function walk(block) {
    const w=new V.World('pace','end'),p=new V.Player([5,101.001,8]);
    p.grounded=true;
    for (let z=4;z<=8;z++) w.setBlock(5,100,z,block);
    for (let i=0;i<60;i++) p.step(w,new Set(['KeyW']));
    return 8-p.position[2];
  }
  assert(Math.abs(walk(V.SOUL_SAND)/walk(V.END_STONE)-.6)<1e-8);
});

test('Nether and End use dimension skies without celestial or weather rendering',()=>{
  const colors=[];
  const gl=new Proxy({clearColor:(...args)=>colors.push(args)},{get:(o,k)=>o[k]??(()=>{})});
  const r=Object.assign(Object.create(V.Renderer.prototype),{gl,canvas:{clientWidth:600,clientHeight:400},
    uniforms:{},attributes:[],waterFaces:[],waterSources:[],drawCelestials:assert.fail,drawWeather:assert.fail});
  for (const name of ['nether','end']) r.draw(new V.World('sky',name),[0,0,0],0,0,null,false,[],{weather:new V.WeatherSystem()});
  assert.deepEqual(colors,[[.24,.06,.05,1],[.06,.04,.11,1]]);
});

test('Nether spans two bedrock shells, lava seas, beaches, glowstone and repeating fortresses',()=>{
  const w=new V.World('ember','nether'), seen=new Set();
  for (let cx=-2;cx<=2;cx++) for (let cz=-2;cz<=2;cz++) {
    const data=w.generateChunkData(cx,cz);
    for (const id of data) seen.add(id);
    for (const y of [0,1,2,3,4,123,124,125,126,127]) {
      const i=V.worldIndex(0,y,0);
      assert(data.subarray(i,i+256).every(id=>id===V.BEDROCK));
    }
    for (const y of [-1,128]) assert.equal(data[V.worldIndex(1,y,1)],V.AIR);
    assert(!data.subarray(V.worldIndex(0,32,0)).includes(V.LAVA));
  }
  for (const id of [V.LAVA,V.NETHERRACK,V.SOUL_SAND,V.GLOWSTONE,V.NETHER_BRICKS]) assert(seen.has(id));
  const [x,y,z]=w.spawn().map(Math.floor);
  assert(w.isSolid(x,y-1,z) && !w.isSolid(x,y,z) && !w.isSolid(x,y+1,z));
  for (const center of [-128,0,128]) {
    w.load(V.chunkCoord(center),0);
    assert.equal(w.biomeAt(center,0),'nether_fortress');
    assert.equal(w.getBlock(center,52,0),V.NETHER_BRICKS);
    assert.equal(w.getBlock(center+12,49,0),V.NETHER_BRICKS);
    assert.equal(w.getBlock(center+4,56,4),V.GLOWSTONE);
    assert.equal(w.biomeAt(center+40,40),'nether_wastes');
  }
});

test('End islands have a clear gap, ten capped towers, exit fountain, safe platform and outer city',()=>{
  const w=new V.World('islands','end');
  assert.deepEqual([V.END_ISLAND_RADIUS,V.END_SPAWN_Z,V.END_CITY_X],[64,50,130]);
  assert.deepEqual(w.spawn(),[0,65,V.END_SPAWN_Z]);
  assert.deepEqual(w.portalArrival(0,0),w.spawn());
  for(let x=-2;x<=2;x++) for(let z=-2;z<=2;z++) assert.equal(w.getBlock(x,64,V.END_SPAWN_Z+z),V.OBSIDIAN);
  assert.equal(w.biomeAt(V.END_CITY_X,0),'the_end');
  assert.deepEqual(V.END_TOWERS,Array.from({length:10},(_,i)=>[Math.round(36*Math.cos(i*Math.PI/5)),Math.round(36*Math.sin(i*Math.PI/5))]));
  let count=0;
  for (let cx=-3;cx<=2;cx++) for (let cz=-3;cz<=2;cz++) {
    const {data}=w.load(cx,cz);
    for (let i=data.indexOf(V.END_CRYSTAL);i>=0;i=data.indexOf(V.END_CRYSTAL,i+1)) {
      count++;
      assert.equal(data[i-256],V.BEDROCK);
      assert.equal(data[i-512],V.OBSIDIAN);
      const x=cx*16+i%16,z=cz*16+Math.floor(i/16)%16;
      assert(V.END_TOWERS.some(([tx,tz])=>tx===x && tz===z));
      assert(V.indexY(i)>=77 && V.indexY(i)<=93);
    }
  }
  assert.equal(count,10);
  for (let y=62;y<=65;y++) assert.equal(w.getBlock(0,y,0),V.BEDROCK);
  assert.equal(w.getBlock(3,62,0),V.BEDROCK);
  assert.equal(w.getBlock(7,58,0),V.END_STONE);
  w.load(4,0);
  assert.equal(w.getBlock(V.END_ISLAND_RADIUS,60,0),V.END_STONE);
  assert.equal(w.getBlock(68,60,0),V.AIR);
  assert(w.generateChunkData(5,0).every(id=>id===V.AIR));
  const city=w.load(V.chunkCoord(V.END_CITY_X),0);
  assert(city.data.includes(V.GLOWSTONE));
  for (const y of [62,68,74,80,86,92]) assert.equal(w.getBlock(V.END_CITY_X,y,0),V.PURPUR_BLOCK);
});

for (const dimension of ['nether','end']) test(`${dimension} streamer sends dimension and worker matches synchronous terrain and edits`,()=>{
  const messages=[],handler=createChunkWorkerHandler(V);
  const stream=new V.ChunkStreamer({workerFactory:()=>({postMessage:m=>messages.push(m)})});
  const w=new V.World('same',dimension);
  w.load(0,0);
  stream.reset(w);
  w.importEdits({'-1,0':[[V.worldIndex(3,145,4),V.DRAGON_EGG]]});
  for (const cx of [-1,1,5]) stream.chunkWorkers.queueGenerate(w,cx,0);
  assert.deepEqual(messages.map(m=>m.type),['reset','syncChunk','generate','generate','generate']);
  for (const msg of messages) {
    assert.equal(msg.dimension,dimension);
    const response=handler(msg);
    if (msg.type==='generate') assert.deepEqual(new Uint8Array(response.message.data),w.generateChunkData(msg.cx,msg.cz));
  }
});

function frame(w,x,y,z,width=2,height=3,alongZ=false) {
  for (let i=0;i<width+2;i++) for (let j=0;j<height+2;j++) {
    if (i===0 || i===width+1 || j===0 || j===height+1) w.setBlock(x+(alongZ?0:i),y+j,z+(alongZ?i:0),V.OBSIDIAN);
  }
  return {x,y,z,blockId:V.OBSIDIAN};
}

test('right click validates frames, spends survival supplies, marks urgent edits and preserves creative supplies',t=>{
  const w=new V.World('click'),p=new V.Player([2,155,2]),state=new V.GameState();
  for (const cx of [0,1]) for (const cz of [0,1]) w.attachChunk(cx,cz,new Uint8Array(V.HEIGHT*256));
  const noop=()=>{},canvas={addEventListener:noop},urgent=[],note={};
  const document={pointerLockElement:canvas,addEventListener(k,f){this[k]=f;},getElementById:()=>note};
  t.mock.timers.enable({apis:['setTimeout']});
  const input=V.createInputController({window:{VoxelCraft:V,addEventListener:noop},document,canvas,play:document,
    audio:{unlock:noop},hud:{changed:noop},markUrgentEdit:(x,z)=>urgent.push([x,z])});
  state.phase=V.PHASES.PLAYING;
  state.inventory=[V.createStack(I.FLINT_AND_STEEL)];
  input.bind({state,player:p,world:w,handState:{}});
  const click=target=>{p.target=()=>target;document.mousedown({button:2,preventDefault:noop});};
  const target=frame(w,14,150,2);
  w.setBlock(17,152,2,V.AIR);
  click(target);
  assert.equal(state.inventory[0].durability,64);
  assert.match(note.textContent,/Obsidian frame/);
  w.setBlock(17,152,2,V.OBSIDIAN);
  // Cornerless (10-obsidian) frames must light just like Minecraft.
  w.setBlock(17,154,2,V.AIR);
  click(target);
  assert.equal(state.inventory[0].durability,63);
  assert.equal(urgent.length,6);
  for (const x of [15,16]) for (const y of [151,152,153]) assert.equal(w.getBlock(x,y,2),V.NETHER_PORTAL);
  state.inventory[0]=V.createStack(I.EYE_OF_ENDER,2);
  w.setBlock(4,150,4,V.END_PORTAL_FRAME);
  click({x:4,y:150,z:4,nx:1,nz:0,blockId:V.END_PORTAL_FRAME});
  assert.equal(state.inventory[0].count,1);
  for (let x=5;x<=7;x++) for (let z=3;z<=5;z++) assert.equal(w.getBlock(x,150,z),V.END_PORTAL);
  assert.equal(urgent.length,15);
  p.gameMode='creative';
  state.inventory[0]=V.createStack(I.FLINT_AND_STEEL);
  click(frame(w,3,155,12,6,6,true));
  assert.equal(urgent.length,51);
  assert.equal(state.inventory[0].durability,64);
  assert.match(note.textContent,/portal/);
});

test('portal timer, scaled return frame, cooldown, reuse and End bed return',()=>{
  const state=new V.GameState({seed:'links'}),w=new V.World(state.seed),p=new V.Player([80.5,151,-31.5]);
  assert(w.lightNetherPortal(frame(w,79,150,-32)));
  assert.equal(p.tickPortal(w,.59),null);
  const nether=state.switchDimension(w,p,p.tickPortal(w,.01));
  assert.equal(nether.dimension,'nether');
  const [x,y,z]=p.position.map(Math.floor);
  assert.deepEqual([x,z],[10,-4]);
  for (let i=-1;i<=2;i++) for (let h=-1;h<=3;h++) {
    assert.equal(nether.getBlock(x+i,y+h,z),i<0||i>1||h<0||h>2?V.OBSIDIAN:V.NETHER_PORTAL);
  }
  assert.equal(p.portalCooldown,3);
  p.position[2]++;
  p.tickPortal(nether,1);
  p.position[2]--;
  assert.equal(p.tickPortal(nether,1),null);
  const back=state.switchDimension(nether,p,p.tickPortal(nether,1.6));
  assert.equal(back.dimension,'overworld');
  assert.equal(back.editCount(),w.editCount());
  assert.equal(p.position[1],151);
  back.setBlock(2,150,2,V.BED);
  p.bedSpawn=[2.5,150.6,2.5];
  p.position=[5.5,150,4.5];
  p.tickPortal(back,4);
  back.setBlock(5,150,4,V.END_PORTAL);
  const end=state.switchDimension(back,p,p.tickPortal(back,.6));
  assert.equal(end.dimension,'end');
  assert.deepEqual(p.position,[0,65,V.END_SPAWN_Z]);
  p.tickPortal(end,4);
  end.setBlock(0,65,V.END_SPAWN_Z,V.END_PORTAL);
  state.switchDimension(end,p,p.tickPortal(end,.6));
  assert.deepEqual(p.position,p.bedSpawn);
});

test('dimension edits and chests at identical coordinates survive JSON, local, and reopened SQLite',async()=>{
  const seed='persistent',s=new V.GameState({seed}),p=new V.Player([2,145,2]);
  const w=new V.World(seed),key='2,145,2';
  w.setBlock(2,145,2,V.CHEST);
  w.setBlock(3,145,2,V.DIRT);
  s.chests[key]=[V.createStack(I.BLAZE_ROD,3)];
  const nether=s.switchDimension(w,p,'nether');
  nether.setBlock(2,145,2,V.CHEST);
  nether.setBlock(3,145,2,V.SOUL_SAND);
  s.chests[key]=[V.createStack(I.ENDER_PEARL,7)];
  const snapshot=s.snapshot(nether,p);
  const json=V.parseWorldImport(V.serializeWorldExport(snapshot)).snapshot;
  const local=new V.GameStorage(new Map());
  assert(local.save(json).ok);
  const SQL=await initSqlJs();
  let bytes;
  const sql=new V.SqliteStorage(new SQL.Database(),async data=>{bytes=data;},new V.GameStorage(null));
  assert((await sql.save(snapshot)).ok);
  const reopened=new V.SqliteStorage(new SQL.Database(bytes),undefined,new V.GameStorage(null));
  for (const saved of [json,local.load(seed),reopened.load(seed)]) {
    assert.equal(saved.dimension,'nether');
    assert.deepEqual(saved.dimensionEdits.overworld,w.exportEdits());
    // SQLite returns cells in index order, independent of edit order.
    const restored=new V.World(seed,'nether');
    restored.importEdits(saved.dimensionEdits.nether);
    assert.deepEqual(restored.edits,nether.edits);
    assert.deepEqual(saved.dimensionChests.overworld[key][0],V.createStack(I.BLAZE_ROD,3));
    assert.deepEqual(saved.chests[key][0],V.createStack(I.ENDER_PEARL,7));
  }
  const legacy=V.parseWorldImport(JSON.stringify({version:2,seed,edits:w.exportEdits()})).snapshot;
  assert.equal(legacy.dimension,'overworld');
  assert.deepEqual(legacy.dimensionEdits.overworld,w.exportEdits());
});

test('new items, tiles, recipes, smelting and mining rules',()=>{
  for (let i=0;i<5;i++) assert.equal(V.Textures.getTileForItem(181+i),127+i);
  assert.equal(V.getItemDef(I.BLAZE_ROD).fuelTime,120);
  assert.equal(V.SMELTING_RECIPES[I.NETHERRACK],I.NETHER_BRICKS);
  for (const id of [I.END_PORTAL,I.NETHER_PORTAL]) assert.equal(V.getMiningTime(id,V.createStack(I.DIAMOND_PICKAXE)),Infinity);
  assert.equal(V.getBlockDrop(I.END_CRYSTAL),null);
  assert.deepEqual(V.getBlockDrop(I.DRAGON_EGG),V.createStack(I.DRAGON_EGG));
  for (const [ids,id,count] of [[[I.GRAVEL,I.IRON_INGOT],I.FLINT_AND_STEEL,1],[[I.BLAZE_ROD],I.BLAZE_POWDER,2],
    [[I.BLAZE_POWDER,I.ENDER_PEARL],I.EYE_OF_ENDER,1],[Array(4).fill(I.NETHERRACK),I.NETHER_BRICKS,4],
    [[I.END_STONE,I.EYE_OF_ENDER,I.END_STONE,I.OBSIDIAN,I.OBSIDIAN,I.OBSIDIAN],I.END_PORTAL_FRAME,3]]) {
    const grid=Array.from({length:9},(_,i)=>ids[i]?V.createStack(ids[i]):null);
    if (ids.length===4) {grid[4]=grid[2]; grid[2]=null;}
    assert.deepEqual(V.Crafting.matchGrid(grid,3).result,V.createStack(id,count));
  }
});
