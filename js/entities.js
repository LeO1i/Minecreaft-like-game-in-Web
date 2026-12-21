(() => {
  const game=window.VoxelCraft;
  const species=game.Combat.MOB_SPECS;
  const passive=Object.keys(species).filter(key=>!species[key].hostile);
  const hostile=Object.keys(species).filter(key=>species[key].hostile);
  class EntityManager {
    constructor(world,saved=[]) {
      this.world=world;
      this.entities=[];
      this.nextId=1;
      this.timer=0;
      for (const e of saved) this.spawn(e.species,e.x,e.y,e.z,e);
    }

    spawn(type,x,y,z,saved={}) {
      if (this.entities.length>=20 || !Object.hasOwn(species,type)) return;
      const enemy=species[type].hostile;
      if (this.entities.filter(e=>species[e.species].hostile===enemy).length >= (enemy?6:16)) return;
      const animal={id:this.nextId,species:type,x,y,z,hp:species[type].hp,yaw:Math.random()*Math.PI*2,
        vx:0,vy:0,vz:0,attackCooldown:0,fall:0,flash:0,flee:0,walk:0,moving:false,decision:Math.random()*2,burn:0,...saved};
      this.nextId=Math.max(this.nextId,animal.id+1);
      this.entities.push(animal);
      return animal;
    }

    populate([px,,pz],enemy=false) {
      const names=enemy?hostile:passive;
      for (let i=0;i<24;i++) {
        const angle=Math.random()*Math.PI*2,r=enemy?15+Math.random()*14:6+Math.random()*22;
        const x=Math.floor(px+r*Math.cos(angle)),z=Math.floor(pz+r*Math.sin(angle));
        if (!this.world.chunkAt(game.chunkCoord(x),game.chunkCoord(z))) continue;
        for (let y=game.HEIGHT-3;y>0;y--) {
          const b=this.world.getBlock(x,y,z);
          if (!b) continue;
          if (b===game.GRASS || (enemy && [game.SAND,game.SNOW,game.STONE].includes(b)))
            return this.spawn(names[(this.nextId-1)%names.length],x+.5,y+1,z+.5);
          break;
        }
      }
    }

    update(position,dt,player,onDrop) {
      this.timer-=dt;
      if (this.timer<=0 && this.entities.length<20) {
        this.populate(position);
        if (player && this.entities.filter(e=>species[e.species].hostile).length<6) this.populate(position,true);
        this.timer=.9;
      }
      this.entities=this.entities.filter(e=>{
        if (Math.hypot(e.x-position[0],e.z-position[2])>44) return false;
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
          this.step(e,dt);
          if (e.hp<=0) this.loot(e,onDrop);
        }
        return e.hp>0;
      });
    }

    step(e,dt) {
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
  Object.assign(game,{species,EntityManager});
})();
