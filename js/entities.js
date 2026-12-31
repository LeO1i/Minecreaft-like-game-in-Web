(() => {
  const game=window.VoxelCraft;
  const species=game.Combat.MOB_SPECS;
  const passive=Object.keys(species).filter(key=>!species[key].hostile);
  const hostile=Object.keys(species).filter(key=>species[key].hostile && !species[key].dimension);
  const populations={overworld:hostile,nether:['blaze','ghast','zombified_piglin'],end:['enderman']};
  const causes={arrow:'Shot by a skeleton',fireball:'Burned by a blaze',ghast_fireball:'Fireballed by a ghast',
    dragon_fireball:'Roasted by the Ender Dragon'};
  const SPAWN_RULES=Object.freeze({
    MIN_DISTANCE:24, MAX_DISTANCE:44, DESPAWN_DISTANCE:48, LIGHT_RADIUS:7,
    HOSTILE_CAP:6, PASSIVE_CAP:16, TOTAL_CAP:20
  });
  const minY=game.MIN_Y??0, maxY=game.MAX_Y??game.HEIGHT-1;
  const daylight=weather=>(weather?.timeOfDay??1)>=.5;
  const stormDark=weather=>weather?.type==='thunder' && (weather.intensity??0)>.5;

  function nearbyLight(world,x,y,z) {
    const radius=SPAWN_RULES.LIGHT_RADIUS;
    for (let dx=-radius;dx<=radius;dx++) {
      const reach=radius-Math.abs(dx);
      for (let dz=-reach;dz<=reach;dz++) {
        const bx=x+dx,bz=z+dz,dy=reach-Math.abs(dz);
        if (!world.chunkAt(game.chunkCoord(bx),game.chunkCoord(bz))) continue;
        for (let by=Math.max(minY,y-dy);by<=Math.min(maxY,y+dy);by++) {
          if (game.blocks[world.getBlock(bx,by,bz)]?.emissive) return true;
        }
      }
    }
    return false;
  }

  function canSpawnAt(world,type,x,y,z,playerPos,weather=null) {
    if (!Object.hasOwn(species,type) || !Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return false;
    const spec=species[type],mx=x+.5,mz=z+.5;
    const dimension=world.dimension??'overworld';
    if (spec.boss || (dimension!==(spec.dimension??'overworld') &&
      !(dimension==='overworld' && spec.rareOverworld && !daylight(weather)))) return false;
    if (y<=minY || y+Math.ceil(spec.height)>maxY || !world.chunkAt(game.chunkCoord(x),game.chunkCoord(z))) return false;
    if (playerPos) {
      const distance=Math.hypot(mx-playerPos[0],y-(playerPos[1]??0),mz-playerPos[2]);
      if (!(distance>=SPAWN_RULES.MIN_DISTANCE && distance<=SPAWN_RULES.MAX_DISTANCE)) return false;
    }
    const id=world.getBlock(x,y-1,z),floor=game.blocks[id];
    if (dimension==='nether' && ![game.NETHERRACK,game.NETHER_BRICKS,game.SOUL_SAND].includes(id)) return false;
    if (dimension==='end' && ![game.END_STONE,game.OBSIDIAN,game.PURPUR_BLOCK].includes(id)) return false;
    if (floor?.solid!==true || floor.translucent || floor.liquid || id===game.BEDROCK || id===game.LEAVES) return false;
    if (!spec.hostile && (id!==game.GRASS || !daylight(weather))) return false;

    const radius=type==='spider' ? .65 : .25*spec.height;
    for (let bx=Math.floor(mx-radius);bx<=Math.floor(mx+radius);bx++) {
      for (let bz=Math.floor(mz-radius);bz<=Math.floor(mz+radius);bz++) {
        for (let by=y;by<=Math.floor(y+spec.height-1e-8);by++) {
          if (world.getBlock(bx,by,bz)!==game.AIR) return false;
        }
      }
    }
    if (dimension!=='overworld') return true;
    const sky=game.openSky(world,x,y,z);
    if (!spec.hostile) return sky===true;
    if (sky && daylight(weather) && !stormDark(weather)) return false;
    return !nearbyLight(world,x,y,z);
  }
  const raining = weather => (weather?.type==='rain' || weather?.type==='thunder') && weather.intensity>.2;
  const skyAbove = (world,e) => game.openSky(world,Math.floor(e.x),Math.floor(e.y+species[e.species].height),Math.floor(e.z));
  function isExposedToSunlight(world,e,weather,fluid) {
    return species[e.species]?.burnsInSunlight===true && (weather?.timeOfDay??1)>=.5 && !raining(weather)
      && (fluid??game.liquidAt(world,[e.x,e.y+.05,e.z]))!==game.WATER && skyAbove(world,e);
  }
  // Distance to the first intersection along a finite ray, shared by melee and arrows.
  function boxHit(origin,ray,reach,lo,hi) {
    let near=0,far=reach;
    for (let i=0;i<3;i++) {
      if (!ray[i]) {
        if (origin[i]<lo[i] || origin[i]>hi[i]) return Infinity;
      } else {
        const a=(lo[i]-origin[i])/ray[i],b=(hi[i]-origin[i])/ray[i];
        near=Math.max(near,Math.min(a,b)); far=Math.min(far,Math.max(a,b));
      }
    }
    return near<=far ? near : Infinity;
  }
  const gravity=18;
  class EntityManager {
    constructor(world,saved=[],state=null,events={}) {
      this.world=world;
      this.state=state??{dragonDefeated:false};
      this.events=events;
      this.healTimer=0;
      this.entities=[];
      this.arrows=[];
      this.nextId=1;
      this.timer=0;
      for (const e of saved) this.spawn(e.species,e.x,e.y,e.z,e);
      if (state && world.dimension==='end') this.spawn('ender_dragon',0,78,0);
    }

    spawn(type,x,y,z,saved={}) {
      if (!Object.hasOwn(species,type)) return;
      if (species[type].boss && (this.state.dragonDefeated || this.entities.some(e=>e.species===type))) return;
      const enemy=species[type].hostile;
      if (!species[type].boss && (this.entities.length>=SPAWN_RULES.TOTAL_CAP ||
        this.entities.filter(e=>species[e.species].hostile===enemy).length >= (enemy?SPAWN_RULES.HOSTILE_CAP:SPAWN_RULES.PASSIVE_CAP))) return;
      const animal={id:this.nextId,species:type,x,y,z,hp:species[type].hp,yaw:Math.random()*Math.PI*2,
        vx:0,vy:0,vz:0,attackCooldown:0,fall:0,flash:0,flee:0,walk:0,moving:false,decision:Math.random()*2,
        burn:0,fireTimer:0,fireTick:0,fuse:0,...saved};
      if (species[type].boss) Object.assign(animal,{attackPhase:'orbit',phaseTimer:5.5,nextAttack:'dive',
        jawOpen:0,pitch:0,breathTick:0,healingCrystal:null});
      this.nextId=Math.max(this.nextId,animal.id+1);
      this.entities.push(animal);
      return animal;
    }

    populate(position,enemy=false,weather=null) {
      const [px,py=0,pz]=position;
      const dimension=this.world.dimension??'overworld';
      if (!enemy && dimension!=='overworld') return;
      const names=enemy?populations[dimension]:passive;
      const rare=enemy && dimension==='overworld' && !daylight(weather) && Math.random()>.95;
      const type=rare?'enderman':names[(this.nextId-1)%names.length];
      const {MIN_DISTANCE:minR,MAX_DISTANCE:maxR}=SPAWN_RULES;
      const low=Math.max(minY+2,Math.floor(py)-24),high=Math.min(maxY-2,Math.floor(py)+24);
      const surfaceAllowed=dimension!=='overworld' || !daylight(weather) || stormDark(weather);
      if (!enemy && !daylight(weather)) return;
      const stride=game.CHUNK_SIZE**2;
      for (let i=0;i<32;i++) {
        const angle=Math.random()*Math.PI*2,r=Math.sqrt(minR**2+Math.random()*(maxR**2-minR**2));
        const x=Math.floor(px+r*Math.cos(angle)),z=Math.floor(pz+r*Math.sin(angle));
        const chunk=this.world.chunkAt(game.chunkCoord(x),game.chunkCoord(z));
        if (!chunk) continue;
        const data=chunk.data,base=game.worldIndex(game.localCoord(x),minY,game.localCoord(z));
        const blockAt=y=>data[base+(y-minY)*stride];
        const valid=y=>canSpawnAt(this.world,type,x,y,z,position,weather);
        // Even the highest two layers can shade a hostile spawn below them.
        let top=enemy ? maxY : maxY-2;
        while (top>minY && (enemy ? !game.blocks[blockAt(top)]?.solid : blockAt(top)===game.AIR)) top--;
        if (top<=minY) continue;
        if (!enemy) {
          if (valid(top+1)) return this.spawn(type,x+.5,top+1,z+.5);
          continue;
        }
        // Give caves a chance even when the surface is dark enough to spawn on.
        const surfaceFirst=surfaceAllowed && Math.random()<.5;
        if (surfaceFirst && valid(top+1)) return this.spawn(type,x+.5,top+1,z+.5);
        for (let y=Math.min(high,top-1);y>=low;y--) {
          if (blockAt(y)===game.AIR && game.blocks[blockAt(y-1)]?.solid && valid(y))
            return this.spawn(type,x+.5,y,z+.5);
        }
        if (surfaceAllowed && !surfaceFirst && valid(top+1)) return this.spawn(type,x+.5,top+1,z+.5);
      }
    }

    fireArrow({x,y,z,vx,vy,vz,owner,damage,kind='arrow'}) {
      const arrow={x,y,z,vx,vy,vz,owner,damage,kind,age:0};
      this.arrows.push(arrow);
      return arrow;
    }

    stepArrows(dt,player,onDrop,opts={}) {
      if (!this.arrows.length) return;
      this.arrows=this.arrows.filter(a=>{
        // Sweep short chords of the ballistic arc, clipping each to the first solid face.
        let remaining=Math.min(dt,12-a.age);
        a.age+=dt;
        while (remaining>0) {
          const t=Math.min(remaining,1/30),origin=[a.x,a.y,a.z];
          remaining-=t;
          const g=a.kind==='arrow'?gravity:0;
          const delta=[a.vx*t,(a.vy-g*t/2)*t,a.vz*t],length=Math.hypot(...delta);
          a.vy-=g*t;
          if (!length) continue;
          const ray=delta.map(v=>v/length),wall=game.raycastSolid(this.world,origin,ray,length);
          const reach=wall?.distance??length;
          const knockback=game.Combat.knockback(a.vx,a.vz,5);
          if (a.owner==='player') {
            if (this.attack(origin,ray,reach,{...opts,damage:a.damage,knockback,onDrop})) {
              opts.onHit?.();
              return false;
            }
          } else if (player && player.gameMode!=='creative') {
            const [x,y,z]=player.position;
            const hit=boxHit(origin,ray,reach,[x-.3,y,z-.3],[x+.3,y+1.8,z+.3]);
            if (hit<reach) {
              player.hurt(a.damage,causes[a.kind]);
              player.applyKnockback(...knockback);
              this.impact(a,ray,hit,null,onDrop,opts);
              return false;
            }
          }
          if (wall) { this.impact(a,ray,reach,player,onDrop,opts); return false; }
          a.x+=delta[0]; a.y+=delta[1]; a.z+=delta[2];
        }
        return a.age<12;
      });
    }

    impact(a,ray,distance,player,onDrop,opts) {
      if (a.kind!=='ghast_fireball' && a.kind!=='dragon_fireball') return;
      const point={x:a.x+ray[0]*distance,y:a.y+ray[1]*distance,z:a.z+ray[2]*distance};
      // Direct hits already dealt full damage. Only ghasts excavate terrain.
      this.blast(point,2,a.damage,causes[a.kind],player,onDrop,opts,a.kind==='ghast_fireball');
    }

    explode(e,player,onDrop,opts) {
      const spec=species[e.species];
      e.hp=0;
      e.detonated=true;
      this.blast(e,spec.explosionRadius,spec.explosionDamage,'Blown up by a creeper',player,onDrop,opts);
    }

    blast(e,r,power,cause,player,onDrop,opts,excavate=true) {
      opts.onExplosion?.();
      if (excavate) for (let x=Math.floor(e.x-r);x<=e.x+r;x++) {
        for (let z=Math.floor(e.z-r);z<=e.z+r;z++) {
          for (let y=Math.max(minY,Math.floor(e.y-r));y<=Math.min(maxY,e.y+r);y++) {
            if (Math.hypot(x+.5-e.x,y+.5-e.y,z+.5-e.z)>r) continue;
            const id=this.world.getBlock(x,y,z),block=game.blocks[id];
            if (id===game.AIR || id===game.BEDROCK || id===game.OBSIDIAN || block.liquid) continue;
            if (this.world.setBlock(x,y,z,game.AIR)===false) continue;
            opts.onBlockChanged?.(x,y,z,id);
            const drop=game.BLOCK_MINING?.[id];
            if (block.solid && drop?.dropId && Math.random()<.3) {
              onDrop?.({id:drop.dropId,count:drop.dropCount},{x:x+.5,y,z:z+.5});
            }
          }
        }
      }
      const blast=(x,y,z,mob)=>{
        const dx=x-e.x,dz=z-e.z,force=1-Math.hypot(dx,y-e.y,dz)/(r*1.5);
        if (force<=0) return;
        const damage=power*force,impulse=game.Combat.knockback(dx,dz,12*force);
        impulse[1]=7*force;
        if (mob) {
          mob.hp-=damage; mob.flash=.2;
          [mob.vx,mob.vy,mob.vz]=impulse;
        } else {
          player.hurt(damage,cause);
          player.applyKnockback(...impulse);
        }
      };
      if (player && player.gameMode!=='creative') blast(...player.position);
      for (const mob of this.entities) if (mob.hp>0) blast(mob.x,mob.y,mob.z,mob);
    }

    hostileAction(e,position,dt,player,onDrop,opts) {
      if (player.gameMode==='creative') {
        e.moving=false;
        e.fuse=0;
        return;
      }
      const spec=species[e.species],action=game.Combat.computeHostileAction(e,position,dt);
      e.attackCooldown=Math.max(0,e.attackCooldown-dt);
      e.yaw=action.yaw;
      e.moving=action.chasing;
      const distance=Math.hypot(e.x-position[0],e.y-position[1],e.z-position[2]);
      if (!action.hit && !spec.fuseTime && !(spec.ranged && distance<=9)) return;
      const from=[e.x,e.y+spec.height*.75,e.z];
      const delta=player.eye().map((v,i)=>v-from[i]),length=Math.hypot(...delta);
      const special=spec.ranged || !!spec.fuseTime;
      const visible=distance<=spec.aggroRange && (!length || !game.raycast(this.world,from,delta.map(v=>v/length),length,special));
      if (special && !visible && distance<=spec.aggroRange) e.moving=true;
      if (spec.fuseTime) {
        if (!visible || distance>5) e.fuse=Math.max(0,e.fuse-dt*1.5);
        else if (distance<=spec.attackRange) {
          if (!e.fuse) opts.onFuse?.();
          e.fuse+=dt;
          if (e.fuse>=spec.fuseTime-1e-9) this.explode(e,player,onDrop,opts);
        }
      } else if (visible && action.hit) {
        if (spec.ranged) {
          e.moving=false;
          // Aim at chest height and compensate for gravity during flight.
          const [x,y,z]=from,dx=position[0]-x,dy=position[1]+1-y,dz=position[2]-z;
          const t=Math.hypot(dx,dy,dz)/spec.arrowSpeed;
          const aimY=spec.projectile?dy:dy+gravity*t*t/2,scale=spec.arrowSpeed/(Math.hypot(dx,aimY,dz)||1);
          this.fireArrow({x,y,z,vx:dx*scale,vy:aimY*scale,vz:dz*scale,owner:e.species,damage:action.damage,kind:spec.projectile});
          if (spec.projectile) opts.onFireball?.(); else opts.onBow?.();
        } else {
          player.hurt(action.damage,action.cause);
          player.applyKnockback(...action.knockback);
        }
        e.attackCooldown=spec.attackCooldown;
      }
    }

    nearestCrystal(e) {
      let nearest=null,best=Infinity;
      for (const [x,z] of game.END_TOWERS) {
        const cx=game.chunkCoord(x),cz=game.chunkCoord(z);
        const loaded=this.world.chunkAt(cx,cz);
        const edits=this.world.edits?.get(`${cx},${cz}`);
        // For unloaded terrain only the generated cap and subsequent edits matter.
        const natural=!loaded && this.world.dimension==='end' && this.world.seed!=null ?
          game.endTowerCap(x,z,this.world.seed)+1 : -1;
        for (let y=77;y<=93;y++) {
          const edit=edits?.get(game.worldIndex(game.localCoord(x),y,game.localCoord(z)));
          const intact=edit ? edit[0]===game.END_CRYSTAL :
            loaded ? this.world.getBlock(x,y,z)===game.END_CRYSTAL : y===natural;
          if (!intact) continue;
          const d=(x+.5-e.x)**2+(y+.5-e.y)**2+(z+.5-e.z)**2;
          if (d<best) { best=d; nearest=[x+.5,y+.5,z+.5]; }
        }
      }
      return nearest;
    }

    hasCrystal() { return !!this.nearestCrystal({x:0,y:78,z:0}); }

    healDragon(e,dt,opts) {
      const max=species[e.species].hp,wasHealing=!!e.healingCrystal;
      const crystal=e.hp<max ? this.nearestCrystal(e) : null;
      e.healingCrystal=crystal;
      if (!crystal) { this.healTimer=0; return; }
      this.healTimer+=dt*2;
      const points=Math.floor(this.healTimer+1e-9);
      this.healTimer-=points;
      e.hp=Math.min(max,e.hp+points);
      opts.onDragonHeal?.(e,crystal,wasHealing);
      if (e.hp===max) { e.healingCrystal=null; this.healTimer=0; }
    }

    dragonBreath(e,position,dt,opts) {
      const spec=species[e.species];
      const mouth=[e.x+Math.sin(e.yaw)*5,e.y+2.3,e.z-Math.cos(e.yaw)*5];
      const dx=position[0]-mouth[0],dy=position[1]+1-mouth[1],dz=position[2]-mouth[2];
      const length=Math.hypot(dx,dy,dz)||1,dir=[dx/length,dy/length,dz/length];
      opts.onDragonBreath?.(mouth,dir,e);
      e.breathTick-=dt;
      if (e.breathTick<=1e-9) {
        this.fireArrow({x:mouth[0],y:mouth[1],z:mouth[2],vx:dir[0]*spec.arrowSpeed,
          vy:dir[1]*spec.arrowSpeed,vz:dir[2]*spec.arrowSpeed,owner:e.species,damage:spec.attackDamage,kind:spec.projectile});
        opts.onFireball?.();
        e.breathTick+=.8;
      }
    }

    fly(e,dt,position,blocked,player=null,opts=this.events) {
      const spec=species[e.species];
      let speed=spec.speed;
      let altitude=position[1]+(e.species==='ghast'?7:2.5);
      let dx=e.moving?Math.sin(e.yaw):0,dz=e.moving?-Math.cos(e.yaw):0;
      if (spec.boss) {
        const active=player && player.gameMode!=='creative' && this.world.dimension==='end';
        e.attackCooldown=Math.max(0,e.attackCooldown-dt);
        if (!active) { e.attackPhase='orbit'; e.phaseTimer=5.5; }
        else if ((e.phaseTimer-=dt)<=1e-9) {
          if (e.attackPhase==='orbit') {
            e.attackPhase=e.nextAttack;
            const dive=e.attackPhase==='dive';
            e.nextAttack=dive?'breath':'dive';
            e.phaseTimer+=dive?3:3.2;
            e.breathTick=dt;
            opts.onDragonAttack?.(e.attackPhase,e);
          } else { e.attackPhase='orbit'; e.phaseTimer+=5.5; }
        }
        const breath=e.attackPhase==='breath';
        if (e.attackPhase==='dive') {
          dx=position[0]-e.x; dz=position[2]-e.z;
          altitude=position[1]+1.8;
          speed*=1.45;
          e.jawOpen=.7;
        } else {
          const x=e.x-(breath?position[0]:0),z=e.z-(breath?position[2]:0);
          const angle=Math.atan2(z,x),radial=((breath?16:30)-Math.hypot(x,z))/5;
          dx=radial*Math.cos(angle)-Math.sin(angle);
          dz=radial*Math.sin(angle)+Math.cos(angle);
          altitude=breath?position[1]+10:82;
          e.jawOpen=breath?1:e.jawOpen*Math.exp(-6*dt);
        }
      }
      const scale=speed/Math.max(1,Math.hypot(dx,dz)),blend=1-Math.exp(-4*dt);
      e.vx+=(dx*scale-e.vx)*blend;
      e.vz+=(dz*scale-e.vz)*blend;
      e.vy+=(Math.max(-speed,Math.min(speed,altitude-e.y))-e.vy)*blend;
      const x=e.x+e.vx*dt,z=e.z+e.vz*dt,y=e.y+e.vy*dt;
      if (spec.boss || !blocked(x,e.y,z)) { e.x=x; e.z=z; }
      if (spec.boss || !blocked(e.x,y,e.z)) e.y=y;
      if (spec.boss) {
        const ax=position[0]-x,az=position[2]-z;
        e.moving=true;
        e.yaw=e.attackPhase==='breath'?Math.atan2(ax,-az):Math.atan2(e.vx,-e.vz);
        if (e.attackPhase==='dive') {
          e.pitch=Math.max(-.6,Math.min(.6,Math.atan2(e.vy,Math.hypot(e.vx,e.vz))));
          if (!e.attackCooldown && Math.hypot(ax,y-position[1],az)<4) {
            player.hurt(8,'Mauled by the Ender Dragon');
            player.applyKnockback(...game.Combat.knockback(ax,az,12));
            e.attackCooldown=1.5;
          }
        } else e.pitch*=1-blend;
        if (e.attackPhase==='breath') this.dragonBreath(e,position,dt,opts);
        this.healDragon(e,dt,opts);
      }
      e.walk+=dt*4;
    }

    teleport(e,opts) {
      const start=Math.random()*Math.PI*2;
      for (let i=0;i<24;i++) {
        const angle=start+i*2.4,r=6+6*Math.random();
        const x=e.x+Math.cos(angle)*r,z=e.z+Math.sin(angle)*r;
        const bx=Math.floor(x),bz=Math.floor(z);
        if (!this.world.chunkAt(game.chunkCoord(bx),game.chunkCoord(bz))) continue;
        for (let y=Math.min(maxY-3,Math.floor(e.y)+5);y>=Math.max(minY+1,Math.floor(e.y)-6);y--) {
          if (!this.world.isSolid(bx,y-1,bz)) continue;
          let clear=true;
          for (let a=Math.floor(x-.725);a<=x+.725;a++) for (let b=Math.floor(z-.725);b<=z+.725;b++) {
            for (let h=y;h<y+3;h++) if (this.world.getBlock(a,h,b)!==game.AIR) clear=false;
          }
          if (!clear) continue;
          Object.assign(e,{x,y,z,vx:0,vy:0,vz:0,fall:0});
          opts.onTeleport?.(e);
          return;
        }
      }
    }

    update(position,dt,player,onDrop,weather=null,opts=this.events) {
      if (player && this.world.dimension==='end' && !this.state.dragonDefeated && !this.entities.some(e=>species[e.species].boss))
        this.spawn('ender_dragon',0,78,0);
      this.stepArrows(dt,player,onDrop,opts);
      this.timer-=dt;
      if (this.timer<=0 && this.entities.length<SPAWN_RULES.TOTAL_CAP) {
        this.populate(position,false,weather);
        if (player && this.entities.filter(e=>species[e.species].hostile).length<SPAWN_RULES.HOSTILE_CAP) this.populate(position,true,weather);
        this.timer=.9;
      }
      for (const e of this.entities) {
        if (e.y<(game.MIN_Y??-64)-16) { e.hp=0; continue; }
        if (e.hp<=0 || (!species[e.species].boss && !this.world.chunkAt(game.chunkCoord(e.x),game.chunkCoord(e.z)))) continue;
        if (player && species[e.species].hostile && !species[e.species].boss) this.hostileAction(e,position,dt,player,onDrop,opts);
        if (e.hp>0) this.step(e,dt,weather,position,opts,player);
      }
      // A blast may have killed a mob that already took its turn.
      this.entities=this.entities.filter(e=>{
        if (e.hp<=0 && !e.detonated && e.y>=(game.MIN_Y??-64)-16) this.loot(e,onDrop,opts);
        return e.hp>0 && (species[e.species].boss || Math.hypot(e.x-position[0],e.y-position[1],e.z-position[2])<=SPAWN_RULES.DESPAWN_DISTANCE);
      });
    }

    step(e,dt,weather=null,position=[e.x,e.y,e.z],opts=this.events,player=null) {
      if (e.y<(game.MIN_Y??-64)-16) { e.hp=0; return; }
      const world=this.world;
      e.flash=Math.max(0,e.flash-dt);
      e.flee=Math.max(0,e.flee-dt);
      e.decision-=dt;
      if (!species[e.species].hostile && e.decision<=0) {
        e.moving=!e.moving;
        e.decision=1+Math.random()*3;
        e.yaw=Math.random()*Math.PI*2;
      }
      const height=species[e.species].height, radius=.25*height;
      const blocked=(x,bottom,z,top=bottom+height)=>{
        for (let i=Math.floor(x-radius);i<x+radius;i++) {
          for (let k=Math.floor(z-radius);k<z+radius;k++) {
            for (let j=Math.floor(bottom);j<top-1e-8;j++) if (world.isSolid(i,j,k)) return true;
          }
        }
        return false;
      };
      if (species[e.species].flying) return this.fly(e,dt,position,blocked,player,opts);
      const fluid=game.liquidAt(world,[e.x,e.y+.05,e.z]);
      if (species[e.species].teleports) {
        e.teleportDelay=Math.max(0,(e.teleportDelay??0)-dt);
        if (!e.teleportDelay && (fluid===game.WATER || (raining(weather) && skyAbove(world,e)))) {
          e.teleportDelay=1;
          return this.teleport(e,opts);
        }
      }
      if (fluid===game.WATER || (e.fireTimer>0 && raining(weather) && skyAbove(world,e))) {
        e.fireTimer=e.fireTick=0;
      } else if (isExposedToSunlight(world,e,weather,fluid)) {
        e.fireTimer=Math.max(e.fireTimer,8);
      }
      if (e.fireTimer>0) {
        e.fireTick+=Math.min(dt,e.fireTimer);
        e.fireTimer=Math.max(0,e.fireTimer-dt);
        while (e.fireTick>=1-1e-9) {
          e.fireTick-=1; e.hp--; e.flash=.2;
          if (e.hp<=0) return;
        }
        if (!e.fireTimer) e.fireTick=0;
      }
      e.burn=fluid===game.LAVA ? e.burn+dt : 0;
      if (e.burn>=.5) { e.hp-=4; e.flash=.2; e.burn=0; }
      const grounded=blocked(e.x,e.y-.01,e.z,e.y);
      if (e.vx || e.vz) {
        const nx=e.x+dt*e.vx,nz=e.z+dt*e.vz;
        if (!blocked(nx,e.y,nz)) { e.x=nx; e.z=nz; }
        const decay=Math.exp(-7*dt);
        e.vx*=decay; e.vz*=decay;
        if (Math.hypot(e.vx,e.vz)<.01) e.vx=e.vz=0;
      }
      if (e.moving && !(e.flash && species[e.species].hostile)) {
        const d=dt*(species[e.species].hostile ? species[e.species].speed : e.flash && e.flee ? 6 : e.flee ? 3.6 : 1.1);
        const x=e.x+Math.sin(e.yaw)*d,z=e.z-Math.cos(e.yaw)*d;
        if (!blocked(x,e.y,z)) {
          e.x=x; e.z=z; e.walk+=d*6;
        } else if (grounded && !blocked(e.x,e.y,e.z,e.y+height+1) && !blocked(x,e.y+1,z)) e.vy=7.4;
        else if (grounded) e.yaw+=1.8;
      }
      if (fluid===game.WATER) { e.vy=1.2; e.fall=0; }
      else e.vy=Math.max(-18,e.vy-dt*20);
      const y=e.y+e.vy*dt;
      if (e.vy<0 && blocked(e.x,y,e.z,e.y)) {
        const floor=Math.floor(y)+1;
        const damage=Math.max(0,Math.floor(e.fall+e.y-floor-3));
        if (damage) { e.hp-=damage; e.flash=.2; }
        e.y=floor; e.vy=e.fall=0;
      } else if (e.vy>0 && blocked(e.x,e.y+height,e.z,y+height)) {
        e.y=Math.ceil(e.y+height-1e-8)-height;
        e.vy=0;
      }
      else { e.fall+=Math.max(0,e.y-y); e.y=y; }
      if (e.y<(game.MIN_Y??-64)-16) e.hp=0;
    }

    loot(e,onDrop,opts) {
      if (species[e.species].boss && this.world.dimension==='end' && !this.state.dragonDefeated) {
        this.state.dragonDefeated=true;
        for (let x=-2;x<=2;x++) for (let z=-2;z<=2;z++) {
          if (x*x+z*z>6) continue;
          const center=!x && !z;
          this.world.setBlock(x,center?66:62,z,center?game.DRAGON_EGG:game.END_PORTAL);
          opts.onUrgentEdit?.(x,z);
        }
        opts.onDragonDefeated?.();
      }
      for (const stack of game.Combat.getMobDrops(e.species)) onDrop?.(stack,e);
    }

    attack(origin,ray,reach=6,opts={}) {
      let hit;
      for (const e of this.entities) {
        if (e.hp<=0) continue;
        const h=species[e.species].height;
        const c=Math.abs(Math.cos(e.yaw)),s=Math.abs(Math.sin(e.yaw));
        const rx=species[e.species].flying ? h*.45 : species[e.species].hostile ? (e.species==='spider'?.65:.4) : h*(.35*c+.6*s);
        const rz=species[e.species].hostile ? rx : h*(.35*s+.6*c);
        const lo=[e.x-rx,e.y,e.z-rz],hi=[e.x+rx,e.y+h,e.z+rz];
        const near=boxHit(origin,ray,reach,lo,hi);
        if (near<reach) { hit=e; reach=near; }
      }
      if (!hit) return false;
      opts={...this.events,...opts};
      if (species[hit.species].neutral) hit.provoked=true;
      hit.hp-=opts.damage??4; hit.flash=.2; hit.moving=true;
      [hit.vx,hit.vy,hit.vz]=opts.knockback??[0,4,0];
      hit.decision=hit.flee=2; hit.yaw=Math.atan2(ray[0],-ray[2]);
      if (hit.hp<=0) {
        this.entities.splice(this.entities.indexOf(hit),1);
        this.loot(hit,opts.onDrop,opts);
      } else if (species[hit.species].teleports) this.teleport(hit,opts);
      return true;
    }
  }
  Object.assign(game,{species,EntityManager,isExposedToSunlight,SPAWN_RULES,canSpawnAt});
})();
