(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, chunkCoord, localCoord } = game;
  const MIN_Y = -64, MAX_Y = 319, HEIGHT = MAX_Y - MIN_Y + 1;
  const WATER_LEVEL = 62, LIGHT_RADIUS = 7;
  const GRAVITY_DELAY = .08, FALLING_GRAVITY = 20, FALLING_MAX_SPEED = 32, MAX_FALLING_BLOCKS = 256;
  const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, WOOD = 4, LEAVES = 5, SAND = 6, WATER = 7;
  /** @type {BlockDef[]} */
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
  blocks.push({name:'Torch',solid:false,emissive:true,torch:true,top:33,side:33,bottom:33});
  blocks.push({name:'Chest',solid:true,top:34,side:35,bottom:34},
    {name:'Bed',solid:true,bed:true,top:37,side:38,bottom:11});
  game.BED_HEIGHT=.5625;
  ['Netherrack','Nether Bricks','Soul Sand','Nether Portal','End Stone','Purpur Block','End Portal Frame',
    'End Portal','End Crystal','Dragon Egg'].forEach((name,i)=>{
    const tile=[39,40,41,42,43,44,45,47,48,49][i];
    blocks.push({name,solid:true,top:tile,side:tile,bottom:tile});
  });
  blocks.forEach((b,i) => game[b.name.toUpperCase().replace(/ /g, '_')] = i);
  Object.assign(blocks[game.END_PORTAL_FRAME],{side:46,bottom:43});
  for (const portal of ['nether','end']) {
    Object.assign(blocks[game[portal.toUpperCase()+'_PORTAL']],{solid:false,translucent:true,emissive:true,portal});
  }
  blocks[game.END_CRYSTAL].emissive=blocks[game.DRAGON_EGG].emissive=true;
  game.dimensionNames={overworld:'Overworld',nether:'Nether',end:'The End'};
  blocks[SAND].gravity = blocks[game.GRAVEL].gravity = true;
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

  const index = (x, y, z) => ((y - MIN_Y) * SIZE + z) * SIZE + x;
  const indexY = i => MIN_Y + (i >> 8);
  const key = (x, z) => x + ',' + z;

  // Interpolate between horizontal value-noise planes, reusing each plane for eight layers.
  const cavePlane=(x,k,z,seed)=>noise(x/12,z/12,seed^Math.imul(k,0x27d4eb2d)^0x51ac);
  const caveTop=h=>Math.min(h-3,WATER_LEVEL-3);
  function caveAir(a,b,t) {
    return a+(b-a)*t*t*(3-2*t)<.25;
  }
  function lavaLevel(pool) {
    return pool>.96 ? -59+Math.floor((pool-.96)*150) : null;
  }
  // Use the same interpolant for ore exposure without generating the adjacent chunk.
  function caveAt(x,y,z,h,seed) {
    if (y<MIN_Y+6 || y>caveTop(h) || y>=h-3) return false;
    const k=Math.floor(y/8);
    return caveAir(cavePlane(x,k,z,seed),cavePlane(x,k+1,z,seed),y/8-k) &&
      y!==lavaLevel(sample(Math.floor(x/3),Math.floor(z/3),seed^782));
  }
  function carveColumn(data,i,x,z,height,seed) {
    const low=MIN_Y+6, high=caveTop(height);
    let k=Math.floor(low/8), a=cavePlane(x,k,z,seed);
    for (;k*8<=high;k++) {
      const b=cavePlane(x,k+1,z,seed);
      if (a<.25 || b<.25) {
        for (let y=Math.max(low,k*8);y<=Math.min(high,k*8+7);y++) {
          const at=i+(y-MIN_Y)*SIZE*SIZE;
          if (data[at]===STONE && caveAir(a,b,y/8-k)) data[at]=AIR;
        }
      }
      a=b;
    }
  }

  const sampleUniformY = (rng,lo,hi) => lo + Math.floor(rng() * (hi-lo+1));
  const sampleTriangularY = (rng,lo,hi) => lo + Math.floor((rng()+rng())*.5*(hi-lo+1));
  const distribution = (block,dist,minY,maxY,count,size,discardAir,options) =>
    ({block,dist,minY,maxY,count,size,discardAir,...options});
  const ORE_DISTRIBUTIONS = [
    distribution(game.COAL_ORE,'uniform',136,319,30,17,0),
    distribution(game.COAL_ORE,'triangle',0,192,20,17,.5),
    distribution(game.IRON_ORE,'triangle',80,384,90,9,0),
    distribution(game.IRON_ORE,'triangle',-24,56,10,9,0),
    distribution(game.IRON_ORE,'uniform',-64,72,10,4,0),
    distribution(game.COPPER_ORE,'triangle',-16,112,16,10,0),
    distribution(game.GOLD_ORE,'triangle',-64,32,4,9,.5),
    distribution(game.GOLD_ORE,'uniform',-64,-48,1,9,.5,{chance:.5}),
    distribution(game.REDSTONE_ORE,'uniform',-64,15,4,8,0),
    distribution(game.REDSTONE_ORE,'triangle',-96,-32,8,8,0),
    distribution(game.DIAMOND_ORE,'triangle',-144,16,7,4,.5),
    distribution(game.DIAMOND_ORE,'triangle',-144,16,4,8,1),
    distribution(game.DIAMOND_ORE,'triangle',-144,16,1,12,.7,{chance:1/9}),
    distribution(game.LAPIS_ORE,'triangle',-32,32,2,7,0),
    distribution(game.LAPIS_ORE,'uniform',-64,64,4,7,1),
    distribution(game.EMERALD_ORE,'triangle',-16,480,36,2,0,{minTerrainHeight:82}),
    distribution(game.GRAVEL,'uniform',-64,319,14,33,0)
  ];

  function mulberry32(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ seed >>> 15, seed | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function mixSeed(seed,x,z,n) {
    let h=seed ^ Math.imul(x,0x9e3779b1) ^ Math.imul(z,0x85ebca77) ^ Math.imul(n,0xc2b2ae3d);
    h=Math.imul(h ^ (h>>>16),0x85ebca6b);
    h=Math.imul(h ^ (h>>>13),0xc2b2ae35);
    return h ^ (h>>>16);
  }

  function highestLayer(data) {
    const words=new Uint32Array(data.buffer,data.byteOffset,data.length/4);
    for (let i=words.length-1;i>=0;i--) {
      if (words[i]) return Math.floor(i*4/(SIZE*SIZE));
    }
    return -1;
  }

  function generateOres(world,data,cx,cz,highest) {
    const left=cx*SIZE, top=cz*SIZE, right=left+SIZE, bottom=top+SIZE;
    function exposed(x,y,z) {
      for (let i=0;i<6;i++) {
        const [dx,dy,dz]=around[i], a=x+dx,b=y+dy,c=z+dz;
        if (a<left || a>=right || c<top || c>=bottom) {
          const h=world.terrain(a,c);
          if (b>Math.max(WATER_LEVEL,h) || caveAt(a,b,c,h,world.seed)) return true;
        } else if (b>MAX_Y || data[index(a-left,b,c-top)]===AIR) return true;
      }
      return false;
    }
    for (const [n,d] of ORE_DISTRIBUTIONS.entries()) {
      const low=Math.max(MIN_Y+1,d.minY), high=Math.min(highest,MAX_Y,d.maxY);
      if (low>high || highest<d.minTerrainHeight) continue;
      const height=d.dist==='triangle'?sampleTriangularY:sampleUniformY;
      const span=d.size/8, reach=Math.ceil(span+d.size/16+1);
      for (let a=cx-1;a<=cx+1;a++) for (let b=cz-1;b<=cz+1;b++) {
        const rng=mulberry32(mixSeed(world.seed,a,b,n));
        for (let attempt=0;attempt<d.count;attempt++) {
          if (d.chance && rng()>=d.chance) continue;
          const ox=a*SIZE+Math.floor(rng()*SIZE), oz=b*SIZE+Math.floor(rng()*SIZE);
          const oy=height(rng,d.minY,d.maxY);
          // Consume the same origin stream even when only one chunk intersects the vein.
          const seed=rng()*4294967296;
          if (ox<left-reach || ox>=right+reach || oz<top-reach || oz>=bottom+reach ||
              oy<low-reach || oy>high+reach) continue;
          const random=mulberry32(seed);
          function place(x,y,z) {
            if (x<left || x>=right || z<top || z>=bottom || y<low || y>high) return;
            const i=index(x-left,y,z-top);
            if (data[i]!==STONE || (d.minTerrainHeight && world.terrain(x,z)<d.minTerrainHeight)) return;
            // Overlapping ellipsoids must share one exposure roll per voxel.
            if (d.discardAir && exposed(x,y,z) && sample(x,z,seed^Math.imul(y,9473))<d.discardAir) return;
            data[i]=d.block;
          }
          if (d.size<=3) {
            place(ox,oy,oz);
            const count=1+Math.floor(random()*d.size);
            for (let i=1;i<count;i++) {
              const [dx,dy,dz]=around[Math.floor(random()*6)];
              place(ox+dx,oy+dy,oz+dz);
            }
            continue;
          }
          const angle=random()*Math.PI, dx=Math.sin(angle)*span, dz=Math.cos(angle)*span;
          const y0=oy+Math.floor(random()*3)-2, y1=oy+Math.floor(random()*3)-2;
          for (let i=0;i<d.size;i++) {
            const t=i/d.size, x=ox+dx*(1-2*t), z=oz+dz*(1-2*t), y=y0+(y1-y0)*t;
            const r=((Math.sin(Math.PI*t)+1)*random()*d.size/16+1)*.5;
            for (let vx=Math.max(left,Math.floor(x-r));vx<right && vx<=x+r;vx++)
              for (let vz=Math.max(top,Math.floor(z-r));vz<bottom && vz<=z+r;vz++) {
                const remaining=r*r-(vx+.5-x)**2-(vz+.5-z)**2;
                if (remaining<=0) continue;
                for (let vy=Math.floor(y-r);vy<=y+r;vy++)
                  if ((vy+.5-y)**2<remaining) place(vx,vy,vz);
              }
          }
        }
      }
    }
  }

  // Evaluate structures in world coordinates so a chunk never depends on generation order.
  function fortress(x,z) {
    const a=Math.abs(x-128*Math.round(x/128)), b=Math.abs(z-128*Math.round(z/128));
    const chamber=a<=6 && b<=6;
    return {a,b,chamber,inside:chamber || (Math.min(a,b)<=2 && Math.max(a,b)<=36)};
  }

  function netherColumn(x,z,seed,fill) {
    const floor=Math.floor(14+31*noise(x/20,z/20,seed)+4*noise(x/6,z/6,seed^23));
    const roof=Math.floor(76+35*noise(x/16,z/16,seed^593));
    fill(0,4,BEDROCK);
    fill(5,floor,game.NETHERRACK);
    fill(floor+1,31,LAVA);
    if (floor>=31 && floor<=35 && noise(x/5,z/5,seed^731)>.48) fill(floor-1,floor,game.SOUL_SAND);
    fill(roof,122,game.NETHERRACK);
    fill(123,127,BEDROCK);
    const glow=noise(x/4,z/4,seed^863);
    if (glow>.81) fill(roof-1-Math.floor((glow-.81)*22),roof-1,game.GLOWSTONE);

    const {a,b,chamber,inside}=fortress(x,z);
    if (!inside) return;
    const across=Math.min(a,b), along=Math.max(a,b), brick=game.NETHER_BRICKS;
    fill(51,52,brick);
    if (chamber) {
      if (across>=5) fill(floor+1,58,brick);
      if (along===6 && across>=3) fill(53,58,brick);
      if (along===6 && across===2) fill(57,58,brick);
      fill(58,59,brick);
      if (along===4 && across===4) fill(56,57,game.GLOWSTONE);
    } else {
      if (along%12<=2 && across<=1) fill(floor+1,50,brick);
      if (across===2) {
        fill(53,along%4<2?54:53,brick);
        if (along%12===0) fill(55,55,game.GLOWSTONE);
      }
    }
  }

  const END_ISLAND_RADIUS=64, END_SPAWN_Z=50, END_CITY_X=130;
  const END_TOWERS=Array.from({length:10},(_,i)=>[Math.round(36*Math.cos(i*Math.PI/5)),Math.round(36*Math.sin(i*Math.PI/5))]);
  const endTowerCap=(x,z,seed)=>76+Math.floor(sample(x,z,seed)*16);
  Object.assign(game,{END_ISLAND_RADIUS,END_SPAWN_Z,END_CITY_X,END_TOWERS,endTowerCap});
  function endColumn(x,z,seed,fill) {
    const r=Math.hypot(x,z), outer=Math.hypot(x-END_CITY_X,z);
    const relief=noise(x/6,z/6,seed);
    if (r<=END_ISLAND_RADIUS+relief*3) {
      const top=r<=5 ? 61 : 60+Math.floor(4*relief);
      fill(46+Math.floor(14*(r/(END_ISLAND_RADIUS+3))**2),top,game.END_STONE);
      if (r<=3.5) fill(61,r>2.5?62:61,BEDROCK);
      if (!r) fill(62,65,BEDROCK);
      if (Math.abs(x)<=2 && Math.abs(z-END_SPAWN_Z)<=2) fill(64,64,OBSIDIAN);
      for (const [tx,tz] of END_TOWERS) {
        if ((x-tx)**2+(z-tz)**2>6) continue;
        const cap=endTowerCap(tx,tz,seed);
        fill(59,cap-1,OBSIDIAN);
        if (x===tx && z===tz) {
          fill(cap,cap,BEDROCK);
          fill(cap+1,cap+1,game.END_CRYSTAL);
        }
      }
    } else if (outer<=20+relief*2) {
      fill(52+Math.floor(9*(outer/22)**2),61,game.END_STONE);
      const a=Math.abs(x-END_CITY_X), b=Math.abs(z), edge=Math.max(a,b), purpur=game.PURPUR_BLOCK;
      if (edge>8) return;
      for (let y=62;y<=92;y+=6) {
        if (edge<=(y===92?8:6)) fill(y,y,purpur);
        if (y===92) {
          if (edge===8) fill(93,93,a===b?game.GLOWSTONE:purpur);
        } else if (edge===6 && !(y===62 && a<=1)) {
          fill(y+1,y+1,purpur);
          fill(y+5,y+5,purpur);
          if (Math.min(a,b)>=3) fill(y+2,y+4,purpur);
          if (a===b) fill(y+4,y+4,game.GLOWSTONE);
        }
      }
      // Alternate stair flights so each landing connects to the next floor.
      for (let floor=0;floor<5;floor++) {
        const direction=floor%2?-1:1,base=62+floor*6;
        if (x!==END_CITY_X+2*direction || b>2) continue;
        const step=3+z*direction;
        fill(base+step,base+step,purpur);
        if (step>=4) fill(base+6,base+6,AIR);
      }
    }
  }

  class World {
    constructor(seed,dimension='overworld') {
      this.dimension=dimension==='nether'||dimension==='end' ? dimension : 'overworld';
      this.seedText = String(seed);
      this.seed = hashSeed(this.seedText);
      /** @type {Map<string, ChunkData>} */
      this.chunks = new Map();
      /** @type {((cx:number, cz:number, index:number, block:number, level:number)=>void)|null} */
      this.onChunkMutated = null;
      this.edits = new Map();
      this.gravityQueue = new Map();
      this.fallingBlocks = [];
      this.nextFallingId = 1;
      this.queues = [WATER,LAVA].map(id => ({id, period:id === WATER ? .2 : .65, elapsed:0, cells:new Map()}));
    }

    climate(x,z) {
      const relief=noise(x/62,z/62,this.seed^389);
      const moisture=noise(x/96,z/96,this.seed^7919);
      const biome=relief>.61 ? 'mountains' : moisture<.36 ? 'desert' : moisture>.57 ? 'forest' : 'plains';
      return {relief,moisture,biome};
    }

    biomeAt(x,z) {
      if (this.dimension==='end') return 'the_end';
      if (this.dimension==='nether') return fortress(x,z).inside ? 'nether_fortress' : 'nether_wastes';
      return this.climate(x,z).biome;
    }

    terrain(x, z, {relief,moisture,biome}=this.climate(x,z)) {
      const base=44+39*noise(x/70,z/70,this.seed);
      const hills=9*noise(x/23,z/23,this.seed^937)+3*noise(x/9,z/9,this.seed^23);
      const ridge=Math.max(0,(relief-.53)/.47);
      const land=base+hills+103*ridge*ridge;
      if (biome!=='desert') return Math.floor(land);
      // Fade dunes into the surrounding elevation at both biome boundaries.
      const dry=Math.min(1,(.36-moisture)*6,(.61-relief)*10);
      return Math.floor(land+dry*(65+hills*.65-land));
    }

    chunkAt(cx, cz) {
      return this.chunks.get(key(cx, cz));
    }

    dirty(cx, cz) {
      const chunk = this.chunkAt(cx, cz);
      if (chunk) { chunk.dirty=true; chunk.meshRev++; }
    }

    dirtyNeighbors(cx, cz) {
      for (let x=-1;x<=1;x++) for (let z=-1;z<=1;z++) if (x || z) this.dirty(cx+x,cz+z);
    }

    /** @param {number} cx @param {number} cz @returns {ChunkData} */
    load(cx, cz) {
      const existing = this.chunkAt(cx, cz);
      if (existing) return existing;
      return this.attachChunk(cx,cz,this.generateChunkData(cx,cz));
    }

    /** @param {Uint8Array} data Generated block IDs. @returns {ChunkData} */
    attachChunk(cx,cz,data) {
      for (const [i,[block]] of this.edits.get(key(cx,cz)) || []) data[i]=block;
      const chunk={cx,cz,data,fluid:new Uint8Array(data.length),dirty:true,meshRev:0,mesh:null,maxY:highestLayer(data)};
      this.chunks.set(key(cx, cz), chunk);
      this.dirty(cx,cz);
      this.restoreFluid(chunk);
      this.dirtyNeighbors(cx, cz);
      return chunk;
    }

    restoreFluid({cx,cz,fluid}) {
      fluid.fill(0);
      // Wake exposed natural springs, including those across a newly loaded seam.
      const data = this.chunkAt(cx,cz).data;
      // The Nether sea is level and enclosed. Edits and seams wake it below.
      for (let i=this.dimension==='nether'?-1:data.indexOf(LAVA); i!==-1; i=data.indexOf(LAVA,i+1)) {
        const x=cx*SIZE+i%SIZE, y=indexY(i), z=cz*SIZE+Math.floor(i/SIZE)%SIZE;
        if (around.some(([dx,dy,dz]) => {
          const neighbor=this.getBlock(x+dx,y+dy,z+dz);
          return neighbor===WATER || (neighbor===AIR && !this.isSolid(x+dx,y+dy,z+dz));
        })) this.wake(x,y,z);
      }
      for (const [dx,,dz] of sides) {
        const neighbor=this.chunkAt(cx+dx,cz+dz);
        if (!neighbor) continue;
        for (let t=0;t<SIZE;t++) {
          const x=cx*SIZE+(dx ? (dx>0?SIZE:-1) : t);
          const z=cz*SIZE+(dz ? (dz>0?SIZE:-1) : t);
          const column=index(localCoord(x),MIN_Y,localCoord(z));
          for (let y=MIN_Y+1;y<=MAX_Y;y++) {
            if (neighbor.data[column+(y-MIN_Y)*SIZE*SIZE]!==LAVA) continue;
            const adjacent=this.getBlock(x-dx,y,z-dz);
            if (adjacent===AIR || adjacent===WATER) this.wake(x,y,z);
          }
        }
      }
      for (const [i,[,level]] of this.edits.get(key(cx,cz)) || []) {
        fluid[i] = level;
        this.wake(cx*SIZE+i%SIZE, indexY(i), cz*SIZE+Math.floor(i/SIZE)%SIZE);
      }
      // Resume flows that stopped at the streaming boundary.
      for (const [dx,,dz] of sides) {
        const neighbor = this.edits.get(key(cx+dx,cz+dz));
        for (const [i] of neighbor || []) {
          const x=i%SIZE, z=Math.floor(i/SIZE)%SIZE;
          if ((dx && x === (dx>0?0:SIZE-1)) || (dz && z === (dz>0?0:SIZE-1)))
            this.wake((cx+dx)*SIZE+x,indexY(i),(cz+dz)*SIZE+z);
        }
      }
    }

    generateChunkData(cx, cz) {
      const data = new Uint8Array(SIZE * HEIGHT * SIZE);
      const startX = cx * SIZE, startZ = cz * SIZE;
      if (this.dimension!=='overworld') {
        const column=this.dimension==='nether' ? netherColumn : endColumn;
        for (let x=0;x<SIZE;x++) for (let z=0;z<SIZE;z++) {
          column(startX+x,startZ+z,this.seed,(bottom,top,id)=>{
            for (let y=bottom;y<=top;y++) data[index(x,y,z)]=id;
          });
        }
        for (const [i,[block]] of this.edits.get(key(cx,cz)) || []) data[i]=block;
        return data;
      }
      let highest=MIN_Y;
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const wx=startX+x, wz=startZ+z, climate=this.climate(wx,wz);
          const height=this.terrain(wx,wz,climate), biome=climate.biome;
          const pool = sample(Math.floor(wx/3),Math.floor(wz/3),this.seed^782);
          const sandy=biome==='desert' || height<=WATER_LEVEL+1;
          const rocky=biome==='mountains' && height>=82;
          highest=Math.max(highest,height);
          const lavaY=lavaLevel(pool);
          for (let y = MIN_Y; y <= Math.max(height, WATER_LEVEL); y++) {
            let block = STONE;
            if (y > height) block = WATER;
            else if (y<MIN_Y+5 && sample(wx,wz,this.seed^Math.imul(y,3571))<1-(y-MIN_Y)/5) block=BEDROCK;
            else if (y === height) {
              if (sandy) block=SAND;
              else if (!rocky) block=GRASS;
              else if (height>=88 && pool<.008) block=LAVA;
              else if (height>=92) block=game.SNOW;
            }
            else if (y >= height - 3) block = sandy ? SAND : rocky ? STONE : DIRT;
            else if (y===lavaY) block=LAVA;
            data[index(x, y, z)] = block;
          }
          carveColumn(data,z*SIZE+x,wx,wz,height,this.seed);
        }
      }
      generateOres(this,data,cx,cz,highest);
      const trunks = [];
      const writeTreeBlock = (x, y, z, block) => {
        if (y<MIN_Y || y>MAX_Y) return;
        if (x < 0 || z < 0 || x >= SIZE || z >= SIZE) return;
        const i = index(x, y, z);
        if (data[i] === AIR || (block === WOOD && data[i] === LEAVES)) data[i] = block;
      };
      // Include trees rooted up to two blocks outside the chunk.
      for (let z = -2; z < SIZE + 2; z++) {
        for (let x = -2; x < SIZE + 2; x++) {
          const wx = startX + x, wz = startZ + z;
          const roll=sample(wx,wz,this.seed^1619);
          if (roll>=.032) continue;
          const biome=this.biomeAt(wx,wz);
          if (biome==='desert' || biome==='mountains' || (biome==='plains' && roll>=.008)) continue;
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
      for (const [i, [block]] of this.edits.get(key(cx, cz)) || []) data[i] = block;
      return data;
    }

    unload(cx, cz) {
      this.chunks.delete(key(cx, cz));
      for (const [k,cell] of this.gravityQueue) {
        if (chunkCoord(cell.x)===cx && chunkCoord(cell.z)===cz) this.gravityQueue.delete(k);
      }
      this.dirtyNeighbors(cx, cz);
    }

    getBlock(x, y, z) {
      if (y < MIN_Y || y > MAX_Y) return AIR;
      const chunk = this.chunkAt(chunkCoord(x), chunkCoord(z));
      return chunk ? chunk.data[index(localCoord(x), y, localCoord(z))] : AIR;
    }

    getFluidLevel(x,y,z) {
      if (y < MIN_Y || y > MAX_Y) return 0;
      return this.chunkAt(chunkCoord(x),chunkCoord(z))?.fluid[index(localCoord(x),y,localCoord(z))] || 0;
    }

    fluidHeight(x,y,z) {
      const id=this.getBlock(x,y,z), l=this.getFluidLevel(x,y,z);
      return l===8 || this.getBlock(x,y+1,z)===id ? 1 : .94-.8*l/blocks[id].maxLevel;
    }

    wake(x,y,z) {
      for (const [dx,dy,dz] of around) {
        const p=[x+dx,y+dy,z+dz];
        if (p[1]<=MIN_Y || p[1]>MAX_Y) continue;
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
          for (const [x,y,z,id,level] of writes) this.setBlock(x,y,z,id,level);
        }
      }
    }

    scheduleGravity(x, y, z) {
      if (y<=MIN_Y || y>MAX_Y) return;
      const k=`${x},${y},${z}`;
      if (!this.gravityQueue.has(k)) this.gravityQueue.set(k,{x,y,z,timer:GRAVITY_DELAY});
    }

    canFallInto(x, y, z) {
      if (y<=MIN_Y || !this.chunkAt(chunkCoord(x),chunkCoord(z))) return false;
      return !blocks[this.getBlock(x,y,z)]?.solid;
    }

    tickGravity(dt, callbacks={}) {
      if (!Number.isFinite(dt) || dt<=0) return;
      // Check support before removing any voxels so even newly built pillars cascade in order.
      const ready=[];
      for (const [k,cell] of this.gravityQueue) {
        cell.timer-=dt;
        if (cell.timer>1e-9) continue;
        this.gravityQueue.delete(k);
        const {x,y,z}=cell;
        if (!this.chunkAt(chunkCoord(x),chunkCoord(z))) continue;
        const blockId=this.getBlock(x,y,z);
        if (!blocks[blockId]?.gravity || !this.canFallInto(x,y-1,z)) continue;
        ready.push({x,y,z,blockId});
      }
      for (const {x,y,z,blockId} of ready) {
        if (this.fallingBlocks.length>=MAX_FALLING_BLOCKS) {
          this.scheduleGravity(x,y,z);
          continue;
        }
        this.setBlock(x,y,z,AIR);
        this.fallingBlocks.push({id:this.nextFallingId++,blockId,x,y,z,vy:0,age:0});
        callbacks.onFall?.(x,y,z,blockId);
      }

      const steps=Math.max(1,Math.ceil(dt*60)), stepDt=dt/steps;
      for (let i=this.fallingBlocks.length-1;i>=0;i--) {
        const fb=this.fallingBlocks[i], {x,z,blockId}=fb;
        if (!this.chunkAt(chunkCoord(x),chunkCoord(z))) continue;
        for (let s=0;s<steps;s++) {
          fb.age+=stepDt;
          fb.vy=Math.max(-FALLING_MAX_SPEED,fb.vy-FALLING_GRAVITY*stepDt);
          const nextY=fb.y+fb.vy*stepDt, belowY=Math.floor(nextY);
          if (belowY<MIN_Y || this.isSolid(x,belowY,z)) {
            const landY=belowY+1;
            const y=this.isSolid(x,landY,z) ? landY+1 : landY;
            if (y<=MAX_Y && !this.isSolid(x,y,z) && this.setBlock(x,y,z,blockId)) {
              callbacks.onLand?.(x,y,z,blockId);
            } else {
              callbacks.onDrop?.(blockId,x+.5,Math.min(MAX_Y,landY)+.5,z+.5);
            }
            this.fallingBlocks.splice(i,1);
            break;
          }
          fb.y=nextY;
          if (fb.age>30) {
            callbacks.onDrop?.(blockId,x+.5,Math.max(MIN_Y+1,fb.y)+.5,z+.5);
            this.fallingBlocks.splice(i,1);
            break;
          }
        }
      }
    }

    /** @param {number} x @param {number} y @param {number} z @param {number} block @param {number} level */
    setBlock(x, y, z, block, level=0) {
      if (!validLevel(block,level)) return false;
      if (y <= MIN_Y || y > MAX_Y || !blocks[block]) return false;
      const cx = chunkCoord(x), cz = chunkCoord(z);
      const chunk = this.load(cx, cz);
      const lx = localCoord(x), lz = localCoord(z);
      const i = index(lx, y, lz);
      if (blocks[chunk.data[i]].unbreakable || (chunk.data[i] === block && chunk.fluid[i]===level)) return false;
      const lightChanged=!!blocks[chunk.data[i]].emissive!==!!blocks[block].emissive;
      chunk.fluid[i]=level;
      chunk.data[i] = block;
      if (block!==AIR) chunk.maxY=Math.max(chunk.maxY,y-MIN_Y);
      let edits = this.edits.get(key(cx, cz));
      if (!edits) this.edits.set(key(cx, cz), edits = new Map());
      edits.set(i, [block,level]);
      if (blocks[block].gravity) this.scheduleGravity(x,y,z);
      if (!blocks[block].solid) this.scheduleGravity(x,y+1,z);
      this.wake(x,y,z);
      this.dirty(cx,cz);
      this.onChunkMutated?.(cx,cz,i,block,level);
      // Face visibility and AO need one neighboring cell; light extends beyond that border.
      const reach=lightChanged ? LIGHT_RADIUS+1 : 1;
      for (let a=chunkCoord(x-reach);a<=chunkCoord(x+reach);a++) {
        for (let b=chunkCoord(z-reach);b<=chunkCoord(z+reach);b++) {
          if (a!==cx || b!==cz) this.dirty(a,b);
        }
      }
      return true;
    }

    isSolid(x, y, z) {
      if (y < MIN_Y) return false;
      if (y > MAX_Y) return false;
      // Keep the player inside generated terrain while streaming catches up.
      if (!this.chunkAt(chunkCoord(x), chunkCoord(z))) return true;
      return blocks[this.getBlock(x, y, z)].solid;
    }

    exportEdits() {
      const result = {};
      // Settle bottom-up in private edit maps, including paused blocks in streamed-out chunks.
      const edits=new Map(this.edits), terrain=new Map();
      for (const {x,y,z,blockId} of [...this.fallingBlocks].sort((a,b)=>a.y-b.y)) {
        const cx=chunkCoord(x), cz=chunkCoord(z), k=key(cx,cz);
        if (!terrain.has(k)) {
          terrain.set(k,this.chunkAt(cx,cz)?.data ?? this.generateChunkData(cx,cz));
          edits.set(k,new Map(this.edits.get(k)));
        }
        const data=terrain.get(k), changes=edits.get(k);
        const at=h=>index(localCoord(x),h,localCoord(z));
        const solid=i=>blocks[changes.get(i)?.[0] ?? data[i]]?.solid;
        let h=Math.floor(y);
        while (h>MIN_Y && !solid(at(h))) h--;
        do { h++; } while (h<=MAX_Y && solid(at(h)));
        if (h<=MAX_Y) changes.set(at(h),[blockId,0]);
      }
      for (const [chunkKey, chunkEdits] of edits) {
        if (!chunkEdits.size) continue;
        result[chunkKey] = Array.from(chunkEdits, ([i,[b,l]]) => l ? [i,b,l] : [i,b]);
      }
      return result;
    }

    importEdits(serialized,restoreCreative=false) {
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
          const minIndex=restoreCreative && block===AIR ? 0 : SIZE*SIZE;
          if (!Number.isInteger(i) || i < minIndex || i >= maxIndex || !Number.isInteger(block) || !blocks[block] || !validLevel(block,level)) continue;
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
        chunk.maxY=highestLayer(chunk.data);
        this.restoreFluid(chunk);
        this.dirty(chunk.cx,chunk.cz);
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
      this.gravityQueue.clear();
      this.fallingBlocks.length=0;
      this.nextFallingId=1;
      this.edits.clear();
      this.chunks.clear();
      for (const q of this.queues) q.cells.clear();
    }

    lightNetherPortal({x,y,z},urgent=(x,z)=>{}) {
      // Enumerate only rectangles with the clicked block on their perimeter (corners optional, as in Minecraft).
      for (const [dx,dz] of [[1,0],[0,1]]) {
        const at=(u,v)=>this.getBlock(x+u*dx,y+v,z+u*dz);
        for (let w=3;w<=12;w++) for (let h=4;h<=12;h++) {
          for (let left=-w;left<=0;left++) for (let base=-h;base<=0;base++) {
            if (left && left!==-w && base && base!==-h) continue;
            if (y+base<=MIN_Y || y+base+h>MAX_Y) continue;
            let valid=true;
            for (let i=0;i<=w && valid;i++) for (let j=0;j<=h;j++) {
              const onX=!i || i===w, onY=!j || j===h;
              if (onX && onY) continue;
              const edge=onX || onY;
              if (at(left+i,base+j)!==(edge?OBSIDIAN:AIR)) {valid=false; break;}
            }
            if (!valid) continue;
            for (let i=1;i<w;i++) for (let j=1;j<h;j++) {
              const a=x+(left+i)*dx,b=z+(left+i)*dz;
              this.setBlock(a,y+base+j,b,game.NETHER_PORTAL);
              urgent(a,b);
            }
            return true;
          }
        }
      }
      return false;
    }

    lightEndPortal({x,y,z,nx,nz},urgent=(x,z)=>{}) {
      if (this.getBlock(x,y,z)!==game.END_PORTAL_FRAME) return false;
      if (sides.some(([dx,,dz])=>this.getBlock(x+dx,y,z+dz)===game.END_PORTAL)) return false;
      // Prefer the interior of a ring; a single frame uses its clicked side.
      let best=null, score=-1;
      for (const [dx,,dz] of sides) for (const offset of [0,1,-1]) {
        const a=x+dx*2+dz*offset,b=z+dz*2+dx*offset;
        let frames=0,clear=true;
        for (let i=-2;i<=2;i++) for (let j=-2;j<=2;j++) {
          const id=this.getBlock(a+i,y,b+j);
          if (Math.max(Math.abs(i),Math.abs(j))===2) frames+=Number(id===game.END_PORTAL_FRAME);
          else if (id!==AIR) clear=false;
        }
        const rank=frames*4+Number(nx===dx && nz===dz)*2-Number(!!offset);
        if (clear && rank>score) {best=[a,b]; score=rank;}
      }
      if (!best) return false;
      for (let i=-1;i<=1;i++) for (let j=-1;j<=1;j++) {
        const a=best[0]+i,b=best[1]+j;
        this.setBlock(a,y,b,game.END_PORTAL);
        urgent(a,b);
      }
      return true;
    }

    portalArrival(px,pz) {
      if (this.dimension==='end') return this.spawn();
      const x=Math.floor(px),z=Math.floor(pz);
      // Portals are edits, including in chunks not streamed in yet.
      let closest=null, distance=16;
      for (let cx=chunkCoord(x-16);cx<=chunkCoord(x+16);cx++) for (let cz=chunkCoord(z-16);cz<=chunkCoord(z+16);cz++) {
        for (const [i,[id]] of this.edits.get(key(cx,cz)) || []) {
          if (id!==game.NETHER_PORTAL) continue;
          const a=cx*SIZE+i%SIZE,b=cz*SIZE+Math.floor(i/SIZE)%SIZE,y=indexY(i);
          const d=Math.hypot(a+.5-px,b+.5-pz);
          if (d>distance) continue;
          this.load(cx,cz);
          if (this.getBlock(a,y-1,b)!==OBSIDIAN || this.getBlock(a,y+1,b)!==id) continue;
          closest=[a+.5,y,b+.5]; distance=d;
        }
      }
      if (closest) return closest;
      // Find four clear layers above a platform without replacing existing edits.
      const nether=this.dimension==='nether',limit=nether?72:MAX_Y;
      for (let offset=0;offset<=16;offset+=4) {
        const a=x+offset;
        for (let i=a-1;i<=a+2;i++) for (let j=z-1;j<=z+1;j++) this.load(chunkCoord(i),chunkCoord(j));
        let floor=nether?52:Math.max(WATER_LEVEL,this.terrain(a,z));
        for (let y=floor;y<=limit && y<=floor+4;y++) {
          for (let i=a-1;i<=a+2;i++) for (let j=z-1;j<=z+1;j++) {
            const edited=this.edits.get(key(chunkCoord(i),chunkCoord(j)))?.has(index(localCoord(i),y,localCoord(j)));
            if (edited || (y>floor && this.getBlock(i,y,j)!==AIR)) floor=y+1;
          }
        }
        if (floor+4<=limit) return this.buildReturnPortal(a,floor,z);
      }
      // In a completely obstructed area carve out the minimum landing space.
      const floor=nether?52:MAX_Y-4;
      for (let i=x-1;i<=x+2;i++) for (let j=z-1;j<=z+1;j++) {
        for (let h=1;h<=3;h++) this.setBlock(i,floor+h,j,AIR);
      }
      return this.buildReturnPortal(x,floor,z);
    }

    buildReturnPortal(x,floor,z) {
      for (let i=-1;i<=2;i++) {
        for (let j=-1;j<=1;j++) this.setBlock(x+i,floor,z+j,OBSIDIAN);
        for (let h=1;h<=4;h++) {
          this.setBlock(x+i,floor+h,z,i===-1||i===2||h===4?OBSIDIAN:game.NETHER_PORTAL);
        }
      }
      return [x+.5,floor+1,z+.5];
    }

    spawn() {
      if (this.dimension!=='overworld') {
        const end=this.dimension==='end', z=end?END_SPAWN_Z:0, y=end?65:53;
        for (let x=-1;x<=1;x++) for (let dz=-1;dz<=1;dz++) {
          this.load(chunkCoord(x),chunkCoord(z+dz));
          if (!end && (x || dz)) continue;
          if (!this.isSolid(x,y-1,z+dz)) this.setBlock(x,y-1,z+dz,end?OBSIDIAN:game.NETHER_BRICKS);
          for (let h=y;h<=y+1;h++) {
            if (!blocks[this.getBlock(x,h,z+dz)].portal) this.setBlock(x,h,z+dz,AIR);
          }
        }
        return end ? [0,y,z] : [.5,53,.5];
      }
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
      this.load(0, 0);
      // Move above any unbreakable obstruction before clearing the landing pad.
      let floor = WATER_LEVEL;
      while (this.getBlock(0,floor+1,0)===BEDROCK || this.getBlock(0,floor+2,0)===BEDROCK) floor++;
      this.setBlock(0, floor, 0, COBBLESTONE);
      this.setBlock(0, floor + 1, 0, AIR);
      this.setBlock(0, floor + 2, 0, AIR);
      return [0.5, floor + 1.001, 0.5];
    }
  }

  Object.assign(game, { MIN_Y, MAX_Y, HEIGHT, WATER_LEVEL, LIGHT_RADIUS, AIR, WATER, blocks, World,
    GRAVITY_DELAY, FALLING_GRAVITY, FALLING_MAX_SPEED, MAX_FALLING_BLOCKS,
    worldIndex:index, indexY, highestLayer, sampleUniformY, sampleTriangularY, ORE_DISTRIBUTIONS });
})();
