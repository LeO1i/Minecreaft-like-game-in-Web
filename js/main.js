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
  const meter=(parent,symbol)=>Array.from({length:10},()=>{
    const icon=document.createElement('i');
    icon.textContent=symbol;
    parent.append(icon);
    return icon;
  });
  meter(hearts,'♥');
  const drumsticks=meter(byId('hunger'),'🍗');
  const cameraStatus=byId('camera-status');
  const timeStatus=byId('time-status'), tooltip=byId('slot-tooltip');
  const worldList=byId('world-list'), importFile=byId('import-file');
  const importButton=byId('import-world'), exportButton=byId('export-world');
  const cameraLabels={first:'1st Person','third-back':'3rd Back','third-front':'3rd Front'};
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

  const chunkWorkers=game.ChunkWorkerClient ? new game.ChunkWorkerClient({
    onMeshReady:(chunk,mesh)=>renderer.uploadMesh(chunk,mesh)
  }) : null;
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
  let station=0,grid=[],cursorStack=null,cursorOrigin=null,rightDrag=null;
  const cursorIcon=byId('drag-cursor'), armorMeter=byId('armor');
  meter(armorMeter,'🛡︎');
  document.addEventListener('contextmenu',event=>{if (!picker.hidden) event.preventDefault();});
  let dragActive=false,pendingPickerRefresh=false;
  const held=()=>state.inventory[state.selected-1];
  let miningTarget=null, handState;
  const equipDuration=.18;
  function swing(action,duration) {
    Object.assign(handState,{action,actionDuration:duration,actionTimer:duration,actionItem:held()?.id});
  }

  function updateHand(dt) {
    const h=handState;
    if (h.actionTimer>0) {
      h.actionTimer=Math.max(0,h.actionTimer-dt);
      if (!h.actionTimer) h.action='idle';
    }
    if (!h.actionTimer || h.actionItem===h.heldId) h.equipTimer=Math.max(0,h.equipTimer-dt);
  }

  function currentHandState() {
    const h=handState;
    // Finish the motion with the last piece of food or block even after consumption.
    const heldId=h.actionTimer ? h.actionItem : held()?.id;
    const def=getItemDef(heldId);
    return {heldId,isBlock:!!def?.isBlock,isTool:!!def?.tool,toolCategory:def?.tool?.category,
      walkPhase:player.walkPhase,walkBob:player.walkBob,time:state.playSeconds,
      action:h.action,actionProgress:h.actionTimer ? 1-h.actionTimer/h.actionDuration : 0,
      minePhase:h.minePhase,equipProgress:1-h.equipTimer/equipDuration};
  }
  function initSurvival(saved) {
    weather=new game.WeatherSystem({...saved?.weather,dayPhase:saved?.dayPhase});
    chunkWorkers?.reset(world);
    if (chunkWorkers?.isActive()) world.onChunkMutated=(...args)=>chunkWorkers.patchCell(...args);
    drops=new game.DropManager(world,saved?.drops);
    const starter=[[I.WOOD_PICKAXE,1],[I.WOOD_SWORD,1],[I.BREAD,5],[I.PLANKS,16],
      [I.COBBLESTONE,16],[I.CRAFTING_TABLE,1],[I.GLOWSTONE,4],[I.DIRT,16],[I.WOOD,8]];
    state.inventory=saved?.inventory ?? Array(36).fill(null);
    state.armor=player.armor=saved?.armor ?? Array(4).fill(null);
    if (!saved?.inventory) {
      const supplies=saved ? saved.hotbar.map(id=>[id,16]).concat(starter) : starter;
      supplies.forEach(([id,n],i)=>state.inventory[i]=createStack(id,n));
    }
    player.hunger=game.Hunger.createState(saved?.player);
    handState={action:'idle',actionTimer:0,actionDuration:0,minePhase:0,equipTimer:0,heldId:held()?.id};
    stopMining();
    renderer.onAtlasUpdated=()=>{
      select(state.selected,false);
      if (picker.hidden) return;
      if (dragActive) pendingPickerRefresh=true;
      else renderPicker();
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

  function armReset() {
    if (resetArmed) return;
    resetArmed = true;
    resetButton.textContent = 'Confirm reset?';
    resetArmTimer = setTimeout(clearResetArm, 4000);
  }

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

  function playTime(seconds) {
    const minutes=Math.floor(seconds/60);
    return minutes>=60 ? `${Math.floor(minutes/60)}h ${minutes%60}m` : `${minutes}m ${Math.floor(seconds%60)}s`;
  }

  let listSignature, cachedWorlds=null;
  function renderWorlds(disabled) {
    if (!worldList || overlay.hidden || !storage.listWorlds) return;
    const worlds=cachedWorlds ??= storage.listWorlds();
    const signature=JSON.stringify([worlds,state.seed,disabled]);
    if (listSignature===signature) return;
    listSignature=signature;
    worldList.textContent='';
    for (const {seed,savedAt,playSeconds,editCount} of worlds) {
      const active=seed===state.seed;
      const card=document.createElement('article');
      const add=(tag,text,style)=>{
        const node=document.createElement(tag);
        node.textContent=text;
        node.className=style;
        card.append(node);
        return node;
      };
      add('strong',seed,'world-name');
      if (active) add('span','Active','pill');
      add('p',`${playTime(playSeconds)} · ${editCount} edits`,'stats');
      add('p',`Saved ${new Date(savedAt).toLocaleString()}`,'timestamp');
      const action=(label,fn)=>{
        const b=add('button',label,label==='Delete'?'secondary danger':'secondary');
        b.disabled=disabled;
        b.addEventListener('click',fn);
      };
      action('Load',()=>{ seedInput.value=seed; return switchSeed(); });
      action('Export',()=>download(active ? state.snapshot(world,player,animals,weather,drops) : storage.load(seed)));
      action('Delete',async()=>{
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
          cachedWorlds=null;
          showStatus(`Deleted “${seed}”.`);
        } catch { showStatus('Could not delete this world.'); }
        finally { transitioning=false; renderStateUI(); }
      });
      worldList.append(card);
    }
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
      cachedWorlds=null;
      if (state.phase===PHASES.LOST) return;
      loadWorld(saved.seed);
      showStatus(`Imported “${saved.seed}”.`);
    } catch { showStatus('Could not read this save file.'); }
    finally { transitioning=false; renderStateUI(); }
  });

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
    if (importButton) importButton.disabled=contextLost || !storageAvailable;
    if (exportButton) exportButton.disabled=contextLost;
    renderWorlds(contextLost);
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
    cachedWorlds=null;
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
    try {
      const snapshot=origin.snapshot(world,player,animals,weather,drops);
      // Autosave a closed inventory without interrupting the live gesture.
      if (!picker.hidden) returnContents(snapshot.inventory,stack=>{
        const [x,y,z]=player.position;
        game.appendSnapshotDrop(snapshot.drops,{itemId:stack.id,count:stack.count,durability:stack.durability,x,y,z,age:0});
      });
      result = await storage.save(snapshot);
      if (result.ok) cachedWorlds=null;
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
      const def=getItemDef(stack.id);
      bar.max=(def.tool??def.armor).durability;
      bar.value=stack.durability;
      bar.dataset.wear=bar.value/bar.max>.5 ? 'high' : bar.value/bar.max<.2 ? 'low' : 'mid';
      slot.title+=` · ${bar.value}/${bar.max}`;
      slot.append(bar);
    } else if (stack.count>1) {
      const count=document.createElement('b');
      count.textContent=stack.count;
      slot.append(count);
    }
  }

  function select(id, markChanged = true) {
    const next=state.inventory[id-1]?.id;
    if (state.selected!==id && handState.actionTimer) {
      handState.actionTimer=0;
      handState.action='idle';
    }
    if (state.selected!==id || handState.heldId!==next) {
      handState.heldId=next;
      handState.equipTimer=equipDuration;
    }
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
    dragActive=pendingPickerRefresh=false;
    station=id;
    cursorStack=cursorOrigin=rightDrag=null;
    grid=Array(id===I.FURNACE?2:id===I.CRAFTING_TABLE?9:4).fill(null);
    picker.hidden=false;
    crosshair.hidden=true;
    state.setPhase(PHASES.PAUSED);
    stopMining();
    document.exitPointerLock();
    renderPicker();
  }

  function putBack(inv,stack,origin=null) {
    if (!stack) return null;
    if (origin!=null && (!inv[origin] || (inv[origin].id===stack.id && stack.durability==null))) {
      const merged=game.swapOrMergeCursor(stack,inv[origin]);
      inv[origin]=merged.target;
      stack=merged.cursor;
    }
    const count=addItemToSlots(inv,stack);
    return count ? {...stack,count} : null;
  }
  function spill(stack) {
    drops.spawn(stack.id,stack.count,...player.position,{durability:stack.durability});
  }
  function returnContents(inv,overflow) {
    const rest=putBack(inv,cursorStack,cursorOrigin);
    if (rest) overflow(rest);
    for (const cell of grid) if (cell && !Number.isInteger(cell)) {
      const left=putBack(inv,cell);
      if (left) overflow(left);
    }
  }
  function releasePicker() {
    if (tooltip) tooltip.hidden=true;
    returnContents(state.inventory,spill);
    grid=[];
    cursorStack=cursorOrigin=rightDrag=null;
    cursorIcon.hidden=true;
    dragActive=pendingPickerRefresh=false;
    picker.hidden=true;
    changed();
  }

  // Native drag reserves one item by index. Clicked ingredients are detached stacks.
  function produce(result,indices=null) {
    const next=state.inventory.map(s=>s && {...s});
    for (const i of indices??grid) if (Number.isInteger(i) && !consumeFromSlots(next,i)) return;
    if (putBack(next,cursorStack,cursorOrigin) || addItemToSlots(next,result)) {
      byId('craft-note').textContent='Make room for the output first.';
      return;
    }
    state.inventory=next;
    grid=grid.map(cell=>{
      if (Number.isInteger(cell)) return null;
      if (indices || !cell) return cell;
      return cell.count>1 ? {...cell,count:cell.count-1} : null;
    });
    cursorStack=cursorOrigin=null;
    changed();
    renderPicker();
    byId('craft-note').textContent=`Made ${result.count} × ${getItemDef(result.id).name}`;
  }

  function renderPicker() {
    const active=document.activeElement;
    const key=active && picker.contains(active) && active.dataset.focusKey;
    cursorIcon.hidden=!cursorStack;
    paint(cursorIcon,cursorStack);
    cursorIcon.className='slot drag-cursor';
    populatePicker();
    if (key) {
      const next=picker.querySelector(`[data-focus-key="${key}"]`);
      (next && !next.disabled ? next : byId('close-picker')).focus({preventScroll:true});
    }
  }

  function describe(stack) {
    const {name,tool,armor,food,fuelTime,isBlock}=getItemDef(stack.id);
    const lines=[name];
    if (tool) lines.push(`${tool.category} · Mining tier ${tool.tier}`,`Speed ${tool.speed} · Attack damage ${tool.damage}`);
    if (armor) lines.push(`${armor.slot} · Defense ${armor.defense}`);
    if (tool || armor) {
      const max=(tool??armor).durability;
      lines.push(`Durability ${stack.durability??max}/${max}`);
    }
    if (food) lines.push(`Hunger +${food.hunger} · Saturation +${food.saturation}`);
    if (isBlock) lines.push('Block');
    if (fuelTime) lines.push(`Fuel · ${fuelTime}s burn time`);
    return lines.join('\n');
  }

  function populatePicker() {
    if (tooltip) tooltip.hidden=true;
    const inv=state.inventory, furnace=station===I.FURNACE, size=station===I.CRAFTING_TABLE?3:2;
    byId('station').textContent=getItemDef(station)?.name??'Survival inventory';
    byId('instructions').textContent='Click to move a stack. Right-click to split it or drag with the right button to place one per slot.';
    byId('craft-note').textContent=cursorStack ? `Carrying: ${cursorStack.count} × ${getItemDef(cursorStack.id).name}` : 'Click the output to collect it.';
    for (const id of ['belt','backpack','grid','output','choices','armor-slots']) byId(id).textContent='';
    const button=(parent,stack,action,number)=>{
      const b=document.createElement('button');
      paint(b,stack,number);
      if (parent==='output') hover(b,stack);
      b.onclick=action;
      b.dataset.focusKey=`${parent}-${byId(parent).children.length}`;
      byId(parent).append(b);
      return b;
    };
    function hover(b,stack,visit) {
      const title=b.title;
      const move=event=>{
        visit?.(event);
        if (!tooltip || !stack || event.buttons || event.clientX==null) return;
        b.title='';
        tooltip.textContent=describe(stack);
        tooltip.hidden=false;
        tooltip.style.left=Math.max(4,Math.min(event.clientX+18,window.innerWidth-tooltip.offsetWidth-8))+'px';
        tooltip.style.top=Math.max(4,Math.min(event.clientY+18,window.innerHeight-tooltip.offsetHeight-8))+'px';
      };
      b.addEventListener('mouseenter',move);
      b.addEventListener('mousemove',move);
      b.addEventListener('mouseleave',()=>{
        b.title=title;
        if (tooltip) tooltip.hidden=true;
      });
    }
    let dragPayload=null, dragging=null, dropTarget=null;
    function clearDrag(refresh=true) {
      if (dragging) delete dragging.dataset.dragging;
      if (dropTarget) delete dropTarget.dataset.dropTarget;
      dragPayload=dragging=dropTarget=null;
      dragActive=false;
      const shouldRefresh=refresh && pendingPickerRefresh && !picker.hidden;
      pendingPickerRefresh=false;
      if (shouldRefresh) renderPicker();
    }
    const accepts=(i,stack)=>stack==null || getItemDef(stack.id)?.armor?.slot===game.ARMOR_SLOTS[i];
    function unreserve(index) {
      grid=grid.map(cell=>cell===index ? null : cell);
    }
    function interact(kind,index,right,draggingAcross=false) {
      if (kind==='grid') {
        const cell=grid[index], reserved=Number.isInteger(cell);
        const target=reserved ? createStack(inv[cell].id,1,inv[cell].durability) : cell;
        if (!cursorStack) {
          if (right) {
            if (!target) return;
            const {taken,remaining}=game.splitStackHalf(target);
            if (reserved) consumeFromSlots(inv,cell);
            cursorOrigin=reserved ? cell : null;
            cursorStack=taken;
            grid[index]=remaining;
          } else grid[index]=reserved ? null : putBack(inv,cell);
        } else {
          const one=game.placeOneFromCursor(cursorStack,target);
          if (one.placed) {
            if (reserved) consumeFromSlots(inv,cell);
            grid[index]=one.target;
            cursorStack=one.cursor;
          } else if (!right && target.id!==cursorStack.id) {
            if (reserved) consumeFromSlots(inv,cell);
            [grid[index],cursorStack]=[cursorStack,target];
          } else return;
        }
      } else {
        const equipment=kind==='armor', slots=equipment ? state.armor : inv;
        if (equipment && !accepts(index,cursorStack)) return;
        const target=slots[index];
        if (!cursorStack) {
          if (!target || draggingAcross) return;
          const {taken,remaining}=right ? game.splitStackHalf(target) : {taken:target,remaining:null};
          cursorStack=taken;
          cursorOrigin=equipment ? null : index;
          slots[index]=remaining;
          if (!equipment) unreserve(index);
        } else {
          const move=right && (!equipment || draggingAcross) ? game.placeOneFromCursor(cursorStack,target) : game.swapOrMergeCursor(cursorStack,target);
          if (!move.placed && !move.changed) return;
          if (!equipment && target && (target.id!==cursorStack.id || target.durability!=null)) unreserve(index);
          cursorStack=move.cursor;
          slots[index]=move.target;
        }
      }
      if (!cursorStack) cursorOrigin=null;
      changed();
      renderPicker();
      return true;
    }
    function draggable(b,kind,index,stack) {
      const key=b.dataset.focusKey;
      b.onclick=event=>{
        positionCursor(event);
        interact(kind,index,false);
      };
      b.addEventListener('mousedown',event=>{
        if (event.button!==2) return;
        event.preventDefault();
        positionCursor(event);
        rightDrag=interact(kind,index,true) ? new Set([key]) : null;
      });
      const visit=event=>{
        if (!rightDrag || !cursorStack || rightDrag.has(key)) return;
        if (event.buttons!=null && !(event.buttons&2)) {rightDrag=null;return;}
        rightDrag.add(key);
        interact(kind,index,true,true);
      };
      hover(b,stack,visit);
      b.draggable=Boolean(stack && !cursorStack);
      b.addEventListener('dragstart',event=>{
        if (!b.draggable) return;
        if (tooltip) tooltip.hidden=true;
        dragPayload={kind,index};
        dragActive=true;
        dragging=b;
        b.dataset.dragging='true';
        event.dataTransfer?.setData('text/plain',JSON.stringify(dragPayload));
      });
      b.addEventListener('dragover',event=>{
        if (!dragPayload) return;
        event.preventDefault();
        if (dropTarget && dropTarget!==b) delete dropTarget.dataset.dropTarget;
        dropTarget=b;
        b.dataset.dropTarget='true';
      });
      b.addEventListener('dragleave',()=>{delete b.dataset.dropTarget;});
      b.addEventListener('dragend',()=>clearDrag());
      b.addEventListener('drop',event=>{
        if (!dragPayload) return;
        event.preventDefault();
        const {kind:origin,index:from}=dragPayload;
        clearDrag(false); // Refresh once after applying the drop.
        if (origin==='armor' || kind==='armor') {
          const src=origin==='armor' ? state.armor : origin==='inv' ? inv : grid;
          const dst=kind==='armor' ? state.armor : kind==='inv' ? inv : grid;
          const incoming=origin==='grid' ? cells[from] : src[from];
          const outgoing=kind==='grid' ? cells[index] : dst[index];
          if ((origin!=='armor' || accepts(from,outgoing)) && (kind!=='armor' || accepts(index,incoming))) {
            if (origin==='grid' && Number.isInteger(src[from])) consumeFromSlots(inv,src[from]);
            if (kind==='grid' && Number.isInteger(dst[index])) consumeFromSlots(inv,dst[index]);
            if (kind==='inv') unreserve(index);
            if (origin==='inv') unreserve(from);
            [src[from],dst[index]]=[outgoing,incoming];
            changed();
          }
        } else if (origin==='inv' && kind==='inv') {
          if (game.moveInventorySlot(inv,from,index,grid).moved) changed();
        } else if (origin==='inv') {
          if ((grid[index]==null || Number.isInteger(grid[index])) && grid.filter(i=>i===from).length<inv[from].count) grid[index]=from;
        } else if (kind==='grid') {
          [grid[from],grid[index]]=[grid[index],grid[from]];
        } else if (Number.isInteger(grid[from])) grid[from]=null;
        else {
          const move=game.swapOrMergeCursor(grid[from],inv[index]);
          unreserve(index);
          grid[from]=move.cursor;
          inv[index]=move.target;
          changed();
        }
        renderPicker();
      });
    }
    inv.forEach((stack,i)=>{
      const b=button(i<9?'belt':'backpack',stack,null,i<9?i+1:null);
      b.setAttribute('aria-current',String(i===cursorOrigin));
      draggable(b,'inv',i,stack);
    });
    state.armor.forEach((stack,i)=>{
      const b=button('armor-slots',stack,null);
      const slot=game.ARMOR_SLOTS[i], label=slot[0].toUpperCase()+slot.slice(1);
      if (!stack) b.textContent=b.title=label;
      b.setAttribute('aria-label',`${label}: ${stack ? b.title : 'Empty'}`);
      draggable(b,'armor',i,stack);
    });
    byId('grid').style.setProperty('--cols',furnace?1:size);
    const cells=grid.map(i=>Number.isInteger(i)?createStack(inv[i].id,1,inv[i].durability):i);
    grid.forEach((idx,k)=>{
      const b=button('grid',cells[k],null);
      if (furnace && idx==null) b.textContent=k?'Fuel':'Input';
      draggable(b,'grid',k,cells[k]);
    });
    const match=furnace?Crafting.smeltOnce(...cells):Crafting.matchGrid(cells,size);
    button('output',match?.result,()=>produce(match.result)).disabled=!match;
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
    releasePicker();
    cachedWorlds=null;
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
    stopMining();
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
    cachedWorlds=null;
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
    if (!picker.hidden) releasePicker();
    clearResetArm();
    clearSeedDiscard();
    saveNow(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    play.disabled = true;
    picker.hidden=death.hidden=true;
    cachedWorlds=null;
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
      world.dirty(chunk.cx,chunk.cz);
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
    if (!resetArmed) return armReset();
    clearResetArm();
    transitioning = true;
    revision++;
    renderStateUI();
    clearTimeout(saveTimer);
    saveTimer = null;
    let cleared = false;
    try { cleared = await storage.clear(state.seed); }
    catch { /* retain the active world */ }
    if (cleared) cachedWorlds=null;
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

  document.addEventListener('pointerlockchange', () => {
    keys.clear();
    stopMining();
    if (state.phase === PHASES.LOST || state.phase===PHASES.DEAD || !picker.hidden) return;
    const active = locked();
    if (!active) cachedWorlds=null;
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
  window.addEventListener('blur', () => { keys.clear(); rightDrag=null; stopMining(); });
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

  function positionCursor(event) {
    if (event?.clientX==null) return;
    cursorIcon.style.left=event.clientX+'px';
    cursorIcon.style.top=event.clientY+'px';
  }
  document.addEventListener('mousemove', event => {
    if (!picker.hidden) return positionCursor(event);
    if (!locked()) return;
    player.yaw += clamp(event.movementX, -200, 200) * 0.0024;
    player.pitch = clamp(player.pitch - clamp(event.movementY, -200, 200) * 0.0024, -1.55, 1.55);
  });

  document.addEventListener('keydown', event => {
    if (event.code==='F5' && state.phase===PHASES.PLAYING) event.preventDefault();
    if (!picker.hidden) {
      if (event.repeat) return;
      if (event.code==='KeyE' || event.code==='Escape') closePicker();
      return;
    }
    if (!locked()) return;
    if (event.code==='F5' || event.code==='KeyV') {
      event.preventDefault();
      if (!event.repeat) player.cycleCameraMode();
      return;
    }
    if (event.code==='KeyE' && !event.repeat) return openPicker();
    if (event.code==='KeyT' && !event.repeat) { weather.cycleWeather(); scheduleSave(); }
    if (event.code==='KeyN' && !event.repeat) { weather.cycleTimeOfDay(); scheduleSave(); }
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
    resetProgress();
  }
  function resetProgress() {
    miningTarget=null;
    if (handState.action==='mine') handState.action='idle';
    handState.minePhase=0;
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
  function markUrgentEdit(x,z) {
    // The one-block AO neighborhood includes the diagonal at chunk corners.
    for (let cx=chunkCoord(x-1); cx<=chunkCoord(x+1); cx++) {
      for (let cz=chunkCoord(z-1); cz<=chunkCoord(z+1); cz++) {
        const chunk=world.chunkAt(cx,cz);
        if (chunk) chunk.urgent=true;
      }
    }
  }

  function mine(dt) {
    const target=player.target(world), bar=byId('mine-progress');
    const duration=game.getMiningTime(target?.blockId,held());
    if (!Number.isFinite(duration)) return resetProgress();
    const {x,y,z,blockId}=target;
    const key=[x,y,z,blockId,state.selected,held()?.id].join();
    if (key!==mineKey) { progress=0; mineKey=key; }
    progress+=dt/duration;
    miningTarget={x,y,z,progress};
    handState.actionTimer=0;
    handState.actionDuration=0;
    handState.action='mine';
    handState.minePhase+=dt*18;
    bar.hidden=false;
    bar.value=progress;
    if (progress<1) return;
    resetProgress();
    if (!world.setBlock(x,y,z,AIR)) return;
    markUrgentEdit(x,z);
    const stack=game.getBlockDrop(blockId,held());
    if (stack) drops.spawn(stack.id,stack.count,x+.5,y+.5,z+.5);
    wear(.02);
  }
  document.addEventListener('mouseup',event=>{
    if (event.button===0) stopMining();
    if (event.button===2) rightDrag=null;
  });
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
        swing('attack',.26);
        player.attackCooldown=cooldown=attack.cooldown;
        player.swingTimer=.26;
        byId('hit').textContent=(attack.critical?'Crit! ':'')+'−'+attack.damage;
        wear(.1);
      } else {
        holding=true;
        if (!Number.isFinite(game.getMiningTime(target?.blockId,held()))) swing('attack',.26);
      }
      return;
    }
    if ([I.CRAFTING_TABLE,I.FURNACE].includes(target?.blockId)) {
      swing('place',.22);
      return openPicker(target.blockId);
    }
    const def=getItemDef(held()?.id);
    if (def?.armor) {
      const i=game.ARMOR_SLOTS.indexOf(def.armor.slot);
      [state.armor[i],state.inventory[state.selected-1]]=[held(),state.armor[i]];
      changed();
    } else if (def?.food && player.eat(def.food)) {
      swing('eat',.35);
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
          markUrgentEdit(x,z);
          swing('place',.22);
          consumeFromSlots(state.inventory,state.selected-1);
          changed();
        }
      }
    }
  });

  function streamChunks() {
    const start = performance.now();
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
          chunkWorkers?.unload(chunk.cx,chunk.cz);
          world.unload(chunk.cx, chunk.cz);
        }
      }
    }
    for (const chunk of world.chunks.values()) {
      if (!chunk.urgent) continue;
      if (chunk.dirty) renderer.rebuild(world,chunk);
      chunk.urgent=false;
    }
    if (chunkWorkers?.isActive()) {
      for (const key of chunkWorkers.pendingGenerate) {
        const [x,z]=key.split(',').map(Number);
        if (Math.max(Math.abs(x-cx),Math.abs(z-cz))>RADIUS) chunkWorkers.unload(x,z);
      }
      chunkWorkers.flushPatches();
      for (const {x,z} of nearby) {
        const chunk=world.chunkAt(x,z);
        if (!chunk) {
          if (chunkWorkers.pendingGenerate.size<2) chunkWorkers.queueGenerate(world,x,z);
        } else if (chunk.dirty && chunkWorkers.pendingMesh.size<3) chunkWorkers.queueMesh(world,chunk);
      }
      return;
    }
    let meshes = 2;
    for (const { x, z } of nearby) {
      if (!world.chunkAt(x, z)) {
        world.load(x, z);
        if (performance.now() - start > 6) return;
        break;
      }
    }
    for (const { x, z } of nearby) {
      const chunk = world.chunkAt(x, z);
      if (chunk?.dirty) {
        renderer.rebuild(world, chunk);
        if (--meshes === 0 || performance.now() - start > 6) break;
      }
    }
  }

  let lastTime = performance.now();
  function frame(now) {
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    if (!renderer.gl.isContextLost()) {
      updateHand(Math.min(dt,.05));
      if (locked() && state.phase===PHASES.PLAYING) {
        const step=Math.min(dt,.05);
        world.tickFluids(step);
        world.tickGravity(step, {
          onFall: (x,y,z) => { markUrgentEdit(x,z); scheduleSave(); },
          onLand: (x,y,z) => { markUrgentEdit(x,z); scheduleSave(); },
          onDrop: (id,x,y,z) => { drops.spawn(id,1,x,y,z); scheduleSave(); }
        });
        weather.update(step);
        weather.advanceDay(step);
        animals.update(player.position,step,player,loot,weather);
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
      const camera=game.computeCamera(world,player,player.cameraMode);
      const eyeLiquid=game.liquidAt(world,player.eye()), cameraLiquid=game.liquidAt(world,camera.eye);
      const cameraLabel=cameraLabels[camera.mode]+' · F5/V';
      if (cameraStatus.textContent!==cameraLabel) cameraStatus.textContent=cameraLabel;
      const timeLabel=weather.getTimeLabel()+' · N';
      if (timeStatus && timeStatus.textContent!==timeLabel) timeStatus.textContent=timeLabel;
      hearts.style.setProperty('--hp',player.hp*5+'%');
      const defense=game.getArmorDefense(state.armor);
      armorMeter.hidden=!defense;
      armorMeter.style.setProperty('--defense',defense*5+'%');
      drumsticks.forEach((icon,i)=>icon.style.opacity=.22+.78*clamp((player.hunger.hunger-i*2)/2,0,1));
      const badge=byId('weather-status'), label=weather.type+' · T';
      if (badge.textContent!==label) badge.textContent=label;
      byId('cooldown').hidden=!player.attackCooldown;
      byId('cooldown').value=1-player.attackCooldown/cooldown;
      byId('hit').hidden=!player.swingTimer;
      bubbles.textContent=eyeLiquid===WATER?'◉'.repeat(Math.ceil(player.air)):'';
      flash.style.opacity=player.flash;
      const first=camera.mode==='first', hand=currentHandState();
      renderer.draw(world,camera.eye,camera.yaw,camera.pitch,locked()?player.target(world):null,cameraLiquid,animals.entities,
        {weather,drops:drops.drops,fallingBlocks:world.fallingBlocks,time:state.playSeconds,mining:miningTarget,hand:first?hand:null,
          playerModel:!first && camera.distance>=.65 ? {position:player.position,yaw:player.yaw,pitch:player.pitch,walkPhase:player.walkPhase,
            walkBob:player.walkBob,flash:player.flash,armor:state.armor,hand} : null});
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
