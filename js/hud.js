(() => {
  // Menu rendering is independent of the persistence and confirmation workflows.
  function createMenuView({document,storage,storageAvailable,load,exportWorld,remove}) {
    const {PHASES}=window.VoxelCraft;
    const byId=id=>document.getElementById(id);
    const gameRoot = document.querySelector('#game');
    const overlay = document.querySelector('#overlay');
    const play = document.querySelector('#play');
    const statePhase = document.querySelector('#state-phase');
    const stateEdits = document.querySelector('#state-edits');
    const stateSaved = document.querySelector('#state-saved');
    const saveButton = document.querySelector('#save-world');
    const resetButton = document.querySelector('#reset-world');
    const loadSeedButton = document.querySelector('#load-seed');
    const seedInput = document.querySelector('#seed-input');
    const worldList=byId('world-list');
    const importButton=byId('import-world'), exportButton=byId('export-world');
    let resetArmed=false,resetArmTimer=null;
    function armReset() {
      if (resetArmed) return;
      resetArmed = true;
      resetButton.textContent = 'Confirm reset?';
      resetArmTimer = setTimeout(clearResetArm, 4000);
    }

    function clearResetArm() {
      resetArmed = false;
      if (resetArmTimer) {
        clearTimeout(resetArmTimer);
        resetArmTimer = null;
      }
      resetButton.textContent = 'Reset world';
    }

    function formatSavedTime(timestamp) {
      const date = new Date(timestamp);
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }

    function phaseLabel(phase) {
      if (phase === PHASES.PLAYING) return 'Playing';
      if (phase === PHASES.PAUSED) return 'Paused';
      if (phase === PHASES.LOST) return 'Context lost';
      return 'Menu';
    }

    function playTime(seconds) {
      const minutes=Math.floor(seconds/60);
      return minutes>=60 ? `${Math.floor(minutes/60)}h ${minutes%60}m` : `${minutes}m ${Math.floor(seconds%60)}s`;
    }

    let listSignature, cachedWorlds=null;
    function renderWorlds(state,disabled) {
      if (!worldList || overlay.hidden || !storage.listWorlds) return;
      const worlds=cachedWorlds ??= storage.listWorlds();
      const signature=JSON.stringify([worlds,state.seed,disabled]);
      if (listSignature===signature) return;
      listSignature=signature;
      worldList.textContent='';
      for (const {seed,savedAt,playSeconds,editCount} of worlds) {
        const active=seed===state.seed;
        const card=document.createElement('article');
        const add=(tag,text,style)=>{
          const node=document.createElement(tag);
          node.textContent=text;
          node.className=style;
          card.append(node);
          return node;
        };
        add('strong',seed,'world-name');
        if (active) add('span','Active','pill');
        add('p',`${playTime(playSeconds)} · ${editCount} edits`,'stats');
        add('p',`Saved ${new Date(savedAt).toLocaleString()}`,'timestamp');
        const action=(label,fn)=>{
          const b=add('button',label,label==='Delete'?'secondary danger':'secondary');
          b.disabled=disabled;
          b.addEventListener('click',fn);
        };
        action('Load',()=>load(seed));
        action('Export',()=>exportWorld(seed,active));
        action('Delete',()=>remove(seed,active));
        worldList.append(card);
      }
    }

    function render(state,world,transitioning) {
      gameRoot.dataset.state = state.phase;
      statePhase.textContent = phaseLabel(state.phase);
      const edits = world.editCount();
      stateEdits.textContent = edits + (edits === 1 ? ' edit' : ' edits');
      if (!storageAvailable) {
        stateSaved.textContent = 'Storage off';
      } else if (state.dirty) {
        stateSaved.textContent = 'Unsaved';
      } else if (state.savedAt) {
        stateSaved.textContent = 'Saved ' + formatSavedTime(state.savedAt);
      } else {
        stateSaved.textContent = 'Not saved';
      }
      const contextLost = state.phase === PHASES.LOST || transitioning;
      const modeButton=byId('toggle-gamemode');
      if (modeButton) {
        modeButton.disabled=contextLost;
        modeButton.textContent=state.gameMode==='creative'?'Mode: Creative':'Mode: Survival';
      }
      if (importButton) importButton.disabled=contextLost || !storageAvailable;
      if (exportButton) exportButton.disabled=contextLost;
      renderWorlds(state,contextLost);
      play.disabled = contextLost;
      saveButton.disabled = !storageAvailable || contextLost;
      resetButton.disabled = contextLost;
      loadSeedButton.disabled = contextLost;
      seedInput.disabled = contextLost;
      if (state.phase === PHASES.PAUSED) {
        play.textContent = 'Resume';
      } else if (state.restored) {
        play.textContent = 'Continue world';
      } else {
        play.textContent = 'Click to play';
      }
    }

    return {render,armReset,clearResetArm,isResetArmed:()=>resetArmed,invalidateWorlds:()=>{cachedWorlds=null;}};
  }
  window.VoxelCraft.createMenuView=createMenuView;

  function createHudController({window,document,audio,scheduleSave,stopMining,onClose}) {
    const game=window.VoxelCraft;
    const {PHASES,WATER}=game;
    let state,player,drops,handState,renderer,world,animals;
    const crosshair = document.querySelector('#crosshair');
    const hotbar = document.querySelector('#hotbar');
    const selectedBlock = document.querySelector('#selected-block');
    const {ITEMS:I,Crafting,getItemDef,createStack,addItemToSlots,consumeFromSlots}=game;
    const slots = [];
    const byId=id=>document.getElementById(id);
    const picker=byId('picker');
    const hearts=byId('hearts'), bubbles=byId('air'), flash=byId('flash');
    const hunger=byId('hunger');
    function meter(parent,property,shape,highlight) {
      for (let i=0;i<10;i++) {
        const icon=document.createElement('i');
        icon.style.setProperty('--index',String(i));
        icon.innerHTML=`<svg aria-hidden="true" viewBox="0 0 10 10">
          <path fill="#39404a" stroke="#10151e" stroke-width="1" d="${shape}"/>
          <g class="filled"><path fill="currentColor" d="${shape}"/><path fill="#fff3d8" d="${highlight}"/></g>
        </svg>`;
        parent.append(icon);
      }
      return value=>{
        parent.setAttribute('aria-valuenow',String(value));
        parent.style.setProperty(property,value*5+'%');
      };
    }
    const setHealth=meter(hearts,'--hp','M1 2h1V1h2v1h2V1h2v1h1v4H8v1H7v1H6v1H4V8H3V7H2V6H1z','M2 2h2v1H3v1H2z');
    const setHunger=meter(hunger,'--food','M1 7h1V6h1V3h1V2h1V1h3v1h1v3H8v1H7v1H4v1H3v1H1z','M1 7h2V6h1v2H3v1H1zM5 2h2v1H5z');
    const cameraStatus=byId('camera-status');
    const cameraModeEl=cameraStatus.firstElementChild;
    const timeStatus=byId('time-status'), tooltip=byId('slot-tooltip');
    const cameraLabels={first:'1st Person','third-back':'3rd Back','third-front':'3rd Front'};
    let station=0,grid=[],chest=null,cursorStack=null,cursorOrigin=null,rightDrag=null;
    const cursorIcon=byId('drag-cursor'), armorMeter=byId('armor');
    const setArmor=meter(armorMeter,'--defense','M1 1h8v5H8v1H7v1H6v1H4V8H3V7H2V6H1z','M2 2h6v1H3v3H2z');
    document.addEventListener('contextmenu',event=>{if (!picker.hidden) event.preventDefault();});
    let dragActive=false,pendingPickerRefresh=false;
    const equipDuration=.18;
    /** @param {ItemStack|null} stack */
    function paint(slot,stack,number=null) {
      slot.textContent='';
      slot.className='slot';
      slot.title=getItemDef(stack?.id)?.name??'Empty';
      slot.setAttribute('aria-label',`${number??''} ${slot.title} ${stack?.count??''}`.trim());
      if (number) {
        const label=document.createElement('span');
        label.textContent=number;
        slot.append(label);
      }
      if (!stack) return;
      const icon=document.createElement('canvas');
      icon.width=icon.height=32;
      renderer.icon(icon,stack.id);
      slot.append(icon);
      if (stack.durability!=null) {
        const bar=document.createElement('meter');
        const def=getItemDef(stack.id);
        bar.max=(def.tool??def.armor).durability;
        bar.value=stack.durability;
        bar.dataset.wear=bar.value/bar.max>.5 ? 'high' : bar.value/bar.max<.2 ? 'low' : 'mid';
        slot.title+=` · ${bar.value}/${bar.max}`;
        slot.append(bar);
      } else if (stack.count>1) {
        const count=document.createElement('b');
        count.textContent=stack.count;
        slot.append(count);
      }
    }

    function select(id, markChanged = true) {
      const next=state.inventory[id-1]?.id;
      if (state.selected!==id && handState.actionTimer) {
        handState.actionTimer=0;
        handState.action='idle';
      }
      if (state.selected!==id || handState.heldId!==next) {
        handState.heldId=next;
        handState.equipTimer=equipDuration;
      }
      selectedBlock.textContent = getItemDef(state.inventory[id-1]?.id)?.name??'Empty hand';
      slots.forEach((slot, i) => {
        paint(slot,state.inventory[i],i+1);
        slot.setAttribute('aria-current', String(i + 1 === id));
      });
      if (state) {
        if (markChanged && state.selected !== id) {
          state.setSelected(id);
          scheduleSave();
        } else {
          state.selected = id;
        }
      }
    }

    function changed() {
      select(state.selected,false);
      scheduleSave();
    }
    function openPicker(id=0,chestKey=null) {
      dragActive=pendingPickerRefresh=false;
      station=id;
      chest=id===I.CHEST ? (state.chests[chestKey] ??= Array(27).fill(null)) : null;
      byId('chest').hidden=!chest;
      const catalog=!id && state.gameMode==='creative';
      byId('creative-catalog').hidden=!catalog;
      byId('workbench').hidden=!!chest || catalog;
      if (catalog) renderCatalog();
      showBook(false);
      cursorStack=cursorOrigin=rightDrag=null;
      grid=Array(chest?0:id===I.FURNACE?2:id===I.CRAFTING_TABLE?9:4).fill(null);
      picker.hidden=false;
      crosshair.hidden=true;
      audio.pause();
      state.setPhase(PHASES.PAUSED);
      stopMining();
      document.exitPointerLock();
      renderPicker();
      byId('close-picker').focus?.();
    }

    function putBack(inv,stack,origin=null) {
      if (!stack) return null;
      if (origin!=null && (!inv[origin] || (inv[origin].id===stack.id && stack.durability==null))) {
        const merged=game.swapOrMergeCursor(stack,inv[origin]);
        inv[origin]=merged.target;
        stack=merged.cursor;
      }
      const count=addItemToSlots(inv,stack);
      return count ? {...stack,count} : null;
    }
    function spill(stack) {
      drops.spawn(stack.id,stack.count,...player.position,{durability:stack.durability});
    }
    function returnContents(inv,overflow) {
      const rest=putBack(inv,cursorStack,cursorOrigin);
      if (rest) overflow(rest);
      for (const cell of grid) if (cell && !Number.isInteger(cell)) {
        const left=putBack(inv,cell);
        if (left) overflow(left);
      }
    }
    function releasePicker() {
      if (tooltip) tooltip.hidden=true;
      returnContents(state.inventory,spill);
      chest=null;
      grid=[];
      cursorStack=cursorOrigin=rightDrag=null;
      cursorIcon.hidden=true;
      dragActive=pendingPickerRefresh=false;
      picker.hidden=true;
      changed();
    }

    // Native drag reserves one item by index. Clicked ingredients are detached stacks.
    function inventoryAfterCraft(result,indices) {
      const next=state.inventory.map(s=>s && {...s});
      for (const i of indices) if (!consumeFromSlots(next,i)) return;
      if (putBack(next,cursorStack,cursorOrigin) || addItemToSlots(next,result)) return null;
      return next;
    }

    function produce(result,indices,useGrid) {
      const next=inventoryAfterCraft(result,indices);
      if (!next) return false;
      state.inventory=next;
      grid=grid.map(cell=>{
        if (Number.isInteger(cell)) return null;
        if (!useGrid || !cell) return cell;
        return cell.count>1 ? {...cell,count:cell.count-1} : null;
      });
      cursorStack=cursorOrigin=null;
      return true;
    }

    function craft(event,result,ingredients,useGrid=false) {
      const def=getItemDef(result.id), limit=event?.shiftKey ? def.maxStack : result.count;
      let total=0;
      while (total+result.count<=limit) {
        const plan=resolveIngredients(state.inventory,ingredients,useGrid,station===I.FURNACE);
        if (!plan || !produce(result,plan.indices,useGrid)) break;
        total+=result.count;
      }
      if (!total) {
        byId('craft-note').textContent='Make room for the output first.';
        return;
      }
      changed();
      renderPicker();
      byId('craft-note').textContent=`${station===I.FURNACE?'Smelted':'Crafted'} ${total} ${def.name}`;
    }

    function renderPicker() {
      const active=document.activeElement;
      const key=active && picker.contains(active) && active.dataset.focusKey;
      cursorIcon.hidden=!cursorStack;
      trash.disabled=!cursorStack;
      paint(cursorIcon,cursorStack);
      cursorIcon.className='slot drag-cursor';
      populatePicker();
      if (key) {
        const next=picker.querySelector(`[data-focus-key="${key}"]`);
        (next && !next.disabled ? next : byId('close-picker')).focus({preventScroll:true});
      }
    }

    /** @param {ItemStack} stack @returns {string} */
    function describe(stack) {
      const {name,tool,armor,food,fuelTime,isBlock}=getItemDef(stack.id);
      const lines=[name];
      if (tool) lines.push(`${tool.category} · Mining tier ${tool.tier}`,`Speed ${tool.speed} · Attack damage ${tool.damage}`);
      if (armor) lines.push(`${armor.slot} · Defense ${armor.defense}`);
      if (tool || armor) {
        const max=(tool??armor).durability;
        lines.push(`Durability ${stack.durability??max}/${max}`);
      }
      if (food) lines.push(`Hunger +${food.hunger} · Saturation +${food.saturation}`);
      if (isBlock) lines.push('Block');
      if (fuelTime) lines.push(`Fuel · ${fuelTime}s burn time`);
      if (stack.id===I.FLINT_AND_STEEL) lines.push('Right-click an Obsidian frame (2×3+ interior) to light a Nether portal');
      if (stack.id===I.EYE_OF_ENDER) lines.push('Right-click an End Portal Frame with a clear 3×3 space to open The End');
      if (stack.id===I.BED) lines.push('Right-click to set respawn point and sleep through night or storms');
      return lines.join('\n');
    }

    const catalogSearch=byId('creative-search'), catalogFilter=byId('creative-filter');
    function renderCatalog() {
      const list=byId('creative-items'), query=catalogSearch.value?.trim().toLowerCase() || '';
      const category=catalogFilter.value || 'All';
      list.textContent='';
      for (const def of Object.values(game.ITEM_DEFS)) {
        const group=def.isBlock?'Blocks':def.tool?'Tools':def.armor?'Armor':def.food?'Food':'Materials';
        if ((category!=='All' && category!==group) || !def.name.toLowerCase().includes(query)) continue;
        const b=document.createElement('button');
        const item=createStack(def.id);
        paint(b,item);
        hover(b,item);
        b.onclick=event=>{
          const stack=createStack(def.id,def.maxStack);
          if (event?.shiftKey) {
            const remaining=addItemToSlots(state.inventory,stack);
            changed();
            renderPicker();
            if (remaining) byId('craft-note').textContent='Inventory full.';
            return;
          }
          if (cursorStack) {
            byId('craft-note').textContent='Place or clear the carried stack first.';
            return;
          }
          positionCursor(event);
          cursorStack=stack;
          cursorOrigin=null;
          renderPicker();
        };
        list.append(b);
      }
      if (!list.children.length) list.textContent='No matching items.';
    }
    catalogSearch.oninput=catalogFilter.onchange=renderCatalog;
    const trash=byId('creative-trash');
    trash.onclick=()=>{
      if (!cursorStack) return;
      cursorStack=cursorOrigin=rightDrag=null;
      changed();
      renderPicker();
      byId('craft-note').textContent='Cleared carried stack';
    };

    let tooltipWidth,tooltipHeight,tooltipViewport;
    function hover(b,stack,visit=null) {
      const title=b.title;
      let description;
      function show(x,y) {
        if (!tooltip || !stack) return;
        if (b.title) b.title='';
        description??=describe(stack);
        if (tooltip.hidden) tooltip.hidden=false;
        if (tooltip.textContent!==description || tooltipViewport!==window.innerWidth) {
          tooltip.textContent=description;
          tooltipViewport=window.innerWidth;
          tooltipWidth=tooltip.offsetWidth;
          tooltipHeight=tooltip.offsetHeight;
        }
        tooltip.style.left=Math.max(4,Math.min(x,window.innerWidth-tooltipWidth-8))+'px';
        tooltip.style.top=Math.max(4,Math.min(y,window.innerHeight-tooltipHeight-8))+'px';
      }
      function move(event) {
        visit?.(event);
        if (!event.buttons && event.clientX!=null) show(event.clientX+18,event.clientY+18);
      }
      function hide() {
        b.title=title;
        if (tooltip) tooltip.hidden=true;
      }
      b.addEventListener('mouseenter',move);
      b.addEventListener('mousemove',move);
      b.addEventListener('mouseleave',hide);
      b.onfocus=()=>{
        const rect=b.getBoundingClientRect();
        show(rect.right+6,rect.top);
        if (stack && tooltip && rect.right+6+tooltipWidth>window.innerWidth-8) {
          tooltip.style.left=Math.max(4,rect.left-tooltipWidth-6)+'px';
        }
      };
      b.onblur=hide;
    }

    function populatePicker() {
      if (tooltip) tooltip.hidden=true;
      const inv=state.inventory, furnace=station===I.FURNACE, size=station===I.CRAFTING_TABLE?3:2;
      const catalog=!station && state.gameMode==='creative';
      byId('station').textContent=catalog?'Creative Catalog':getItemDef(station)?.name??'Survival inventory';
      byId('instructions').textContent=catalog?'Click for a full stack. Shift-click to add it to your inventory.':'Click to move. Shift-click to transfer. Right-click to split. Right-drag to place one per slot.';
      byId('craft-note').textContent=cursorStack ? `Carrying: ${cursorStack.count} × ${getItemDef(cursorStack.id).name}` : chest || catalog ? '' : craftHint;
      for (const id of ['belt','backpack','grid','output','choices','armor-slots','chest']) byId(id).textContent='';
      const slotsFor=kind=>kind==='armor' ? state.armor : kind==='chest' ? chest : kind==='grid' ? grid : inv;
      const button=(parent,stack,action,number)=>{
        const b=document.createElement('button');
        paint(b,stack,number);
        if (parent==='output') hover(b,stack);
        b.onclick=action;
        b.dataset.focusKey=`${parent}-${byId(parent).children.length}`;
        byId(parent).append(b);
        return b;
      };
      let dragPayload=null, dragging=null, dropTarget=null;
      function clearDrag(refresh=true) {
        if (dragging) delete dragging.dataset.dragging;
        if (dropTarget) delete dropTarget.dataset.dropTarget;
        dragPayload=dragging=dropTarget=null;
        dragActive=false;
        const shouldRefresh=refresh && pendingPickerRefresh && !picker.hidden;
        pendingPickerRefresh=false;
        if (shouldRefresh) renderPicker();
      }
      const accepts=(i,stack)=>stack==null || getItemDef(stack.id)?.armor?.slot===game.ARMOR_SLOTS[i];
      function unreserve(index) {
        grid=grid.map(cell=>cell===index ? null : cell);
      }
      function interact(kind,index,right,draggingAcross=false) {
        if (kind==='grid') {
          const cell=grid[index], reserved=Number.isInteger(cell);
          const target=reserved ? createStack(inv[cell].id,1,inv[cell].durability) : cell;
          if (!cursorStack) {
            if (right) {
              if (!target) return;
              const {taken,remaining}=game.splitStackHalf(target);
              if (reserved) consumeFromSlots(inv,cell);
              cursorOrigin=reserved ? cell : null;
              cursorStack=taken;
              grid[index]=remaining;
            } else grid[index]=reserved ? null : putBack(inv,cell);
          } else {
            const one=game.placeOneFromCursor(cursorStack,target);
            if (one.placed) {
              if (reserved) consumeFromSlots(inv,cell);
              grid[index]=one.target;
              cursorStack=one.cursor;
            } else if (!right && target.id!==cursorStack.id) {
              if (reserved) consumeFromSlots(inv,cell);
              [grid[index],cursorStack]=[cursorStack,target];
            } else return;
          }
        } else {
          const equipment=kind==='armor', slots=slotsFor(kind);
          if (equipment && !accepts(index,cursorStack)) return;
          const target=slots[index];
          if (!cursorStack) {
            if (!target || draggingAcross) return;
            const {taken,remaining}=right ? game.splitStackHalf(target) : {taken:target,remaining:null};
            cursorStack=taken;
            cursorOrigin=kind==='inv' ? index : null;
            slots[index]=remaining;
            if (kind==='inv') unreserve(index);
          } else {
            const move=right && (!equipment || draggingAcross) ? game.placeOneFromCursor(cursorStack,target) : game.swapOrMergeCursor(cursorStack,target);
            if (!move.placed && !move.changed) return;
            if (kind==='inv' && target && (target.id!==cursorStack.id || target.durability!=null)) unreserve(index);
            cursorStack=move.cursor;
            slots[index]=move.target;
          }
        }
        if (!cursorStack) cursorOrigin=null;
        changed();
        renderPicker();
        return true;
      }
      function quickTransfer(kind,index) {
        const source=slotsFor(kind), stack=source[index];
        if (stack==null) return;
        if (kind==='grid' && Number.isInteger(stack)) {
          // A drag reservation still lives in its inventory slot.
          source[index]=null;
        } else {
          const armorIndex=game.ARMOR_SLOTS.indexOf(getItemDef(stack.id).armor?.slot);
          let left=0;
          if (!chest && armorIndex>=0 && !state.armor[armorIndex]) {
            state.armor[armorIndex]=stack;
          } else if (!chest && kind==='inv') {
            const start=index<9?9:0, destination=inv.slice(start,start?36:9);
            left=addItemToSlots(destination,stack);
            inv.splice(start,destination.length,...destination);
          } else left=addItemToSlots(chest && kind!=='chest'?chest:inv,stack);
          if (left===stack.count) return;
          source[index]=left?{...stack,count:left}:null;
          if (kind==='inv') unreserve(index);
        }
        changed();
        renderPicker();
      }
      function draggable(b,kind,index,stack) {
        const key=b.dataset.focusKey;
        b.onclick=event=>{
          positionCursor(event);
          if (event?.shiftKey) return quickTransfer(kind,index);
          interact(kind,index,false);
        };
        b.addEventListener('mousedown',event=>{
          if (event.button!==2) return;
          event.preventDefault();
          positionCursor(event);
          rightDrag=interact(kind,index,true) ? new Set([key]) : null;
        });
        const visit=event=>{
          if (!rightDrag || !cursorStack || rightDrag.has(key)) return;
          if (event.buttons!=null && !(event.buttons&2)) {rightDrag=null;return;}
          rightDrag.add(key);
          interact(kind,index,true,true);
        };
        hover(b,stack,visit);
        b.draggable=Boolean(stack && !cursorStack);
        b.addEventListener('dragstart',event=>{
          if (!b.draggable) return;
          if (tooltip) tooltip.hidden=true;
          dragPayload={kind,index};
          dragActive=true;
          dragging=b;
          b.dataset.dragging='true';
          event.dataTransfer?.setData('text/plain',JSON.stringify(dragPayload));
        });
        b.addEventListener('dragover',event=>{
          if (!dragPayload) return;
          event.preventDefault();
          if (dropTarget && dropTarget!==b) delete dropTarget.dataset.dropTarget;
          dropTarget=b;
          b.dataset.dropTarget='true';
        });
        b.addEventListener('dragleave',()=>{delete b.dataset.dropTarget;});
        b.addEventListener('dragend',()=>clearDrag());
        b.addEventListener('drop',event=>{
          if (!dragPayload) return;
          event.preventDefault();
          const {kind:origin,index:from}=dragPayload;
          clearDrag(false); // Refresh once after applying the drop.
          const src=slotsFor(origin), dst=slotsFor(kind);
          if (origin==='armor' || kind==='armor') {
            const incoming=origin==='grid' ? cells[from] : src[from];
            const outgoing=kind==='grid' ? cells[index] : dst[index];
            if ((origin!=='armor' || accepts(from,outgoing)) && (kind!=='armor' || accepts(index,incoming))) {
              if (origin==='grid' && Number.isInteger(src[from])) consumeFromSlots(inv,src[from]);
              if (kind==='grid' && Number.isInteger(dst[index])) consumeFromSlots(inv,dst[index]);
              if (kind==='inv') unreserve(index);
              if (origin==='inv') unreserve(from);
              [src[from],dst[index]]=[outgoing,incoming];
              changed();
            }
          } else if (origin==='chest' || kind==='chest') {
            if (src!==dst || from!==index) {
              const move=game.swapOrMergeCursor(src[from],dst[index]);
              src[from]=move.cursor;
              dst[index]=move.target;
              if (move.changed) changed();
            }
          } else if (origin==='inv' && kind==='inv') {
            if (game.moveInventorySlot(inv,from,index,grid).moved) changed();
          } else if (origin==='inv') {
            if ((grid[index]==null || Number.isInteger(grid[index])) && grid.filter(i=>i===from).length<inv[from].count) grid[index]=from;
          } else if (kind==='grid') {
            [grid[from],grid[index]]=[grid[index],grid[from]];
          } else if (Number.isInteger(grid[from])) grid[from]=null;
          else {
            const move=game.swapOrMergeCursor(grid[from],inv[index]);
            unreserve(index);
            grid[from]=move.cursor;
            inv[index]=move.target;
            changed();
          }
          renderPicker();
        });
      }
      inv.forEach((stack,i)=>{
        const b=button(i<9?'belt':'backpack',stack,null,i<9?i+1:null);
        b.setAttribute('aria-current',String(i===cursorOrigin));
        draggable(b,'inv',i,stack);
      });
      state.armor.forEach((stack,i)=>{
        const b=button('armor-slots',stack,null);
        const slot=game.ARMOR_SLOTS[i], label=slot[0].toUpperCase()+slot.slice(1);
        if (!stack) b.textContent=b.title=label;
        b.setAttribute('aria-label',`${label}: ${stack ? b.title : 'Empty'}`);
        draggable(b,'armor',i,stack);
      });
      if (catalog) return;
      if (chest) {
        chest.forEach((stack,i)=>draggable(button('chest',stack,null),'chest',i,stack));
        return;
      }
      byId('grid').style.setProperty('--cols',furnace?1:size);
      const cells=grid.map(i=>Number.isInteger(i)?createStack(inv[i].id,1,inv[i].durability):i);
      grid.forEach((idx,k)=>{
        const b=button('grid',cells[k],null);
        if (furnace && idx==null) b.textContent=k?'Fuel':'Input';
        draggable(b,'grid',k,cells[k]);
      });
      const match=furnace?Crafting.smeltOnce(...cells):Crafting.matchGrid(cells,size);
      button('output',match?.result,event=>{
        if (match) craft(event,match.result,furnace?new Map([[cells[0].id,1]]):match.recipe.ingredients,true);
      }).disabled=!match;
      byId('recipe-title').textContent=furnace?'Smelting':'Quick Craft';
      renderBook(inv,station);
      const choices=byId('choices');
      if (furnace) {
        choices.textContent='Top: ore, raw meat, wood, sand or cobblestone. Bottom: coal, wood, plank, stick or lava bucket.';
        return;
      }
      const recipes=Crafting.listCraftable(inv,size);
      if (!recipes.length) choices.textContent='Gather more ingredients.';
      for (const {ingredients,result} of recipes) {
        const b=document.createElement('button');
        b.className='secondary';
        b.dataset.focusKey=`recipe-${result.id}`;
        b.textContent=`${result.count} × ${getItemDef(result.id).name}`;
        b.title=Array.from(ingredients,([id,n])=>`${n} × ${getItemDef(id).name}`).join(', ');
        b.onclick=event=>craft(event,result,ingredients);
        choices.append(b);
      }
    }

    // Spend staged items first. A drag reservation still counts against its inventory slot.
    function resolveIngredients(inv,ingredients,useGrid,smelt) {
      const indices=[];
      const needed=new Map(ingredients);
      let fuel;
      if (useGrid) for (const [k,cell] of grid.entries()) {
        if (cell==null) continue;
        const reserved=Number.isInteger(cell), item=reserved?inv[cell]:cell;
        if (smelt && k===1) {
          if (!getItemDef(item.id).fuelTime) return null;
          fuel=item;
        } else {
          if (!needed.get(item.id)) return null;
          needed.set(item.id,needed.get(item.id)-1);
        }
        if (reserved) indices.push(cell);
      }
      const available=i=>inv[i].count-indices.filter(index=>index===i).length;
      for (const [id,n] of needed) {
        let left=n;
        for (let i=0;i<inv.length && left;i++) {
          if (inv[i]?.id!==id) continue;
          const take=Math.min(left,available(i));
          indices.push(...Array(take).fill(i));
          left-=take;
        }
        if (left) return null;
      }
      if (smelt && !fuel) {
        const index=inv.findIndex((s,i)=>s && getItemDef(s.id).fuelTime>0 && available(i)>0);
        if (index<0) return null;
        indices.push(index);
        fuel=inv[index];
      }
      return {indices,fuel};
    }

    const craftHint='Click the output to collect it. Shift-click to make up to a stack.';
    const book=byId('recipe-book'), search=byId('recipe-search'), filter=byId('recipe-filter');
    const craftTab=byId('recipe-tab-craft'), bookTab=byId('recipe-tab-book');
    function showBook(open) {
      if (!book) return;
      book.hidden=!open;
      byId('choices').hidden=open;
      craftTab?.setAttribute('aria-pressed',String(!open));
      bookTab?.setAttribute('aria-pressed',String(open));
      if (open) renderBook(state.inventory,station);
      if (!cursorStack) byId('craft-note').textContent=open
        ? 'Click a ready recipe to make it. Shift-click to make up to a stack.'
        : craftHint;
    }
    if (craftTab) craftTab.onclick=()=>showBook(false);
    if (bookTab) bookTab.onclick=()=>showBook(true);
    if (search) search.oninput=()=>renderBook(state.inventory,station);
    if (filter) filter.onchange=()=>renderBook(state.inventory,station);

    function renderBook(inv,station) {
      const list=byId('recipe-list');
      if (!list || !book || book.hidden) return;
      const query=search?.value?.trim().toLowerCase() || '';
      const category=filter?.value || 'All';
      const smelting=Object.entries(game.SMELTING_RECIPES).map(([id,output])=>({
        type:'smelt',ingredients:new Map([[Number(id),1]]),result:createStack(output)
      }));
      list.textContent='';
      for (const recipe of [...game.RECIPES,...smelting]) {
        const {result,ingredients,pattern}=recipe, def=getItemDef(result.id);
        const smelt=recipe.type==='smelt';
        const group=smelt?'Smelting':def.tool?'Tools':def.armor?'Armor':def.isBlock?'Blocks':'Materials';
        if (category!=='All' && category!==group) continue;
        const useGrid=smelt && station===I.FURNACE;
        const plan=resolveIngredients(inv,ingredients,useGrid,smelt);
        const fuel=plan?.fuel ? getItemDef(plan.fuel.id).name : 'fuel';
        const needs=Array.from(ingredients,([id,n])=>`${n} × ${getItemDef(id).name}`).join(', ')+(smelt?`, 1 × ${fuel}`:'');
        if (!`${def.name} ${needs}`.toLowerCase().includes(query)) continue;
        const large=pattern && (pattern.length>2 || pattern[0].length>2);
        const fits=smelt ? station===I.FURNACE : station!==I.FURNACE && (!large || station===I.CRAFTING_TABLE);
        const where=smelt?'Furnace':large?'3×3 Crafting Table':'2×2 Inventory';
        const b=document.createElement('button'), icon=document.createElement('canvas');
        icon.width=icon.height=32;
        renderer.icon(icon,result.id);
        b.className='secondary recipe';
        b.dataset.focusKey=`book-${recipe.type}-${result.id}`;
        const label=document.createElement('span'), detail=document.createElement('small');
        label.textContent=`${result.count} × ${def.name}`;
        detail.textContent=`${needs} · ${fits?'Fits':'Requires'} ${where}`;
        label.append(detail);
        b.append(icon,label);
        if (plan) {
          const ready=document.createElement('strong');
          const room=fits && inventoryAfterCraft(result,plan.indices);
          ready.textContent=!fits ? 'Ingredients ready' : room ? 'Ready' : 'No space';
          ready.title=!fits ? `Use ${where}` : room ? 'Make this now' : 'Free an inventory slot first';
          if (!room) ready.className='pending';
          b.append(ready);
        }
        b.onclick=event=>{
          if (fits && plan) craft(event,result,ingredients,useGrid);
          else if (useGrid && grid.some(cell=>cell!=null) && resolveIngredients(inv,ingredients,false,true))
            byId('craft-note').textContent='Clear the furnace slots to smelt this recipe.';
          else byId('craft-note').textContent=fits ? `Needs ${needs}` : `Use ${where} · ${needs}`;
        };
        list.append(b);
      }
      if (!list.children.length) list.textContent='No matching recipes.';
    }

    const hintKey='voxelcraft.hideHint.v1', hint=byId('keybind-hint');
    const hintButton=byId('toggle-hint');
    let collapsed=false;
    try { collapsed=window.localStorage?.getItem(hintKey)==='true'; } catch { /* session only */ }
    function paintHint() {
      if (hintButton) hintButton.textContent=collapsed?'Show hint':'Hide hint';
      if (!hint) return;
      hint.textContent=collapsed?'H Show controls':'F5/V Camera · E Craft · Q Drop · M Mute · H Hide';
      hint.setAttribute('aria-expanded',String(!collapsed));
    }
    function toggleHint() {
      collapsed=!collapsed;
      try { window.localStorage?.setItem(hintKey,String(collapsed)); } catch { /* session only */ }
      paintHint();
    }
    if (hint) hint.onclick=toggleHint;
    if (hintButton) hintButton.onclick=toggleHint;
    paintHint();
    const mute=byId('toggle-mute'), muted=byId('mute-status');
    function paintMute() {
      if (muted) muted.hidden=!audio.isMuted();
      if (mute) mute.textContent=audio.isMuted()?'Unmute':'Mute';
    }
    function toggleMute() {
      if (!audio.toggleMute()) audio.unlock();
      paintMute();
    }
    if (mute) mute.onclick=toggleMute;
    paintMute();

    let previous;
    function updateRuntime({mode,reason},storage) {
      const key=`${mode}:${reason}:${storage}`;
      if (previous===key) return;
      previous=key;
      const labels=[],tips=[];
      if (mode==='sync') {
        labels.push('Sync mesh');
        tips.push(`Web Worker unavailable (${reason}); using main-thread meshing.`);
      }
      if (storage==='Local') {
        labels.push('Local save');
        tips.push('SQLite unavailable; saving to localStorage in this browser.');
      } else if (storage==='Off') {
        labels.push('Unsaved session');
        tips.push('This browser can’t save your world. Choose Export save before you leave or reload.');
      }
      for (const el of [byId('runtime-status'),byId('menu-runtime')]) if (el) {
        el.hidden=!labels.length;
        el.title=tips.join(' ');
        el.textContent=labels.join(' · ');
      }
    }

    function closePicker() {
      releasePicker();
      onClose();
    }
    byId('close-picker').onclick=closePicker;
    for (let id = 1; id <= 9; id++) {
      const slot = document.createElement('button');
      slot.type='button';
      slot.onclick=()=>select(id);
      hotbar.append(slot);
      slots.push(slot);
    }

    function positionCursor(event) {
      if (event?.clientX==null || (event.clientX===0 && event.clientY===0)) return;
      cursorIcon.style.left=event.clientX+'px';
      cursorIcon.style.top=event.clientY+'px';
    }
    const debugEl=byId('debug-hud'), vitalsEl=byId('vitals'), weatherEl=byId('weather-status');
    const cooldownEl=byId('cooldown'), hitEl=byId('hit');
    const bossBarEl=byId('boss-bar'), bossHealthEl=byId('boss-health');
    let bossLabelEl=bossBarEl?.firstChild;
    let lastHp,lastDefense,lastHunger,lastAir,lastBubbles,lastFlash,lastWeather,lastDebug,lastBoss;
    let lastCreative,lastCooldown,lastHit,lastCamera,lastTime;
    let debugging=false, fps=0;
    function toggleDebug() {
      debugging=!debugging;
      debugEl.hidden=!debugging;
      if (debugging) updateDebug();
    }
    function updateDebug() {
      const [x,,z]=player.position;
      const facing=['North','East','South','West'][Math.round(player.yaw*2/Math.PI)&3];
      const mode=state.gameMode==='creative'?'Creative':'Survival';
      const motion=player.flying?' · Flying':player.sneaking?' · Sneaking':'';
      const text=[`XYZ: ${player.position.map(n=>n.toFixed(1)).join(', ')}`,
        `Dimension: ${game.dimensionNames[world.dimension]??'Overworld'}`,
        `Chunk: ${game.chunkCoord(x)}, ${game.chunkCoord(z)}`,`Biome: ${world.biomeAt(Math.floor(x),Math.floor(z))}`,
        `Mode: ${mode}${motion}`,`Facing: ${facing}`,`FPS: ${Math.round(fps)}`,`Entities: ${animals.entities.length}`].join('\n');
      if (text!==lastDebug) debugEl.textContent=lastDebug=text;
    }
    function updateHud({camera,weather,eyeLiquid,cooldown,dt}) {
      if (bossBarEl) {
        const dragon=animals?.entities.find(e=>e.species==='ender_dragon' && e.hp>0);
        if (lastBoss===undefined || Boolean(lastBoss)!==Boolean(dragon)) bossBarEl.hidden=!dragon;
        if (dragon) {
          if (lastBoss?.hp!==dragon.hp) bossHealthEl.value=dragon.hp;
          const label=dragon.healingCrystal?'Ender Dragon · Healing!':
            dragon.attackPhase==='breath'?'Ender Dragon · Dragon Breath!':
            dragon.attackPhase==='dive'?'Ender Dragon · Dive Attack!':'Ender Dragon';
          if (lastBoss?.label!==label) {
            bossBarEl.title=label;
            bossLabelEl??=bossBarEl.firstChild;
            if (bossLabelEl?.nodeType===3) bossLabelEl.nodeValue=label;
          }
          if (lastBoss?.hp!==dragon.hp || lastBoss?.label!==label) lastBoss={hp:dragon.hp,label};
        } else lastBoss=null;
      }
      if (dt>0) fps=fps ? fps*.9+.1/dt : 1/dt;
      if (debugging) updateDebug();
      const creative=player.gameMode==='creative';
      if (creative!==lastCreative) vitalsEl.hidden=lastCreative=creative;
      if (camera.mode!==lastCamera) {
        lastCamera=camera.mode;
        if (cameraModeEl) cameraModeEl.textContent=cameraLabels[lastCamera];
        else cameraStatus.textContent=cameraLabels[lastCamera]+' · F5/V';
      }
      const time=weather.getTimeLabel();
      if (timeStatus && time!==lastTime) {
        lastTime=time;
        timeStatus.textContent=time+' · N';
      }
      if (player.hp!==lastHp) setHealth(lastHp=player.hp);
      const defense=game.getArmorDefense(state.armor);
      if (defense!==lastDefense) {
        if (lastDefense===undefined || !!defense!==!!lastDefense) armorMeter.hidden=!defense;
        setArmor(lastDefense=defense);
      }
      if (player.hunger.hunger!==lastHunger) setHunger(lastHunger=player.hunger.hunger);
      if (weather.type!==lastWeather) {
        lastWeather=weather.type;
        weatherEl.textContent=lastWeather+' · T';
      }
      const progress=player.attackCooldown ? 1-player.attackCooldown/cooldown : null;
      if (progress!==lastCooldown) {
        if (lastCooldown===undefined || (lastCooldown===null)!==(progress===null)) cooldownEl.hidden=progress===null;
        cooldownEl.value=progress??1;
        lastCooldown=progress;
      }
      const hideHit=!player.swingTimer;
      if (hideHit!==lastHit) hitEl.hidden=lastHit=hideHit;
      const air=Math.round(player.air*10)/10, count=eyeLiquid===WATER?Math.ceil(player.air):0;
      if (air!==lastAir) bubbles.setAttribute('aria-valuenow',String(lastAir=air));
      if (count!==lastBubbles) bubbles.textContent='◉'.repeat(lastBubbles=count);
      if (player.flash!==lastFlash) flash.style.opacity=lastFlash=player.flash;
    }
    function setRenderer(next) {
      renderer=next;
      renderer.onAtlasUpdated=()=>{
        select(state.selected,false);
        if (picker.hidden) return;
        if (dragActive) pendingPickerRefresh=true;
        else renderPicker();
      };
    }
    function bind(session) {
      ({state,player,drops,handState,world,animals}=session);
      setRenderer(session.renderer);
    }
    return {bind,setRenderer,updateHud,updateRuntime,toggleDebug,toggleMute,toggleHint,select,changed,openPicker,closePicker,releasePicker,returnContents,
      paintSlot:paint,formatItemTooltip:describe,positionCursor,endDrag:()=>{rightDrag=null;}};
  }
  window.VoxelCraft.createHudController=createHudController;
})();
