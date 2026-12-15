(() => {
  const game = window.VoxelCraft;
  const { AIR, WATER, World, Player, Renderer, blocks, chunkCoord, clamp, overlapsBlock } = game;
  const canvas = document.querySelector('#game-canvas');
  const crosshair = document.querySelector('#crosshair');
  const overlay = document.querySelector('#overlay');
  const play = document.querySelector('#play');
  const status = document.querySelector('#status');
  const hotbar = document.querySelector('#hotbar');
  const selectedBlock = document.querySelector('#selected-block');
  const keys = new Set();
  const gameKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']);
  const slots = [];
  const RADIUS = 3;
  let selected = 1;
  let played = false;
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

  const seed = new URLSearchParams(location.search).get('seed') || 'fern-ridge';
  const world = new World(seed);
  const player = new Player(world.spawn());

  function select(id) {
    selected = id;
    selectedBlock.textContent = blocks[id].name;
    slots.forEach((slot, i) => slot.setAttribute('aria-current', String(i + 1 === id)));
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
  select(selected);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    play.disabled = true;
    overlay.hidden = false;
    showStatus('The graphics context was lost. Reload to start again.');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    renderer = new Renderer(canvas);
    for (const chunk of world.chunks.values()) {
      chunk.mesh = null;
      chunk.dirty = true;
    }
    play.disabled = false;
    showStatus('');
  });

  const locked = () => document.pointerLockElement === canvas;
  function lockError() {
    showStatus('Mouse capture was unavailable. Click to try again.');
  }

  play.addEventListener('click', () => {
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

  document.addEventListener('pointerlockchange', () => {
    keys.clear();
    const active = locked();
    if (active) played = true;
    overlay.hidden = active;
    crosshair.hidden = !active;
    play.textContent = played ? 'Resume' : 'Click to play';
    if (!active && played) play.focus();
  });
  document.addEventListener('pointerlockerror', lockError);
  window.addEventListener('blur', () => keys.clear());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) keys.clear();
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
    if (event.deltaY) select((selected - 1 + Math.sign(event.deltaY) + 7) % 7 + 1);
  }, { passive: false });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  document.addEventListener('mousedown', event => {
    if (!locked() || (event.button !== 0 && event.button !== 2)) return;
    event.preventDefault();
    const target = player.target(world);
    if (!target) return;
    if (event.button === 0) {
      world.setBlock(target.x, target.y, target.z, AIR);
    } else if (target.nx || target.ny || target.nz) {
      const x = target.x + target.nx, y = target.y + target.ny, z = target.z + target.nz;
      const existing = world.getBlock(x, y, z);
      if ((existing === AIR || existing === WATER)
        && (!blocks[selected].solid || !overlapsBlock(player.position, x, y, z))) {
        world.setBlock(x, y, z, selected);
      }
    }
  });

  let centerX, centerZ, nearby;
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
      if (locked()) player.update(world, keys, dt);
      streamChunks();
      const eye = player.eye();
      const underwater = world.getBlock(...eye.map(Math.floor)) === WATER;
      renderer.draw(world, eye, player.yaw, player.pitch, locked() ? player.target(world) : null, underwater);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
