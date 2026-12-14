(() => {
 const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const button=(text,action,cls='native-action')=>{const e=make('button',cls,text);e.type='button';e.addEventListener('click',action);return e;};
 const labels={TacticalVest:'Tactical rig',Backpack:'Backpack',SecuredContainer:'Pouch',Pockets:'Pockets'};
 window.createNativeInventory=({equipment,slotGrid,poolPanel,catalog,draft,itemMap,rootId,picture,changed,feedback,scheduleIcons})=>{
  const R=window.InventoryRules,data=structuredClone(catalog.inventory),shell=make('div','native-equipment-sheet'),storage=make('div','native-storage-panel');
  const storageCards=new Map(),sheets=new Map();let cursor=null,moving=null,disposed=false;
  for(const item of itemMap.values())if(item.cloneFrom&&data.items[item.cloneFrom]){data.items[item.id]={...data.items[item.cloneFrom],id:item.id,width:item.overrides?.Width || data.items[item.cloneFrom].width,height:item.overrides?.Height || data.items[item.cloneFrom].height,stackMax:item.overrides?.StackMaxSize || data.items[item.cloneFrom].stackMax};data.parents[item.id]=item.cloneFrom;if(data.containers[item.cloneFrom])data.containers[item.id]={...data.containers[item.cloneFrom],id:item.id,grids:data.containers[item.cloneFrom].grids.map(g=>({...g,...item.gridSizes?.[g.name]}))};}
  const tools=make('div','native-grid-tools');const selected=make('span','','Select an item to pack');
  const rotate=button('Rotate · R',()=>{if(cursor){cursor.rotated=!cursor.rotated;renderTools();}},'native-action');rotate.id='inventory-rotate';
  const countLabel=make('label','','Quantity');const count=make('input','workspace-input');count.id='inventory-stack-count';count.type='number';count.min='1';count.value='1';count.setAttribute('aria-label','Inventory item quantity');count.addEventListener('input',()=>{if(cursor)cursor.count=Number(count.value);});countLabel.append(count);tools.append(selected,rotate,countLabel);
  const hint=make('p','native-storage-hint','Click a cell or drag an item into a grid. Packing fixes this container and its contents. Unconfigured grids use generated loot. Right-click packed items to remove them.');
  storage.append(tools,hint);
  for(const slot of ['TacticalVest','Pockets','Backpack','SecuredContainer']){
   const section=make('section',`native-storage-section native-storage-${slot}`);section.dataset.storageSlot=slot;
   const heading=make('div','native-storage-heading');heading.append(make('span','',labels[slot]),make('span','native-storage-capacity',''));
   const row=make('div','native-container-row'),card=make('div','native-storage-card'),grids=make('div','native-container-grids');grids.dataset.containerSlot=slot;
   row.append(card,grids);section.append(heading);let pocketSelect;
   if(slot==='Pockets'){pocketSelect=make('select','workspace-input native-pocket-select');pocketSelect.id='native-pocket-layout';pocketSelect.setAttribute('aria-label','Pocket layout');for(const container of Object.values(data.containers).filter(c=>R.accepts(data,{filters:data.equipment.Pockets || []},c.id)).sort((a,b)=>a.name.localeCompare(b.name))){const option=make('option','',container.name);option.value=container.id;pocketSelect.append(option);}pocketSelect.addEventListener('change',()=>{moving=null;save(slot,{containerId:pocketSelect.value,items:[]});feedback('Pocket layout fixed. Configure its grid and special-slot contents for this NPC.');changed();render();});section.append(pocketSelect);}
   section.append(row);storage.append(section);storageCards.set(slot,card);sheets.set(slot,{section,grids,heading,pocketSelect});
  }
  shell.append(slotGrid,storage);equipment.insertBefore(shell,poolPanel);
  const dogtag=make('div','native-dogtag');dogtag.innerHTML='<span>DOGTAG</span><svg viewBox="0 0 32 40" aria-hidden="true"><path d="M9 3h14l5 6v23l-5 5H9l-5-5V9z"/><circle cx="16" cy="9" r="2"/><path d="M10 19h12M10 24h12M10 29h8"/></svg>';
  dogtag.append(make('small','',/usec|bear/i.test(draft.baseRole)?draft.baseRole.toUpperCase():'NPC'));slotGrid.append(dogtag);
  function contents(slot){const id=rootId(slot);return draft.inventoryContents?.[slot] || {containerId:id,items:[]};}
  function save(slot,content){draft.inventoryContents ||= {};draft.inventoryContents[slot]=content;delete draft.equipment[slot];}
  function setCursor(item){if(!item||!data.items[item.id])return;if(cursor?.tpl!==item.id)cursor={tpl:item.id,count:1,rotated:false};moving=null;renderTools();}
  function renderTools(){selected.textContent=cursor?`${itemMap.get(cursor.tpl)?.shortName || itemMap.get(cursor.tpl)?.name || cursor.tpl}${cursor.rotated?' · rotated':''}`:'Select an item to pack';rotate.disabled=!cursor;rotate.setAttribute('aria-pressed',String(!!cursor?.rotated));count.disabled=!cursor;count.max=String(data.items[cursor?.tpl]?.stackMax || 1);count.value=String(cursor?.count || 1);}
  function candidate(grid,x,y){return {id:moving?.entry.id || [...crypto.getRandomValues(new Uint8Array(12))].map(n=>n.toString(16).padStart(2,'0')).join(''),...cursor,grid:grid.name,x,y};}
  function place(slot,grid,x,y){
   if(!cursor){feedback('Choose an item in the browser before packing it.');return;}
   const content=structuredClone(contents(slot)),entry=candidate(grid,x,y);
   if(moving?.slot===slot)content.items=content.items.filter(i=>i.id!==moving.entry.id);
   const target=content.items.find(i=>{const s=R.size(data,i);return i.grid===grid.name&&x>=i.x&&y>=i.y&&x<i.x+s.w&&y<i.y+s.h;});
   if(target?.tpl===entry.tpl&&target.count+entry.count<=data.items[entry.tpl].stackMax){target.count+=entry.count;if(moving&&moving.slot!==slot){const old=structuredClone(contents(moving.slot));old.items=old.items.filter(i=>i.id!==moving.entry.id);save(moving.slot,old);}if(moving)cursor=null;moving=null;save(slot,content);feedback(`Stack increased to ${target.count}.`);changed();render();return;}
   const errors=R.errors(data,slot,{...content,items:[...content.items,entry]});if(errors.length){feedback(errors[0]);return;}
   if(moving&&moving.slot!==slot){const old=structuredClone(contents(moving.slot));old.items=old.items.filter(i=>i.id!==moving.entry.id);save(moving.slot,old);}
   content.items.push(entry);save(slot,content);if(moving)cursor=null;moving=null;feedback(`Packed into ${labels[slot]}. This container is fixed for the saved NPC.`);changed();render();
  }
  function render(){
   if(disposed)return;
   for(const [slot,view]of sheets){
    view.grids.replaceChildren();const id=rootId(slot),container=data.containers[id];
    view.section.dataset.equipped=String(!!id);view.section.dataset.containerId=id || '';
    if(view.pocketSelect)view.pocketSelect.value=id || '';
    const total=container?.grids.filter(g=>g.kind!=='slot').reduce((n,g)=>n+g.width*g.height,0) || 0;view.heading.lastChild.textContent=container?`${total} cells · ${draft.inventoryContents?.[slot]?'CUSTOM':'GENERATED'}`:'No container';
    if(!container){view.grids.append(make('p','native-no-container',id?'This item has no storage grid.':'Equip a container to show its grid.'));continue;}
    const content=contents(slot),largest=Math.max(4,...container.grids.map(g=>g.width));view.grids.style.setProperty('--largest-grid',largest);
    const regular=container.grids.filter(g=>g.kind!=='slot'),nativeLayout=regular.length>1&&regular.every(g=>Number.isFinite(g.x)&&Number.isFinite(g.y));
    let layout=null;if(nativeLayout){layout=make('div','native-grid-layout');const width=Math.max(...regular.map(g=>g.x+g.width)),height=Math.max(...regular.map(g=>g.y+g.height));view.grids.style.setProperty('--largest-grid',width);layout.style.width=`calc(${width} * var(--cell) + 2px)`;layout.style.height=`calc(${height} * var(--cell) + 2px)`;view.grids.append(layout);}
    let specialHeading=false;for(const grid of container.grids){
     if(grid.kind==='slot'&&!specialHeading){view.grids.append(make('div','native-special-heading','Special slots'));specialHeading=true;}
     const board=make('div','native-inventory-grid');board.dataset.gridName=grid.name;board.dataset.gridSlot=slot;board.style.setProperty('--grid-cols',grid.width);board.style.setProperty('--grid-rows',grid.height);board.setAttribute('aria-label',`${labels[slot]} ${grid.name}: ${grid.width} by ${grid.height}`);
     if(grid.kind==='slot')board.classList.add('native-special-grid');
     for(let y=0;y<grid.height;y++)for(let x=0;x<grid.width;x++){
      const cell=button('',()=>place(slot,grid,x,y),'native-grid-cell');cell.dataset.x=x;cell.dataset.y=y;cell.setAttribute('aria-label',`${labels[slot]} cell ${x+1}, ${y+1}`);
      cell.addEventListener('dragover',e=>{e.preventDefault();cell.classList.toggle('valid-drop',!!cursor&&R.canPlace(data,slot,{...content,items:content.items.filter(i=>i.id!==moving?.entry.id)},candidate(grid,x,y)));});
      cell.addEventListener('dragleave',()=>cell.classList.remove('valid-drop'));cell.addEventListener('drop',e=>{e.preventDefault();const id=e.dataTransfer.getData('text/plain');if(!cursor&&itemMap.has(id))setCursor(itemMap.get(id));place(slot,grid,x,y);});board.append(cell);
     }
     for(const entry of content.items.filter(i=>i.grid===grid.name)){
      const item=itemMap.get(entry.tpl),size=grid.kind==='slot'?{w:1,h:1}:R.size(data,entry),packed=button('',()=>{setCursor(item);cursor.count=entry.count;cursor.rotated=entry.rotated;moving={slot,entry};packed.classList.add('is-picked-up');renderTools();},'native-packed-item');
      packed.dataset.inventoryEntry=entry.id;packed.draggable=true;packed.style.left=`calc(${entry.x} * var(--cell))`;packed.style.top=`calc(${entry.y} * var(--cell))`;packed.style.width=`calc(${size.w} * var(--cell))`;packed.style.height=`calc(${size.h} * var(--cell))`;
      packed.classList.toggle('is-rotated',entry.rotated);packed.style.setProperty('--packed-w',size.w);packed.style.setProperty('--packed-h',size.h);
      packed.append(picture(item,'native-packed-picture'),make('span','native-packed-name',item?.shortName || item?.name || entry.tpl),make('small','native-packed-count',String(entry.count)));packed.title=`${item?.name || entry.tpl} · ${entry.count} · Right-click to remove`;
      packed.addEventListener('contextmenu',e=>{e.preventDefault();if(moving?.entry.id===entry.id){moving=null;cursor=null;}const updated=structuredClone(contents(slot));updated.items=updated.items.filter(i=>i.id!==entry.id);save(slot,updated);changed();render();});
      packed.addEventListener('dragover',e=>e.preventDefault());packed.addEventListener('drop',e=>{e.preventDefault();place(slot,grid,entry.x,entry.y);});
      packed.addEventListener('dragstart',e=>{setCursor(item);cursor.count=entry.count;cursor.rotated=entry.rotated;moving={slot,entry};renderTools();e.dataTransfer.setData('text/plain',entry.tpl);e.dataTransfer.effectAllowed='move';});
      packed.addEventListener('dragend',()=>{moving=null;});board.append(packed);
     }
     if(layout&&grid.kind!=='slot'){board.style.left=`calc(${grid.x} * var(--cell))`;board.style.top=`calc(${grid.y} * var(--cell))`;layout.append(board);}else view.grids.append(board);
    }
    if(draft.inventoryContents?.[slot]){const actions=make('div','native-content-actions');actions.append(button('Empty container',()=>{moving=null;save(slot,{containerId:id,items:[]});changed();render();}),button('Use generated contents',()=>{delete draft.inventoryContents[slot];if(catalog.equipment[slot]?.includes(itemMap.get(id)?.cloneFrom || id))draft.equipment[slot]=[id];moving=null;changed();render();}));view.grids.append(actions);}
   }
   renderTools();scheduleIcons();
  }
  function keydown(e){if(e.key.toLowerCase()==='r'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.matches('input,textarea,select')&&equipment.offsetHeight){if(cursor){e.preventDefault();cursor.rotated=!cursor.rotated;renderTools();}}}
  document.addEventListener('keydown',keydown);
  return {setCursor,render,placeSlot:(slot,card)=>{if(storageCards.has(slot)){storageCards.get(slot).replaceChildren(card);return;}slotGrid.append(card);},dispose:()=>{disposed=true;document.removeEventListener('keydown',keydown);}};
 };
})();
