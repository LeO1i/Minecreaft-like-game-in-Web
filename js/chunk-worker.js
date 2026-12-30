(() => {
  /** @param {VoxelCraftNamespace} game */
  function createChunkWorkerHandler(game) {
    let world, revision;
    return /** @param {ChunkJob} msg */ msg=>{
      const {type,worldRev,seed,cx,cz,jobId,meshRev}=msg;
      const key=`${cx},${cz}`;
      if (worldRev<revision) return;
      if (type==='reset' || (['generate','syncChunk'].includes(type) &&
          (revision!==worldRev || (seed!==undefined && world?.seedText!==seed) || (msg.dimension && msg.dimension!==world?.dimension)))) {
        revision=worldRev;
        world=new game.World(seed,msg.dimension);
      }
      if (!world || revision!==worldRev) return;
      if (type==='generate') {
        const edits=new Map((msg.edits || []).map(([i,id,level=0])=>[i,[id,level]]));
        world.edits.set(key,edits);
        const chunk=world.load(cx,cz);
        // Only the main thread simulates fluids.
        for (const q of world.queues) q.cells.clear();
        const data=chunk.data.slice().buffer;
        return {message:{type:'generated',jobId,worldRev,cx,cz,data},transfer:[data]};
      }
      if (type==='syncChunk') {
        world.chunks.set(key,{cx,cz,data:new Uint8Array(msg.data),fluid:new Uint8Array(msg.fluid)});
      } else if (type==='unload') {
        world.chunks.delete(key);
        world.edits.delete(key);
      } else if (type==='patch') {
        const chunk=world.chunkAt(cx,cz);
        if (chunk) for (const [i,id,level] of msg.updates) {
          chunk.data[i]=id;
          chunk.fluid[i]=level;
        }
      } else if (type==='mesh') {
        const chunk=world.chunkAt(cx,cz);
        if (!chunk) return;
        const {opaque,water}=game.buildMesh(world,chunk);
        const transfer=[...opaque,...water].flatMap(b=>[b.vertices.buffer,b.indices.buffer]);
        return {message:{type:'meshed',jobId,worldRev,meshRev,cx,cz,opaque,water},transfer};
      }
    };
  }

  if (typeof self!=='undefined' && typeof importScripts==='function') {
    self.window=self;
    importScripts('math.js','world.js','renderer.js');
    const handle=createChunkWorkerHandler(self.VoxelCraft);
    self.onmessage=event=>{
      const reply=handle(event.data);
      if (reply) self.postMessage(reply.message,reply.transfer);
    };
  }
  if (typeof module!=='undefined') module.exports={createChunkWorkerHandler};
  if (typeof window!=='undefined' && window.VoxelCraft) window.VoxelCraft.createChunkWorkerHandler=createChunkWorkerHandler;
})();
