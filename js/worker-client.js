(() => {
  class ChunkWorkerClient {
    /** @param {{workerFactory?:()=>Worker,onMeshReady?:(chunk:ChunkData,mesh:ChunkMesh)=>void}} options */
    constructor({workerFactory,onMeshReady}={}) {
      this.enabled=false;
      this.onMeshReady=onMeshReady;
      this.worldRev=this.jobId=0;
      this.pendingGenerate=new Set();
      this.pendingMesh=new Map();
      this.jobs=new Map();
      this.synced=new Map();
      this.patches=new Map();
      this.fallbackReason=null;
      if (!workerFactory && window.location?.protocol==='file:') { this.fallbackReason='file-protocol'; return; }
      if (!workerFactory && typeof Worker!=='function') { this.fallbackReason='unsupported'; return; }
      try {
        const url=window.location?.href ? new URL('js/chunk-worker.js',window.location.href).href : 'js/chunk-worker.js';
        this.worker=workerFactory ? workerFactory() : new Worker(url);
        this.worker.onmessage=e=>this.receive(e.data);
        this.worker.onerror=this.worker.onmessageerror=()=>this.dispose();
        this.enabled=true;
      } catch { this.dispose('init-error'); }
    }

    isActive() { return this.enabled; }

    post(type,fields={},transfer=[]) {
      if (!this.enabled) return;
      try { this.worker.postMessage({type,worldRev:this.worldRev,...fields},transfer); }
      catch { this.dispose(); }
    }

    clear() {
      this.worldRev++;
      for (const queue of [this.pendingGenerate,this.pendingMesh,this.jobs,this.synced,this.patches]) queue.clear();
    }

    reset(world) {
      this.clear();
      this.world=world;
      this.post('reset',{seed:world.seedText,dimension:world.dimension});
      if (this.enabled) this.syncChunks();
    }

    syncChunks() {
      for (const [key,chunk] of this.world.chunks) {
        if (this.synced.get(key)===chunk.data) continue;
        const data=chunk.data.slice().buffer, fluid=chunk.fluid.slice().buffer;
        this.synced.set(key,chunk.data);
        this.post('syncChunk',{seed:this.world.seedText,dimension:this.world.dimension,cx:chunk.cx,cz:chunk.cz,data,fluid},[data,fluid]);
      }
    }

    queueGenerate(world,cx,cz) {
      const key=`${cx},${cz}`;
      if (!this.enabled || world!==this.world || world.chunks.has(key) || this.pendingGenerate.has(key)) return;
      const edits=Array.from(world.edits.get(key) || [],([i,[id,l]])=>[i,id,l]);
      this.pendingGenerate.add(key);
      this.jobs.set('generated:'+key,++this.jobId);
      this.post('generate',{cx,cz,seed:world.seedText,dimension:world.dimension,edits,jobId:this.jobId});
    }

    /** @param {ChunkData} chunk */
    queueMesh(world,chunk) {
      const {cx,cz,meshRev}=chunk, key=`${cx},${cz}`;
      if (!this.enabled || world!==this.world || this.pendingMesh.has(key)) return;
      this.flushPatches();
      this.syncChunks();
      this.pendingMesh.set(key,meshRev);
      this.jobs.set('meshed:'+key,++this.jobId);
      this.post('mesh',{cx,cz,meshRev,jobId:this.jobId});
    }

    patchCell(cx,cz,i,block,level) {
      if (!this.enabled) return;
      const key=`${cx},${cz}`;
      if (!this.patches.has(key)) this.patches.set(key,{cx,cz,updates:[]});
      this.patches.get(key).updates.push([i,block,level]);
    }

    flushPatches() {
      for (const patch of this.patches.values()) this.post('patch',patch);
      this.patches.clear();
    }

    unload(cx,cz) {
      const key=`${cx},${cz}`;
      this.jobs.delete('generated:'+key);
      this.jobs.delete('meshed:'+key);
      for (const queue of [this.pendingGenerate,this.pendingMesh,this.synced,this.patches]) queue.delete(key);
      this.post('unload',{cx,cz});
    }

    receive(msg) {
      const {cx,cz,type,worldRev,meshRev}=msg, key=`${cx},${cz}`, job=type+':'+key;
      if (!this.enabled || worldRev!==this.worldRev || this.jobs.get(job)!==msg.jobId) return;
      this.jobs.delete(job);
      const chunk=this.world.chunkAt(cx,cz);
      if (type==='generated') {
        this.pendingGenerate.delete(key);
        if (chunk) return;
        const data=new Uint8Array(msg.data);
        this.world.attachChunk(cx,cz,data);
        this.synced.set(key,data);
      } else if (type==='meshed') {
        this.pendingMesh.delete(key);
        if (!chunk || chunk.meshRev!==meshRev) return;
        const batches=list=>list.map(({vertices,indices})=>({
          vertices:vertices instanceof Float32Array ? vertices : new Float32Array(vertices),
          indices:indices instanceof Uint16Array ? indices : new Uint16Array(indices)
        }));
        this.onMeshReady(chunk,{opaque:batches(msg.opaque),water:batches(msg.water)});
      }
    }

    dispose(reason='runtime-error') {
      this.fallbackReason=reason;
      this.enabled=false;
      this.clear();
      this.worker?.terminate?.();
      this.worker=null;
    }
  }
  window.VoxelCraft.ChunkWorkerClient=ChunkWorkerClient;
})();
