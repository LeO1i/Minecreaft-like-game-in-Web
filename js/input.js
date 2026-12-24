(() => {
  function createInputController({window,document,audio,scheduleSave,canvas,play,overlay,crosshair,picker,hud,
    clearResetArm,clearSeedDiscard,showStatus,saveNow,invalidateWorlds,markUrgentEdit}) {
    const game=window.VoxelCraft;
    const {PHASES,clamp,AIR,blocks,overlapsBlock,ITEMS:I,getItemDef,consumeFromSlots}=game;
    const {openPicker,closePicker,positionCursor,select,changed}=hud;
    let state,world,animals,player,weather,drops,handState;
    let holding=false,mineKey='',progress=0,cooldown=1,miningTarget=null;
    const keys = new Set();
    const gameKeys = new Set(['KeyW','KeyA','KeyS','KeyD','Space','ShiftLeft']);
    const byId=id=>document.getElementById(id);
    const held=()=>state.inventory[state.selected-1];
    const equipDuration=.18;
    function swing(action,duration) {
      Object.assign(handState,{action,actionDuration:duration,actionTimer:duration,actionItem:held()?.id});
    }

    function updateHand(dt) {
      const h=handState;
      if (h.actionTimer>0) {
        h.actionTimer=Math.max(0,h.actionTimer-dt);
        if (!h.actionTimer) h.action='idle';
      }
      if (!h.actionTimer || h.actionItem===h.heldId) h.equipTimer=Math.max(0,h.equipTimer-dt);
    }

    function currentHandState() {
      const h=handState;
      // Finish the motion with the last piece of food or block even after consumption.
      const heldId=h.actionTimer ? h.actionItem : held()?.id;
      const def=getItemDef(heldId);
      return {heldId,isBlock:!!def?.isBlock,isTool:!!def?.tool,toolCategory:def?.tool?.category,
        walkPhase:player.walkPhase,walkBob:player.walkBob,time:state.playSeconds,
        action:h.action,actionProgress:h.actionTimer ? 1-h.actionTimer/h.actionDuration : 0,
        minePhase:h.minePhase,equipProgress:1-h.equipTimer/equipDuration};
    }
    const locked = () => document.pointerLockElement === canvas;
    function lockError() {
      showStatus('Mouse capture was unavailable. Click to try again.');
    }

    play.addEventListener('click', () => {
      audio.unlock();
      clearResetArm();
      clearSeedDiscard();
      if (!canvas.requestPointerLock) {
        showStatus('This browser does not support Pointer Lock.');
        return;
      }
      showStatus('');
      try {
        canvas.requestPointerLock()?.catch(lockError);
      } catch {
        lockError();
      }
    });

    document.addEventListener('pointerlockchange', () => {
      keys.clear();
      audio.pause();
      stopMining();
      if (state.phase === PHASES.LOST || state.phase===PHASES.DEAD || !picker.hidden) return;
      const active = locked();
      if (!active) invalidateWorlds();
      overlay.hidden = active;
      crosshair.hidden = !active;
      if (active) {
        clearResetArm();
        clearSeedDiscard();
        audio.unlock();
        audio.resume();
        state.setPhase(PHASES.PLAYING);
      } else if (state.phase === PHASES.PLAYING) {
        state.setPhase(PHASES.PAUSED);
        saveNow(false);
        play.focus();
      }
    });
    document.addEventListener('pointerlockerror', lockError);
    window.addEventListener('focus',()=>{if (locked()) audio.resume();});
    window.addEventListener('blur', () => { audio.pause(); keys.clear(); hud.endDrag(); stopMining(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && locked()) audio.resume();
      if (document.hidden) {
        audio.pause();
        keys.clear();
        if (state.dirty || state.played) saveNow(false);
      }
    });
    window.addEventListener('pagehide', event => {
      if (event?.persisted) audio.pause();
      else audio.dispose();
      if (state.dirty || state.played) saveNow(false);
    });
    window.addEventListener('beforeunload', () => {
      if (state.dirty || state.played) saveNow(false);
    });

    document.addEventListener('mousemove', event => {
      if (!picker.hidden) return positionCursor(event);
      if (!locked()) return;
      player.yaw += clamp(event.movementX, -200, 200) * 0.0024;
      player.pitch = clamp(player.pitch - clamp(event.movementY, -200, 200) * 0.0024, -1.55, 1.55);
    });

    document.addEventListener('keydown', event => {
      if (event.code==='F5' && state.phase===PHASES.PLAYING) event.preventDefault();
      if (!picker.hidden) {
        if (event.repeat || (event.target===byId('recipe-search') && event.code!=='Escape')) return;
        if (event.code==='KeyE' || event.code==='Escape') closePicker();
        return;
      }
      if (!locked() || state.phase!==PHASES.PLAYING) return;
      if (event.code==='Escape') return document.exitPointerLock();
      audio.unlock();
      if (!event.repeat && event.code==='KeyH') return hud.toggleHint();
      if (!event.repeat && event.code==='KeyM') return hud.toggleMute();
      if (event.code==='F5' || event.code==='KeyV') {
        event.preventDefault();
        if (!event.repeat) player.cycleCameraMode();
        return;
      }
      if (event.code==='KeyE' && !event.repeat) return openPicker();
      if (event.code==='KeyT' && !event.repeat) { weather.cycleWeather(); scheduleSave(); }
      if (event.code==='KeyN' && !event.repeat) { weather.cycleTimeOfDay(); scheduleSave(); }
      if (event.code==='KeyQ' && !event.repeat && held()) {
        const [x,y,z]=player.eye(), dx=Math.sin(player.yaw),dz=-Math.cos(player.yaw);
        const stack=held();
        drops.spawn(stack.id,1,x+dx*.25,y-.2,z+dz*.25,{vx:dx*6,vz:dz*6,vy:2,pickupDelay:1,durability:stack.durability});
        consumeFromSlots(state.inventory,state.selected-1);
        changed();
      }
      if (gameKeys.has(event.code)) {
        event.preventDefault();
        keys.add(event.code);
      } else if (/^Digit[1-9]$/.test(event.code)) {
        event.preventDefault();
        select(Number(event.code.slice(-1)));
      }
    });
    document.addEventListener('keyup', event => {
      if (locked() && gameKeys.has(event.code)) event.preventDefault();
      keys.delete(event.code);
    });
    document.addEventListener('wheel', event => {
      if (!locked()) return;
      event.preventDefault();
      if (event.deltaY) select((state.selected - 1 + Math.sign(event.deltaY) + 9) % 9 + 1);
    }, { passive: false });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    function stopMining() {
      holding=false;
      resetProgress();
    }
    function resetProgress() {
      miningTarget=null;
      if (handState.action==='mine') handState.action='idle';
      handState.minePhase=0;
      mineKey='';
      progress=0;
      byId('mine-progress').hidden=true;
    }
    function wear(exhaustion) {
      game.Hunger.addExhaustion(player.hunger,exhaustion);
      state.inventory[state.selected-1]=game.damageTool(held());
      changed();
    }
    function loot(stack,e) {
      drops.spawn(stack.id,stack.count,e.x,e.y+.45,e.z);
    }
    /** @param {number} dt Elapsed seconds. */
    function mine(dt) {
      const target=player.target(world), bar=byId('mine-progress');
      const duration=game.getMiningTime(target?.blockId,held());
      if (!Number.isFinite(duration)) return resetProgress();
      const {x,y,z,blockId}=target;
      const key=[x,y,z,blockId,state.selected,held()?.id].join();
      if (key!==mineKey) { progress=0; mineKey=key; }
      progress+=dt/duration;
      miningTarget={x,y,z,progress};
      handState.actionTimer=0;
      handState.actionDuration=0;
      handState.action='mine';
      handState.minePhase+=dt*18;
      bar.hidden=false;
      bar.value=progress;
      if (progress<1) return;
      resetProgress();
      if (!world.setBlock(x,y,z,AIR)) return;
      markUrgentEdit(x,z);
      audio.playBlockBreak(blockId);
      const stack=game.getBlockDrop(blockId,held());
      if (stack) drops.spawn(stack.id,stack.count,x+.5,y+.5,z+.5);
      wear(.02);
    }
    document.addEventListener('mouseup',event=>{
      if (event.button===0) stopMining();
      if (event.button===2) hud.endDrag();
    });
    document.addEventListener('mousedown', event => {
      if (!locked() || state.phase!==PHASES.PLAYING || (event.button !== 0 && event.button !== 2)) return;
      event.preventDefault();
      audio.unlock();
      const target = player.target(world);
      if (event.button === 0) {
        if (player.attackCooldown>0) return;
        audio.playSwing();
        const ray=game.direction(player.yaw,player.pitch);
        const attack=game.Combat.resolveAttack({attacker:player,heldStack:held(),attackerPos:player.position,
          targetPos:player.position.map((v,i)=>v+ray[i])});
        if (animals.attack(player.eye(),ray,target?.distance,{...attack,onDrop:loot})) {
          audio.playHit(attack.critical);
          swing('attack',.26);
          player.attackCooldown=cooldown=attack.cooldown;
          player.swingTimer=.26;
          byId('hit').textContent=(attack.critical?'Crit! ':'')+'−'+attack.damage;
          wear(.1);
        } else {
          holding=true;
          if (!Number.isFinite(game.getMiningTime(target?.blockId,held()))) swing('attack',.26);
        }
        return;
      }
      if ([I.CRAFTING_TABLE,I.FURNACE].includes(target?.blockId)) {
        swing('place',.22);
        return openPicker(target.blockId);
      }
      const def=getItemDef(held()?.id);
      if (def?.armor) {
        const i=game.ARMOR_SLOTS.indexOf(def.armor.slot);
        [state.armor[i],state.inventory[state.selected-1]]=[held(),state.armor[i]];
        changed();
      } else if (def?.food && player.eat(def.food)) {
        audio.playEat();
        swing('eat',.35);
        consumeFromSlots(state.inventory,state.selected-1);
        changed();
      } else if (def?.isBlock && target && (target.nx || target.ny || target.nz)) {
        const id=def.id;
        const offset=blocks[id].solid && blocks[target.blockId].liquid ? 0 : 1;
        const x = target.x + offset*target.nx, y = target.y + offset*target.ny, z = target.z + offset*target.nz;
        const existing = world.getBlock(x, y, z);
        if ((existing === AIR || blocks[existing].liquid)
          && (!blocks[id].solid || !overlapsBlock(player.position, x, y, z))) {
          if (world.setBlock(x,y,z,id)) {
            audio.playBlockPlace(id);
            markUrgentEdit(x,z);
            swing('place',.22);
            consumeFromSlots(state.inventory,state.selected-1);
            changed();
          }
        }
      }
    });

    function bind(session) {
      ({state,world,animals,player,weather,drops,handState}=session);
      keys.clear();
      stopMining();
    }
    return {bind,keys,locked,stopMining,resetProgress,mine,loot,updateHand,currentHandState,
      get holding(){return holding;},get cooldown(){return cooldown;},get miningTarget(){return miningTarget;}};
  }
  window.VoxelCraft.createInputController=createInputController;
})();
