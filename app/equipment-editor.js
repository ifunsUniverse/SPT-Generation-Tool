(() => {
  const make = (tag, cls, text) => { const e=document.createElement(tag); if(cls)e.className=cls; if(text!==undefined)e.textContent=text; return e; };
  const button = (text, action, cls='equipment-action') => {const b=make('button',cls,text);b.type='button';b.addEventListener('click',action);return b;};
  const slotNames = { Earpiece:'Earpiece',Headwear:'Headwear',FaceCover:'Face cover',ArmBand:'Armband',ArmorVest:'Body armor',Eyewear:'Eyewear',FirstPrimaryWeapon:'On sling',Holster:'Holster',SecondPrimaryWeapon:'On back',Scabbard:'Scabbard',TacticalVest:'Tactical rig',Backpack:'Backpack',SecuredContainer:'Secure container' };
  const iconMemo = new Map();
  const categoryOrder=['weapons','magazines','ammo','medical','mods','equipment','armor','headsets','rigs','backpacks','food','containers','valuables','barter','keys','keycards','quest','special'];
  const categoryPaths={
    all:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    weapons:'M3 12h4l4-3h9v3h-6l-2 4h-3l1-4H7l-4 4z',
    magazines:'M8 4h8v5c0 5-3 9-8 12l-3-4c3-2 5-5 5-8z',
    ammo:'M6 20v-8l3-5 3 5v8z M14 16V7l3-5 3 5v9z',
    medical:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
    mods:'M4 20l7-7 M11 13a5 5 0 0 1 5-7l-2 3 2 2 3-2a5 5 0 0 1-7 5 M4 4l16 16 M4 4v4h4',
    equipment:'M4 14v-2a8 8 0 0 1 16 0v2H4z M12 14v4h5',
    armor:'M12 3l7 3v5c0 4-3 8-7 10-4-2-7-6-7-10V6z',
    headsets:'M4 13V9a8 8 0 0 1 16 0v4 M4 19h4v-8H4z M16 19h4v-8h-4z',
    rigs:'M4 7l4-4 4 4 4-4 4 4v13H4z M5 12h14 M9 13v6 M15 13v6',
    backpacks:'M8 6V4h8v2 M5 21V9l2-3h10l2 3v12z M8 14h8v4H8z',
    food:'M6 3v6m3-6v6m-5 0h7m-3 0v12m8-18v10h3m0-10v18',
    containers:'M3 7h18v14H3z M8 7V4h8v3 M3 12h18 M10 12v3h4v-3',
    valuables:'M3 9l4-5h10l4 5-9 12z M3 9h18 M8 9l4 12 4-12',
    barter:'M3 8h16l-4-4 M21 16H5l4 4',
    keys:'M10 12a4 4 0 1 1 3-3l8 8-3 3-2-2 1-1-2-2-1 1z',
    keycards:'M3 5h18v14H3z M3 9h18 M6 15h6',
    quest:'M5 3h10l4 4v14H5z M8 11h8 M8 15h8 M8 18h4',
    special:'M12 3v18 M3 12h18 M6 6l12 12 M18 6 6 18'
  };
  function categoryIcon(id){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(ns,'path');path.setAttribute('d',categoryPaths[id]||categoryPaths.all);svg.append(path);return svg;
  }
  window.mountEquipmentEditor = ({parent,catalog,items,draft,changed,preview}) => {
    const byId = new Map(catalog.items.map(i=>[i.id,i]));
    const allItems = items.map(i=>{
      const entry={...byId.get(i.cloneFrom || i.id),...i};
      entry.width=Math.max(1,Math.trunc(Number(i.overrides?.Width ?? entry.width)||1));
      entry.height=Math.max(1,Math.trunc(Number(i.overrides?.Height ?? entry.height)||1));
      entry.searchText=`${entry.name} ${entry.shortName || ''} ${entry.id} ${entry.cloneFrom || ''}`.toLowerCase();
      return entry;
    }).sort((a,b)=>a.name.localeCompare(b.name));
    const itemMap = new Map(allItems.map(i=>[i.id,i]));
    if(draft._equipmentRows) {draft.equipment={};for(const row of draft._equipmentRows)if(row.itemId){draft.equipment[row.slot] ||= [];draft.equipment[row.slot].push(row.itemId);}delete draft._equipmentRows;}
    draft.equipment ||= {};
    const inherited = Object.fromEntries((catalog.bots.find(b=>b.id===draft.baseRole)?.equipment || []).map(i=>[i.slot,i.id]));
    let activeSlot='Headwear',activeCategory='',selectedItem=null,disposed=false,shown=0,matches=[],iconTimer;
    const compatible = (item,slot=activeSlot) => !!item && (catalog.equipment[slot] || []).includes(item.cloneFrom || item.id);
    const rootId=slot=>draft.inventoryContents?.[slot]?.containerId || (draft.equipment[slot]?draft.equipment[slot][0]:inherited[slot]);
    const resolvedEquipment = () => ({...Object.fromEntries(Object.entries(draft.equipment).map(([slot,pool])=>[slot,[...pool]])),...Object.fromEntries(Object.entries(draft.inventoryContents || {}).filter(([slot])=>['TacticalVest','Backpack'].includes(slot)).map(([slot,content])=>[slot,[content.containerId]]))});
    const layout=make('div','equipment-layout');layout.id='equipment-layout';
    const equipment=make('section','equipment-loadout');equipment.setAttribute('aria-label','NPC equipped inventory');
    const leftHead=make('div','equipment-panel-heading');leftHead.append(make('span','eyebrow','01 / LOADOUT'),make('h3','','Equipped inventory'));
    const slotGrid=make('div','equipment-slot-grid');slotGrid.id='equipment-slots';
    const silhouette=make('div','equipment-body-outline');silhouette.setAttribute('aria-hidden','true');
    silhouette.innerHTML='<svg viewBox="0 0 180 400" fill="currentColor"><ellipse cx="90" cy="31" rx="19" ry="24"/><path d="M75 54h30l24 12 19 83-15 5-18-63 5 118-12 90-1 72H87l-3-82-6 82H57l4-73-5-89 6-117-18 62-15-5 22-83z"/></svg>';
    slotGrid.append(silhouette);
    const poolPanel=make('div','equipment-pool-panel');poolPanel.id='equipment-pool-panel';
    const instructions=make('p','equipment-instructions','Select a slot, then browse compatible equipment. Double-click or drag to equip. Right-click a slot for Inspect or Discard.');
    const slotOptions=make('details','equipment-slot-options');slotOptions.append(make('summary','','Slot options'),poolPanel);
    equipment.append(leftHead,slotGrid,slotOptions,instructions);
    const browser=make('section','equipment-browser');browser.setAttribute('aria-label','Tarkov item browser');
    const middleHead=make('div','equipment-panel-heading');const count=make('span','equipment-catalog-count');count.id='equipment-item-count';middleHead.append(make('span','eyebrow','02 / ARMORY'),make('h3','','Item browser'),count);
    const search=make('input','workspace-input');search.type='search';search.id='equipment-search';search.placeholder='Search name, short name, or item ID';search.setAttribute('aria-label','Search inventory items');
    const controls=make('div','equipment-browser-controls');
    const rail=make('nav','equipment-category-rail');rail.setAttribute('aria-label','Stash categories');
    const groups=new Map((catalog.browserCategories||[]).map(row=>[row.id,row.name]));
    const stashLabel=make('span','equipment-stash-category','All categories');
    const stashCount=make('span','equipment-stash-count');stashCount.setAttribute('role','status');
    const stashContext=make('div','equipment-stash-context');stashContext.append(stashLabel,stashCount);
    for(const [id,label] of [['','All categories'],...categoryOrder.filter(key=>groups.has(key)).map(key=>[key,groups.get(key)])]){
      const tab=button('',()=>setCategory(id),'equipment-category-button');
      tab.dataset.category=id;tab.title=label;tab.setAttribute('aria-label',label);tab.setAttribute('aria-pressed',String(id===''));
      tab.append(categoryIcon(id));rail.append(tab);
    }
    function setCategory(id, refresh=true){
      activeCategory=id;stashLabel.textContent=groups.get(id)||'All categories';
      for(const b of rail.children)b.setAttribute('aria-pressed',String(b.dataset.category===id));
      if(refresh)renderBrowser();
    }
    const filter=make('div','equipment-filter-pills');const allButton=button('All items',()=>setFilter(false),'equipment-filter');const fitsButton=button('Fits headwear',()=>setFilter(true),'equipment-filter');allButton.setAttribute('aria-pressed','true');fitsButton.setAttribute('aria-pressed','false');filter.append(allButton,fitsButton);controls.append(filter,stashContext);
    const scroll=make('div','equipment-item-scroll');scroll.id='equipment-item-scroll';scroll.setAttribute('aria-label','Scrollable item inventory');scroll.tabIndex=0;
    const grid=make('div','equipment-item-grid');grid.id='equipment-item-grid';scroll.append(grid);
    const more=button('Load more items',()=>appendItems(),'equipment-load-more');scroll.append(more);
    const stash=make('div','equipment-categorized-stash');stash.append(rail,scroll);
    const resize=new ResizeObserver(()=>{const width=grid.clientWidth;if(width<1)return;const cols=Math.max(1,Math.floor(width/55));grid.style.setProperty('--stash-columns',cols);grid.style.setProperty('--stash-cell',(width/cols)+'px');});resize.observe(grid);
    const inspector=make('div','equipment-inspector');inspector.id='equipment-inspector';
    const feedback=make('p','equipment-feedback');feedback.id='equipment-feedback';feedback.setAttribute('role','status');
    const modes=make('div','equipment-browser-tabs');modes.setAttribute('role','tablist');modes.setAttribute('aria-label','Equipment browser mode');
    const inventoryTab=button('Inventory',()=>showMode('inventory'),'equipment-browser-tab');inventoryTab.id='equipment-inventory-tab';
    const gunTab=button('Gun builder',()=>showMode('guns'),'equipment-browser-tab');gunTab.id='equipment-gun-tab';
    for(const b of [inventoryTab,gunTab])b.setAttribute('role','tab');modes.append(inventoryTab,gunTab);
    const gunPane=make('div','gun-builder');gunPane.id='gun-builder';gunPane.hidden=true;
    browser.append(middleHead,modes,search,controls,stash,inspector,feedback,gunPane);const weaponPanel=make('section','weapon-build-preview');weaponPanel.id='weapon-build-preview';weaponPanel.setAttribute('aria-label','Live weapon build preview');weaponPanel.hidden=true;layout.append(equipment,weaponPanel,browser);parent.append(layout);
    const weaponPreview=window.mountWeaponBuildPreview(weaponPanel);
    const nativeInventory=window.createNativeInventory({equipment,slotGrid,poolPanel:slotOptions,catalog,draft,itemMap,rootId,picture,changed:notify,feedback:text=>feedback.textContent=text,scheduleIcons});
    function showMode(mode){
      const guns=mode==='guns',focusedTab=modes.contains(document.activeElement)?document.activeElement:null;
      equipment.hidden=guns;weaponPanel.hidden=!guns;weaponPreview.setVisible(guns);
      layout.classList.toggle('is-gun-building',guns);layout.classList.toggle('visual-weapon-workbench',guns);
      if(guns&&modes.parentNode!==layout)layout.insertBefore(modes,weaponPanel);
      else if(!guns&&modes.parentNode!==browser)browser.insertBefore(modes,search);
      for(const e of [search,controls,stash,inspector,feedback,count])e.hidden=guns;
      gunPane.hidden=!guns;inventoryTab.setAttribute('aria-selected',String(!guns));gunTab.setAttribute('aria-selected',String(guns));
      middleHead.querySelector('h3').textContent=guns?'Gun builder':'Item browser';
      focusedTab?.focus({preventScroll:true});
      if(guns)gunBuilder.open();else scheduleIcons();
    }
    const gunBuilder=window.mountGunBuilder({parent:gunPane,draft,changed,picture,scheduleIcons,onPreview:build=>weaponPreview.setBuild(build),onMap:slots=>weaponPreview.setSlots?.(slots),onEquip:slot=>{preview(resolvedEquipment(),draft.weaponBuilds||{});activeSlot=slot;renderSlots();renderPool();renderInspector();}});
    showMode(draft._equipmentMode || 'inventory');
    for(const [b,mode]of [[inventoryTab,'inventory'],[gunTab,'guns']])b.addEventListener('click',()=>draft._equipmentMode=mode);
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))appendItems();},{root:scroll,rootMargin:'180px'});observer.observe(more);
    scroll.addEventListener('scroll',scheduleIcons,{passive:true});
    function setFilter(fits){allButton.setAttribute('aria-pressed',String(!fits));fitsButton.setAttribute('aria-pressed',String(fits));renderBrowser();}
    function picture(item,cls='equipment-item-picture') {
      const frame=make('div',cls);frame.dataset.iconId=item?.cloneFrom || item?.id || '';frame.setAttribute('aria-hidden','true');
      if(item){const label=make('span','equipment-icon-placeholder',item.shortName || item.name);frame.append(label);applyIcon(frame,iconMemo.get(frame.dataset.iconId));}return frame;
    }
    function applyIcon(frame,icon){if(!icon?.dataUrl || frame.dataset.iconSource)return;const img=make('img');img.alt='';img.src=icon.dataUrl;frame.replaceChildren(img);frame.dataset.iconSource=icon.source;if(icon.source==='category'){frame.classList.add('category-image');frame.title='No item image is available locally or from the online image catalog. Showing its category icon.';frame.append(make('span','category-image-label','CATEGORY'));}else if(icon.source==='tarkov-dev')frame.title='Item image from Tarkov.dev · cached locally for offline use';}
    async function hydrateIcons(){
      if(disposed)return;const visible=[...layout.querySelectorAll('[data-icon-id]')].filter(e=>{const r=e.getBoundingClientRect(),s=scroll.getBoundingClientRect();return !e.closest('.equipment-item-grid') || (r.bottom>s.top-100&&r.top<s.bottom+100);});
      const ids=[...new Set(visible.map(e=>e.dataset.iconId).filter(id=>id && !iconMemo.has(id)))].slice(0,60);
      if(ids.length)try{const result=await window.spt.getItemIcons(ids);if(disposed)return;if(result.ok)for(const icon of result.icons){if(iconMemo.size>=1000)iconMemo.delete(iconMemo.keys().next().value);iconMemo.set(icon.id,icon);}}catch{}
      if(disposed)return;for(const frame of visible)applyIcon(frame,iconMemo.get(frame.dataset.iconId));
      if(ids.length===60)scheduleIcons();
    }
    function scheduleIcons(){clearTimeout(iconTimer);iconTimer=setTimeout(hydrateIcons,35);}
    let contextMenu=null;
    function closeContext(){contextMenu?.remove();contextMenu=null;}
    function menu(event,item,slot){closeContext();const m=make('div','equipment-context-menu');m.setAttribute('role','menu');const inspect=button('Inspect',()=>{closeContext();void window.inspectEquipmentItem(item);}),discard=button('Discard',()=>{closeContext();activeSlot=slot;removeGear();},'discard');for(const b of [inspect,discard])b.setAttribute('role','menuitem');m.append(inspect,discard);document.body.append(m);m.style.left=Math.min(event.clientX,innerWidth-170)+'px';m.style.top=Math.min(event.clientY,innerHeight-100)+'px';contextMenu=m;inspect.focus();}
    const dismissContext=e=>{if(contextMenu&&!contextMenu.contains(e.target))closeContext();};const escapeContext=e=>{if(e.key==='Escape')closeContext();};document.addEventListener('pointerdown',dismissContext);document.addEventListener('keydown',escapeContext);
    function renderSlots(){
      layout.querySelectorAll('.equipment-slot').forEach(e=>e.remove());
      for(const [slot,label] of Object.entries(slotNames)){
        const build=draft.weaponBuilds?.[slot],pool=draft.equipment[slot],id=build?.baseId || rootId(slot),item=itemMap.get(id) || (catalog.inventory?.containers[id]?{name:catalog.inventory.containers[id].name,shortName:'NPC reserve'}:null),b=button('',()=>{activeSlot=slot;renderSlots();renderPool();fitsButton.textContent=`Fits ${label.toLowerCase()}`;setCategory('',false);setFilter(true);renderInspector();},`equipment-slot slot-${slot}`);
        b.dataset.slot=slot;b.setAttribute('aria-label',`${label}: ${item?.name || 'No item'}`);b.setAttribute('aria-pressed',String(slot===activeSlot));b.title=`${label}: ${item?.name || 'No item'}${draft.inventoryContents?.[slot]?' (fixed container)':pool ? ' (custom pool)' : ' (inherited)'}`;
        b.title+=' · Right-click for Inspect or Discard';
        if(!item?.id){const ghost=document.createElementNS('http://www.w3.org/2000/svg','svg');ghost.classList.add('native-slot-ghost');const use=document.createElementNS('http://www.w3.org/2000/svg','use');use.setAttribute('href',`assets/inventory-slots.svg#${slot}`);ghost.append(use);const art=picture(null,'equipment-slot-picture');art.append(ghost);b._emptyArt=art;}
        let art;
        if(build){
          art=make('div','equipment-slot-picture equipment-build-picture');art.setAttribute('aria-hidden','true');art.dataset.iconSource='weapon-build-pending';art.append(make('span','equipment-build-status','Rendering build...'));
          const buildKey=window.weaponBuildIconKey(build,catalog.installation.serverPath);art.dataset.buildKey=buildKey;
          void window.getWeaponBuildIcon(build,catalog.installation.serverPath).then(url=>{if(disposed||!art.isConnected)return;const img=make('img');img.alt='';img.src=url;art.replaceChildren(img);art.dataset.iconSource='weapon-build';}).catch(error=>{if(disposed||!art.isConnected)return;art.replaceChildren(make('span','equipment-build-status','Build image unavailable'));art.title=error.message;art.dataset.iconSource='weapon-build-error';});
        }else art=picture(item,'equipment-slot-picture');
        b.append(make('span','equipment-slot-label',label),art,make('span','equipment-slot-item',item?.shortName || item?.name || 'Empty'),make('span','equipment-slot-state',build?`BUILD · ${build.parts.length} PARTS`:pool?.length===0?'KEPT EMPTY':pool?`CUSTOM${pool.length>1?` +${pool.length-1}`:''}`:'INHERITED'));
        if(b._emptyArt)b.querySelector('.equipment-slot-picture').replaceWith(b._emptyArt);
        if(draft.inventoryContents?.[slot])b.querySelector('.equipment-slot-state').textContent=`FIXED · ${draft.inventoryContents[slot].items.length} ITEMS`;
        if(item?.durabilityMax>0)b.append(make('span','equipment-slot-durability',`${item.durabilityMax}/${item.durabilityMax}`));
        b.addEventListener('contextmenu',event=>{event.preventDefault();if(item?.id)menu(event,build?{...item,weaponBuild:structuredClone(build)}:item,slot);});
        b.addEventListener('keydown',event=>{if(event.key==='Delete'){event.preventDefault();activeSlot=slot;removeGear();slotGrid.querySelector(`[data-slot="${slot}"]`)?.focus();}});
        b.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('text/plain')){e.preventDefault();e.dataTransfer.dropEffect='copy';b.classList.add('is-drop-target');}});b.addEventListener('dragleave',()=>b.classList.remove('is-drop-target'));
        b.addEventListener('drop',e=>{e.preventDefault();b.classList.remove('is-drop-target');activeSlot=slot;const item=itemMap.get(e.dataTransfer.getData('text/plain'));if(item)equip(item,false);});nativeInventory.placeSlot(slot,b);
      }
      nativeInventory.render();
      scheduleIcons();
    }
    function notify(){changed();preview(resolvedEquipment(),draft.weaponBuilds||{});renderSlots();renderPool();renderInspector();}
    function removeGear(){draft.equipment[activeSlot]=[];if(draft.weaponBuilds)delete draft.weaponBuilds[activeSlot];if(draft.inventoryContents)delete draft.inventoryContents[activeSlot];fitsButton.textContent=`Fits ${slotNames[activeSlot].toLowerCase()}`;if(fitsButton.getAttribute('aria-pressed')==='true')renderBrowser();feedback.textContent=`${slotNames[activeSlot]} cleared. The slot will stay empty when this NPC is generated.`;notify();}
    function equip(item,add){
      if(!compatible(item)){feedback.textContent=`${item.name} cannot be equipped in ${slotNames[activeSlot]}. Choose one of its compatible slots.`;renderSlots();renderPool();return;}
      if(draft.weaponBuilds)delete draft.weaponBuilds[activeSlot];
      if(draft.inventoryContents)delete draft.inventoryContents[activeSlot];
      if(add){const pool=draft.equipment[activeSlot] ||= [];if(!pool.includes(item.id))pool.push(item.id);}
      else draft.equipment[activeSlot]=[item.id];
      feedback.textContent=`${item.shortName || item.name} ${add?'added to the pool for':'equipped in'} ${slotNames[activeSlot]}.`;notify();
    }
    function renderPool(){
      poolPanel.replaceChildren();const heading=make('div','equipment-pool-heading');heading.append(make('strong','',slotNames[activeSlot]),button('Use base pool',()=>{delete draft.equipment[activeSlot];if(draft.weaponBuilds)delete draft.weaponBuilds[activeSlot];if(draft.inventoryContents)delete draft.inventoryContents[activeSlot];feedback.textContent=`${slotNames[activeSlot]} restored to the base NPC pool.`;notify();}));poolPanel.append(heading);
      const build=draft.weaponBuilds?.[activeSlot];if(build){poolPanel.append(make('p','',`Built weapon · ${build.parts.length} attachments · finalized`),button('Edit gun build',()=>{showMode('guns');gunBuilder.open(activeSlot);}));return;}
      if(draft.inventoryContents?.[activeSlot]){poolPanel.append(make('p','',`Fixed container · ${draft.inventoryContents[activeSlot].items.length} packed items. Its grid contents are saved with this NPC.`),button('Remove gear from slot',removeGear));return;}
      const pool=draft.equipment[activeSlot];
      if(pool?.length===0){poolPanel.append(make('p','','This slot is kept empty. Use base pool restores the original NPC equipment.'));return;}
      if(!pool)poolPanel.append(make('p','','Inherited from the source NPC. The slot image shows one representative item.'));
      else{poolPanel.append(make('p','','One item is chosen from this pool when the NPC is generated.'));for(const id of pool){const row=make('div','equipment-pool-item');row.append(make('span','',itemMap.get(id)?.shortName || itemMap.get(id)?.name || id),button('Remove',()=>{draft.equipment[activeSlot]=pool.filter(v=>v!==id);notify();}));poolPanel.append(row);}}
      if(!(catalog.equipment[activeSlot] || []).length)poolPanel.append(make('p','equipment-slot-unavailable','This slot has no supported equipment in the installed NPC pools.'));
      poolPanel.append(button('Remove gear from slot',removeGear));
    }
    function renderBrowser(){
      const term=search.value.trim().toLowerCase(),fits=fitsButton.getAttribute('aria-pressed')==='true';
      matches=allItems.filter(i=>(!activeCategory || i.browserCategories?.includes(activeCategory))&&(!fits || compatible(i))&&i.searchText.includes(term));
      stashCount.textContent=matches.length.toLocaleString()+(matches.length===1?' item':' items');
      count.textContent=`${matches.length.toLocaleString()} / ${allItems.length.toLocaleString()} items`;shown=0;scroll.scrollTop=0;grid.replaceChildren();appendItems();
      if(!matches.length)grid.append(make('p','equipment-empty','No items match these filters. Try another category, clear search, or switch to All items.'));
    }
    function appendItems(){
      if(disposed || shown>=matches.length){more.hidden=true;return;}const end=Math.min(shown+48,matches.length);
      for(const item of matches.slice(shown,end)){
        const tile=button('',()=>{selectedItem=item;nativeInventory.setCursor(item);renderInspector();markSelection();},'equipment-item-tile');tile.dataset.itemId=item.id;tile.dataset.tone=item.backgroundColor || 'default';tile.style.setProperty('--item-w',item.width);tile.style.setProperty('--item-h',item.height);
        tile.title=`${item.name}\n${item.id}\n${compatible(item)?`Double-click to equip in ${slotNames[activeSlot]}`:'Select to inspect compatible slots'}`;tile.setAttribute('aria-label',item.name);tile.setAttribute('aria-pressed',String(selectedItem?.id===item.id));tile.draggable=true;
        tile.append(make('span','equipment-tile-name',item.shortName || item.name),picture(item),make('span','equipment-item-size',`${item.width || 1}×${item.height || 1}`));
        tile.addEventListener('dblclick',()=>equip(item,false));tile.addEventListener('dragstart',e=>{selectedItem=item;nativeInventory.setCursor(item);e.dataTransfer.setData('text/plain',item.id);e.dataTransfer.effectAllowed='copy';renderInspector();});grid.append(tile);
      }
      shown=end;more.hidden=shown>=matches.length;more.textContent=`Show more · ${shown.toLocaleString()} / ${matches.length.toLocaleString()}`;scheduleIcons();
    }
    function markSelection(){for(const tile of grid.children)if(tile.dataset.itemId)tile.setAttribute('aria-pressed',String(tile.dataset.itemId===selectedItem?.id));}
    function renderInspector(){
      inspector.replaceChildren();if(!selectedItem){inspector.append(make('p','equipment-inspector-empty','Choose an item to inspect it, or drag it onto an equipment slot.'));return;}
      const item=selectedItem,title=make('div','equipment-inspector-title');title.append(picture(item,'equipment-inspector-picture'),make('strong','',item.name));inspector.append(title);
      const slots=Object.keys(slotNames).filter(slot=>compatible(item,slot));
      const destinations=make('div','equipment-destinations');for(const slot of slots)destinations.append(button(slotNames[slot],()=>{activeSlot=slot;renderSlots();renderPool();fitsButton.textContent=`Fits ${slotNames[slot].toLowerCase()}`;if(fitsButton.getAttribute('aria-pressed')==='true')renderBrowser();renderInspector();},slot===activeSlot?'equipment-destination active':'equipment-destination'));
      inspector.append(destinations);
      const actions=make('div','equipment-inspector-actions'),equipButton=button(`Equip · ${slotNames[activeSlot]}`,()=>equip(item,false),'primary-button');equipButton.id='equip-selected-item';equipButton.disabled=!compatible(item);
      const add=button('Add alternative',()=>equip(item,true));add.id='add-equipment-alternative';add.disabled=!compatible(item);actions.append(equipButton,add);inspector.append(actions);
      if(!slots.length)inspector.append(make('p','equipment-inspector-note','Inventory item. Select a container cell or drag this item into a storage grid.'));
      if(item.isWeapon)inspector.append(make('p','equipment-inspector-note','Stored as a bare weapon base. Use Gun builder for assembled equipped guns.'));
      const details=make('details','equipment-item-details');details.append(make('summary','','Item details'),make('p','',item.description || 'No description available.'),make('code','',item.id));inspector.append(details);scheduleIcons();
    }
    search.addEventListener('input',renderBrowser);
    renderSlots();renderPool();renderBrowser();renderInspector();
    return {layout,equipment:resolvedEquipment,dispose:()=>{disposed=true;closeContext();document.removeEventListener('pointerdown',dismissContext);document.removeEventListener('keydown',escapeContext);nativeInventory.dispose();gunBuilder.dispose();weaponPreview.dispose();observer.disconnect();resize.disconnect();clearTimeout(iconTimer);}};
  };
})();
