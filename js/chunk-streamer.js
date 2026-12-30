(() => {
  const {chunkCoord}=window.VoxelCraft;
  const RADIUS=3;
  class ChunkStreamer {
    /** @param {{workerFactory?:()=>Worker, onMeshReady?:(chunk:ChunkData,mesh:ChunkMesh)=>void, game?:VoxelCraftNamespace}} options */
    constructor({workerFactory,onMeshReady,game=window.VoxelCraft}={}) {
      this.game=game;
      this.chunkWorkers=new game.ChunkWorkerClient({workerFactory,onMeshReady:onMeshReady ?? ((chunk,mesh)=>this.renderer.uploadMesh(chunk,mesh))});
    }
    /** Load the saved spawn neighborhood before checking collision bounds.
     * @param {number[]} pos @returns {boolean} */
    isSafePlayerPosition(targetWorld, pos) {
      const {isValidPlayerPosition,overlapsBlock}=this.game;
      if (!isValidPlayerPosition(pos)) return false;
      const cx = chunkCoord(pos[0]), cz = chunkCoord(pos[2]);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) targetWorld.load(cx + dx, cz + dz);
      }
      const minX = Math.floor(pos[0] - 0.3), maxX = Math.floor(pos[0] + 0.3);
      const minY = Math.floor(pos[1]), maxY = Math.floor(pos[1] + 1.8);
      const minZ = Math.floor(pos[2] - 0.3), maxZ = Math.floor(pos[2] + 0.3);
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            if (targetWorld.isSolid(x, y, z) && overlapsBlock(pos, x, y, z)) return false;
          }
        }
      }
      return true;
    }

    /** @returns {{mode:'worker'|'sync',reason:string|null}} */
    getStatus() {
      return this.chunkWorkers.isActive() ? {mode:'worker',reason:null} : {mode:'sync',reason:this.chunkWorkers.fallbackReason};
    }
    reset(world) {
      this.centerX=this.centerZ=this.nearby=undefined;
      this.chunkWorkers.reset(world);
      world.onChunkMutated=this.chunkWorkers.isActive() ? (...args)=>this.chunkWorkers.patchCell(...args) : null;
    }
    disposeLoadedChunks(world,renderer) {
      if (!world) return;
      world.onChunkMutated=null;
      for (const chunk of world.chunks.values()) renderer.dispose(chunk);
      this.centerX = undefined;
      this.centerZ = undefined;
      this.nearby = undefined;
    }
    markUrgentEdit(world,x,z) {
      // The one-block AO neighborhood includes the diagonal at chunk corners.
      for (let cx=chunkCoord(x-1); cx<=chunkCoord(x+1); cx++) {
        for (let cz=chunkCoord(z-1); cz<=chunkCoord(z+1); cz++) {
          const chunk=world.chunkAt(cx,cz);
          if (chunk) chunk.urgent=true;
        }
      }
    }

    /** @param {number[]} playerPosition */
    stream(world,renderer,playerPosition) {
      this.renderer=renderer;
      const {chunkWorkers}=this;
      const start = performance.now();
      const cx = chunkCoord(playerPosition[0]), cz = chunkCoord(playerPosition[2]);
      if (this.centerX !== cx || this.centerZ !== cz) {
        this.centerX = cx;
        this.centerZ = cz;
        this.nearby = [];
        for (let dz = -RADIUS; dz <= RADIUS; dz++) {
          for (let dx = -RADIUS; dx <= RADIUS; dx++) {
            this.nearby.push({ x: cx + dx, z: cz + dz, distance: dx * dx + dz * dz });
          }
        }
        this.nearby.sort((a, b) => a.distance - b.distance);
        for (const chunk of world.chunks.values()) {
          if (Math.max(Math.abs(chunk.cx - cx), Math.abs(chunk.cz - cz)) > RADIUS) {
            renderer.dispose(chunk);
            chunkWorkers?.unload(chunk.cx,chunk.cz);
            world.unload(chunk.cx, chunk.cz);
          }
        }
      }
      for (const chunk of world.chunks.values()) {
        if (!chunk.urgent) continue;
        if (chunk.dirty) renderer.rebuild(world,chunk);
        chunk.urgent=false;
      }
      if (chunkWorkers?.isActive()) {
        for (const key of chunkWorkers.pendingGenerate) {
          const [x,z]=key.split(',').map(Number);
          if (Math.max(Math.abs(x-cx),Math.abs(z-cz))>RADIUS) chunkWorkers.unload(x,z);
        }
        chunkWorkers.flushPatches();
        for (const {x,z} of this.nearby) {
          const chunk=world.chunkAt(x,z);
          if (!chunk) {
            if (chunkWorkers.pendingGenerate.size<2) chunkWorkers.queueGenerate(world,x,z);
          } else if (chunk.dirty && chunkWorkers.pendingMesh.size<3) chunkWorkers.queueMesh(world,chunk);
        }
        return;
      }
      let meshes = 2;
      for (const { x, z } of this.nearby) {
        if (!world.chunkAt(x, z)) {
          world.load(x, z);
          if (performance.now() - start > 6) return;
          break;
        }
      }
      for (const { x, z } of this.nearby) {
        const chunk = world.chunkAt(x, z);
        if (chunk?.dirty) {
          renderer.rebuild(world, chunk);
          if (--meshes === 0 || performance.now() - start > 6) break;
        }
      }
    }
  }
  window.VoxelCraft.ChunkStreamer=ChunkStreamer;
})();
