(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  function openSky(world,x,y,z) {
    const topY=(game.MIN_Y ?? 0)+game.HEIGHT;
    const data=world.chunkAt?.(game.chunkCoord(x),game.chunkCoord(z))?.data;
    if (data && y>=(game.MIN_Y ?? 0)) {
      let i=game.worldIndex(game.localCoord(x),y,game.localCoord(z));
      for (;y<topY;y++,i+=game.CHUNK_SIZE**2) if (game.blocks[data[i]].solid) return false;
      return true;
    }
    while (y<topY && !world.isSolid(x,y,z)) y++;
    return y>=topY;
  }
  const WEATHER_TYPES = Object.freeze({ CLEAR: 'clear', RAIN: 'rain', THUNDER: 'thunder' });
  const { CLEAR, RAIN, THUNDER } = WEATHER_TYPES;
  const cycle = [CLEAR, RAIN, THUNDER];
  const targets = { clear: 0, rain: 0.7, thunder: 1 };
  const duration = rng => 60 + 120 * rng();
  const unit = value => Number.isFinite(value) ? game.clamp(value, 0, 1) : 0;
  const fraction = n => n - Math.floor(n);

  class WeatherSystem {
    constructor(saved = {}) {
      this.type = cycle.includes(saved?.type) ? saved.type : CLEAR;
      this.intensity = unit(saved?.intensity);
      this.timer = Number.isFinite(saved?.timer) && saved.timer >= 0 ? saved.timer : duration(Math.random);
      this.lightningFlash = unit(saved?.lightningFlash);
      this.lightningTimer = Number.isFinite(saved?.lightningTimer) && saved.lightningTimer >= 0
        ? saved.lightningTimer : 4;
      this.timeOfDay = Number.isFinite(saved?.timeOfDay) ? unit(saved.timeOfDay) : 1;
      this.pool = [];
      this.particles = [];
    }

    setWeather(type, seconds) {
      if (!cycle.includes(type)) return;
      this.type = type;
      this.timer = Number.isFinite(seconds) && seconds >= 0 ? seconds : duration(Math.random);
      this.lightningTimer = 4;
    }

    cycleWeather() {
      this.setWeather(cycle[(cycle.indexOf(this.type) + 1) % cycle.length]);
    }

    update(dt, rng = Math.random) {
      if (!Number.isFinite(dt) || dt < 0) dt = 0;
      this.timer -= dt;
      if (this.timer <= 0) {
        const roll = rng();
        let next;
        if (this.type === CLEAR) next = roll < 0.65 ? RAIN : THUNDER;
        else if (roll < 0.7) next = CLEAR;
        else next = this.type === RAIN ? THUNDER : RAIN;
        this.setWeather(next, duration(rng));
      }

      const target = targets[this.type];
      const step = 0.35 * dt;
      this.intensity = this.intensity < target ? Math.min(target, this.intensity + step)
        : Math.max(target, this.intensity - step);
      this.lightningFlash = Math.max(0, this.lightningFlash - 2.8 * dt);
      let lightningTriggered = false;
      if (this.type === THUNDER && this.intensity > 0.5) {
        this.lightningTimer -= dt;
        if (this.lightningTimer <= 0) {
          this.lightningFlash = 1;
          this.lightningTimer = 3 + 9 * rng();
          lightningTriggered = true;
        }
      }
      return { lightningTriggered };
    }

    getAtmosphere(baseSky = [0.67, 0.82, 0.89]) {
      const t = this.intensity, flash = this.lightningFlash;
      const storm = [0.27, 0.32, 0.39];
      const sky = baseSky.map((channel, i) => unit(channel * (1 - t) + storm[i] * t + flash * 0.6));
      return {
        sky, fogNear: 23 - 17 * t, fogFar: 46 - 21 * t,
        lightScale: 1 - 0.48 * t + flash * 0.85, lightningFlash: flash
      };
    }

    // The renderer borrows this array and its streaks until the next call.
    getParticles(eye, count = 180, radius = 14, height = 14, time = 0, world) {
      const size = this.intensity > 0.05 && Number.isFinite(count) && height > 0
        ? Math.max(0, Math.floor(count * this.intensity)) : 0;
      this.particles.length = 0;
      for (let i = 0; i < size; i++) {
        // Stable points on a disk, with independently wrapped vertical phases.
        const seed = i + 1;
        const angle = seed * 2.39996323;
        const r = radius * Math.sqrt(fraction(seed * 0.754877666));
        const p = this.pool[i] || (this.pool[i] = {});
        p.x = eye[0] + r * Math.cos(angle);
        p.z = eye[2] + r * Math.sin(angle);
        p.y = eye[1] + height * (fraction(seed * 0.569840296 - time * 12 / height) - 0.5);
        p.length = 0.32 + 0.36 * fraction(seed * 0.414213562);
        if (world) {
          const x = Math.floor(p.x), z = Math.floor(p.z);
          if (!openSky(world,x,Math.floor(p.y),z)) continue;
        }
        this.particles.push(p);
      }
      return this.particles;
    }

    exportState() {
      return { type: this.type, intensity: this.intensity, timer: this.timer };
    }
  }

  Object.assign(game, { WeatherSystem, WEATHER_TYPES, openSky });
})();
