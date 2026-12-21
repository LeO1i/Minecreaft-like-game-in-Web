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
  const gameKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']);
  const slots = [];
  const byId=id=>document.getElementById(id);
  const picker=byId('picker'), death=byId('death');
  const hearts=byId('hearts'), bubbles=byId('air'), flash=byId('flash');
  hearts.textContent='♥'.repeat(10);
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
    try { result = await storage.save(origin.snapshot(world, player, animals)); }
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
      showStatus(result.reason === 'quota'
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

  function select(id, markChanged = true) {
    selectedBlock.textContent = blocks[state.hotbar[id-1]].name;
    slots.forEach((slot, i) => {
      const b=state.hotbar[i];
      slot.setAttribute('aria-current', String(i + 1 === id));
      slot.setAttribute('aria-label',`${i+1} ${blocks[b].name}`);
      slot.title=blocks[b].name;
      renderer.icon(slot.querySelector('canvas'),b);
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

  function assign(id,slot) {
    state.hotbar[slot-1]=id;
    select(slot);
    scheduleSave();
  }
  function closePicker() {
    picker.hidden=true;
    overlay.hidden=false;
    play.click();
  }
  byId('close-picker').onclick=closePicker;
  for (let id=1;id<blocks.length;id++) {
    const button=document.createElement('button'), icon=document.createElement('canvas');
    icon.width=icon.height=32;
    renderer.icon(icon,id);
    button.className='secondary';
    button.dataset.id=id;
    button.append(icon,blocks[id].name);
    button.onclick=()=>{assign(id,state.selected);closePicker();};
    byId('choices').append(button);
  }
  for (let id = 1; id <= 9; id++) {
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.title = blocks[id].name;
    slot.setAttribute('aria-label', id + ' ' + blocks[id].name);
    const number = document.createElement('span');
    number.textContent = id;
    number.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('canvas');
    icon.width = 32;
    icon.height = 32;
    icon.setAttribute('aria-hidden', 'true');
    renderer.icon(icon, id);
    slot.append(number, icon);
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
    renderer = new Renderer(canvas);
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
  window.addEventListener('blur', () => keys.clear());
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
      const item=document.querySelector('#choices button:hover');
      if (item && /^Digit[1-9]$/.test(event.code)) assign(Number(item.dataset.id),Number(event.code.slice(-1)));
      return;
    }
    if (!locked()) return;
    if (event.code==='KeyE' && !event.repeat) {
      picker.hidden=false;
      crosshair.hidden=true;
      state.setPhase(PHASES.PAUSED);
      document.exitPointerLock();
      return;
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
  document.addEventListener('mousedown', event => {
    if (!locked() || (event.button !== 0 && event.button !== 2)) return;
    event.preventDefault();
    const target = player.target(world);
    if (event.button===0 && animals.attack(player.eye(),game.direction(player.yaw,player.pitch),target?.distance)) {
      scheduleSave(); return;
    }
    if (!target) return;
    let changed = false;
    if (event.button === 0) {
      changed = world.setBlock(target.x, target.y, target.z, AIR);
    } else if (target.nx || target.ny || target.nz) {
      const id=state.hotbar[state.selected-1];
      const offset=blocks[id].solid && blocks[target.blockId].liquid ? 0 : 1;
      const x = target.x + offset*target.nx, y = target.y + offset*target.ny, z = target.z + offset*target.nz;
      const existing = world.getBlock(x, y, z);
      if ((existing === AIR || blocks[existing].liquid)
        && (!blocks[id].solid || !overlapsBlock(player.position, x, y, z))) {
        changed = world.setBlock(x, y, z, id);
      }
    }
    if (changed) scheduleSave();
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
        world.tickFluids(Math.min(dt,.05));
        animals.update(player.position,Math.min(dt,.05));
        player.update(world, keys, dt);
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
      bubbles.textContent=liquid===WATER?'◉'.repeat(Math.ceil(player.air)):'';
      flash.style.opacity=player.flash;
      renderer.draw(world, eye, player.yaw, player.pitch, locked() ? player.target(world) : null, liquid,animals.entities);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
