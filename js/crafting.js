(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const { ITEMS: I, createStack, getItemDef } = game;
  const RECIPES = [];

  function counts(ids) {
    const totals = new Map();
    for (const id of ids) {
      if (id != null) totals.set(id, (totals.get(id) || 0) + 1);
    }
    return totals;
  }

  function shaped(pattern, output, count = 1) {
    RECIPES.push({ type: 'shaped', pattern, ingredients: counts(pattern.flat()), result: createStack(output, count) });
  }

  function shapeless(ids,output,count=1) {
    RECIPES.push({type:'shapeless',ingredients:counts(ids),result:createStack(output,count)});
  }
  shapeless([I.WOOD],I.PLANKS,4);
  const p = I.PLANKS, c = I.COBBLESTONE, s = I.STICK;
  shaped([[p], [p]], s, 4);
  shaped([[I.COAL], [I.STICK]], I.TORCH, 4);
  shaped([[p, p], [p, p]], I.CRAFTING_TABLE);
  shaped([[c, c, c], [c, null, c], [c, c, c]], I.FURNACE);
  shaped([[p,p,p],[p,null,p],[p,p,p]],I.CHEST);
  shaped([[I.WOOL,I.WOOL,I.WOOL],[p,p,p]],I.BED);
  shaped([[I.IRON_INGOT,null,I.IRON_INGOT],[null,I.IRON_INGOT,null]],I.BUCKET);
  shaped([[null,s,I.STRING],[s,null,I.STRING],[null,s,I.STRING]],I.BOW);
  shaped([[I.GRAVEL],[s],[I.STRING]],I.ARROW,4);
  shapeless([I.IRON_INGOT,I.GRAVEL],I.FLINT_AND_STEEL);
  shapeless([I.BLAZE_ROD],I.BLAZE_POWDER,2);
  shapeless([I.ENDER_PEARL,I.BLAZE_POWDER],I.EYE_OF_ENDER);
  shaped([[I.NETHERRACK,I.NETHERRACK],[I.NETHERRACK,I.NETHERRACK]],I.NETHER_BRICKS,4);
  shaped([[I.END_STONE,I.EYE_OF_ENDER,I.END_STONE],[I.OBSIDIAN,I.OBSIDIAN,I.OBSIDIAN]],I.END_PORTAL_FRAME,3);
  shaped([[I.SAND, I.SAND], [I.SAND, I.SAND]], I.GLASS);
  for (const [tier, m] of [['WOOD', p], ['STONE', c], ['IRON', I.IRON_INGOT], ['DIAMOND', I.DIAMOND], ['GOLD',I.GOLD_INGOT]]) {
    shaped([[m, m, m], [null, s, null], [null, s, null]], I[`${tier}_PICKAXE`]);
    shaped([[m, m], [m, s], [null, s]], I[`${tier}_AXE`]);
    shaped([[m], [s], [s]], I[`${tier}_SHOVEL`]);
    shaped([[m], [m], [s]], I[`${tier}_SWORD`]);
  }

  for (const [tier,m] of [['COPPER',I.COPPER_INGOT],['IRON',I.IRON_INGOT],['GOLD',I.GOLD_INGOT],['DIAMOND',I.DIAMOND]]) {
    shaped([[m,m,m],[m,null,m]],I[`${tier}_HELMET`]);
    shaped([[m,null,m],[m,m,m],[m,m,m]],I[`${tier}_CHESTPLATE`]);
    shaped([[m,m,m],[m,null,m],[m,null,m]],I[`${tier}_LEGGINGS`]);
    shaped([[m,null,m],[m,null,m]],I[`${tier}_BOOTS`]);
  }

  const SMELTING_RECIPES = {
    [I.NETHERRACK]:I.NETHER_BRICKS,
    [I.COPPER_ORE]: I.COPPER_INGOT,
    [I.IRON_ORE]: I.IRON_INGOT, [I.GOLD_ORE]: I.GOLD_INGOT,
    [I.SAND]: I.GLASS, [I.COBBLESTONE]: I.STONE, [I.WOOD]: I.COAL,
    [I.RAW_BEEF]: I.COOKED_BEEF, [I.RAW_PORKCHOP]: I.COOKED_PORKCHOP,
    [I.RAW_CHICKEN]: I.COOKED_CHICKEN
  };

  // Crop only the outer margin: interior gaps are part of the recipe.
  function crop(ids, size) {
    let left = size, right = -1, top = size, bottom = -1;
    ids.forEach((id, index) => {
      if (id == null) return;
      const x = index % size, y = Math.floor(index / size);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    });
    const rows = [];
    for (let y = top; y <= bottom; y++) rows.push(ids.slice(y * size + left, y * size + right + 1));
    return rows;
  }

  function matches(pattern, rows, mirror) {
    return pattern.length === rows.length && pattern[0].length === rows[0].length &&
      pattern.every((row, y) => row.every((id, x) => id === rows[y][mirror ? row.length - 1 - x : x]));
  }

  function hasIngredients(recipe, available) {
    for (const [id, required] of recipe.ingredients) {
      if ((available.get(id) || 0) < required) return false;
    }
    return true;
  }

  function matchGrid(grid, size) {
    if ((size !== 2 && size !== 3) || grid.length !== size * size) return null;
    if (grid.some(cell => cell != null && !(cell.count > 0))) return null;
    const ids = Array.from(grid, cell => cell?.id ?? null);
    const rows = crop(ids, size);
    if (!rows.length) return null;
    const available = counts(ids);
    const recipe = RECIPES.find(r => {
      if (r.type === 'shaped') return matches(r.pattern, rows, false) || matches(r.pattern, rows, true);
      return available.size === r.ingredients.size &&
        [...available].every(([id, n]) => r.ingredients.get(id) === n);
    });
    return recipe ? { recipe, result: createStack(recipe.result.id, recipe.result.count) } : null;
  }

  const consumeOne = stack => stack.count === 1 ? null : { ...stack, count: stack.count - 1 };

  // Mutates the grid on success, replacing cells without modifying their original stacks.
  function craftOnce(grid, size) {
    const match = matchGrid(grid, size);
    if (!match) return null;
    grid.forEach((cell, i) => {
      if (cell) grid[i] = consumeOne(cell);
    });
    return match.result;
  }

  function getSmeltResult(inputStack) {
    const output = SMELTING_RECIPES[inputStack?.id];
    return output && inputStack.count > 0 ? createStack(output) : null;
  }

  // A single operation spends one fuel item and returns new stacks for both slots.
  function smeltOnce(inputStack, fuelStack) {
    const result = getSmeltResult(inputStack);
    if (!result || !(fuelStack?.count > 0) || !(getItemDef(fuelStack.id)?.fuelTime > 0)) return null;
    return { result, nextInput: consumeOne(inputStack), nextFuel: consumeOne(fuelStack) };
  }

  function listCraftable(slots, gridSize = 2) {
    const available = new Map();
    for (const slot of slots) {
      if (slot?.count > 0) available.set(slot.id, (available.get(slot.id) || 0) + slot.count);
    }
    return RECIPES.filter(recipe => {
      const { pattern, ingredients } = recipe;
      const fits = pattern ? pattern.length <= gridSize && pattern[0].length <= gridSize
        : [...ingredients.values()].reduce((sum, n) => sum + n, 0) <= gridSize * gridSize;
      return fits && hasIngredients(recipe, available);
    });
  }

  Object.assign(game, { RECIPES, SMELTING_RECIPES,
    Crafting: { matchGrid, craftOnce, getSmeltResult, smeltOnce, listCraftable } });
})();
