(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, HEIGHT, blocks } = game;
  const MAX_INDEX = SIZE * HEIGHT * SIZE;
  const MAX_HORIZONTAL_POSITION = 1e6;
  const VERSION = 1;
  const WORLD_PREFIX = 'voxelcraft.world.v1:';
  const LAST_SEED_KEY = 'voxelcraft.lastSeed.v1';
  const PHASES = Object.freeze({
    MENU: 'menu',
    PLAYING: 'playing',
    PAUSED: 'paused',
    LOST: 'lost'
  });

  function normalizeSeed(seed) {
    const clean = String(seed ?? '').trim();
    return clean || 'fern-ridge';
  }

  function storageKey(seed) {
    return WORLD_PREFIX + normalizeSeed(seed);
  }

  function getBackend(customBackend) {
    if (customBackend !== undefined) return customBackend;
    try {
      return window.localStorage || null;
    } catch {
      return null;
    }
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isValidPlayerPosition(pos) {
    return Array.isArray(pos) && pos.length === 3 && pos.every(isFiniteNumber)
      && Math.abs(pos[0]) <= MAX_HORIZONTAL_POSITION
      && pos[1] >= 0 && pos[1] <= HEIGHT + 16
      && Math.abs(pos[2]) <= MAX_HORIZONTAL_POSITION;
  }

  function sanitizeEdits(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    for (const [chunkKey, pairs] of Object.entries(raw)) {
      if (!/^-?\d+,-?\d+$/.test(chunkKey) || !Array.isArray(pairs)) continue;
      const validPairs = [];
      for (const entry of pairs) {
        if (!Array.isArray(entry) || entry.length !== 2) continue;
        const [idx, blockId] = entry;
        if (Number.isInteger(idx) && idx >= 0 && idx < MAX_INDEX
          && Number.isInteger(blockId) && blockId >= 0 && blockId < blocks.length) {
          validPairs.push([idx, blockId]);
        }
      }
      if (validPairs.length) clean[chunkKey] = validPairs;
    }
    return clean;
  }

  function sanitizeSnapshot(raw, expectedSeed) {
    if (!raw || typeof raw !== 'object' || raw.version !== VERSION) return null;
    const seed = normalizeSeed(raw.seed === undefined ? expectedSeed : raw.seed);
    if (expectedSeed !== undefined && seed !== normalizeSeed(expectedSeed)) return null;
    const selected = Number.isInteger(raw.selected) && raw.selected >= 1 && raw.selected < blocks.length
      ? raw.selected
      : 1;
    let player = null;
    if (raw.player && typeof raw.player === 'object') {
      const pos = raw.player.position;
      if (isValidPlayerPosition(pos)
        && isFiniteNumber(raw.player.yaw) && isFiniteNumber(raw.player.pitch)) {
        player = {
          position: [pos[0], pos[1], pos[2]],
          yaw: raw.player.yaw,
          pitch: Math.max(-1.55, Math.min(1.55, raw.player.pitch))
        };
      }
    }
    const savedAt = isFiniteNumber(raw.savedAt) && raw.savedAt > 0 ? raw.savedAt : Date.now();
    const playSeconds = isFiniteNumber(raw.playSeconds) && raw.playSeconds >= 0 ? raw.playSeconds : 0;
    return {
      version: VERSION,
      seed,
      savedAt,
      playSeconds,
      selected,
      player,
      edits: sanitizeEdits(raw.edits)
    };
  }

  class GameStorage {
    constructor(backend) {
      this.backend = getBackend(backend);
    }

    isAvailable() {
      if (!this.backend) return false;
      try {
        const probe = '__voxelcraft_probe__';
        this.backend.setItem(probe, '1');
        this.backend.removeItem(probe);
        return true;
      } catch {
        return false;
      }
    }

    getLastSeed() {
      if (!this.backend) return null;
      try {
        const seed = this.backend.getItem(LAST_SEED_KEY);
        return seed ? normalizeSeed(seed) : null;
      } catch {
        return null;
      }
    }

    setLastSeed(seed) {
      if (!this.backend) return false;
      try {
        this.backend.setItem(LAST_SEED_KEY, normalizeSeed(seed));
        return true;
      } catch {
        return false;
      }
    }

    save(snapshot) {
      if (!this.backend) return { ok: false, reason: 'unavailable' };
      const clean = sanitizeSnapshot({ ...snapshot, version: VERSION }, snapshot?.seed);
      if (!clean) return { ok: false, reason: 'invalid' };
      try {
        this.backend.setItem(storageKey(clean.seed), JSON.stringify(clean));
        this.backend.setItem(LAST_SEED_KEY, clean.seed);
        return { ok: true, savedAt: clean.savedAt };
      } catch (error) {
        const quota = error && (error.name === 'QuotaExceededError' || error.code === 22);
        return { ok: false, reason: quota ? 'quota' : 'error', error };
      }
    }

    load(seed) {
      if (!this.backend) return null;
      try {
        const raw = this.backend.getItem(storageKey(seed));
        if (!raw) return null;
        return sanitizeSnapshot(JSON.parse(raw), normalizeSeed(seed));
      } catch {
        return null;
      }
    }

    clear(seed) {
      if (!this.backend) return false;
      try {
        this.backend.removeItem(storageKey(seed));
        return true;
      } catch {
        return false;
      }
    }
  }

  class GameState {
    constructor({ seed, selected = 1, playSeconds = 0, savedAt = null, restored = false } = {}) {
      this.phase = PHASES.MENU;
      this.seed = normalizeSeed(seed);
      this.selected = selected;
      this.playSeconds = playSeconds;
      this.savedAt = savedAt;
      this.restored = restored;
      this.dirty = false;
      this.played = false;
      this.listeners = new Set();
    }

    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    emit() {
      for (const listener of this.listeners) listener(this);
    }

    setPhase(phase) {
      if (this.phase === phase) return;
      this.phase = phase;
      if (phase === PHASES.PLAYING) this.played = true;
      this.emit();
    }

    setSelected(id) {
      if (this.selected === id) return;
      this.selected = id;
      this.dirty = true;
      this.emit();
    }

    markDirty() {
      if (this.dirty) return;
      this.dirty = true;
      this.emit();
    }

    markSaved(savedAt) {
      this.savedAt = savedAt;
      this.dirty = false;
      this.emit();
    }

    tick(dt) {
      if (this.phase === PHASES.PLAYING && dt > 0 && dt < 1) {
        this.playSeconds += dt;
      }
    }

    snapshot(world, player) {
      return {
        version: VERSION,
        seed: this.seed,
        savedAt: Date.now(),
        playSeconds: Math.round(this.playSeconds * 10) / 10,
        selected: this.selected,
        player: {
          position: [...player.position],
          yaw: player.yaw,
          pitch: player.pitch
        },
        edits: world.exportEdits()
      };
    }
  }

  Object.assign(game, {
    STORAGE_VERSION: VERSION,
    PHASES,
    normalizeSeed,
    isValidPlayerPosition,
    GameStorage,
    GameState
  });
})();
