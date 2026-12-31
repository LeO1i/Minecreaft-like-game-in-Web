const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
global.window=global;
for (const name of ['math','world','particles','renderer']) require('../js/'+name+'.js');
const V=window.VoxelCraft;
const {createChunkWorkerHandler}=require('../js/chunk-worker.js');
const empty=()=>new Uint8Array(256*V.HEIGHT);

function workerMesh(world,chunk) {
  const handle=createChunkWorkerHandler(V), common={seed:world.seedText,worldRev:1};
  handle({...common,type:'reset'});
  for (const {cx,cz,data,fluid} of world.chunks.values())
    handle({...common,type:'syncChunk',cx,cz,data:data.buffer,fluid:fluid.buffer});
  const {message:{opaque,water}}=handle({...common,type:'mesh',cx:chunk.cx,cz:chunk.cz});
  return {opaque,water};
}

test('flat grass merges in all six directions, preserving winding, coverage, UV tiles and worker output',t=>{
  const w=new V.World('flat'), data=empty(),start=V.worldIndex(0,0,0);
  data.fill(V.GRASS,start,start+256);
  const chunk=w.attachChunk(-1,0,data), mesh=V.buildMesh(w,chunk);
  assert.deepEqual(workerMesh(w,chunk),mesh);
  const baseline=2*256+4*16, count=mesh.opaque.reduce((n,b)=>n+b.indices.length/6,0);
  t.diagnostic(`${baseline} → ${count} opaque quads (${(100*(1-count/baseline)).toFixed(2)}% reduction)`);
  assert(count<.4*baseline);
  const seen=new Set();
  for (const {vertices:v,indices} of mesh.opaque) for (let i=0;i<indices.length;i+=3) {
    const [a,b,c]=Array.from(indices.slice(i,i+3),n=>n*6);
    const edge=j=>[0,1,2].map(k=>v[j+k]-v[a+k]);
    const [x,y,z]=edge(b), [u,s,r]=edge(c);
    const normal=[y*r-z*s,z*u-x*r,x*s-y*u];
    const axis=normal.findIndex(Boolean),sign=Math.sign(normal[axis]);
    assert.equal(normal.filter(Boolean).length,1);
    assert.equal(Math.abs(normal[axis]),axis===1?256:16);
    seen.add(axis+':'+sign);
    for (const j of [a,b,c]) {
      assert.equal(v[j+axis],sign>0?[0,1,16][axis]:[-16,0,0][axis]);
      assert.equal(Math.floor(v[j+3]*16)+16*Math.floor(v[j+4]*16),axis===1?(sign>0?0:2):1);
      const repeatU=(v[j+3]*16%1)*64-2, repeatV=(v[j+4]*16%1)*512-1;
      assert([0,16].includes(repeatU));
      assert([0,axis===1?16:1].includes(repeatV));
    }
  }
  assert.equal(seen.size,6);
});

test('rectangles extend vertically but glass, lava and non-cube geometry remain separate',()=>{
  const w=new V.World('wall'),c=w.attachChunk(0,0,empty());
  for (const id of [V.STONE,V.GLASS,V.LAVA,V.BED,V.TORCH]) {
    c.data.fill(0);
    for (let y=0;y<3;y++) for (let x=1;x<=4;x++) c.data[V.worldIndex(x,y,1)]=id;
    const mesh=V.buildMesh(w,c), v=(id===V.GLASS?mesh.water:mesh.opaque)[0].vertices;
    assert.equal(v.length/24,id===V.STONE?6:id===V.TORCH?72:id===V.BED?54:38);
    for (let i=0;i<v.length && id!==V.STONE;i+=24) for (let k=0;k<3;k++)
      assert(Math.abs(v[i+k]-v[i+k+12])<=1);
  }
});

test('six-way block light follows a bent tunnel, stops at a seal and attenuates from 15 to zero',()=>{
  const arrays=Array(9).fill(null), data=arrays[4]=empty(), y=10-V.MIN_Y;
  data.fill(V.STONE);
  const set=(x,z,id)=>data[V.worldIndex(x,10,z)]=id;
  for (let x=1;x<=5;x++) set(x,2,V.AIR);
  for (let z=2;z<=5;z++) set(5,z,V.AIR);
  for (let x=5;x<=14;x++) set(x,5,V.AIR);
  for (const id of [V.TORCH,V.LAVA,V.GLOWSTONE,V.NETHER_PORTAL,V.END_PORTAL,V.END_CRYSTAL]) {
    set(1,2,id);
    const light=V.meshLighting(arrays);
    assert.equal(light.level(1,y,2),15);
    assert.equal(light.level(5,y,5),8);
    assert.equal(light.level(12,y,5),1);
    assert.equal(light.level(13,y,5),0);
    assert(light(5,y,5,1)>.48);
  }
  set(5,4,V.STONE);
  const sealed=V.meshLighting(arrays);
  assert.equal(sealed.level(5,y,5),0);
  assert.equal(sealed(5,y,5,1),.48);
  data[V.worldIndex(5,11,3)]=V.AIR;
  data[V.worldIndex(5,11,4)]=V.AIR;
  data[V.worldIndex(5,11,5)]=V.AIR;
  assert.equal(V.meshLighting(arrays).level(5,y,5),6);
});

test('worker and synchronous meshes agree across a lit seam with mixed AO and fluids',()=>{
  const w=new V.World('seam'),c=w.attachChunk(0,0,empty());
  w.attachChunk(1,0,empty());
  for (const [x,y,z,id] of [[14,0,4,V.STONE],[14,4,4,V.STONE],[15,1,5,V.STONE],[18,1,4,V.TORCH],[2,2,2,V.WATER]])
    w.setBlock(x,y,z,id);
  assert.deepEqual(workerMesh(w,c),V.buildMesh(w,c));
});

test('drawDynamic uploads the exact writer view and converts plain arrays',()=>{
  const uploads=[],counts=[],gl={ARRAY_BUFFER:1,createBuffer:()=>({}),bindBuffer(){},
    bufferData(target,data){if(target===1) uploads.push(data);}};
  const r=Object.assign(Object.create(V.Renderer.prototype),{gl,drawBatch:b=>counts.push(b.count)});
  const writer=V.createVertexWriter(96);
  for(let i=0;i<8;i++) writer.push(i,0,0,0,0,1);
  const view=writer.view().subarray(24);
  r.drawDynamic(view); r.drawDynamic([...view]);
  assert.equal(uploads[0],view);
  assert.deepEqual(uploads[1],view);
  assert.deepEqual(counts,[6,6]);
});

test('contact shadows project onto the nearest solid surface and skip the Void and high flight',()=>{
  const world=new V.World('shadow');
  world.attachChunk(0,0,empty());
  world.setBlock(2,-3,3,V.STONE); world.setBlock(2,-1,3,V.GRASS);
  assert.equal(V.contactShadowY(world,2.5,1.2,3.5),.015);
  assert.equal(V.contactShadowY(world,2.5,6,3.5),null);
  assert.equal(V.contactShadowY(world,4,0,3),null);
  const gl=new Proxy({},{get:()=>()=>{}}), writer=V.createVertexWriter();
  const r=Object.assign(Object.create(V.Renderer.prototype),{gl,uniforms:{},dynamicWriter:writer,drawDynamic(){}});
  r.drawShadows(world,[],{position:[2.5,0,3.5]});
  assert.equal(writer.length,24);
  assert(writer.view().every((v,i)=>i%6!==1 || v===Math.fround(.015)));
  r.drawShadows(world,[],{position:[4,0,3]});
  assert.equal(writer.length,0);
});

test('particles load before the renderer',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  assert.match(html,/<script defer src="js\/particles.js"><\/script>[\s\S]*<script defer src="js\/renderer.js">/);
});

test('terrain gets mipmaps and capped anisotropy while the crack texture stays nearest',()=>{
  const params=new Map();
  let mipmaps=0;
  const gl={TEXTURE_MIN_FILTER:1,TEXTURE_MAG_FILTER:2,NEAREST:3,NEAREST_MIPMAP_LINEAR:4,
    texParameteri:(_,key,v)=>params.set(key,v),texParameterf:(_,key,v)=>params.set(key,v),
    generateMipmap:()=>mipmaps++,getParameter:()=>16,
    getExtension:name=>name==='EXT_texture_filter_anisotropic'?{TEXTURE_MAX_ANISOTROPY_EXT:5}:null};
  V.Renderer.prototype.configureTexture.call({gl},true);
  assert.equal(mipmaps,1);
  assert.deepEqual([params.get(1),params.get(2),params.get(5)],[4,3,4]);
  params.clear();
  V.Renderer.prototype.configureTexture.call({gl});
  assert.equal(mipmaps,1);
  assert.deepEqual([params.get(1),params.get(2),params.has(5)],[3,3,false]);
});

test('cloud and particle passes reuse storage, restore uniforms and exclude submerged and other-dimension clouds',()=>{
  const state={},draws=[],writer=V.createVertexWriter(65536);
  const gl=new Proxy({uniform1f:(key,value)=>state[key]=value},{get:(o,k)=>o[k]??(()=>{})});
  const r=Object.assign(Object.create(V.Renderer.prototype),{gl,canvas:{clientWidth:640,clientHeight:480},
    dynamicWriter:writer,attributes:[],uniforms:new Proxy({},{get:(_,k)=>k}),waterSources:[],waterFaces:[],
    clouds:new V.CloudLayer(),cloudOptions:{writer,whiteTile:0},particleOptions:{writer,colorToTile:()=>0},
    drawDynamic(v){
      assert.equal(v.buffer,writer.view().buffer);
      draws.push({y:v[1],alpha:state.Alpha,tiled:state.Tiled,fluid:state.FluidAnim});
    }});
  const particles=new V.ParticleSystem();
  particles.spawn({x:1,y:1,z:1,life:1,size:.2,color:'#ffffff'});
  const draw=(dimension,liquid)=>r.draw({dimension,chunks:new Map()},[0,60,0],0,0,null,liquid,[],{time:2,particles});
  draw('overworld',false);
  assert(draws[0].y>=192 && draws[0].alpha<1);
  assert.deepEqual(draws[1],{y:Math.fround(.9),alpha:1,tiled:0,fluid:0});
  draw('overworld',V.WATER);
  draw('nether',false);
  draw('end',false);
  assert.equal(draws.filter(d=>d.y>=192).length,1);
  assert.equal(draws.filter(d=>d.y===Math.fround(.9)).length,4);
  assert.equal(state.FluidAnim,0);
  assert.equal(state.SkyPass,0);
});
