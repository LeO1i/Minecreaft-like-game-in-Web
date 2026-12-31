const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
global.window=global;
for (const name of ['math','world','items','crafting','combat','hunger','drops','weather','textures','renderer','physics','entities','storage','worker-client','audio','chunk-streamer','hud','input']) {
  require('../js/'+name+'.js');
}
const V=window.VoxelCraft;
const {ITEMS:I,createStack:stack,moveInventorySlot:move}=V;

test('moves reject invalid indices and empty sources; reservations follow a move',()=>{
  const slots=[stack(I.DIRT,3),null],grid=[0,null,0];
  for (const [from,to] of [[0,0],[0,-1],[0,2],[0,.5],[1,0],[-1,1],['0',1],[2,1]]) {
    assert.deepEqual(move(slots,from,to,grid),{moved:false,merged:false,swapped:false,grid});
  }
  assert.deepEqual(move(slots,0,1,grid),{moved:true,merged:false,swapped:false,grid:[1,null,1]});
  assert.deepEqual(slots,[null,stack(I.DIRT,3)]);
  assert.deepEqual(grid,[1,null,1]);
});

test('merges remap depleted stacks, trim overflow reservations and leave full destinations alone',()=>{
  const slots=[stack(I.WOOD,3),stack(I.WOOD,61)],grid=[0,1,0,0];
  assert.deepEqual(move(slots,0,1,grid),{moved:true,merged:true,swapped:false,grid:[1,1,1,1]});
  assert.deepEqual(slots,[null,stack(I.WOOD,64)]);
  slots[0]=stack(I.WOOD,62);
  assert.equal(move(slots,0,1).moved,false);
  slots[1].count=3;
  assert(move(slots,1,0,grid).merged);
  assert.deepEqual(slots,[stack(I.WOOD,64),stack(I.WOOD)]);
  assert.deepEqual(grid,[1,null,null,null]);
});

test('swaps preserve stack identity, durability and references on both sides',()=>{
  for (const [a,b] of [[stack(I.COAL),stack(I.DIRT)],
    [stack(I.WOOD_SWORD,1,20),stack(I.WOOD_SWORD,1,7)],
    [stack(I.DIRT),{...stack(I.DIRT),durability:2}]]) {
    const slots=[a,b], grid=[1,null,0];
    assert.deepEqual(move(slots,0,1,grid),{moved:true,merged:false,swapped:true,grid:[0,null,1]});
    assert.equal(slots[0],b);
    assert.equal(slots[1],a);
  }
});

// Run the actual picker, input listeners and animation loop with a minimal DOM.
async function start(storage,{pointerLock=true}={}) {
  const nodes=new Map();
  const element=tag=>({tag,dataset:{},style:{setProperty(key,value){this[key]=value;}},children:[],
    append(child){this.children.push(child);},setAttribute(key,value){this[key]=value;},
    set textContent(value){this.text=value;this.children=[];},get textContent(){return this.text;},
    focus(){document.activeElement=this;},addEventListener(type,fn){this[type]=fn;}});
  function get(id) {
    if (!nodes.has(id)) nodes.set(id,element());
    return nodes.get(id);
  }
  const document={createElement:element,getElementById:get,querySelector:q=>get(q.slice(1)),
    addEventListener(type,fn){this[type]=fn;},exitPointerLock(){this.pointerLockElement=null;this.pointerlockchange();}};
  const controls=()=>['belt','backpack','grid','output','choices','armor-slots'].flatMap(id=>get(id).children);
  get('picker').hidden=true;
  get('picker').contains=node=>controls().includes(node);
  get('picker').querySelector=query=>controls().find(b=>query===`[data-focus-key="${b.dataset.focusKey}"]`);
  get('death').hidden=true;
  if (pointerLock) get('game-canvas').requestPointerLock=()=>{document.pointerLockElement=get('game-canvas');document.pointerlockchange();};
  let frame,extras,now=0;
  const game={...V,SqliteStorage:{open:async()=>storage??({isAvailable:()=>false,load:()=>null})},
    World:class extends V.World {constructor(seed){super(seed);game.world=this;}},
    GameState:class extends V.GameState {constructor(opts){super(opts);game.state=this;}},
    EntityManager:class {entities=[]; update(){} attack(){return game.hit;}},
    Player:class extends V.Player {
      constructor(pos){super(pos);game.player=this;}
      target(){return game.target;}
      update(){this.hunger.hunger=10;}
    },
    Renderer:class {
      constructor(){game.renderer=this;}
      gl={isContextLost:()=>false}; icon(){} rebuild(){} dispose(){}
      draw(...args){extras=args.at(-1);}
    }};
  const window={VoxelCraft:game,innerWidth:1280,innerHeight:720,addEventListener(){}};
  await vm.runInNewContext(fs.readFileSync(require.resolve('../js/main.js'),'utf8'),{
    window,document,URLSearchParams,location:{search:'?seed=A'},performance:{now:()=>now},
    requestAnimationFrame(fn){frame=fn;},clearTimeout,setTimeout});
  if (pointerLock) get('play').click();
  return {game,document,get,key:code=>document.keydown({code,preventDefault(){}}),
    click:button=>document.mousedown({button,preventDefault(){}}),tick(){frame(now+=50);return extras;}};
}

test('picker drags between belt, backpack and grid preserve focus and enforce reservation counts',async()=>{
  const {get,document,key}=await start();
  key('KeyE');
  const slot=(id,i)=>get(id).children[i];
  const belt=i=>slot('belt',i),pack=i=>slot('backpack',i),grid=i=>slot('grid',i);
  function drag(from,to) {
    assert.equal(from.draggable,true);
    from.focus();
    from.dragstart({});
    assert.equal(from.dataset.dragging,'true');
    let prevented=false;
    to.dragover({preventDefault(){prevented=true;}});
    assert(prevented);
    assert.equal(to.dataset.dropTarget,'true');
    to.dragleave();
    assert.equal(to.dataset.dropTarget,undefined);
    to.dragover({preventDefault(){}});
    to.drop({preventDefault(){}});
    from.dragend();
    assert.equal(from.dataset.dragging,undefined);
    assert.equal(to.dataset.dropTarget,undefined);
    assert.notEqual(document.activeElement,from);
    assert.equal(document.activeElement.dataset.focusKey,from.dataset.focusKey);
  }
  assert.equal(pack(0).draggable,false);
  assert.equal(grid(0).draggable,false);
  belt(5).dragstart({dataTransfer:{setData(type,value){
    assert.equal(type,'text/plain');
    assert.deepEqual(JSON.parse(value),{kind:'inv',index:5});
  }}});
  pack(0).dragover({preventDefault(){}});
  belt(5).dragend();
  assert.equal(pack(0).dataset.dropTarget,undefined);
  pack(0).drop({preventDefault(){}});
  assert.equal(pack(0).title,'Empty');
  drag(belt(5),pack(0));
  assert.equal(belt(5).title,'Empty');
  drag(pack(0),grid(0));
  drag(pack(0),grid(1));
  assert.equal(grid(1).title,'Empty');
  drag(pack(0),belt(2));
  assert.equal(pack(0).title,'Bread');
  assert.equal(grid(0).title,'Crafting Table');
  drag(pack(0),grid(1));
  drag(grid(1),grid(0));
  assert.equal(grid(0).title,'Bread');
  assert.equal(grid(1).title,'Crafting Table');
  drag(grid(1),belt(0));
  assert.equal(grid(1).title,'Empty');
  assert.equal(belt(2).title,'Crafting Table');
  belt(3).focus();
  belt(3).onclick();
  assert.equal(document.activeElement,belt(3));
  assert.equal(belt(3)['aria-current'],'true');
  grid(2).onclick();
  assert.equal(grid(2).title,'Planks');
  belt(3).onclick();
  grid(2).onclick();
  assert.equal(grid(2).title,'Empty');
});

test('atlas updates wait for drop or cancellation and refresh the picker once',async()=>{
  const {get,key,game}=await start();
  key('KeyE');
  const belt=get('belt'),pack=get('backpack');
  const source=belt.children[5],target=pack.children[0];
  source.dragstart({});
  target.dragover({preventDefault(){}});
  game.renderer.onAtlasUpdated();
  assert.equal(belt.children[5],source);
  assert.equal(pack.children[0],target);
  assert.equal(source.dataset.dragging,'true');
  target.drop({preventDefault(){}});
  const moved=pack.children[0];
  assert.equal(moved.title,'Crafting Table');
  assert.equal(belt.children[5].title,'Empty');
  source.dragend();
  assert.equal(pack.children[0],moved);
  moved.dragstart({});
  game.renderer.onAtlasUpdated();
  assert.equal(pack.children[0],moved);
  moved.dragend();
  assert.notEqual(pack.children[0],moved);
  assert.equal(pack.children[0].title,'Crafting Table');
});

function reserve(get,slot,cell) {
  const from=get('belt').children[slot];
  from.dragstart({});
  get('grid').children[cell].drop({preventDefault(){}});
  from.dragend();
}

test('a reserved tool shows the durability remaining after a hit',async()=>{
  const {get,key,game,click}=await start();
  game.hit=true;
  click(0);
  key('KeyE');
  reserve(get,0,0);
  const tool=get('belt').children[0].children.at(-1);
  const meter=get('grid').children[0].children.at(-1);
  assert(tool.value<tool.max);
  assert.equal(meter.max,tool.max);
  assert.equal(meter.value,tool.value);
});

test('collecting a furnace from the 3×3 table consumes eight reserved cobblestones once',async()=>{
  const {get,game,click}=await start();
  game.target={blockId:I.CRAFTING_TABLE};
  click(2);
  assert.equal(get('grid').children.length,9);
  for (const cell of [0,1,2,3,5,6,7,8]) reserve(get,4,cell);
  const count=()=>get('belt').children[4].children.at(-1).textContent;
  assert.equal(count(),16);
  const output=get('output').children[0];
  assert.equal(output.title,'Furnace');
  assert.equal(output.disabled,false);
  output.onclick();
  assert.equal(count(),8);
  assert.equal(get('backpack').children[0]['aria-label'].trim(),'Furnace 1');
  assert(get('grid').children.every(b=>b.title==='Empty'));
  assert.equal(get('output').children[0].disabled,true);
});

test('mining glass interrupts eating on the first frame before the block breaks',async()=>{
  const {game,key,click,tick}=await start();
  key('Digit3');
  tick();
  click(2);
  assert.equal(tick().hand.action,'eat');
  game.target={x:1,y:40,z:1,blockId:I.GLASS};
  click(0);
  const {hand,mining}=tick();
  assert(mining.progress>0 && mining.progress<1);
  assert.equal(hand.action,'mine');
  assert(hand.minePhase>0);
});

test('input drives timed swings, equip, mining progress and cancellation',async()=>{
  const {game,document,key,click,tick}=await start();
  click(0);
  assert.equal(tick().hand.action,'attack');
  document.mouseup({button:0});
  for (let i=0;i<5;i++) tick();
  assert.equal(tick().hand.action,'idle');
  game.target={x:1,y:250,z:1,blockId:I.STONE,ny:1,nx:0,nz:0};
  click(0);
  const a=tick(),b=tick();
  assert.equal(a.hand.action,'mine');
  assert(b.hand.minePhase>a.hand.minePhase && b.mining.progress>a.mining.progress);
  game.target.blockId=I.BEDROCK;
  assert.equal(tick().mining,null);
  game.target.blockId=I.DIRT;
  assert(tick().mining);
  document.mouseup({button:0});
  assert.equal(tick().mining,null);
  key('Digit3');
  assert(tick().hand.equipProgress<1);
  click(2);
  assert.equal(tick().hand.action,'eat');
  key('Digit4');
  const switched=tick().hand;
  assert.equal(switched.heldId,I.PLANKS);
  assert(switched.equipProgress>0 && switched.equipProgress<1);
  click(2);
  assert.equal(tick().hand.action,'place');
  game.target.blockId=I.FURNACE;
  click(2);
  assert.equal(tick().hand.action,'place');
});

test('a break clears the overlay immediately and hitting a mob swings instead of mining',async()=>{
  const {game,click,tick,document}=await start();
  game.target={x:1,y:40,z:1,blockId:I.GLASS};
  click(0);
  assert(tick().mining);
  for (let i=0;i<4;i++) tick();
  assert.equal(tick().mining,null);
  document.mouseup({button:0});
  game.hit=true;
  click(0);
  const hit=tick();
  assert.equal(hit.hand.action,'attack');
  assert.equal(hit.mining,null);
});

test('crack stages clamp finite progress and add deterministic pixels at every step',t=>{
  for (const value of [undefined,NaN,-Infinity,Infinity,-1,0]) assert.equal(V.getCrackStage(value),-1);
  for (let i=0;i<10;i++) {
    assert.equal(V.getCrackStage(i/10+Number.EPSILON),i);
    assert.equal(V.getCrackStage((i+1)/10-Number.EPSILON),i);
  }
  for (const p of [1,10]) assert.equal(V.getCrackStage(p),9);
  const previous=global.document;
  t.after(()=>{global.document=previous;});
  function pixels() {
    const stages=Array.from({length:10},()=>new Set());
    const ctx={fillRect(x,y,w,h){
      assert.equal(w*h,1);
      assert(y>=0 && y<16);
      stages[Math.floor(x/16)].add(y*16+x%16);
    }};
    global.document={createElement:()=>({getContext:()=>ctx})};
    const atlas=V.createCrackAtlas();
    assert.deepEqual([atlas.width,atlas.height],[160,16]);
    return stages;
  }
  const stages=pixels();
  assert.deepEqual(stages,pixels());
  assert(stages[0].size>0);
  for (let i=1;i<10;i++) {
    assert(stages[i].size>stages[i-1].size);
    for (const p of stages[i-1]) assert(stages[i].has(p));
  }
});

test('renderer gates overlay and hand passes, restores atlas and draws the hand last',()=>{
  const calls=[],draws=[];
  const gl=new Proxy({DEPTH_BUFFER_BIT:2,COLOR_BUFFER_BIT:1,BLEND:3,POLYGON_OFFSET_FILL:4,LEQUAL:5,LESS:6},
    {get:(obj,k)=>obj[k]??((...args)=>calls.push([k,...args]))});
  const renderer=Object.assign(Object.create(V.Renderer.prototype),{gl,canvas:{clientWidth:800,clientHeight:600},
    attributes:[],uniforms:{Alpha:'alpha',Fog:'fog'},texture:'terrain',crackTexture:'cracks',waterFaces:[],waterSources:[],
    drawDynamic(vertices){draws.push(vertices);calls.push(['draw']);}});
  const draw=extras=>renderer.draw({chunks:new Map()},[0,1,2],0,0,null,false,[],extras);
  draw({});draw({mining:{progress:0}});
  assert.equal(draws.length,0);
  calls.length=0;
  draw({mining:{x:1,y:2,z:3,progress:.55},hand:{}});
  assert.equal(draws.length,2);
  const overlay=calls.findIndex(([name])=>name==='draw');
  assert.deepEqual(calls.slice(overlay-3,overlay+3),[
    ['enable',gl.POLYGON_OFFSET_FILL],['polygonOffset',-1,-1],['depthFunc',gl.LEQUAL],
    ['draw'],['depthFunc',gl.LESS],['disable',gl.POLYGON_OFFSET_FILL]
  ]);
  assert.equal(draws[0].length,6*4*6);
  assert.deepEqual(new Set(draws[0].filter((_,i)=>i%6===3)),new Set([.5,.6]));
  assert.deepEqual(calls.filter(c=>c[0]==='bindTexture').map(c=>c[2]),['cracks','terrain','terrain']);
  assert.deepEqual(calls.filter(c=>c[0]==='depthMask').map(c=>c[1]),[false,true,false,true]);
  assert.deepEqual(calls.filter(c=>c[0]==='clear'),[['clear',3],['clear',2]]);
  assert.deepEqual(calls.filter(c=>c[1]==='alpha').map(c=>c[2]),[1,.85,.52,1]);
  assert.deepEqual(draws[1],V.buildHandVertices({}));
  const model={position:[1,2,3]};
  draw({playerModel:model,hand:null});
  assert.equal(draws.length,3);
  assert.deepEqual(draws[2],V.buildPlayerVertices(model));
});

test('failed cooldown capture keeps simulation and hotbar active until a canvas click locks again',async()=>{
  const {game,document,tick,get}=await start();
  const canvas=get('game-canvas'), capture=canvas.requestPointerLock;
  document.exitPointerLock();
  canvas.requestPointerLock=()=>{throw new Error('cooldown');};
  get('play').click();
  assert.equal(get('game').dataset.locked,'false');
  assert.equal(get('lock-prompt').hidden,false);
  const before=game.state.playSeconds, yaw=game.player.yaw;
  document.mousemove({movementX:40,movementY:0});
  tick();
  assert(game.state.playSeconds>before);
  assert.equal(game.player.yaw,yaw);
  const slot=get('hotbar').children[2];
  assert.equal(slot.tag,'button');
  assert.equal(slot.type,'button');
  slot.onclick();
  assert.equal(game.state.selected,3);
  canvas.requestPointerLock=capture;
  canvas.click();
  assert.equal(get('game').dataset.locked,'true');
  assert(get('lock-prompt').hidden);
  document.exitPointerLock();
  assert(get('lock-prompt').hidden);
  const paused=game.state.playSeconds;
  tick();
  assert.equal(game.state.playSeconds,paused);
});

test('unsupported devices see the desktop requirement before play',async()=>{
  const {get}=await start(undefined,{pointerLock:false});
  assert(get('play').disabled);
  assert(!get('status').hidden);
  assert.match(get('status').textContent,/Desktop keyboard and mouse are required to play VoxelCraft\./);
});

test('picker traps focus, shows keyboard tooltips and ignores zero-coordinate activation',async()=>{
  const {get,key,document,game,tick}=await start();
  key('KeyE');
  const close=get('close-picker'), slot=get('belt').children[0], tip=get('slot-tooltip');
  assert.equal(document.activeElement,close);
  get('picker').querySelectorAll=()=>[close,slot];
  close.getClientRects=slot.getClientRects=()=>[{}];
  document.keydown({key:'Tab',shiftKey:true,preventDefault(){}});
  assert.equal(document.activeElement,slot);
  key('Tab');
  assert.equal(document.activeElement,close);
  slot.getBoundingClientRect=()=>({left:50,right:100,top:200});
  tip.offsetWidth=180;tip.offsetHeight=80;
  slot.onfocus();
  assert(!tip.hidden);
  assert.equal(tip.style.left,'106px');
  assert.match(tip.textContent,/Mining tier/);
  slot.onblur();
  assert(tip.hidden);
  document.mousemove({clientX:300,clientY:400});
  slot.onclick({clientX:0,clientY:0});
  assert.equal(get('drag-cursor').style.left,'300px');
  assert.equal(get('drag-cursor').style.top,'400px');
  key('Escape');
  game.player.hp=0;
  tick();
  assert.equal(document.activeElement,get('respawn'));
});

test('camera shortcuts switch render passes, suppress reload and keep ten cells per meter',async()=>{
  const {game,document,tick,get,key}=await start();
  game.player.position=[5.5,300,5.5]; // Clear both camera paths above the terrain.
  game.player.hp=13;
  assert(tick().hand);
  assert.equal(get('camera-status').textContent,'1st Person · F5/V');
  for (const id of ['hearts','hunger','armor']) assert.equal(get(id).children.length,10);
  for (const [id,value] of Object.entries({hearts:13,hunger:10,armor:0,air:10})) {
    assert.equal(get(id)['aria-valuenow'],String(value));
    for (const cell of get(id).children) assert.match(cell.innerHTML,/<svg aria-hidden="true"/);
  }
  assert.equal(get('hearts').style['--hp'],'65%');
  assert.equal(get('armor').style['--defense'],'0%');
  for (const repeat of [false,true]) {
    let prevented=false;
    document.keydown({code:'F5',repeat,preventDefault(){prevented=true;}});
    assert(prevented);
    const back=tick();
    assert.equal(back.hand,null);
    assert.equal(back.playerModel.armor,game.state.armor);
    assert.equal(back.playerModel.hand.heldId,I.WOOD_PICKAXE);
    assert.equal(get('camera-status').textContent,'3rd Back · F5/V');
  }
  key('KeyV');assert(tick().playerModel);
  assert.equal(get('camera-status').textContent,'3rd Front · F5/V');
  key('KeyV');assert.equal(tick().playerModel,null);
});

test('a tight third-person camera hides the avatar until it clears the head',async()=>{
  const {game,key,tick}=await start();
  key('KeyV');
  game.player.position=[5.5,300,5.5];
  game.player.pitch=0;
  game.world.setBlock(5,301,6,V.STONE);
  assert(V.computeCamera(game.world,game.player).distance<.65);
  const tight=tick();
  assert.equal(tight.playerModel,null);
  assert.equal(tight.hand,null);
  game.world.setBlock(5,301,6,V.AIR);
  assert(tick().playerModel);
});

test('third-person geometry articulates joints, shows armor, injury, held cubes and sprites',()=>{
  const build=opts=>V.buildPlayerVertices({position:[0,0,0],...opts});
  const idle=build(),ys=idle.filter((_,i)=>i%6===1);
  assert.equal(Math.min(...ys),0);
  assert(Math.abs(Math.max(...ys)-1.8)<1e-8);
  for (const opts of [{yaw:1},{pitch:.7},{walkPhase:1,walkBob:.5},{flash:.1},
    ...['attack','place','mine','eat'].map(action=>({hand:{action,actionProgress:.5}}))]) {
    const changed=build(opts);
    assert(changed.every(Number.isFinite));assert.notDeepEqual(changed,idle);
  }
  for (let tier=0;tier<4;tier++) {
    const armored=build({armor:suit(tier)});
    assert(armored.length>idle.length && armored.includes((20.5+tier)/256));
  }
  assert.equal(build({hand:{heldId:I.STONE,isBlock:true}}).length,idle.length+6*24);
  assert.equal(build({hand:{heldId:I.BREAD}}).length,idle.length+2*24);
});

test('hand geometry uses palette, station faces and double-sided atlas items',()=>{
  const arm=V.buildHandVertices({});
  assert.equal(arm.length,12*24);
  assert.equal(new Set(arm.filter((_,i)=>i%6===3)).size,2);
  for (const heldId of [I.GRASS,I.FURNACE,I.CRAFTING_TABLE,I.WOOD_PICKAXE,I.WOOD_SWORD,I.BREAD,I.COAL]) {
    const def=V.getItemDef(heldId);
    const hand={heldId,isBlock:def.isBlock,isTool:!!def.tool,toolCategory:def.tool?.category};
    const vertices=V.buildHandVertices(hand,V.computeHandPose(hand));
    assert(vertices.every(Number.isFinite));
    const tiles=new Set();
    for (let i=0;i<vertices.length;i+=6) tiles.add(Math.floor(vertices[i+3]*16)+16*Math.floor(vertices[i+4]*16));
    assert.equal(vertices.length,(def.isBlock?6:2)*24);
    if (def.isBlock) {
      const {top,bottom,side}=V.blocks[heldId];
      const expected=new Set([top,bottom,side]);
      if (heldId!==I.GRASS) expected.add(side+1);
      assert.deepEqual(tiles,expected);
    } else assert.deepEqual(tiles,new Set([V.Textures.getTileForItem(heldId)]));
  }
});

test('hand poses distinguish actions, walk and equip; sprint advances gait faster and jumping fades it',()=>{
  const poses=['idle','mine','attack','place','eat'].map(action=>V.computeHandPose({action,actionProgress:.5,minePhase:2}));
  poses.push(V.computeHandPose({walkPhase:1,walkBob:1}),V.computeHandPose({equipProgress:.5}));
  assert.equal(new Set(poses.map(p=>JSON.stringify(p))).size,poses.length);
  assert(poses.at(-1).y<poses[0].y);
  const world={getBlock:(_,y)=>y<1?I.STONE:V.AIR,isSolid:(_,y)=>y<1};
  const p=new V.Player([5,1,5]),keys=new Set(['KeyW']);
  p.step(world,keys);
  const walk=p.walkPhase;
  keys.add('ControlLeft');
  p.step(world,keys);
  assert(p.walkPhase>2*walk && walk>0);
  const bob=p.walkBob,phase=p.walkPhase;
  keys.add('Space');
  p.step(world,keys);
  assert.equal(p.walkPhase,phase);
  assert(p.walkBob>0 && p.walkBob<bob);
});

test('cursor operations preserve inputs, split odd stacks and respect durability and capacity',()=>{
  const five=Object.freeze(stack(I.WOOD,5)), near=Object.freeze(stack(I.WOOD,62));
  assert.deepEqual(V.splitStackHalf(five),{taken:stack(I.WOOD,3),remaining:stack(I.WOOD,2)});
  const tool=Object.freeze(stack(I.GOLD_AXE,1,3));
  assert.deepEqual(V.splitStackHalf(tool),{taken:tool,remaining:null});
  assert.deepEqual(V.placeOneFromCursor(tool,null),{cursor:null,target:tool,placed:true});
  for (const dest of [tool,stack(I.WOOD,64),stack(I.DIRT)]) {
    assert.deepEqual(V.placeOneFromCursor(five,dest),{cursor:five,target:dest,placed:false});
  }
  assert.deepEqual(V.swapOrMergeCursor(five,near),{cursor:stack(I.WOOD,3),target:stack(I.WOOD,64),changed:true});
  const fresh=stack(tool.id);
  assert.deepEqual(V.swapOrMergeCursor(tool,fresh),{cursor:fresh,target:tool,changed:true});
});

function pickerControls({get,document}) {
  const slot=(id,i=0)=>get(id).children[i];
  const left=(id,i)=>slot(id,i).onclick();
  const right=(id,i)=>slot(id,i).mousedown({button:2,preventDefault(){}});
  const up=()=>document.mouseup({button:2});
  const drag=(from,to)=>{
    from.dragstart({});
    to.drop({preventDefault(){}});
    from.dragend();
  };
  return {slot,left,right,up,drag,cursor:get('drag-cursor')};
}

test('grid right-click rejects incompatible drags and splits owned and reserved ingredients',async()=>{
  const ui=await start(), {game,key,get}=ui;
  const {slot,left,right,up,cursor}=pickerControls(ui);
  key('KeyE');
  left('belt',3);
  for (let i=0;i<3;i++) {right('grid');up();}
  left('belt',3);
  left('belt',2);
  right('grid');
  slot('grid',1).mouseenter({buttons:2});
  up();
  assert.equal(slot('grid',1).title,'Empty');
  assert.equal(slot('grid').title,'Planks');
  assert.equal(slot('grid').children.at(-1).textContent,3);
  assert.equal(cursor.title,'Bread');
  assert.equal(cursor.children.at(-1).textContent,5);
  left('belt',2);
  right('grid');up();
  assert.equal(cursor.title,'Planks');
  assert.equal(cursor.children.at(-1).textContent,2);
  assert.equal(slot('grid')['aria-label'].trim(),'Planks 1');
  left('belt',3);
  right('grid');up();
  assert.equal(slot('grid').title,'Empty');
  left('belt',3);
  reserve(get,3,0);
  right('grid');up();
  assert.equal(slot('grid').title,'Empty');
  assert.equal(game.state.inventory[3].count,15);
  key('Escape');
  assert.deepEqual(game.state.inventory[3],stack(I.PLANKS,16));
});

test('floating pickup, right drag, repeated visits, incompatible slots and Escape conserve items',async()=>{
  const ui=await start(), {game,key,document}=ui;
  const {slot,left,right,up,cursor}=pickerControls(ui);
  key('KeyE');
  let blocked=false;
  document.contextmenu({preventDefault(){blocked=true;}});
  assert(blocked);
  left('belt',3);
  assert.equal(slot('belt',3).title,'Empty');
  assert.equal(cursor.hidden,false);
  assert.equal(cursor.children.at(-1).textContent,16);
  document.mousemove({clientX:128,clientY:75});
  assert.deepEqual([cursor.style.left,cursor.style.top],['128px','75px']);
  right('backpack',0);
  for (const [id,i] of [['backpack',1],['belt',2],['grid',0],['grid',1],['grid',0],['backpack',0]]) {
    slot(id,i).mouseenter({buttons:2});
  }
  up();
  slot('backpack',2).mousemove({buttons:2});
  assert.equal(cursor.children.at(-1).textContent,12);
  assert.deepEqual(game.state.inventory[2],stack(I.BREAD,5));
  assert.equal(game.state.inventory[11],null);
  right('backpack',1);up();right('grid',0);up();
  assert.equal(slot('grid',0).children.at(-1).textContent,2);
  assert.deepEqual(game.state.inventory[10],stack(I.PLANKS,2));
  key('Escape');
  assert(cursor.hidden);
  assert.deepEqual(game.state.inventory[3],stack(I.PLANKS,13));
  key('KeyE');
  right('belt',2);up();
  assert.equal(cursor.children.at(-1).textContent,3);
  assert.deepEqual(game.state.inventory[2],stack(I.BREAD,2));
  left('belt',2);
  assert(cursor.hidden);
  assert.deepEqual(game.state.inventory[2],stack(I.BREAD,5));
});

test('left merge overflow stays carried, swaps return to origin, and unspent ingredients survive saves',async()=>{
  const store=memoryStore(), ui=await start(store), {game,key,get}=ui;
  const {left,cursor}=pickerControls(ui);
  game.state.inventory[9]=stack(I.PLANKS,62);
  key('KeyE');left('belt',3);left('backpack',0);
  assert.equal(cursor.children.at(-1).textContent,14);
  assert.equal(game.state.inventory[9].count,64);
  left('grid',0);left('belt',8);
  assert.equal(cursor.title,'Wood');
  await get('save-world').click();
  const saved=store.load('A');
  assert.equal(cursor.title,'Wood');
  assert.deepEqual(saved.inventory[3],stack(I.WOOD,8));
  assert.deepEqual(saved.inventory[8],stack(I.PLANKS,14));
  key('KeyE');
  assert.deepEqual([...game.state.inventory],saved.inventory);
  await get('save-world').click();
});

test('stacked furnace inputs consume one at a time and close spills only excess',async()=>{
  const ui=await start(), {game,click,key,tick}=ui, {left,right,up,slot}=pickerControls(ui);
  game.target={blockId:I.FURNACE};
  game.state.inventory[0]=stack(I.COPPER_ORE,3);
  game.state.inventory[1]=stack(I.COAL,3);
  click(2);
  for (let i=0;i<2;i++) {
    left('belt',i);right('grid',i);up();left('grid',i);left('belt',i);
  }
  left('output');
  assert.deepEqual(game.state.inventory[9],stack(I.COPPER_INGOT));
  assert.equal(slot('output').title,'Copper Ingot');
  left('output');
  assert.equal(game.state.inventory[9].count,2);
  assert(slot('output').disabled);
  key('KeyE');
  game.state.inventory=Array.from({length:36},()=>stack(I.DIRT,64));
  game.state.armor[0]=stack(I.IRON_HELMET,1,12);
  key('KeyE');left('armor-slots',0);key('KeyE');
  const {drops}=tick();
  assert.equal(drops.length,1);
  assert.equal(drops[0].itemId,I.IRON_HELMET);
  assert.equal(drops[0].durability,12);
});

test('open picker overflow and oversized saves evict the same oldest drop as closing',async()=>{
  const store=memoryStore(),ui=await start(store),{get,key,game,tick}=ui;
  const {left}=pickerControls(ui);
  const live=tick().drops;
  for (let i=0;i<128;i++) live.push({itemId:I.DIRT,count:1,x:i,y:35,z:0,age:i===17?100:1});
  game.state.inventory=Array.from({length:36},()=>stack(I.DIRT,64));
  game.state.armor[0]=stack(I.IRON_HELMET,1,12);
  key('KeyE');left('armor-slots');
  await get('save-world').click();
  const saved=store.load('A');
  assert.equal(saved.drops.length,128);
  assert.equal(saved.drops.at(-1).itemId,I.IRON_HELMET);
  assert.equal(saved.drops.at(-1).durability,12);
  assert.equal(live[17].age,100);
  assert((await store.save({...saved,drops:[...live,saved.drops.at(-1)]})).ok);
  assert.deepEqual(store.load('A').drops,saved.drops);
  key('Escape');
  assert.equal(live[17].x,18);
  assert.deepEqual(live.map(d=>[d.itemId,d.x]),saved.drops.map(d=>[d.itemId,d.x]));
});

test('arm moves rigidly through sqrt-eased punches; tools, items and blocks retain full dimensions',()=>{
  const points=vertices=>vertices.flatMap((_,i)=>i%6===0?[vertices.slice(i,i+3)]:[]);
  const distance=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));
  const idle=points(V.buildHandVertices({}));
  for (const action of ['attack','mine','place']) {
    const pose={action,actionProgress:.25};
    const moved=points(V.buildHandVertices(pose));
    assert(moved.slice(24).some(([,y,z])=>y<z*Math.tan(65*Math.PI/360)));
    moved.forEach((a,i)=>{
      assert(distance(a,idle[i])>.001);
      moved.forEach((b,j)=>assert(Math.abs(distance(a,b)-distance(idle[i],idle[j]))<1e-10));
    });
  }
  const near=(a,b)=>assert(Math.abs(a-b)<1e-9,`${a} vs ${b}`);
  near(distance(idle[0],idle[1]),.42);
  near(distance(idle[1],idle[2]),.21);
  near(distance(idle[24],idle[25]),.30);
  near(distance(idle[1],idle[24]),.72);
  for (const p of [.1,.25,.5,1]) {
    const pose=V.computeHandPose({action:'attack',actionProgress:p});
    near(pose.x,.52-.36*Math.sin(Math.sqrt(p)*Math.PI));
    near(pose.rotY,.52+.3*Math.sin(p*p*Math.PI));
  }
  const swordIdle=V.computeHandPose({heldId:I.DIAMOND_SWORD,isTool:true,toolCategory:'sword'});
  for (const action of ['attack','mine','place']) {
    const mid=V.computeHandPose({heldId:I.DIAMOND_SWORD,isTool:true,toolCategory:'sword',action,actionProgress:.25});
    assert(mid.x<swordIdle.x && mid.z<swordIdle.z,`${action} should swing inward and forward`);
    assert(mid.rotX<swordIdle.rotX && mid.rotZ>swordIdle.rotZ,`${action} should pitch forward-down and roll left`);
  }
  const swordPts=p=>points(V.buildHandVertices({heldId:I.DIAMOND_SWORD,isTool:true,toolCategory:'sword',action:'attack',actionProgress:p}));
  const [idlePts,midPts]=[swordPts(0),swordPts(.25)];
  assert(distance(idlePts[2],midPts[2])>2*distance(idlePts[0],midPts[0]),'sword should pivot around its handle grip');
  const equipStart=V.computeHandPose({heldId:I.DIAMOND_SWORD,isTool:true,toolCategory:'sword',equipProgress:0});
  assert(equipStart.y<swordIdle.y-.4);
  for (const heldId of [140,145,150,155,156,159,I.EMERALD,I.IRON_HELMET,I.BREAD,I.STONE]) {
    const {isBlock,tool}=V.getItemDef(heldId);
    const v=points(V.buildHandVertices({heldId,isBlock,isTool:!!tool,toolCategory:tool?.category}));
    near(distance(v[0],v[1]),isBlock ? .38 : tool ? .68 : .44);
    if (!isBlock) near(distance(v[0],v[5]),tool ? .0425 : .035);
    if (tool) {
      const xSpan=Math.max(...v.map(p=>p[0]))-Math.min(...v.map(p=>p[0]));
      const ySpan=Math.max(...v.map(p=>p[1]))-Math.min(...v.map(p=>p[1]));
      const zSpan=Math.max(...v.map(p=>p[2]))-Math.min(...v.map(p=>p[2]));
      assert(ySpan>.6 && zSpan>.6 && zSpan>xSpan*5,`${heldId} should rotate 90 deg so blade/head lies in the YZ forward plane`);
    }
  }
});

test('arm renders only when empty-handed and stays rigid through every animation',()=>{
  const idle=V.buildHandVertices({});
  const distance=(v,i,j)=>Math.hypot(v[i]-v[j],v[i+1]-v[j+1],v[i+2]-v[j+2]);
  for (const motion of [{walkBob:1,walkPhase:1},{equipProgress:.5},
    ...['attack','mine','place','eat'].map(action=>({action,actionProgress:.25}))]) {
    const v=V.buildHandVertices(motion);
    assert.equal(v.length,48*6);
    for (let i=0;i<v.length;i+=6) {
      assert.equal(v[i+3],(i<24*6 ? 15.5 : 16.5)/256);
      assert.equal(v[i+4],1-.5/256);
      assert.notDeepEqual(v.slice(i,i+3),idle.slice(i,i+3));
      for (let j=0;j<i;j+=6) assert(Math.abs(distance(v,i,j)-distance(idle,i,j))<1e-10);
    }
  }
  for (const hand of [{heldId:I.STONE,isBlock:true},{heldId:I.WOOD_PICKAXE,isTool:true},{heldId:I.BREAD}]) {
    const v=V.buildHandVertices(hand);
    for (let i=0;i<v.length;i+=6) assert.notEqual(v[i+4],1-.5/256);
  }
});

test('hand projection frames blocks and tools while walking and blends glass only during drawing',()=>{
  const calls=[];
  let projection,vertices;
  const renderer=Object.assign(Object.create(V.Renderer.prototype),{
    gl:{clear(){},activeTexture(){},bindTexture(){},BLEND:3,enable:k=>calls.push(['enable',k]),disable:k=>calls.push(['disable',k])},
    texture:{},attributes:[],edgeCache:new Map(),
    useAtlasProgram(m){projection=m;},drawDynamic(v){vertices=v;calls.push(['draw']);}
  });
  for (const [width,height] of [[1920,1080],[600,800]]) {
    renderer.canvas={width,height};
    for (const heldId of [I.STONE,I.WOOD_PICKAXE,I.IRON_SWORD,I.GOLD_AXE]) {
      const {isBlock,tool}=V.getItemDef(heldId);
      if (tool) renderer.edgeCache.set(V.Textures.getTileForItem(heldId),[]);
      for (let phase=-1;phase<32;phase++) {
        renderer.drawHand({heldId,isBlock,isTool:!!tool,toolCategory:tool?.category,
          walkBob:phase<0?0:1,walkPhase:phase*Math.PI/16,time:2.36});
        if (tool) {
          // Tools are anchored in the lower-right with handle extending below the bottom edge.
          let maxX=-Infinity, minY=Infinity, maxY=-Infinity;
          for (let i=0;i<vertices.length;i+=6) {
            const [x,y,z]=vertices.slice(i,i+3);
            assert(z<0);
            maxX=Math.max(maxX,x*projection[0]/(-z));
            const ny=y*projection[5]/(-z);
            minY=Math.min(minY,ny); maxY=Math.max(maxY,ny);
          }
          assert(maxX>.5 && minY<-1 && maxY>-.3 && maxY<1,`${heldId} at ${width}×${height}`);
        } else {
          for (let i=0;i<vertices.length;i+=6) {
            const [x,y,z]=vertices.slice(i,i+3);
            assert(Math.abs(x*projection[0]) < -z && Math.abs(y*projection[5]) < -z,`${heldId} at ${width}×${height}`);
          }
        }
      }
    }
  }
  assert(calls.every(([op])=>op==='draw'));
  calls.length=0;
  renderer.drawHand({heldId:V.GLASS,isBlock:true});
  assert.deepEqual(calls,[['enable',3],['draw'],['disable',3]]);
});

test('rendered sprite extrudes only opaque contour edges and caches the atlas read',()=>{
  const pixels=new Uint8ClampedArray(16*16*4);
  pixels[3]=pixels[7]=255;
  let reads=0,vertices;
  const renderer=Object.assign(Object.create(V.Renderer.prototype),{
    gl:{clear(){},activeTexture(){},bindTexture(){}},canvas:{width:900,height:600},texture:{},attributes:[],edgeCache:new Map(),
    atlas:{getContext:()=>({getImageData(){reads++;return {data:pixels};}})},
    useAtlasProgram(){},drawDynamic(v){vertices=v;}
  });
  for (let i=0;i<2;i++) renderer.drawHand({heldId:I.IRON_AXE,isTool:true});
  assert.equal(reads,1);
  assert.equal(vertices.length,(2+6)*24);
});

const suit=tier=>V.ARMOR_SLOTS.map((_,i)=>stack(160+tier*4+i));
test('all sixteen armor patterns, defense and durability values',()=>{
  const patterns=['111101000','101111111','111101101','101101000'];
  const durability=[[110,160,150,130],[165,240,225,195],[77,112,105,91],[363,528,495,429]];
  for (const [tier,m] of [I.COPPER_INGOT,I.IRON_INGOT,I.GOLD_INGOT,I.DIAMOND].entries()) {
    const pieces=suit(tier);
    assert.equal(V.getArmorDefense(pieces),[12,15,11,20][tier]);
    patterns.forEach((pattern,i)=>{
      const grid=[...pattern].map(c=>c==='1'?stack(m):null);
      assert.deepEqual(V.Crafting.craftOnce(grid,3),pieces[i]);
      assert(grid.every(s=>!s));
      assert.equal(pieces[i].durability,durability[tier][i]);
      assert.equal(V.getItemDef(pieces[i].id).armor.slot,V.ARMOR_SLOTS[i]);
    });
  }
});

test('armor slot filtering, drag, right placement, station priority, quick swap and shields',async()=>{
  const ui=await start(),{game,key,click,tick,get}=ui,{left,right,up,slot,drag,cursor}=pickerControls(ui);
  const inv=game.state.inventory, armor=game.player.armor;
  assert.equal(armor,game.state.armor);
  inv.splice(0,3,stack(I.COPPER_HELMET),stack(I.COPPER_CHESTPLATE),stack(I.IRON_HELMET,1,29));
  tick();assert(get('armor').hidden);
  key('KeyE');
  assert.equal(get('armor-slots').children.length,4);
  left('belt',0);left('armor-slots',1);
  assert.match(cursor.title,/Copper Helmet/);
  right('armor-slots',0);up();assert(cursor.hidden);
  drag(slot('belt',1),slot('armor-slots',3));
  assert.equal(armor[3],null);
  drag(slot('belt',1),slot('armor-slots',1));
  assert.equal(V.getArmorDefense(armor),7);
  key('KeyE');tick();
  assert.equal(get('armor').hidden,false);
  assert.equal(get('armor').style['--defense'],'35%');
  key('Digit3');game.target={blockId:I.CRAFTING_TABLE};click(2);
  assert.equal(armor[0].id,I.COPPER_HELMET);
  key('KeyE');game.target=null;click(2);
  assert.deepEqual(armor[0],stack(I.IRON_HELMET,1,29));
  assert.deepEqual(inv[2],stack(I.COPPER_HELMET));
  key('KeyE');left('armor-slots',0);left('belt',0);left('belt',2);left('armor-slots',0);
  assert.equal(armor[0].id,I.COPPER_HELMET);
  assert.equal(inv[0].durability,29);
});

test('damage mitigation uses pre-break defense, bypasses hunger and drowning, and survives respawn',()=>{
  const p=new V.Player([0,30,0]),armor=p.armor=suit(3);
  for (const cause of ['Drowned','Starved to death']) p.hurt(2,cause);
  assert.equal(p.hp,16);
  assert.deepEqual(armor,suit(3));
  for (const cause of ['Fell from a high place','Tried to swim in lava','Zombie']) p.hurt(4,cause);
  assert.equal(p.hp,13.6);
  armor.forEach((s,i)=>assert.equal(s.durability,suit(3)[i].durability-3));
  armor[3].durability=2;
  assert.deepEqual(V.applyArmorDamage(armor,10),{damage:2,broken:1});
  assert.equal(armor[3],null);
  assert.equal(armor[0].durability,358);
  assert.equal(V.getArmorDefense(armor),17);
  p.respawn({spawn:()=>[1,30,1]});
  assert.equal(p.armor,armor);
  p.hurt(100,'Zombie');assert.equal(p.hp,0);assert.equal(p.cause,'Zombie');
});

function memoryStore() {
  const map=new Map();
  return new V.GameStorage({getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
}
test('local and SQLite reload valid armor and fractional health, rejecting wrong slots and invalid wear',async()=>{
  const SQL=await require('../vendor/sql-wasm.js')();
  let bytes;
  const local=memoryStore(),db=new V.SqliteStorage(new SQL.Database(),async data=>{bytes=data;},new V.GameStorage(null));
  const state=new V.GameState({seed:'armor'}), player=new V.Player([2,35,2]);
  player.armor=suit(1);player.hurt(4,'Zombie');
  state.inventory=[stack(I.GOLD_BOOTS,1,40),stack(I.GOLD_BOOTS,1,92)];
  const snap=state.snapshot(new V.World('armor'),player);
  player.armor[0].durability=1;
  snap.armor[1]=stack(I.IRON_BOOTS);snap.armor[2].durability=0;snap.armor.push(stack(I.GOLD_HELMET));
  for (const store of [local,db]) {
    assert((await store.save(snap)).ok);
    const restored=store===local ? local : new V.SqliteStorage(new SQL.Database(bytes),undefined,new V.GameStorage(null));
    const save=restored.load('armor');
    assert.deepEqual(save.armor,[stack(I.IRON_HELMET,1,164),null,null,stack(I.IRON_BOOTS,1,194)]);
    assert.equal(save.player.hp,18.4);
    assert.deepEqual(save.inventory.slice(0,2),[stack(I.GOLD_BOOTS,1,40),null]);
  }
});

test('uniform and triangular height providers include endpoints and concentrate triangles near center',()=>{
  for (const sample of [V.sampleUniformY,V.sampleTriangularY]) {
    assert.equal(sample(()=>0,-64,16),-64);
    assert.equal(sample(()=>.999999,-64,16),16);
    let center=0;
    for (let i=0;i<100;i++) for (let j=0;j<100;j++) {
      const values=[i/100,j/100],y=sample(()=>values.shift(),0,99);
      if (y>=25 && y<75) center++;
    }
    assert(Math.abs(center-(sample===V.sampleUniformY?5000:7500))<100);
  }
});

test('seeded veins cross seams, respect depth bounds and keep emerald in highlands',()=>{
  const w=new V.World('mining'), counts={}, vertical=new Set(), seams=new Set();
  const depths={14:[0,319],15:[-63,319],16:[-63,32],17:[-63,16],24:[-16,112],25:[-63,64],26:[-63,15],27:[-16,319]};
  let deep=0,shallow=0;
  for (let x=-3;x<=3;x++) for (let z=-2;z<=2;z++) {
    const data=w.load(x,z).data;
    assert.deepEqual(data,new V.World('mining').generateChunkData(x,z));
    data.forEach((id,i)=>{
      if (!depths[id]) return;
      const y=V.indexY(i), wx=x*16+i%16, wz=z*16+((i>>4)%16);
      assert(y>=depths[id][0] && y<=depths[id][1]);
      if (id===V.EMERALD_ORE) assert(w.terrain(wx,wz)>=82);
      if (id===V.DIAMOND_ORE) {
        if (y>=-59 && y<=-44) deep++;
        if (y>=0 && y<=15) shallow++;
      }
      counts[id]=(counts[id]??0)+1;
      if (data[i-256]===id) vertical.add(id);
      if (i%16===0 && w.getBlock(wx-1,y,wz)===id) seams.add(id);
    });
  }
  assert.deepEqual([...vertical].sort(),Object.keys(depths).map(Number));
  assert.deepEqual([...seams].sort(),[14,15,16,17,24,25,26]);
  assert(deep>shallow*3);
  assert(counts[24]>counts[25] && counts[25]>counts[27] && counts[26]>counts[27]);
});

test('air discard rejects exposed coal on cliffs inside and across chunk borders',t=>{
  const w=new V.World('cliffs');
  // At x=0 the sole exposed neighbor lies outside this chunk; x=8 and 10 face an internal ravine.
  w.terrain=x=>x<0 || x===9 ? 62 : 120;
  const coal=V.ORE_DISTRIBUTIONS.find(d=>d.block===V.COAL_ORE && d.dist==='triangle');
  const original=coal.discardAir;
  t.after(()=>{coal.discardAir=original;});
  coal.discardAir=0;
  const all=w.generateChunkData(0,0);
  coal.discardAir=1;
  const buried=w.generateChunkData(0,0);
  const rejected=new Set();
  all.forEach((id,i)=>{
    if (id!==V.COAL_ORE || V.indexY(i)<=62) return;
    if ([0,8,10].includes(i%16)) {
      assert.notEqual(buried[i],id); rejected.add(i%16);
    } else assert.equal(buried[i],id);
  });
  assert.deepEqual(rejected,new Set([0,8,10]));
});

test('ore harvest gates, multi-drops, smelting, gold recipes and procedural tile mappings',()=>{
  for (const [id,tier,drop,n] of [[24,2,24,1],[25,2,110,3],[26,3,111,4],[27,3,112,1]]) {
    assert.equal(V.BLOCK_MINING[id].hardness,3);
    for (const tool of [140,144,148,152,156,153]) {
      const eligible=tool%4===0 && V.getItemDef(tool).tool.tier>=tier;
      assert.deepEqual(V.getBlockDrop(id,stack(tool)),eligible?stack(drop,n):null);
    }
    assert.equal(V.Textures.getTileForItem(id),id+5);
    assert.equal(V.Textures.getTileForItem(id+85),id+74);
  }
  assert.deepEqual(V.Crafting.smeltOnce(stack(I.COPPER_ORE),stack(I.COAL)).result,stack(I.COPPER_INGOT));
  for (const [i,shape] of ['mmm.s..s.','mm.ms..s.','.m..s..s.','.m..m..s.'].entries()) {
    const grid=[...shape].map(c=>c==='.'?null:stack(c==='m'?I.GOLD_INGOT:I.STICK));
    const result=V.Crafting.craftOnce(grid,3);
    assert.deepEqual(result,stack(156+i,1,32));
    assert.deepEqual(V.getItemDef(result.id).tool,{category:['pickaxe','axe','shovel','sword'][i],tier:1,speed:12,durability:32,damage:[2,3,1.5,4][i]});
  }
  for (let i=0;i<20;i++) assert.equal(V.Textures.getTileForItem(156+i),102+i);
});
