(() => {
  const game = window.VoxelCraft;
  const { CHUNK_SIZE: SIZE, HEIGHT, blocks } = game;
  const MIN_Y = game.MIN_Y ?? 0;
  const MAX_INDEX = SIZE * HEIGHT * SIZE;
  const MAX_HORIZONTAL_POSITION = 1e6;
  const VERSION = 2;
  const LEGACY_HEIGHT = 48;
  const LEGACY_MAX_INDEX = SIZE * LEGACY_HEIGHT * SIZE;
  const LEGACY_Y_OFFSET = (0 - MIN_Y) * SIZE * SIZE;
  const WORLD_PREFIX = 'voxelcraft.world.v1:';
  const LAST_SEED_KEY = 'voxelcraft.lastSeed.v1';
  const PHASES = Object.freeze({
    MENU: 'menu',
    PLAYING: 'playing',
    PAUSED: 'paused',
    DEAD: 'dead',
    LOST: 'lost'
  });

  function normalizeSeed(seed) {
    const clean = String(seed ?? '').trim();
    return clean || 'fern-ridge';
  }

  function storageKey(seed) {
    return WORLD_PREFIX + normalizeSeed(seed);
  }

  function getBackend(customBackend) {
    if (customBackend !== undefined) {
      if (!customBackend || customBackend.getItem) return customBackend;
      const map=customBackend instanceof Map;
      return {
        data:customBackend,
        getItem:k=>map ? customBackend.get(k) : customBackend[k],
        setItem:(k,v)=>map ? customBackend.set(k,v) : customBackend[k]=v,
        removeItem:k=>map ? customBackend.delete(k) : delete customBackend[k]
      };
    }
    try {
      return window.localStorage || null;
    } catch {
      return null;
    }
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isValidPlayerPosition(pos) {
    return Array.isArray(pos) && pos.length === 3 && pos.every(isFiniteNumber)
      && Math.abs(pos[0]) <= MAX_HORIZONTAL_POSITION
      && pos[1] >= MIN_Y && pos[1] <= MIN_Y + HEIGHT + 16
      && Math.abs(pos[2]) <= MAX_HORIZONTAL_POSITION;
  }

  function sanitizeEdits(raw, shift = 0) {
    const limit = shift ? LEGACY_MAX_INDEX : MAX_INDEX;
    /** @type {WorldSnapshot['edits']} */
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    for (const [chunkKey, pairs] of Object.entries(raw)) {
      if (!/^-?\d+,-?\d+$/.test(chunkKey) || !Array.isArray(pairs)) continue;
      const validPairs = [];
      for (const entry of pairs) {
        if (!Array.isArray(entry) || ![2,3].includes(entry.length)) continue;
        const [idx, blockId, level=0] = entry;
        if (Number.isInteger(idx) && idx >= 0 && idx < limit
          && Number.isInteger(blockId) && blockId >= 0 && blockId < blocks.length) {
          if (game.validLevel(blockId,level)) validPairs.push(level ? [idx+shift,blockId,level] : [idx+shift,blockId]);
        }
      }
      if (validPairs.length) clean[chunkKey] = validPairs;
    }
    return clean;
  }

  function cleanStack(stack) {
    if (!Number.isInteger(stack?.id) || !Number.isInteger(stack.count) || stack.count<1) return null;
    const def=game.getItemDef(stack.id);
    if (!def) return null;
    const wear=stack.durability;
    const equipment=def.tool??def.armor;
    if (equipment && wear!=null && (!Number.isInteger(wear) || wear<1 || wear>equipment.durability)) return null;
    return game.createStack(stack.id,Math.min(stack.count,def.maxStack),wear);
  }

  function cleanChests(raw) {
    /** @type {WorldSnapshot['chests']} */
    const chests={};
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) return chests;
    for (const [key,slots] of Object.entries(raw)) {
      if (/^-?\d+,-?\d+,-?\d+$/.test(key) && Array.isArray(slots)) {
        chests[key]=Array.from({length:27},(_,i)=>cleanStack(slots[i]));
      }
    }
    return chests;
  }

  function cleanArmor(armor) {
    return game.ARMOR_SLOTS.map((slot,i)=>{
      const stack=cleanStack(armor?.[i]);
      return game.getItemDef(stack?.id)?.armor?.slot===slot ? stack : null;
    });
  }

  function appendSnapshotDrop(drops,drop) {
    // Match DropManager.spawn: greatest age first, earliest insertion on ties.
    if (drops.length>=128) {
      const oldest=drops.reduce((a,b)=>a.age>=b.age ? a : b);
      drops.splice(drops.indexOf(oldest),1);
    }
    drops.push(drop);
  }

  /** @returns {WorldSnapshot|null} */
  function sanitizeSnapshot(raw, expectedSeed) {
    if (!raw || typeof raw !== 'object' || (raw.version !== VERSION && raw.version !== 1)) return null;
    const seed = normalizeSeed(raw.seed === undefined ? expectedSeed : raw.seed);
    if (expectedSeed !== undefined && seed !== normalizeSeed(expectedSeed)) return null;
    let selected = Number.isInteger(raw.selected) && raw.selected >= 1 && raw.selected <= 9
      ? raw.selected
      : 1;
    const legacyBlock = !raw.hotbar && selected <= 7 ? selected : null;
    if (legacyBlock) selected = game.DEFAULT_HOTBAR.indexOf(legacyBlock) + 1 || selected;
    let player = null;
    if (raw.player && typeof raw.player === 'object') {
      const pos = raw.player.position;
      if (isValidPlayerPosition(pos)
        && isFiniteNumber(raw.player.yaw) && isFiniteNumber(raw.player.pitch)) {
        player = {
          ...(raw.player.hunger!=null ? game.Hunger.createState(raw.player) : {}),
          position: [pos[0], pos[1], pos[2]],
          ...(isValidPlayerPosition(raw.player.bedSpawn) ? {bedSpawn:[...raw.player.bedSpawn]} : {}),
          yaw: raw.player.yaw,
          hp: isFiniteNumber(raw.player.hp) ? game.clamp(raw.player.hp,0,20) : 20,
          pitch: Math.max(-1.55, Math.min(1.55, raw.player.pitch))
        };
      }
    }
    const savedAt = isFiniteNumber(raw.savedAt) && raw.savedAt > 0 ? raw.savedAt : Date.now();
    const playSeconds = isFiniteNumber(raw.playSeconds) && raw.playSeconds >= 0 ? raw.playSeconds : 0;
    const entities = new Map();
    for (const e of Array.isArray(raw.entities) ? raw.entities : []) {
      if (!e || !Number.isSafeInteger(e.id) || e.id<1 || !Object.hasOwn(game.species,e.species)
        || !isValidPlayerPosition([e.x,e.y,e.z]) || !isFiniteNumber(e.yaw) || !isFiniteNumber(e.hp) || e.hp<=0) continue;
      entities.set(e.id,{id:e.id,species:e.species,x:e.x,y:e.y,z:e.z,yaw:e.yaw,hp:Math.min(e.hp,game.species[e.species].hp)});
      if (entities.size===20) break;
    }
    const survival={};
    const dimension=raw.dimension==='nether'||raw.dimension==='end'?raw.dimension:'overworld';
    /** @type {WorldSnapshot['dimensionEdits']} */
    const dimensionEdits={};
    /** @type {WorldSnapshot['dimensionChests']} */
    const dimensionChests={};
    for (const name of ['overworld','nether','end']) {
      const active=name===dimension;
      dimensionEdits[name]=sanitizeEdits(raw.dimensionEdits?.[name]??(active?raw.edits:null),raw.version===1?LEGACY_Y_OFFSET:0);
      dimensionChests[name]=cleanChests(raw.dimensionChests?.[name]??(active?raw.chests:null));
    }
    if (Array.isArray(raw.armor)) survival.armor=cleanArmor(raw.armor);
    if (Array.isArray(raw.inventory)) survival.inventory=Array.from({length:36},(_,i)=>cleanStack(raw.inventory[i]));
    if (raw.weather) survival.weather=new game.WeatherSystem(raw.weather).exportState();
    if (isFiniteNumber(raw.dayPhase)) survival.dayPhase=raw.dayPhase-Math.floor(raw.dayPhase);
    if (Array.isArray(raw.drops)) {
      survival.drops=[];
      for (const d of raw.drops) {
        if (!d || !isValidPlayerPosition([d.x,d.y,d.z]) || d.age>=300) continue;
        const stack=cleanStack({id:d.itemId,count:d.count,durability:d.durability});
        if (stack) appendSnapshotDrop(survival.drops,{itemId:stack.id,count:stack.count,durability:stack.durability??null,
          x:d.x,y:d.y,z:d.z,age:isFiniteNumber(d.age)?Math.max(0,d.age):0});
      }
    }
    return {
      ...survival,
      version: VERSION,
      entities:[...entities.values()],
      hotbar:game.DEFAULT_HOTBAR.map((fallback,i)=> {
        // Original saves used block IDs 1–7 directly as their slot numbers.
        if (legacyBlock && i+1===selected) return legacyBlock;
        const b=raw.hotbar?.[i];
        return Number.isInteger(b) && b>0 && blocks[b] ? b : fallback;
      }),
      seed,
      savedAt,
      playSeconds,
      selected,
      gameMode:raw.gameMode==='creative'?'creative':'survival',
      player,
      dimension,dimensionEdits,dimensionChests,dragonDefeated:raw.dragonDefeated===true,
      edits:dimensionEdits[dimension],chests:dimensionChests[dimension]
    };
  }

  // A deletion wins ties with a save. Keep the version seen by the player
  // separate from database refreshes caused by operations on other seeds.
  function revision(record) {
    return record?.savedAt || -(record?.deletedAt || 0);
  }

  function latestRevision(a, b) {
    if (Math.abs(a) === Math.abs(b)) return Math.min(a,b);
    return Math.abs(a) > Math.abs(b) ? a : b;
  }

  function staleSave(savedAt, seen, latest) {
    return seen !== latest || savedAt < Math.abs(latest) || savedAt === -latest && latest < 0;
  }

  function validateImport(raw) {
    if (typeof raw?.seed!=='string' || !raw.seed.trim()) return null;
    return sanitizeSnapshot(raw);
  }

  function serializeWorldExport(snapshot) {
    const clean=validateImport(snapshot);
    if (!clean) throw new Error('Invalid world snapshot');
    return JSON.stringify({format:'voxelcraft-save',exportedAt:Date.now(),snapshot:clean},null,2);
  }

  function parseWorldImport(text) {
    try {
      const raw=JSON.parse(text);
      const snapshot=validateImport(raw?.format==='voxelcraft-save' ? raw.snapshot : raw?.format===undefined ? raw : null);
      return snapshot ? {ok:true,snapshot} : {ok:false,reason:'Invalid world or unsupported save version.'};
    } catch { return {ok:false,reason:'Invalid JSON save file.'}; }
  }

  const newest=(a,b)=>b.savedAt-a.savedAt;
  class GameStorage {
    constructor(backend) {
      this.backend = getBackend(backend);
      this.seen = new Map();
    }

    isAvailable() {
      if (!this.backend) return false;
      try {
        const probe = '__voxelcraft_probe__';
        this.backend.setItem(probe, '1');
        this.backend.removeItem(probe);
        return true;
      } catch {
        return false;
      }
    }

    getLastSeed() {
      if (!this.backend) return null;
      try {
        const seed = this.backend.getItem(LAST_SEED_KEY);
        return seed ? normalizeSeed(seed) : null;
      } catch {
        return null;
      }
    }

    setLastSeed(seed) {
      if (!this.backend) return false;
      try {
        this.backend.setItem(LAST_SEED_KEY, normalizeSeed(seed));
        return true;
      } catch {
        return false;
      }
    }

    /** @returns {WorldListEntry[]} */
    listWorlds() {
      const backend=this.backend, worlds=[];
      if (!backend) return worlds;
      try {
        const keys=new Set([...this.seen.keys()].map(storageKey));
        if (typeof backend.key==='function' && Number.isInteger(backend.length)) {
          for (let i=0;i<backend.length;i++) keys.add(backend.key(i));
        } else {
          for (const source of [backend,backend.data,backend.map,backend.store]) {
            if (source) for (const k of source.keys?.() ?? Object.keys(source)) keys.add(k);
          }
        }
        for (const key of keys) {
          if (typeof key!=='string' || !key.startsWith(WORLD_PREFIX)) continue;
          const record=this.record(key.slice(WORLD_PREFIX.length));
          if (!record?.savedAt || !('seed' in record)) continue;
          const {seed,savedAt,playSeconds,edits}=record;
          worlds.push({seed,savedAt,playSeconds,editCount:Object.values(edits).reduce((n,a)=>n+a.length,0)});
        }
      } catch { /* Some origins deny enumeration. */ }
      return worlds.sort(newest);
    }

    currentRevision(seed) {
      return revision(this.record(seed));
    }

    /** @param {WorldSnapshot} snapshot @param {{expectedRevision?:number}} options */
    importSnapshot(snapshot, {expectedRevision} = {}) {
      const clean=validateImport(snapshot);
      if (!clean) return {ok:false,reason:'invalid'};
      const seed=clean.seed;
      const baseline=expectedRevision ?? this.seen.get(seed) ?? this.currentRevision(seed);
      const result=this.writeSnapshot(clean,undefined,baseline);
      return result.ok ? {...result,seed} : result;
    }

    save(snapshot) {
      const clean = sanitizeSnapshot({ ...snapshot, version: VERSION }, snapshot?.seed);
      if (!clean) return { ok: false, reason: 'invalid' };
      return this.writeSnapshot(clean,snapshot?.savedAt);
    }

    writeSnapshot(clean,savedAt,importBaseline) {
      if (!this.backend) return { ok: false, reason: 'unavailable' };
      try {
        const current = this.currentRevision(clean.seed);
        const stale = importBaseline === undefined
          ? staleSave(savedAt, this.seen.get(clean.seed) ?? current, current)
          : importBaseline !== current;
        if (stale) return {ok:false,reason:'stale'};
        clean.savedAt = Math.max(clean.savedAt, Math.abs(current) + 1);
        this.backend.setItem(storageKey(clean.seed), JSON.stringify(clean));
        this.seen.set(clean.seed, clean.savedAt);
        this.setLastSeed(clean.seed);
        return { ok: true, savedAt: clean.savedAt };
      } catch (error) {
        const quota = error && (error.name === 'QuotaExceededError' || error.code === 22);
        return { ok: false, reason: quota ? 'quota' : 'error', error };
      }
    }

    /** @returns {WorldRecord|null} */
    record(seed) {
      if (!this.backend) return null;
      try {
        const raw = this.backend.getItem(storageKey(seed));
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (isFiniteNumber(entry?.deletedAt)) return { deletedAt: entry.deletedAt };
        // Untimed legacy data may initialize an empty seed, but must not appear
        // newer on every read and override a dated save or deletion.
        if (entry && (!isFiniteNumber(entry.savedAt) || entry.savedAt <= 0)) entry.savedAt = 1;
        return sanitizeSnapshot(entry, normalizeSeed(seed));
      } catch {
        return null;
      }
    }

    load(seed) {
      const record = this.record(seed);
      this.seen.set(normalizeSeed(seed), revision(record));
      return record?.savedAt ? record : null;
    }

    timestamp(seed) {
      const record = this.record(seed);
      return record?.savedAt || record?.deletedAt || 0;
    }

    mirror(seed, record) {
      if (!this.backend) return false;
      try {
        this.backend.setItem(storageKey(seed), JSON.stringify(record));
        return true;
      } catch { return false; }
    }

    clear(seed) {
      if (!this.backend) return false;
      const deletedAt = Math.max(Date.now(), this.timestamp(seed) + 1);
      if (!this.mirror(seed, {deletedAt})) return false;
      this.seen.set(normalizeSeed(seed), -deletedAt);
      return true;
    }
  }

  const STALE_IMPORT = Symbol('stale import');
  class SqliteStorage {
    static async open(legacy) {
      // Fail before entering Emscripten's detached async loader on blocked WASM.
      const response = await fetch('vendor/sql-wasm.wasm');
      if (!response.ok) throw new Error('SQLite WASM unavailable');
      const module = await WebAssembly.compile(await response.arrayBuffer());
      const SQL = await new Promise((resolve, reject) => {
        window.initSqlJs({
          instantiateWasm(imports, ready) {
            try { ready(new WebAssembly.Instance(module, imports)); }
            catch (error) { reject(error); }
          }
        }).then(resolve, reject);
      });
      const backend=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('voxelcraft_sqlite_v1',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('db');
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
        request.onblocked=()=>reject(new Error('IndexedDB is blocked'));
      });
      return this.connect(SQL,backend,legacy);
    }

    static async connect(SQL, backend, legacy) {
      const storage = new SqliteStorage(new SQL.Database(), undefined, legacy);
      storage.backend = backend;
      await storage.commit(copy => {
        // Discard orphaned inventory from older databases, including tied deletions.
        copy.db.run(`DELETE FROM meta WHERE key GLOB 'survival:*' AND NOT EXISTS (
          SELECT 1 FROM worlds w LEFT JOIN meta d ON d.key = 'deleted:' || w.seed
          WHERE w.seed = substr(meta.key, 10) AND w.saved_at > COALESCE(CAST(d.value AS INTEGER), 0)
        )`);
      });
      return storage;
    }

    // IndexedDB serializes readwrite transactions on this store across all tabs.
    // The transform must run synchronously in onsuccess to keep the lock until put.
    transact(transform) {
      if (!this.backend) return this.write(transform(this.db.export()));
      return new Promise((resolve, reject) => {
        const tx = this.backend.transaction('db', 'readwrite');
        const store = tx.objectStore('db');
        const request = store.get('main');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error('SQLite commit aborted'));
        request.onsuccess = () => {
          try { store.put(transform(request.result), 'main'); }
          catch (error) { tx.abort(); reject(error); }
        };
      });
    }

    openCopy(bytes) {
      const Database = this.db.constructor;
      let db;
      try {
        db = new Database(bytes);
        if (bytes) {
          if (db.exec('PRAGMA quick_check')[0]?.values[0][0] !== 'ok') throw new Error('Corrupt database');
          const schema = {
            meta: 'key,value',
            worlds: 'seed,saved_at,play_seconds,selected_slot,hotbar_json,player_x,player_y,player_z,player_yaw,player_pitch,player_hp',
            block_edits: 'seed,chunk_key,cell_index,block_id,fluid_level',
            world_entities: 'seed,entity_id,species,x,y,z,yaw,hp'
          };
          for (const [table, columns] of Object.entries(schema)) {
            const actual = db.exec(`PRAGMA table_info(${table})`)[0]?.values.map(row => row[1]);
            if (actual?.join(',') !== columns) throw new Error('Invalid schema');
          }
        }
      } catch {
        db?.close();
        db = new Database();
      }
      return new SqliteStorage(db, undefined, this.legacy);
    }

    /** @param {(bytes:Uint8Array)=>Promise<void>} write */
    constructor(db,write=async()=>{},legacy=new GameStorage()) {
      /** @type {IDBDatabase} */
      this.backend=null;
      this.db=db;
      this.write=write;
      this.legacy=legacy;
      this.pending=Promise.resolve();
      this.seen=new Map();
      db.run(`CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        INSERT OR IGNORE INTO meta VALUES ('schema_version','2');
        CREATE TABLE IF NOT EXISTS worlds(seed TEXT PRIMARY KEY,saved_at INTEGER NOT NULL,play_seconds REAL NOT NULL,
          selected_slot INTEGER NOT NULL,hotbar_json TEXT NOT NULL,player_x REAL,player_y REAL,player_z REAL,
          player_yaw REAL,player_pitch REAL,player_hp REAL NOT NULL DEFAULT 20);
        CREATE TABLE IF NOT EXISTS block_edits(seed TEXT NOT NULL,chunk_key TEXT NOT NULL,cell_index INTEGER NOT NULL,
          block_id INTEGER NOT NULL,fluid_level INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(seed,chunk_key,cell_index));
        CREATE TABLE IF NOT EXISTS world_entities(seed TEXT NOT NULL,entity_id INTEGER NOT NULL,species TEXT NOT NULL,
          x REAL NOT NULL,y REAL NOT NULL,z REAL NOT NULL,yaw REAL NOT NULL,hp REAL NOT NULL,PRIMARY KEY(seed,entity_id));`);
      // Direct opens and every staged commit use this constructor. Upgrade all seeds together.
      if (this.rows('SELECT value FROM meta WHERE key=?','schema_version')[0]?.[0] === '1') {
        db.run('BEGIN');
        try {
          db.run('DELETE FROM block_edits WHERE cell_index < 0 OR cell_index >= ?', [LEGACY_MAX_INDEX]);
          db.run('UPDATE block_edits SET cell_index = cell_index + ? WHERE cell_index >= 0 AND cell_index < ?',
            [LEGACY_Y_OFFSET, LEGACY_MAX_INDEX]);
          db.run("UPDATE meta SET value='2' WHERE key='schema_version'");
          db.run('COMMIT');
        } catch (error) {
          db.run('ROLLBACK');
          throw error;
        }
      }
    }

    commit(mutate) {
      const operation = this.pending.then(async () => {
        /** @type {SqliteStorage} */
        let staged;
        let result;
        try {
          await this.transact(bytes => {
            staged = this.openCopy(bytes);
            result = mutate(staged);
            return staged.db.export();
          });
        } catch (error) {
          staged?.db.close();
          throw error;
        }
        this.db.close();
        this.db = staged.db;
        return result;
      });
      this.pending = operation.catch(() => {});
      return operation;
    }
    isAvailable(){ return true; }
    rows(sql,seed){ return this.db.exec(sql,[seed])[0]?.values || []; }
    getLastSeed(){ return this.rows('SELECT value FROM meta WHERE key=?','last_seed')[0]?.[0] || this.legacy.getLastSeed(); }
    async setLastSeed(seed){
      try {
        await this.commit(copy => { copy.db.run('INSERT OR REPLACE INTO meta VALUES (?,?)',['last_seed',normalizeSeed(seed)]); });
        this.legacy.setLastSeed(seed);
        return true;
      } catch { return false; }
    }
    /** @returns {WorldRecord|null} */
    record(seed){
      const row=this.rows('SELECT * FROM worlds WHERE seed=?',seed)[0];
      const deletedAt = Number(this.rows('SELECT value FROM meta WHERE key=?','deleted:'+seed)[0]?.[0]);
      if (!row || deletedAt >= row[1]) {
        return deletedAt ? {deletedAt} : null;
      }
      const [,savedAt,playSeconds,selected,json,x,y,z,yaw,pitch,hp]=row;
      let hotbar;
      try { hotbar=JSON.parse(json); } catch { /* use defaults */ }
      const edits=Object.create(null);
      for (const [,k,i,b,l] of this.rows('SELECT * FROM block_edits WHERE seed=?',seed)) (edits[k]??=[]).push([i,b,l]);
      const entities=this.rows('SELECT * FROM world_entities WHERE seed=?',seed).map(([,id,species,x,y,z,yaw,hp])=>({id,species,x,y,z,yaw,hp}));
      let extra;
      try { extra=JSON.parse(this.rows('SELECT value FROM meta WHERE key=?','survival:'+seed)[0]?.[0] ?? '{}'); }
      catch { /* Recover the base world if supplementary data is corrupt. */ }
      return sanitizeSnapshot({version:VERSION,seed,savedAt,playSeconds,selected,hotbar,entities,edits,
        dimension:extra?.dimension,dragonDefeated:extra?.dragonDefeated,dimensionEdits:extra?.dimensionEdits,dimensionChests:extra?.dimensionChests,
        inventory:extra?.inventory,armor:extra?.armor,weather:extra?.weather,dayPhase:extra?.dayPhase,drops:extra?.drops,
        gameMode:extra?.gameMode,chests:extra?.chests,player:{...extra?.vitals,bedSpawn:extra?.bedSpawn,position:[x,y,z],yaw,pitch,hp}},seed);
    }
    revision(seed) {
      const saved = this.rows('SELECT saved_at FROM worlds WHERE seed=?',seed)[0]?.[0] || 0;
      const deleted = Number(this.rows('SELECT value FROM meta WHERE key=?','deleted:'+seed)[0]?.[0]) || 0;
      return latestRevision(saved,-deleted);
    }
    currentRevision(seed) {
      seed=normalizeSeed(seed);
      return latestRevision(this.revision(seed),this.legacy.currentRevision(seed));
    }
    timestamp(seed) {
      return Math.abs(this.revision(seed));
    }

    /** @returns {WorldListEntry[]} */
    listWorlds() {
      const worlds=new Map();
      const rows=this.db.exec(`SELECT w.seed,w.saved_at,w.play_seconds,
        (SELECT COUNT(*) FROM block_edits b WHERE b.seed=w.seed)
        FROM worlds w LEFT JOIN meta d ON d.key='deleted:' || w.seed
        WHERE w.saved_at>COALESCE(CAST(d.value AS INTEGER),0)`)[0]?.values || [];
      for (const [seed,savedAt,playSeconds,editCount] of rows) {
        if (latestRevision(savedAt,revision(this.legacy.record(seed)))===savedAt)
          worlds.set(seed,{seed,savedAt,playSeconds,editCount});
      }
      for (const local of this.legacy.listWorlds()) {
        if (!worlds.has(local.seed) && latestRevision(this.revision(local.seed),local.savedAt)===local.savedAt)
          worlds.set(local.seed,local);
      }
      return [...worlds.values()].sort(newest);
    }

    load(seed) {
      seed = normalizeSeed(seed);
      let current = this.record(seed);
      const local = this.legacy.record(seed);
      const sql = revision(current), fallbackVersion = revision(local);
      if (latestRevision(sql,fallbackVersion) !== sql) {
        current = local;
        // Recheck after acquiring the write lock: another tab may have saved since load.
        this.commit(copy => {
          const fallback = this.legacy.record(seed);
          const latest = copy.revision(seed);
          if (fallback && latestRevision(latest,revision(fallback)) !== latest) copy.replace(seed, fallback);
        });
      } else if (sql !== fallbackVersion) this.legacy.mirror(seed, current);
      this.seen.set(seed,revision(current));
      return current?.savedAt ? current : null;
    }

    replace(seed, s) {
      this.db.run('DELETE FROM meta WHERE key=?',['survival:'+seed]);
      for (const table of ['worlds','block_edits','world_entities']) this.db.run(`DELETE FROM ${table} WHERE seed=?`,[seed]);
      if (s.deletedAt) {
        this.db.run('INSERT OR REPLACE INTO meta VALUES (?,?)',['deleted:'+seed,String(s.deletedAt)]);
        return;
      }
      this.db.run('DELETE FROM meta WHERE key=?',['deleted:'+seed]);
      const p = s.player;
      const vitals=p?.hunger!=null ? game.Hunger.createState(p) : undefined;
      if (s.dimension || s.gameMode==='creative' || s.chests || p?.bedSpawn || s.inventory || s.armor || s.weather || s.dayPhase!=null || s.drops || vitals) {
        // The active dimension still uses block_edits and the original chest field.
        const dimensionEdits={...s.dimensionEdits}, dimensionChests={...s.dimensionChests};
        delete dimensionEdits[s.dimension];
        delete dimensionChests[s.dimension];
        this.db.run('INSERT INTO meta VALUES (?,?)',['survival:'+seed,
          JSON.stringify({gameMode:s.gameMode,chests:s.chests,bedSpawn:p?.bedSpawn,inventory:s.inventory,armor:s.armor,
            dimension:s.dimension,dragonDefeated:s.dragonDefeated,dimensionEdits,dimensionChests,
            weather:s.weather,dayPhase:s.dayPhase,drops:s.drops,vitals})]);
      }
      this.db.run('INSERT INTO worlds VALUES (?,?,?,?,?,?,?,?,?,?,?)',[seed,s.savedAt,s.playSeconds,s.selected,JSON.stringify(s.hotbar),
        ...(p?.position||[null,null,null]),p?.yaw??null,p?.pitch??null,p?.hp??20]);
      const stmt=this.db.prepare('INSERT OR REPLACE INTO block_edits VALUES (?,?,?,?,?)');
      try {
        for (const [key,pairs] of Object.entries(s.edits)) for (const [i,b,l=0] of pairs) stmt.run([seed,key,i,b,l]);
      } finally { stmt.free(); }
      for (const e of s.entities) this.db.run('INSERT INTO world_entities VALUES (?,?,?,?,?,?,?,?)',[seed,e.id,e.species,e.x,e.y,e.z,e.yaw,e.hp]);
    }

    async writeRecord(seed, record, field, savedAt, importBaseline) {
      if (importBaseline===undefined && !this.seen.has(seed)) this.seen.set(seed,this.revision(seed));
      const written = await this.commit(copy => {
        const latest = copy.currentRevision(seed);
        if (importBaseline!==undefined) {
          if (latest!==importBaseline) throw STALE_IMPORT;
        } else if (record.savedAt && staleSave(savedAt,this.seen.get(seed),latest)) return false;
        record[field] = Math.max(record[field], Math.abs(latest)+1);
        copy.replace(seed,record);
        if (record.savedAt) copy.db.run('INSERT OR REPLACE INTO meta VALUES (?,?)',['last_seed',seed]);
        return true;
      });
      if (!written) return false;
      this.seen.set(seed,revision(record));
      const local = revision(this.legacy.record(seed));
      if (latestRevision(local,revision(record)) !== local) this.legacy.mirror(seed,record);
      return true;
    }

    async clear(seed) {
      try {
        await this.writeRecord(normalizeSeed(seed), {deletedAt:Date.now()}, 'deletedAt');
        return true;
      } catch { return false; }
    }

    /** @param {WorldSnapshot} snapshot @param {{expectedRevision?:number}} options */
    async importSnapshot(snapshot, {expectedRevision} = {}) {
      const clean=validateImport(snapshot);
      if (!clean) return {ok:false,reason:'invalid'};
      try {
        const baseline=expectedRevision ?? this.seen.get(clean.seed) ?? this.currentRevision(clean.seed);
        await this.writeRecord(clean.seed,clean,'savedAt',undefined,baseline);
        this.legacy.setLastSeed(clean.seed);
        return {ok:true,seed:clean.seed,savedAt:clean.savedAt};
      } catch (error) {
        return error===STALE_IMPORT ? {ok:false,reason:'stale'} : {ok:false,error};
      }
    }

    async save(snapshot) {
      try {
        const s = sanitizeSnapshot({...snapshot,version:VERSION},snapshot.seed);
        if (!await this.writeRecord(s.seed,s,'savedAt',snapshot.savedAt)) return {ok:false,reason:'stale'};
        this.legacy.setLastSeed(s.seed);
        return {ok:true,savedAt:s.savedAt};
      } catch(error) { return {ok:false,error}; }
    }
  }

  class GameState {
    /** @param {Partial<WorldSnapshot> & {restored?:boolean}} options */
    constructor({ seed, dimension='overworld',dragonDefeated=false,dimensionEdits={},dimensionChests={},chests={},gameMode='survival', selected = 1, playSeconds = 0, savedAt = null, restored = false } = {}) {
      /** @type {GameMode} */
      this.gameMode=gameMode==='creative'?'creative':'survival';
      /** @type {typeof PHASES[keyof typeof PHASES]} */
      this.phase = PHASES.MENU;
      /** @type {WorldSnapshot['inventory']} */
      this.inventory=undefined;
      this.dimension=dimension;
      this.dragonDefeated=dragonDefeated;
      this.dimensionEdits={...dimensionEdits};
      this.dimensionChests={...dimensionChests};
      this.chests=this.dimensionChests[dimension]??chests;
      /** @type {WorldSnapshot['armor']} */
      this.armor=undefined;
      this.seed = normalizeSeed(seed);
      this.selected = selected;
      this.hotbar=[...game.DEFAULT_HOTBAR];
      this.playSeconds = playSeconds;
      this.savedAt = savedAt;
      this.restored = restored;
      this.dirty = false;
      this.played = false;
      this.listeners = new Set();
    }

    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    emit() {
      for (const listener of this.listeners) listener(this);
    }

    setPhase(phase) {
      if (this.phase === phase) return;
      this.phase = phase;
      if (phase === PHASES.PLAYING) this.played = true;
      this.emit();
    }

    setSelected(id) {
      if (this.selected === id) return;
      this.selected = id;
      this.dirty = true;
      this.emit();
    }

    markDirty() {
      if (this.dirty) return;
      this.dirty = true;
      this.emit();
    }

    markSaved(savedAt) {
      this.savedAt = savedAt;
      this.dirty = false;
      this.emit();
    }

    tick(dt) {
      if (this.phase === PHASES.PLAYING && dt > 0 && dt < 1) {
        this.playSeconds += dt;
      }
    }

    switchDimension(world,player,destination,respawning=false) {
      const from=this.dimension;
      this.dimensionEdits[from]=world.exportEdits();
      this.dimensionChests[from]=this.chests;
      const next=new game.World(this.seed,destination);
      next.importEdits(this.dimensionEdits[destination],true);
      let position;
      if (respawning) {
        // Player.respawn resolves the bed in the restored Overworld.
        position=player.position;
      } else if (destination==='nether' || from==='nether') {
        const scale=destination==='nether'?1/8:8;
        position=next.portalArrival(player.position[0]*scale,player.position[2]*scale);
      } else if (destination==='overworld' && player.bedSpawn) {
        const [x,y,z]=player.bedSpawn.map(Math.floor);
        next.load(game.chunkCoord(x),game.chunkCoord(z));
        if (next.getBlock(x,y,z)===game.BED && !next.isSolid(x,y+1,z) && !next.isSolid(x,y+2,z)) position=[...player.bedSpawn];
      }
      this.dimension=destination;
      this.chests=this.dimensionChests[destination]??{};
      Object.assign(player,{position:position??next.spawn(),vx:0,vz:0,verticalSpeed:0,fallDistance:0,grounded:false,
        portalCooldown:3,portalTimer:0,insidePortal:true,voidTime:0});
      return next;
    }

    /** @returns {WorldSnapshot} */
    snapshot(world, player, animals, weather, drops) {
      const edits=world.exportEdits(),chests=cleanChests(this.chests);
      return {
        dimension:this.dimension,
        dragonDefeated:this.dragonDefeated,
        dimensionEdits:{...this.dimensionEdits,[this.dimension]:edits},
        dimensionChests:{...this.dimensionChests,[this.dimension]:chests},
        version: VERSION,
        seed: this.seed,
        savedAt: Date.now(),
        playSeconds: Math.round(this.playSeconds * 10) / 10,
        selected: this.selected,
        gameMode:this.gameMode,
        hotbar:[...this.hotbar],
        inventory:this.inventory?.map(stack=>stack && {...stack}),
        chests,
        armor:cleanArmor(this.armor??player.armor),
        weather:weather?.exportState(),
        dayPhase:weather?.exportDayPhase?.(),
        drops:drops?.exportDrops(),
        entities:animals?.entities.map(({id,species,x,y,z,yaw,hp})=>({id,species,x,y,z,yaw,hp})) || [],
        player: {
          ...player.hunger,
          hp:player.hp,
          // Save void falls at the world boundary so validation retains HP and the bed spawn.
          position: [player.position[0],Math.max(MIN_Y,player.position[1]),player.position[2]],
          ...(player.bedSpawn ? {bedSpawn:[...player.bedSpawn]} : {}),
          yaw: player.yaw,
          pitch: player.pitch
        },
        edits
      };
    }
  }

  for (const Store of [GameStorage,SqliteStorage]) Object.assign(Store.prototype,{serializeWorldExport,parseWorldImport});
  Object.assign(game, {
    serializeWorldExport,parseWorldImport,
    STORAGE_VERSION: VERSION,
    PHASES,
    normalizeSeed,
    isValidPlayerPosition,
    appendSnapshotDrop,
    GameStorage,
    SqliteStorage,
    GameState
  });
})();
