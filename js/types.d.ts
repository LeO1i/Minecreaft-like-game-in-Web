interface BlockDef {
  portal?: 'nether'|'end';
  name: string; solid: boolean; gravity?: boolean; emissive?: boolean; unbreakable?: boolean; top?: number; side?: number; bottom?: number;
  liquid?: 'water' | 'lava'; maxLevel?: number; translucent?: boolean; torch?: boolean; bed?: boolean;
}
interface ItemStack { id: number; count: number; durability?: number }
interface ItemDef {
  id: number; name: string; maxStack: number; isBlock?: boolean; fuelTime?: number; bucketFluid?: number;
  food?: { hunger: number; saturation: number };
  tool?: { category: string; tier: number; speed: number; damage: number; durability: number };
  armor?: { slot: string; defense: number; durability: number };
}
interface ChunkData {
  cx: number; cz: number; data: Uint8Array; fluid: Uint8Array;
  maxY: number; dirty: boolean; urgent?: boolean; meshRev: number;
}
interface MeshBatch { vertices: Float32Array; indices: Uint16Array }
interface ChunkMesh { opaque: MeshBatch[]; water: MeshBatch[] }
interface CameraState {
  mode: 'first' | 'third-back' | 'third-front'; eye: number[];
  yaw: number; pitch: number; distance: number;
}
interface Atmosphere { sky: number[]; fogNear: number; fogFar: number; sunDirection: number[] }
type GameMode = 'survival' | 'creative';
interface WorldSnapshot {
  dragonDefeated?: boolean;
  dimension?: 'overworld'|'nether'|'end';
  dimensionEdits?: Record<string,WorldSnapshot['edits']>;
  dimensionChests?: Record<string,WorldSnapshot['chests']>;
  version: number; seed: string; savedAt: number; playSeconds: number; selected: number; gameMode?: GameMode;
  hotbar: number[]; inventory?: (ItemStack|null)[]; armor?: (ItemStack|null)[];
  chests?: Record<string,(ItemStack|null)[]>;
  player: { position: number[]; hp: number; yaw: number; pitch: number; bedSpawn?: number[] };
  edits: Record<string,number[][]>; dayPhase?: number; weather?: object; entities: object[]; drops?: object[];
}
type WorldRecord = (WorldSnapshot & {deletedAt?: never}) | {deletedAt: number; savedAt?: never};
interface WorldListEntry { seed: string; savedAt: number; playSeconds: number; editCount: number }
interface Recipe {
  type: 'shaped'|'shapeless'; pattern?: (number|null)[][];
  ingredients: Map<number,number>; result: ItemStack;
}
interface ChunkJob {
  dimension?: string;
  type: 'reset'|'generate'|'syncChunk'|'patch'|'mesh'|'unload'; worldRev: number;
  seed?: string; jobId?: number; cx?: number; cz?: number; meshRev?: number;
  data?: ArrayBuffer; fluid?: ArrayBuffer; edits?: number[][]; updates?: number[][];
}
interface VoxelCraftNamespace {
  blocks: BlockDef[]; ITEMS: Record<string,number>; RECIPES: Recipe[]; SMELTING_RECIPES: Record<number,number>;
  getItemDef(id: number): ItemDef | undefined;
  createStack(id: number,count?: number,durability?: number): ItemStack;
  chunkCoord(value: number): number;
  buildMesh(world: object,chunk: ChunkData): ChunkMesh;
  createChunkWorkerHandler(game: VoxelCraftNamespace): (job: ChunkJob)=>{message: object; transfer: Transferable[]} | void;
  [module: string]: any;
}
interface Window {
  initSqlJs(options: {instantiateWasm(imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance)=>void): void}): Promise<unknown>;
  VoxelCraft: VoxelCraftNamespace; webkitAudioContext?: typeof AudioContext }
