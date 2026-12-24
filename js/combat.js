((window) => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const BASE_HAND_DAMAGE = 2, BASE_COOLDOWN = 0.45, CRIT_MULTIPLIER = 1.5;
  const BASE_KNOCKBACK = 6.5, KNOCKBACK_UP = 4.2;

  function getWeaponStats(heldStack) {
    const tool = heldStack && game.getItemDef?.(heldStack.id)?.tool;
    if (!tool) {
      return { damage: BASE_HAND_DAMAGE, cooldown: 0.4, knockback: BASE_KNOCKBACK, isTool: false };
    }
    const kind = tool.category ?? tool.type ?? tool.kind ?? tool;
    const sword = kind === 'sword', axe = kind === 'axe';
    return {
      damage: tool.damage ?? tool.attackDamage ?? (sword ? 6 : axe ? 7 : BASE_HAND_DAMAGE),
      cooldown: tool.cooldown ?? (sword ? 0.5 : axe ? 0.8 : BASE_COOLDOWN),
      knockback: tool.knockback ?? BASE_KNOCKBACK,
      isTool: true
    };
  }

  function isCriticalHit(attackerState = {}) {
    return !attackerState.grounded && attackerState.verticalSpeed < -0.5;
  }

  function knockback(dx, dz, strength) {
    const length = Math.hypot(dx, dz);
    if (!length) return [0, KNOCKBACK_UP, 0];
    return [dx / length * strength, KNOCKBACK_UP, dz / length * strength];
  }

  function resolveAttack({ attacker, heldStack, targetPos, attackerPos, cooldownRemaining = 0 }) {
    const stats = getWeaponStats(heldStack);
    const charge = Math.max(0.2, Math.min(1, 1 - cooldownRemaining / stats.cooldown));
    const critical = isCriticalHit(attacker);
    const dx = targetPos[0] - attackerPos[0], dz = targetPos[2] - attackerPos[2];
    return {
      damage: stats.damage * charge * (critical ? CRIT_MULTIPLIER : 1),
      critical, knockback: knockback(dx, dz, stats.knockback),
      cooldown: stats.cooldown, consumeDurability: stats.isTool
    };
  }

  const MOB_SPECS = {
    cow: { hp: 10, height: 1.45, hostile: false, speed: 1.8, drops: [{ id: 121, min: 1, max: 3 }] },
    pig: { hp: 10, height: 1, hostile: false, speed: 1.9, drops: [{ id: 123, min: 1, max: 3 }] },
    chicken: { hp: 4, height: 0.85, hostile: false, speed: 2.1, drops: [{ id: 125, min: 1, max: 1 }] },
    sheep: { hp: 8, height: 1.25, hostile: false, speed: 1.8, drops: [{ id: 105, min: 1, max: 2 }] },
    zombie: {
      hp: 20, height: 1.85, hostile: true, speed: 2.6, attackDamage: 3,
      attackRange: 1.8, attackCooldown: 1.1, aggroRange: 16, drops: [{ id: 127, min: 1, max: 2 }]
    },
    skeleton: {
      hp: 16, height: 1.85, hostile: true, speed: 2.5, attackDamage: 3,
      attackRange: 2.4, attackCooldown: 1.3, aggroRange: 18, drops: [{ id: 106, min: 1, max: 2 }]
    },
    spider: {
      hp: 14, height: 0.9, hostile: true, speed: 3.3, attackDamage: 2,
      attackRange: 1.7, attackCooldown: 0.9, aggroRange: 14, drops: [{ id: 107, min: 1, max: 2 }]
    }
  };

  for (const [name,spec] of Object.entries(MOB_SPECS))
    spec.burnsInSunlight = name==='zombie' || name==='skeleton';

  function getMobDrops(species, rng = Math.random) {
    const drops = MOB_SPECS[species]?.drops ?? [];
    return drops.map(({ id, min, max }) => ({
      id, count: Math.min(max, min + Math.floor(rng() * (max - min + 1)))
    }));
  }

  // The caller decrements mob.attackCooldown by dt, resetting it to the species interval on hit.
  function computeHostileAction(mob, playerPos, dt = 0) {
    const spec = MOB_SPECS[mob.species];
    const action = { chasing: false, yaw: mob.yaw ?? 0, hit: false, damage: 0, knockback: [0, 0, 0], cause: null };
    if (!spec?.hostile || mob.hp <= 0) return action;
    const dx = playerPos[0] - mob.x, dy = playerPos[1] - mob.y, dz = playerPos[2] - mob.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance > spec.aggroRange) return action;
    if (dx || dz) action.yaw = Math.atan2(dx, -dz);
    action.chasing = distance > spec.attackRange;
    if (!action.chasing && (mob.attackCooldown ?? 0) <= dt) {
      action.hit = true;
      action.damage = spec.attackDamage;
      action.knockback = knockback(dx, dz, BASE_KNOCKBACK);
      action.cause = `Slain by a ${mob.species}`;
    }
    return action;
  }

  game.Combat = {
    BASE_HAND_DAMAGE, BASE_COOLDOWN, CRIT_MULTIPLIER, BASE_KNOCKBACK, KNOCKBACK_UP,
    getWeaponStats, isCriticalHit, resolveAttack, MOB_SPECS, getMobDrops, computeHostileAction
  };
})(globalThis.window ?? globalThis);
