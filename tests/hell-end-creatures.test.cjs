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
    const {animals,player}=arena(type==='ender_dragon'?'end':'nether'),e=animals.spawn(type,8.5,1,.5);
    if (type==='ender_dragon') Object.assign(e,{phaseTimer:0,nextAttack:'breath'});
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

test('survival dragon alternates dives and breath with orbit breaks; creative disables attacks',()=>{
  const {animals,player}=arena('end'),e=animals.spawn('ender_dragon',0,78,0);
  const phases=[],shots=[];
  let breaths=0;
  const events={onDragonAttack(phase,mob){assert.equal(mob,e);phases.push(phase);},
    onDragonBreath(mouth,dir,mob){
      assert.equal(mob,e); breaths++;
      assert.deepEqual(mouth,[e.x+Math.sin(e.yaw)*5,e.y+2.3,e.z-Math.cos(e.yaw)*5]);
      assert.ok(Math.abs(Math.hypot(...dir)-1)<1e-8);
    },onFireball(){shots.push(breaths);}};
  const tick=n=>{for(let i=0;i<n;i++) animals.update(player.position,.05,player,null,day,events);};
  player.position=[0,62,0];tick(109);
  assert.equal(e.attackPhase,'orbit');assert.ok(Math.abs(Math.hypot(e.x,e.z)-30)<2);
  assert.ok(Math.abs(e.y-82)<1);tick(1);
  assert.equal(e.attackPhase,'dive');assert.equal(e.jawOpen,.7);assert.ok(e.pitch<0);
  tick(60);assert.equal(e.attackPhase,'orbit');
  assert.equal(player.hp,12);assert.ok(Math.hypot(player.vx,player.vz)>10 && player.verticalSpeed>0);
  tick(110);assert.equal(e.attackPhase,'breath');assert.equal(e.jawOpen,1);
  tick(64);assert.equal(e.attackPhase,'orbit');assert.equal(breaths,64);
  assert.deepEqual(shots,[1,17,33,49]);assert.deepEqual(phases,['dive','breath']);
  player.gameMode='creative';tick(120);assert.equal(e.attackPhase,'orbit');assert.equal(phases.length,2);
});

test('one dragon persists beyond despawn range and heals twice per second from the closest surviving crystal',()=>{
  const world=new V.World('ring','end'),player=new V.Player([90,70,0]);
  const animals=new V.EntityManager(world,[],new V.GameState({dimension:'end'}));
  const [dragon]=animals.entities;
  assert.deepEqual([dragon.x,dragon.y,dragon.z],[0,78,0]);
  assert.equal(animals.spawn('ender_dragon',1,1,1),undefined);
  animals.timer=100;dragon.hp=196;
  const healing=[];
  animals.events={onDragonHeal(e,c,was){assert.equal(e,dragon);assert.equal(e.healingCrystal,c);healing.push(was);}};
  const nearest=animals.nearestCrystal({x:36,y:80,z:0});
  assert.equal(nearest[0],36.5);assert.equal(nearest[2],.5);
  const tick=n=>{for(let i=0;i<n;i++) animals.update(player.position,.05,player);};
  tick(20);assert.equal(dragon.hp,198);assert.ok(dragon.healingCrystal);
  assert.deepEqual(healing,[false,...Array(19).fill(true)]);
  tick(20);assert.equal(dragon.hp,200);assert.equal(dragon.healingCrystal,null);
  assert.equal(animals.entities.length,1);dragon.hp=190;tick(1);
  let crystals=0;
  for (const [x,z] of V.END_TOWERS) {
    world.load(V.chunkCoord(x),V.chunkCoord(z));
    for(let y=77;y<=93;y++) if(world.getBlock(x,y,z)===V.END_CRYSTAL) {world.setBlock(x,y,z,V.AIR);crystals++;}
  }
  assert.equal(crystals,10);tick(20);assert.equal(dragon.hp,190);assert.equal(dragon.healingCrystal,null);
  world.chunks.clear();tick(20);assert.equal(dragon.hp,190);
  assert.equal(animals.hasCrystal(),false);assert.equal(healing.length,41);
});

test('dragon victory fills all 20 bowl cells up to the rim, places the egg, saves and suppresses respawn',()=>{
  const world=new V.World('victory','end'),state=new V.GameState({seed:'victory',dimension:'end'});
  const edits=[],events={onUrgentEdit:(x,z)=>edits.push([x,z]),onDragonDefeated:()=>edits.push('won')};
  const animals=new V.EntityManager(world,[],state,events);
  assert.ok(animals.attack([0,79,5],[0,0,-1],6,{damage:200}));
  assert.ok(state.dragonDefeated);assert.equal(edits.length,22);assert.equal(edits.at(-1),'won');
  let cells=0;
  for(let x=-3;x<=3;x++) for(let z=-3;z<=3;z++) {
    const r=Math.hypot(x,z);
    if (r>3.5) continue;
    const interior=r>0 && r<=2.5;
    assert.equal(world.getBlock(x,62,z),interior?V.END_PORTAL:V.BEDROCK);
    if (interior) {cells++;assert.ok(edits.some(([a,b])=>a===x && b===z));}
  }
  assert.equal(cells,20);
  assert.equal(world.getBlock(0,66,0),V.DRAGON_EGG);
  const snapshot=state.snapshot(world,new V.Player([0,65,V.END_SPAWN_Z]),animals);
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
  const label=get('boss-bar').firstChild={nodeType:3};
  refresh();assert.equal(get('boss-bar').hidden,false);assert.equal(get('boss-health').value,101);
  assert.equal(label.nodeValue,'Ender Dragon');
  e.attackPhase='dive';refresh();assert.equal(label.nodeValue,'Ender Dragon · Dive Attack!');
  e.attackPhase='breath';refresh();assert.equal(label.nodeValue,'Ender Dragon · Dragon Breath!');
  e.healingCrystal=[1,80,1];refresh();assert.equal(label.nodeValue,'Ender Dragon · Healing!');
  e.hp=0;refresh();assert.ok(get('boss-bar').hidden);
});

test('audio cues safely skip missing contexts and muted playback',()=>{
  const audio=new V.AudioEngine({window:{}});audio.unlock();
  for (const muted of [false,true]) {
    audio.setMuted(muted);
    audio.playPortal();audio.playFireball();audio.playTeleport();audio.playDragon();
  }
});

test('healing beam pulses between crystal and dragon with two crossed emissive strips',()=>{
  V.CreatureModels.setModels(require('../assets/models/creatures.json'));
  const e={species:'ender_dragon',x:4,y:80,z:8,yaw:0,healingCrystal:[7,90,6]};
  let vertices;
  const renderer={particleOptions:{colorToTile:hex=>hex==='#a34cff'?1:2},drawDynamic:v=>{vertices=v;}};
  const draw=time=>V.Renderer.prototype.drawAnimals.call(renderer,[e],time);
  draw(0);
  for(const i of [0,48]) {
    for(let j=0;j<3;j++) {
      assert.equal((vertices[i+j]+vertices[i+j+6])/2,e.healingCrystal[j]);
      assert.equal((vertices[i+j+12]+vertices[i+j+18])/2,[4,81.8,8][j]);
    }
    for(let j=5;j<48;j+=6) assert.equal(vertices[i+j],-1.12);
  }
  assert.notEqual(vertices[3],vertices[51]);
  const first=vertices[0],size=vertices.length;
  draw(Math.PI/24);assert.notEqual(vertices[0],first);
  e.healingCrystal=null;draw(0);assert.equal(vertices.length,size-96);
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
