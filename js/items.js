(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const ITEMS = {}, ITEM_DEFS = {}, BLOCK_MINING = {};

  function define(id, key, properties = {}) {
    const name = key.toLowerCase().split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
    ITEMS[key] = id;
    ITEM_DEFS[id] = { id, name, key, maxStack: 64, isBlock: false, tile: null, ...properties };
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
  define(176,'BUCKET',{maxStack:16});
  define(177,'WATER_BUCKET',{maxStack:1,bucketFluid:game.WATER});
  define(178,'LAVA_BUCKET',{maxStack:1,bucketFluid:game.LAVA,fuelTime:1000});
  define(179,'BOW',{maxStack:1,tool:{category:'bow',tier:1,speed:1,durability:384,damage:7}});
  define(180,'ARROW');
  define(181,'FLINT_AND_STEEL',{maxStack:1,tool:{category:'lighter',tier:1,speed:1,durability:64,damage:1}});
  define(182,'BLAZE_ROD',{fuelTime:120});
  define(183,'BLAZE_POWDER');
  define(184,'ENDER_PEARL',{maxStack:16});
  define(185,'EYE_OF_ENDER');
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
  mining(I.TORCH, 0.05);
  mining(I.CHEST,2.5,'axe');
  mining(I.BED,.2);
  mining(I.NETHERRACK,.4,'pickaxe');
  mining(I.NETHER_BRICKS,2,'pickaxe',1);
  mining(I.SOUL_SAND,.5,'shovel');
  mining(I.END_STONE,3,'pickaxe',1);
  mining(I.PURPUR_BLOCK,1.5,'pickaxe',1);
  mining(I.END_PORTAL_FRAME,4,'pickaxe',1);
  mining(I.END_CRYSTAL,.2,null,0,null);
  mining(I.DRAGON_EGG,1.5);
  for (const id of [I.NETHER_PORTAL,I.END_PORTAL]) mining(id,Infinity,null,0,null);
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
    if (rawDamage<=0 || cause==='Drowned' || cause==='Starved to death' || cause==='Fell out of the world') return {damage:rawDamage,broken:0};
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
    return dropId===null ? null : createStack(dropId, dropCount);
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

  Object.assign(game, { ITEMS, ITEM_DEFS, BLOCK_MINING, getItemDef, createStack, canHarvest,
    ARMOR_SLOTS,getArmorDefense,damageArmor,applyArmorDamage,splitStackHalf,placeOneFromCursor,swapOrMergeCursor,
    getMiningTime, getBlockDrop, damageTool, addItemToSlots, consumeFromSlots, moveInventorySlot });
})();
