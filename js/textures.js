(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const ATLAS_SIZE = 256, TILE_SIZE = 16, ATLAS_COLS = 16;
  const LOCAL_BASE = 'assets/textures/';
  const CDN_BASE = game.textureCdnBase ?? '';
  const TILE_SOURCES = {}, ITEM_TILE_BY_ID = {};
  const blocks = [
    'grass_block_top', 'grass_block_side', 'dirt', 'stone', 'oak_log', 'oak_log_top',
    'oak_leaves', 'sand', 'water_still', 'lava_still', 'cobblestone', 'oak_planks',
    'bricks', 'glass', 'bedrock', 'coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore',
    'obsidian', 'gravel', 'snow', 'glowstone', 'crafting_table_top', 'crafting_table_side',
    'crafting_table_front', 'furnace_top', 'furnace_side', 'furnace_front',
    'copper_ore', 'lapis_ore', 'redstone_ore', 'emerald_ore'
  ];
  blocks.forEach((name, tile) => TILE_SOURCES[tile] = { path: `block/${name}.png` });
  TILE_SOURCES[0].tint = '#79c05a';
  TILE_SOURCES[1].overlay = 'block/grass_block_side_overlay.png';
  TILE_SOURCES[1].overlayTint = '#79c05a';
  TILE_SOURCES[6].tint = '#59a93c';
  TILE_SOURCES[8].tint = '#3f76e4';
  TILE_SOURCES[8].cropFrame = TILE_SOURCES[9].cropFrame = true;

  function items(firstId, firstTile, names) {
    names.forEach((name, i) => {
      ITEM_TILE_BY_ID[firstId + i] = firstTile + i;
      const folder = name === 'white_wool' ? 'block' : 'item';
      TILE_SOURCES[firstTile + i] = { path: `${folder}/${name}.png` };
    });
  }
  items(100, 64, ['stick', 'coal', 'iron_ingot', 'gold_ingot', 'diamond', 'white_wool', 'bone', 'string', 'gunpowder']);
  items(120, 73, ['apple', 'beef', 'cooked_beef', 'porkchop', 'cooked_porkchop', 'chicken', 'cooked_chicken', 'rotten_flesh', 'bread']);
  items(109, 98, ['copper_ingot', 'lapis_lazuli', 'redstone', 'emerald']);
  ['wooden', 'stone', 'iron', 'diamond', 'golden'].forEach((material, i) => {
    items(140 + 4*i, i === 4 ? 102 : 82 + 4*i, ['pickaxe', 'axe', 'shovel', 'sword'].map(tool => `${material}_${tool}`));
  });
  ['copper', 'iron', 'golden', 'diamond'].forEach((material, i) => {
    items(160 + 4*i, 106 + 4*i, ['helmet', 'chestplate', 'leggings', 'boots'].map(slot => `${material}_${slot}`));
  });

  // Inventory icons can be requested before world.js registers the block faces.
  const blockTops = [undefined, 0, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 26,29,30,31,32];
  blockTops.forEach((tile, id) => { if (tile != null) ITEM_TILE_BY_ID[id] = tile; });
  function getTileForItem(id) {
    return game.blocks?.[id]?.top ?? ITEM_TILE_BY_ID[id];
  }

  function image(url, timeout) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const timer = timeout && setTimeout(() => {
        img.onload = img.onerror = null;
        reject(new Error('Texture request timed out'));
      }, timeout);
      // Require readable responses even if a hosted asset redirects off-origin.
      if (/^(https?:)?\/\//i.test(url) || (url.startsWith(LOCAL_BASE) && /^https?:$/.test(window.location?.protocol))) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => { if (timer) clearTimeout(timer); resolve(img); };
      img.onerror = error => { if (timer) clearTimeout(timer); reject(error); };
      img.src = url;
    });
  }

  async function load(path) {
    const bundled = game.BUNDLED_TEXTURES?.[path];
    if (bundled && window.location?.protocol === 'file:') return image(bundled);
    if (CDN_BASE) {
      try { return await image(CDN_BASE + path, 4000); }
      catch { /* Fall through to local assets. */ }
    }
    try { return await image(LOCAL_BASE + path); }
    catch (error) {
      if (!bundled) throw error;
      return image(bundled);
    }
  }

  async function loadOfficialAtlas(canvas, onUpdate) {
    const entries = Object.entries(TILE_SOURCES);
    const total = entries.length;
    if (typeof Image === 'undefined') {
      onUpdate?.(0, total);
      return { loaded: 0, failed: 0, total };
    }
    const size = TILE_SIZE;
    // A tainted canvas cannot be uploaded to WebGL. Keep the procedural atlas
    // intact until we know the browser allows reading these local files.
    const staged = window.location?.protocol === 'file:';
    const target = staged ? document.createElement('canvas') : canvas;
    if (staged) {
      target.width = canvas.width;
      target.height = canvas.height;
    }
    const ctx = target.getContext('2d');
    if (staged) ctx.drawImage(canvas, 0, 0);
    const scratch = document.createElement('canvas');
    scratch.width = scratch.height = size;
    const brush = scratch.getContext('2d', { willReadFrequently: true });
    brush.imageSmoothingEnabled = false;
    function prepare(img, tint, crop) {
      brush.clearRect(0, 0, size, size);
      if (crop) brush.drawImage(img, 0, 0, size, size, 0, 0, size, size);
      else brush.drawImage(img, 0, 0, size, size);
      if (!tint) return;
      // Multiply RGB only, retaining the exact source alpha even on water and foliage.
      const rgb = parseInt(tint.slice(1), 16);
      let pixels;
      try {
        pixels = brush.getImageData(0, 0, size, size);
      } catch (error) {
        if (error.name !== 'SecurityError') throw error;
        // Preserve transparency and some of the original shading without readback.
        brush.save();
        brush.globalCompositeOperation = 'source-atop';
        brush.globalAlpha = 0.75;
        brush.fillStyle = tint;
        brush.fillRect(0, 0, size, size);
        brush.restore();
        return;
      }
      const data = pixels.data;
      for (let i = 0; i < data.length; i += 4) {
        data[i] *= (rgb >> 16) / 255;
        data[i+1] *= ((rgb >> 8) & 255) / 255;
        data[i+2] *= (rgb & 255) / 255;
      }
      brush.putImageData(pixels, 0, 0);
    }

    const results = await Promise.allSettled(entries.map(async ([tile, source]) => {
      const [base, overlay] = await Promise.all([
        load(source.path), source.overlay && load(source.overlay)
      ]);
      const x = tile % ATLAS_COLS * size, y = Math.floor(tile / ATLAS_COLS) * size;
      prepare(base, source.tint, source.cropFrame);
      ctx.clearRect(x, y, size, size);
      ctx.drawImage(scratch, x, y);
      if (overlay) {
        prepare(overlay, source.overlayTint, false);
        ctx.drawImage(scratch, x, y);
      }
    }));
    if (staged) {
      try {
        ctx.getImageData(0, 0, 1, 1);
      } catch (error) {
        if (error.name !== 'SecurityError') throw error;
        onUpdate?.(0, total);
        return { loaded: 0, failed: total, total };
      }
      const dest = canvas.getContext('2d');
      dest.clearRect(0, 0, canvas.width, canvas.height);
      dest.drawImage(target, 0, 0);
    }
    const loaded = results.filter(result => result.status === 'fulfilled').length;
    onUpdate?.(loaded, total);
    return { loaded, failed: total - loaded, total };
  }

  game.Textures = { ATLAS_SIZE, TILE_SIZE, ATLAS_COLS, LOCAL_BASE, CDN_BASE,
    TILE_SOURCES, ITEM_TILE_BY_ID, getTileForItem, loadOfficialAtlas };
})();
