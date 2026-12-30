const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
global.window=global;
for (const name of ['math','world','items','crafting','combat','hunger','physics','entities','storage',
  'weather','textures','models','renderer','audio','input','hud']) require(`../js/${name}.js`);
const V=window.VoxelCraft;
const night={timeOfDay:0},day={timeOfDay:1};

function arena(dimension='overworld',floor=V.GRASS) {
  const cells=new Map(),world={dimension,chunkAt:()=>true,
    getBlock(x,y,z){return cells.get(`${x},${y},${z}`)??(y===0?floor:V.AIR);},
    setBlock(x,y,z,id){cells.set(`${x},${y},${z}`,id);return true;},
    isSolid(x,y,z){return V.blocks[this.getBlock(x,y,z)].solid;}};
  const animals=new V.EntityManager(world),player=new V.Player([.5,1,.5]);
  animals.timer=100;
  return {world,animals,player};
}

test('dimension species have the requested attributes, attack stats and drop ranges',()=>{
  for (const [type,dimension,hp,height,speed,damage,range,cooldown,aggro,drops] of [
    ['blaze','nether',20,1.8,2.4,5,16,2,20,[[182,1,2]]],
    ['ghast','nether',10,3.2,2,8,28,3,32,[[108,1,2]]],
    ['zombified_piglin','nether',20,1.9,2.8,5,2,1,16,[[103,1,1],[127,0,2]]],
    ['enderman','end',40,2.9,3.6,7,2.2,1,18,[[184,1,1]]],
    ['ender_dragon','end',200,3.8,7.5,10,24,2.8,64,[[184,2,4]]]
  ]) {
    const s=V.species[type];
    assert.deepEqual([s.dimension,s.hp,s.height,s.speed,s.attackDamage,s.attackRange,s.attackCooldown,s.aggroRange,s.hostile],
      [dimension,hp,height,speed,damage,range,cooldown,aggro,true]);
    for (const i of [1,2]) assert.deepEqual(V.Combat.getMobDrops(type,()=>i-1),
      drops.filter(d=>d[i]).map(d=>({id:d[0],count:d[i]})));
  }
  assert.ok(V.species.ghast.explosive && V.species.enderman.teleports && V.species.ender_dragon.boss);
});

test('spawn floors, daylight and dimension filters exclude foreign mobs and random bosses',()=>{
  for (const [dimension,floors,allowed] of [
    ['nether',[V.NETHERRACK,V.NETHER_BRICKS,V.SOUL_SAND],['blaze','ghast','zombified_piglin']],
    ['end',[V.END_STONE,V.OBSIDIAN,V.PURPUR_BLOCK],['enderman']]
  ]) for (const floor of floors) {
    const {world}=arena(dimension,floor);
    for (const type of Object.keys(V.species)) assert.equal(V.canSpawnAt(world,type,0,1,0,null,day),allowed.includes(type),type);
    world.setBlock(0,0,0,V.GRASS);
    assert.equal(V.canSpawnAt(world,allowed[0],0,1,0,null,night),false);
  }
  const {world}=arena();
  for (const type of Object.keys(V.species)) {
    assert.equal(V.canSpawnAt(world,type,0,1,0,null,night),['zombie','skeleton','spider','creeper','enderman'].includes(type));
    assert.equal(V.canSpawnAt(world,type,0,1,0,null,day),!V.species[type].hostile);
  }
});

test('population searches beneath Nether roofs and across the End surface; rare night roll spawns an enderman',t=>{
  t.mock.method(Math,'random',()=>.99);
  for (const [dimension,floor,expected] of [['nether',V.NETHERRACK,['blaze','ghast','zombified_piglin']],
    ['end',V.END_STONE,['enderman']],['overworld',V.GRASS,['enderman']]]) {
    const {world,animals}=arena(dimension,floor);
    const data=new Uint8Array(V.HEIGHT*V.CHUNK_SIZE**2);
    const layer=(y,id)=>data.fill(id,V.worldIndex(0,y,0),V.worldIndex(0,y+1,0));
    layer(0,floor);
    if (dimension==='nether') layer(120,V.BEDROCK);
    world.chunkAt=()=>({data});
    if (dimension!=='overworld') assert.equal(animals.populate([0,1,0],false,day),undefined);
    for (const type of expected) assert.equal(animals.populate([0,1,0],true,dimension==='overworld'?night:day)?.species,type);
  }
});

for (const type of ['zombified_piglin','enderman']) test(`${type} stays calm until struck by melee or arrow`,()=>{
  for (const ranged of [false,true]) {
    const {animals,player}=arena(),e=animals.spawn(type,3.5,1,.5);
    const act=d=>V.Combat.computeHostileAction(e,[e.x+d,e.y,e.z]);
    assert.equal(act(1).hit,false);assert.equal(act(5).chasing,false);
    let teleports=0;
    const opts={onTeleport:mob=>{assert.equal(mob,e);teleports++;}};
    if (ranged) {
      animals.fireArrow({owner:'player',damage:2,x:.5,y:2,z:.5,vx:22,vy:0,vz:0});
      animals.stepArrows(.2,player,null,opts);
    } else assert.ok(animals.attack([.5,2,.5],[1,0,0],5,opts));
    assert.ok(e.provoked && act(1).hit && act(5).chasing);
    assert.equal(teleports,type==='enderman'?1:0);
    if (teleports) assert.ok(Math.abs(Math.hypot(e.x-3.5,e.z-.5)-9)<=3);
  }
});

test('water and exposed rain teleport to supported dry space without provoking',()=>{
  for (const wet of [true,false]) {
    const {animals,world}=arena(),e=animals.spawn('enderman',.5,1,.5);
    if (wet) world.setBlock(0,1,0,V.WATER);
    let calls=0;
    animals.step(e,.05,wet?night:{type:'rain',intensity:1},undefined,{onTeleport:()=>calls++});
    assert.equal(calls,1);assert.ok(!e.provoked);
    assert.ok(world.isSolid(Math.floor(e.x),e.y-1,Math.floor(e.z)));
    assert.equal(world.getBlock(Math.floor(e.x),e.y,Math.floor(e.z)),V.AIR);
  }
});

for (const [type,kind,speed,cause] of [['blaze','fireball',18,'Burned by a blaze'],
  ['ghast','ghast_fireball',15,'Fireballed by a ghast'],['ender_dragon','dragon_fireball',20,'Roasted by the Ender Dragon']]) {
  test(`${type} flies, fires a straight ${kind} and deals full impact damage`,()=>{
    const {animals,player}=arena(),e=animals.spawn(type,8.5,1,.5);
    let shots=0,blasts=0;
    const events={onFireball:()=>shots++,onExplosion:()=>blasts++};
    animals.update(player.position,.05,player,null,night,events);
    assert.ok(e.y>1);assert.equal(shots,1);
    const [a]=animals.arrows,vy=a.vy;
    assert.equal(a.kind,kind);assert.ok(Math.abs(Math.hypot(a.vx,a.vy,a.vz)-speed)<1e-8);
    animals.stepArrows(.1,player,null,events);assert.equal(a.vy,vy);
    player.hp=V.species[type].attackDamage;
    animals.stepArrows(1,player,null,events);
    assert.equal(player.hp,0);assert.equal(player.cause,cause);assert.equal(animals.arrows.length,0);
    assert.equal(blasts,type==='blaze'?0:1);
  });
}

test('ghast blast breaks nearby terrain but spares bedrock, obsidian and distant blocks',()=>{
  const {world,animals,player}=arena();
  for (const [z,id] of [[0,V.STONE],[1,V.BEDROCK],[-1,V.OBSIDIAN],[2,V.STONE]]) world.setBlock(4,2,z,id);
  animals.fireArrow({owner:'ghast',kind:'ghast_fireball',damage:8,x:1,y:2.5,z:.5,vx:15,vy:0,vz:0});
  animals.stepArrows(.4,player);
  assert.deepEqual([0,1,-1,2].map(z=>world.getBlock(4,2,z)),[V.AIR,V.BEDROCK,V.OBSIDIAN,V.STONE]);
});

test('one dragon orbits and swoops beyond despawn range; only surviving crystals heal it',()=>{
  const world=new V.World('ring','end'),player=new V.Player([90,70,0]);
  const animals=new V.EntityManager(world,[],new V.GameState({dimension:'end'}));
  const [dragon]=animals.entities;
  assert.deepEqual([dragon.x,dragon.y,dragon.z],[0,78,0]);
  assert.equal(animals.spawn('ender_dragon',1,1,1),undefined);
  animals.timer=100;dragon.hp=198;
  const tick=n=>{for(let i=0;i<n;i++) animals.update(player.position,.05,player);};
  tick(20);assert.equal(dragon.hp,199);tick(60);assert.equal(dragon.hp,200);assert.ok(dragon.y<74);
  tick(140);assert.equal(animals.entities.length,1);assert.ok(Math.abs(Math.hypot(dragon.x,dragon.z)-20)<2);
  assert.ok(dragon.y>74);
  let crystals=0;
  for (let i=0;i<8;i++) {
    const x=Math.round(24*Math.cos(i*Math.PI/4)),z=Math.round(24*Math.sin(i*Math.PI/4));
    world.load(V.chunkCoord(x),V.chunkCoord(z));
    for(let y=75;y<=87;y++) if(world.getBlock(x,y,z)===V.END_CRYSTAL) {world.setBlock(x,y,z,V.AIR);crystals++;}
  }
  assert.equal(crystals,8);dragon.hp=190;tick(20);assert.equal(dragon.hp,190);
  world.chunks.clear();tick(20);assert.equal(dragon.hp,190);
});

test('dragon victory activates eight exit cells and the egg, saves and suppresses respawn',()=>{
  const world=new V.World('victory','end'),state=new V.GameState({seed:'victory',dimension:'end'});
  const edits=[],events={onUrgentEdit:(x,z)=>edits.push([x,z]),onDragonDefeated:()=>edits.push('won')};
  const animals=new V.EntityManager(world,[],state,events);
  assert.ok(animals.attack([0,79,5],[0,0,-1],6,{damage:200}));
  assert.ok(state.dragonDefeated);assert.equal(edits.length,10);assert.equal(edits.at(-1),'won');
  for(let x=-1;x<=1;x++) for(let z=-1;z<=1;z++) assert.equal(world.getBlock(x,62,z),x||z?V.END_PORTAL:V.BEDROCK);
  assert.equal(world.getBlock(0,66,0),V.DRAGON_EGG);
  const snapshot=state.snapshot(world,new V.Player([0,65,34]),animals);
  const {snapshot:saved}=V.parseWorldImport(V.serializeWorldExport(snapshot));
  assert.equal(saved.dragonDefeated,true);
  const data=new Map(),store=new V.GameStorage({getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)});
  assert.ok(store.save(saved).ok);
  const restored=store.load('victory');assert.equal(restored.dragonDefeated,true);
  const loaded=new V.World(restored.seed,restored.dimension),session=new V.GameState(restored);
  loaded.importEdits(restored.edits,true);loaded.load(0,0);
  assert.equal(loaded.getBlock(0,66,0),V.DRAGON_EGG);
  const player=new V.Player([1.5,62,.5]);
  assert.equal(player.tickPortal(loaded,.6),'overworld');
  const overworld=session.switchDimension(loaded,player,'overworld');
  const end=session.switchDimension(overworld,player,'end');
  const next=new V.EntityManager(end,[],session);
  next.timer=10;next.update(player.position,.05,player);
  assert.equal(next.entities.length,0);
  end.load(0,0);assert.equal(end.getBlock(1,62,0),V.END_PORTAL);
});

function ui() {
  const node=()=>({style:{setProperty(){}},dataset:{},append(){},setAttribute(){},addEventListener(k,fn){this[k]=fn;}});
  const nodes={},get=id=>nodes[id]??=node();
  const document={...node(),createElement:node,getElementById:get,querySelector:s=>get(s.slice(1))};
  const window={...node(),VoxelCraft:V},audio=new V.AudioEngine({window});
  const hud=V.createHudController({window,document,audio,scheduleSave(){}});
  const input=V.createInputController({window,document,audio,hud,canvas:node(),play:node(),markUrgentEdit(){}});
  const session={...arena(),state:{selected:1,inventory:[null],armor:[]},handState:{},renderer:{},drops:{spawn(){}}};
  hud.bind(session);input.bind(session);
  return {...session,hud,input,get,audio};
}

test('mining an End crystal triggers one audible explosion with a 2.2 block radius',()=>{
  const {world,player,input,audio}=ui();
  let count=0;audio.playExplosion=()=>count++;
  player.target=()=>({x:3,y:2,z:0,blockId:V.END_CRYSTAL});
  world.setBlock(3,2,0,V.END_CRYSTAL);world.setBlock(5,2,0,V.STONE);world.setBlock(6,2,0,V.STONE);
  input.mine(2);
  assert.equal(count,1);assert.equal(world.getBlock(5,2,0),V.AIR);assert.equal(world.getBlock(6,2,0),V.STONE);
});

test('HUD shows the live dragon health and hides on death',()=>{
  const {animals,hud,get}=ui();
  const refresh=()=>hud.updateHud({camera:{mode:'first'},weather:{type:'clear',getTimeLabel:()=>''},cooldown:1,dt:.05});
  refresh();assert.ok(get('boss-bar').hidden);
  const e=animals.spawn('ender_dragon',0,78,0);e.hp=101;
  refresh();assert.equal(get('boss-bar').hidden,false);assert.equal(get('boss-health').value,101);
  e.hp=0;refresh();assert.ok(get('boss-bar').hidden);
});

test('audio cues safely skip missing contexts and muted playback',()=>{
  const audio=new V.AudioEngine({window:{}});audio.unlock();
  for (const muted of [false,true]) {
    audio.setMuted(muted);
    audio.playPortal();audio.playFireball();audio.playTeleport();audio.playDragon();
  }
});

test('renderer uses all exported quads, batches palette updates and falls back without models',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  assert.match(html,/js\/models\.js[\s\S]*js\/renderer\.js/);
  const payload=require('../assets/models/creatures.json'),models=V.CreatureModels;
  const entities=Object.keys(V.species).map(species=>({species,x:0,y:0,z:0,yaw:0}));
  let vertices,uploads=0;
  const colors=new Set(),ctx={fillRect(x,y,w,h){assert.deepEqual([y,w,h],[255,1,1]);colors.add(this.fillStyle);}};
  const renderer={atlas:{getContext:()=>ctx},refreshAtlas(){uploads++;},drawDynamic:v=>{vertices=v;}};
  const draw=(list,shots=[])=>V.Renderer.prototype.drawAnimals.call(renderer,list,1,shots);
  models.setModels({});draw([entities[0]]);assert.ok(vertices.length>0);
  models.setModels(payload);draw(entities);
  const quads=Object.values(payload.creatures).flat().reduce((n,p)=>n+p.quads.length,0);
  assert.equal(vertices.length,quads*24);assert.ok(vertices.every(Number.isFinite));
  assert.ok(colors.size>0);assert.equal(uploads,1);draw(entities);assert.equal(uploads,1);
  draw([],['fireball','ghast_fireball','dragon_fireball'].map(kind=>({x:0,y:0,z:0,kind})));
  assert.equal(vertices.length,3*6*24);assert.ok(vertices.filter((_,i)=>i%6===5).every(v=>v<0));
});
