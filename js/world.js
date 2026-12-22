(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, chunkCoord, localCoord } = game;
  const HEIGHT = 112;
  const WATER_LEVEL = 36;
  const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, WOOD = 4, LEAVES = 5, SAND = 6, WATER = 7;
  const blocks = [
    { name: 'Air', solid: false },
    { name: 'Grass', solid: true, top: 0, side: 1, bottom: 2 },
    { name: 'Dirt', solid: true, top: 2, side: 2, bottom: 2 },
    { name: 'Stone', solid: true, top: 3, side: 3, bottom: 3 },
    { name: 'Wood', solid: true, top: 5, side: 4, bottom: 5 },
    { name: 'Leaves', solid: true, top: 6, side: 6, bottom: 6 },
    { name: 'Sand', solid: true, top: 7, side: 7, bottom: 7 },
    { name: 'Water', solid: false, top: 8, side: 8, bottom: 8, liquid: 'water', maxLevel: 7, translucent: true }
  ];
  const LAVA = 8, COBBLESTONE = 9, BEDROCK = 13, OBSIDIAN = 18, FALLING_FLUID = 8;
  for (const name of ['Lava','Cobblestone','Planks','Bricks','Glass','Bedrock','Coal Ore','Iron Ore',
    'Gold Ore','Diamond Ore','Obsidian','Gravel','Snow','Glowstone']) {
    const tile = blocks.length + 1;
    blocks.push({ name, solid: true, top: tile, side: tile, bottom: tile });
  }
  blocks.push(
    { name:'Crafting Table', solid:true, top:23, side:24, bottom:11 },
    { name:'Furnace', solid:true, top:26, side:27, bottom:26 }
  );
  ['Copper','Lapis','Redstone','Emerald'].forEach((ore,i)=>{
    const tile=29+i;
    blocks.push({name:ore+' Ore',solid:true,top:tile,side:tile,bottom:tile});
  });
  blocks.forEach((b,i) => game[b.name.toUpperCase().replace(/ /g, '_')] = i);
  Object.assign(blocks[LAVA], { solid:false, liquid:'lava', maxLevel:3, emissive:true });
  blocks[game.GLASS].translucent = blocks[game.GLOWSTONE].emissive = blocks[BEDROCK].unbreakable = true;
  const sides = [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]];
  const around = [...sides,[0,1,0],[0,-1,0],[0,0,0]];
  const validLevel = (id,l) => l === 0 || (Number.isInteger(l) && !!blocks[id]?.liquid &&
    (l === FALLING_FLUID || (l > 0 && l <= blocks[id].maxLevel)));
  Object.assign(game, { FALLING_FLUID, validLevel, DEFAULT_HOTBAR: Object.freeze([1,2,3,9,10,4,12,7,8]) });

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

  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const blend = (v, low, high) => smooth(Math.max(0, Math.min(1, (v-low)/(high-low))));
  const names = { plains:'Plains', forest:'Forest', desert:'Desert', snowy_peaks:'Snowy Peaks', taiga:'Taiga', swamp:'Swamp' };
  const treeChance = { plains:.005, forest:.055, desert:0, snowy_peaks:0, taiga:.035, swamp:.018 };

  function noise(x, z, seed) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const tx = smooth(fx), tz = smooth(fz);
    return mix(
      mix(sample(ix, iz, seed), sample(ix + 1, iz, seed), tx),
      mix(sample(ix, iz + 1, seed), sample(ix + 1, iz + 1, seed), tx),
      tz
    );
  }

  // Interpolate horizontal value-noise slices, reusing them up each column.
  function caveColumn(x, z, seed) {
    const slice = i => noise(x/16, z/16, seed ^ Math.imul(i, 0x27d4eb2d));
    let layer = -1, lower, upper = slice(0);
    return y => {
      const t = y/9;
      if (Math.floor(t) !== layer) {
        layer = Math.floor(t);
        lower = upper;
        upper = slice(layer+1);
      }
      return mix(lower, upper, smooth(t-layer));
    };
  }

  const index = (x, y, z) => (y * SIZE + z) * SIZE + x;
  const key = (x, z) => x + ',' + z;

  class World {
    constructor(seed) {
      this.seedText = String(seed);
      this.seed = hashSeed(this.seedText);
      this.chunks = new Map();
      this.edits = new Map();
      this.queues = [WATER,LAVA].map(id => ({id, period:id === WATER ? .2 : .65, elapsed:0, cells:new Map()}));
    }

    biomeAt(x, z) {
      const temperature = noise(x/112 + .5, z/112 + .5, this.seed ^ 3833);
      const moisture = noise(x/92, z/92, this.seed ^ 6271);
      const id = temperature < .23 ? 'snowy_peaks' : temperature < .38 ? 'taiga'
        : moisture > .74 ? 'swamp' : moisture > .55 ? 'forest'
        : temperature > .61 && moisture < .44 ? 'desert' : 'plains';
      return { id, name:names[id], temperature, moisture };
    }

    terrain(x, z, biome = this.biomeAt(x,z)) {
      const { temperature:t, moisture:m } = biome;
      const hills = noise(x/46, z/46, this.seed);
      const detail = noise(x/13, z/13, this.seed ^ 937);
      // Blend the same climate fields used for classification across each boundary.
      let h = 31 + 10*hills + 3*detail;
      h = mix(h, 37 + 10*hills + 6*detail, blend(t,.60,.72)*(1-blend(m,.4,.48)));
      h = mix(h, 36 + 14*hills + 4*detail, blend(m,.48,.62));
      h = mix(h, 42 + 16*hills + 6*detail, 1-blend(t,.30,.46));
      h = mix(h, WATER_LEVEL - 2 + 2*hills + 3*detail, blend(m,.63,.79)*blend(t,.30,.42));
      h = mix(h, 60 + 29*hills + 11*detail, 1-blend(t,.12,.34));
      return Math.floor(h);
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
      const chunk = { cx, cz, data: this.generateChunkData(cx, cz), fluid:new Uint8Array(SIZE*HEIGHT*SIZE), dirty: true, mesh: null };
      this.chunks.set(key(cx, cz), chunk);
      this.restoreFluid(chunk);
      this.dirtyNeighbors(cx, cz);
      return chunk;
    }

    restoreFluid({cx,cz,fluid}) {
      fluid.fill(0);
      // Wake exposed natural springs, including those across a newly loaded seam.
      const data = this.chunkAt(cx,cz).data;
      for (let i=data.indexOf(LAVA); i!==-1; i=data.indexOf(LAVA,i+1)) {
        const x=cx*SIZE+i%SIZE, y=Math.floor(i/(SIZE*SIZE)), z=cz*SIZE+Math.floor(i/SIZE)%SIZE;
        if (around.some(([dx,dy,dz]) => {
          const neighbor=this.getBlock(x+dx,y+dy,z+dz);
          return neighbor===WATER || (neighbor===AIR && !this.isSolid(x+dx,y+dy,z+dz));
        })) this.wake(x,y,z);
      }
      for (const [dx,,dz] of sides) {
        if (!this.chunkAt(cx+dx,cz+dz)) continue;
        for (let t=0;t<SIZE;t++) for (let y=1;y<HEIGHT;y++) {
          const x=cx*SIZE+(dx ? (dx>0?SIZE:-1) : t);
          const z=cz*SIZE+(dz ? (dz>0?SIZE:-1) : t);
          if (this.getBlock(x,y,z)===LAVA && [AIR,WATER].includes(this.getBlock(x-dx,y,z-dz))) this.wake(x,y,z);
        }
      }
      for (const [i,[,level]] of this.edits.get(key(cx,cz)) || []) {
        fluid[i] = level;
        this.wake(cx*SIZE+i%SIZE, Math.floor(i/(SIZE*SIZE)), cz*SIZE+Math.floor(i/SIZE)%SIZE);
      }
      // Resume flows that stopped at the streaming boundary.
      for (const [dx,,dz] of sides) {
        const neighbor = this.edits.get(key(cx+dx,cz+dz));
        for (const [i] of neighbor || []) {
          const x=i%SIZE, z=Math.floor(i/SIZE)%SIZE;
          if ((dx && x === (dx>0?0:SIZE-1)) || (dz && z === (dz>0?0:SIZE-1)))
            this.wake((cx+dx)*SIZE+x,Math.floor(i/(SIZE*SIZE)),(cz+dz)*SIZE+z);
        }
      }
    }

    generateChunkData(cx, cz) {
      const data = new Uint8Array(SIZE * HEIGHT * SIZE);
      const startX = cx * SIZE, startZ = cz * SIZE;
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const wx=startX+x, wz=startZ+z, biome=this.biomeAt(wx,wz);
          const height = this.terrain(wx,wz,biome);
          const pool = sample(Math.floor(wx/3),Math.floor(wz/3),this.seed^782);
          const peak = biome.id === 'snowy_peaks';
          const swamp = biome.id === 'swamp';
          const sandy = biome.id === 'desert' || (!swamp && height <= WATER_LEVEL + 1);
          const snow = peak ? height >= 67 : biome.id === 'taiga' && height >= 57;
          const surface = snow ? game.SNOW : peak ? STONE : sandy ? SAND
            : swamp && (height < WATER_LEVEL || pool < .35) ? (pool < .13 ? game.GRAVEL : DIRT) : GRASS;
          const cave = caveColumn(wx,wz,this.seed ^ 1201);
          const tunnel = caveColumn(wx,wz,this.seed ^ 3989);
          for (let y = 0; y <= Math.max(height, WATER_LEVEL); y++) {
            let block = STONE;
            if (y > height) block = WATER;
            else if (!y) block = BEDROCK;
            else if (y === height) block = surface;
            else if (y >= height - 3) block = sandy ? SAND : peak ? STONE : DIRT;
            else {
              // Keep four intact layers under the seabed. Intersect two narrow
              // noise bands for tunnels and open out high values into caverns.
              const a = cave(y), b = tunnel(y);
              const r = sample(Math.floor(wx/2),Math.floor(wz/2),this.seed ^ Math.imul(Math.floor(y/2),9473));
              if (pool>.96 && y===3+Math.floor((pool-.96)*200)) block=LAVA;
              else if (a>.81 || (a-.5)**2 + (b-.5)**2 < .0064) block=AIR;
              else if (r<.012 && y<=20) block=game.DIAMOND_ORE;
              else if (r<.035 && y<=34) block=game.GOLD_ORE;
              else if (r<.08 && y<=54) block=game.IRON_ORE;
              else if (r<.15 && y<=72) block=game.COAL_ORE;
              else if (r<.207 && y<=72) block=game.COPPER_ORE;
              else if (r<.226 && y<=54) block=game.LAPIS_ORE;
              else if (r<.257 && y<=34) block=game.REDSTONE_ORE;
              else if (r<.261 && y<=20) block=game.EMERALD_ORE;
              else if (r>.95) block=game.GRAVEL;
            }
            data[index(x, y, z)] = block;
          }
        }
      }
      // Grow short, irregular horizontal branches into stone only. Staying on the
      // core's level preserves the depth limits, including next to lava pockets.
      const branches=[];
      for (let y=1;y<=72;y++) for (let z=0;z<SIZE;z+=2) for (let x=0;x<SIZE;x+=2) {
        const ore=data[index(x,y,z)];
        if (!(ore>=game.COAL_ORE && ore<=game.DIAMOND_ORE || ore>=game.COPPER_ORE && ore<=game.REDSTONE_ORE)) continue;
        const r=sample(startX+x,startZ+z,this.seed^Math.imul(y,571));
        const [dx,,dz]=sides[Math.floor(r*4)];
        let px=x+(dx>0?1:0), pz=z+(dz>0?1:0);
        if (data[index(px,y,pz)]!==ore) continue;
        const length=1+Math.floor(r*12)%3;
        for (let n=0;n<length;n++) {
          px+=dx; pz+=dz;
          if (px<0 || pz<0 || px>=SIZE || pz>=SIZE) break;
          const i=index(px,y,pz);
          if (data[i]!==STONE) break;
          branches.push(i,ore);
        }
      }
      // Apply together so a branch never seeds another branch in the same pass.
      for (let i=0;i<branches.length;i+=2) data[branches[i]]=branches[i+1];
      const trunks = [];
      const writeTreeBlock = (x, y, z, block) => {
        if (x < 0 || z < 0 || x >= SIZE || z >= SIZE) return;
        const i = index(x, y, z);
        if (data[i] === AIR || (block === WOOD && data[i] === LEAVES)) data[i] = block;
      };
      // Include neighboring roots out to the widest swamp canopy.
      for (let z = -3; z < SIZE + 3; z++) {
        for (let x = -3; x < SIZE + 3; x++) {
          const wx = startX + x, wz = startZ + z;
          const roll = sample(wx, wz, this.seed ^ 1619);
          if (roll >= treeChance.forest) continue;
          const biome = this.biomeAt(wx,wz);
          if (roll >= treeChance[biome.id]) continue;
          const y = this.terrain(wx, wz, biome);
          const pine = biome.id === 'taiga', swamp = biome.id === 'swamp';
          if (y < (swamp ? WATER_LEVEL : WATER_LEVEL + 2)) continue;
          const crown = y + (pine ? 7 : 4) + Math.floor(sample(wx, wz, this.seed ^ 23) * 2);
          trunks.push([x, y, z, crown]);
          for (let dy = pine ? -4 : -1; dy <= 1; dy++) {
            const radius = pine ? Math.floor((1-dy)/2) : (swamp ? 3 : 2) - (dy === 1 ? 1 : 0);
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
      for (const [i, [block]] of this.edits.get(key(cx, cz)) || []) data[i] = block;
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

    getFluidLevel(x,y,z) {
      return this.chunkAt(chunkCoord(x),chunkCoord(z))?.fluid[index(localCoord(x),y,localCoord(z))] || 0;
    }

    fluidHeight(x,y,z) {
      const id=this.getBlock(x,y,z), l=this.getFluidLevel(x,y,z);
      return l===8 || this.getBlock(x,y+1,z)===id ? 1 : .94-.8*l/blocks[id].maxLevel;
    }

    wake(x,y,z) {
      for (const [dx,dy,dz] of around) {
        const p=[x+dx,y+dy,z+dz];
        if (p[1]<=0 || p[1]>=HEIGHT) continue;
        for (const q of this.queues) q.cells.set(p.join(','),p);
      }
    }

    // Pull from neighbors using a single generation, so each tick advances one cell.
    flow(id,x,y,z) {
      const here=this.getBlock(x,y,z), above=this.getBlock(x,y+1,z), below=this.getBlock(x,y-1,z);
      if (this.isSolid(x,y,z)) return;
      const level=this.getFluidLevel(x,y,z);
      if (here===WATER && above===LAVA) return [STONE];
      let best=Infinity, sources=0;
      for (const [dx,,dz] of sides) {
        const a=x+dx,b=z+dz,n=this.getBlock(a,y,b);
        // A supported falling column spreads sideways into the water cell.
        // For other contact the water cools the lava cell itself.
        if (here===LAVA && n===WATER && !(level===8 && this.isSolid(x,y-1,z)))
          return [level ? COBBLESTONE : OBSIDIAN];
        if (n!==id) continue;
        const l=this.getFluidLevel(a,y,b);
        if (here===WATER && id===LAVA && l===8 && this.isSolid(a,y-1,b)) return [COBBLESTONE];
        if (!l) sources++;
        if (this.isSolid(a,y-1,b) || (!l && this.getBlock(a,y-1,b)===id))
          best=Math.min(best,l===8?1:l+1);
      }
      if (here===LAVA && above===WATER) return [level ? COBBLESTONE : OBSIDIAN];
      if (here && here!==id) return;
      if (here===id && !level) return;
      if (id===WATER && sources>=2 && (this.isSolid(x,y-1,z)||below===WATER)) return [WATER];
      if (above===id) return [id,8];
      if (best<=blocks[id].maxLevel) return [id,best];
      if (here===id) return [AIR];
    }

    tickFluids(dt) {
      if (!this.queues[0].cells.size && !this.queues[1].cells.size) return;
      // Interleave clocks, including reactions scheduled during a long frame.
      while (dt>0) {
        const active=this.queues.filter(q=>q.cells.size);
        if (!active.length) return;
        const step=Math.min(dt,...active.map(q=>q.period-q.elapsed));
        dt-=step;
        for (const q of active) {
          q.elapsed+=step;
          if (q.elapsed+1e-9<q.period) continue;
          q.elapsed=0;
          const writes=[];
          for (const p of q.cells.values()) {
            const next=this.flow(q.id,...p);
            if (next) writes.push([...p,...next]);
          }
          q.cells.clear();
          for (const write of writes) this.setBlock(...write);
        }
      }
    }

    setBlock(x, y, z, block, level=0) {
      if (!validLevel(block,level)) return false;
      if (y <= 0 || y >= HEIGHT || !blocks[block]) return false;
      const cx = chunkCoord(x), cz = chunkCoord(z);
      const chunk = this.load(cx, cz);
      const lx = localCoord(x), lz = localCoord(z);
      const i = index(lx, y, lz);
      if (blocks[chunk.data[i]].unbreakable || (chunk.data[i] === block && chunk.fluid[i]===level)) return false;
      chunk.fluid[i]=level;
      chunk.data[i] = block;
      let edits = this.edits.get(key(cx, cz));
      if (!edits) this.edits.set(key(cx, cz), edits = new Map());
      edits.set(i, [block,level]);
      this.wake(x,y,z);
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
        result[chunkKey] = Array.from(chunkEdits, ([i,[b,l]]) => l ? [i,b,l] : [i,b]);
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
          if (!Array.isArray(pair) || ![2,3].includes(pair.length)) continue;
          const [i, block, level=0] = pair;
          if (!Number.isInteger(i) || i < SIZE*SIZE || i >= maxIndex || !Number.isInteger(block) || !blocks[block] || !validLevel(block,level)) continue;
          chunkEdits.set(i, [block,level]);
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
        this.restoreFluid(chunk);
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
      for (const q of this.queues) q.cells.clear();
    }

    spawn() {
      for (let radius = 0; radius <= 32; radius++) {
        for (let z = -radius; z <= radius; z++) {
          for (let x = -radius; x <= radius; x++) {
            if (Math.max(Math.abs(x), Math.abs(z)) !== radius) continue;
            const y = this.terrain(x, z) + 1;
            if (y <= WATER_LEVEL) continue;
            this.load(chunkCoord(x), chunkCoord(z));
            if (this.isSolid(x,y-1,z) && this.getBlock(x, y, z) === AIR && this.getBlock(x, y + 1, z) === AIR) {
              return [x + 0.5, y + 0.001, z + 0.5];
            }
          }
        }
      }
      // In open water make a dry pad, skipping columns built up to the ceiling.
      for (let x = 0; ; x++) {
        this.load(chunkCoord(x), 0);
        let floor = HEIGHT - 1;
        while (floor > WATER_LEVEL && this.getBlock(x,floor,0) === AIR) floor--;
        if (floor + 2 >= HEIGHT) continue;
        if (!this.isSolid(x,floor,0)) this.setBlock(x,floor,0,SAND);
        return [x + .5, floor + 1.001, .5];
      }
    }
  }

  Object.assign(game, { HEIGHT, WATER_LEVEL, AIR, WATER, blocks, World });
})();
