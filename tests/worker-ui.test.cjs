const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
for (const name of ['math','world','items','combat','hunger','weather','renderer','storage','worker-client']) {
  require('../js/'+name+'.js');
}
const V=window.VoxelCraft;
const {createChunkWorkerHandler}=require('../js/chunk-worker.js');

test('vertex AO covers all eight occupancy patterns',()=>{
  assert(Object.isFrozen(V.AO_CURVE));
  assert.deepEqual(V.AO_CURVE,[.52,.72,.86,1]);
  for (let i=0;i<8;i++) assert.equal(V.vertexAO(i>>2,i>>1&1,i&1),[3,2,2,1,2,1,0,0][i]);
});

function corner() {
  const w=new V.World('corner');
  for (const x of [-1,0]) for (const z of [0,1]) w.attachChunk(x,z,new Uint8Array(256*V.HEIGHT));
  w.setBlock(0,0,15,V.STONE);
  const c=w.chunkAt(0,0);
  const top=()=>{
    const {opaque,water}=V.buildMesh(w,c);
    const {vertices,indices}=(opaque.length?opaque:water)[0];
    // Third face of an isolated block is +Y.
    return {shades:[53,59,65,71].map(i=>vertices[i]),indices:[...indices.slice(12,18)],vertices};
  };
  return {w,c,top};
}

test('diagonal neighbor darkens one corner, flips the diagonal and keeps both triangles CCW',()=>{
  const {w,c,top}=corner();
  assert.deepEqual(top().shades,[1,1,1,1]);
  c.dirty=false;
  const rev=c.meshRev;
  w.setBlock(-1,1,16,V.STONE);
  assert(c.dirty && c.meshRev>rev);
  const {vertices:v,indices,shades}=top();
  assert.deepEqual(shades,[Math.fround(.86),1,1,1]);
  assert.deepEqual(indices,[8,9,11,9,10,11]);
  for (const i of [0,3]) {
    const [a,b,c]=indices.slice(i,i+3).map(n=>n*6);
    assert((v[b+2]-v[a+2])*(v[c]-v[a])-(v[b]-v[a])*(v[c+2]-v[a+2])>0);
  }
  w.setBlock(-1,1,15,V.STONE);
  w.setBlock(0,1,16,V.STONE);
  assert.equal(top().shades[0],Math.fround(.52));
});

test('glass and water do not occlude, and glass and glowstone ignore a nearby wall',()=>{
  const {w,top}=corner();
  for (const id of [V.GLASS,V.WATER,V.LAVA]) {
    w.setBlock(-1,1,15,id);
    assert.deepEqual(top().shades,[1,1,1,1]);
  }
  w.setBlock(-1,1,15,V.STONE);
  assert(top().shades[0]<1);
  for (const id of [V.GLASS,V.GLOWSTONE]) {
    w.setBlock(0,0,15,id);
    assert.deepEqual(top().shades,[1,1,1,1]);
  }
});

test('dense meshes restart unsigned indices every 15,000 quads and fetch only eight neighbors',()=>{
  const w=new V.World('batches'), data=new Uint8Array(256*V.HEIGHT);
  for (let y=0;y<24;y++) for (let z=0;z<16;z++) for (let x=0;x<16;x++) {
    if ((x+y+z)%2) data[V.worldIndex(x,y,z)]=V.STONE;
  }
  data[V.worldIndex(0,30,0)]=V.WATER;
  const c=w.attachChunk(0,0,data);
  let calls=0;
  w.chunkAt=()=>{calls++;};
  const {opaque,water}=V.buildMesh(w,c);
  assert.equal(calls,8);
  assert.equal(water.length,1);
  assert.deepEqual(opaque.map(b=>b.indices.length/6),[15000,3072*6-15000]);
  for (const {vertices,indices} of opaque) {
    assert(vertices instanceof Float32Array && indices instanceof Uint16Array);
    assert.equal(indices[0],0);
    assert(indices.every(i=>i<vertices.length/6));
  }
});

test('a 600 second orbit preserves noon, twilight, night and storm lighting',()=>{
  const w=new V.WeatherSystem();
  assert.equal(V.DAY_LENGTH,600);
  const noon=w.getAtmosphere();
  assert.deepEqual([noon.sky,noon.fogNear,noon.fogFar,noon.lightScale],[[.67,.82,.89],23,46,1]);
  for (const [label,light] of [['Sunset',.5],['Night',0],['Dawn',.5],['Day',1]]) {
    w.advanceDay(150);
    const a=w.getAtmosphere();
    assert.equal(a.timeLabel,label);
    assert(Math.abs(w.timeOfDay-light)<1e-9);
    assert.equal(w.timeOfDay>=.5,light>=.5);
    assert(Math.abs(Math.hypot(...a.sunDirection)-1)<1e-9);
    assert.deepEqual(a.moonDirection,a.sunDirection.map(x=>-x));
    if (light===.5) assert(a.sky[0]>.85 && a.sky[2]<.4);
    if (!light) {
      assert.deepEqual(a.sky,[.05,.07,.16]);
      assert.equal(a.lightScale,.28);
      assert(a.fogFar<noon.fogFar);
    }
  }
  for (const p of [.48,.75,.02,.25]) { w.cycleTimeOfDay(); assert.equal(w.dayPhase,p); }
  for (const intensity of [.7,1]) {
    w.intensity=intensity;
    const a=w.getAtmosphere();
    assert(a.fogNear<23 && a.fogFar<46 && a.lightScale<1 && a.celestialAlpha<1);
  }
  assert.equal(new V.WeatherSystem({timeOfDay:.3}).timeOfDay,.3);
  assert.equal(new V.WeatherSystem({dayPhase:-.25}).dayPhase,.75);
});

test('renderer draws sky quads only above water with weather, restoring depth writes',()=>{
  const quads=[],depth=[];
  const gl=new Proxy({depthMask:v=>depth.push(v)},{get:(o,k)=>o[k]??(()=>{})});
  const r=Object.assign(Object.create(V.Renderer.prototype),{gl,canvas:{clientWidth:600,clientHeight:400},
    uniforms:{},attributes:[],waterFaces:[],waterSources:[],drawDynamic:v=>{if(v.length)quads.push(v);}});
  const weather=new V.WeatherSystem();
  const draw=(liquid,extras)=>r.draw({chunks:new Map()},[0,0,0],0,0,null,liquid,[],extras);
  draw(false,{}); draw(V.WATER,{weather});
  assert.equal(quads.length,0);
  depth.length=0;
  draw(false,{weather});
  assert.deepEqual(depth.slice(0,2),[false,true]);
  assert.equal(quads.length,2);
  weather.advanceDay(300);
  draw(false,{weather});
  assert.equal(quads.length,3);
  for (const q of quads) { assert.equal(q.length,24); assert(q[1]>120); }
});

test('JSON exports sanitize and migrate legacy indexes once, rejecting malformed documents',()=>{
  const raw={version:1,seed:'old',edits:{'0,0':[[1,3]]}};
  const parsed=V.parseWorldImport(JSON.stringify(raw));
  assert(parsed.ok);
  assert.equal(parsed.snapshot.version,2);
  assert.deepEqual(parsed.snapshot.edits,{'0,0':[[V.worldIndex(1,0,0),3]]});
  const text=V.serializeWorldExport(parsed.snapshot);
  assert.equal(JSON.parse(text).format,'voxelcraft-save');
  assert.deepEqual(V.parseWorldImport(text),parsed);
  for (const text of ['{','null','{}','{"seed":"x","version":3}','{"format":"voxelcraft-save"}'])
    assert.equal(V.parseWorldImport(text).ok,false);
});

test('local and SQLite lists reconcile revisions and restore phase on import over deletions',async()=>{
  const SQL=await require('../vendor/sql-wasm.js')();
  const map=new Map([['voxelcraft.world.v1:bad','{'],['unrelated','{}']]);
  const local=new V.GameStorage(map);
  const db=new V.SqliteStorage(new SQL.Database(),undefined,local);
  const weather=new V.WeatherSystem({dayPhase:.75});
  assert.deepEqual(Object.keys(weather.exportState()),['type','intensity','timer']);
  const base={version:2,seed:'a',playSeconds:42,edits:{'0,0':[[500,1],[600,2]]},savedAt:10,
    weather:weather.exportState(),dayPhase:weather.exportDayPhase()};
  assert((await db.save(base)).ok);
  local.save({...base,seed:'b',savedAt:20});
  for (const s of [local,db]) {
    assert.deepEqual(s.listWorlds().map(w=>[w.seed,w.editCount,w.playSeconds]),[['b',2,42],['a',2,42]]);
    assert.equal(s.load('a').dayPhase,.75);
  }
  await db.pending;
  local.clear('a');
  assert.deepEqual(db.listWorlds().map(w=>w.seed),['b']);
  await db.clear('b');
  local.mirror('b',{...base,seed:'b'});
  assert.deepEqual(db.listWorlds(),[]);
  for (const s of [local,db]) {
    await s.clear('a');
    const deleted=s.timestamp('a');
    const imported=await s.importSnapshot(base);
    assert(imported.ok && imported.savedAt>deleted);
    assert.equal(s.load('a').dayPhase,.75);
  }
  db.db.close();
});

test('storage enumeration discovers preexisting browser and object saves without marking them seen',()=>{
  const entries={'voxelcraft.world.v1:one':JSON.stringify({version:1,seed:'one',savedAt:5}),
    'voxelcraft.world.v1:two':JSON.stringify({deletedAt:6}),'voxelcraft.world.v1:broken':'{'};
  for (const backend of [entries,{length:3,key:i=>Object.keys(entries)[i],getItem:key=>entries[key]}]) {
    const storage=new V.GameStorage(backend);
    assert.deepEqual(storage.listWorlds(),[{seed:'one',savedAt:5,editCount:0,playSeconds:0}]);
    assert.equal(storage.seen.size,0);
  }
});

test('a mesh request after unload is ignored and the worker remains usable',()=>{
  const handle=createChunkWorkerHandler(V);
  const send=type=>handle({type,worldRev:1,seed:'late',cx:0,cz:0});
  send('syncChunk');
  send('unload');
  assert.equal(send('mesh'),undefined);
  assert.equal(send('generate').message.type,'generated');
});

class MockWorker {
  handle=createChunkWorkerHandler(V);
  sent=[];
  replies=[];
  postMessage(msg,transfer) {
    this.sent.push(msg.type);
    const reply=this.handle(structuredClone(msg,{transfer}));
    if (!reply) return;
    const {message}=reply;
    const buffers=message.type==='generated' ? [message.data] :
      [...message.opaque,...message.water].flatMap(b=>[b.vertices.buffer,b.indices.buffer]);
    this.replies.push(structuredClone(message,{transfer:reply.transfer}));
    assert(buffers.length && buffers.every(b=>b instanceof ArrayBuffer && b.byteLength===0));
  }
  deliver() { this.onmessage({data:this.replies.shift()}); }
  terminate() { this.terminated=true; }
}

test('worker generation, neighbor sync, edits, fluid patches and transferred meshes agree with synchronous results',()=>{
  const w=new V.World('test'), worker=new MockWorker(), ready=[];
  const client=new V.ChunkWorkerClient({workerFactory:()=>worker,onMeshReady:(c,m)=>ready.push(m)});
  w.load(-1,-1);
  w.setBlock(-1,301,-1,V.STONE);
  w.setBlock(0,300,0,V.STONE);
  w.unload(0,0);
  client.reset(w);
  w.onChunkMutated=(...args)=>client.patchCell(...args);
  client.queueGenerate(w,0,0);
  client.queueGenerate(w,0,0);
  assert.equal(worker.replies.length,1);
  assert.deepEqual(new Uint8Array(worker.replies[0].data),w.generateChunkData(0,0));
  worker.deliver();
  const c=w.chunkAt(0,0);
  for (let i=0;i<2;i++) {
    client.queueMesh(w,c);
    worker.deliver();
    assert.deepEqual(ready[i],V.buildMesh(w,c));
    if (!i) w.setBlock(1,300,0,V.WATER,3);
  }
  assert.deepEqual(worker.sent,['reset','syncChunk','generate','mesh','patch','mesh']);
  client.queueMesh(w,c);
  w.setBlock(1,300,0,V.DIRT);
  worker.deliver();
  assert.equal(ready.length,2);
  client.queueMesh(w,c);
  client.unload(0,0);
  w.unload(0,0);
  worker.deliver();
  assert.equal(ready.length,2);
  client.queueGenerate(w,0,0);
  const next=new V.World('new');
  client.reset(next);
  client.queueGenerate(next,0,0);
  worker.deliver();
  assert.equal(next.chunks.size,0);
  assert.equal(client.pendingGenerate.size,1);
  worker.deliver();
  assert.deepEqual(next.chunkAt(0,0).data,next.generateChunkData(0,0));
  client.dispose();
  assert(worker.terminated);
});

test('worker creation and runtime failures select synchronous fallback',()=>{
  assert(!new V.ChunkWorkerClient().isActive());
  assert(!new V.ChunkWorkerClient({workerFactory(){throw Error('blocked');}}).isActive());
  const worker=new MockWorker(),client=new V.ChunkWorkerClient({workerFactory:()=>worker});
  worker.onerror();
  assert(!client.isActive() && worker.terminated);
});
