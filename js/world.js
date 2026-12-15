(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, chunkCoord, localCoord } = game;
  const HEIGHT = 48;
  const WATER_LEVEL = 17;
  const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, WOOD = 4, LEAVES = 5, SAND = 6, WATER = 7;
  const blocks = [
    { name: 'Air', solid: false },
    { name: 'Grass', solid: true, top: 0, side: 1, bottom: 2 },
    { name: 'Dirt', solid: true, top: 2, side: 2, bottom: 2 },
    { name: 'Stone', solid: true, top: 3, side: 3, bottom: 3 },
    { name: 'Wood', solid: true, top: 5, side: 4, bottom: 5 },
    { name: 'Leaves', solid: true, top: 6, side: 6, bottom: 6 },
    { name: 'Sand', solid: true, top: 7, side: 7, bottom: 7 },
    { name: 'Water', solid: false, top: 8, side: 8, bottom: 8 }
  ];

  function hashSeed(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return hash >>> 0;
  }

  function sample(x, z, seed) {
    let hash = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca6b) ^ seed;
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
  }

  function noise(x, z, seed) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const tx = fx * fx * (3 - 2 * fx), tz = fz * fz * (3 - 2 * fz);
    const mix = (a, b, t) => a + (b - a) * t;
    return mix(
      mix(sample(ix, iz, seed), sample(ix + 1, iz, seed), tx),
      mix(sample(ix, iz + 1, seed), sample(ix + 1, iz + 1, seed), tx),
      tz
    );
  }

  const index = (x, y, z) => (y * SIZE + z) * SIZE + x;
  const key = (x, z) => x + ',' + z;

  class World {
    constructor(seed) {
      this.seedText = String(seed);
      this.seed = hashSeed(this.seedText);
      this.chunks = new Map();
      this.edits = new Map();
    }

    terrain(x, z) {
      return Math.floor(8 + 20 * noise(x / 46, z / 46, this.seed)
        + 5 * noise(x / 13, z / 13, this.seed ^ 937));
    }

    chunkAt(cx, cz) {
      return this.chunks.get(key(cx, cz));
    }

    dirty(cx, cz) {
      const chunk = this.chunkAt(cx, cz);
      if (chunk) chunk.dirty = true;
    }

    dirtyNeighbors(cx, cz) {
      this.dirty(cx - 1, cz);
      this.dirty(cx + 1, cz);
      this.dirty(cx, cz - 1);
      this.dirty(cx, cz + 1);
    }

    load(cx, cz) {
      const existing = this.chunkAt(cx, cz);
      if (existing) return existing;
      const chunk = { cx, cz, data: this.generateChunkData(cx, cz), dirty: true, mesh: null };
      this.chunks.set(key(cx, cz), chunk);
      this.dirtyNeighbors(cx, cz);
      return chunk;
    }

    generateChunkData(cx, cz) {
      const data = new Uint8Array(SIZE * HEIGHT * SIZE);
      const startX = cx * SIZE, startZ = cz * SIZE;
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const height = this.terrain(startX + x, startZ + z);
          const shore = height <= WATER_LEVEL + 1;
          for (let y = 0; y <= Math.max(height, WATER_LEVEL); y++) {
            let block = STONE;
            if (y > height) block = WATER;
            else if (y === height) block = shore ? SAND : GRASS;
            else if (y >= height - 3) block = shore ? SAND : DIRT;
            data[index(x, y, z)] = block;
          }
        }
      }
      const trunks = [];
      const writeTreeBlock = (x, y, z, block) => {
        if (x < 0 || z < 0 || x >= SIZE || z >= SIZE) return;
        const i = index(x, y, z);
        if (data[i] === AIR || (block === WOOD && data[i] === LEAVES)) data[i] = block;
      };
      // Include trees rooted up to two blocks outside the chunk.
      for (let z = -2; z < SIZE + 2; z++) {
        for (let x = -2; x < SIZE + 2; x++) {
          const wx = startX + x, wz = startZ + z;
          if (sample(wx, wz, this.seed ^ 1619) > 0.012) continue;
          const y = this.terrain(wx, wz);
          if (y <= WATER_LEVEL + 1) continue;
          const crown = y + 4 + Math.floor(sample(wx, wz, this.seed ^ 23) * 2);
          trunks.push([x, y, z, crown]);
          for (let dy = -1; dy <= 1; dy++) {
            const radius = dy === 1 ? 1 : 2;
            for (let dz = -radius; dz <= radius; dz++) {
              for (let dx = -radius; dx <= radius; dx++) {
                if (Math.abs(dx) + Math.abs(dz) <= radius + 1) {
                  writeTreeBlock(x + dx, crown + dy, z + dz, LEAVES);
                }
              }
            }
          }
        }
      }
      for (const [x, y, z, crown] of trunks) {
        for (let ty = y + 1; ty <= crown; ty++) writeTreeBlock(x, ty, z, WOOD);
      }
      for (const [i, block] of this.edits.get(key(cx, cz)) || []) data[i] = block;
      return data;
    }

    unload(cx, cz) {
      this.chunks.delete(key(cx, cz));
      this.dirtyNeighbors(cx, cz);
    }

    getBlock(x, y, z) {
      if (y < 0 || y >= HEIGHT) return AIR;
      const chunk = this.chunkAt(chunkCoord(x), chunkCoord(z));
      return chunk ? chunk.data[index(localCoord(x), y, localCoord(z))] : AIR;
    }

    setBlock(x, y, z, block) {
      if (y <= 0 || y >= HEIGHT || !blocks[block]) return false;
      const cx = chunkCoord(x), cz = chunkCoord(z);
      const chunk = this.load(cx, cz);
      const lx = localCoord(x), lz = localCoord(z);
      const i = index(lx, y, lz);
      if (chunk.data[i] === block) return false;
      chunk.data[i] = block;
      let edits = this.edits.get(key(cx, cz));
      if (!edits) this.edits.set(key(cx, cz), edits = new Map());
      edits.set(i, block);
      chunk.dirty = true;
      if (lx === 0) this.dirty(cx - 1, cz);
      if (lx === SIZE - 1) this.dirty(cx + 1, cz);
      if (lz === 0) this.dirty(cx, cz - 1);
      if (lz === SIZE - 1) this.dirty(cx, cz + 1);
      return true;
    }

    isSolid(x, y, z) {
      if (y < 0) return true;
      if (y >= HEIGHT) return false;
      // Keep the player inside generated terrain while streaming catches up.
      if (!this.chunkAt(chunkCoord(x), chunkCoord(z))) return true;
      return blocks[this.getBlock(x, y, z)].solid;
    }

    exportEdits() {
      const result = {};
      for (const [chunkKey, chunkEdits] of this.edits.entries()) {
        if (!chunkEdits.size) continue;
        result[chunkKey] = Array.from(chunkEdits.entries());
      }
      return result;
    }

    importEdits(serialized) {
      const affected = new Set(this.edits.keys());
      this.edits.clear();
      const maxIndex = SIZE * HEIGHT * SIZE;
      let count = 0;
      const entries = serialized && typeof serialized === 'object' ? Object.entries(serialized) : [];
      for (const [chunkKey, pairs] of entries) {
        if (!/^-?\d+,-?\d+$/.test(chunkKey) || !Array.isArray(pairs)) continue;
        const chunkEdits = new Map();
        for (const pair of pairs) {
          if (!Array.isArray(pair) || pair.length !== 2) continue;
          const [i, block] = pair;
          if (!Number.isInteger(i) || i < 0 || i >= maxIndex || !blocks[block]) continue;
          chunkEdits.set(i, block);
          count++;
        }
        if (!chunkEdits.size) continue;
        this.edits.set(chunkKey, chunkEdits);
        affected.add(chunkKey);
      }
      for (const chunkKey of affected) {
        const chunk = this.chunks.get(chunkKey);
        if (!chunk) continue;
        chunk.data = this.generateChunkData(chunk.cx, chunk.cz);
        chunk.dirty = true;
        this.dirtyNeighbors(chunk.cx, chunk.cz);
      }
      return count;
    }

    editCount() {
      let total = 0;
      for (const chunkEdits of this.edits.values()) total += chunkEdits.size;
      return total;
    }

    resetEdits() {
      this.edits.clear();
      this.chunks.clear();
    }

    spawn() {
      for (let radius = 0; radius <= 32; radius++) {
        for (let z = -radius; z <= radius; z++) {
          for (let x = -radius; x <= radius; x++) {
            if (Math.max(Math.abs(x), Math.abs(z)) !== radius) continue;
            const y = this.terrain(x, z) + 1;
            if (y <= WATER_LEVEL) continue;
            this.load(chunkCoord(x), chunkCoord(z));
            if (this.getBlock(x, y, z) === AIR && this.getBlock(x, y + 1, z) === AIR) {
              return [x + 0.5, y + 0.001, z + 0.5];
            }
          }
        }
      }
      this.load(0, 0);
      this.setBlock(0, WATER_LEVEL, 0, SAND);
      this.setBlock(0, WATER_LEVEL + 1, 0, AIR);
      this.setBlock(0, WATER_LEVEL + 2, 0, AIR);
      return [0.5, WATER_LEVEL + 1.001, 0.5];
    }
  }

  Object.assign(game, { HEIGHT, WATER_LEVEL, AIR, WATER, blocks, World });
})();
