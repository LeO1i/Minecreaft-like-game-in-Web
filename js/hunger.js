((window) => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const MAX_HUNGER = 20, MAX_SATURATION = 20, EXHAUSTION_THRESHOLD = 4;
  const MIN_SPRINT_HUNGER = 6, REGEN_MIN_HUNGER = 18, REGEN_INTERVAL = 4, STARVE_INTERVAL = 4;
  const REGEN_EXHAUSTION = 1;

  function bounded(value, max, fallback = 0) {
    return Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : fallback;
  }

  function createState(saved = {}) {
    const hunger = bounded(saved?.hunger, MAX_HUNGER, MAX_HUNGER);
    return {
      hunger,
      saturation: Math.min(hunger, bounded(saved?.saturation, MAX_SATURATION, 5)),
      exhaustion: bounded(saved?.exhaustion, EXHAUSTION_THRESHOLD),
      regenTimer: bounded(saved?.regenTimer, REGEN_INTERVAL),
      starveTimer: bounded(saved?.starveTimer, STARVE_INTERVAL)
    };
  }

  function addExhaustion(state, amount) {
    if (!Number.isFinite(amount) || amount < 0) return;
    state.exhaustion += amount;
    while (state.exhaustion >= EXHAUSTION_THRESHOLD && state.hunger > 0) {
      state.exhaustion -= EXHAUSTION_THRESHOLD;
      if (state.saturation > 0) state.saturation = Math.max(0, state.saturation - 1);
      else state.hunger = Math.max(0, state.hunger - 1);
    }
    state.exhaustion %= EXHAUSTION_THRESHOLD;
  }

  function canSprint(state) {
    return state.hunger > MIN_SPRINT_HUNGER;
  }

  function eat(state, foodSpec) {
    if (state.hunger >= MAX_HUNGER || foodSpec == null) return false;
    const food = typeof foodSpec === 'object' ? foodSpec : game.getItemDef?.(foodSpec)?.food;
    if (!Number.isFinite(food?.hunger) || food.hunger <= 0 ||
        !Number.isFinite(food.saturation) || food.saturation < 0) return false;
    state.hunger = Math.min(MAX_HUNGER, state.hunger + food.hunger);
    state.saturation = Math.min(state.hunger, state.saturation + food.saturation);
    return true;
  }

  function tick(state, { dt, hp, maxHp, sprinting, moving, jumped, swimming }) {
    const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const rate = !moving ? 0 : swimming ? 0.05 : sprinting ? 0.15 : 0;
    addExhaustion(state, rate * elapsed + (jumped ? sprinting ? 0.2 : 0.05 : 0));

    let heal = 0, damage = 0;
    const canRegen = () => state.hunger >= REGEN_MIN_HUNGER && hp > 0 && hp + heal < maxHp;
    if (canRegen()) {
      state.regenTimer += elapsed;
      while (state.regenTimer >= REGEN_INTERVAL - 1e-9 && canRegen()) {
        state.regenTimer = Math.max(0, state.regenTimer - REGEN_INTERVAL);
        const healed = Math.min(1, maxHp - hp - heal);
        heal += healed;
        addExhaustion(state, healed * REGEN_EXHAUSTION);
      }
    }
    if (!canRegen()) state.regenTimer = 0;

    if (state.hunger <= 0 && hp > 0) {
      state.starveTimer += elapsed;
      damage = Math.min(hp, Math.floor(state.starveTimer / STARVE_INTERVAL));
      state.starveTimer %= STARVE_INTERVAL;
    } else state.starveTimer = 0;
    return { heal, damage, cause: damage ? 'Starved to death' : null };
  }

  game.Hunger = {
    MAX_HUNGER, MAX_SATURATION, EXHAUSTION_THRESHOLD, MIN_SPRINT_HUNGER,
    REGEN_MIN_HUNGER, REGEN_INTERVAL, REGEN_EXHAUSTION, STARVE_INTERVAL,
    createState, addExhaustion, canSprint, eat, tick
  };
})(globalThis.window ?? globalThis);
