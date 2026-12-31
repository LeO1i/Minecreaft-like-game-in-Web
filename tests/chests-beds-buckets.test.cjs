const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const initSqlJs=require('../vendor/sql-wasm.js');
global.window=global;
for (const file of ['math','world','items','crafting','combat','hunger','drops','weather','textures','renderer',
  'physics','entities','storage','worker-client','audio','chunk-streamer','hud','input']) require(`../js/${file}.js`);
const V=global.VoxelCraft, {ITEMS:I,createStack:stack}=V;
const key='-3,150,2', cell=[-3,150,2], spawn=[-2.5,150.6,2.5];

// Run the real load, picker and input paths without a GPU or animation loop.
async function start(storage=new V.GameStorage(new Map())) {
  const nodes=new Map(), noop=()=>{};
  const element=()=>({children:[],dataset:{},style:{setProperty:noop},setAttribute:noop,
    addEventListener(type,fn){this[type]=fn;},append(...nodes){this.children.push(...nodes);},
    set textContent(value){this.text=value;this.children=[];},get textContent(){return this.text;}});
  function get(id) {
    if (!nodes.has(id)) nodes.set(id,element());
    return nodes.get(id);
  }
  const document={...element(),getElementById:get,querySelector:s=>get(s.slice(1)),createElement:element,
    exitPointerLock(){this.pointerLockElement=null;this.pointerlockchange();}};
  get('picker').hidden=true;
  get('game-canvas').requestPointerLock=()=>{document.pointerLockElement=get('game-canvas');document.pointerlockchange();};
  let session,input;
  const game={...V,SqliteStorage:{open:async()=>storage},Renderer:class {icon(){}},
    createInputController(options){
      input=V.createInputController(options);
      const bind=input.bind;
      input.bind=s=>{session=s;bind(s);};
      return input;
    }};
  const window={...element(),VoxelCraft:game};
  await vm.runInNewContext(fs.readFileSync(require.resolve('../js/main.js'),'utf8'),{
    window,document,URLSearchParams,location:{search:'?seed=pack2'},performance,requestAnimationFrame:noop,
    clearTimeout,setTimeout:(fn,ms)=>setTimeout(fn,ms).unref()});
  get('play').click();
  const {player,world}=session;
  function aim([x,y,z]=cell) {
    player.target=()=>({x,y,z,blockId:world.getBlock(x,y,z),nx:0,ny:1,nz:0});
  }
  aim();
  const use=()=>document.mousedown({button:2,preventDefault:noop});
  const slot=(id,i)=>get(id).children[i];
  return {...session,input,document,storage,get,slot,aim,use};
}

test('all three shaped recipes require a table, consume exact ingredients and preserve gaps',()=>{
  const p=I.PLANKS,w=I.WOOL,i=I.IRON_INGOT;
  for (const [id,pattern] of [[I.CHEST,[p,p,p,p,null,p,p,p,p]], [I.BED,[w,w,w,p,p,p]],
    [I.BUCKET,[i,null,i,null,i,null]]]) {
    const grid=Array.from({length:9},(_,k)=>pattern[k]?stack(pattern[k]):null);
    assert(!V.Crafting.listCraftable(grid,2).some(r=>r.result.id===id));
    assert.deepEqual(V.Crafting.craftOnce(grid,3),stack(id));
    assert(grid.every(s=>!s));
  }
  assert.equal(V.Crafting.craftOnce(Array.from({length:9},()=>stack(p)),3),null);
  assert.deepEqual([I.CHEST,I.BED,I.BUCKET,I.WATER_BUCKET,I.LAVA_BUCKET].map(V.Textures.getTileForItem),[34,37,122,123,124]);
});

test('chest latch faces +Z; bed mesh and raycast stop at the blanket',()=>{
  const world=new V.World('mesh'), chunk=world.load(0,0);
  chunk.data.fill(0);
  world.setBlock(2,1,2,I.CHEST);
  world.setBlock(4,1,2,I.BED);
  const {vertices:v}=V.buildMesh(world,chunk).opaque[0],tiles=[];
  for (let j=0;j<v.length;j+=24) tiles.push(Math.floor(v[j+3]*16)+16*Math.floor(v[j+4]*16));
  assert.deepEqual(tiles,[35,35,34,34,36,35,38,38,37,11,38,38]);
  assert.equal(Math.max(...v.slice(144).filter((_,j)=>j%6===1)),1.5625);
  assert.equal(V.raycast(world,[4.5,3,2.5],[0,-1,0]).distance,1.4375);
});

test('placed chest supports swap, merge, split, right-drag across grids, retrieval and durable drops',async()=>{
  const {world,state,aim,use,slot,get,document,input,drops}=await start();
  const inv=state.inventory;
  inv.fill(null);
  inv[0]=stack(I.CHEST); inv[1]=stack(I.DIRT,10); inv[2]=stack(I.IRON_AXE,1,42);
  world.setBlock(-3,149,2,I.STONE);
  aim([-3,149,2]); use();
  assert.equal(world.getBlock(...cell),I.CHEST);
  assert.equal(inv[0],null);
  aim(); use();
  const chest=state.chests[key];
  assert.equal(get('chest').children.length,27);
  assert(get('workbench').hidden && get('recipe-book').hidden);
  const click=(id,i)=>slot(id,i).onclick({});
  click('belt',1); click('chest',26);
  click('belt',2); click('chest',26); click('chest',0);
  assert.deepEqual(chest[26],stack(I.IRON_AXE,1,42));
  slot('chest',0).mousedown({button:2,preventDefault(){}});
  assert.deepEqual(chest[0],stack(I.DIRT,5));
  for (const id of ['chest','backpack','belt','chest']) slot(id,1).mouseenter({buttons:2});
  document.mouseup({button:2});
  assert.deepEqual([chest[1],inv[10],inv[1]],Array(3).fill(stack(I.DIRT)));
  click('chest',0);
  assert.deepEqual(chest[0],stack(I.DIRT,7));
  get('close-picker').onclick(); use();
  click('chest',1); click('belt',1);
  assert.deepEqual(inv[1],stack(I.DIRT,2));
  get('close-picker').onclick();
  input.mine(20);
  assert.equal(state.chests[key],undefined);
  assert.deepEqual(drops.drops.map(d=>[d.itemId,d.count,d.durability]),[[I.CHEST,1,null],[I.DIRT,7,null],[I.IRON_AXE,1,42]]);
  for (const d of drops.drops) assert.deepEqual([d.x,d.y,d.z],[-2.5,150.5,2.5]);
});

test('saving mid-transfer preserves a single copy and leaves the live gesture intact',async()=>{
  const {world,state,use,slot,storage,document}=await start();
  world.setBlock(...cell,I.CHEST);
  state.inventory.fill(null);
  use();
  const slots=state.chests[key];
  slots[0]=stack(I.COAL,8);
  slot('chest',0).mousedown({button:2,preventDefault(){}});
  document.hidden=true;
  document.visibilitychange();
  const saved=storage.load('pack2');
  assert.deepEqual(saved.inventory[0],stack(I.COAL,4));
  assert.deepEqual(saved.chests[key][0],stack(I.COAL,4));
  assert.equal(state.inventory[0],null);
  slot('chest',0).onclick({});
  assert.deepEqual(slots[0],stack(I.COAL,8));
});

test('daytime sets spawn; night and daytime thunder clear immediately at dawn',async()=>{
  const {world,state,weather,player,get,use}=await start();
  world.setBlock(...cell,I.BED);
  weather.setPhase(.25); use();
  assert.deepEqual(player.bedSpawn,spawn);
  assert.equal(weather.dayPhase,.25);
  assert.equal(get('bed-note').textContent,'Respawn point set');
  assert(state.dirty);
  for (const [phase,type] of [[.75,'rain'],[.25,'thunder']]) {
    weather.setPhase(phase); weather.setWeather(type); weather.intensity=weather.lightningFlash=1;
    use();
    assert.equal(weather.getTimeLabel(),'Dawn');
    assert(weather.timeOfDay>.5);
    assert.deepEqual([weather.type,weather.intensity,weather.lightningFlash],['clear',0,0]);
  }
  world.unload(-1,0);
  player.respawn(world);
  assert.deepEqual(player.position,spawn);
  assert.equal(player.bedMissing,false);
  for (let i=0;i<12;i++) player.update(world,new Set(),1/60);
  assert(player.grounded);
  assert(Math.abs(player.position[1]-150.5625)<.002);
  assert.deepEqual(player.bedSpawn,spawn);
  world.setBlock(...cell,V.AIR);
  world.spawn=()=>[4,5,6];
  player.respawn(world);
  assert.deepEqual(player.position,[4,5,6]);
  assert.equal(player.bedSpawn,null);
  assert.equal(player.bedMissing,true);
  player.respawn(world);
  assert.equal(player.bedMissing,false);
});

test('snapshot copies, JSON import, local save and reopened SQLite restore bed position and chest slots',async()=>{
  const {state,world,player}=await start();
  world.setBlock(...cell,I.BED);
  world.setBlock(-4,150,2,I.CHEST);
  player.position=[...spawn]; player.bedSpawn=[...spawn];
  const slots=state.chests['-4,150,2']=Array(27).fill(null);
  slots[26]=stack(I.IRON_AXE,1,13);
  const snapshot=state.snapshot(world,player);
  slots[26].durability=5; player.bedSpawn[0]=0;
  const parsed=V.parseWorldImport(V.serializeWorldExport(snapshot)).snapshot;
  const local=new V.GameStorage(new Map());
  assert(local.importSnapshot(parsed).ok);
  const SQL=await initSqlJs();
  let bytes;
  const sql=new V.SqliteStorage(new SQL.Database(),async data=>{bytes=data;},new V.GameStorage(null));
  assert((await sql.save(local.load('pack2'))).ok);
  const reopened=new V.SqliteStorage(new SQL.Database(bytes),undefined,new V.GameStorage(null));
  const loaded=await start(reopened);
  assert.deepEqual([...loaded.player.position],spawn);
  assert.deepEqual(loaded.player.bedSpawn,spawn);
  assert.equal(loaded.world.getBlock(-4,150,2),I.CHEST);
  assert.deepEqual(loaded.state.chests['-4,150,2'][26],stack(I.IRON_AXE,1,13));
  sql.db.close(); reopened.db.close();
});

test('invalid chest keys, stacks and bed coordinates are discarded; chest size and limits are enforced',()=>{
  const raw={version:2,seed:'x',player:{position:spawn,yaw:0,pitch:0,bedSpawn:[1,2]},
    chests:{bad:[], '1,2':[], '1,2,3':{}, [key]:[stack(999),stack(I.BUCKET,99),...Array(30).fill(stack(I.COAL))]}};
  const {snapshot:s}=V.parseWorldImport(JSON.stringify(raw));
  assert.deepEqual(Object.keys(s.chests),[key]);
  assert.equal(s.chests[key].length,27);
  assert.deepEqual(s.chests[key].slice(0,2),[null,stack(I.BUCKET,16)]);
  assert.equal(s.player.bedSpawn,undefined);
});

for (const [fluid,filled] of [[V.WATER,I.WATER_BUCKET],[V.LAVA,I.LAVA_BUCKET]]) {
  test(`${V.blocks[fluid].name} bucket ignores flow, scoops a source, pours onto a face and replaces flowing liquid`,async()=>{
    const {state,world,use,aim}=await start();
    const inv=state.inventory;
    inv[0]=stack(I.BUCKET);
    world.setBlock(...cell,fluid,1); use();
    assert.equal(world.getFluidLevel(...cell),1);
    assert.deepEqual(inv[0],stack(I.BUCKET));
    world.setBlock(...cell,fluid,0); use();
    assert.equal(world.getBlock(...cell),V.AIR);
    assert.deepEqual(inv[0],stack(filled));
    assert(world.chunkAt(-1,0).urgent);
    world.setBlock(-3,149,2,I.STONE); aim([-3,149,2]); use();
    assert.equal(world.getBlock(...cell),fluid);
    assert.equal(world.getFluidLevel(...cell),0);
    assert.deepEqual(inv[0],stack(I.BUCKET));
    aim(); use(); world.setBlock(...cell,fluid,2); use();
    assert.equal(world.getFluidLevel(...cell),0);
    assert.deepEqual(inv[0],stack(I.BUCKET));
  });
}

test('stacked buckets fill a free slot or drop overflow; lava fuels smelting',async()=>{
  const {world,state,use,drops}=await start();
  const inv=state.inventory;
  inv.fill(null); inv[0]=stack(I.BUCKET,3);
  world.setBlock(...cell,V.LAVA); use();
  assert.deepEqual([inv[0],inv[1]],[stack(I.BUCKET,2),stack(I.LAVA_BUCKET)]);
  inv.fill(stack(I.STONE,64),2);
  world.setBlock(...cell,V.WATER); use();
  assert.deepEqual(inv[0],stack(I.BUCKET));
  assert.equal(drops.drops[0].itemId,I.WATER_BUCKET);
  assert.equal(V.getItemDef(I.LAVA_BUCKET).fuelTime,1000);
  assert.deepEqual(V.Crafting.smeltOnce(stack(I.IRON_ORE),inv[1]).result,stack(I.IRON_INGOT));
});
