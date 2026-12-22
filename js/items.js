(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const ITEMS = {}, ITEM_DEFS = {}, BLOCK_MINING = {};
  const descriptions = {
    GRASS: 'Dig up the grassy surface to collect dirt.',
    DIRT: 'Soft soil for filling gaps and leveling ground.',
    STONE: 'Mine with a pickaxe to collect cobblestone.',
    WOOD: 'Cut logs into planks or smelt them into coal.',
    LEAVES: 'Tree foliage that sometimes drops an apple.',
    SAND: 'Smelt into glass for windows.',
    WATER: 'A flowing liquid you can swim through.',
    LAVA: 'Molten rock that burns on contact.',
    COBBLESTONE: 'Craft stone tools and furnaces or smelt back into stone.',
    PLANKS: 'Wooden boards for building, sticks and basic tools.',
    BRICKS: 'Red masonry blocks for walls and paths.',
    GLASS: 'A clear block for windows and skylights.',
    BEDROCK: 'An unbreakable layer at the bottom of the world.',
    COAL_ORE: 'Mine with any pickaxe to collect coal.',
    IRON_ORE: 'Mine with a stone pickaxe or better, then smelt into iron.',
    GOLD_ORE: 'Mine with an iron pickaxe or better, then smelt into gold.',
    DIAMOND_ORE: 'Use an iron or diamond pickaxe to extract a diamond.',
    OBSIDIAN: 'Hard volcanic rock that requires a diamond pickaxe.',
    GRAVEL: 'Loose stones best dug with a shovel.',
    SNOW: 'A bright white block easily cleared with a shovel.',
    GLOWSTONE: 'A golden block that gives off light.',
    CRAFTING_TABLE: 'Opens a 3×3 grid for larger recipes.',
    FURNACE: 'Burn fuel to smelt ores and cook food.',
    COPPER_ORE: 'Mine with a stone pickaxe or better, then smelt into copper.',
    LAPIS_ORE: 'Use a stone pickaxe or better to collect three lapis lazuli.',
    REDSTONE_ORE: 'Use an iron or diamond pickaxe to collect four redstone.',
    EMERALD_ORE: 'Use an iron or diamond pickaxe to extract an emerald.',
    STICK: 'A wooden handle for tools and swords.',
    COAL: 'Long-burning fuel for the furnace.',
    IRON_INGOT: 'Smelted iron for sturdy tools and armor.',
    GOLD_INGOT: 'Craft into fast tools or golden armor.',
    DIAMOND: 'A hard gem for durable tools and armor.',
    WOOL: 'Soft fleece gathered from sheep.',
    BONE: 'A hard white bone dropped by skeletons.',
    STRING: 'Fine strands of spider silk.',
    GUNPOWDER: 'A dark, explosive powder.',
    COPPER_INGOT: 'Smelted copper for crafting armor.',
    LAPIS_LAZULI: 'A deep blue mineral found in lapis ore.',
    REDSTONE: 'Bright red dust mined from redstone ore.',
    EMERALD: 'A vivid green gem found in emerald ore.',
    APPLE: 'A crisp snack found among leaves.',
    RAW_BEEF: 'Cook in a furnace for a more filling meal.',
    COOKED_BEEF: 'A hearty steak that keeps hunger away.',
    RAW_PORKCHOP: 'Roast in a furnace to restore more hunger.',
    COOKED_PORKCHOP: 'A filling cut of roasted pork.',
    RAW_CHICKEN: 'Cook in a furnace to make a better meal.',
    COOKED_CHICKEN: 'Roasted poultry for a satisfying meal.',
    ROTTEN_FLESH: 'A last-resort snack that leaves you hungry again soon.',
    BREAD: 'A simple loaf for the road.'
  };
  const toolUses = {
    pickaxe: 'Mines stone and ores.', axe: 'Chops logs and wooden blocks.',
    shovel: 'Digs through soil, sand, gravel and snow.', sword: 'Deals damage in close combat.'
  };
  const protectedParts = { helmet: 'head', chestplate: 'torso', leggings: 'legs', boots: 'feet' };

  function define(id, key, properties = {}) {
    const name = key.toLowerCase().split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
    ITEMS[key] = id;
    const { tool, armor } = properties;
    const description = tool ? toolUses[tool.category] : armor ? `Protects your ${protectedParts[armor.slot]}.` : descriptions[key];
    ITEM_DEFS[id] = { id, name, key, description, maxStack: 64, isBlock: false, tile: null, ...properties };
  }

  for (let id = 1; id < game.blocks.length; id++) {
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
  ['COPPER_INGOT','LAPIS_LAZULI','REDSTONE','EMERALD'].forEach((key,i)=>define(109+i,key));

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

  categories.forEach(([category,damage],i)=>define(156+i,`GOLD_${category.toUpperCase()}`,{
    maxStack:1, tool:{category,damage,tier:1,speed:12,durability:32}
  }));
  const ARMOR_SLOTS=['helmet','chestplate','leggings','boots'];
  [
    ['copper',[2,5,4,1],[110,160,150,130]],
    ['iron',[2,6,5,2],[165,240,225,195]],
    ['gold',[2,5,3,1],[77,112,105,91]],
    ['diamond',[3,8,6,3],[363,528,495,429]]
  ].forEach(([material,defense,durability],tier)=>{
    ARMOR_SLOTS.forEach((slot,i)=>define(160+tier*4+i,`${material}_${slot}`.toUpperCase(),{
      maxStack:1, armor:{slot,material,defense:defense[i],durability:durability[i]}
    }));
  });

  function mining(id, hardness, tool = null, minTier = 0, dropId = id, dropCount = 1) {
    BLOCK_MINING[id] = { hardness, tool, minTier, dropId, dropCount: dropId === null ? 0 : dropCount };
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
  mining(I.COPPER_ORE,3,'pickaxe',2);
  mining(I.LAPIS_ORE,3,'pickaxe',2,I.LAPIS_LAZULI,3);
  mining(I.REDSTONE_ORE,3,'pickaxe',3,I.REDSTONE,4);
  mining(I.EMERALD_ORE,3,'pickaxe',3,I.EMERALD);
  mining(I.OBSIDIAN, 12, 'pickaxe', 4);
  for (const id of [I.WATER, I.LAVA, I.BEDROCK]) mining(id, Infinity, null, 0, null);

  const getItemDef = id => ITEM_DEFS[id];
  function getItemSummary(id, stack = null) {
    const def = getItemDef(id);
    if (!def) return null;
    const { name, description, tool, armor, food, fuelTime } = def;
    const stats = [];
    let category = def.isBlock ? 'Block' : 'Material';
    if (tool) {
      category = 'Tool';
      stats.push(`Attack: ${tool.damage}`, `Mining Speed: ${tool.speed}x`);
    } else if (armor) {
      category = 'Armor';
      stats.push(`Defense: +${armor.defense}`);
    } else if (food) {
      category = 'Food';
      stats.push(`Hunger: +${food.hunger}`, `Saturation: +${food.saturation}`);
    } else if (fuelTime && !def.isBlock) {
      category = 'Fuel';
    }
    const equipment = tool ?? armor;
    if (equipment) stats.push(`Durability: ${stack?.durability ?? equipment.durability}/${equipment.durability}`);
    if (fuelTime) stats.push(`Fuel: ${fuelTime}s`);
    return { name, description, category, stats };
  }
  function createStack(id, count = 1, durability) {
    const stack = { id, count };
    const def=getItemDef(id), equipment=def?.tool ?? def?.armor;
    if (equipment) stack.durability = durability ?? equipment.durability;
    return stack;
  }

  function equipped(stack,i) {
    const armor=getItemDef(stack?.id)?.armor;
    return armor && armor.slot===ARMOR_SLOTS[i] && stack.count===1 && stack.durability>0 ? armor : null;
  }
  function getArmorDefense(slots=[]) {
    return Math.min(20,slots.reduce((sum,s,i)=>sum+(equipped(s,i)?.defense??0),0));
  }
  function damageArmor(stack,amount=1) {
    const armor=getItemDef(stack?.id)?.armor;
    if (!armor) return stack;
    const durability=(stack.durability??armor.durability)-Math.max(0,amount);
    return durability>0 ? {...stack,durability} : null;
  }
  function applyArmorDamage(slots,rawDamage,cause='') {
    if (rawDamage<=0 || cause==='Drowned' || cause==='Starved to death') return {damage:rawDamage,broken:0};
    const defense=getArmorDefense(slots), wear=Math.max(1,Math.floor(rawDamage/4));
    let broken=0;
    slots.forEach((stack,i)=>{
      if (!equipped(stack,i)) return;
      slots[i]=damageArmor(stack,wear);
      if (!slots[i]) broken++;
    });
    return {damage:rawDamage*(25-defense)/25,broken};
  }

  function splitStackHalf(stack) {
    if (!stack) return {taken:null,remaining:null};
    const count=Math.ceil(stack.count/2);
    return {taken:{...stack,count},remaining:stack.count>1 ? {...stack,count:stack.count-count} : null};
  }
  function compatible(a,b) {
    return a.id===b.id && getItemDef(a.id).maxStack>1 && a.durability==null && b.durability==null;
  }
  function placeOneFromCursor(cursor,target) {
    if (!cursor || (target && (!compatible(cursor,target) || target.count>=getItemDef(target.id).maxStack)))
      return {cursor,target,placed:false};
    return {cursor:cursor.count===1 ? null : {...cursor,count:cursor.count-1},
      target:{...cursor,count:(target?.count??0)+1},placed:true};
  }
  function swapOrMergeCursor(cursor,target) {
    if (!cursor || !target || !compatible(cursor,target)) return {cursor:target,target:cursor,changed:!!(cursor||target)};
    const n=Math.min(cursor.count,getItemDef(cursor.id).maxStack-target.count);
    return {cursor:n===cursor.count ? null : {...cursor,count:cursor.count-n},target:{...target,count:target.count+n},changed:n>0};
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

  // Reservations refer to slots, so update them in the same operation as the stacks.
  function moveInventorySlot(inventory, fromIndex, toIndex, grid = null) {
    const result = { moved: false, merged: false, swapped: false, grid };
    const valid = i => Number.isInteger(i) && i >= 0 && i < inventory.length;
    if (!valid(fromIndex) || !valid(toIndex) || fromIndex === toIndex || !inventory[fromIndex]) return result;
    const source = inventory[fromIndex], dest = inventory[toIndex];
    const limit = getItemDef(source.id)?.maxStack;
    if (dest?.id === source.id && limit > 1 && source.durability == null && dest.durability == null) {
      const amount = Math.min(source.count, limit - dest.count);
      if (amount <= 0) return result;
      dest.count += amount;
      source.count -= amount;
      if (!source.count) inventory[fromIndex] = null;
      result.merged = true;
    } else {
      inventory[toIndex] = source;
      inventory[fromIndex] = dest ?? null;
      result.swapped = Boolean(dest);
    }
    let reserved = 0;
    grid?.forEach((slot, cell) => {
      if (slot === fromIndex) {
        if (!result.merged || !source.count) grid[cell] = toIndex;
        else if (++reserved > source.count) grid[cell] = null;
      } else if (result.swapped && slot === toIndex) grid[cell] = fromIndex;
    });
    result.moved = true;
    return result;
  }

  function consumeFromSlots(slots, slotIndex, count = 1) {
    const slot = slots[slotIndex];
    if (!slot || count <= 0) return 0;
    const consumed = Math.min(count, slot.count);
    slot.count -= consumed;
    if (!slot.count) slots[slotIndex] = null;
    return consumed;
  }

  Object.assign(game, { ITEMS, ITEM_DEFS, BLOCK_MINING, getItemDef, getItemSummary, createStack, canHarvest,
    ARMOR_SLOTS,getArmorDefense,damageArmor,applyArmorDamage,splitStackHalf,placeOneFromCursor,swapOrMergeCursor,
    getMiningTime, getBlockDrop, damageTool, addItemToSlots, consumeFromSlots, moveInventorySlot });
})();
