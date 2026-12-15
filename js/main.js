(() => {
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

  const storage = new GameStorage();
  const storageAvailable = storage.isAvailable();
  const querySeed = new URLSearchParams(location.search).get('seed');
  const initialSeed = normalizeSeed(querySeed || storage.getLastSeed() || 'fern-ridge');

  let world;
  let player;
  let state;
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
    const contextLost = state.phase === PHASES.LOST;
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
    if (saved && saved.player && spawnPos) {
      player.yaw = saved.player.yaw;
      player.pitch = saved.player.pitch;
    }
    state = new GameState({
      seed: cleanSeed,
      selected: saved ? saved.selected : 1,
      playSeconds: saved ? saved.playSeconds : 0,
      savedAt: saved ? saved.savedAt : null,
      restored: Boolean(saved)
    });
    state.subscribe(renderStateUI);
    seedInput.value = cleanSeed;
    if (storageAvailable) storage.setLastSeed(cleanSeed);
    select(state.selected, false);
    renderStateUI();
    return Boolean(saved);
  }

  function saveNow(announce = false) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!storageAvailable) {
      if (announce) showStatus('Browser storage is unavailable in this environment.');
      return false;
    }
    const result = storage.save(state.snapshot(world, player));
    if (result.ok) {
      state.markSaved(result.savedAt);
      clearSeedDiscard();
      if (announce) showStatus('World saved.');
      return true;
    }
    if (announce) {
      showStatus(result.reason === 'quota'
        ? 'Could not save: browser storage quota exceeded.'
        : 'Could not save world state.');
    }
    return false;
  }

  function scheduleSave() {
    state.markDirty();
    if (!storageAvailable) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveNow(false);
    }, AUTO_SAVE_DEBOUNCE_MS);
  }

  function select(id, markChanged = true) {
    selectedBlock.textContent = blocks[id].name;
    slots.forEach((slot, i) => slot.setAttribute('aria-current', String(i + 1 === id)));
    if (state) {
      if (markChanged && state.selected !== id) {
        state.setSelected(id);
        scheduleSave();
      } else {
        state.selected = id;
      }
    }
  }

  for (let id = 1; id < blocks.length; id++) {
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

  saveButton.addEventListener('click', () => {
    clearResetArm();
    clearSeedDiscard();
    saveNow(true);
  });

  resetButton.addEventListener('click', () => {
    if (state.phase === PHASES.LOST) return;
    clearSeedDiscard();
    if (!resetArmed) {
      resetArmed = true;
      resetButton.textContent = 'Confirm reset?';
      resetArmTimer = setTimeout(clearResetArm, 4000);
      return;
    }
    clearResetArm();
    const cleared = storage.clear(state.seed);
    if (!cleared && storageAvailable) {
      showStatus('Could not clear the saved world from browser storage. The current world is still active.');
      return;
    }
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    disposeLoadedChunks();
    world.resetEdits();
    player = new Player(world.spawn());
    state.playSeconds = 0;
    state.savedAt = null;
    state.restored = false;
    state.dirty = false;
    state.played = false;
    state.phase = PHASES.MENU;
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
    if (state.phase === PHASES.LOST) return;
    clearResetArm();
    const nextSeed = normalizeSeed(seedInput.value);
    const discardConfirmed = pendingDiscardSeed === nextSeed;
    clearSeedDiscard();
    if (nextSeed === state.seed) {
      showStatus('Already using seed "' + nextSeed + '".');
      return;
    }
    if (!discardConfirmed && (state.dirty || state.played) && !saveNow(false)) {
      pendingDiscardSeed = nextSeed;
      loadSeedButton.textContent = 'Discard & load';
      showStatus('Could not save world "' + state.seed + '". Choose Discard & load to switch to "' + nextSeed
        + '" and lose unsaved progress. Edit the seed or press Escape to cancel.');
      return;
    }
    const restored = loadWorld(nextSeed);
    showStatus(restored
      ? 'Loaded saved world "' + nextSeed + '".'
      : 'Started new world "' + nextSeed + '".');
  });

  document.addEventListener('pointerlockchange', () => {
    keys.clear();
    if (state.phase === PHASES.LOST) return;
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
    if (!locked()) return;
    if (gameKeys.has(event.code)) {
      event.preventDefault();
      keys.add(event.code);
    } else if (/^Digit[1-7]$/.test(event.code)) {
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
    if (event.deltaY) select((state.selected - 1 + Math.sign(event.deltaY) + 7) % 7 + 1);
  }, { passive: false });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  document.addEventListener('mousedown', event => {
    if (!locked() || (event.button !== 0 && event.button !== 2)) return;
    event.preventDefault();
    const target = player.target(world);
    if (!target) return;
    let changed = false;
    if (event.button === 0) {
      changed = world.setBlock(target.x, target.y, target.z, AIR);
    } else if (target.nx || target.ny || target.nz) {
      const x = target.x + target.nx, y = target.y + target.ny, z = target.z + target.nz;
      const existing = world.getBlock(x, y, z);
      if ((existing === AIR || existing === WATER)
        && (!blocks[state.selected].solid || !overlapsBlock(player.position, x, y, z))) {
        changed = world.setBlock(x, y, z, state.selected);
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
      if (locked()) {
        player.update(world, keys, dt);
        state.tick(dt);
        autoSaveElapsed += Math.min(dt, 0.05);
        if (autoSaveElapsed >= AUTO_SAVE_INTERVAL_S) {
          autoSaveElapsed = 0;
          saveNow(false);
        }
      }
      streamChunks();
      const eye = player.eye();
      const underwater = world.getBlock(...eye.map(Math.floor)) === WATER;
      renderer.draw(world, eye, player.yaw, player.pitch, locked() ? player.target(world) : null, underwater);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
