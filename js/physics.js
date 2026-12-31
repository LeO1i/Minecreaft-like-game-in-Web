(() => {
  const game = window.VoxelCraft;
  const { AIR, WATER, LAVA, direction } = game;
  /** @param {number[]} position */
  function liquidAt(world,position) {
    const [x,y,z]=position;
    const cell=[Math.floor(x),Math.floor(y),Math.floor(z)], id=world.getBlock(...cell);
    return game.blocks[id].liquid && y-cell[1]<(world.fluidHeight?.(...cell)??1) ? id : AIR;
  }
  const HALF_WIDTH = 0.3;
  const PLAYER_HEIGHT = 1.8;
  const EYE_HEIGHT = 1.62;
  const EPSILON = 0.001;
  const RAY_TIE_EPSILON = 1e-9;
  const STEP = 1 / 120;

  function raycast(world, origin, ray, reach = 6, solidOnly=false) {
    const voxel = origin.map(Math.floor);
    const submerged = solidOnly ? AIR : liquidAt(world,origin);
    const step = ray.map(Math.sign);
    const delta = ray.map(value => value === 0 ? Infinity : Math.abs(1 / value));
    const next = ray.map((value, axis) => {
      if (!value) return Infinity;
      const boundary = voxel[axis] + (value > 0 ? 1 : 0);
      return (boundary - origin[axis]) / value;
    });
    let distance = 0;
    const normal = [0, 0, 0];
    while (distance <= reach) {
      const [x, y, z] = voxel;
      const blockId = world.getBlock(x, y, z);
      if (solidOnly ? game.blocks[blockId].solid : blockId !== AIR && blockId !== submerged) {
        const top = y + (blockId===game.BED ? game.BED_HEIGHT : game.blocks[blockId].liquid ? world.fluidHeight?.(x,y,z) ?? 1 : 1);
        if (origin[1]+ray[1]*distance <= top + RAY_TIE_EPSILON) {
          return { x, y, z, nx: normal[0], ny: normal[1], nz: normal[2], blockId, distance };
        }
        if (ray[1]<0) {
          const hit = (top-origin[1])/ray[1];
          if (hit<=Math.min(reach,...next)) return {x,y,z,nx:0,ny:1,nz:0,blockId,distance:hit};
        }
      }
      distance = Math.min(next[0], next[1], next[2]);
      if (distance > reach) return null;
      normal.fill(0);
      let enteredFace = false;
      for (let axis = 0; axis < 3; axis++) {
        if (Math.abs(next[axis] - distance) > RAY_TIE_EPSILON) continue;
        voxel[axis] += step[axis];
        next[axis] += delta[axis];
        // Break ties in X, Y, Z order so placement always has one face.
        if (!enteredFace) {
          normal[axis] = -step[axis];
          enteredFace = true;
        }
      }
    }
    return null;
  }

  const CAMERA_MODES=Object.freeze(['first','third-back','third-front']);
  const THIRD_PERSON_DISTANCE=4;
  const raycastSolid=(world,origin,ray,reach)=>raycast(world,origin,ray,reach,true);
  /** @returns {CameraState} */
  function computeCamera(world,player,mode=player?.cameraMode??'first',maxDistance=THIRD_PERSON_DISTANCE) {
    const {yaw,pitch}=player, origin=player.eye();
    if (!CAMERA_MODES.includes(mode)) mode='first';
    if (mode==='first') return {mode,eye:origin,yaw,pitch,distance:0};
    const front=mode==='third-front', ray=direction(yaw,pitch).map(v=>front?v:-v);
    const right=[Math.cos(yaw),0,Math.sin(yaw)], up=direction(yaw,pitch+Math.PI/2);
    const clearance=.18;
    let nearest=maxDistance+clearance, blocked=false;
    for (const [a,b] of [[0,0],[1,1],[1,-1],[-1,1],[-1,-1]]) {
      const start=origin.map((v,i)=>v+.12*(a*right[i]+b*up[i]));
      const hit=raycastSolid(world,start,ray,nearest);
      if (hit) { blocked=true; nearest=hit.distance; }
    }
    const distance=blocked ? Math.min(maxDistance,Math.max(0,nearest-clearance)) : maxDistance;
    return {mode,eye:origin.map((v,i)=>v+distance*ray[i]),distance,
      yaw:front?yaw+Math.PI:yaw,pitch:front?-pitch:pitch};
  }

  function bounds(position) {
    const [x, y, z] = position;
    return [[x - HALF_WIDTH, y, z - HALF_WIDTH], [x + HALF_WIDTH, y + PLAYER_HEIGHT, z + HALF_WIDTH]];
  }

  function overlapsBlock(position, x, y, z) {
    const [min, max] = bounds(position);
    return [x, y, z].every((value, axis) => (
      min[axis] < value + 1 && max[axis] > value
    ));
  }

  function supported(world,position) {
    const [x,y,z]=position;
    const floor=Math.floor(y-.05), edge=HALF_WIDTH-EPSILON/2;
    for (const dx of [-edge,edge]) for (const dz of [-edge,edge]) {
      const a=Math.floor(x+dx), b=Math.floor(z+dz);
      if (world.isSolid(a,floor,b) && (world.getBlock(a,floor,b)!==game.BED || y-.05<floor+game.BED_HEIGHT)) return true;
    }
    return false;
  }

  function moveAxis(world, position, axis, amount,guard=false) {
    if (!amount) return false;
    if (guard) {
      const candidate=[...position];
      candidate[axis]+=amount;
      if (!supported(world,candidate)) return true;
    }
    position[axis] += amount;
    const [min, max] = bounds(position);
    const lo = min.map(value => Math.floor(value + EPSILON / 2));
    const hi = max.map(value => Math.floor(value - EPSILON / 2));
    let blocked = false;
    for (let y = lo[1]; y <= hi[1]; y++) {
      for (let z = lo[2]; z <= hi[2]; z++) {
        for (let x = lo[0]; x <= hi[0]; x++) {
          if (!world.isSolid(x, y, z)) continue;
          const height=world.getBlock?.(x,y,z)===game.BED ? game.BED_HEIGHT : 1;
          if (min[1]+EPSILON/2>=y+height) continue;
          const cell = [x, y, z][axis];
          const positiveExtent = axis === 1 ? PLAYER_HEIGHT : HALF_WIDTH;
          const negativeExtent = axis === 1 ? 0 : HALF_WIDTH;
          position[axis] = amount > 0
            ? Math.min(position[axis], cell - positiveExtent - EPSILON)
            : Math.max(position[axis], cell + (axis===1 ? height : 1) + negativeExtent + EPSILON);
          blocked = true;
        }
      }
    }
    return blocked;
  }

  class Player {
    constructor(position) {
      this.position = position;
      this.voidTime=this.portalTimer=this.portalCooldown=0;
      this.insidePortal=false;
      this.bedSpawn=null;
      this.cameraMode='first';
      this.yaw = 0;
      this.pitch = -0.12;
      this.verticalSpeed = 0;
      this.grounded = false;
      this.accumulator = 0;
      this.hp=this.maxHp=20;
      this.armor=Array(4).fill(null);
      this.air=this.maxAir=10;
      this.flash=this.fallDistance=this.lavaTime=this.drownTime=this.healDelay=0;
      this.hunger=game.Hunger?.createState() ?? {hunger:20,saturation:5,exhaustion:0,regenTimer:0,starveTimer:0};
      this.attackCooldown=this.swingTimer=this.vx=this.vz=0;
      this.sprinting=false;
      this.sneaking=this.flying=false;
      /** @type {GameMode} */
      this.gameMode='survival';
      this.walkPhase=0;
      this.walkBob=0;
      this.cause='';
    }

    cycleCameraMode() {
      this.cameraMode=CAMERA_MODES[(CAMERA_MODES.indexOf(this.cameraMode)+1)%CAMERA_MODES.length];
      return this.cameraMode;
    }

    respawn(world) {
      const hadBed=!!this.bedSpawn;
      let bedSpawn=this.bedSpawn;
      if (bedSpawn) {
        const [x,y,z]=bedSpawn.map(Math.floor);
        // A distant bed may have streamed out since the player slept there.
        world.load?.(game.chunkCoord(x),game.chunkCoord(z));
        if (world.getBlock(x,y,z)!==game.BED) bedSpawn=null;
      }
      Object.assign(this,new Player(bedSpawn ? [...bedSpawn] : world.spawn()),
        {bedSpawn,bedMissing:hadBed && !bedSpawn,armor:this.armor,cameraMode:this.cameraMode,gameMode:this.gameMode});
    }

    hurt(amount,cause) {
      if ((this.gameMode==='creative' && cause!=='Fell out of the world') || !this.hp || amount<=0) return;
      const {damage}=game.applyArmorDamage(this.armor,amount,cause);
      this.hp=Math.max(0,Math.round((this.hp-damage)*1e8)/1e8);
      this.flash=.22;
      this.healDelay=4;
      this.hunger.regenTimer=0;
      if (!this.hp) this.cause=cause;
    }

    eat(foodSpec) { return game.Hunger.eat(this.hunger,foodSpec); }

    applyKnockback(kx,ky,kz) {
      if (![kx,ky,kz].every(Number.isFinite)) return;
      this.vx=game.clamp(kx,-20,20);
      this.vz=game.clamp(kz,-20,20);
      this.verticalSpeed=game.clamp(ky,-20,20);
      this.grounded=false;
    }

    tickPortal(world,dt) {
      const elapsed=Math.max(0,dt-this.portalCooldown);
      this.portalCooldown=Math.max(0,this.portalCooldown-dt);
      const [x,y,z]=this.position.map(Math.floor);
      const portal=game.blocks[world.getBlock(x,y,z)]?.portal;
      if (!portal) this.insidePortal=false;
      this.portalTimer=portal && !this.insidePortal ? this.portalTimer+elapsed : 0;
      if (this.portalTimer<.6-1e-9) return null;
      this.portalTimer=0;
      if (world.dimension==='overworld') return portal;
      return portal===world.dimension ? 'overworld' : null;
    }

    vitals(world,fall,moving,jumped) {
      this.voidTime=this.position[1]<(game.MIN_Y??-64)-8 ? this.voidTime+STEP : 0;
      if (this.voidTime>=.5-1e-9) {
        this.voidTime=0;
        this.hurt(4,'Fell out of the world');
      }
      if (this.gameMode==='creative') {
        this.fallDistance=this.lavaTime=this.drownTime=this.flash=0;
        this.air=this.maxAir;
        return;
      }
      const [min,max]=bounds(this.position);
      let wet=false, hot=false;
      for (let x=Math.floor(min[0]);x<max[0];x++) for (let z=Math.floor(min[2]);z<max[2];z++) {
        for (let y=Math.floor(min[1]);y<max[1];y++) {
          const id=liquidAt(world,[x,Math.max(min[1],y),z]);
          wet ||= id===WATER;
          hot ||= id===LAVA;
        }
      }
      this.flash=Math.max(0,this.flash-STEP);
      this.fallDistance=wet ? 0 : this.fallDistance+Math.max(0,fall);
      if (this.grounded) {
        this.hurt(Math.floor(this.fallDistance-3+EPSILON*1.1),'Fell from a high place');
        this.fallDistance=0;
      }
      this.lavaTime=hot ? this.lavaTime+STEP : 0;
      if (this.lavaTime>=.5-1e-9) {
        this.hurt(4,'Tried to swim in lava');
        this.lavaTime=0;
      }
      const underwater=liquidAt(world,this.eye())===WATER;
      this.air=game.clamp(this.air+(underwater?-STEP:4*STEP),0,10);
      const drowning=underwater && this.air<1e-9;
      this.drownTime=drowning ? this.drownTime+STEP : 0;
      if (this.drownTime>=1-1e-9) {
        this.hurt(2,'Drowned');
        this.drownTime=0;
      }
      const healingPaused=hot || drowning || this.healDelay>0;
      this.healDelay=this.healDelay<=STEP+1e-9 ? 0 : this.healDelay-STEP;
      if (game.Hunger) {
        const {heal,damage,cause}=game.Hunger.tick(this.hunger,{
          dt:STEP,hp:this.hp,maxHp:healingPaused ? this.hp : this.maxHp,
          sprinting:this.sprinting,moving,jumped,swimming:wet
        });
        this.hp+=heal;
        this.hurt(damage,cause);
      }
    }

    eye() {
      const [x, y, z] = this.position;
      return [x, y + EYE_HEIGHT - (this.sneaking ? .35 : 0), z];
    }

    target(world) {
      return raycast(world, this.eye(), direction(this.yaw, this.pitch));
    }

    /** @param {Set<string>} keys Held keyboard codes. @param {number} dt Seconds. */
    update(world, keys, dt) {
      this.accumulator += Math.min(dt, 0.05);
      while (this.hp && this.accumulator >= STEP) {
        this.accumulator -= STEP;
        this.step(world, keys);
      }
    }

    step(world, keys) {
      const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
      const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
      const [x, y, z] = this.position;
      const swimming = !this.flying && liquidAt(world,[x,y+.05,z]);
      const shift=keys.has('ShiftLeft') || keys.has('ShiftRight');
      const sprint=keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('DoubleW');
      const moving=!!(forward || strafe), jumped=!this.flying && !swimming && this.grounded && keys.has('Space');
      this.sneaking=shift && this.grounded && !swimming && !this.flying && !jumped;
      this.sprinting=!!(!swimming && !this.sneaking && moving && sprint && (this.gameMode==='creative' || game.Hunger?.canSprint(this.hunger)));
      this.attackCooldown=Math.max(0,this.attackCooldown-STEP);
      this.swingTimer=Math.max(0,this.swingTimer-STEP);
      const pace=this.flying ? (this.sprinting ? 14.5 : 9.5) : this.sneaking ? 1.5 :
        swimming===LAVA ? 1.15 : swimming ? 2.15 : this.sprinting ? 6.8 : 4.8;
      const soulSand=this.grounded && !this.flying && world.getBlock(Math.floor(x),Math.floor(y-.05),Math.floor(z))===game.SOUL_SAND;
      const speed = pace * (soulSand ? .6 : 1) * STEP / Math.max(1, Math.hypot(forward, strafe));
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      moveAxis(world, this.position, 0, (sin * forward + cos * strafe) * speed+this.vx*STEP,this.sneaking);
      moveAxis(world, this.position, 2, (-cos * forward + sin * strafe) * speed+this.vz*STEP,this.sneaking);
      this.vx*=.94; this.vz*=.94;

      if (swimming && world.getFluidLevel) {
        const cell=[x,y+.05,z].map(Math.floor), level=world.getFluidLevel(...cell);
        if (level && level<8) for (const axis of [0,2]) for (const sign of [-1,1]) {
          const n=[...cell]; n[axis]+=sign;
          if (world.getBlock(...n)===swimming && world.getFluidLevel(...n)<level)
            moveAxis(world,this.position,axis,-sign*.4*STEP);
        }
      }
      if (this.flying) {
        this.verticalSpeed=7.5*(Number(keys.has('Space'))-Number(shift));
      } else if (swimming===LAVA) {
        this.verticalSpeed+=( (keys.has('Space')?2:-.8)-this.verticalSpeed)*.18;
      } else if (swimming) {
        this.verticalSpeed = keys.has('Space') ? 4.75 : Math.max(-1.7, this.verticalSpeed - 7 * STEP);
      } else if (jumped) {
        this.verticalSpeed = 7.6;
      } else {
        this.verticalSpeed = Math.max(-32, this.verticalSpeed - 23 * STEP);
      }
      const blocked = moveAxis(world, this.position, 1, this.verticalSpeed * STEP);
      this.grounded = blocked && this.verticalSpeed < 0;
      if (this.grounded) this.flying=false;
      const walking = moving && this.grounded && !swimming && (x !== this.position[0] || z !== this.position[2]);
      if (walking) this.walkPhase += STEP * (this.sprinting ? 13 : 9);
      this.walkBob += (Number(walking) - this.walkBob) * STEP * 12;
      if (blocked) this.verticalSpeed = 0;
      this.vitals(world,y-this.position[1],moving || Boolean(swimming && keys.has('Space')),jumped);
    }
  }

  Object.assign(game, { raycast, overlapsBlock, Player, liquidAt, CAMERA_MODES, THIRD_PERSON_DISTANCE, raycastSolid, computeCamera });
})();
