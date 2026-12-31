const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
global.window=global;
for (const name of ['math','world','items','crafting','combat','hunger','physics','storage',
  'audio','worker-client','chunk-streamer','hud','input']) require(`../js/${name}.js`);
const V=window.VoxelCraft, {ITEMS:I,createStack:stack}=V;

function preferences() {
  const values=new Map();
  return {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
}

function mockContext() {
  const param=()=>({setValueAtTime(v,t){this.initial=v;this.start=t;},
    linearRampToValueAtTime(v){this.peak=v;},exponentialRampToValueAtTime(v){this.end=v;},
    setTargetAtTime(v,t,tau){assert.ok(tau>0);this.target=v;}});
  const sources=[], filters=[];
  function node() {return {connect(dest){this.dest=dest;},disconnect(){this.dest=null;}};}
  function source() {
    const s={...node(),start(t=0){this.startTime=t;},stop(t){this.stopped=true;this.stopTime=t;}};
    sources.push(s);
    return s;
  }
  return {sources,filters,currentTime:0,sampleRate:8000,state:'suspended',destination:{},
    resume(){this.state='running';},close(){this.state='closed';},
    createBuffer:(channels,n)=>({getChannelData:()=>new Float32Array(n)}),
    createBufferSource:source,createOscillator:()=>Object.assign(source(),{frequency:param()}),
    createGain:()=>({...node(),gain:param()}),createBiquadFilter(){
      const f={...node(),frequency:param()};filters.push(f);return f;
    }};
}

test('unsupported or blocked audio and preferences leave gameplay usable',()=>{
  const host={get localStorage(){throw Error('blocked');}};
  for (const contextFactory of [undefined,()=>{throw Error('blocked');}]) {
    const audio=new V.AudioEngine({window:host,contextFactory});
    audio.unlock();audio.playSwing();audio.playThunder();audio.updateAmbience({intensity:1});
    assert.equal(audio.toggleMute(),true);
    audio.pause();audio.resume();audio.dispose();
  }
});

test('gesture creates one context; effects use finite envelopes, surface filters and distinct critical hits',()=>{
  let calls=0;
  const ctx=mockContext(), audio=new V.AudioEngine({contextFactory:()=>{calls++;return ctx;}});
  audio.playFootstep(I.GRASS);audio.resume();
  assert.equal(calls,0);
  audio.unlock();audio.unlock();
  assert.equal(calls,1);
  assert.equal(ctx.state,'running');
  const cue=(fn,n)=>{
    const before=ctx.sources.length;
    fn();
    const nodes=ctx.sources.slice(before);
    assert.equal(nodes.length,n);
    for (const s of nodes) {
      assert.ok(s.stopTime>s.startTime);
      const gain=s.frequency?s.dest:s.dest.dest;
      assert.ok(gain.gain.peak>gain.gain.end);
      assert.equal(gain.dest.dest,ctx.destination);
    }
    return nodes;
  };
  cue(()=>audio.playFootstep(I.GRASS),1);
  cue(()=>audio.playFootstep(I.STONE),1);
  assert.ok(ctx.filters[0].frequency.initial<ctx.filters[1].frequency.initial);
  const down=cue(()=>audio.playBlockBreak(I.STONE),2)[1].frequency;
  const up=cue(()=>audio.playBlockPlace(I.WOOD),2)[1].frequency;
  assert.ok(down.initial>down.end && up.initial<up.end);
  cue(()=>audio.playSwing(),1);cue(()=>audio.playHit(),2);cue(()=>audio.playHit(true),3);
  cue(()=>audio.playHurt(),1);
  cue(()=>audio.playPortal(),2);cue(()=>audio.playFireball(),1);
  cue(()=>audio.playTeleport(),2);cue(()=>audio.playDragon(),2);
  const crunch=cue(()=>audio.playEat(),2);
  assert.ok(crunch[1].startTime>crunch[0].startTime);
  const pickup=cue(()=>audio.playPickup(),2);
  assert.ok(pickup[1].frequency.initial>pickup[0].frequency.initial);
  cue(()=>audio.playSplash(),1);
  assert.equal(cue(()=>audio.playThunder(),1)[0].stopTime,1.4);
});

test('one rain loop follows intensity, cover, pause, persisted mute and disposal',()=>{
  const ctx=mockContext(),host={localStorage:preferences()},opts={window:host,contextFactory:()=>ctx};
  const audio=new V.AudioEngine(opts);
  audio.unlock();
  const rain=(intensity,env)=>{
    audio.updateAmbience({intensity},env);
    return ctx.sources[0].dest.gain.target;
  };
  const full=rain(1), roof=rain(1,{underRoof:true}), submerged=rain(1,{underwater:true});
  assert.ok(full>roof && roof>submerged && submerged>0);
  assert.equal(rain(0),0);assert.equal(rain(.5),full/2);
  audio.pause();audio.playSwing();assert.equal(rain(1),0);
  audio.resume();assert.equal(rain(1),full);
  audio.toggleMute();audio.playPickup();assert.equal(rain(1),0);
  assert.equal(host.localStorage.getItem('voxelcraft.muted.v1'),'true');
  assert.equal(new V.AudioEngine(opts).isMuted(),true);
  audio.setMuted(false);assert.equal(rain(1),full);
  assert.equal(ctx.sources.length,1);assert.ok(ctx.sources[0].loop);
  audio.dispose();audio.unlock();assert.ok(ctx.sources[0].stopped);assert.equal(ctx.state,'closed');
});

test('Pages deployment resolves worker, WASM and textures under the project path',t=>{
  const base='https://leo1i.github.io/Minecreaft-like-game-in-Web/';
  global.location={protocol:'https:',href:base+'?seed=lake'};
  global.Worker=class {constructor(url){this.url=url;}};
  t.after(()=>{delete global.Worker;delete global.location;});
  const client=new V.ChunkWorkerClient();
  assert.equal(client.worker.url,base+'js/chunk-worker.js');
  assert.equal(client.fallbackReason,null);
  const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  assert.equal(read('.nojekyll'),'');
  assert.match(read('js/storage.js'),/fetch\('vendor\/sql-wasm.wasm'\)/);
  assert.match(read('js/textures.js'),/LOCAL_BASE = 'assets\/textures\/'/);
  global.location.protocol='file:';
  assert.deepEqual(new V.ChunkStreamer().getStatus(),{mode:'sync',reason:'file-protocol'});
});

test('unsupported and rejected workers have different startup diagnostics',()=>{
  assert.equal(new V.ChunkStreamer().getStatus().reason,'unsupported');
  const streamer=new V.ChunkStreamer({workerFactory(){throw Error('policy');}});
  assert.equal(streamer.getStatus().reason,'init-error');
});

test('streamer schedules generation and meshes, rebuilds all four AO neighbors and recovers from worker failure',()=>{
  const messages=[],rebuilt=[],worker={postMessage:m=>messages.push(m),terminate(){this.closed=true;}};
  const streamer=new V.ChunkStreamer({workerFactory:()=>worker});
  const world=new V.World('border');
  for (const x of [-1,0]) for (const z of [-1,0]) world.load(x,z);
  const renderer={rebuild(w,c){rebuilt.push(c);c.dirty=false;},dispose(){}};
  streamer.reset(world);
  streamer.stream(world,renderer,[0,80,0]);
  assert.deepEqual(streamer.getStatus(),{mode:'worker',reason:null});
  assert.equal(messages.filter(m=>m.type==='generate').length,2);
  assert.equal(messages.filter(m=>m.type==='mesh').length,3);
  assert.equal(rebuilt.length,0);
  streamer.markUrgentEdit(world,0,0);
  streamer.stream(world,renderer,[0,80,0]);
  assert.deepEqual(new Set(rebuilt),new Set(world.chunks.values()));
  assert.ok(rebuilt.every(c=>!c.urgent));
  worker.onerror();assert.ok(worker.closed);
  assert.deepEqual(streamer.getStatus(),{mode:'sync',reason:'runtime-error'});
  const before=world.chunks.size;
  streamer.stream(world,renderer,[0,80,0]);
  assert.ok(world.chunks.size>before);
});

function ui(localStorage=preferences()) {
  const nodes=new Map();
  const element=()=>({children:[],dataset:{},style:{setProperty(){}},append(...children){this.children.push(...children);},
    set textContent(value){this.text=value;this.children=[];},get textContent(){return this.text||'';},
    addEventListener(k,fn){this[k]=fn;},setAttribute(k,v){this[k]=v;}});
  function get(id){if (!nodes.has(id)) nodes.set(id,element());return nodes.get(id);}
  const document={...element(),getElementById:get,querySelector:s=>get(s.slice(1)),createElement:element,
    exitPointerLock(){this.pointerLockElement=null;this.pointerlockchange();}};
  const window={...element(),VoxelCraft:V,localStorage},audio=new V.AudioEngine({window});
  const noop=()=>{}, canvas=get('game-canvas'), picker=get('picker');
  picker.hidden=true;
  const common={window,document,audio,scheduleSave:noop};
  const hud=V.createHudController({...common,stopMining:noop,onClose:noop});
  const input=V.createInputController({...common,hud,canvas,picker,play:get('play'),crosshair:get('crosshair'),
    overlay:get('overlay'),clearResetArm:noop,clearSeedDiscard:noop,saveNow:noop,invalidateWorlds:noop,markUrgentEdit:noop});
  const state={inventory:Array(36).fill(null),selected:1,armor:Array(4).fill(null),setPhase(p){this.phase=p;}};
  const session={state,handState:{},renderer:{icon(){}},player:new V.Player([0,70,0])};
  hud.bind(session);input.bind(session);
  document.pointerLockElement=canvas;document.pointerlockchange();
  const key=(code,repeat=false,target)=>document.keydown({code,repeat,target,preventDefault:noop});
  return {hud,input,get,state,document,key,localStorage,audio,session};
}

test('input cues follow successful mining, placement, eating and melee hits',()=>{
  const {input,session,state,document,audio}=ui();
  const events=[];
  for (const cue of ['Swing','BlockBreak','BlockPlace','Eat','Hit']) audio['play'+cue]=arg=>events.push([cue,arg]);
  const click=button=>document.mousedown({button,preventDefault(){}});
  let hit=false,permitted=false;
  session.world={getBlock:()=>V.AIR,setBlock:()=>permitted};
  session.drops={spawn(){}};
  session.animals={attack:()=>hit};
  session.player.target=()=>({blockId:I.DIRT,x:4,y:70,z:1,nx:0,ny:1,nz:0,distance:4});
  input.bind(session);
  state.inventory[0]=stack(I.DIRT);
  click(2);assert.equal(events.length,0);
  permitted=true;click(2);click(0);input.mine(10);
  document.mouseup({button:0});assert.equal(input.holding,false);
  state.inventory[0]=stack(I.BREAD);session.player.hunger.hunger=8;click(2);
  hit=true;session.player.verticalSpeed=-2;click(0);click(0);
  assert.deepEqual(events,[['BlockPlace',I.DIRT],['Swing',undefined],['BlockBreak',I.DIRT],
    ['Eat',undefined],['Swing',undefined],['Hit',true]]);
});

test('locked H and M ignore repeats; buttons, persistence and movement follow input state',()=>{
  const {get,key,localStorage,audio,input,document}=ui();
  const hint=get('keybind-hint');
  assert.match(hint.textContent,/F5\/V/);
  key('KeyH');key('KeyH',true);key('KeyM');key('KeyM',true);
  assert.equal(localStorage.getItem('voxelcraft.hideHint.v1'),'true');
  assert.equal(ui(localStorage).get('keybind-hint')['aria-expanded'],'false');
  assert.ok(audio.isMuted());assert.equal(get('mute-status').hidden,false);
  hint.onclick();get('toggle-mute').onclick();
  assert.equal(hint['aria-expanded'],'true');assert.equal(audio.isMuted(),false);
  key('KeyW');assert.ok(input.keys.has('KeyW'));
  key('KeyE');assert.equal(input.keys.size,0);
  key('KeyH');key('KeyM');key('KeyE',false,get('recipe-search'));
  assert.equal(get('picker').hidden,false);assert.equal(audio.isMuted(),false);
  assert.equal(document.pointerLockElement,null);assert.equal(hint['aria-expanded'],'true');
});

test('recipe book lists every recipe, filters by category and ingredient, enforces grid and crafts from stacks',()=>{
  const {get,key,state}=ui();
  state.inventory[0]=stack(I.COBBLESTONE,8);state.inventory[1]=stack(I.WOOD);
  key('KeyE');assert.equal(get('choices').hidden,false);
  get('recipe-tab-book').onclick();
  const list=get('recipe-list'),filter=get('recipe-filter'),search=get('recipe-search');
  assert.equal(list.children.length,V.RECIPES.length+Object.keys(V.SMELTING_RECIPES).length);
  for (const [category,n] of [['Tools',22],['Armor',16],['Smelting',10],['Blocks',9]]) {
    filter.value=category;filter.onchange();assert.equal(list.children.length,n);
  }
  search.value='cobblestone';search.oninput();assert.equal(list.children.length,1);
  const furnace=list.children[0];
  assert.equal(furnace.children.at(-1).textContent,'Ingredients ready');
  furnace.onclick();assert.match(get('craft-note').textContent,/3×3/);assert.equal(state.inventory[0].count,8);
  search.value='planks';search.oninput();assert.equal(list.children[0].children.at(-1).textContent,'Ready');
  list.children[0].onclick();
  assert.deepEqual(state.inventory[1],stack(I.PLANKS,4));
  assert.equal(get('recipe-book').hidden,false);
  get('recipe-tab-craft').onclick();assert.equal(get('recipe-book').hidden,true);
});

test('Shift-click crafts a stack from output, Quick Craft or the book and reports the total',()=>{
  for (const source of ['output','choices','recipe-list']) {
    const {get,hud,state}=ui();
    state.inventory[0]=stack(I.WOOD,20);
    hud.openPicker();
    if (source==='output') {
      get('belt').children[0].onclick();
      get('grid').children[0].onclick();
    } else if (source==='recipe-list') get('recipe-tab-book').onclick();
    get(source).children[0].onclick({shiftKey:true});
    assert.deepEqual(state.inventory.filter(Boolean),[stack(I.WOOD,4),stack(I.PLANKS,64)]);
    assert.equal(get('craft-note').textContent,'Crafted 64 Planks');
  }
});

test('bulk crafting stops before a partial batch would overflow',()=>{
  const {get,hud,state}=ui();
  state.inventory=Array.from({length:36},()=>stack(I.DIRT,64));
  state.inventory[0]=stack(I.WOOD,5);
  state.inventory[1]=stack(I.PLANKS,55);
  hud.openPicker();
  get('choices').children[0].onclick({shiftKey:true});
  assert.deepEqual(state.inventory.slice(0,2),[stack(I.WOOD,3),stack(I.PLANKS,63)]);
  assert.equal(get('craft-note').textContent,'Crafted 8 Planks');
});

test('book smelting spends staged input and reserved fuel, then stops when fuel runs out',()=>{
  const {get,hud,state}=ui();
  state.inventory[0]=stack(I.SAND,4);
  state.inventory[1]=stack(I.COAL,3);
  hud.openPicker(I.FURNACE);
  get('belt').children[0].onclick();
  get('grid').children[0].onclick();
  get('belt').children[0].onclick();
  get('belt').children[1].dragstart({});
  get('grid').children[1].drop({preventDefault(){}});
  get('recipe-filter').value='Smelting';
  get('recipe-search').value='glass';
  get('recipe-tab-book').onclick();
  get('recipe-list').children[0].onclick({shiftKey:true});
  assert.equal(get('craft-note').textContent,'Smelted 3 Glass');
  assert.ok(get('output').children[0].disabled);
  hud.closePicker();
  assert.deepEqual(state.inventory.filter(Boolean),[stack(I.SAND),stack(I.GLASS,3)]);
});

test('tooltip dimensions are measured once per description and include item usage',()=>{
  const {get,hud,state}=ui();
  const tip=get('slot-tooltip');
  let reads=0;
  Object.defineProperty(tip,'offsetWidth',{get(){reads++;return 120;}});
  Object.defineProperty(tip,'offsetHeight',{get(){reads++;return 60;}});
  state.inventory.splice(0,3,stack(I.BED),stack(I.FLINT_AND_STEEL),stack(I.EYE_OF_ENDER));
  hud.openPicker();
  for (const [i,pattern] of [/respawn point/,/Obsidian frame/,/End Portal Frame/].entries()) {
    for (let x=1;x<=10;x++) get('belt').children[i].mousemove({clientX:x,clientY:10});
    assert.match(tip.textContent,pattern);
    assert.equal(reads,2*(i+1));
  }
});

test('unchanged HUD frames skip DOM writes and submersion still updates bubbles',()=>{
  const {get,hud,session}=ui();
  const frame={camera:{mode:'first'},weather:{type:'clear',getTimeLabel:()=> 'Day'},cooldown:1};
  hud.updateHud(frame);
  let writes=0;
  for (const id of ['hearts','armor','hunger','air','vitals','hit','cooldown','weather-status','boss-bar']) {
    const el=get(id);
    el.setAttribute=el.style.setProperty=()=>writes++;
    for (const key of ['hidden','value','textContent']) Object.defineProperty(el,key,{set(){writes++;}});
  }
  Object.defineProperty(get('flash').style,'opacity',{set(){writes++;}});
  hud.updateHud(frame);
  assert.equal(writes,0);
  session.player.flash=.2;
  hud.updateHud({...frame,eyeLiquid:V.WATER});
  assert.equal(writes,2);
});

test('a full inventory blocks a recipe without spending ingredients unless crafting frees space',()=>{
  for (const count of [1,2]) {
    const {get,key,state}=ui();
    state.inventory=Array.from({length:36},()=>stack(I.DIRT,64));
    state.inventory[0]=stack(I.WOOD,count);
    key('KeyE');
    get('recipe-search').value='planks';
    get('recipe-tab-book').onclick();
    const row=get('recipe-list').children[0];
    assert.equal(row.children.at(-1).textContent,count===1?'Ready':'No space');
    row.onclick();
    assert.deepEqual(state.inventory[0],count===1?stack(I.PLANKS,4):stack(I.WOOD,2));
    if (count===2) assert.match(get('craft-note').textContent,/room/);
  }
});

test('smelting needs separate fuel even when input is combustible',()=>{
  for (const count of [1,2]) {
    const {get,hud,state}=ui();state.inventory[0]=stack(I.WOOD,count);
    hud.openPicker(I.FURNACE);get('recipe-filter').value='Smelting';get('recipe-search').value='coal';
    get('recipe-tab-book').onclick();
    const row=get('recipe-list').children[0];
    assert.equal(row.children.at(-1).textContent==='Ready',count===2);
    row.onclick();assert.deepEqual(state.inventory[0],stack(count===2?I.COAL:I.WOOD));
  }
});

test('HUD and menu explain sync, local and session-only modes and clear on recovery',()=>{
  const {get,hud}=ui();
  for (const [mode,storage,label] of [['worker','SQLite',''],['sync','SQLite','Sync mesh'],
    ['worker','Local','Local save'],['sync','Off','Sync mesh · Unsaved session'],['worker','SQLite','']]) {
    hud.updateRuntime({mode,reason:'runtime-error'},storage);
    for (const id of ['runtime-status','menu-runtime']) {
      assert.equal(get(id).hidden,!label);assert.equal(get(id).textContent,label);
      if (mode==='sync') assert.match(get(id).title,/runtime-error/);
    }
  }
});

test('Escape resumes gameplay from the pause menu without conflicting with inputs or title menu',()=>{
  const {get,key,state,document}=ui();
  let locks=0,blurred=0;
  const play=get('play'),canvas=get('game-canvas');
  canvas.requestPointerLock=()=>{locks++;};
  get('overlay').hidden=false;
  document.pointerLockElement=null;
  state.setPhase(V.PHASES.MENU);
  key('Escape');
  assert.equal(locks,0);
  state.setPhase(V.PHASES.PAUSED);
  document.keydown({code:'Escape',preventDefault(){},target:{tagName:'INPUT',blur(){blurred++;}}});
  assert.equal(blurred,1);assert.equal(locks,0);
  key('Escape');
  assert.equal(locks,1);
  assert.equal(state.phase,V.PHASES.PLAYING);
  assert.equal(get('overlay').hidden,true);
  document.pointerlockerror?.();
  assert.equal(get('status').textContent,'');
  key('Escape');
  assert.equal(state.phase,V.PHASES.PAUSED);
  assert.equal(get('overlay').hidden,false);
  play.disabled=true;
  key('Escape');
  assert.equal(locks,1);
});
