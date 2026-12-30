const test=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
for (const name of ['math','world','items','crafting','combat','hunger','physics','entities','storage',
  'textures','renderer','input','audio']) require(`../js/${name}.js`);
const V=global.VoxelCraft,{ITEMS:I,createStack:stack}=V;

function arena(distance=2) {
  const cells=new Map(),world={
    chunkAt:()=>true,
    getBlock(x,y,z){return cells.get(`${x},${y},${z}`)??(y<1?V.BEDROCK:V.AIR);},
    setBlock(x,y,z,id){cells.set(`${x},${y},${z}`,id);return true;},
    isSolid(x,y,z){return V.blocks[this.getBlock(x,y,z)].solid;}
  };
  const animals=new V.EntityManager(world),player=new V.Player([distance+.5,1,.5]);
  animals.timer=100;
  const drops=[],events=[],onDrop=s=>drops.push(s);
  const opts={onFuse:()=>events.push('fuse'),onExplosion:()=>events.push('boom'),onBow:()=>events.push('bow'),
    onHit:()=>events.push('hit'),onBlockChanged:(...args)=>events.push(args)};
  const tick=(n=1)=>{for(let i=0;i<n;i++) animals.update(player.position,.025,player,onDrop,{timeOfDay:0},opts);};
  return {world,animals,player,drops,events,onDrop,opts,tick};
}

function controls({world,animals,player}) {
  const node=()=>({addEventListener(type,fn){this[type]=fn;}}),canvas=node();
  const document={...node(),pointerLockElement:canvas,getElementById:()=>({})};
  const state={inventory:[stack(I.BOW),null,stack(I.ARROW,2)],selected:1,phase:V.PHASES.PLAYING,chests:{}};
  const calls=[],handState={};
  const input=V.createInputController({window:{...node(),VoxelCraft:V},canvas,document,play:node(),
    audio:{unlock(){},playBow:()=>calls.push('bow')},hud:{changed:()=>calls.push('changed')},
    markUrgentEdit:(x,z)=>calls.push([x,z])});
  input.bind({state,world,animals,player,handState,drops:{spawn:(...args)=>calls.push(args)}});
  const use=(hold=0)=>{
    document.mousedown({button:2,preventDefault(){}});
    if (hold>0) input.updateHand(hold);
    document.mouseup({button:2,preventDefault(){}});
  };
  return {state,calls,input,handState,use};
}

test('fuse starts once, pauses in the buffer zone, cools on retreat or occlusion and restarts',()=>{
  const {animals,player,tick,world,events}=arena();
  const e=animals.spawn('creeper',.5,1,.5);
  tick(20);assert.deepEqual(events,['fuse']);assert(Math.abs(e.fuse-.5)<1e-8);
  player.position[0]=4.5;tick();assert(Math.abs(e.fuse-.5)<1e-8);
  player.position[0]=12;tick();assert(Math.abs(e.fuse-.4625)<1e-8);
  tick(14);assert.equal(e.fuse,0);
  player.position[0]=e.x+2;tick(4);assert.deepEqual(events,['fuse','fuse']);
  world.setBlock(2,2,0,V.STONE);tick(4);assert.equal(e.fuse,0);
  assert.equal(player.hp,20);
});

test('detonation respects the sphere, protected blocks and fluids; damages and knocks back nearby targets',t=>{
  const {animals,world,player,drops,events,tick}=arena();
  t.mock.method(Math,'random',()=>.1);
  const bird=animals.spawn('chicken',.5,1,-.5),cow=animals.spawn('cow',.5,1,4.5),far=animals.spawn('pig',.5,1,7.5);
  for (const mob of [bird,cow,far]) mob.decision=10;
  animals.spawn('creeper',.5,1,.5);
  for (const [x,z,id] of [[-1,0,V.DIRT],[-2,0,V.STONE],[-3,0,V.OBSIDIAN],[0,2,V.WATER],[0,3,V.LAVA],[3,3,V.DIRT]])
    world.setBlock(x,1,z,id);
  tick(59);assert.equal(player.hp,20);tick();
  assert.deepEqual(events,['fuse','boom',[-2,1,0,V.STONE],[-1,1,0,V.DIRT]]);
  assert.deepEqual([-1,-2,-3].map(x=>world.getBlock(x,1,0)),[V.AIR,V.AIR,V.OBSIDIAN]);
  assert.equal(world.getBlock(0,0,0),V.BEDROCK);assert.equal(world.getBlock(3,1,3),V.DIRT);
  assert.deepEqual([2,3].map(z=>world.getBlock(0,1,z)),[V.WATER,V.LAVA]);
  assert.deepEqual(animals.entities,[cow,far]);assert(bird.hp<=0);
  assert(cow.hp<10 && cow.vz>0 && cow.vy>0);assert.equal(far.hp,10);
  assert(Math.abs(player.hp-(20-18*(1-2/5.25)))<1e-7 && player.vx>0 && player.verticalSpeed>0);
  assert.deepEqual(drops.map(s=>s.id),[I.COBBLESTONE,I.DIRT,I.RAW_CHICKEN]);
});

test('exploded chest contents keep durability, clear storage and mark the chunk; lethal blast records cause',()=>{
  const a=arena(),{state,calls,input}=controls(a);
  a.player.hp=1;
  a.world.setBlock(-1,1,0,I.CHEST);state.chests['-1,1,0']=[null,stack(I.BOW,1,35)];
  a.opts.onBlockChanged=input.blockRemoved;
  a.animals.spawn('creeper',.5,1,.5);a.tick(60);
  assert.deepEqual(state.chests,{});
  assert.deepEqual(calls,[[-1,0],[I.BOW,1,-.5,1.5,.5,{durability:35}]]);
  assert.equal(a.player.cause,'Blown up by a creeper');
});

const arrow={x:.5,y:2,z:.5,vx:28,vy:0,vz:0,damage:7,owner:'player'};
test('arrows fall, stop at a wall before a mob, and expire after 12 seconds in free flight',()=>{
  const {animals,world,player}=arena();
  const mob=animals.spawn('pig',5.5,1,.5);
  world.setBlock(4,1,0,V.STONE);world.setBlock(4,2,0,V.STONE);
  const a=animals.fireArrow(arrow);animals.stepArrows(.1,player);
  assert(Math.abs(a.x-3.3)<1e-8 && Math.abs(a.vy+1.8)<1e-8 && a.y<2);
  animals.stepArrows(.5,player);assert.equal(animals.arrows.length,0);assert.equal(mob.hp,10);
  animals.fireArrow({...arrow,y:2000});animals.stepArrows(11.9,player);assert.equal(animals.arrows.length,1);
  animals.stepArrows(.1,player);assert.equal(animals.arrows.length,0);
});

test('player arrows hit the nearest living mob, apply knockback, and award gunpowder before detonation',()=>{
  const {animals,player,events,drops,onDrop,opts}=arena();
  const far=animals.spawn('cow',7,1,.5),e=animals.spawn('creeper',4,1,.5,{fuse:1});
  for (let i=0;i<3;i++) {
    animals.fireArrow(arrow);animals.stepArrows(.3,player,onDrop,opts);
    assert.equal(animals.arrows.length,0);assert.equal(e.hp,20-7*(i+1));
  }
  assert(e.vx>0 && e.vy>0);assert.equal(e.flash,.2);assert.equal(far.hp,10);
  assert.deepEqual(events,['hit','hit','hit']);assert.deepEqual(animals.entities,[far]);
  assert.equal(drops.length,1);assert.equal(drops[0].id,I.GUNPOWDER);assert([1,2].includes(drops[0].count));
});

test('skeleton seeks line of sight, fires on cooldown, and hits only on projectile contact',()=>{
  const {animals,player,world,tick,events}=arena(8);
  const e=animals.spawn('skeleton',.5,1,.5);
  world.setBlock(3,2,0,V.STONE);tick();assert(e.moving);assert.equal(animals.arrows.length,0);
  world.setBlock(3,2,0,V.AIR);tick();assert(!e.moving);assert.equal(e.attackCooldown,1.8);
  const [a]=animals.arrows;assert.equal(a.owner,'skeleton');assert(Math.abs(Math.hypot(a.vx,a.vy,a.vz)-22)<1e-8);
  assert.equal(player.hp,20);tick(20);assert.equal(player.hp,16);assert(player.vx>0 && player.verticalSpeed>0);
  assert.deepEqual(events,['bow']);assert.equal(animals.arrows.length,0);
  player.hp=4;tick(75);assert.equal(player.cause,'Shot by a skeleton');assert.deepEqual(events,['bow','bow']);
});

test('skeleton closes the gap beyond range and pauses to shoot at twelve blocks',()=>{
  const {animals,tick}=arena(13);
  const e=animals.spawn('skeleton',.5,1,.5);
  tick();assert(e.moving);assert.equal(animals.arrows.length,0);
  tick(16);assert.equal(animals.arrows.length,1);assert(!e.moving);
  tick();assert(e.moving);
});

test('renderer points shafts along velocity and swells and flashes the primed mob',()=>{
  function draw(mobs,arrows) {
    let vertices;
    V.Renderer.prototype.drawAnimals.call({drawDynamic:v=>vertices=v},mobs,0,arrows);
    assert(vertices.length && vertices.every(Number.isFinite));
    const axis=i=>vertices.filter((_,k)=>k%6===i);
    return {span:[0,1,2].map(i=>Math.max(...axis(i))-Math.min(...axis(i))),colors:new Set(axis(3))};
  }
  for (const [axis,key] of ['vx','vy','vz'].entries()) {
    const {span}=draw([],[{...arrow,vx:0,[key]:-20}]);
    assert(span[axis]>.7 && span.every((size,i)=>axis===i || size<.1));
  }
  const e=arena().animals.spawn('creeper',0,1,0);
  const idle=draw([e],[]),primed=draw([{...e,fuse:.65}],[]);
  assert(primed.span[1]>idle.span[1]);assert(idle.colors.size>1);assert.equal(primed.colors.size,1);
});

test('bow and four arrows use shaped table recipes and separate icon tiles',()=>{
  const s=I.STICK,f=I.STRING;
  for (const [pattern,result] of [[[0,s,f,s,0,f,0,s,f],stack(I.BOW)],[[0,I.GRAVEL,0,0,s,0,0,f,0],stack(I.ARROW,4)]]) {
    const grid=pattern.map(id=>id?stack(id):null);
    assert(!V.Crafting.listCraftable(grid,2).some(r=>r.result.id===result.id));
    assert.deepEqual(V.Crafting.craftOnce(grid,3),result);assert(grid.every(s=>!s));
  }
  assert.deepEqual([I.BOW,I.ARROW].map(V.Textures.getTileForItem),[125,126]);
});

test('right click draws and releases one arrow and durability per shot, scaling with charge and respecting cooldown',()=>{
  const a=arena(),{state,calls,use,handState}=controls(a),{player,animals}=a;
  player.pitch=0;use(.75);
  assert.equal(handState.action,'bow_release');assert.equal(player.attackCooldown,.35);
  use(.75);
  assert.equal(animals.arrows.length,1);assert.deepEqual(calls,['bow','changed']);
  const shot=animals.arrows[0];assert.deepEqual([shot.x,shot.y,shot.z],player.eye());
  assert.equal(shot.vz,-36);assert.equal(shot.damage,9.1);assert.equal(shot.owner,'player');
  assert.deepEqual(state.inventory,[stack(I.BOW,1,383),null,stack(I.ARROW)]);
  player.attackCooldown=0;use(0);player.attackCooldown=0;use(.5);
  assert.equal(animals.arrows.length,2);assert.equal(player.attackCooldown,0);
  assert.ok(Math.abs(animals.arrows[1].vz)<Math.abs(shot.vz));
  assert.deepEqual(state.inventory,[stack(I.BOW,1,382),null,null]);
});

test('bow, fuse and explosion synthesize finite bursts and tolerate mute or missing Web Audio',()=>{
  const noop=()=>{},stops=[],param={setValueAtTime:noop,setTargetAtTime:noop,linearRampToValueAtTime:noop,exponentialRampToValueAtTime:noop};
  const node=()=>({gain:param,frequency:param,connect:noop,start:noop,stop:t=>stops.push(t)});
  const ctx={currentTime:0,sampleRate:8000,createGain:node,createBiquadFilter:node,createOscillator:node,
    createBufferSource:node,createBuffer:()=>({getChannelData:()=>new Float32Array(16)})};
  for (const contextFactory of [undefined,()=>ctx]) {
    const audio=new V.AudioEngine({window:{},contextFactory});audio.unlock();
    for (const method of ['playBow','playFuse','playExplosion']) {
      const n=stops.length;audio[method]();assert.equal(stops.length>n,!!contextFactory);
      const count=stops.length;audio.setMuted(true);audio[method]();assert.equal(stops.length,count);audio.setMuted(false);
    }
  }
  assert(stops.every(t=>Number.isFinite(t)&&t>0));
});
