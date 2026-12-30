(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, HEIGHT, AIR, WATER, blocks } = game;
  const MIN_Y=game.MIN_Y??0;
  const FACES = [
    { normal: [1, 0, 0], points: [[1,0,1], [1,0,0], [1,1,0], [1,1,1]], tile: 'side', shade: 0.79 },
    { normal: [-1, 0, 0], points: [[0,0,0], [0,0,1], [0,1,1], [0,1,0]], tile: 'side', shade: 0.79 },
    { normal: [0, 1, 0], points: [[0,1,1], [1,1,1], [1,1,0], [0,1,0]], tile: 'top', shade: 1.0 },
    { normal: [0, -1, 0], points: [[0,0,0], [1,0,0], [1,0,1], [0,0,1]], tile: 'bottom', shade: 0.58 },
    { normal: [0, 0, 1], points: [[0,0,1], [1,0,1], [1,1,1], [0,1,1]], tile: 'side', shade: 0.89 },
    { normal: [0, 0, -1], points: [[1,0,0], [0,0,0], [0,1,0], [1,1,0]], tile: 'side', shade: 0.89 }
  ];
  const TILE = 16, ATLAS = 256, COLS=ATLAS/TILE, INSET = 0.0003;
  const palette=['#693d29','#fffaf0','#ef929e','#f7b82d','#de3333','#eadfc4','#53453f','#181613','#a95568'];
  const MAX_QUADS = 15000;
  palette.push('#6a994d','#eee8d7','#292431','#ff1936','#228d90','#374d94');
  const SKIN=palette.push('#d8a47f')-1, SLEEVE=palette.push('#2f8a96')-1;
  const HAIR=palette.push('#4a3222','#f0f0f0','#3c57a8')-3;
  const armorColors={copper:'#d9784a',iron:'#bac5cb',gold:'#efb525',diamond:'#23cfc7'};
  for (const material in armorColors) armorColors[material]=palette.push(armorColors[material])-1;
  const FIRE=palette.push('#ff6a00','#ffd43b')-2;
  const SUN=palette.push('#fff8c8','#ffcf5c','#dbe6ff')-3;
  const GREEN=palette.push('#6fc641','#358c46','#ffffff')-3;
  const AO_CURVE=Object.freeze([.52,.72,.86,1]);
  const vertexAO=(a,b,c)=>a && b ? 0 : 3-a-b-c;
  const VERTEX_FLOATS = 6;
  const QUAD_FLOATS = VERTEX_FLOATS * 4;
  const SKY = [0.67, 0.82, 0.89];
  const UNDERWATER = [0.21, 0.47, 0.59];

  function quadIndices(quads) {
    const indices = new Uint16Array(quads * 6);
    for (let quad = 0; quad < quads; quad++) {
      const a = quad * 4;
      indices.set([a, a + 1, a + 2, a, a + 2, a + 3], quad * 6);
    }
    return indices;
  }

  function blockTile(id,tile,nz) {
    return nz===1 && (id===game.CRAFTING_TABLE || id===game.FURNACE || id===game.CHEST) ? blocks[id].side+1 : blocks[id][tile];
  }

  function tileUV(tileId) {
    const left=(tileId%COLS)/COLS, top=Math.floor(tileId/COLS)/COLS;
    const right=left+1/COLS-INSET, bottom=top+1/COLS-INSET;
    return [[left+INSET,bottom],[right,bottom],[right,top+INSET],[left+INSET,top+INSET]];
  }

  function buildFallingBlockVertices(fallingBlocks) {
    const vertices=[];
    for (const {blockId,x,y,z} of fallingBlocks) {
      if (!blocks[blockId]) continue;
      for (const face of FACES) {
        const uv=tileUV(blockTile(blockId,face.tile,face.normal[2]));
        face.points.forEach(([dx,dy,dz],i)=>vertices.push(x+dx,y+dy,z+dz,...uv[i],face.shade));
      }
    }
    return vertices;
  }

  // A one-cell border lets faces sample the space just outside the block, even at seams.
  function meshLighting(arrays,opaqueAt,maxY) {
    const width=SIZE+2, area=width*width, radius=game.LIGHT_RADIUS;
    const sky=new Int16Array(area).fill(-1), light=new Uint8Array(area*HEIGHT);
    for (let z=-1;z<=SIZE;z++) for (let x=-1;x<=SIZE;x++) {
      let y=x>=0 && x<SIZE && z>=0 && z<SIZE ? maxY : HEIGHT-1;
      while (y>=0 && !opaqueAt(x,y,z)) y--;
      sky[(z+1)*width+x+1]=y;
    }
    // Search packed arrays once per source type instead of scanning a radius per face.
    arrays.forEach((data,n)=>{
      if (!data) return;
      const ox=(n%3-1)*SIZE+1, oz=(Math.floor(n/3)-1)*SIZE+1;
      blocks.forEach((block,id)=>{
        if (!block.emissive) return;
        for (let i=data.indexOf(id);i>=0;i=data.indexOf(id,i+1)) {
          const sx=ox+i%SIZE, sz=oz+Math.floor(i/SIZE)%SIZE, sy=Math.floor(i/(SIZE*SIZE));
          for (let z=Math.max(0,sz-radius);z<=Math.min(width-1,sz+radius);z++) {
            const span=radius-Math.abs(z-sz);
            for (let x=Math.max(0,sx-span);x<=Math.min(width-1,sx+span);x++) {
              const reach=span-Math.abs(x-sx);
              for (let y=Math.max(0,sy-reach);y<=Math.min(HEIGHT-1,sy+reach);y++) {
                const j=y*area+z*width+x;
                light[j]=Math.max(light[j],reach+1-Math.abs(y-sy));
              }
            }
          }
        }
      });
    });
    return (x,y,z,ny)=>{
      const col=(z+1)*width+x+1;
      // The underside of a lone sky-exposed block keeps its directional shading.
      return y+(ny<0?1:0)>=sky[col] ? 1 : .48+.52*light[y*area+col]/(radius+1);
    };
  }

  function buildMesh(world, chunk) {
    const opaque = [], water = [];
    const solidVertices=[], liquidVertices=[], solidIndices=[], liquidIndices=[];
    const x0 = chunk.cx * SIZE, z0 = chunk.cz * SIZE;
    const flush = (batches, vertices) => {
      if (!vertices.length) return;
      const indices=vertices===solidVertices ? solidIndices : liquidIndices;
      batches.push({vertices:new Float32Array(vertices),indices:new Uint16Array(indices)});
      indices.length=0;
    };

    const {data}=chunk, layer=SIZE*SIZE;
    const cells=Array.from({length:9},(_,i)=>i===4 ? chunk : world.chunkAt(chunk.cx+i%3-1,chunk.cz+Math.floor(i/3)-1));
    const arrays=cells.map(c=>c?.data);
    const [,nzm,,nxm,,nxp,,nzp]=arrays;
    const region=(x,z)=>4+(x<0?-1:x>=SIZE?1:0)+(z<0?-3:z>=SIZE?3:0);
    const index=(x,y,z)=>y*layer+(z & (SIZE-1))*SIZE+(x & (SIZE-1));
    const solid=blocks.map(b=>b.solid && !b.translucent && !b.bed);
    function opaqueAt(x,y,z) {
      if (y<0 || y>=HEIGHT) return 0;
      return solid[arrays[region(x,z)]?.[index(x,y,z)]] ? 1 : 0;
    }
    function fluidHeight(x,y,z,id) {
      const cell=cells[region(x,z)], i=index(x,y,z), level=cell.fluid[i];
      return level===8 || cell.data[i+layer]===id ? 1 : .94-.8*level/blocks[id].maxLevel;
    }
    const ao=new Uint8Array(4);
    const neighbors=new Uint8Array(6); // Same order as FACES.
    // Bulk data edits can bypass setBlock; refresh the upper bound before meshing.
    chunk.maxY=game.highestLayer(data);
    const brightness=meshLighting(arrays,opaqueAt,chunk.maxY);
    const words=new Uint32Array(data.buffer,data.byteOffset,data.length/4);
    for (let ly = 0; ly <= chunk.maxY; ly++) {
      const y=MIN_Y+ly, start=ly*layer;
      let first=start/4;
      while (first<(start+layer)/4 && !words[first]) first++;
      if (first===(start+layer)/4) continue;
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const offset=start+z*SIZE+x, id=data[offset];
          if (id === AIR) continue;
          const xp=x<SIZE-1 ? data[offset+1] : nxp?.[offset-SIZE+1] ?? AIR;
          const xm=x ? data[offset-1] : nxm?.[offset+SIZE-1] ?? AIR;
          const yp=ly<HEIGHT-1 ? data[offset+layer] : AIR;
          const ym=ly ? data[offset-layer] : AIR;
          const zp=z<SIZE-1 ? data[offset+SIZE] : nzp?.[offset-layer+SIZE] ?? AIR;
          const zm=z ? data[offset-SIZE] : nzm?.[offset+layer-SIZE] ?? AIR;
          if (solid[id] && solid[xp] && solid[xm] && solid[yp] && solid[ym] && solid[zp] && solid[zm]) continue;
          neighbors[0]=xp; neighbors[1]=xm; neighbors[2]=yp; neighbors[3]=ym; neighbors[4]=zp; neighbors[5]=zm;
          const wx = x0 + x, wz = z0 + z;
          const liquid = blocks[id].translucent;
          const torch=blocks[id].torch;
          const height=torch ? .625 : blocks[id].bed ? game.BED_HEIGHT : blocks[id].liquid ? fluidHeight(x,ly,z,id) : 1;
          const indices=liquid ? liquidIndices : solidIndices;
          const shaded=!liquid && !blocks[id].emissive;
          const vertices = liquid ? liquidVertices : solidVertices;
          for (let f=0;f<FACES.length;f++) {
            const { normal: [nx, ny, nz], points, tile, shade }=FACES[f];
            if (y + ny < MIN_Y) continue;
            const neighbor=neighbors[f];
            if (!torch && solid[neighbor] && !(ny===1 && height<1)) continue;
            let base=0;
            if (!torch && neighbor===id && !(blocks[id].bed && ny)) {
              if (!blocks[id].liquid || ny) continue;
              base=fluidHeight(x+nx,ly,z+nz,id);
              if (base>=height) continue;
            }
            const uv=tileUV(blockTile(id,tile,nz));
            const firstVertex=vertices.length/VERTEX_FLOATS;
            const ax=x+nx, ay=ly+ny, az=z+nz;
            const intensity=blocks[id].emissive ? 1 : shade*brightness(ax,ay,az,ny);
            for (let i = 0; i < 4; i++) {
              const [px, py, pz] = points[i];
              if (shaded) {
                // First tangent is X (Y on the X faces); second is Z (Y on Z faces).
                const dx=nx?0:2*px-1, dy=ny?0:2*py-1, dz=nz?0:2*pz-1;
                ao[i]=vertexAO(opaqueAt(ax+dx,ay+(nx?dy:0),az),
                  opaqueAt(ax,ay+(nz?dy:0),az+dz),opaqueAt(ax+dx,ay+dy,az+dz));
              } else ao[i]=3;
              const vx=torch ? .5+(px-.5)*.125 : px, vz=torch ? .5+(pz-.5)*.125 : pz;
              vertices.push(wx+vx,y+(py?height:base),wz+vz,...uv[i],intensity*AO_CURVE[ao[i]]);
            }
            const a=firstVertex;
            if (ao[0]+ao[2]<ao[1]+ao[3]) indices.push(a,a+1,a+3,a+1,a+2,a+3);
            else indices.push(a,a+1,a+2,a,a+2,a+3);
            if (vertices.length >= MAX_QUADS * QUAD_FLOATS) {
              flush(liquid ? water : opaque, vertices);
              vertices.length = 0;
            }
          }
        }
      }
    }
    flush(opaque, solidVertices);
    flush(water, liquidVertices);
    return { opaque, water };
  }

  function seedItemIcons(ctx) {
    // Seven rows of two-pixel squares, centered in each tile. + marks a highlight.
    const ingot='......./......./..++++./.+####+/######./#####../.......';
    const meat='......./...###./..#+###/.##++##/#####+./.##+.../.......';
    const chop='......./..####./.##++##/.##++##/..####./.++..../++.....';
    const leg='....##./...####/..#+###/..####./..+..../++...../.+.....';
    const icons=[
      ['#bc8046','......#/.....#./....#../...#.../..#..../.#...../#......'],
      ['#373439','......./..###../.#+###./#######/######./.####../.......'],
      ['#adb9c5',ingot], ['#efb625',ingot],
      ['#24cfc1','..+++../.+##+#./+#####+/.####+./..##+../...#.../.......'],
      ['#cfcac0','......./.+++++./.+####+/.+#+###/.+####+/.+####./.......'],
      ['#e7dfc4','.....#./....###/....#../...#.../..#..../###..../.#.....'],
      ['#eee9de','......./..###../.#...#./.#.##.#/..#..#./.#..#../..##...'],
      ['#666974','......./......./...#.../..#+#../.####+./#######/.......'],
      ['#d73532','...#++./...#+../.#####./#+#####/#+#####/.#####./..#.#..','#71b541'],
      ['#d84d56',meat], ['#874124',meat], ['#fa9c96',chop], ['#bf7345',chop],
      ['#f4b6a2',leg], ['#ce8135',leg], ['#7e8342',meat,'#b45935'],
      ['#cd8128','......./....##./..##+##/.#+##+#/#+####./####.../.##....','#ffda84']
    ];
    const tools=['.#####./#..+..#/...+.../...+.../...+.../...+.../...+...',
      '.##+.../#####../###+.../#..+.../...+.../...+.../...+...',
      '..###../.#####./.#####./..###../...+.../...+.../...+...',
      '...#.../..###../..###../..###../.+++++./...+.../...+...'];
    for (const color of ['#e3a767','#84868c','#e1ecf2','#21e6cd']) {
      for (const shape of tools) icons.push([color,shape,'#99552b']);
    }
    icons.push(['#de7949',ingot],['#2654bb','...##../..+###./.+####./.+####./.####../..##.../.......','#649bfe'],
      ['#c61922','......./....#../..#..../...+#../..+###./.#####+/..###..','#ff5145'],
      ['#0aba68','..+++../.+##+#./.+##+#./.+##+#./.+##+#./.####../..###..','#83ffc4']);
    for (const shape of tools) icons.push(['#ffcd34',shape,'#92522a']);
    const armor=['......./.+++++./+######/#######/##...##/#.....#/.......',
      '#+...+#/##+++##/#######/.#####./.#####./.#####./..###..',
      '.+++++./.#####./.#####./.##.##./.##.##./.##.##./.##.##.',
      '......./.++.++./.##.##./.##.##./+##.##+/###.###/.......'];
    for (const color of ['#d9784a','#bac5cb','#efb525','#23cfc7']) {
      for (const shape of armor) icons.push([color,shape]);
    }
    for (const fill of ['#454c58','#2782eb','#ff730d']) {
      icons.push(['#a9b5c1','.#####./#+++++#/#######/.#####./.#####./.#####./..###..',fill]);
    }
    icons.push(['#bc7435','....##./..##.+./.#...+./#....+./.#...+./..##.+./....##.'],
      ['#bd8049','....+++/.....++/....#.+/...#.../..#..../++...../++.....']);
    icons.push(
      ['#8794a0','..####./.#....#/#....+#/#...++./#..++../.##++../....+..','#ffad32'],
      ['#ef8424','.....+#/....+##/...+##./..+##../.+##.../+##..../##.....','#ffdc38'],
      ['#fd7d10','...+.../.#..+#./..+#.../.##+#+./.#+###./##+#+##/..###..','#ffde38'],
      ['#14625e','..###../.++###./#+#####/#######/#######/.#####./..###..','#59e2bf'],
      ['#9bca57','..###../.#####./##+++##/##+++##/##+++##/.#####./..###..','#124340']);
    icons.forEach(([color,shape,accent='#fff3d9'],i)=>{
      const tile=64+i;
      shape.split('/').forEach((row,y)=>{
        for (let x=0;x<row.length;x++) {
          if (row[x]==='.') continue;
          ctx.fillStyle=row[x]==='+'?accent:color;
          ctx.fillRect(tile%COLS*TILE+1+2*x,Math.floor(tile/COLS)*TILE+1+2*y,2,2);
        }
      });
    });
  }

  function createAtlas() {
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS;
    canvas.height = ATLAS;
    const ctx = canvas.getContext('2d');
    const colors = [
      [103, 147, 66], [122, 83, 53], [124, 84, 55], [123, 130, 130],
      [113, 77, 47], [160, 114, 65], [64, 116, 68], [212, 187, 129], [67, 146, 184],
      [218,53,9],[104,111,109],[185,132,76],[168,71,51],[173,227,249],[64,65,66],
      [37,35,36],[211,166,132],[255,202,41],[43,234,222],[35,21,57],[144,133,129],[233,246,255],[255,212,91],
      [177,116,59],[136,88,52],[160,103,56],[120,123,122],[95,94,99],[137,134,131],
      [228,127,71],[29,74,184],[226,31,39],[20,207,111],[144,87,40],
      [194,126,49],[182,112,41],[182,112,41],[192,35,40],[174,30,34],
      [121,51,51],[74,33,43],[103,77,62],[138,40,207],[222,224,165],[173,121,173],
      [47,105,94],[208,203,147],[10,9,30],[218,78,188],[33,21,45]
    ];
    for (let tile = 0; tile < colors.length; tile++) {
      for (let y = 0; y < TILE; y++) {
        for (let x = 0; x < TILE; x++) {
          const random = ((Math.imul(x + 17 * tile + 1, 17389) ^ Math.imul(y + 7, 23159)) >>> 0) % 37;
          let color = colors[tile], tone = random - 18;
          if (tile === 1 && y < 4 + ((x * 7) % 5 === 0 ? 2 : 0)) color = colors[0];
          if (tile === 3 && (x * 3 + y * 7) % 23 < 3) tone -= 17;
          if (tile === 4) tone += x % 5 === 0 ? -25 : (x % 5 === 1 ? 11 : 0);
          if (tile === 5 && Math.floor(Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5))) % 3 === 1) tone -= 27;
          if (tile === 6 && random > 27) tone += 15;
          if (tile === 7) tone *= 0.64;
          if (tile === 8) tone = (y === 4 && x < 8) || (y === 12 && x > 7) ? 27 : tone * 0.4;
          if (tile===9 && Math.sin(x*1.3+y*.7)+Math.cos(y*1.8-x*.6)>.58) color=[255,165+random*2,18];
          if (tile===10 && (y%5===0 || (x+Math.floor(y/5)*3)%6===0)) tone-=40;
          if (tile===11) tone+= y%4===0 || (x+y%8*4)%16===0 ? -46 : Math.sin(y*4)*12;
          if (tile===12 && (! (y%4) || (x+Math.floor(y/4)*4)%8===0)) color=[202,186,166];
          if (tile===13 && x && y && x<15 && y<15) ctx.globalAlpha=(x+y===8 || x+y===21) ? .86 : .16;
          if (tile===14) tone*=3;
          if (tile>=15 && tile<=18 && (Math.floor(x/2)*7+Math.floor(y/2)*11+tile)%13>2) color=colors[3];
          if (tile===19 && random>31) tone+=35;
          if (tile===20) tone*=2.5;
          if (tile===21) tone*=.4;
          if (tile===22 && random<12) color=[168,92,29];
          if (tile===23 && (!(x%5) || !(y%5))) tone-=70;
          if (tile>=34 && tile<=36) {
            if (x<2 || x>13 || y<2 || y>13 || (tile!==34 && y===5)) color=[85,48,22];
            else if (y%4===0) tone-=16;
            if (tile===36 && x>=7 && x<=8 && y>=4 && y<=8) color=[205,213,222];
          }
          if (tile===37 && y<5 && x>0 && x<15) color=[236,233,225];
          if (tile===38 && y>=9) color=y===9 ? [89,51,27] : colors[11];
          if ((tile===24 || tile===25) && (x<2 || x>13 || y<3 || y>13)) tone-=54;
          if (tile>=26 && tile<=28 && (x===0 || y===0 || x===15 || y===15)) tone-=35;
          if (tile===33) {
            if (y<5) color=y<2 ? [255,248,148] : [255,149,24];
            else tone+=x<5 ? 30 : x>11 ? -35 : 0;
          }
          if (tile>=29 && tile<=32) {
            const fleck=((x>>1)*7+(y>>1)*11+tile)%13;
            if (fleck>2) color=colors[3];
            else {
              if (tile===29 && !fleck) color=[52,170,147];
              tone+=y%2 ? -25 : 24;
            }
          }
          if (tile===28 && x>2 && x<13 && (y===4 || (y>7 && y<14))) color=[31,29,27];
          if (tile===39) tone*=2.3;
          if (tile===40 && (! (y%4) || (x+4*Math.floor(y/4))%8===0)) tone-=27;
          if (tile===41 && (x%8===2 || x%8===5) && y%8<3) tone-=46;
          if (tile===42) { tone+=44*Math.sin(x*.8+Math.cos(y*.8)*2); ctx.globalAlpha=.74; }
          if (tile===43 && random<5) tone-=24;
          if (tile===44 && (!x || !y || x===15 || y===15)) tone-=38;
          if (tile===45 && Math.max(Math.abs(x-7.5),Math.abs(y-7.5))<4) color=[14,32,29];
          if (tile===46 && y<5) color=colors[45];
          if (tile===47) { if (!random) color=[94,240,215]; ctx.globalAlpha=.89; }
          if (tile===48 && Math.abs(x-7.5)+Math.abs(y-7.5)<6) color=[255,218,243];
          if (tile===49 && random<4) color=[108,44,148];
          ctx.fillStyle = 'rgb(' + color.map(channel => Math.round(channel + tone)).join(',') + ')';
          ctx.fillRect((tile % COLS) * TILE + x, Math.floor(tile / COLS) * TILE + y, 1, 1);
          ctx.globalAlpha=1;
        }
      }
    }
    seedItemIcons(ctx);
    palette.forEach((color,i)=>{ctx.fillStyle=color; ctx.fillRect(i,ATLAS-1,1,1);});
    return canvas;
  }

  function getCrackStage(progress) {
    return Number.isFinite(progress) && progress>0 ? Math.min(9,Math.floor(progress*10)) : -1;
  }

  function createCrackAtlas() {
    const canvas=document.createElement('canvas');
    canvas.width=10*TILE;
    canvas.height=TILE;
    const ctx=canvas.getContext('2d');
    // Each digit is the first stage when that pixel joins the fracture.
    const fracture=[
      '...8......9.....',
      '....7....8...9..',
      '....6...7....8..',
      '....5.56....7.89',
      '87.7.4......6...',
      '..65.3......5678',
      '.9..432...345.89',
      '......1..2......',
      '......1001......',
      '765..2....2.....',
      '...43.....334...',
      '.65.......4.55..',
      '7.6.......56.6..',
      '...7.....677..7.',
      '...8.....7.89..8',
      '....9.....8.....'
    ];
    for (let stage=0;stage<10;stage++) {
      ctx.fillStyle=`rgba(16, 18, 20, ${.62+stage*.04})`;
      for (let y=0;y<TILE;y++) for (let x=0;x<TILE;x++) {
        const first=fracture[y][x];
        if (first!=='.' && Number(first)<=stage) ctx.fillRect(stage*TILE+x,y,1,1);
      }
    }
    return canvas;
  }

  // Procedural gold tools point straight up; bundled tool sprites run bottom-left to top-right.
  // Applied before the -90 deg Y handheld turn so blades/spikes face forward along -Z.
  function toolRoll(id) {
    return (id>=156 ? -20 : 25)*Math.PI/180;
  }

  function computeHandPose({heldId,isBlock,isTool,walkPhase=0,walkBob=0,time=0,
    action='idle',actionProgress=0,minePhase=0,bowDraw=0,equipProgress=1}) {
    const sway=walkBob*Math.sin(walkPhase), equipDip=(1-equipProgress)*(1-equipProgress);
    const empty=!heldId && !isBlock && !isTool;
    let x=(empty ? .52 : isTool ? .56 : .43)+.042*sway;
    let y=(empty ? -.43 : isTool ? -.52 : -.16)+.006*Math.sin(time*2)+.028*walkBob*(Math.cos(2*walkPhase)-1)-.55*equipDip;
    let z=empty ? -.79 : isBlock ? -1.1 : isTool ? -.78 : -.94;
    let rotX=empty ? .42 : isBlock ? .29 : isTool ? 0 : -.14;
    let rotY=empty ? .52 : isBlock ? .62 : isTool ? 0 : .05;
    let rotZ=.04*sway;
    const progress=action==='mine' && minePhase ? minePhase/(2*Math.PI)%1 : actionProgress;
    const s=Math.sin(Math.sqrt(progress)*Math.PI), s2=Math.sin(progress*progress*Math.PI);
    const sArc=Math.sin(Math.sqrt(progress)*2*Math.PI), sLin=Math.sin(progress*Math.PI);
    if (action==='mine') {
      if (isTool) {
        x-=.34*s; y+=.16*sArc; z-=.16*sLin;
        rotX-=1.04*s; rotY-=.40*s+.20*s2; rotZ+=1.08*s;
      } else {
        x-=.24*s; y+=(empty ? .055 : .105)*s-.11*s2; z-=.22*s;
        rotX+=(empty ? .32 : .55)*s;
        rotZ+=.54*s+.22*s2;
      }
    } else if (action==='attack') {
      if (isTool) {
        x-=.40*s; y+=.20*sArc; z-=.20*sLin;
        rotX-=1.12*s; rotY-=.45*s+.22*s2; rotZ+=1.18*s;
      } else {
        // Pitch the entire arm so the sleeve continues below the viewport at full reach.
        x-=.36*s; y+=(empty ? .07 : .18)*s-.12*s2; z-=(empty ? .25 : .18)*s;
        rotZ+=(empty ? .2 : .55)*s;
        rotX+=(empty ? .42 : .6)*s;
        rotY+=.3*s2;
      }
    } else if (action==='place') {
      if (isTool) {
        x-=.22*s; y+=.10*sArc; z-=.12*sLin;
        rotX-=.68*s; rotY-=.26*s; rotZ+=.68*s;
      } else {
        x-=.14*s; y-=.07*s2; z-=.24*s;
        rotX+=.18*s;
      }
    } else if (action==='eat') {
      const lift=Math.sin(Math.PI*progress);
      x-=.41*lift; y+=(.07+.025*Math.sin(10*Math.PI*progress))*lift;
      z+=.29*lift; rotZ+=.62*lift;
    } else if (action==='bow') {
      const draw=Math.max(0,Math.min(1,bowDraw));
      const tremor=draw>=.92 ? Math.sin(time*48)*.004 : 0;
      x-=.16*draw+tremor; y+=.08*draw+tremor; z+=.14*draw;
      rotX+=.06*draw; rotY+=.12*draw;
    } else if (action==='bow_release') {
      z-=.11*s; rotX+=.22*s; y+=.04*s;
    }
    return {x,y,z,rotX,rotY,rotZ,scale:1};
  }

  function buildHandVertices(hand,pose=computeHandPose(hand),edges=[],colorToTile=null) {
    const vertices=[];
    const {rotX,rotY,rotZ,scale}=pose;
    const cx=Math.cos(rotX),sx=Math.sin(rotX),cy=Math.cos(rotY),sy=Math.sin(rotY),cz=Math.cos(rotZ),sz=Math.sin(rotZ);
    function vertex(x,y,z,u,v,shade) {
      const a=x*cz-y*sz,b=x*sz+y*cz,c=b*sx+z*cx;
      vertices.push(pose.x+scale*(a*cy+c*sy),pose.y+scale*(b*cx-z*sx),pose.z+scale*(c*cy-a*sy),u,v,shade);
    }
    const {heldId,isBlock,isTool}=hand;
    function arm(start,end,width,color) {
      for (const face of FACES) for (const [i,j,k] of face.points) {
        const z=k?end:start;
        const u=(color+.5)/ATLAS,v=1-.5/ATLAS;
        vertex((i-.5)*width,(j-.5)*width,z,u,v,face.shade);
      }
    }
    if (!heldId) {
      arm(-.36,.06,.21,SKIN);
      arm(.06,.36,.21,SLEEVE);
      return vertices;
    }
    const itemKey=colorToTile && !isBlock ? game.getItemDef?.(heldId)?.key : null;
    if (itemKey && game.CreatureModels?.buildToolVertices?.(itemKey,vertex,{
      colorToTile,atlasSize:ATLAS,bowDraw:hand.bowDraw??0,hideArrow:hand.action==='bow_release'
    })) {
      return vertices;
    }
    const icon=game.Textures.getTileForItem(heldId);
    const size=isTool ? .68 : .44, thickness=isTool ? .0425 : .035;
    // Match Minecraft handheld.json: roll, turn -90 deg around Y (edge-forward along -Z), offset grip to hand origin.
    const roll=isTool ? toolRoll(heldId) : 0, cr=Math.cos(roll), sr=Math.sin(roll);
    const sprite=(i,j,k,u,v,shade)=>{
      const lx=(i-.5)*size, ly=(j-.5)*size, lz=(k-.5)*thickness;
      if (!isTool) return vertex(lx,ly,lz,u,v,shade);
      const rx=lx*cr-ly*sr, ry=lx*sr+ly*cr;
      vertex(-lz+1.13/16,ry+3.2/16,rx+1.13/16,u,v,shade);
    };
    for (const face of FACES) {
      const nz=face.normal[2];
      if (!isBlock && !nz) continue;
      const tile=isBlock ? blockTile(heldId,face.tile,nz) : icon;
      face.points.forEach(([i,j,k],index)=>{
        // Align texel boundaries with the side walls on both sprite faces.
        const inset=isBlock ? .005 : .00001;
        const right=isBlock ? index===1 || index===2 : i===1;
        const u=(tile%COLS+(right ? 1-inset : inset))/COLS;
        const v=(Math.floor(tile/COLS)+(index<2 ? 1-inset : inset))/COLS;
        if (isBlock) vertex((i-.5)*.38,(j-.5)*.38,(k-.5)*.38,u,v,face.shade);
        else sprite(i,j,k,u,v,1);
      });
    }
    for (const edge of edges) sprite(...edge);
    return vertices;
  }

  function buildPlayerVertices({position,yaw=0,pitch=0,walkPhase=0,walkBob=0,flash=0,armor=[],hand={}}) {
    const vertices=[], c=Math.cos(yaw), s=Math.sin(yaw);
    const [helmet,chest,legs,boots]=armor.map(stack=>armorColors[game.getItemDef(stack?.id)?.armor?.material]);
    // Rotate local coordinates about the joint before applying the body's yaw.
    function joint(pivot,angle) {
      const co=Math.cos(angle),si=Math.sin(angle);
      return (x,y,z,u,v,shade)=>{
        const depth=(y-pivot)*si+z*co;
        vertices.push(position[0]+x*c-depth*s,position[1]+pivot+(y-pivot)*co-z*si,
          position[2]+x*s+depth*c,u,v,shade);
      };
    }
    function box(vertex,x,y,z,w,h,d,color) {
      for (const face of FACES) for (const [i,j,k] of face.points)
        vertex(x+(i-.5)*w,y+j*h,z+(k-.5)*d,((flash>0?4:color)+.5)/ATLAS,1-.5/ATLAS,face.shade);
    }
    const head=joint(1.57,pitch), body=joint(0,0);
    box(body,0,.67,0,.45,.68,.23,SLEEVE);
    if (chest) box(body,0,.72,0,.48,.64,.27,chest);
    box(head,0,1.35,0,.44,.44,.44,SKIN);
    box(head,0,1.71,0,.46,.09,.46,HAIR);
    box(head,0,1.44,.21,.45,.28,.04,HAIR);
    box(head,0,1.43,-.222,.13,.035,.01,0);
    if (helmet) {
      box(head,0,1.68,0,.49,.14,.49,helmet);
      box(head,0,1.45,.226,.49,.24,.04,helmet);
    }
    const stride=Math.sin(walkPhase)*walkBob*.65;
    const progress=hand.action==='mine' && hand.minePhase ? hand.minePhase/(2*Math.PI)%1 : hand.actionProgress??0;
    const lift=({mine:1.6,attack:1.9,place:1.25,eat:2.15}[hand.action]??0)*Math.sin(Math.PI*progress);
    for (const side of [-1,1]) {
      box(head,.108*side,1.57,-.222,.105,.05,.01,HAIR+1);
      box(head,.085*side,1.57,-.229,.05,.05,.01,HAIR+2);
      if (helmet) box(head,.228*side,1.48,0,.035,.22,.44,helmet);
      const leg=joint(.67,side*stride), arm=joint(1.25,-side*stride+(side>0?lift:0));
      box(leg,.112*side,.1,0,.22,.58,.225,14);
      box(leg,.112*side,0,-.012,.22,.12,.25,6);
      if (legs) box(leg,.112*side,.16,0,.224,.54,.26,legs);
      if (boots) box(leg,.112*side,0,-.012,.224,.22,.28,boots);
      box(arm,.337*side,.68,0,.216,.45,.216,SKIN);
      box(arm,.337*side,1.11,0,.22,.24,.22,SLEEVE);
      if (chest) box(arm,.346*side,1.12,0,.23,.25,.26,chest);
      if (side>0 && hand.heldId) {
        const item=buildHandVertices(hand,{x:.34,y:.72,z:-.235,rotX:0,rotY:0,rotZ:0,scale:.73});
        for (let i=0;i<item.length;i+=6) arm(...item.slice(i,i+6));
      }
    }
    return vertices;
  }

  // Extrude only opaque pixel boundaries, including holes in the sprite.
  function spriteEdges(atlas,tile) {
    const left=tile%COLS*TILE,top=Math.floor(tile/COLS)*TILE;
    const pixels=atlas.getContext('2d').getImageData(left,top,TILE,TILE).data;
    const solid=(x,y)=>x>=0 && x<TILE && y>=0 && y<TILE && pixels[(y*TILE+x)*4+3]>2;
    const edges=[];
    for (let y=0;y<TILE;y++) for (let x=0;x<TILE;x++) {
      if (!solid(x,y)) continue;
      for (const {normal:[dx,dy,dz],points,shade} of FACES) {
        if (dz || solid(x+dx,y-dy)) continue;
        for (const [i,j,k] of points) edges.push([(x+i)/TILE,1-(y+1-j)/TILE,k,
          (left+x+.5)/ATLAS,(top+y+.5)/ATLAS,shade]);
      }
    }
    return edges;
  }

  const WORLD_VERT = `
    attribute vec3 aPosition;
    attribute vec2 aUV;
    attribute float aShade;
    uniform mat4 uMatrix;
    uniform vec3 uEye;
    varying vec2 vUV;
    varying float vShade;
    varying vec3 vFromEye;
    void main() {
      gl_Position = uMatrix * vec4(aPosition, 1.0);
      vUV = aUV;
      vShade = aShade;
      vFromEye = aPosition - uEye;
    }`;

  const WORLD_FRAG = `
    precision mediump float;
    uniform sampler2D uAtlas;
    uniform vec3 uSky;
    uniform vec2 uFog;
    uniform float uAlpha;
    uniform float uLight;
    varying vec2 vUV;
    varying float vShade;
    varying vec3 vFromEye;
    void main() {
      vec4 tex = texture2D(uAtlas, vUV);
      if (tex.a < 0.01) discard;
      vec3 color = tex.rgb * (vShade < 0.0 ? -vShade : vShade * uLight);
      float fog = smoothstep(uFog.x, uFog.y, length(vFromEye));
      gl_FragColor = vec4(mix(color, uSky, fog), uAlpha * tex.a);
    }`;

  const LINE_VERT = `
    attribute vec3 aPosition;
    uniform mat4 uMatrix;
    uniform vec3 uBlock;
    void main() { gl_Position = uMatrix * vec4(aPosition + uBlock, 1.0); }`;
  const LINE_FRAG = `
    precision mediump float;
    uniform vec4 uColor;
    void main() { gl_FragColor = uColor; }`;

  function createProgram(gl, vertex, fragment) {
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(error);
      }
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, vertex);
    const fs = compile(gl.FRAGMENT_SHADER, fragment);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const error = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(error);
    }
    return program;
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = this.gl = canvas.getContext('webgl', { alpha: false, antialias: true });
      if (!gl) throw new Error('WebGL is unavailable in this browser.');
      this.program = createProgram(gl, WORLD_VERT, WORLD_FRAG);
      this.lineProgram = createProgram(gl, LINE_VERT, LINE_FRAG);
      this.attributes = ['aPosition', 'aUV', 'aShade'].map(name => gl.getAttribLocation(this.program, name));
      this.uniforms = Object.fromEntries(['Matrix', 'Eye', 'Sky', 'Fog', 'Alpha', 'Atlas','Light'].map(name => [
        name, gl.getUniformLocation(this.program, 'u' + name)
      ]));
      this.linePosition = gl.getAttribLocation(this.lineProgram, 'aPosition');
      this.lineMatrix = gl.getUniformLocation(this.lineProgram, 'uMatrix');
      this.lineBlock = gl.getUniformLocation(this.lineProgram, 'uBlock');
      this.lineColor = gl.getUniformLocation(this.lineProgram, 'uColor');
      this.waterSources = [];
      this.waterFaces = [];
      this.waterBuffers = [];
      this.waterDirection = null;

      this.atlas = createAtlas();
      this.texture = gl.createTexture();
      this.refreshAtlas();
      this.crackAtlas=createCrackAtlas();
      this.crackTexture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,this.crackTexture);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,this.crackAtlas);
      this.configureTexture();
      gl.bindTexture(gl.TEXTURE_2D,this.texture);
      this.configureTexture();
      game.Textures?.loadOfficialAtlas(this.atlas,()=>this.refreshAtlas());

      this.lineBuffer = gl.createBuffer();
      const low = -0.003, high = 1.003;
      const corners = [[low,low,low], [high,low,low], [high,low,high], [low,low,high],
        [low,high,low], [high,high,low], [high,high,high], [low,high,high]];
      const edges = [0,1,1,2,2,3,3,0,4,5,5,6,6,7,7,4,0,4,1,5,2,6,3,7];
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(edges.flatMap(i => corners[i])), gl.STATIC_DRAW);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    configureTexture() {
      const gl=this.gl;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }

    refreshAtlas() {
      this.edgeCache=new Map();
      const gl=this.gl;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,this.texture);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,this.atlas);
      this.onAtlasUpdated?.();
    }

    icon(canvas, id) {
      const tile = game.Textures?.getTileForItem(id) ?? blocks[id]?.top;
      const context = canvas.getContext('2d');
      context.imageSmoothingEnabled = false;
      context.clearRect(0,0,canvas.width,canvas.height);
      if (tile==null) return;
      context.drawImage(this.atlas, (tile % COLS) * TILE, Math.floor(tile / COLS) * TILE,
        TILE, TILE, 0, 0, canvas.width, canvas.height);
    }

    dispose(chunk) {
      if (!chunk.mesh) return;
      for (const batch of chunk.mesh.opaque) {
        this.gl.deleteBuffer(batch.vertex);
        this.gl.deleteBuffer(batch.index);
      }
      chunk.mesh = null;
    }

    rebuild(world, chunk) {
      this.uploadMesh(chunk,buildMesh(world,chunk));
    }

    uploadMesh(chunk,mesh) {
      const gl = this.gl;
      const upload = ({ vertices, indices }) => {
        const vertex = gl.createBuffer(), index = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        return { vertex, index, count: indices.length };
      };
      this.dispose(chunk);
      chunk.mesh = { opaque: mesh.opaque.map(upload), water: mesh.water.map(batch => batch.vertices) };
      chunk.dirty = false;
    }

    drawBatch(batch) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.vertex);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, batch.index);
      this.attributes.forEach((attribute, i) => {
        gl.vertexAttribPointer(attribute, [3, 2, 1][i], gl.FLOAT, false, VERTEX_FLOATS * 4, [0, 12, 20][i]);
      });
      gl.drawElements(gl.TRIANGLES, batch.count, gl.UNSIGNED_SHORT, 0);
    }

    updateWater(sources, forward) {
      const changed = sources.length !== this.waterSources.length
        || sources.some((vertices, i) => vertices !== this.waterSources[i]);
      if (changed) {
        this.waterSources = sources;
        this.waterFaces = [];
        for (const vertices of sources) {
          for (let i = 0; i < vertices.length; i += QUAD_FLOATS) {
            const opposite = i + 2 * VERTEX_FLOATS;
            this.waterFaces.push({
              vertices: vertices.subarray(i, i + QUAD_FLOATS),
              x: (vertices[i] + vertices[opposite]) / 2,
              y: (vertices[i + 1] + vertices[opposite + 1]) / 2,
              z: (vertices[i + 2] + vertices[opposite + 2]) / 2,
              depth: 0
            });
          }
        }
      }
      if (!this.waterFaces.length) return;
      if (!changed && this.waterDirection?.every((value, i) => value === forward[i])) return;
      this.waterDirection = forward;

      // Translating the camera adds the same offset to every depth.
      const [fx, fy, fz] = forward;
      for (const face of this.waterFaces) face.depth = face.x * fx + face.y * fy + face.z * fz;
      this.waterFaces.sort((a, b) => b.depth - a.depth);

      const gl = this.gl;
      if (!this.waterIndex) {
        this.waterIndex = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.waterIndex);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(MAX_QUADS), gl.STATIC_DRAW);
        this.waterStaging = new Float32Array(MAX_QUADS * QUAD_FLOATS);
      }
      // Pack consecutive faces into shared buffers to preserve order across chunks.
      for (let start = 0; start < this.waterFaces.length; start += MAX_QUADS) {
        const count = Math.min(MAX_QUADS, this.waterFaces.length - start);
        const i = start / MAX_QUADS;
        if (!this.waterBuffers[i]) {
          this.waterBuffers[i] = { vertex: gl.createBuffer(), index: this.waterIndex, count: 0 };
        }
        const batch = this.waterBuffers[i];
        batch.count = count * 6;
        for (let quad = 0; quad < count; quad++) {
          this.waterStaging.set(this.waterFaces[start + quad].vertices, quad * QUAD_FLOATS);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, batch.vertex);
        gl.bufferData(gl.ARRAY_BUFFER, this.waterStaging.subarray(0, count * QUAD_FLOATS), gl.DYNAMIC_DRAW);
      }
    }

    // Palette texels let all articulated boxes share the terrain fog shader and one draw.
    drawPlayer(model) { this.drawDynamic(buildPlayerVertices(model)); }

    drawFallingBlocks(fallingBlocks) { this.drawDynamic(buildFallingBlockVertices(fallingBlocks)); }

    drawAnimals(animals,time=0,arrows=[]) {
      if (!animals.length && !arrows.length) return;
      const vertices=[];
      let dirty=false;
      const colorToTile=hex=>{
        const color=hex.toLowerCase(),existing=palette.indexOf(color);
        if (existing!==-1) return existing;
        if (palette.length>=255) return GREEN+2;
        const index=palette.push(color)-1,ctx=this.atlas.getContext('2d');
        ctx.fillStyle=color;
        ctx.fillRect(index,ATLAS-1,1,1);
        dirty=true;
        return index;
      };
      for (const a of arrows) {
        if (a.kind && a.kind!=='arrow') {
          const dragon=a.kind==='dragon_fireball',size=a.kind==='fireball'?.32:.6;
          const hot=dragon?colorToTile('#ff65ed'):FIRE+1,cool=dragon?colorToTile('#a12cff'):FIRE;
          for (const face of FACES) for (const [i,j,k] of face.points) {
            vertices.push(a.x+(i-.5)*size,a.y+(j-.5)*size,a.z+(k-.5)*size,
              ((face.shade>.8?hot:cool)+.5)/ATLAS,1-.5/ATLAS,-1.15);
          }
          continue;
        }
        const yaw=Math.atan2(a.vx,a.vz),pitch=Math.atan2(a.vy,Math.hypot(a.vx,a.vz));
        const c=Math.cos(yaw),s=Math.sin(yaw),up=Math.sin(pitch),forward=Math.cos(pitch);
        const shaft=(start,length,width,color)=>{
          for (const face of FACES) for (const [i,j,k] of face.points) {
            const x=(i-.5)*width,y=(j-.5)*width,z=start+k*length,d=z*forward-y*up;
            vertices.push(a.x+x*c+d*s,a.y+y*forward+z*up,a.z-x*s+d*c,(color+.5)/ATLAS,1-.5/ATLAS,face.shade);
          }
        };
        shaft(-.72,.62,.038,0);
        shaft(-.1,.1,.08,6);
        shaft(-.78,.14,.09,1);
      }
      for (const e of animals) {
        const fuse=e.fuse ? e.fuse/game.species[e.species].fuseTime : 0;
        const flash=fuse && Math.sin(fuse*32)>0;
        const h=game.species[e.species].height*(1+.1*fuse), c=Math.cos(e.yaw),s=Math.sin(e.yaw);
        const box=(x,y,z,w,d,l,color,swing=0)=>{
          for (const face of FACES) for (const [i,j,k] of face.points) {
            const a=x+(i-.5)*w,b=z+(k-.5)*l+(1-j)*swing;
            vertices.push(e.x+(a*c-b*s)*h,e.y+(y+j*d)*h,e.z+(a*s+b*c)*h,
              ((flash?GREEN+2:e.flash>0?4:color)+.5)/ATLAS,1-.5/ATLAS,face.shade);
          }
        };
        const stride=e.moving ? Math.sin(e.walk)*.12 : 0;
        if (e.fireTimer>0 || e.burn>0) {
          for (let n=0;n<12;n++) {
            const angle=n*Math.PI/6, dx=Math.sin(angle), dz=Math.cos(angle);
            const height=h*(.48+.18*Math.sin(13*time+n*3+e.x)+.1*Math.cos(21*time+n));
            for (let layer=0;layer<2;layer++) {
              const radius=h*(.29+.005*layer), width=h*(.095-.045*layer);
              for (const [i,j] of [[-1,0],[1,0],[1,1],[-1,1]]) {
                const a=i*width*(1-.65*j);
                vertices.push(e.x+radius*dx+a*dz,e.y+.04+j*height*(1-.48*layer),e.z+radius*dz-a*dx,
                  (FIRE+layer+.5)/ATLAS,1-.5/ATLAS,1);
              }
            }
          }
        }
        if (game.CreatureModels?.buildEntityVertices(e,game.species[e.species],{
          time,atlasSize:ATLAS,colorToTile,flashTile:4,whiteTile:GREEN+2,vertices
        })) continue;
        if (e.species==='creeper') {
          box(0,.2,0,.49,.41,.46,GREEN+1);
          box(0,.52,0,.56,.14,.52,GREEN);
          box(0,.66,-.04,.4,.26,.36,GREEN);
          box(0,.74,-.225,.34,.1,.03,7);
          box(0,.76,-.245,.08,.06,.02,3);
          for (const side of [-1,1]) {
            box(side*.14,.92,0,.06,.08,.06,GREEN+1);
            for (const end of [-1,1]) box(side*.18,0,end*.16,.15,.25,.15,GREEN,stride*side*end);
          }
          continue;
        }
        if (e.species==='spider') {
          box(0,.23,.25,.85,.57,.86,11);
          box(0,.22,-.4,.65,.47,.56,11);
          for (const side of [-1,1]) {
            box(.18*side,.49,-.69,.1,.09,.04,12);
            for (let i=0;i<4;i++) {
              const z=i*.32-.55;
              box(.54*side,.34,z,.55,.1,.1,11);
              box(.78*side,0,z,.1,.4,.1,11,stride*side*(i%2?1:-1));
            }
          }
          continue;
        }
        if (e.species==='zombie' || e.species==='skeleton') {
          const bone=e.species==='skeleton', skin=bone?10:9, width=bone?.065:.12;
          box(0,.71,0,.31,.29,.3,skin);
          box(0,.36,0,.29,.35,.16,bone?10:13);
          for (const side of [-1,1]) {
            box(side*.075,.85,-.155,.055,.04,.02,7);
            box(side*.2,.58,-.16,width,width,.45,skin,side*stride*.3);
            box(side*.08,0,0,width,.37,width,bone?10:14,side*stride);
          }
          continue;
        }
        const bird=e.species==='chicken', pig=e.species==='pig', cow=e.species==='cow';
        const coat=bird?1:pig?2:cow?0:5;
        box(0,.29,0,.58,.48,.9,coat);
        box(0,.58,-.45,.43,.42,.42,coat===5?6:coat);
        for (const side of [-1,1]) {
          box(side*.13,.83,-.67,.055,.055,.04,7);
          if (bird) box(side*.3,.4,0,.12,.27,.58,5);
          if (cow) box(side*.292,.44,.09,.02,.28,.38,1);
          for (const end of bird?[0]:[-1,1]) {
            const swing=e.moving ? Math.sin(e.walk)*side*(end||1)*.16 : 0;
            box(side*.17,0,end*.29,bird?.06:.14,.32,.14,bird?3:pig?2:6,swing);
          }
        }
        if (bird) {
          box(0,.69,-.7,.21,.1,.2,3);
          box(0,.54,-.68,.11,.15,.08,4);
        } else if (pig || cow) box(0,.6,-.68,.28,.15,.1,pig?8:2);
      }
      if (dirty) this.refreshAtlas();
      this.drawDynamic(vertices);
    }

    drawDynamic(vertices) {
      const gl=this.gl, quads=vertices.length/QUAD_FLOATS;
      if (!quads) return;
      const batch=this.dynamicBatch??={vertex:gl.createBuffer(),index:gl.createBuffer(),capacity:0};
      if (quads>batch.capacity) {
        batch.capacity=quads*2;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,batch.index);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,quadIndices(batch.capacity),gl.STATIC_DRAW);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,batch.vertex);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.DYNAMIC_DRAW);
      batch.count=quads*6;
      this.drawBatch(batch);
    }

    drawDrops(drops,time=0) {
      const vertices=[];
      for (const d of drops) {
        const block=blocks[d.itemId], icon=game.Textures.getTileForItem(d.itemId);
        if (icon==null) continue;
        const angle=time*1.6+(d.bobPhase??0), c=Math.cos(angle),s=Math.sin(angle);
        const y=d.y+.13+.055*Math.sin(angle*2), size=block?.29:.43;
        for (const face of FACES) {
          if (!block && !face.normal[2]) continue;
          const tile=block?.[face.tile]??icon;
          for (let i=0;i<4;i++) {
            const [x,h,z]=face.points[i], a=(x-.5)*size,b=block?(z-.5)*size:0;
            const u=(tile%COLS+(i===1 || i===2 ? .995:.005))/COLS;
            const v=(Math.floor(tile/COLS)+(i<2?.995:.005))/COLS;
            vertices.push(d.x+a*c-b*s,y+(h-.5)*size,d.z+a*s+b*c,u,v,block?face.shade:1);
          }
        }
      }
      this.drawDynamic(vertices);
    }

    drawWeather(weather,eye,time=0,world) {
      if (!(weather?.intensity>.05)) return;
      const gl=this.gl, rain=weather.getParticles(eye,420,12,14,time,world);
      const points=new Float32Array(rain.length*6);
      rain.forEach(({x,y,z,length},i)=>points.set([x,y,z,x+.045,y+length,z],i*6));
      gl.useProgram(this.lineProgram);
      gl.uniformMatrix4fv(this.lineMatrix,false,this.matrix);
      gl.uniform3f(this.lineBlock,0,0,0);
      gl.uniform4f(this.lineColor,.66,.8,1,.46);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.rainBuffer??=gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER,points,gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.linePosition);
      gl.vertexAttribPointer(this.linePosition,3,gl.FLOAT,false,0,0);
      gl.drawArrays(gl.LINES,0,rain.length*2);
      gl.disableVertexAttribArray(this.linePosition);
    }

    useAtlasProgram(matrix,eye,sky,fog,lightScale,alpha) {
      const {gl,uniforms}=this;
      gl.useProgram(this.program);
      gl.uniformMatrix4fv(uniforms.Matrix,false,matrix);
      gl.uniform3fv(uniforms.Eye,eye);
      gl.uniform3fv(uniforms.Sky,sky);
      gl.uniform2fv(uniforms.Fog,fog);
      gl.uniform1f(uniforms.Light,lightScale);
      gl.uniform1i(uniforms.Atlas,0);
      gl.uniform1f(uniforms.Alpha,alpha);
      this.attributes.forEach(attribute=>gl.enableVertexAttribArray(attribute));
    }

    drawMiningOverlay(mining,matrix,eye,sky,fog,lightScale=1) {
      const stage=getCrackStage(mining?.progress);
      if (stage<0 || !this.crackTexture) return;
      const gl=this.gl,vertices=[];
      for (const face of FACES) face.points.forEach(([x,y,z],i)=>{
        const u=(stage+Number(i===1 || i===2))/10;
        vertices.push(mining.x+x*1.004-.002,mining.y+y*1.004-.002,mining.z+z*1.004-.002,u,i<2?1:0,1);
      });
      this.useAtlasProgram(matrix,eye,sky,fog,lightScale,.85);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,this.crackTexture);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1,-1);
      gl.depthFunc(gl.LEQUAL);
      this.drawDynamic(vertices);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D,this.texture);
    }

    drawHand(hand,lightScale=1) {
      const {gl,canvas,texture}=this;
      if (!texture) return;
      const aspect=(canvas.width||canvas.clientWidth)/(canvas.height||canvas.clientHeight);
      const projection=game.perspective(65*Math.PI/180,aspect,.03,10);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,texture);
      this.useAtlasProgram(projection,[0,0,0],SKY,[999,1000],lightScale,1);
      let edges;
      if (hand.heldId && !hand.isBlock) {
        const tile=game.Textures.getTileForItem(hand.heldId);
        if (!this.edgeCache.has(tile)) this.edgeCache.set(tile,spriteEdges(this.atlas,tile));
        edges=this.edgeCache.get(tile);
      }
      const pose=computeHandPose(hand);
      // Anchor held tools in the lower-right across aspect ratios; keep blocks/items inset on portrait screens.
      if (hand.isTool) {
        pose.x*=Math.min(1,aspect/(16/9));
      } else {
        const margin=hand.heldId ? .48 : 0;
        pose.x*=Math.min(1,Math.max(0,(aspect-margin)/(1.3-margin)));
      }
      let dirty=false;
      const colorToTile=hex=>{
        const color=hex.toLowerCase(),existing=palette.indexOf(color);
        if (existing!==-1) return existing;
        if (palette.length>=255) return GREEN+2;
        const index=palette.push(color)-1,ctx=this.atlas.getContext('2d');
        ctx.fillStyle=color;
        ctx.fillRect(index,ATLAS-1,1,1);
        dirty=true;
        return index;
      };
      const vertices=buildHandVertices(hand,pose,edges,colorToTile);
      if (dirty) this.refreshAtlas();
      const translucent=hand.isBlock && blocks[hand.heldId]?.translucent;
      if (translucent) {
        // Draw the opaque arm behind the glass before blending its faces.
        vertices.push(...vertices.splice(0,6*4*VERTEX_FLOATS));
        gl.enable(gl.BLEND);
      }
      this.drawDynamic(vertices);
      if (translucent) gl.disable(gl.BLEND);
      this.attributes.forEach(attribute=>gl.disableVertexAttribArray(attribute));
    }

    drawCelestials(atmosphere,eye,matrix) {
      const {gl}=this;
      gl.depthMask(false);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      const square=(dir,radius,color,opacity)=>{
        const [x,y,z]=dir;
        if (y<=-.18) return;
        const h=Math.hypot(x,z), right=[-z/h,0,x/h], up=[-x*y/h,h,-z*y/h];
        const vertices=[];
        for (const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
          for (let i=0;i<3;i++) vertices.push(eye[i]+140*dir[i]+radius*(right[i]*u+up[i]*v));
          vertices.push((color+.5)/ATLAS,1-.5/ATLAS,1);
        }
        this.useAtlasProgram(matrix,eye,atmosphere.sky,[999,1000],1,
          opacity*atmosphere.celestialAlpha*Math.min(1,(y+.18)/.15));
        this.drawDynamic(vertices);
      };
      square(atmosphere.sunDirection,15,SUN+1,.36);
      square(atmosphere.sunDirection,10,SUN,1);
      square(atmosphere.moonDirection,8,SUN+2,1);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
    }

    draw(world, eye, yaw, pitch, target, underwater,animals=[],extras={}) {
      const { gl, canvas, uniforms } = this;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      const lava=underwater===game.LAVA;
      const dimensionSky=world.dimension==='nether'?[.24,.06,.05]:world.dimension==='end'?[.06,.04,.11]:null;
      const atmosphere=underwater||dimensionSky?null:extras.weather?.getAtmosphere(SKY);
      const sky = lava ? [.72,.22,.05] : underwater ? UNDERWATER : dimensionSky??atmosphere?.sky??SKY;
      gl.clearColor(...sky, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const projection = game.perspective(70 * Math.PI / 180, width / height, 0.065, 260);
      const matrix = this.matrix = game.multiply(projection, game.view(eye, yaw, pitch));
      if (!underwater && atmosphere?.sunDirection) this.drawCelestials(atmosphere,eye,matrix);
      const planes = game.frustum(matrix);
      const visible = [];
      for (const chunk of world.chunks.values()) {
        const x = chunk.cx * SIZE, z = chunk.cz * SIZE;
        if (chunk.mesh && game.intersects(planes, [x, MIN_Y, z], [x + SIZE, MIN_Y + HEIGHT, z + SIZE])) {
          visible.push(chunk);
        }
      }

      const fog=lava ? [.5,6] : underwater ? [1,19] : [atmosphere?.fogNear??23,atmosphere?.fogFar??46];
      const lightScale=world.dimension==='nether'?1.4:atmosphere?.lightScale??1;
      this.useAtlasProgram(matrix,eye,sky,fog,lightScale,1);
      for (const chunk of visible) chunk.mesh.opaque.forEach(batch => this.drawBatch(batch));
      this.drawAnimals(animals,extras.time,extras.arrows);
      if (extras.playerModel) this.drawPlayer(extras.playerModel);
      if (extras.fallingBlocks?.length) this.drawFallingBlocks(extras.fallingBlocks);
      if (extras.drops?.length) this.drawDrops(extras.drops,extras.time);
      if (extras.mining?.progress>0) this.drawMiningOverlay(extras.mining,matrix,eye,sky,fog,lightScale);

      this.updateWater(visible.flatMap(chunk => chunk.mesh.water), game.direction(yaw, pitch));
      gl.uniform1f(uniforms.Alpha, 0.52);
      gl.enable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      for (let i = 0; i * MAX_QUADS < this.waterFaces.length; i++) this.drawBatch(this.waterBuffers[i]);
      if (!underwater && !dimensionSky) this.drawWeather(extras.weather,eye,extras.time,world);
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      this.attributes.forEach(attribute => gl.disableVertexAttribArray(attribute));

      if (target) {
        gl.useProgram(this.lineProgram);
        gl.uniformMatrix4fv(this.lineMatrix, false, matrix);
        gl.uniform3f(this.lineBlock, target.x, target.y, target.z);
        gl.uniform4f(this.lineColor,.09,.12,.13,1);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
        gl.enableVertexAttribArray(this.linePosition);
        gl.vertexAttribPointer(this.linePosition, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, 24);
        gl.disableVertexAttribArray(this.linePosition);
      }
      if (extras.hand) this.drawHand(extras.hand,lightScale);
    }
  }

  Object.assign(game, { AO_CURVE, vertexAO, buildMesh, Renderer, createAtlas, createCrackAtlas, getCrackStage, computeHandPose, buildHandVertices, buildPlayerVertices, buildFallingBlockVertices });
})();
