(() => {
  const game = window.VoxelCraft ??= {};
  let models = {};
  let tools = {};

  function validMap(map) {
    return map && typeof map === 'object' && !Array.isArray(map) && Object.values(map).every(Array.isArray);
  }

  function store(map, toolMap) {
    if (!validMap(map)) return null;
    models = map;
    if (validMap(toolMap)) tools = toolMap;
    return models;
  }

  function setModels(payload) {
    return store(payload?.creatures ?? payload, payload?.tools);
  }

  async function load(url = 'assets/models/creatures.json') {
    if (typeof globalThis.fetch !== 'function') return null;
    try {
      const response = await globalThis.fetch(url);
      if (response.ok === false) return null;
      const json = await response.json();
      return store(json?.creatures, json?.tools);
    } catch {
      return null;
    }
  }

  function get(species) {
    return Object.hasOwn(models, species) ? models[species] : null;
  }

  function getTool(key) {
    return key && Object.hasOwn(tools, key) ? tools[key] : null;
  }

  function buildToolVertices(key, vertexFn, { colorToTile, atlasSize = 256, bowDraw = 0, hideArrow = false } = {}) {
    const parts = getTool(key);
    if (!parts?.length || !colorToTile) return false;
    const v = 1 - 0.5 / atlasSize;
    for (const part of parts) {
      if (hideArrow && part.name?.startsWith('arrow_')) continue;
      const u = (colorToTile(part.color) + 0.5) / atlasSize;
      for (const quad of part.quads) {
        for (const [x, y, z] of quad.v) {
          let dz = 0;
          if (key === 'BOW' && bowDraw > 0) {
            if (part.name?.startsWith('arrow_')) dz = bowDraw * 0.22;
            else if (part.name === 'bow_string_u') dz = bowDraw * 0.22 * Math.max(0, Math.min(1, (0.45 - y) / 0.31));
            else if (part.name === 'bow_string_d') dz = bowDraw * 0.22 * Math.max(0, Math.min(1, (y + 0.17) / 0.31));
            else if (part.name?.startsWith('bow_up3') || part.name?.startsWith('bow_dn3') || part.name?.startsWith('bow_tip')) dz = bowDraw * 0.03;
          }
          vertexFn(x, y, z + dz, u, v, quad.s);
        }
      }
    }
    return true;
  }

  function buildEntityVertices(entity, spec, {
    time = 0, atlasSize = 256, colorToTile, flashTile = 4, whiteTile = 1, vertices = []
  } = {}) {
    const parts = get(entity.species);
    if (!parts?.length) return false;
    const start = vertices.length;
    const fuse = spec.fuseTime > 0 ? (entity.fuse || 0) / spec.fuseTime : 0;
    const h = spec.height * (1 + 0.1 * fuse);
    const c = Math.cos(entity.yaw || 0), s = Math.sin(entity.yaw || 0);
    const override = fuse > 0 && Math.sin(fuse * 32) > 0 ? whiteTile :
      entity.flash > 0 ? flashTile : null;
    const v = 1 - 0.5 / atlasSize;
    const stride = entity.moving ? Math.sin(entity.walk || 0) * 0.55 : 0;

    for (const part of parts) {
      const { anim, phase = 0, pivot: [px, py, pz] = [0, 0, 0] } = part;
      const u = ((override ?? colorToTile(part.color)) + 0.5) / atlasSize;
      // Each joint rotates in just one plane. Compute its rotation once per part.
      let plane, angle = 0, bob = 0;
      switch (anim) {
        case 'bob':
          bob = Math.sin(time * 3 + phase) * 0.04;
          break;
        case 'orbit': case 'orbit_rev':
          plane = 'xz';
          angle = time * (anim === 'orbit' ? 2.4 : -1.9) + phase;
          break;
        case 'tail':
          plane = 'xz';
          angle = Math.sin(time * 3 + phase) * 0.18;
          break;
        case 'tentacle':
          plane = 'yz';
          angle = Math.sin(time * 3.2 + phase) * 0.28;
          break;
        case 'limb_l': case 'limb_r':
          plane = 'yz';
          angle = anim === 'limb_l' ? stride : -stride;
          break;
        case 'wing_l': case 'wing_r':
          plane = 'xy';
          angle = (anim === 'wing_l' ? 1 : -1) * Math.sin(time * 5.5) * 0.48;
          break;
      }
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (const quad of part.quads) {
        for (const [x, y, z] of quad.v) {
          let lx = x, ly = y + bob, lz = z;
          if (plane === 'xz') {
            lx = px + (x - px) * cos - (z - pz) * sin;
            lz = pz + (x - px) * sin + (z - pz) * cos;
          } else if (plane === 'yz') {
            ly = py + (y - py) * cos - (z - pz) * sin;
            lz = pz + (y - py) * sin + (z - pz) * cos;
          } else if (plane === 'xy') {
            lx = px + (x - px) * cos - (y - py) * sin;
            ly = py + (x - px) * sin + (y - py) * cos;
          }
          vertices.push(entity.x + (lx * c - lz * s) * h, entity.y + ly * h,
            entity.z + (lx * s + lz * c) * h, u, v, quad.s);
        }
      }
    }
    return vertices.length > start;
  }

  if (game.BLENDER_CREATURES) setModels(game.BLENDER_CREATURES);
  game.CreatureModels = {
    load, setModels, get, getTool,
    listSpecies: () => Object.keys(models),
    listTools: () => Object.keys(tools),
    buildEntityVertices, buildToolVertices
  };
})();
