(async () => {
  const game = window.VoxelCraft;
  const {
    AIR, WATER, World, Player, Renderer, blocks, chunkCoord, clamp, overlapsBlock,
    PHASES, normalizeSeed, isValidPlayerPosition, GameStorage, GameState
  } = game;
  const gameRoot = document.querySelector('#game');
  const canvas = document.querySelector('#game-canvas');
  const crosshair = document.querySelector('#crosshair');
  const overlay = document.querySelector('#overlay');
  const play = document.querySelector('#play');
  const status = document.querySelector('#status');
  const hotbar = document.querySelector('#hotbar');
  const selectedBlock = document.querySelector('#selected-block');
  const statePhase = document.querySelector('#state-phase');
  const stateEdits = document.querySelector('#state-edits');
  const stateSaved = document.querySelector('#state-saved');
  const saveButton = document.querySelector('#save-world');
  const resetButton = document.querySelector('#reset-world');
  const seedForm = document.querySelector('#seed-form');
  const loadSeedButton = document.querySelector('#load-seed');
  const seedInput = document.querySelector('#seed-input');
  const keys = new Set();
  const gameKeys = new Set(['KeyW','KeyA','KeyS','KeyD','Space','ShiftLeft']);
  const {ITEMS:I,Crafting,getItemDef,createStack,addItemToSlots,consumeFromSlots}=game;
  const slots = [];
  const byId=id=>document.getElementById(id);
  const picker=byId('picker'), death=byId('death');
  const hearts=byId('hearts'), bubbles=byId('air'), flash=byId('flash');
  hearts.textContent='♥'.repeat(10);
  const drumsticks=Array.from({length:10},()=>{
    const icon=document.createElement('i');
    icon.textContent='🍗';
    byId('hunger').append(icon);
    return icon;
  });
  const RADIUS = 3;
  const AUTO_SAVE_DEBOUNCE_MS = 800;
  const AUTO_SAVE_INTERVAL_S = 10;
  let renderer;

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  try {
    renderer = new Renderer(canvas);
  } catch (error) {
    play.disabled = true;
    showStatus('Could not start the 3D world. ' + error.message);
    return;
  }

  const legacy=new GameStorage();
  let storage=legacy;
  try { storage=await game.SqliteStorage.open(legacy); } catch { /* restricted origin */ }
  const storageAvailable = storage.isAvailable();
  byId('engine').textContent=storage===legacy ? storageAvailable?'Local':'Off' : 'SQLite';
  const querySeed = new URLSearchParams(location.search).get('seed');
  const initialSeed = normalizeSeed(querySeed || storage.getLastSeed() || 'fern-ridge');

  let world;
  let player;
  let animals;
  let weather,drops,holding=false,mineKey='',progress=0,cooldown=1;
  let station=0,grid=[],source=null;
  const held=()=>state.inventory[state.selected-1];
  function initSurvival(saved) {
    weather=new game.WeatherSystem(saved?.weather);
    drops=new game.DropManager(world,saved?.drops);
    const starter=[[I.WOOD_PICKAXE,1],[I.WOOD_SWORD,1],[I.BREAD,5],[I.PLANKS,16],
      [I.COBBLESTONE,16],[I.CRAFTING_TABLE,1],[I.GLOWSTONE,4],[I.DIRT,16],[I.WOOD,8]];
    state.inventory=saved?.inventory ?? Array(36).fill(null);
    if (!saved?.inventory) {
      const supplies=saved ? saved.hotbar.map(id=>[id,16]).concat(starter) : starter;
      supplies.forEach(([id,n],i)=>state.inventory[i]=createStack(id,n));
    }
    player.hunger=game.Hunger.createState(saved?.player);
    stopMining();
    renderer.onAtlasUpdated=()=>{
      select(state.selected,false);
      if (!picker.hidden) renderPicker();
    };
  }
  let state;
  let revision = 0;
  let transitioning = false;
  let centerX, centerZ, nearby;
  let saveTimer = null;
  let autoSaveElapsed = 0;
  let resetArmed = false;
  let resetArmTimer = null;
  let pendingDiscardSeed = null;

  function clearResetArm() {
    resetArmed = false;
    if (resetArmTimer) {
      clearTimeout(resetArmTimer);
      resetArmTimer = null;
    }
    resetButton.textContent = 'Reset world';
  }

  function clearSeedDiscard() {
    if (pendingDiscardSeed === null) return;
    pendingDiscardSeed = null;
    loadSeedButton.textContent = 'Load';
    showStatus('');
  }

  function formatSavedTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function phaseLabel(phase) {
    if (phase === PHASES.PLAYING) return 'Playing';
    if (phase === PHASES.PAUSED) return 'Paused';
    if (phase === PHASES.LOST) return 'Context lost';
    return 'Menu';
  }

  function isSafePlayerPosition(targetWorld, pos) {
    if (!isValidPlayerPosition(pos)) return false;
    const cx = chunkCoord(pos[0]), cz = chunkCoord(pos[2]);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) targetWorld.load(cx + dx, cz + dz);
    }
    const minX = Math.floor(pos[0] - 0.3), maxX = Math.floor(pos[0] + 0.3);
    const minY = Math.floor(pos[1]), maxY = Math.floor(pos[1] + 1.8);
    const minZ = Math.floor(pos[2] - 0.3), maxZ = Math.floor(pos[2] + 0.3);
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (targetWorld.isSolid(x, y, z) && overlapsBlock(pos, x, y, z)) return false;
        }
      }
    }
    return true;
  }

  function renderStateUI() {
    gameRoot.dataset.state = state.phase;
    statePhase.textContent = phaseLabel(state.phase);
    const edits = world.editCount();
    stateEdits.textContent = edits + (edits === 1 ? ' edit' : ' edits');
    if (!storageAvailable) {
      stateSaved.textContent = 'Storage off';
    } else if (state.dirty) {
      stateSaved.textContent = 'Unsaved';
    } else if (state.savedAt) {
      stateSaved.textContent = 'Saved ' + formatSavedTime(state.savedAt);
    } else {
      stateSaved.textContent = 'Not saved';
    }
    const contextLost = state.phase === PHASES.LOST || transitioning;
    play.disabled = contextLost;
    saveButton.disabled = !storageAvailable || contextLost;
    resetButton.disabled = contextLost;
    loadSeedButton.disabled = contextLost;
    seedInput.disabled = contextLost;
    if (state.phase === PHASES.PAUSED) {
      play.textContent = 'Resume';
    } else if (state.restored) {
      play.textContent = 'Continue world';
    } else {
      play.textContent = 'Click to play';
    }
  }

  function disposeLoadedChunks() {
    if (!world) return;
    for (const chunk of world.chunks.values()) renderer.dispose(chunk);
    centerX = undefined;
    centerZ = undefined;
    nearby = undefined;
  }

  function loadWorld(seedName) {
    clearResetArm();
    clearSeedDiscard();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    disposeLoadedChunks();
    const cleanSeed = normalizeSeed(seedName);
    world = new World(cleanSeed);
    const saved = storage.load(cleanSeed);
    let spawnPos = null;
    if (saved) {
      world.importEdits(saved.edits);
      if (saved.player && isSafePlayerPosition(world, saved.player.position)) {
        spawnPos = [...saved.player.position];
      }
    }
    player = new Player(spawnPos || world.spawn());
    animals=new game.EntityManager(world,saved?.entities);
    if (saved && saved.player && spawnPos) {
      player.yaw = saved.player.yaw;
      player.pitch = saved.player.pitch;
      player.hp=saved.player.hp;
    }
    state = new GameState({
      seed: cleanSeed,
      selected: saved ? saved.selected : 1,
      playSeconds: saved ? saved.playSeconds : 0,
      savedAt: saved ? saved.savedAt : null,
      restored: Boolean(saved)
    });
    if (saved) state.hotbar=saved.hotbar;
    initSurvival(saved);
    state.subscribe(renderStateUI);
    seedInput.value = cleanSeed;
    revision++;
    select(state.selected, false);
    renderStateUI();
    if (!player.hp) die();
    return Boolean(saved);
  }

  async function saveNow(announce = false, beforeSwitch = false) {
    if (transitioning && !beforeSwitch) return false;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!storageAvailable) {
      if (announce) showStatus('Browser storage is unavailable in this environment.');
      return false;
    }
    const origin = state, ticket = ++revision;
    origin.markDirty();
    if (announce) showStatus('Saving…');
    let result;
    try { result = await storage.save(origin.snapshot(world,player,animals,weather,drops)); }
    catch (error) { result = {ok:false,error}; }
    if (origin !== state || ticket !== revision) return false;
    if (result.ok) {
      state.markSaved(result.savedAt);
      clearSeedDiscard();
      if (announce) showStatus('World saved.');
      return true;
    }
    state.markDirty();
    if (!beforeSwitch) {
      if (result.reason === 'stale') showStatus('This world changed in another tab. Reload before saving.');
      else showStatus(result.reason === 'quota'
        ? 'Could not save: browser storage quota exceeded.'
        : 'Could not save world state.');
    }
    return false;
  }

  function scheduleSave() {
    revision++;
    state.markDirty();
    if (!storageAvailable) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveNow(false);
    }, AUTO_SAVE_DEBOUNCE_MS);
  }

  function paint(slot,stack,number) {
    slot.textContent='';
    slot.className='slot';
    slot.title=getItemDef(stack?.id)?.name??'Empty';
    slot.setAttribute('aria-label',`${number??''} ${slot.title} ${stack?.count??''}`);
    if (number) {
      const label=document.createElement('span');
      label.textContent=number;
      slot.append(label);
    }
    if (!stack) return;
    const icon=document.createElement('canvas');
    icon.width=icon.height=32;
    renderer.icon(icon,stack.id);
    slot.append(icon);
    if (stack.durability!=null) {
      const bar=document.createElement('meter');
      bar.max=getItemDef(stack.id).tool.durability;
      bar.value=stack.durability;
      slot.title+=` · ${bar.value}/${bar.max}`;
      slot.append(bar);
    } else if (stack.count>1) {
      const count=document.createElement('b');
      count.textContent=stack.count;
      slot.append(count);
    }
  }

  function select(id, markChanged = true) {
    selectedBlock.textContent = getItemDef(state.inventory[id-1]?.id)?.name??'Empty hand';
    slots.forEach((slot, i) => {
      paint(slot,state.inventory[i],i+1);
      slot.setAttribute('aria-current', String(i + 1 === id));
    });
    if (state) {
      if (markChanged && state.selected !== id) {
        state.setSelected(id);
        scheduleSave();
      } else {
        state.selected = id;
      }
    }
  }

  function changed() {
    select(state.selected,false);
    scheduleSave();
  }
  function openPicker(id=0) {
    station=id;
    source=null;
    grid=Array(id===I.FURNACE?2:id===I.CRAFTING_TABLE?9:4).fill(null);
    picker.hidden=false;
    crosshair.hidden=true;
    state.setPhase(PHASES.PAUSED);
    stopMining();
    document.exitPointerLock();
    renderPicker();
  }

  // Grid cells reserve one unit by slot index. Commit only if the output fits.
  function produce(result,indices) {
    const next=state.inventory.map(s=>s && {...s});
    for (const i of indices) if (i!=null && !consumeFromSlots(next,i)) return;
    if (addItemToSlots(next,result)) {
      byId('craft-note').textContent='Make room for the output first.';
      return;
    }
    state.inventory=next;
    grid.fill(null);
    source=null;
    changed();
    renderPicker();
    byId('craft-note').textContent=`Made ${result.count} × ${getItemDef(result.id).name}`;
  }

  function renderPicker() {
    const active=document.activeElement;
    const key=active && picker.contains(active) && active.dataset.focusKey;
    populatePicker();
    if (key) {
      const next=picker.querySelector(`[data-focus-key="${key}"]`);
      (next && !next.disabled ? next : byId('close-picker')).focus({preventScroll:true});
    }
  }

  function populatePicker() {
    const inv=state.inventory, furnace=station===I.FURNACE, size=station===I.CRAFTING_TABLE?3:2;
    byId('station').textContent=getItemDef(station)?.name??'Survival inventory';
    byId('instructions').textContent='Select a stack, then click a slot to swap or a grid cell to add one. Click a filled cell to clear it.';
    byId('craft-note').textContent=source==null?'Click the output to collect it.':`Selected: ${getItemDef(inv[source].id).name}`;
    for (const id of ['belt','backpack','grid','output','choices']) byId(id).textContent='';
    const button=(parent,stack,action,number)=>{
      const b=document.createElement('button');
      paint(b,stack,number);
      b.onclick=action;
      b.dataset.focusKey=`${parent}-${byId(parent).children.length}`;
      byId(parent).append(b);
      return b;
    };
    inv.forEach((stack,i)=>{
      const b=button(i<9?'belt':'backpack',stack,()=>{
        if (source==null || (stack && grid.includes(source))) source=stack && i!==source?i:null;
        else {
          [inv[source],inv[i]]=[inv[i],inv[source]];
          grid=grid.map(k=>k===source?i:k===i?source:k);
          source=null;
          changed();
        }
        renderPicker();
      },i<9?i+1:null);
      b.setAttribute('aria-current',String(i===source));
    });
    byId('grid').style.setProperty('--cols',furnace?1:size);
    const cells=grid.map(i=>i==null?null:createStack(inv[i].id));
    grid.forEach((idx,k)=>{
      const b=button('grid',cells[k],()=>{
        if (idx!=null) grid[k]=null;
        else if (source!=null && grid.filter(i=>i===source).length<inv[source].count) grid[k]=source;
        renderPicker();
      });
      if (furnace && idx==null) b.textContent=k?'Fuel':'Input';
    });
    const match=furnace?Crafting.smeltOnce(...cells):Crafting.matchGrid(cells,size);
    button('output',match?.result,()=>produce(match.result,grid)).disabled=!match;
    byId('recipe-title').textContent=furnace?'Smelting':'Quick craft';
    const choices=byId('choices');
    if (furnace) {
      choices.textContent='Top: ore, raw meat, wood, sand or cobblestone. Bottom: one coal, wood, plank or stick.';
      return;
    }
    const recipes=Crafting.listCraftable(inv,size);
    if (!recipes.length) choices.textContent='Gather more ingredients.';
    for (const {ingredients,result} of recipes) {
      const b=document.createElement('button');
      b.className='secondary';
      b.dataset.focusKey=`recipe-${result.id}`;
      b.textContent=`${result.count} × ${getItemDef(result.id).name}`;
      b.title=Array.from(ingredients,([id,n])=>`${n} × ${getItemDef(id).name}`).join(', ');
      b.onclick=()=>{
        const indices=[];
        for (const [id,n] of ingredients) {
          let left=n;
          inv.forEach((s,i)=>{
            if (s?.id!==id) return;
            const take=Math.min(left,s.count);
            indices.push(...Array(take).fill(i));
            left-=take;
          });
        }
        produce(result,indices);
      };
      choices.append(b);
    }
  }

  function closePicker() {
    picker.hidden=true;
    overlay.hidden=false;
    play.click();
  }
  byId('close-picker').onclick=closePicker;
  for (let id = 1; id <= 9; id++) {
    const slot = document.createElement('div');
    hotbar.append(slot);
    slots.push(slot);
  }

  function die() {
    state.setPhase(PHASES.DEAD);
    byId('cause').textContent=player.cause || 'You ran out of health';
    overlay.hidden=crosshair.hidden=picker.hidden=true;
    death.hidden=false;
    if (document.pointerLockElement===canvas) document.exitPointerLock();
    saveNow();
  }
  byId('respawn').onclick=()=>{
    player.respawn(world);
    death.hidden=true;
    overlay.hidden=false;
    state.setPhase(PHASES.PAUSED);
    saveNow();
    play.click();
  };
  if (storageAvailable) await storage.setLastSeed(initialSeed);
  const hadSavedWorld = loadWorld(initialSeed);
  if (hadSavedWorld) {
    showStatus('Restored saved world "' + state.seed + '".');
  } else if (!storageAvailable) {
    showStatus('Local storage is unavailable; progress will not persist after reload.');
  }

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    clearResetArm();
    clearSeedDiscard();
    saveNow(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    play.disabled = true;
    picker.hidden=death.hidden=true;
    overlay.hidden = false;
    state.setPhase(PHASES.LOST);
    showStatus('The graphics context was lost. Reload to start again.');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    const refresh=renderer.onAtlasUpdated;
    renderer = new Renderer(canvas);
    renderer.onAtlasUpdated=refresh;
    for (const chunk of world.chunks.values()) {
      chunk.mesh = null;
      chunk.dirty = true;
    }
    play.disabled = false;
    state.setPhase(state.played ? PHASES.PAUSED : PHASES.MENU);
    if (!player.hp) die();
    showStatus('');
  });

  const locked = () => document.pointerLockElement === canvas;
  function lockError() {
    showStatus('Mouse capture was unavailable. Click to try again.');
  }

  play.addEventListener('click', () => {
    clearResetArm();
    clearSeedDiscard();
    if (!canvas.requestPointerLock) {
      showStatus('This browser does not support Pointer Lock.');
      return;
    }
    showStatus('');
    try {
      canvas.requestPointerLock()?.catch(lockError);
    } catch {
      lockError();
    }
  });

  saveButton.addEventListener('click', async () => {
    if (transitioning) return;
    clearResetArm();
    clearSeedDiscard();
    await saveNow(true);
  });

  resetButton.addEventListener('click', async () => {
    if (transitioning || state.phase === PHASES.LOST) return;
    clearSeedDiscard();
    if (!resetArmed) {
      resetArmed = true;
      resetButton.textContent = 'Confirm reset?';
      resetArmTimer = setTimeout(clearResetArm, 4000);
      return;
    }
    clearResetArm();
    transitioning = true;
    revision++;
    renderStateUI();
    clearTimeout(saveTimer);
    saveTimer = null;
    let cleared = false;
    try { cleared = await storage.clear(state.seed); }
    catch { /* retain the active world */ }
    transitioning = false;
    renderStateUI();
    if (!cleared && storageAvailable) {
      showStatus('Could not clear the saved world from browser storage. The current world is still active.');
      return;
    }
    disposeLoadedChunks();
    world.resetEdits();
    player = new Player(world.spawn());
    animals=new game.EntityManager(world);
    state.hotbar=[...game.DEFAULT_HOTBAR];
    initSurvival();
    state.playSeconds = 0;
    state.savedAt = null;
    state.restored = false;
    state.dirty = false;
    state.played = false;
    if (state.phase !== PHASES.LOST) state.phase = PHASES.MENU;
    select(1, false);
    renderStateUI();
    showStatus('World "' + state.seed + '" reset to fresh terrain' + (cleared ? '.' : ' for this session.'));
  });

  seedInput.addEventListener('input', clearSeedDiscard);
  seedForm.addEventListener('keydown', event => {
    if (event.key === 'Escape') clearSeedDiscard();
  });
  seedForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (transitioning || state.phase === PHASES.LOST) return;
    clearResetArm();
    const nextSeed = normalizeSeed(seedInput.value);
    const discardConfirmed = pendingDiscardSeed === nextSeed;
    clearSeedDiscard();
    if (nextSeed === state.seed) {
      showStatus('Already using seed "' + nextSeed + '".');
      return;
    }
    transitioning = true;
    renderStateUI();
    if (!discardConfirmed && (state.dirty || state.played) && !await saveNow(false,true)) {
      transitioning = false;
      renderStateUI();
      pendingDiscardSeed = nextSeed;
      loadSeedButton.textContent = 'Discard & load';
      showStatus('Could not save world "' + state.seed + '". Choose Discard & load to switch to "' + nextSeed
        + '" and lose unsaved progress. Edit the seed or press Escape to cancel.');
      return;
    }
    revision++;
    const remembered = storageAvailable && await storage.setLastSeed(nextSeed);
    transitioning = false;
    if (state.phase === PHASES.LOST) { renderStateUI(); return; }
    const restored = loadWorld(nextSeed);
    if (storageAvailable && !remembered) {
      showStatus('Loaded world, but could not remember the active seed.');
      return;
    }
    showStatus(restored
      ? 'Loaded saved world "' + nextSeed + '".'
      : 'Started new world "' + nextSeed + '".');
  });

  document.addEventListener('pointerlockchange', () => {
    keys.clear();
    stopMining();
    if (state.phase === PHASES.LOST || state.phase===PHASES.DEAD || !picker.hidden) return;
    const active = locked();
    overlay.hidden = active;
    crosshair.hidden = !active;
    if (active) {
      clearResetArm();
      clearSeedDiscard();
      state.setPhase(PHASES.PLAYING);
    } else if (state.phase === PHASES.PLAYING) {
      state.setPhase(PHASES.PAUSED);
      saveNow(false);
      play.focus();
    }
  });
  document.addEventListener('pointerlockerror', lockError);
  window.addEventListener('blur', () => { keys.clear(); stopMining(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      keys.clear();
      if (state.dirty || state.played) saveNow(false);
    }
  });
  window.addEventListener('pagehide', () => {
    if (state.dirty || state.played) saveNow(false);
  });
  window.addEventListener('beforeunload', () => {
    if (state.dirty || state.played) saveNow(false);
  });

  document.addEventListener('mousemove', event => {
    if (!locked()) return;
    player.yaw += clamp(event.movementX, -200, 200) * 0.0024;
    player.pitch = clamp(player.pitch - clamp(event.movementY, -200, 200) * 0.0024, -1.55, 1.55);
  });

  document.addEventListener('keydown', event => {
    if (!picker.hidden) {
      if (event.repeat) return;
      if (event.code==='KeyE' || event.code==='Escape') closePicker();
      return;
    }
    if (!locked()) return;
    if (event.code==='KeyE' && !event.repeat) return openPicker();
    if (event.code==='KeyT' && !event.repeat) { weather.cycleWeather(); scheduleSave(); }
    if (event.code==='KeyQ' && !event.repeat && held()) {
      const [x,y,z]=player.eye(), dx=Math.sin(player.yaw),dz=-Math.cos(player.yaw);
      const stack=held();
      drops.spawn(stack.id,1,x+dx*.25,y-.2,z+dz*.25,{vx:dx*6,vz:dz*6,vy:2,pickupDelay:1,durability:stack.durability});
      consumeFromSlots(state.inventory,state.selected-1);
      changed();
    }
    if (gameKeys.has(event.code)) {
      event.preventDefault();
      keys.add(event.code);
    } else if (/^Digit[1-9]$/.test(event.code)) {
      event.preventDefault();
      select(Number(event.code.slice(-1)));
    }
  });
  document.addEventListener('keyup', event => {
    if (locked() && gameKeys.has(event.code)) event.preventDefault();
    keys.delete(event.code);
  });
  document.addEventListener('wheel', event => {
    if (!locked()) return;
    event.preventDefault();
    if (event.deltaY) select((state.selected - 1 + Math.sign(event.deltaY) + 9) % 9 + 1);
  }, { passive: false });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  function stopMining() {
    holding=false;
    mineKey='';
    progress=0;
    byId('mine-progress').hidden=true;
  }
  function wear(exhaustion) {
    game.Hunger.addExhaustion(player.hunger,exhaustion);
    state.inventory[state.selected-1]=game.damageTool(held());
    changed();
  }
  function loot(stack,e) {
    drops.spawn(stack.id,stack.count,e.x,e.y+.45,e.z);
  }
  function mine(dt) {
    const target=player.target(world), bar=byId('mine-progress');
    const duration=game.getMiningTime(target?.blockId,held());
    if (!Number.isFinite(duration)) { progress=0; bar.hidden=true; return; }
    const {x,y,z,blockId}=target;
    const key=[x,y,z,blockId,state.selected,held()?.id].join();
    if (key!==mineKey) { progress=0; mineKey=key; }
    progress+=dt/duration;
    bar.hidden=false;
    bar.value=progress;
    if (progress<1) return;
    progress=0;
    bar.hidden=true;
    if (!world.setBlock(x,y,z,AIR)) return;
    const stack=game.getBlockDrop(blockId,held());
    if (stack) drops.spawn(stack.id,stack.count,x+.5,y+.5,z+.5);
    wear(.02);
  }
  document.addEventListener('mouseup',event=>{ if (event.button===0) stopMining(); });
  document.addEventListener('mousedown', event => {
    if (!locked() || state.phase!==PHASES.PLAYING || (event.button !== 0 && event.button !== 2)) return;
    event.preventDefault();
    const target = player.target(world);
    if (event.button === 0) {
      if (player.attackCooldown>0) return;
      const ray=game.direction(player.yaw,player.pitch);
      const attack=game.Combat.resolveAttack({attacker:player,heldStack:held(),attackerPos:player.position,
        targetPos:player.position.map((v,i)=>v+ray[i])});
      if (animals.attack(player.eye(),ray,target?.distance,{...attack,onDrop:loot})) {
        player.attackCooldown=cooldown=attack.cooldown;
        player.swingTimer=.26;
        byId('hit').textContent=(attack.critical?'Crit! ':'')+'−'+attack.damage;
        wear(.1);
      } else holding=true;
      return;
    }
    if ([I.CRAFTING_TABLE,I.FURNACE].includes(target?.blockId)) return openPicker(target.blockId);
    const def=getItemDef(held()?.id);
    if (def?.food && player.eat(def.food)) {
      consumeFromSlots(state.inventory,state.selected-1);
      changed();
    } else if (def?.isBlock && target && (target.nx || target.ny || target.nz)) {
      const id=def.id;
      const offset=blocks[id].solid && blocks[target.blockId].liquid ? 0 : 1;
      const x = target.x + offset*target.nx, y = target.y + offset*target.ny, z = target.z + offset*target.nz;
      const existing = world.getBlock(x, y, z);
      if ((existing === AIR || blocks[existing].liquid)
        && (!blocks[id].solid || !overlapsBlock(player.position, x, y, z))) {
        if (world.setBlock(x,y,z,id)) {
          consumeFromSlots(state.inventory,state.selected-1);
          changed();
        }
      }
    }
  });

  function streamChunks() {
    const cx = chunkCoord(player.position[0]), cz = chunkCoord(player.position[2]);
    if (centerX !== cx || centerZ !== cz) {
      centerX = cx;
      centerZ = cz;
      nearby = [];
      for (let dz = -RADIUS; dz <= RADIUS; dz++) {
        for (let dx = -RADIUS; dx <= RADIUS; dx++) {
          nearby.push({ x: cx + dx, z: cz + dz, distance: dx * dx + dz * dz });
        }
      }
      nearby.sort((a, b) => a.distance - b.distance);
      for (const chunk of world.chunks.values()) {
        if (Math.max(Math.abs(chunk.cx - cx), Math.abs(chunk.cz - cz)) > RADIUS) {
          renderer.dispose(chunk);
          world.unload(chunk.cx, chunk.cz);
        }
      }
    }
    let loads = 2, meshes = 3;
    for (const { x, z } of nearby) {
      if (!world.chunkAt(x, z) && loads > 0) {
        world.load(x, z);
        loads--;
      }
      if (loads === 0) break;
    }
    for (const { x, z } of nearby) {
      const chunk = world.chunkAt(x, z);
      if (chunk?.dirty) {
        renderer.rebuild(world, chunk);
        if (--meshes === 0) break;
      }
    }
  }

  let lastTime = performance.now();
  function frame(now) {
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    if (!renderer.gl.isContextLost()) {
      if (locked() && state.phase===PHASES.PLAYING) {
        const step=Math.min(dt,.05);
        world.tickFluids(step);
        weather.update(step);
        animals.update(player.position,step,player,loot);
        player.update(world, keys, dt);
        if (holding && player.hp) mine(step);
        drops.update(player.position,step,d=>{
          const left=addItemToSlots(state.inventory,createStack(d.itemId,d.count,d.durability));
          if (left<d.count) changed();
          return left;
        });
        if (!player.hp) die();
        state.tick(dt);
        autoSaveElapsed += Math.min(dt, 0.05);
        if (autoSaveElapsed >= AUTO_SAVE_INTERVAL_S) {
          autoSaveElapsed = 0;
          saveNow(false);
        }
      }
      streamChunks();
      const eye = player.eye();
      const liquid=game.liquidAt(world,eye);
      hearts.style.setProperty('--hp',player.hp*5+'%');
      drumsticks.forEach((icon,i)=>icon.style.opacity=.22+.78*clamp((player.hunger.hunger-i*2)/2,0,1));
      const badge=byId('weather-status'), label=weather.type+' · T';
      if (badge.textContent!==label) badge.textContent=label;
      byId('cooldown').hidden=!player.attackCooldown;
      byId('cooldown').value=1-player.attackCooldown/cooldown;
      byId('hit').hidden=!player.swingTimer;
      bubbles.textContent=liquid===WATER?'◉'.repeat(Math.ceil(player.air)):'';
      flash.style.opacity=player.flash;
      renderer.draw(world,eye,player.yaw,player.pitch,locked()?player.target(world):null,liquid,animals.entities,
        {weather,drops:drops.drops,time:state.playSeconds});
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
