(() => {
  const game=window.VoxelCraft;
  const species=game.Combat.MOB_SPECS;
  const passive=Object.keys(species).filter(key=>!species[key].hostile);
  const hostile=Object.keys(species).filter(key=>species[key].hostile);
  const arrowGravity=12;

  function spawnNames(biome,enemy) {
    const name=String(biome?.name??biome?.id??biome??'').toLowerCase();
    if (/ocean|river/.test(name)) return [];
    if (/desert|badlands/.test(name)) return enemy ? ['skeleton','spider'] : [];
    if (/snow|tundra|taiga/.test(name)) return enemy ? ['zombie','skeleton'] : ['sheep'];
    if (/swamp|jungle/.test(name)) return enemy ? ['spider','zombie'] : ['pig','chicken'];
    return enemy ? hostile : passive;
  }

  function exposed(world,e) {
    const x=Math.floor(e.x),z=Math.floor(e.z);
    for (let y=Math.floor(e.y)+1;y<game.HEIGHT;y++) if (world.isSolid(x,y,z)) return false;
    return true;
  }
  function overlapsTerrain(world,x,bottom,z,radius,top) {
    for (let i=Math.floor(x-radius);i<x+radius;i++) {
      for (let k=Math.floor(z-radius);k<z+radius;k++) {
        for (let j=Math.floor(bottom);j<top-1e-8;j++) if (world.isSolid(i,j,k)) return true;
      }
    }
    return false;
  }

  class EntityManager {
    constructor(world,saved=[]) {
      this.world=world;
      // The targeting ray also selects liquids; arrows only collide with solids.
      this.arrowWorld={getBlock(x,y,z) {
        const id=world.getBlock(x,y,z);
        return game.blocks[id].solid ? id : game.AIR;
      }};
      this.entities=[];
      this.projectiles=[];
      this.playSeconds=0;
      this.nextId=1;
      this.timer=0;
      for (const e of saved) {
        const animal=this.spawn(e.species,e.x,e.y,e.z,e);
        if (!animal) continue;
        // New terrain can bury a saved mob. Check its entire footprint after edits.
        const height=species[e.species].height, radius=.25*height;
        for (let cx=game.chunkCoord(e.x-radius);cx<=game.chunkCoord(e.x+radius);cx++) {
          for (let cz=game.chunkCoord(e.z-radius);cz<=game.chunkCoord(e.z+radius);cz++) world.load(cx,cz);
        }
        while (animal.y<game.HEIGHT && overlapsTerrain(world,e.x,animal.y,e.z,radius,animal.y+height)) {
          animal.y=Math.floor(animal.y)+1;
        }
      }
    }

    spawn(type,x,y,z,saved={}) {
      if (this.entities.length>=20 || !Object.hasOwn(species,type)) return;
      const enemy=species[type].hostile;
      if (this.entities.filter(e=>species[e.species].hostile===enemy).length >= (enemy?6:16)) return;
      const animal={id:this.nextId,species:type,x,y,z,hp:species[type].hp,yaw:Math.random()*Math.PI*2,
        vx:0,vy:0,vz:0,attackCooldown:0,fall:0,flash:0,flee:0,walk:0,moving:false,decision:Math.random()*2,
        burn:0,burning:false,sunBurn:0,provoked:0,leapCooldown:0,...saved};
      this.nextId=Math.max(this.nextId,animal.id+1);
      this.entities.push(animal);
      return animal;
    }

    populate([px,py,pz],enemy=false,daylight=game.Combat.getDaylightFactor(this.playSeconds)) {
      for (let i=0;i<24;i++) {
        const angle=Math.random()*Math.PI*2,r=enemy?15+Math.random()*14:6+Math.random()*22;
        const x=Math.floor(px+r*Math.cos(angle)),z=Math.floor(pz+r*Math.sin(angle));
        if (!this.world.chunkAt(game.chunkCoord(x),game.chunkCoord(z))) continue;
        const biome=this.world.biomeAt?.(x,z),names=spawnNames(biome,enemy);
        if (!names.length) continue;
        let covered=false,air=0;
        for (let y=game.HEIGHT-1;y>=0;y--) {
          const b=this.world.getBlock(x,y,z);
          if (!b) { air++; continue; }
          const ground=b===game.GRASS || (b===game.SNOW && (enemy || names.includes('sheep'))) ||
            (enemy && (b===game.SAND || b===game.STONE));
          if (air>=2 && ground && (!enemy || daylight<.45 || covered) && (!covered || Math.abs(y+1-py)<=10))
            return this.spawn(!enemy && b===game.SNOW ? 'sheep' : names[(this.nextId-1)%names.length],x+.5,y+1,z+.5);
          if (!enemy) break;
          if (this.world.isSolid(x,y,z)) covered=true;
          air=0;
        }
      }
    }

    update(position,dt,player,onDrop,opts={}) {
      this.playSeconds=opts.playSeconds??this.playSeconds+dt;
      const daylight=opts.daylight??game.Combat.getDaylightFactor(this.playSeconds);
      this.updateProjectiles(position,dt,player);
      this.timer-=dt;
      if (this.timer<=0 && this.entities.length<20) {
        this.populate(position);
        if (player && this.entities.filter(e=>species[e.species].hostile).length<6) this.populate(position,true,daylight);
        this.timer=.9;
      }
      this.entities=this.entities.filter(e=>{
        if (Math.hypot(e.x-position[0],e.z-position[2])>44) return false;
        if (this.world.chunkAt(game.chunkCoord(e.x),game.chunkCoord(e.z))) {
          const action=species[e.species].hostile ? this.hostileAction(e,position,dt,player,daylight) :
            this.passiveAction(e,position,dt,opts.heldItemId);
          if (e.hp>0) this.step(e,dt,action);
          if (e.hp<=0) this.loot(e,onDrop);
        }
        return e.hp>0;
      });
    }

    hostileAction(e,position,dt,player,daylight) {
      const light=daylight>.65 && exposed(this.world,e) ? daylight : 0;
      e.burning=e.species!=='spider' && light>.65 && game.liquidAt(this.world,[e.x,e.y+.05,e.z])!==game.WATER;
      e.sunBurn=e.burning ? e.sunBurn+dt : 0;
      const ticks=Math.floor(e.sunBurn+1e-8);
      if (ticks) { e.hp-=2*ticks; e.sunBurn=Math.max(0,e.sunBurn-ticks); e.flash=.2; }
      e.provoked=Math.max(0,e.provoked-dt);
      e.leapCooldown=Math.max(0,e.leapCooldown-dt);
      e.attackCooldown=Math.max(0,e.attackCooldown-dt);
      if (!player || e.hp<=0) { e.moving=false; return; }
      const action=game.Combat.computeHostileAction(e,position,0,light);
      e.yaw=action.yaw;
      e.moving=action.chasing;
      if (!action.hit) return action;
      const from=[e.x,e.y+species[e.species].height*.75,e.z];
      if (action.shoot) {
        const [x,y,z]=from,dx=position[0]-x,dz=position[2]-z;
        const flight=Math.max(.1,Math.hypot(dx,dz)/16);
        this.projectiles.push({x,y,z,vx:dx/flight,vz:dz/flight,
          vy:(position[1]+.9-y)/flight+arrowGravity*flight/2,damage:action.damage,age:0,owner:e.id});
      } else {
        const delta=player.eye().map((v,i)=>v-from[i]),length=Math.hypot(...delta);
        if (length && game.raycast(this.world,from,delta.map(v=>v/length),length)) return action;
        player.hurt(action.damage,action.cause);
        player.applyKnockback(...action.knockback);
      }
      e.attackCooldown=species[e.species].attackCooldown;
      return action;
    }

    updateProjectiles([px,py,pz],dt,player) {
      this.projectiles=this.projectiles.filter(a=>{
        a.age+=dt;
        if (a.age>5) return false;
        // Keep short steps for gravity and player hits; sweep each chord for terrain.
        const steps=Math.max(1,Math.ceil(dt*(Math.hypot(a.vx,a.vy,a.vz)+arrowGravity*dt)/.15));
        const h=dt/steps;
        for (let i=0;i<steps;i++) {
          const dx=a.vx*h,dy=(a.vy-arrowGravity*h/2)*h,dz=a.vz*h;
          const dist=Math.hypot(dx,dy,dz);
          if (dist && game.raycast(this.arrowWorld,[a.x,a.y,a.z],[dx/dist,dy/dist,dz/dist],dist)) return false;
          a.x+=dx; a.y+=dy; a.z+=dz; a.vy-=arrowGravity*h;
          if (player && Math.hypot(px-a.x,pz-a.z)<=.35 && a.y>=py && a.y<=py+1.8) {
            player.hurt(a.damage,'Shot by a skeleton');
            const scale=4/(Math.hypot(a.vx,a.vz)||1);
            player.applyKnockback(a.vx*scale,2,a.vz*scale);
            return false;
          }
        }
        return true;
      });
    }

    passiveAction(e,[px,py,pz],dt,held) {
      if (e.flee>0) return;
      const distance=Math.hypot(px-e.x,py-e.y,pz-e.z);
      if (held!=null && distance<=8 && (held===game.ITEMS?.APPLE || (held===game.ITEMS?.BREAD && e.species!=='chicken'))) {
        e.yaw=Math.atan2(px-e.x,e.z-pz);
        e.moving=distance>2.2;
        return {speed:species[e.species].speed};
      }
      e.decision-=dt;
      if (e.decision<=0) {
        e.moving=!e.moving;
        e.decision=e.moving ? 1+Math.random()*3 : .6+Math.random()*5;
        e.yaw=Math.random()*Math.PI*2;
      }
      if (!e.moving) return;
      let dx=0,dz=0;
      for (const mate of this.entities) {
        if (mate.species!==e.species) continue;
        const d=Math.hypot(mate.x-e.x,mate.y-e.y,mate.z-e.z);
        if (d>3 && d<12) { dx+=mate.x-e.x; dz+=mate.z-e.z; }
      }
      if (dx || dz) {
        const turn=Math.atan2(dx,-dz)-e.yaw;
        e.yaw+=Math.atan2(Math.sin(turn),Math.cos(turn))*Math.min(1,dt*.8);
      }
    }

    safeLanding(x,y,z,maxDrop,avoidDeepWater=false) {
      x=Math.floor(x); z=Math.floor(z);
      const feet=Math.floor(y);
      for (let j=feet;j>=feet-maxDrop-1;j--) {
        const block=this.world.getBlock(x,j,z);
        if (block===game.LAVA) return false;
        if (block===game.WATER) return !avoidDeepWater || this.world.isSolid(x,j-1,z);
        if (this.world.isSolid(x,j,z)) return true;
      }
      return false;
    }

    step(e,dt,action={}) {
      const world=this.world;
      e.flash=Math.max(0,e.flash-dt);
      e.flee=Math.max(0,e.flee-dt);
      const height=species[e.species].height, radius=.25*height;
      const blocked=(x,bottom,z,top=bottom+height)=>overlapsTerrain(world,x,bottom,z,radius,top);
      const fluid=game.liquidAt(world,[e.x,e.y+.05,e.z]);
      e.burn=fluid===game.LAVA ? e.burn+dt : 0;
      if (e.burn>=.5) { e.hp-=4; e.flash=.2; e.burn=0; }
      const grounded=blocked(e.x,e.y-.01,e.z,e.y);
      if (e.vx || e.vz) {
        const nx=e.x+dt*e.vx,nz=e.z+dt*e.vz;
        const leaping=e.species==='spider' && e.leapCooldown>0 && !e.flash;
        if (!blocked(nx,e.y,nz) && (!leaping || this.safeLanding(nx,e.y,nz,4))) { e.x=nx; e.z=nz; }
        const decay=Math.exp(-7*dt);
        e.vx*=decay; e.vz*=decay;
        if (Math.hypot(e.vx,e.vz)<.01) e.vx=e.vz=0;
      }
      const enemy=species[e.species].hostile;
      e.vy=Math.max(-18,e.vy-dt*20);
      if (e.moving && !(e.flash && enemy)) {
        const speed=enemy ? species[e.species].speed : e.flee ? (e.flash ? 6 : 3.6) : (action.speed??1.1);
        const leap=action.leap && grounded && !e.leapCooldown && !fluid;
        const d=dt*(leap ? 6 : speed);
        const safe=(x,y,z)=>this.safeLanding(x,y,z,enemy?4:3,!enemy);
        for (const offset of [0,Math.PI/3,-Math.PI/3,Math.PI/2,-Math.PI/2]) {
          const yaw=(action.moveYaw??e.yaw)+offset,dx=Math.sin(yaw),dz=-Math.cos(yaw);
          const x=e.x+dx*d,z=e.z+dz*d;
          if (blocked(x,e.y,z)) {
            if (grounded && !blocked(e.x,e.y,e.z,e.y+height+1) && !blocked(x,e.y+1,z) &&
                safe(x+dx*radius,e.y+1,z+dz*radius)) {
              e.vy=7.4; break;
            }
            if (!offset && e.species==='spider') { e.vy=3.2; break; }
            if (!grounded && e.vy>0) break;
            continue;
          }
          if (!safe(x,e.y,z) || !safe(x+dx*radius,e.y,z+dz*radius)) continue;
          if (leap && !offset) {
            e.vy=6.2; e.vx=dx*6; e.vz=dz*6; e.leapCooldown=1.5;
          }
          if (!enemy) e.yaw=yaw;
          e.x=x; e.z=z; e.walk+=d*6;
          break;
        }
      }
      if (fluid===game.WATER) {
        e.vy=1.2; e.fall=0;
        // Float with feet submerged instead of repeatedly breaching the surface.
        const x=Math.floor(e.x),y=Math.floor(e.y+.05),z=Math.floor(e.z);
        if (dt>0 && world.getBlock(x,y+1,z)!==game.WATER) {
          const surface=y+(world.fluidHeight?.(x,y,z)??1);
          e.vy=Math.min(e.vy,Math.max(0,surface-.1-e.y)/dt);
        }
      }
      const y=e.y+e.vy*dt;
      if (e.vy<0 && blocked(e.x,y,e.z,e.y)) {
        let floor=Math.floor(e.y);
        while (floor>Math.floor(y)+1 && !blocked(e.x,floor-1,e.z,floor)) floor--;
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
      if (hit.species==='spider') hit.provoked=10;
      if (!species[hit.species].hostile) {
        for (const mate of this.entities) {
          if (mate===hit || mate.species!==hit.species || Math.hypot(mate.x-hit.x,mate.y-hit.y,mate.z-hit.z)>7) continue;
          mate.flee=mate.decision=2;
          mate.moving=true;
          mate.yaw=Math.atan2(mate.x-origin[0],origin[2]-mate.z);
        }
      }
      if (hit.hp<=0) {
        this.entities.splice(this.entities.indexOf(hit),1);
        this.loot(hit,opts.onDrop);
      }
      return true;
    }
  }
  Object.assign(game,{species,EntityManager});
})();
