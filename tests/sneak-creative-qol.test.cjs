const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const initSqlJs=require('../vendor/sql-wasm.js');
global.window=global;
for (const file of ['math','world','items','crafting','combat','hunger','drops','weather','textures','renderer',
  'physics','entities','storage','worker-client','audio','chunk-streamer','hud','input']) require(`../js/${file}.js`);
const V=global.VoxelCraft,{ITEMS:I,createStack:stack}=V;
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const flat={getBlock:(_,y)=>y<1?I.STONE:V.AIR,isSolid:(_,y)=>y<1,chunkAt:()=>true};
function steps(player,keys,n,world=flat) {
  for (let i=0;i<n;i++) player.step(world,keys);
}

// Exercise the real world loader and controllers with a small DOM and manual physics steps.
async function start(storage=new V.GameStorage(new Map())) {
  const nodes=new Map(),noop=()=>{};
  const element=()=>({children:[],dataset:{},style:{setProperty:noop},setAttribute:noop,focus:noop,
    addEventListener(type,fn){this[type]=fn;},append(...nodes){this.children.push(...nodes);},
    set textContent(v){this.text=v;this.children=[];},get textContent(){return this.text;}});
  function get(id) {
    if (!nodes.has(id)) nodes.set(id,element());
    return nodes.get(id);
  }
  const document={...element(),getElementById:get,querySelector:s=>get(s.slice(1)),createElement:element,
    exitPointerLock(){this.pointerLockElement=null;this.pointerlockchange();}};
  get('picker').hidden=true;
  get('game-canvas').requestPointerLock=()=>{document.pointerLockElement=get('game-canvas');document.pointerlockchange();};
  let session,input,hud,audio;
  const game={...V,SqliteStorage:{open:async()=>storage},Renderer:class {icon(){}},
    createInputController(options){
      ({hud,audio}=options);
      input=V.createInputController(options);
      const bind=input.bind;
      input.bind=s=>{session=s;bind(s);};
      return input;
    }};
  await vm.runInNewContext(fs.readFileSync(require.resolve('../js/main.js'),'utf8'),{
    window:{...element(),VoxelCraft:game},document,URLSearchParams,location:{search:'?seed=pack4'},performance,
    requestAnimationFrame:noop,clearTimeout,setTimeout:noop});
  get('play').click();
  const key=(code,timeStamp,extra={})=>{
    let prevented=false;
    document.keydown({code,timeStamp,preventDefault(){prevented=true;},...extra});
    return prevented;
  };
  const up=code=>document.keyup({code,preventDefault:noop});
  const click=button=>document.mousedown({button,preventDefault:noop});
  const release=button=>document.mouseup({button,preventDefault:noop});
  const slot=(group,i,shiftKey=true)=>get(group).children[i].onclick({shiftKey});
  const aim=(x=2,y=180,z=2)=>{
    session.world.load(V.chunkCoord(x),V.chunkCoord(z));
    session.player.target=()=>({x,y,z,nx:0,ny:1,nz:0,blockId:session.world.getBlock(x,y,z),distance:3});
  };
  return {...session,input,hud,audio,get,key,up,click,release,slot,aim};
}

test('both Shift keys lower the eye, slow movement and guard both axes at a ledge',()=>{
  const island={...flat,isSolid:(x,y,z)=>!x && !z && y===0};
  for (const [shift,move,axis] of [['ShiftLeft','KeyD',0],['ShiftRight','KeyS',2]]) {
    const p=new V.Player([.5,1.001,.5]),keys=new Set([shift,move,'ControlLeft']);
    p.grounded=true;
    steps(p,keys,24,island);
    near(p.eye()[1]-p.position[1],1.27);
    near(p.position[axis],.8);
    assert(p.sneaking && !p.sprinting);
    steps(p,keys,240,island);
    assert(p.grounded && p.position[axis]>=1.28 && p.position[axis]<1.3);
    keys.delete(shift);
    steps(p,keys,24,island);
    assert(p.position[1]<1);
    near(p.eye()[1]-p.position[1],1.62);
  }
});

test('Ctrl and double W sprint; repeats, slow taps and releasing W do not latch sprint',async()=>{
  const {player:p,key,up,input}=await start();
  p.position=[0,1,0];
  const sprint=()=>{steps(p,input.keys,1);return p.sprinting;};
  key('KeyW',0);key('KeyW',100,{repeat:true});assert(!sprint());up('KeyW');
  key('KeyW',301);assert(!sprint());up('KeyW');
  key('KeyW',601);assert(sprint());up('KeyW');
  key('KeyW',700);assert(!sprint());
  for (const ctrl of ['ControlLeft','ControlRight']) {
    key(ctrl);assert(sprint());up(ctrl);assert(!sprint());
  }
});

test('menu mode, G and F4 synchronize state, save changes and stop flight',async()=>{
  const {player,state,get,key}=await start();
  assert.equal(state.gameMode,'survival');
  get('toggle-gamemode').onclick();
  assert.equal(get('toggle-gamemode').textContent,'Mode: Creative');
  assert.equal(player.gameMode,'creative');assert(state.dirty);
  player.flying=true;
  assert(key('F4'));assert(!player.flying);
  assert.equal(get('bed-note').textContent,'Survival mode');
  key('KeyG');key('KeyG',1,{repeat:true});
  assert.equal(state.gameMode,'creative');
});

test('Creative and broken bottom bedrock survive JSON, local storage and reopened SQLite',async()=>{
  const {world,player,state,key,aim,click}=await start();
  key('KeyG');aim(-1,V.MIN_Y,2);
  assert.equal(world.getBlock(-1,V.MIN_Y,2),I.BEDROCK);
  click(0);assert.equal(world.getBlock(-1,V.MIN_Y,2),V.AIR);
  const snapshot=state.snapshot(world,player);
  for (const gameMode of [undefined,'unknown']) {
    assert.equal(V.parseWorldImport(JSON.stringify({...snapshot,gameMode})).snapshot.gameMode,'survival');
  }
  const local=new V.GameStorage(new Map());
  assert(local.importSnapshot(V.parseWorldImport(V.serializeWorldExport(snapshot)).snapshot).ok);
  assert.equal(local.load('pack4').gameMode,'creative');
  const SQL=await initSqlJs();
  let bytes;
  const sql=new V.SqliteStorage(new SQL.Database(),async data=>{bytes=data;},new V.GameStorage(null));
  assert((await sql.save(local.load('pack4'))).ok);
  const reopened=new V.SqliteStorage(new SQL.Database(bytes),undefined,new V.GameStorage(null));
  const loaded=await start(reopened);
  assert.equal(loaded.state.gameMode,'creative');assert.equal(loaded.player.gameMode,'creative');
  loaded.world.load(-1,0);assert.equal(loaded.world.getBlock(-1,V.MIN_Y,2),V.AIR);
  sql.db.close();reopened.db.close();
});

test('double Space toggles flight, hover, ascent, sprint, descent and automatic landing',async()=>{
  const {key,up,player:p,input}=await start();
  const tap=t=>{key('Space',t);up('Space');};
  tap(0);tap(200);assert(!p.flying);
  key('KeyG');p.position=[0,2,0];
  tap(400);tap(751);assert(!p.flying);
  key('Space',1101);assert(p.flying);key('KeyW');
  steps(p,input.keys,120);near(p.position[1],9.5);near(p.position[2],-9.5);
  up('Space');key('ControlRight');steps(p,input.keys,120);near(p.position[2],-24);near(p.position[1],9.5);
  tap(1500);tap(1700);assert(!p.flying);
  tap(2000);tap(2200);key('ShiftRight');steps(p,input.keys,120);near(p.position[1],2);
  steps(p,input.keys,24);assert(!p.flying && p.grounded);
});

test('Creative blocks damage, fall, hunger, exhaustion, drowning and lava effects',()=>{
  const p=new V.Player([0,25,0]);p.gameMode='creative';
  const hunger={...p.hunger};
  p.hurt(50,'damage');steps(p,new Set(['ControlRight','KeyW']),350);
  for (const id of [I.WATER,I.LAVA]) steps(p,new Set(['Space']),1500,{...flat,getBlock:()=>id});
  assert.equal(p.hp,20);assert.equal(p.air,10);assert.deepEqual(p.hunger,hunger);
});

test('hostiles drop pursuit and fuse without hitting or shooting a Creative player',()=>{
  const animals=new V.EntityManager(flat),p=new V.Player([1.5,1,.5]);
  p.gameMode='creative';animals.timer=100;
  for (const type of ['zombie','skeleton','spider','creeper']) {
    const e=animals.spawn(type,.5,1,.5);e.moving=true;e.fuse=1;
  }
  p.hurt=p.applyKnockback=animals.fireArrow=()=>assert.fail('hostile action');
  for (let i=0;i<80;i++) animals.update(p.position,.025,p,null,{timeOfDay:0});
  assert.equal(animals.entities.length,4);
  for (const e of animals.entities) assert(!e.moving && !e.fuse && e.x===.5);
});

test('instant Creative breaks refresh meshes, preserve tools and drop only chest contents',async()=>{
  const {world,aim,key,click,state,audio,drops}=await start();
  key('KeyG');aim();const sounds=[];audio.playBlockBreak=id=>sounds.push(id);
  state.inventory[0]=stack(I.IRON_AXE,1,5);
  for (const id of [I.STONE,I.BEDROCK,I.WATER,I.CHEST]) {
    world.setBlock(2,180,2,id);
    if (id===I.CHEST) state.chests['2,180,2']=[stack(I.COAL,7)];
    click(0);assert.equal(world.getBlock(2,180,2),V.AIR);
    assert(world.chunkAt(0,0).urgent);
  }
  assert.deepEqual(sounds,[I.STONE,I.BEDROCK,I.WATER,I.CHEST]);
  assert.equal(state.inventory[0].durability,5);assert.equal(state.chests['2,180,2'],undefined);
  assert.deepEqual(drops.drops.map(d=>[d.itemId,d.count]),[[I.COAL,7]]);
});

test('Creative placement, bucket use and bow shots preserve stacks with or without arrows',async()=>{
  const {world,aim,key,click,release,state,player,animals}=await start();
  key('KeyG');aim();world.setBlock(2,180,2,I.STONE);
  const inv=state.inventory;inv.fill(null);
  for (const [id,result] of [[I.PLANKS,I.PLANKS],[I.WATER_BUCKET,I.WATER]]) {
    inv[0]=stack(id);click(2);assert.equal(world.getBlock(2,181,2),result);assert.deepEqual(inv[0],stack(id));
    world.setBlock(2,181,2,V.AIR);
  }
  inv[0]=stack(I.BOW,1,2);click(2);release(2);
  player.attackCooldown=0;inv[1]=stack(I.ARROW,3);click(2);release(2);
  assert.equal(animals.arrows.length,2);assert.equal(inv[1].count,3);assert.equal(inv[0].durability,2);
});

test('Creative Catalog lists all items, filters, grants, trashes and yields to stations',async()=>{
  const {key,get,slot,state,hud}=await start();
  key('KeyG');state.inventory.fill(null);key('KeyE');
  const list=get('creative-items'),search=get('creative-search'),filter=get('creative-filter');
  assert.equal(list.children.length,Object.keys(V.ITEM_DEFS).length);
  search.value='diAMond';search.oninput();filter.value='Materials';filter.onchange();
  assert.equal(list.children.length,1);
  key('KeyE',0,{target:search});assert(!get('picker').hidden);
  slot('creative-items',0,false);slot('belt',0,false);assert.deepEqual(state.inventory[0],stack(I.DIAMOND,64));
  slot('creative-items',0);assert.deepEqual(state.inventory[1],stack(I.DIAMOND,64));
  assert.equal(get('creative-trash').disabled,true);
  slot('belt',0,false);
  assert.equal(get('creative-trash').disabled,false);
  get('creative-trash').onclick();assert(get('drag-cursor').hidden);
  assert.equal(get('creative-trash').disabled,true);
  assert.equal(get('craft-note').textContent,'Cleared carried stack');
  for (const station of [I.CHEST,I.CRAFTING_TABLE,I.FURNACE]) {
    hud.closePicker();hud.openPicker(station,'2,180,2');assert(get('creative-catalog').hidden);
  }
  assert.equal(state.inventory[0],null);
});

test('F3 prevents browser search and reports live coordinates, biome, direction, mode, FPS and entities',async()=>{
  const {get,key,hud,player,world,weather,animals}=await start();
  const debug=get('debug-hud');player.position=[-1.25,88.5,32.1];player.yaw=Math.PI/2;
  assert(key('F3'));assert(!debug.hidden);
  for (const line of ['XYZ: -1.3, 88.5, 32.1','Chunk: -1, 2',`Biome: ${world.biomeAt(-2,32)}`,
    'Mode: Survival','Facing: East',`Entities: ${animals.entities.length}`]) assert(debug.textContent.includes(line),line);
  key('KeyG');player.flying=true;
  const update=dt=>hud.updateHud({camera:{mode:'first'},weather,cooldown:1,dt});
  update(1/60);update(1/30);
  assert.match(debug.textContent,/Creative · Flying/);assert.match(debug.textContent,/FPS: 57/);
  assert(get('vitals').hidden);key('F3');assert(debug.hidden);key('KeyG');update(1/60);assert(!get('vitals').hidden);
});

test('Shift-click moves, merges, equips and respects chest priority and partial capacity',async()=>{
  const {key,state,slot,hud}=await start();
  const inv=state.inventory;inv.fill(null);inv[0]=stack(I.DIRT,12);inv[9]=stack(I.DIRT,60);
  inv[1]=stack(I.IRON_HELMET);key('KeyE');slot('belt',0);
  assert.equal(inv[0],null);assert.equal(inv[9].count,64);assert.equal(inv[10].count,8);
  slot('backpack',1);assert.equal(inv[0].count,8);
  slot('belt',1);assert.deepEqual(state.armor[0],stack(I.IRON_HELMET));assert.equal(inv[1],null);
  slot('armor-slots',0);hud.closePicker();
  const chest=state.chests.box=Array.from({length:27},()=>stack(I.DIRT,64));chest[0].count=62;
  hud.openPicker(I.CHEST,'box');slot('belt',0);assert.equal(chest[0].count,64);assert.equal(inv[0].count,6);
  slot('chest',0);assert.equal(chest[0],null);assert.equal(inv[0].count,64);
  slot('belt',1);assert.deepEqual(chest[0],stack(I.IRON_HELMET));assert.equal(state.armor[0],null);
});

test('middle click selects, swaps, ignores unavailable Survival blocks and creates Creative stacks',async()=>{
  const {state,key,aim,click,world}=await start();
  const inv=state.inventory;inv.fill(null);aim();world.setBlock(2,180,2,I.DIRT);
  inv[5]=stack(I.DIRT,7);click(1);assert.equal(state.selected,6);
  world.setBlock(2,180,2,I.STONE);inv[35]=stack(I.STONE,12);click(1);
  assert.deepEqual(inv[5],stack(I.STONE,12));assert.deepEqual(inv[35],stack(I.DIRT,7));
  world.setBlock(2,180,2,I.WOOD);click(1);assert.equal(inv[5].id,I.STONE);
  key('KeyG');click(1);assert.deepEqual(inv[5],stack(I.WOOD,64));
});
