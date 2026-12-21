(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const ITEMS = {}, ITEM_DEFS = {}, BLOCK_MINING = {};

  function define(id, key, properties = {}) {
    const name = key.toLowerCase().split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
    ITEMS[key] = id;
    ITEM_DEFS[id] = { id, name, key, maxStack: 64, isBlock: false, tile: null, ...properties };
  }

  for (let id = 1; id <= 23; id++) {
    const block = game.blocks[id];
    const name = block?.name ?? (id === 22 ? 'Crafting Table' : 'Furnace');
    define(id, name.toUpperCase().replaceAll(' ', '_'), { name, isBlock: true, tile: block?.side ?? null });
  }
  ['STICK', 'COAL', 'IRON_INGOT', 'GOLD_INGOT', 'DIAMOND', 'WOOL', 'BONE', 'STRING', 'GUNPOWDER']
    .forEach((key, i) => define(100 + i, key));
  ITEM_DEFS[ITEMS.COAL].fuelTime = 80;
  ITEM_DEFS[ITEMS.PLANKS].fuelTime = 15;
  ITEM_DEFS[ITEMS.WOOD].fuelTime = 15;
  ITEM_DEFS[ITEMS.STICK].fuelTime = 5;

  const foods = [
    ['APPLE', 4, 2.4], ['RAW_BEEF', 3, 1.8], ['COOKED_BEEF', 8, 12.8],
    ['RAW_PORKCHOP', 3, 1.8], ['COOKED_PORKCHOP', 8, 12.8], ['RAW_CHICKEN', 2, 1.2],
    ['COOKED_CHICKEN', 6, 7.2], ['ROTTEN_FLESH', 4, 0.8], ['BREAD', 5, 6]
  ];
  foods.forEach(([key, hunger, saturation], i) => define(120 + i, key, { food: { hunger, saturation } }));

  const tiers = [['WOOD', 59], ['STONE', 131], ['IRON', 250], ['DIAMOND', 1561]];
  const categories = [['pickaxe', 2], ['axe', 3], ['shovel', 1.5], ['sword', 4]];
  tiers.forEach(([material, durability], i) => {
    const tier = i + 1;
    categories.forEach(([category, baseDamage], j) => {
      define(140 + 4 * i + j, `${material}_${category.toUpperCase()}`, {
        maxStack: 1, tool: { category, tier, speed: 2 * tier, durability, damage: baseDamage + i }
      });
    });
  });

  function mining(id, hardness, tool = null, minTier = 0, dropId = id) {
    BLOCK_MINING[id] = { hardness, tool, minTier, dropId, dropCount: dropId === null ? 0 : 1 };
  }
  const I = ITEMS;
  mining(I.GRASS, 0.6, 'shovel', 0, I.DIRT);
  for (const id of [I.DIRT, I.SAND, I.SNOW]) mining(id, 0.5, 'shovel');
  mining(I.GRAVEL, 0.6, 'shovel');
  mining(I.STONE, 1.5, 'pickaxe', 1, I.COBBLESTONE);
  for (const id of [I.COBBLESTONE, I.BRICKS, I.FURNACE]) mining(id, 2, 'pickaxe', 1);
  for (const id of [I.WOOD, I.PLANKS, I.CRAFTING_TABLE]) mining(id, 2, 'axe');
  mining(I.LEAVES, 0.2, null, 0, I.APPLE);
  mining(I.GLASS, 0.3);
  mining(I.GLOWSTONE, 0.3);
  mining(I.COAL_ORE, 3, 'pickaxe', 1, I.COAL);
  mining(I.IRON_ORE, 3, 'pickaxe', 2);
  mining(I.GOLD_ORE, 3, 'pickaxe', 3);
  mining(I.DIAMOND_ORE, 3, 'pickaxe', 3, I.DIAMOND);
  mining(I.OBSIDIAN, 12, 'pickaxe', 4);
  for (const id of [I.WATER, I.LAVA, I.BEDROCK]) mining(id, Infinity, null, 0, null);

  const getItemDef = id => ITEM_DEFS[id];
  function createStack(id, count = 1, durability) {
    const stack = { id, count };
    const tool = getItemDef(id)?.tool;
    if (tool) stack.durability = durability ?? tool.durability;
    return stack;
  }

  function activeTool(stack) {
    if (!stack || stack.count <= 0 || stack.durability <= 0) return null;
    return getItemDef(stack.id)?.tool;
  }

  function canHarvest(blockId, toolStack) {
    const block = BLOCK_MINING[blockId];
    if (!Number.isFinite(block?.hardness)) return false;
    const tool = activeTool(toolStack);
    return block.minTier === 0 || (tool?.category === block.tool && tool.tier >= block.minTier);
  }

  function getMiningTime(blockId, toolStack) {
    const block = BLOCK_MINING[blockId];
    if (!Number.isFinite(block?.hardness)) return Infinity;
    const tool = activeTool(toolStack);
    if (!canHarvest(blockId, toolStack)) return block.hardness * 3;
    if (!block.tool || !tool) return block.hardness;
    return tool.category === block.tool ? block.hardness / tool.speed : block.hardness * 3;
  }

  function getBlockDrop(blockId, toolStack, rng = Math.random) {
    if (!canHarvest(blockId, toolStack) || (blockId === I.LEAVES && rng() >= 0.15)) return null;
    const { dropId, dropCount } = BLOCK_MINING[blockId];
    return createStack(dropId, dropCount);
  }

  function damageTool(stack, amount = 1) {
    const tool = getItemDef(stack?.id)?.tool;
    if (!tool) return stack;
    const durability = (stack.durability ?? tool.durability) - Math.max(0, amount);
    return durability > 0 ? { ...stack, durability } : null;
  }

  function addItemToSlots(slots, stack) {
    if (!stack || stack.count <= 0) return 0;
    const { maxStack } = getItemDef(stack.id);
    let remaining = stack.count;
    for (const slot of slots) {
      if (slot?.id !== stack.id || slot.count >= maxStack) continue;
      const added = Math.min(remaining, maxStack - slot.count);
      slot.count += added;
      remaining -= added;
      if (!remaining) return 0;
    }
    for (let i = 0; i < slots.length && remaining; i++) {
      if (slots[i]) continue;
      const added = Math.min(remaining, maxStack);
      slots[i] = createStack(stack.id, added, stack.durability);
      remaining -= added;
    }
    return remaining;
  }

  function consumeFromSlots(slots, slotIndex, count = 1) {
    const slot = slots[slotIndex];
    if (!slot || count <= 0) return 0;
    const consumed = Math.min(count, slot.count);
    slot.count -= consumed;
    if (!slot.count) slots[slotIndex] = null;
    return consumed;
  }

  Object.assign(game, { ITEMS, ITEM_DEFS, BLOCK_MINING, getItemDef, createStack, canHarvest,
    getMiningTime, getBlockDrop, damageTool, addItemToSlots, consumeFromSlots });
})();
