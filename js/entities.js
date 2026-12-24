(() => {
  const game=window.VoxelCraft;
  const species=game.Combat.MOB_SPECS;
  const passive=Object.keys(species).filter(key=>!species[key].hostile);
  const hostile=Object.keys(species).filter(key=>species[key].hostile);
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
    if (y<=minY || y+Math.ceil(spec.height)>maxY || !world.chunkAt(game.chunkCoord(x),game.chunkCoord(z))) return false;
    if (playerPos) {
      const distance=Math.hypot(mx-playerPos[0],y-(playerPos[1]??0),mz-playerPos[2]);
      if (!(distance>=SPAWN_RULES.MIN_DISTANCE && distance<=SPAWN_RULES.MAX_DISTANCE)) return false;
    }
    const id=world.getBlock(x,y-1,z),floor=game.blocks[id];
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
  class EntityManager {
    constructor(world,saved=[]) {
      this.world=world;
      this.entities=[];
      this.nextId=1;
      this.timer=0;
      for (const e of saved) this.spawn(e.species,e.x,e.y,e.z,e);
    }

    spawn(type,x,y,z,saved={}) {
      if (this.entities.length>=SPAWN_RULES.TOTAL_CAP || !Object.hasOwn(species,type)) return;
      const enemy=species[type].hostile;
      if (this.entities.filter(e=>species[e.species].hostile===enemy).length >= (enemy?SPAWN_RULES.HOSTILE_CAP:SPAWN_RULES.PASSIVE_CAP)) return;
      const animal={id:this.nextId,species:type,x,y,z,hp:species[type].hp,yaw:Math.random()*Math.PI*2,
        vx:0,vy:0,vz:0,attackCooldown:0,fall:0,flash:0,flee:0,walk:0,moving:false,decision:Math.random()*2,
        burn:0,fireTimer:0,fireTick:0,...saved};
      this.nextId=Math.max(this.nextId,animal.id+1);
      this.entities.push(animal);
      return animal;
    }

    populate(position,enemy=false,weather=null) {
      const [px,py=0,pz]=position;
      const names=enemy?hostile:passive;
      const type=names[(this.nextId-1)%names.length];
      const {MIN_DISTANCE:minR,MAX_DISTANCE:maxR}=SPAWN_RULES;
      const low=Math.max(minY+2,Math.floor(py)-24),high=Math.min(maxY-2,Math.floor(py)+24);
      const surfaceAllowed=!daylight(weather) || stormDark(weather);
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

    update(position,dt,player,onDrop,weather=null) {
      this.timer-=dt;
      if (this.timer<=0 && this.entities.length<SPAWN_RULES.TOTAL_CAP) {
        this.populate(position,false,weather);
        if (player && this.entities.filter(e=>species[e.species].hostile).length<SPAWN_RULES.HOSTILE_CAP) this.populate(position,true,weather);
        this.timer=.9;
      }
      this.entities=this.entities.filter(e=>{
        if (Math.hypot(e.x-position[0],e.y-position[1],e.z-position[2])>SPAWN_RULES.DESPAWN_DISTANCE) return false;
        if (this.world.chunkAt(game.chunkCoord(e.x),game.chunkCoord(e.z))) {
          if (player && species[e.species].hostile) {
            const action=game.Combat.computeHostileAction(e,position,dt);
            e.attackCooldown=Math.max(0,e.attackCooldown-dt);
            e.yaw=action.yaw;
            e.moving=action.chasing;
            if (action.hit) {
              const from=[e.x,e.y+species[e.species].height*.75,e.z];
              const delta=player.eye().map((v,i)=>v-from[i]), length=Math.hypot(...delta);
              if (!length || !game.raycast(this.world,from,delta.map(v=>v/length),length)) {
                player.hurt(action.damage,action.cause);
                player.applyKnockback(...action.knockback);
                e.attackCooldown=species[e.species].attackCooldown;
              }
            }
          }
          this.step(e,dt,weather);
          if (e.hp<=0) this.loot(e,onDrop);
        }
        return e.hp>0;
      });
    }

    step(e,dt,weather=null) {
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
      const fluid=game.liquidAt(world,[e.x,e.y+.05,e.z]);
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
    }

    loot(e,onDrop) {
      for (const stack of game.Combat.getMobDrops(e.species)) onDrop?.(stack,e);
    }

    attack(origin,ray,reach=6,opts={}) {
      let hit;
      for (const e of this.entities) {
        const h=species[e.species].height;
        const c=Math.abs(Math.cos(e.yaw)),s=Math.abs(Math.sin(e.yaw));
        const rx=species[e.species].hostile ? (e.species==='spider'?.65:.4) : h*(.35*c+.6*s);
        const rz=species[e.species].hostile ? rx : h*(.35*s+.6*c);
        const lo=[e.x-rx,e.y,e.z-rz],hi=[e.x+rx,e.y+h,e.z+rz];
        let near=0,far=reach;
        for (let i=0;i<3;i++) {
          if (!ray[i]) {
            if (origin[i]<lo[i] || origin[i]>hi[i]) far=-1;
          } else {
            const a=(lo[i]-origin[i])/ray[i],b=(hi[i]-origin[i])/ray[i];
            near=Math.max(near,Math.min(a,b)); far=Math.min(far,Math.max(a,b));
          }
        }
        if (near<=far && near<reach) { hit=e; reach=near; }
      }
      if (!hit) return false;
      hit.hp-=opts.damage??4; hit.flash=.2; hit.moving=true;
      [hit.vx,hit.vy,hit.vz]=opts.knockback??[0,4,0];
      hit.decision=hit.flee=2; hit.yaw=Math.atan2(ray[0],-ray[2]);
      if (hit.hp<=0) {
        this.entities.splice(this.entities.indexOf(hit),1);
        this.loot(hit,opts.onDrop);
      }
      return true;
    }
  }
  Object.assign(game,{species,EntityManager,isExposedToSunlight,SPAWN_RULES,canSpawnAt});
})();
