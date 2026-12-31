(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});

  function createVertexWriter(initialFloats = 4096) {
    let data = new Float32Array(initialFloats);
    let length = 0;
    return {
      get length() { return length; },
      reset() { length = 0; },
      view() { return data.subarray(0, length); },
      push(x, y, z, u, v, shade) {
        if (length + 6 > data.length) {
          let capacity = data.length || 1;
          while (capacity < length + 6) capacity *= 2;
          const next = new Float32Array(capacity);
          next.set(data);
          data = next;
        }
        data[length++] = x;
        data[length++] = y;
        data[length++] = z;
        data[length++] = u;
        data[length++] = v;
        data[length++] = shade;
      }
    };
  }

  // Two half-edge vectors define a quad centered at (x,y,z), normal A cross B.
  function quad(out, u, v, shade, x, y, z, ax, ay, az, bx, by, bz) {
    out.push(x-ax-bx, y-ay-by, z-az-bz, u, v, shade);
    out.push(x+ax-bx, y+ay-by, z+az-bz, u, v, shade);
    out.push(x+ax+bx, y+ay+by, z+az+bz, u, v, shade);
    out.push(x-ax+bx, y-ay+by, z-az+bz, u, v, shade);
  }

  const spread = extent => (Math.random() * 2 - 1) * extent;
  const violet = () => Math.random() < 0.5 ? '#a34cff' : '#ef63ff';

  class ParticleSystem {
    constructor(maxParticles = 400) {
      this.pool = Array.from({ length: maxParticles }, () => ({}));
      this.clear();
    }

    clear() {
      this.active = 0;
      this.cursor = 0;
    }

    get count() { return this.active; }

    spawn({ x, y, z, vx = 0, vy = 0, vz = 0, life, size, color, gravity = 14, emissive = false }) {
      this.add(x, y, z, vx, vy, vz, life, size, color, gravity, emissive);
    }

    // Emitters write directly into reusable slots without constructing options objects.
    add(x, y, z, vx, vy, vz, life, size, color, gravity, emissive) {
      if (!this.pool.length) return;
      let slot = this.active;
      if (slot < this.pool.length) this.active++;
      else {
        slot = this.cursor;
        this.cursor = (slot + 1) % this.pool.length;
      }
      const p = this.pool[slot];
      p.x = x; p.y = y; p.z = z;
      p.vx = vx; p.vy = vy; p.vz = vz;
      p.age = 0; p.life = life; p.size = size;
      p.color = color; p.gravity = gravity; p.emissive = emissive;
    }

    emitBlockBreak(x, y, z, color = '#9c8c78', count = 12) {
      for (let i = 0; i < count; i++) {
        this.add(x+.5+spread(.4), y+.5+spread(.4), z+.5+spread(.4),
          spread(2), 2+spread(1.8), spread(2), .55+spread(.2), .09+spread(.04), color, 14, false);
      }
    }

    emitExplosion(x, y, z, radius = 3) {
      for (let i = 0; i < 28; i++) {
        const ember = i % 3 !== 0;
        const speed = radius * (ember ? 2 : .8);
        const color = ember ? (i % 2 ? '#ff8525' : '#ffdb58') : '#989898';
        this.add(x, y, z, spread(speed), 2+spread(speed), spread(speed),
          (ember ? .6 : 1.2)+spread(.2), ember ? .12 : .42, color, ember ? 10 : -1, ember);
      }
    }

    emitPortal(x, y, z, count = 4) {
      for (let i = 0; i < count; i++) {
        this.add(x+.5+spread(.5), y+Math.random(), z+.5+spread(.5),
          spread(.4), .3+spread(.2), spread(.4), 1+spread(.3), .08, violet(), -.6, true);
      }
    }

    emitTorch(x, y, z) {
      this.add(x+.5, y+.65, z+.5, spread(.12), .4, spread(.12),
        .5+spread(.15), .075, '#ffb83e', -1.2, true);
    }

    emitTeleport(x, y, z, count = 14) {
      for (let i = 0; i < count; i++) {
        this.add(x, y+Math.random()*2, z, spread(2), spread(1.5), spread(2),
          .65+spread(.2), .12, violet(), 0, true);
      }
    }

    emitDragonHeal(cx, cy, cz, dx, dy, dz) {
      const x=dx-cx, y=dy-cy, z=dz-cz;
      for (let i=0;i<3;i++) {
        const t=Math.random()*.8;
        this.add(cx+x*t,cy+y*t,cz+z*t,x,y,z,.2,.13,i?'#ef63ff':'#ffffff',0,true);
      }
    }

    emitDragonBreath(x, y, z, vx, vy, vz) {
      for (let i=0;i<5;i++) {
        const speed=18+spread(3);
        this.add(x,y,z,vx*speed+spread(2),vy*speed+spread(2),vz*speed+spread(2),
          .6+spread(.1),.3+spread(.12),i?violet():'#ff65ed',0,true);
      }
    }

    emitArrowTrail(x, y, z, kind = 'arrow') {
      const color = kind === 'dragon_fireball' ? '#ff65ed' :
        kind === 'fireball' || kind === 'ghast_fireball' ? '#ff8525' : '#ffffff';
      this.add(x, y, z, spread(.1), spread(.1), spread(.1), .22, .07, color, 0, color !== '#ffffff');
    }

    update(dt) {
      for (let i = this.active - 1; i >= 0; i--) {
        const p = this.pool[i];
        p.age += dt;
        if (p.age >= p.life) {
          this.pool[i] = this.pool[--this.active];
          this.pool[this.active] = p;
          continue;
        }
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
    }

    buildVertices(cameraYaw, cameraPitch, { colorToTile, atlasSize = 256, writer }) {
      const c = Math.cos(cameraYaw), s = Math.sin(cameraYaw);
      const up = Math.cos(cameraPitch), tilt = Math.sin(cameraPitch);
      const v = 1 - .5 / atlasSize;
      for (let i = 0; i < this.active; i++) {
        const p = this.pool[i];
        const h = .5 * p.size * (1 - .5 * p.age / p.life);
        const u = (colorToTile(p.color) + .5) / atlasSize;
        quad(writer, u, v, p.emissive ? -1.08 : .95, p.x, p.y, p.z,
          c*h, 0, s*h, -s*tilt*h, up*h, c*tilt*h);
      }
      return writer;
    }
  }

  const CLOUD_Y = 192, CELL = 12, HEIGHT = 3.2, DRIFT = 1.1;
  const smooth = t => t*t*(3-2*t);
  const mix = (a, b, t) => a + (b-a)*t;

  class CloudLayer {
    constructor(seed = 173) {
      this.seed = seed;
      this.mask = new Uint8Array(0);
    }

    value(x, z) {
      let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + this.seed;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }

    isCloudCell(gx, gz) {
      const x = gx / 4, z = gz / 3;
      const i = Math.floor(x), j = Math.floor(z);
      const t = smooth(x-i);
      const a = mix(this.value(i,j), this.value(i+1,j), t);
      const b = mix(this.value(i,j+1), this.value(i+1,j+1), t);
      return mix(a, b, smooth(z-j)) > .61;
    }

    buildVertices(eye, time, { whiteTile, atlasSize = 256, radius = 9, writer }) {
      const drift = time * DRIFT;
      const left = Math.floor((eye[0]-drift) / CELL) - radius;
      const near = Math.floor(eye[2] / CELL) - radius;
      const width = radius * 2 + 1;
      if (this.mask.length < width*width) this.mask = new Uint8Array(width*width);
      const mask = this.mask;
      for (let i = 0; i < width*width; i++) {
        mask[i] = this.isCloudCell(left + i%width, near + Math.floor(i/width));
      }

      const u = (whiteTile+.5)/atlasSize, v = 1-.5/atlasSize;
      const r = CELL/2, h = HEIGHT/2, y = CLOUD_Y+h;
      for (let i = 0; i < width*width; i++) {
        if (!mask[i]) continue;
        const col = i%width, row = Math.floor(i/width);
        const x = (left+col)*CELL + drift+r, z = (near+row)*CELL+r;
        quad(writer,u,v,1, x,y+h,z, r,0,0, 0,0,-r);
        quad(writer,u,v,.76, x,y-h,z, r,0,0, 0,0,r);
        // Close the perimeter, skipping shared faces inside each island.
        if (!col || !mask[i-1]) quad(writer,u,v,.86, x-r,y,z, 0,0,r, 0,h,0);
        if (col === width-1 || !mask[i+1]) quad(writer,u,v,.86, x+r,y,z, 0,0,-r, 0,h,0);
        if (!row || !mask[i-width]) quad(writer,u,v,.86, x,y,z-r, -r,0,0, 0,h,0);
        if (row === width-1 || !mask[i+width]) quad(writer,u,v,.86, x,y,z+r, r,0,0, 0,h,0);
      }
      return writer;
    }
  }

  Object.assign(game, { createVertexWriter, ParticleSystem, CloudLayer });
})();
