(async () => {
  const game = window.VoxelCraft;
  game.CreatureModels?.load('assets/models/creatures.json');
  const {
    WATER, World, Player, Renderer,
    PHASES, normalizeSeed, GameStorage, GameState
  } = game;
  const byId=id=>document.getElementById(id);
  const canvas = /** @type {HTMLCanvasElement} */ (byId('game-canvas'));
  const crosshair=byId('crosshair'), overlay=byId('overlay');
  const play = /** @type {HTMLButtonElement} */ (byId('play'));
  const status=byId('status'), saveButton=byId('save-world');
  const resetButton = /** @type {HTMLButtonElement} */ (byId('reset-world'));
  const seedForm = /** @type {HTMLFormElement} */ (byId('seed-form'));
  const loadSeedButton = /** @type {HTMLButtonElement} */ (byId('load-seed'));
  const seedInput = /** @type {HTMLInputElement} */ (byId('seed-input'));
  const picker=byId('picker'), death=byId('death');
  const importFile = /** @type {HTMLInputElement} */ (byId('import-file'));
  const importButton=byId('import-world'), exportButton=byId('export-world');
  const AUTO_SAVE_DEBOUNCE_MS = 800;
  const AUTO_SAVE_INTERVAL_S = 10;
  let renderer;

  const touchOnly=window.matchMedia?.('(any-pointer: coarse) and (not (any-pointer: fine))').matches;
  const deviceNotice=!canvas.requestPointerLock || touchOnly ? 'Desktop keyboard and mouse are required to play VoxelCraft.' : '';
  function showStatus(message) {
    status.textContent = [deviceNotice,message].filter(Boolean).join(' ');
    status.hidden = !status.textContent;
  }
  if (deviceNotice) showStatus('');

  try {
    renderer = new Renderer(canvas);
  } catch (error) {
    play.disabled = true;
    showStatus('Could not start the 3D world. ' + error.message);
    return;
  }

  const streamer=new game.ChunkStreamer({game,onMeshReady:(chunk,mesh)=>renderer.uploadMesh(chunk,mesh)});
  const audio=new game.AudioEngine({window});
  const particles=game.ParticleSystem && new game.ParticleSystem();
  let trailTimer=0,ambientTimer=0;
  function updateParticles(dt) {
    if (!particles) return;
    particles.update(dt);
    trailTimer-=dt;
    if (trailTimer<=0) {
      trailTimer=.05;
      for (const a of animals.arrows) particles.emitArrowTrail(a.x,a.y,a.z,a.kind);
    }
    ambientTimer-=dt;
    if (ambientTimer>0) return;
    ambientTimer=.22;
    const [px,py,pz]=player.position.map(Math.floor);
    let budget=24;
    for (let x=px-5;x<=px+5;x++) for (let z=pz-5;z<=pz+5;z++) for (let y=py-3;y<=py+4;y++) {
      const id=world.getBlock(x,y,z);
      if (id===game.TORCH) particles.emitTorch(x,y,z);
      else if (game.blocks[id]?.portal) particles.emitPortal(x,y,z,1);
      else continue;
      if (!--budget) return;
    }
  }
  const legacy=new GameStorage();
  let storage=legacy;
  try { storage=await game.SqliteStorage.open(legacy); } catch { /* restricted origin */ }
  const storageAvailable = storage.isAvailable();
  const storageMode=storage===legacy ? storageAvailable?'Local':'Off' : 'SQLite';
  byId('engine').textContent=storageMode;
  const querySeed = new URLSearchParams(location.search).get('seed');
  const initialSeed = normalizeSeed(querySeed || storage.getLastSeed() || 'fern-ridge');
  if (storageAvailable) await storage.setLastSeed(initialSeed);
  const {render,invalidateWorlds,armReset,clearResetArm,isResetArmed}=game.createMenuView({document,storage,storageAvailable,
    load(seed){seedInput.value=seed; return switchSeed();},
    exportWorld:(seed,active)=>download(active ? state.snapshot(world,player,animals,weather,drops) : storage.load(seed)),
    remove:deleteWorld});
  function renderStateUI() {
    render(state,world,transitioning);
    if (deviceNotice) play.disabled=true;
    input.syncLock();
  }
  const hud=game.createHudController({window,document,audio,scheduleSave,stopMining:()=>input.stopMining(),
    onClose(){invalidateWorlds(); overlay.hidden=false; input.requestLock(true);}});
  const markUrgentEdit=(x,z)=>streamer.markUrgentEdit(world,x,z);
  const input=game.createInputController({window,document,canvas,play,overlay,crosshair,picker,hud,audio,
    clearResetArm,clearSeedDiscard,showStatus,saveNow,scheduleSave,invalidateWorlds,markUrgentEdit});
  const {select,changed,releasePicker,returnContents}=hud;
  const {stopMining,locked,updateHand,currentHandState,keys,mine,loot}=input;
  const combatEvents={onBlockChanged:input.blockRemoved,onFuse:()=>audio.playFuse?.(),
    onUrgentEdit:markUrgentEdit,onTeleport:e=>{audio.playTeleport?.(); particles?.emitTeleport(e.x,e.y,e.z);},onFireball:()=>audio.playFireball?.(),
    onDragonAttack(phase){
      audio.playDragon?.();
      input.showNote(phase==='dive'?'Ender Dragon dives!':'Ender Dragon unleashes Dragon Breath!');
    },
    onDragonBreath(mouth,dir){ particles?.emitDragonBreath(...mouth,...dir); },
    onDragonHeal(e,crystal,wasHealing){
      particles?.emitDragonHeal(...crystal,e.x,e.y+1.8,e.z);
      if (!wasHealing) input.showNote('Ender Dragon is healing from an End Crystal!');
    },
    onDragonDefeated(){
      audio.playDragon?.();
      input.showNote('Ender Dragon defeated! The exit portal is open.');
      scheduleSave();
    },
    onExplosion:({x,y,z},radius)=>{particles?.emitExplosion(x,y,z,radius); audio.playExplosion?.(); scheduleSave();},
    onBow:()=>audio.playBow?.(),onHit:()=>audio.playHit()};
  // EntityManager calls onExplosion without arguments. Bind the impact point
  // per blast so nested crystal explosions cannot overwrite the outer event.
  class SceneEntities extends game.EntityManager {
    constructor(world,saved,state) { super(world,saved,state,combatEvents); }
    blast(point,radius,power,cause,player,onDrop,events,excavate=true) {
      const opts=events.onExplosion===combatEvents.onExplosion ?
        {...events,onExplosion:()=>combatEvents.onExplosion(point,radius)} : events;
      super.blast(point,radius,power,cause,player,onDrop,opts,excavate);
    }
  }
  const {ITEMS:I,createStack,addItemToSlots}=game;
  let world,player,animals,weather,drops;
  function initSurvival(saved) {
    player.gameMode=state.gameMode;
    weather=new game.WeatherSystem({...saved?.weather,dayPhase:saved?.dayPhase});
    streamer.reset(world);
    drops=new game.DropManager(world,saved?.drops);
    const starter=[[I.WOOD_PICKAXE,1],[I.WOOD_SWORD,1],[I.BREAD,5],[I.PLANKS,16],
      [I.COBBLESTONE,16],[I.CRAFTING_TABLE,1],[I.GLOWSTONE,4],[I.DIRT,16],[I.WOOD,8]];
    state.inventory=saved?.inventory ?? Array(36).fill(null);
    player.bedSpawn=saved?.player?.bedSpawn ?? null;
    state.armor=player.armor=saved?.armor ?? Array(4).fill(null);
    if (!saved?.inventory) {
      const supplies=saved ? saved.hotbar.map(id=>[id,16]).concat(starter) : starter;
      supplies.forEach(([id,n],i)=>state.inventory[i]=createStack(id,n));
    }
    player.hunger=game.Hunger.createState(saved?.player);
    bindSession();
  }
  function bindSession() {
    // World invalidates only the gameplay light radius (7). A source or
    // occluder can change the rendered flood in any adjoining chunk.
    const scene=world, patch=scene.onChunkMutated;
    scene.onChunkMutated=(cx,cz,i,id,level)=>{
      patch?.(cx,cz,i,id,level);
      if (id!==game.WATER) scene.dirtyNeighbors(cx,cz);
    };
    const handState={action:'idle',actionTimer:0,actionDuration:0,minePhase:0,equipTimer:0,heldId:state.inventory[state.selected-1]?.id};
    particles?.clear();
    const session={state,world,player,animals,weather,drops,renderer,handState,particles};
    hud.bind(session);
    input.bind(session);
  }
  function travel(destination,respawning=false) {
    const previous=world;
    world=state.switchDimension(previous,player,destination,respawning);
    streamer.disposeLoadedChunks(previous,renderer);
    streamer.reset(world);
    animals=new SceneEntities(world,[],state);
    if (!respawning) audio.playPortal?.();
    drops=new game.DropManager(world);
    bindSession();
    input.showNote('Entering '+game.dimensionNames[destination]);
    scheduleSave();
  }
  /** @type {InstanceType<typeof GameState>} */
  let state;
  let revision=0, transitioning=false, pendingDiscardSeed=null;
  let saveTimer=null, autoSaveElapsed=0;

  function clearSeedDiscard() {
    if (pendingDiscardSeed === null) return;
    pendingDiscardSeed = null;
    loadSeedButton.textContent = 'Load';
    showStatus('');
  }

  function download(snapshot) {
    try {
      const blob=new Blob([game.serializeWorldExport(snapshot)],{type:'application/json'});
      const url=URL.createObjectURL(blob), link=document.createElement('a');
      link.href=url;
      link.download=`voxelcraft-${snapshot.seed.replace(/[\\/:*?"<>|]/g,'_')}.json`;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      showStatus(`Exported “${snapshot.seed}”.`);
    } catch { showStatus('Could not export this world.'); }
  }

  async function deleteWorld(seed,active) {
    if (active) {
      clearSeedDiscard();
      armReset();
      resetButton.focus();
      showStatus('Choose Confirm reset to delete the active world.');
      return;
    }
    if (!window.confirm(`Delete “${seed}” and all saved progress?`)) return;
    transitioning=true;
    renderStateUI();
    try {
      if (!await storage.clear(seed)) throw new Error();
      invalidateWorlds();
      showStatus(`Deleted “${seed}”.`);
    } catch { showStatus('Could not delete this world.'); }
    finally { transitioning=false; renderStateUI(); }
  }
  exportButton?.addEventListener('click',()=>download(state.snapshot(world,player,animals,weather,drops)));
  importButton?.addEventListener('click',()=>importFile?.click());
  importFile?.addEventListener('change',async()=>{
    const file=importFile.files?.[0];
    if (!file || transitioning || state.phase===PHASES.LOST) return;
    importFile.value='';
    transitioning=true;
    renderStateUI();
    try {
      const result=game.parseWorldImport(await file.text());
      if (!result.ok) return showStatus(result.reason);
      const {snapshot}=result;
      const current=storage.currentRevision(snapshot.seed);
      const expectedRevision=storage.seen.get(snapshot.seed) ?? current;
      if ((current>0 || snapshot.seed===state.seed && state.dirty)
        && !window.confirm(`Replace “${snapshot.seed}” with the imported save?`)) return;
      if (snapshot.seed!==state.seed && (state.dirty || state.played) && !await saveNow(false,true))
        return showStatus('Import canceled: could not save the active world.');
      if (state.phase===PHASES.LOST) return;
      const saved=await storage.importSnapshot(snapshot,{expectedRevision});
      if (saved.reason==='stale') return showStatus('Import canceled: this world changed in another tab. Reload before importing.');
      if (!saved.ok) return showStatus('Could not store the imported world.');
      invalidateWorlds();
      if (state.phase===PHASES.LOST) return;
      loadWorld(saved.seed);
      showStatus(`Imported “${saved.seed}”.`);
    } catch { showStatus('Could not read this save file.'); }
    finally { transitioning=false; renderStateUI(); }
  });

  function loadWorld(seedName) {
    invalidateWorlds();
    clearResetArm();
    clearSeedDiscard();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    streamer.disposeLoadedChunks(world,renderer);
    const cleanSeed = normalizeSeed(seedName);
    const saved = storage.load(cleanSeed);
    world = new World(cleanSeed,saved?.dimension);
    let spawnPos = null;
    if (saved) {
      world.importEdits(saved.edits,true);
      const pos=saved.player?.position;
      // The streamer's full-cell overlap check should allow feet above a bed frame.
      if (pos && streamer.isSafePlayerPosition({
        load:world.load.bind(world),
        isSolid:(x,y,z)=>world.isSolid(x,y,z) && !(pos[1]>=y+game.BED_HEIGHT && world.getBlock(x,y,z)===game.BED)
      },pos)) {
        spawnPos = [...pos];
      }
    }
    player = new Player(spawnPos || world.spawn());
    player.insidePortal=!!game.blocks[world.getBlock(...player.position.map(Math.floor))]?.portal;
    if (saved && saved.player && spawnPos) {
      player.yaw = saved.player.yaw;
      player.pitch = saved.player.pitch;
      player.hp=saved.player.hp;
    }
    state = new GameState({
      dimension:world.dimension,dimensionEdits:saved?.dimensionEdits,dimensionChests:saved?.dimensionChests,chests:saved?.chests,
      gameMode:saved?.gameMode,dragonDefeated:saved?.dragonDefeated,
      seed: cleanSeed,
      selected: saved ? saved.selected : 1,
      playSeconds: saved ? saved.playSeconds : 0,
      savedAt: saved ? saved.savedAt : null,
      restored: Boolean(saved)
    });
    animals=new SceneEntities(world,saved?.entities,state);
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
    try {
      const snapshot=origin.snapshot(world,player,animals,weather,drops);
      // Autosave a closed inventory without interrupting the live gesture.
      if (!picker.hidden) returnContents(snapshot.inventory,stack=>{
        const [x,y,z]=player.position;
        game.appendSnapshotDrop(snapshot.drops,{itemId:stack.id,count:stack.count,durability:stack.durability,x,y,z,age:0});
      });
      result = await storage.save(snapshot);
      if (result.ok) invalidateWorlds();
    }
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

  function die() {
    audio.pause();
    stopMining();
    state.setPhase(PHASES.DEAD);
    byId('cause').textContent=player.cause || 'You ran out of health';
    byId('death-note').textContent=`Your inventory and armor are safe. You will respawn at ${player.bedSpawn?'your bed':'world spawn'}.`;
    overlay.hidden=crosshair.hidden=picker.hidden=true;
    death.hidden=false;
    byId('respawn').focus?.();
    if (document.pointerLockElement===canvas) document.exitPointerLock();
    saveNow();
  }
  byId('respawn').onclick=()=>{
    if (state.dimension!=='overworld') travel('overworld',true);
    player.respawn(world);
    if (player.bedMissing) input.showNote('Your bed was missing — respawned at world spawn');
    death.hidden=true;
    invalidateWorlds();
    overlay.hidden=false;
    state.setPhase(PHASES.PAUSED);
    saveNow();
    play.click();
  };
  const hadSavedWorld = loadWorld(initialSeed);
  if (hadSavedWorld) {
    showStatus('Restored saved world "' + state.seed + '".');
  } else if (!storageAvailable) {
    showStatus('This browser can’t save your world. Choose Export save before you leave or reload to keep your progress.');
  }

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    audio.pause();
    if (!picker.hidden) releasePicker();
    clearResetArm();
    clearSeedDiscard();
    saveNow(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    play.disabled = true;
    picker.hidden=death.hidden=true;
    invalidateWorlds();
    overlay.hidden = false;
    state.setPhase(PHASES.LOST);
    showStatus('The graphics context was lost. Reload to start again.');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    renderer=new Renderer(canvas);
    hud.setRenderer(renderer);
    for (const chunk of world.chunks.values()) {
      chunk.mesh = null;
      world.dirty(chunk.cx,chunk.cz);
    }
    play.disabled = false;
    state.setPhase(state.played ? PHASES.PAUSED : PHASES.MENU);
    if (!player.hp) die();
    showStatus('');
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
    if (!isResetArmed()) return armReset();
    clearResetArm();
    transitioning = true;
    revision++;
    renderStateUI();
    clearTimeout(saveTimer);
    saveTimer = null;
    let cleared = false;
    try { cleared = await storage.clear(state.seed); }
    catch { /* retain the active world */ }
    if (cleared) invalidateWorlds();
    transitioning = false;
    renderStateUI();
    if (!cleared && storageAvailable) {
      showStatus('Could not clear the saved world from browser storage. The current world is still active.');
      return;
    }
    streamer.disposeLoadedChunks(world,renderer);
    world=new World(state.seed);
    state.dimension='overworld';
    state.dragonDefeated=false;
    state.dimensionEdits={};
    state.dimensionChests={};
    state.chests={};
    player = new Player(world.spawn());
    animals=new SceneEntities(world,[],state);
    state.hotbar=[...game.DEFAULT_HOTBAR];
    state.gameMode='survival';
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
  seedForm.addEventListener('submit', event => {
    event.preventDefault();
    return switchSeed({fromDiscardConfirm:event.submitter===loadSeedButton});
  });
  async function switchSeed({fromDiscardConfirm=false}={}) {
    if (transitioning || state.phase === PHASES.LOST) return;
    clearResetArm();
    const nextSeed = normalizeSeed(seedInput.value);
    const discardConfirmed = fromDiscardConfirm && pendingDiscardSeed === nextSeed;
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
      loadSeedButton.focus();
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
  }

  function feetInWater() {
    const [x,y,z]=player.position;
    return game.liquidAt(world,[x,y+.05,z])===WATER;
  }
  let lastTime = performance.now();
  function frame(now) {
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    if (!renderer.gl.isContextLost()) {
      updateHand(Math.min(dt,.05));
      if (state.phase===PHASES.PLAYING && picker.hidden) {
        const step=Math.min(dt,.05);
        world.tickFluids(step);
        world.tickGravity(step, {
          onFall: (x,y,z) => { markUrgentEdit(x,z); scheduleSave(); },
          onLand: (x,y,z) => { markUrgentEdit(x,z); scheduleSave(); },
          onDrop: (id,x,y,z) => { drops.spawn(id,1,x,y,z); scheduleSave(); }
        });
        const hp=player.hp, phase=player.walkPhase;
        const wet=feetInWater();
        if (weather.update(step).lightningTriggered) audio.playThunder();
        weather.advanceDay(step);
        animals.update(player.position,step,player,loot,weather,combatEvents);
        updateParticles(dt);
        player.update(world, keys, dt);
        const destination=player.hp && player.tickPortal(world,step);
        if (destination) travel(destination);
        if (player.hp<hp) audio.playHurt();
        if (!wet && feetInWater()) audio.playSplash();
        if (player.grounded && Math.floor(phase/Math.PI)!==Math.floor(player.walkPhase/Math.PI)) {
          const [x,y,z]=player.position;
          audio.playFootstep(world.getBlock(Math.floor(x),Math.floor(y-.05),Math.floor(z)));
        }
        if (locked() && input.holding && player.hp) mine(step);
        drops.update(player.position,step,d=>{
          const left=addItemToSlots(state.inventory,createStack(d.itemId,d.count,d.durability));
          if (left<d.count) { audio.playPickup(); changed(); }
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
      streamer.stream(world,renderer,player.position);
      const camera=game.computeCamera(world,player,player.cameraMode);
      const eyeLiquid=game.liquidAt(world,player.eye()), cameraLiquid=game.liquidAt(world,camera.eye);
      if (audio.active && state.phase===PHASES.PLAYING) audio.updateAmbience(weather,{underwater:eyeLiquid===WATER,
        underRoof:weather.intensity>0 && !game.openSky(world,...player.eye().map(Math.floor))});
      hud.updateHud({camera,weather,eyeLiquid,cooldown:input.cooldown,dt});
      hud.updateRuntime(streamer.getStatus(),storageMode);
      const first=camera.mode==='first', hand=currentHandState();
      renderer.draw(world,camera.eye,camera.yaw,camera.pitch,locked()?player.target(world):null,cameraLiquid,animals.entities,
        {weather,particles,camera,arrows:animals.arrows,drops:drops.drops,fallingBlocks:world.fallingBlocks,time:state.playSeconds,mining:input.miningTarget,hand:first?hand:null,
          playerModel:!first && camera.distance>=.65 ? {position:player.position,yaw:player.yaw,pitch:player.pitch,walkPhase:player.walkPhase,
            walkBob:player.walkBob,flash:player.flash,armor:state.armor,hand} : null});
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
