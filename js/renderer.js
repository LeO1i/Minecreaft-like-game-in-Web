(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, HEIGHT, AIR, WATER, blocks } = game;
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

  function buildMesh(world, chunk) {
    const opaque = [], water = [];
    let solidVertices = [], liquidVertices = [];
    const x0 = chunk.cx * SIZE, z0 = chunk.cz * SIZE;
    const flush = (batches, vertices) => {
      if (!vertices.length) return;
      const indices = quadIndices(vertices.length / QUAD_FLOATS);
      batches.push({ vertices: new Float32Array(vertices), indices });
    };

    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const id = chunk.data[(y * SIZE + z) * SIZE + x];
          if (id === AIR) continue;
          const wx = x0 + x, wz = z0 + z;
          const liquid = blocks[id].translucent;
          const height=blocks[id].liquid ? world.fluidHeight(wx,y,wz) : 1;
          const vertices = liquid ? liquidVertices : solidVertices;
          for (const { normal: [nx, ny, nz], points, tile, shade } of FACES) {
            if (y + ny < 0) continue;
            const neighbor = world.getBlock(wx + nx, y + ny, wz + nz);
            if (blocks[neighbor].solid && !blocks[neighbor].translucent && !(ny===1 && height<1)) continue;
            let base=0;
            if (neighbor===id) {
              if (!blocks[id].liquid || ny) continue;
              base=world.fluidHeight(wx+nx,y,wz+nz);
              if (base>=height) continue;
            }
            const tileId = nz===1 && (id===game.CRAFTING_TABLE || id===game.FURNACE) ? blocks[id].side+1 : blocks[id][tile];
            const left = (tileId % (ATLAS / TILE)) * TILE / ATLAS;
            const top = Math.floor(tileId / (ATLAS / TILE)) * TILE / ATLAS;
            const right = left + TILE / ATLAS - INSET;
            const bottom = top + TILE / ATLAS - INSET;
            const uv = [[left + INSET, bottom], [right, bottom], [right, top + INSET], [left + INSET, top + INSET]];
            for (let i = 0; i < 4; i++) {
              const [px, py, pz] = points[i];
              vertices.push(wx + px, y + (py?height:base), wz + pz, ...uv[i], blocks[id].emissive?1:shade);
            }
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
      '...+##./..#####/...+###/...+..#/...+.../...+.../...+...',
      '..###../.#####./.#####./..###../...+.../...+.../...+...',
      '...#.../..###../..###../..###../.+++++./...+.../...+...'];
    for (const color of ['#e3a767','#84868c','#e1ecf2','#21e6cd']) {
      for (const shape of tools) icons.push([color,shape,'#99552b']);
    }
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
      [177,116,59],[136,88,52],[160,103,56],[120,123,122],[95,94,99],[137,134,131]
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
          if ((tile===24 || tile===25) && (x<2 || x>13 || y<3 || y>13)) tone-=54;
          if (tile>=26 && (x===0 || y===0 || x===15 || y===15)) tone-=35;
          if (tile===28 && x>2 && x<13 && (y===4 || (y>7 && y<14))) color=[31,29,27];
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
      vec3 color = tex.rgb * vShade * uLight;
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
      game.Textures?.loadOfficialAtlas(this.atlas,()=>this.refreshAtlas());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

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

    refreshAtlas() {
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
      const gl = this.gl;
      const upload = ({ vertices, indices }) => {
        const vertex = gl.createBuffer(), index = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        return { vertex, index, count: indices.length };
      };
      const mesh = buildMesh(world, chunk);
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
    drawAnimals(animals) {
      if (!animals.length) return;
      const vertices=[];
      for (const e of animals) {
        const h=game.species[e.species].height, c=Math.cos(e.yaw),s=Math.sin(e.yaw);
        const box=(x,y,z,w,d,l,color,swing=0)=>{
          for (const face of FACES) for (const [i,j,k] of face.points) {
            const a=x+(i-.5)*w,b=z+(k-.5)*l+(1-j)*swing;
            vertices.push(e.x+(a*c-b*s)*h,e.y+(y+j*d)*h,e.z+(a*s+b*c)*h,
              ((e.flash>0?4:color)+.5)/ATLAS,1-.5/ATLAS,face.shade);
          }
        };
        const stride=e.moving ? Math.sin(e.walk)*.12 : 0;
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
      const atmosphere=underwater?null:extras.weather?.getAtmosphere(SKY);
      const sky = lava ? [.72,.22,.05] : underwater ? UNDERWATER : atmosphere?.sky??SKY;
      gl.clearColor(...sky, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const projection = game.perspective(70 * Math.PI / 180, width / height, 0.065, 120);
      const matrix = this.matrix = game.multiply(projection, game.view(eye, yaw, pitch));
      const planes = game.frustum(matrix);
      const visible = [];
      for (const chunk of world.chunks.values()) {
        const x = chunk.cx * SIZE, z = chunk.cz * SIZE;
        if (chunk.mesh && game.intersects(planes, [x, 0, z], [x + SIZE, HEIGHT, z + SIZE])) {
          visible.push(chunk);
        }
      }

      gl.useProgram(this.program);
      gl.uniformMatrix4fv(uniforms.Matrix, false, matrix);
      gl.uniform3fv(uniforms.Eye, eye);
      gl.uniform3fv(uniforms.Sky, sky);
      gl.uniform2fv(uniforms.Fog, lava ? [.5,6] : underwater ? [1, 19] : [atmosphere?.fogNear??23, atmosphere?.fogFar??46]);
      gl.uniform1f(uniforms.Light,atmosphere?.lightScale??1);
      gl.uniform1i(uniforms.Atlas, 0);
      gl.uniform1f(uniforms.Alpha, 1);
      this.attributes.forEach(attribute => gl.enableVertexAttribArray(attribute));
      for (const chunk of visible) chunk.mesh.opaque.forEach(batch => this.drawBatch(batch));
      this.drawAnimals(animals);
      if (extras.drops?.length) this.drawDrops(extras.drops,extras.time);

      this.updateWater(visible.flatMap(chunk => chunk.mesh.water), game.direction(yaw, pitch));
      gl.uniform1f(uniforms.Alpha, 0.52);
      gl.enable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      for (let i = 0; i * MAX_QUADS < this.waterFaces.length; i++) this.drawBatch(this.waterBuffers[i]);
      if (!underwater) this.drawWeather(extras.weather,eye,extras.time,world);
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
    }
  }

  Object.assign(game, { buildMesh, Renderer, createAtlas });
})();
