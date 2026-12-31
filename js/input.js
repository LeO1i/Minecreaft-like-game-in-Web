(() => {
  function createInputController({window,document,audio,scheduleSave,canvas,play,overlay,crosshair,picker,hud,
    clearResetArm,clearSeedDiscard,showStatus,saveNow,invalidateWorlds,markUrgentEdit}) {
    const game=window.VoxelCraft;
    const {PHASES,clamp,AIR,blocks,overlapsBlock,ITEMS:I,getItemDef,consumeFromSlots}=game;
    const {openPicker,closePicker,positionCursor,select,changed}=hud;
    let state,world,animals,player,weather,drops,handState,particles;
    function breakEffect(x,y,z,id) {
      audio.playBlockBreak(id);
      const color=id===game.GRASS || id===game.LEAVES ? '#679342' : id===game.DIRT || id===game.WOOD ? '#795335' :
        id===game.SAND ? '#d4bb81' : id===game.GLASS ? '#ade3f9' : blocks[id]?.emissive ? '#ffb83e' : '#7b8282';
      particles?.emitBlockBreak(x,y,z,color);
    }
    let holding=false,mineKey='',progress=0,cooldown=1,miningTarget=null,pausedAt=0,silentLock=false;
    let bowDrawing=false,bowDraw=0;
    const BOW_DRAW_TIME=.75;
    const keys = new Set();
    const gameKeys = new Set(['KeyW','KeyA','KeyS','KeyD','Space','ShiftLeft','ShiftRight','ControlLeft','ControlRight']);
    const creative=()=>player.gameMode==='creative';
    const taps=new Map();
    function clearKeys() {
      keys.clear();
      taps.clear();
    }
    function doubleTap(event,limit) {
      const now=event.timeStamp??Date.now(), last=taps.get(event.code);
      if (last!=null && now>=last && now-last<=limit) {
        taps.delete(event.code);
        return true;
      }
      taps.set(event.code,now);
      return false;
    }
    const byId=id=>document.getElementById(id);
    const held=()=>state.inventory[state.selected-1];
    const equipDuration=.18;
    function swing(action,duration) {
      Object.assign(handState,{action,actionDuration:duration,actionTimer:duration,actionItem:held()?.id});
    }

    function cancelBow() {
      if (!bowDrawing && !bowDraw) return;
      bowDrawing=false;
      bowDraw=0;
      if (handState) {
        handState.bowDraw=0;
        if (handState.action==='bow') handState.action='idle';
      }
      if (!holding) {
        const bar=byId('mine-progress');
        if (bar) bar.hidden=true;
      }
    }

    function releaseBow() {
      if (!bowDrawing) return;
      const charge=Math.max(.25,bowDraw);
      cancelBow();
      if (!locked() || state.phase!==PHASES.PLAYING || held()?.id!==I.BOW) return;
      const ammo=state.inventory.findIndex(s=>s?.id===I.ARROW && s.count>0);
      if (ammo<0 && !creative()) return;
      const speed=Math.round((14+22*charge)*10)/10;
      const damage=Math.round(getItemDef(I.BOW).tool.damage*(.4+.9*charge)*10)/10;
      const [x,y,z]=player.eye(),[vx,vy,vz]=game.direction(player.yaw,player.pitch).map(v=>speed*v);
      animals.fireArrow({x,y,z,vx,vy,vz,owner:'player',damage});
      if (!creative()) consumeFromSlots(state.inventory,ammo);
      swing('bow_release',.22);
      player.swingTimer=.22;
      player.attackCooldown=cooldown=.35;
      if (!creative()) state.inventory[state.selected-1]=game.damageTool(held());
      audio.playBow?.();
      changed();
    }

    function updateHand(dt) {
      const h=handState;
      if (bowDrawing) {
        if (!locked() || state.phase!==PHASES.PLAYING || held()?.id!==I.BOW) cancelBow();
        else {
          bowDraw=Math.min(1,bowDraw+dt/BOW_DRAW_TIME);
          h.action='bow';
          h.actionItem=I.BOW;
          h.actionTimer=0;
          h.bowDraw=bowDraw;
          const bar=byId('mine-progress');
          if (bar) { bar.hidden=false; bar.value=bowDraw; }
        }
      }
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
        minePhase:h.minePhase,bowDraw:h.bowDraw??0,equipProgress:1-h.equipTimer/equipDuration};
    }
    const locked = () => document.pointerLockElement === canvas;
    const gameRoot=byId('game'), lockPrompt=byId('lock-prompt');
    function syncLock() {
      gameRoot.dataset.locked=String(locked());
      lockPrompt.hidden=!(state.phase===PHASES.PLAYING && !locked() && picker.hidden && overlay.hidden);
    }
    function lockError() {
      showStatus('Mouse capture was unavailable. Click to try again.');
    }

    function resumeGameplay() {
      clearResetArm?.();
      clearSeedDiscard?.();
      overlay.hidden=true;
      crosshair.hidden=false;
      audio.unlock();
      audio.resume();
      state.setPhase(PHASES.PLAYING);
      syncLock();
    }

    function pauseGameplay() {
      pausedAt=Date.now();
      clearKeys();
      audio.pause();
      stopMining();
      invalidateWorlds?.();
      overlay.hidden=false;
      crosshair.hidden=true;
      state.setPhase(PHASES.PAUSED);
      syncLock();
      saveNow?.(false);
      play.focus?.();
    }

    function requestLock(silent=false) {
      audio.unlock();
      clearResetArm?.();
      clearSeedDiscard?.();
      if (!canvas.requestPointerLock) {
        if (!silent) showStatus?.('This browser does not support Pointer Lock.');
        return;
      }
      const inCooldown=Date.now()-pausedAt<1500;
      silentLock=silent || inCooldown;
      showStatus?.('');
      const onFail=()=>{
        if (silent || inCooldown) {
          silentLock=false;
          if (state.phase===PHASES.PAUSED && !play.disabled) resumeGameplay();
        } else lockError();
      };
      try {
        canvas.requestPointerLock()?.catch(onFail);
      } catch {
        onFail();
      }
    }

    play.addEventListener('click', () => requestLock(false));
    canvas.addEventListener('click', () => {
      if (!locked() && state.phase===PHASES.PLAYING && picker.hidden && overlay.hidden) requestLock(true);
    });

    document.addEventListener('pointerlockchange', () => {
      syncLock();
      silentLock=false;
      clearKeys();
      audio.pause();
      stopMining();
      if (state.phase === PHASES.LOST || state.phase===PHASES.DEAD || !picker.hidden) return;
      const active = locked();
      if (!active) invalidateWorlds();
      overlay.hidden = active;
      crosshair.hidden = !active;
      if (active) {
        resumeGameplay();
      } else if (state.phase === PHASES.PLAYING) {
        pauseGameplay();
      }
    });
    document.addEventListener('pointerlockerror', () => {
      if (silentLock || Date.now()-pausedAt<1500) {
        silentLock=false;
        if (state.phase===PHASES.PAUSED && !play.disabled) resumeGameplay();
        return;
      }
      lockError();
    });
    window.addEventListener('focus',()=>{if (locked()) audio.resume();});
    window.addEventListener('blur', () => { audio.pause(); clearKeys(); hud.endDrag(); stopMining(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && locked()) audio.resume();
      if (document.hidden) {
        audio.pause();
        clearKeys();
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

    function trapTab(event) {
      const dialog=[picker,byId('death'),overlay].find(el=>!el.hidden);
      if (!dialog) return;
      const controls=Array.from(dialog.querySelectorAll('button:enabled,input:enabled,select:enabled,summary'))
        .filter(el=>el.getClientRects().length);
      const first=controls[0], last=controls.at(-1);
      if (!controls.includes(document.activeElement) || document.activeElement===(event.shiftKey?first:last)) {
        event.preventDefault();
        (event.shiftKey?last:first)?.focus();
      }
    }
    document.addEventListener('keydown', event => {
      if (event.key==='Tab' || event.code==='Tab') return trapTab(event);
      if (event.code==='F5' && state.phase===PHASES.PLAYING) event.preventDefault();
      if (!picker.hidden) {
        if (event.code==='Escape') {
          if (!event.repeat) { event.preventDefault(); closePicker(); }
          return;
        }
        if (event.repeat || [byId('recipe-search'),byId('creative-search')].includes(event.target)) return;
        if (event.code==='KeyE') { event.preventDefault(); closePicker(); }
        return;
      }
      if (event.code==='Escape' && !event.repeat && !locked() && state.phase===PHASES.PAUSED
        && !overlay.hidden && Date.now()-pausedAt>=150) {
        if (['INPUT','SELECT','TEXTAREA'].includes(event.target?.tagName)) {
          event.target.blur?.();
          return;
        }
        if (!play.disabled) {
          event.preventDefault();
          resumeGameplay();
          requestLock(true);
        }
        return;
      }
      if (state.phase!==PHASES.PLAYING || !picker.hidden || !overlay.hidden) return;
      if (event.code==='Escape') {
        event.preventDefault();
        if (locked()) document.exitPointerLock();
        else pauseGameplay();
        return;
      }
      if (!locked()) {
        if (event.code==='Space' && event.target?.tagName==='BUTTON') return;
        if (gameKeys.has(event.code)) {
          event.preventDefault();
          keys.add(event.code);
        }
        return;
      }
      if (['KeyG','F4','F3'].includes(event.code)) {
        event.preventDefault();
        if (!event.repeat) event.code==='F3' ? hud.toggleDebug() : toggleMode();
        return;
      }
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
        if (!event.repeat && !keys.has(event.code)) {
          if (event.code==='KeyW' && doubleTap(event,300)) keys.add('DoubleW');
          if (event.code==='Space' && creative() && doubleTap(event,350)) {
            player.flying=!player.flying;
            player.grounded=player.sneaking=false;
            player.verticalSpeed=0;
          }
        }
        keys.add(event.code);
      } else if (/^Digit[1-9]$/.test(event.code)) {
        event.preventDefault();
        select(Number(event.code.slice(-1)));
      }
    });
    document.addEventListener('keyup', event => {
      if (locked() && gameKeys.has(event.code)) event.preventDefault();
      keys.delete(event.code);
      if (event.code==='KeyW') keys.delete('DoubleW');
    });
    document.addEventListener('wheel', event => {
      if (!locked()) return;
      event.preventDefault();
      if (event.deltaY) select((state.selected - 1 + Math.sign(event.deltaY) + 9) % 9 + 1);
    }, { passive: false });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    function stopMining() {
      holding=false;
      cancelBow();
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
      if (creative()) return;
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
      breakEffect(x,y,z,blockId);
      const stack=game.getBlockDrop(blockId,held());
      if (stack) drops.spawn(stack.id,stack.count,x+.5,y+.5,z+.5);
      blockRemoved(x,y,z,blockId);
      wear(.02);
    }
    function blockRemoved(x,y,z,blockId) {
      markUrgentEdit(x,z);
      if (blockId===game.END_CRYSTAL) {
        animals.blast({x:x+.5,y:y+.5,z:z+.5},2.2,12,'Blown up by an End Crystal',player,loot,
          {onBlockChanged:blockRemoved,onExplosion:()=>{audio.playExplosion?.(); particles?.emitExplosion(x+.5,y+.5,z+.5,2.2);}});
      }
      if (blockId===I.CHEST) {
        const key=`${x},${y},${z}`;
        for (const item of state.chests[key] ?? []) {
          if (item) drops.spawn(item.id,item.count,x+.5,y+.5,z+.5,{durability:item.durability});
        }
        delete state.chests[key];
      }
    }
    let noteTimer;
    function showNote(message) {
      const note=byId('bed-note');
      note.textContent=message;
      note.hidden=false;
      clearTimeout(noteTimer);
      noteTimer=setTimeout(()=>{note.hidden=true;},2200);
    }
    const modeButton=byId('toggle-gamemode');
    function toggleMode() {
      stopMining();
      taps.clear();
      state.gameMode=player.gameMode=creative()?'survival':'creative';
      if (player.flying) player.verticalSpeed=0;
      player.flying=false;
      const label=creative()?'Creative':'Survival';
      modeButton.textContent=`Mode: ${label}`;
      if (locked()) showNote(`${label} mode`);
      scheduleSave();
    }
    if (modeButton) modeButton.onclick=toggleMode;
    function useBed({x,y,z}) {
      if (world.dimension && world.dimension!=='overworld') return showNote('Beds only work in the Overworld');
      player.bedSpawn=[x+.5,y+.6,z+.5];
      const sleep=weather.timeOfDay<.5 || weather.type==='thunder';
      if (sleep) {
        weather.setPhase(.02);
        weather.setWeather('clear');
        weather.intensity=weather.lightningFlash=0;
      }
      showNote(sleep ? 'Slept until dawn · Respawn point set' : 'Respawn point set');
      scheduleSave();
    }
    function useBucket({x,y,z,blockId,nx,ny,nz},fluid) {
      const liquid=blockId===game.WATER || blockId===game.LAVA;
      if (!fluid) {
        if (!liquid || world.getFluidLevel(x,y,z)!==0 || !world.setBlock(x,y,z,AIR)) return;
        audio.playBlockBreak(blockId);
      } else {
        if (!liquid && blockId!==AIR) {
          if (!(nx || ny || nz)) return;
          x+=nx; y+=ny; z+=nz;
        }
        const existing=world.getBlock(x,y,z);
        if (existing!==AIR && !blocks[existing].liquid) return;
        if (!world.setBlock(x,y,z,fluid,0)) return;
        audio.playBlockPlace(fluid);
      }
      markUrgentEdit(x,z);
      swing('place',.22);
      if (creative()) return scheduleSave();
      const result=game.createStack(fluid ? I.BUCKET : blockId===game.WATER ? I.WATER_BUCKET : I.LAVA_BUCKET);
      consumeFromSlots(state.inventory,state.selected-1);
      if (!held()) state.inventory[state.selected-1]=result;
      else if (game.addItemToSlots(state.inventory,result)) drops.spawn(result.id,1,...player.position);
      changed();
    }
    function pickBlock(id) {
      const def=getItemDef(id);
      if (!def?.isBlock) return;
      const inv=state.inventory, active=state.selected-1, found=inv.findIndex(s=>s?.id===id);
      if (found>=0 && found<9) return select(found+1);
      if (creative()) inv[active]=game.createStack(id,def.maxStack);
      else if (found>=9) [inv[active],inv[found]]=[inv[found],inv[active]];
      else return;
      changed();
    }
    // World.setBlock protects bedrock and the bottom layer even from ordinary edits.
    // Record these exceptional removals in the same chunk and worker edit streams.
    function removeCreative({x,y,z,blockId}) {
      if (world.setBlock(x,y,z,AIR)) return true;
      if ((!blocks[blockId].unbreakable && y!==game.MIN_Y) || world.getBlock(x,y,z)!==blockId) return false;
      const cx=game.chunkCoord(x), cz=game.chunkCoord(z), key=`${cx},${cz}`;
      const chunk=world.chunkAt(cx,cz), i=game.worldIndex(game.localCoord(x),y,game.localCoord(z));
      chunk.data[i]=AIR;
      chunk.fluid[i]=0;
      if (!world.edits.has(key)) world.edits.set(key,new Map());
      world.edits.get(key).set(i,[AIR,0]);
      world.scheduleGravity(x,y+1,z);
      world.wake(x,y,z);
      for (let a=game.chunkCoord(x-1);a<=game.chunkCoord(x+1);a++) {
        for (let b=game.chunkCoord(z-1);b<=game.chunkCoord(z+1);b++) world.dirty(a,b);
      }
      world.onChunkMutated?.(cx,cz,i,AIR,0);
      return true;
    }
    document.addEventListener('mouseup',event=>{
      if (event.button===0) stopMining();
      if (event.button===2) {
        if (bowDrawing) releaseBow();
        hud.endDrag?.();
      }
    });
    document.addEventListener('mousedown', event => {
      if (!locked() || state.phase!==PHASES.PLAYING || ![0,1,2].includes(event.button)) return;
      event.preventDefault();
      audio.unlock();
      const target = player.target(world);
      if (event.button===1) return pickBlock(target?.blockId);
      if (event.button === 0) {
        if (player.attackCooldown>0 && !creative()) return;
        audio.playSwing();
        const ray=game.direction(player.yaw,player.pitch);
        const attack=game.Combat.resolveAttack({attacker:player,heldStack:held(),attackerPos:player.position,
          targetPos:player.position.map((v,i)=>v+ray[i])});
        if (!player.attackCooldown && animals.attack(player.eye(),ray,target?.distance,{...attack,onDrop:loot})) {
          audio.playHit(attack.critical);
          swing('attack',.26);
          player.attackCooldown=cooldown=attack.cooldown;
          player.swingTimer=.26;
          byId('hit').textContent=(attack.critical?'Crit! ':'')+'−'+attack.damage;
          wear(.1);
        } else if (creative()) {
          swing('attack',.22);
          if (target && target.blockId!==AIR && removeCreative(target)) {
            breakEffect(target.x,target.y,target.z,target.blockId);
            blockRemoved(target.x,target.y,target.z,target.blockId);
            scheduleSave();
          }
        } else {
          holding=true;
          if (!Number.isFinite(game.getMiningTime(target?.blockId,held()))) swing('attack',.26);
        }
        return;
      }
      if (held()?.id===I.BOW) {
        if (player.attackCooldown>0) return;
        const ammo=state.inventory.findIndex(s=>s?.id===I.ARROW && s.count>0);
        if (ammo<0 && !creative()) { showNote('No arrows'); return; }
        bowDrawing=true;
        bowDraw=0;
        handState.action='bow';
        handState.actionItem=I.BOW;
        handState.actionTimer=0;
        handState.bowDraw=0;
        return;
      }
      if (target?.blockId===I.BED) return useBed(target);
      const lighter=held()?.id===I.FLINT_AND_STEEL;
      const eye=held()?.id===I.EYE_OF_ENDER;
      if (target && ((lighter && target.blockId===I.OBSIDIAN) || (eye && target.blockId===I.END_PORTAL_FRAME))) {
        const lit=lighter ? world.lightNetherPortal(target,markUrgentEdit) : world.lightEndPortal(target,markUrgentEdit);
        if (!lit) {
          swing('place',.22);
          showNote(lighter
            ? 'Need an empty 2×3+ Obsidian frame (corners optional) to light a Nether portal'
            : 'Clear a 3×3 air space next to the End Portal Frame');
          return;
        }
        if (!creative()) {
          if (lighter) state.inventory[state.selected-1]=game.damageTool(held());
          else consumeFromSlots(state.inventory,state.selected-1);
        }
        swing('place',.22);
        audio.playPortal?.();
        showNote(lighter?'Nether portal lit':'End portal activated');
        changed();
        return;
      }
      if (lighter && target) {
        swing('place',.22);
        showNote('Right-click an Obsidian frame block to light a Nether portal');
        return;
      }
      if ([I.CRAFTING_TABLE,I.FURNACE,I.CHEST].includes(target?.blockId)) {
        swing('place',.22);
        return openPicker(target.blockId,`${target.x},${target.y},${target.z}`);
      }
      const def=getItemDef(held()?.id);
      if (target && (def?.id===I.BUCKET || def?.bucketFluid)) return useBucket(target,def.bucketFluid);
      if (def?.armor) {
        const i=game.ARMOR_SLOTS.indexOf(def.armor.slot);
        [state.armor[i],state.inventory[state.selected-1]]=[held(),state.armor[i]];
        changed();
      } else if (def?.food && !creative() && player.eat(def.food)) {
        audio.playEat();
        swing('eat',.35);
        consumeFromSlots(state.inventory,state.selected-1);
        changed();
      } else if (def?.isBlock && target && (target.nx || target.ny || target.nz)) {
        const id=def.id;
        if (blocks[id].torch && !blocks[target.blockId].solid) return;
        const offset=blocks[id].solid && blocks[target.blockId].liquid ? 0 : 1;
        const x = target.x + offset*target.nx, y = target.y + offset*target.ny, z = target.z + offset*target.nz;
        const existing = world.getBlock(x, y, z);
        if ((existing === AIR || blocks[existing].liquid)
          && (!blocks[id].solid || !overlapsBlock(player.position, x, y, z))) {
          if (world.setBlock(x,y,z,id)) {
            if (id===I.CHEST) state.chests[`${x},${y},${z}`]=Array(27).fill(null);
            audio.playBlockPlace(id);
            markUrgentEdit(x,z);
            swing('place',.22);
            if (!creative()) consumeFromSlots(state.inventory,state.selected-1);
            changed();
          }
        }
      }
    });

    function bind(session) {
      ({state,world,animals,player,weather,drops,handState,particles}=session);
      clearKeys();
      stopMining();
    }
    return {bind,keys,locked,syncLock,requestLock,stopMining,resetProgress,mine,loot,blockRemoved,updateHand,currentHandState,showNote,
      get holding(){return holding;},get cooldown(){return cooldown;},get miningTarget(){return miningTarget;}};
  }
  window.VoxelCraft.createInputController=createInputController;
})();
