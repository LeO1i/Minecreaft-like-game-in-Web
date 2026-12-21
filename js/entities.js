(() => {
  const game=window.VoxelCraft;
  const species={cow:{hp:10,height:1.45},pig:{hp:10,height:1},chicken:{hp:4,height:.85},sheep:{hp:8,height:1.25}};
  const names=Object.keys(species);
  class EntityManager {
    constructor(world,saved=[]) {
      this.world=world;
      this.entities=[];
      this.nextId=1;
      this.timer=0;
      for (const e of saved) this.spawn(e.species,e.x,e.y,e.z,e);
    }

    spawn(type,x,y,z,saved={}) {
      if (this.entities.length>=16 || !Object.hasOwn(species,type)) return;
      const animal={id:this.nextId,species:type,x,y,z,hp:species[type].hp,yaw:Math.random()*Math.PI*2,
        vy:0,fall:0,flash:0,flee:0,walk:0,moving:false,decision:Math.random()*2,burn:0,...saved};
      this.nextId=Math.max(this.nextId,animal.id+1);
      this.entities.push(animal);
      return animal;
    }

    populate([px,,pz]) {
      for (let i=0;i<24;i++) {
        const angle=Math.random()*Math.PI*2,r=6+Math.random()*22;
        const x=Math.floor(px+r*Math.cos(angle)),z=Math.floor(pz+r*Math.sin(angle));
        if (!this.world.chunkAt(game.chunkCoord(x),game.chunkCoord(z))) continue;
        for (let y=game.HEIGHT-3;y>0;y--) {
          const b=this.world.getBlock(x,y,z);
          if (!b) continue;
          if (b===game.GRASS) return this.spawn(names[(this.nextId-1)%4],x+.5,y+1,z+.5);
          break;
        }
      }
    }

    update(position,dt) {
      this.timer-=dt;
      if (this.timer<=0 && this.entities.length<16) { this.populate(position); this.timer=.9; }
      this.entities=this.entities.filter(e=>{
        if (Math.hypot(e.x-position[0],e.z-position[2])>44) return false;
        if (this.world.chunkAt(game.chunkCoord(e.x),game.chunkCoord(e.z))) this.step(e,dt);
        return e.hp>0;
      });
    }

    step(e,dt) {
      const world=this.world;
      e.flash=Math.max(0,e.flash-dt);
      e.flee=Math.max(0,e.flee-dt);
      e.decision-=dt;
      if (e.decision<=0) {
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
      if (e.moving) {
        const d=dt*(e.flash && e.flee ? 6 : e.flee ? 3.6 : 1.1);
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

    attack(origin,ray,reach=6) {
      let hit;
      for (const e of this.entities) {
        const h=species[e.species].height;
        const c=Math.abs(Math.cos(e.yaw)),s=Math.abs(Math.sin(e.yaw));
        const rx=h*(.35*c+.6*s),rz=h*(.35*s+.6*c);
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
      hit.hp-=4; hit.flash=.2; hit.vy=4; hit.moving=true;
      hit.decision=hit.flee=2; hit.yaw=Math.atan2(ray[0],-ray[2]);
      if (hit.hp<=0) this.entities.splice(this.entities.indexOf(hit),1);
      return true;
    }
  }
  Object.assign(game,{species,EntityManager});
})();
