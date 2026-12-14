(() => {
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const action=(label,fn,cls='secondary-button')=>{const b=el('button',cls,label);b.type='button';b.addEventListener('click',fn);return b;};
 // Keep lightweight rendered icons across browser mounts; never reuse across SPT installations.
 // Representative native items for the unfiltered landing view. The full database stays one click away.
 const SPOTLIGHT=[
  ['backpacks',/tri.zip/i],['medical',/\bledx\b/i],['medical',/salewa/i],['keys',/factory (?:emergency|exit).*key|factory key/i],
  ['valuables',/bitcoin/i],['barter',/secure flash drive/i],['food',/water bottle|bottle of water/i],
  ['barter',/intelligence folder/i],['barter',/toolset/i],['medical',/\betg-c\b|etg-change/i],
  ['keycards',/access keycard/i],['containers',/document case/i],['medical',/ifak/i],
  ['backpacks',/day pack|berkut/i],['food',/\baquamari\b/i],['barter',/armor repair kit/i],['special',/rangefinder/i],
 ];
 const PREVIEW_LIMIT=96, PREVIEW_CHARS=24*1024*1024, PREVIEW_WORKERS=2;
 let thumbnailScope;
 const cacheGet=(cache,key)=>{const value=cache.get(key);if(value){cache.delete(key);cache.set(key,value);}return value;};
 const assetKey=item=>JSON.stringify(['catalog-pose-v1',item.cloneFrom,item.asset.sha256||item.asset.bundleKey,item.asset.prefab||'',item.asset.dependencies?.map(d=>[d.bundleKey,d.sha256])||[]]);
 const nativeKey=item=>item?.custom?JSON.stringify([item.id,item.revision??0,item.cloneFrom]):item?.id;
 function thumbnailsFor(installation){
  if(!thumbnailScope||thumbnailScope.installation!==installation)thumbnailScope={installation,native:new Map(),custom:new Map(),references:new Map(),inflight:new Map(),jobs:[],running:0,chars:0,tail:Promise.resolve(),studio:null,viewer:null};
  return thumbnailScope;
 }
 function rememberPreview(scope,key,icon){
  if(icon.dataUrl.length>PREVIEW_CHARS)return;
  const previous=scope.custom.get(key);if(previous)scope.chars-=previous.dataUrl.length;
  scope.custom.set(key,icon);scope.chars+=icon.dataUrl.length;
  while(scope.custom.size>PREVIEW_LIMIT||scope.chars>PREVIEW_CHARS){const oldest=scope.custom.keys().next().value;scope.chars-=scope.custom.get(oldest).dataUrl.length;scope.custom.delete(oldest);}
 }

 async function baseIcon(scope,id){
  if(!/^[a-f0-9]{24}$/.test(id||''))return null;
  const cached=cacheGet(scope.native,id);if(cached?.dataUrl&&cached.source!=='category')return cached.dataUrl;
  if(scope.references.has(id))return scope.references.get(id);
  // A missing/slow reference must not hold up rendering the saved model.
  let timer;
  const pending=Promise.race([
   window.spt.getItemIcons([id]).then(reply=>{
    const icon=reply?.icons?.find(entry=>entry.id===id);
    if(!icon?.dataUrl||icon.source==='category')return null;
    if(scope.native.size>=300)scope.native.delete(scope.native.keys().next().value);
    scope.native.set(id,icon);return icon.dataUrl;
   }).catch(()=>null),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1800);})
  ]).finally(()=>{clearTimeout(timer);scope.references.delete(id);});
  scope.references.set(id,pending);return pending;
 }
 function previewStudio(scope){
  if(scope.viewer)return scope.viewer;
  const studio=el('div','stash-custom-preview-studio');studio.setAttribute('aria-hidden','true');document.body.append(studio);scope.studio=studio;
  try{scope.viewer=window.createCharacterViewer(studio,{itemPreview:true});scope.viewer.setPlaying(false);return scope.viewer;}catch(error){scope.viewer?.dispose();studio.remove();scope.studio=null;scope.viewer=null;throw error;}
 }
 function pumpPreviewJobs(scope){
  while(scope.running<PREVIEW_WORKERS&&scope.jobs.length){
   const job=scope.jobs.shift();scope.running++;
   void (async()=>{
    if(scope!==thumbnailScope)throw Error('The selected SPT installation changed.');
    const [result,reference]=await Promise.all([window.spt.getItemBundle(job.item.asset),baseIcon(scope,job.item.cloneFrom)]);
    if(!result?.ok||!result.preview)throw Error(result?.message||'Custom model preview is unavailable.');
    // Overlap bundle reads, but let only one model use the snapshot canvas at a time.
    const drawing=scope.tail.then(async()=>{
     if(scope!==thumbnailScope)throw Error('The selected SPT installation changed.');
     const viewer=previewStudio(scope);await viewer.show(result.preview,job.key);viewer.standUpright();
     const {dataUrl,matched}=await viewer.snapshotCatalogIcon({reference,backpack:job.item.browserCategories?.includes('backpacks')});
     if(!dataUrl?.startsWith('data:image/png;base64,'))throw Error('The preview did not return an image.');
     const icon={dataUrl,source:'custom-model',matched,referenceTried:!!reference};rememberPreview(scope,job.key,icon);return icon;
    });
    scope.tail=drawing.catch(()=>{});return drawing;
   })().then(job.resolve,job.reject).finally(()=>{
    scope.inflight.delete(job.key);scope.running--;pumpPreviewJobs(scope);
    if(!scope.running&&!scope.jobs.length){
     try{scope.viewer?.dispose();}catch(error){console.warn('Custom item thumbnail cleanup failed:',error);}
     scope.studio?.remove();scope.viewer=null;scope.studio=null;
    }
   });
  }
 }
 function cachedPreview(scope,key,item){
  const cached=cacheGet(scope.custom,key);
  if(cached&&!cached.referenceTried&&scope.native.get(item.cloneFrom)?.dataUrl)return null;
  return cached;
 }
 function requestPreview(scope,key,item){
  const cached=cachedPreview(scope,key,item);if(cached)return Promise.resolve(cached);
  const pending=scope.inflight.get(key);if(pending)return pending;
  const work=new Promise((resolve,reject)=>scope.jobs.push({key,item,resolve,reject}));scope.inflight.set(key,work);pumpPreviewJobs(scope);return work;
 }
 window.mountItemCatalog=({parent,catalog,items=[],state,select,create,remove,installation=catalog})=>{
  const thumbnails=thumbnailsFor(installation),iconCache=thumbnails.native;
  let disposed=false,matches=[],shown=0,layout,frame=0,request=0,active=0,queue=[],previewActive=0;
  const inflight=new Set(),previewQueue=[];
  const native=catalog.browseItems||catalog.items,byId=new Map(native.map(i=>[i.id,i]));
  const saved=items.map(d=>{const base=byId.get(d.cloneFrom)||{};return{...base,...d,width:Math.max(1,(base.width||1)+(d.overrides?.Width??base.templateWidth??base.width??1)-(base.templateWidth||base.width||1)),height:Math.max(1,(base.height||1)+(d.overrides?.Height??base.templateHeight??base.height??1)-(base.templateHeight||base.height||1)),backgroundColor:d.overrides?.BackgroundColor||base.backgroundColor||'default',custom:true};});
  const savedById=new Map(saved.map(item=>[item.id,item]));
  const spotlight=[], spotlightIds=new Set();
  for(const [category,name] of SPOTLIGHT){
   const eligible=item=>item.cloneable!==false&&!spotlightIds.has(item.id);
   const item=native.find(i=>eligible(i)&&name.test(i.name+' '+(i.shortName||'')))
     ||native.find(i=>eligible(i)&&i.browserCategories?.includes(category)&&i.width*i.height<=20);
   if(item){spotlight.push(item);spotlightIds.add(item.id);}
  }
  const hasSpotlight=spotlight.length>0&&spotlight.length<native.length;
  const root=el('section','item-stash-browser');root.setAttribute('aria-label','Item inventory browser');
  const heading=el('div','item-stash-heading');const browserTitle=el('h2','','Item Workshop');browserTitle.tabIndex=-1;const browserIntro=el('div','item-workshop-intro');browserIntro.append(el('span','item-workshop-eyebrow','BLACKWOOD STUDIO / INVENTORY'),browserTitle,el('p','item-workshop-description','Browse SPT items or open one of your saved items.'));const tools=el('div','stash-toolbar'),statusMenu=el('details','stash-server-status'),statusToggle=el('summary','','Server status');statusToggle.id='item-server-status-toggle';statusMenu.append(statusToggle);
  const refresh=document.getElementById('refresh-workspace'),banner=document.getElementById('companion-banner');const refreshHome=document.createComment('refresh home'),bannerHome=document.createComment('status home');refresh.before(refreshHome);banner.before(bannerHome);const statusPanel=el('div','stash-status-panel');statusPanel.append(el('p','editor-hint',document.getElementById('workspace-description').textContent),banner,refresh);statusMenu.append(statusPanel);const organize=action('Organize saved item folders',async()=>{organize.disabled=true;organize.textContent='Organizing…';try{const result=await window.spt.organizeItemProjects();if(!result?.ok)throw Error(result?.message||'Could not organize saved items.');organizeNotice.textContent=`Organized ${result.folders} item folders and ${result.projects} texture projects in ${result.root}.${result.skipped?.length?' '+result.skipped.length+' project(s) could not be copied: '+result.skipped.join(' | '):''}`;}catch(error){organizeNotice.textContent=error.message;}finally{organize.disabled=false;organize.textContent='Organize saved item folders';organizeNotice.hidden=false;}},'secondary-button');organize.id='organize-saved-items';organize.hidden=true;tools.append(organize,statusMenu);heading.append(browserIntro,tools);
  const dismissStatus=event=>{if(!statusMenu.contains(event.target))statusMenu.open=false;};document.addEventListener('pointerdown',dismissStatus);statusMenu.addEventListener('keydown',event=>{if(event.key==='Escape'){statusMenu.open=false;statusToggle.focus();}});
  const statusWatch=new MutationObserver(()=>{const state=banner.dataset.state,needsAction=!document.getElementById('install-companion').hidden;statusMenu.dataset.state=state;statusToggle.textContent=needsAction?'Server setup':state==='pending'?'Restart needed':state==='error'?'Server error':'Server status';statusToggle.setAttribute('aria-label',statusToggle.textContent+'. '+document.getElementById('companion-title').textContent);if(state==='error'||state==='missing'||needsAction)statusMenu.open=true;});statusWatch.observe(banner,{attributes:true,childList:true,subtree:true,characterData:true});
  const tabs=el('div','item-catalog-tabs'),nativeTab=action('Item Catalog',()=>mode(false)),savedTab=action('My Items',()=>mode(true));nativeTab.id='item-native-tab';savedTab.id='item-saved-tab';tabs.append(nativeTab,savedTab);
  const search=el('input','workspace-input');search.id='item-catalog-search';search.type='search';search.placeholder='Search by item name or template ID...';search.value=state.query||'';search.setAttribute('aria-label','Search items by name or template ID');
  const controls=el('div','stash-browser-controls');controls.append(tabs,search);
  const categorySection=el('section','stash-category-section');
  const categoryLabel=el('h3','stash-category-heading','Database categories');categoryLabel.id='stash-category-heading';
  const categories=el('nav','stash-categories');categories.setAttribute('aria-labelledby',categoryLabel.id);const subs=el('nav','stash-subcategories');subs.setAttribute('aria-label','Item subcategories');categorySection.append(categoryLabel,categories,subs);
  const count=el('span','item-catalog-count');count.setAttribute('role','status');const tip=el('span','editor-hint','Select an item to continue');const organizeNotice=el('p','editor-hint');organizeNotice.hidden=true;organizeNotice.setAttribute('role','status');const info=el('div','stash-info');
  const browseAll=action('Browse all items',()=>{state.fullCatalog=true;categoryNav();filter(true);const first=grid.querySelector('.stash-item');(first||search).focus({preventScroll:true});},'secondary-button stash-browse-all');
  browseAll.hidden=true;info.append(count,tip,browseAll,organizeNotice);
  const viewport=el('div','stash-viewport');viewport.id='item-catalog-list';viewport.setAttribute('aria-label','Inventory items');
  const grid=el('div','stash-grid'),more=action('Load more items',()=>append()),sentinel=el('div','stash-sentinel');more.id='item-catalog-more';sentinel.append(more);viewport.append(grid,sentinel);
  const tooltip=el('div','stash-tooltip');tooltip.id='item-stash-tooltip';tooltip.hidden=true;tooltip.setAttribute('role','tooltip');
  const dialog=el('dialog','stash-source-dialog');dialog.setAttribute('aria-label','Clone source item');
  const contextMenu=el('div','stash-context-menu');contextMenu.hidden=true;contextMenu.setAttribute('role','menu');
  root.append(heading,controls,categorySection,viewport,info,tooltip,contextMenu,dialog);parent.append(root);
  const closeContext=()=>{contextMenu.hidden=true;};
  const dismissContext=event=>{if(!contextMenu.contains(event.target))closeContext();};
  document.addEventListener('pointerdown',dismissContext);
  contextMenu.addEventListener('keydown',event=>{if(event.key==='Escape'){closeContext();event.preventDefault();}});
  function remember(){state.scroll=viewport.scrollTop;state.scrollLeft=viewport.scrollLeft;state.shown=shown;}
  const groups=catalog.browserCategories||[],categoryNames=new Map(catalog.categories.map(c=>[c.id,c.name]));
  function categoryNav(focusCategory){const horizontal=categories.scrollLeft;categories.replaceChildren();const browseGroups=[...(shellMode()&&hasSpotlight?[{id:'featured',name:'Featured'}]:[]),{id:'',name:'All'},...groups];for(const g of browseGroups){const b=action(g.name,()=>{remember();state.category=g.id==='featured'?'':g.id;state.subcategory='';if(!g.id||g.id==='featured')state.fullCatalog=!g.id;if(g.id==='featured')search.value='';categoryNav(g.id);filter(true);},'stash-category');b.dataset.category=g.id;b.setAttribute('aria-pressed',String(g.id===(state.category||(shellMode()&&hasSpotlight&&!state.fullCatalog&&!search.value.trim()?'featured':''))));categories.append(b);if(focusCategory===g.id)b.focus({preventScroll:true});}categories.scrollLeft=horizontal;subs.replaceChildren();const group=groups.find(g=>g.id===state.category);if(group){const children=group.children.filter(c=>[...native,...saved].some(i=>i.browserCategories?.includes(c.id)));for(const c of (children.length?[{id:'',name:'All '+group.name.toLowerCase()},...children]:[])){const b=action(c.name,()=>{state.subcategory=c.id;categoryNav();filter(true);},'stash-category');b.dataset.subcategory=c.id;b.setAttribute('aria-pressed',String((state.subcategory||'')===c.id));subs.append(b);}}subs.hidden=state.showSaved||!subs.children.length;categorySection.hidden=!!state.showSaved;}
  function mode(custom){if(custom===!!state.showSaved)return;remember();state.showSaved=custom;root.dataset.mode=custom?'saved':'native';state.scroll=0;state.shown=96;organize.hidden=!custom;nativeTab.setAttribute('aria-pressed',String(!custom));savedTab.setAttribute('aria-pressed',String(custom));categoryNav();filter(true);}
  const shellMode=()=>document.body.dataset.itemShell==='true';
  function gridDimensions(){
   const width=Math.max(1,viewport.clientWidth), minCell=shellMode()?40:64;
   const fit=Math.max(1,Math.floor(width/minCell));
   // After 20 columns, add more rather than letting cells exceed 64px.
   const natural=shellMode()?Math.max(Math.min(20,fit),Math.ceil(width/64)):fit;
   const widest=matches.slice(0,shown).reduce((max,i)=>Math.max(max,Math.min(64,Math.floor(i.width)||1)),1);
   const columns=Math.max(widest,natural);
   const cell=shellMode()&&natural>=widest?Math.min(64,width/columns):minCell;
   return {cell,columns};
  }
  function safePack(items,columnCount){
   const width=Math.max(1,columnCount||1);
   const fallback=()=>{
    const positions=[];let x=0,y=0,rowHeight=0;
    for(const item of items){
     const itemWidth=Math.max(1,Math.min(width,Math.floor(item.width)||1)),itemHeight=Math.max(1,Math.floor(item.height)||1);
     if(x+itemWidth>width){x=0;y+=rowHeight;rowHeight=0;}
     positions.push({item,x,y,width:itemWidth,height:itemHeight});x+=itemWidth;rowHeight=Math.max(rowHeight,itemHeight);
    }
    return{positions,rows:y+rowHeight,columns:width};
   };
   try{
    const packed=window.StashLayout?.pack?.(items,width);
    return Array.isArray(packed?.positions)&&(!items.length||packed.positions.length)?packed:fallback();
   }catch(error){
    console.warn('Item stash layout failed; using the recovery layout.',error);
    return fallback();
   }
  }
  function renderPack(){
   if(disposed)return;
   try{
    const visible=matches.slice(0,Math.max(0,shown));const {cell,columns}=gridDimensions();layout=safePack(visible,columns);grid.style.width=(layout.columns*cell)+'px';grid.style.height=Math.max(Math.max(2,layout.rows)*cell,shellMode()&&shown>=matches.length?viewport.clientHeight:0)+'px';grid.style.setProperty('--stash-columns',layout.columns);grid.style.setProperty('--stash-cell-size',cell+'px');
    const existing=new Map([...grid.querySelectorAll('[data-catalog-item]')].map(tile=>[tile.dataset.catalogItem,tile]));
    const visibleIds=new Set();
    for(const p of layout.positions){
     let tile=existing.get(p.item.id);
     if(!tile){tile=makeTile(p.item);grid.append(tile);registerTileIcon(tile,p.item);}
     visibleIds.add(p.item.id);
     tile.style.left=p.x*cell+'px';tile.style.top=p.y*cell+'px';tile.style.width=p.width*cell+'px';tile.style.height=p.height*cell+'px';tile.dataset.gridX=p.x;tile.dataset.gridY=p.y;tile.dataset.gridW=p.width;tile.dataset.gridH=p.height;
    }
    for(const [id,tile] of existing)if(!visibleIds.has(id))tile.remove();
    more.hidden=shown>=matches.length;sentinel.hidden=more.hidden;
   }catch(error){
    console.error('Item browser render failed.',error);
    grid.replaceChildren(el('p','editor-hint',`Item browser render error: ${error.message||'Unknown error'}`));
   }
  }
  function append(){if(disposed)return;shown=Math.min(shown+96,matches.length);state.shown=shown;renderPack();}
  function filter(reset){
   hideTip();const q=search.value.trim().toLowerCase();state.query=search.value;const category=state.showSaved?'':state.subcategory||state.category;
   const featured=shellMode()&&!state.showSaved&&!q&&!category&&!state.fullCatalog&&hasSpotlight;
   matches=(featured?spotlight:state.showSaved?saved:native).filter(i=>(!category||i.browserCategories?.includes(category))&&`${i.name} ${i.shortName||''} ${i.id} ${i.cloneFrom||''}`.toLowerCase().includes(q));
   observer.disconnect();customObserver.disconnect();previewQueue.length=0;for(const id of queue)inflight.delete(id);queue=[];grid.replaceChildren();shown=Math.min(reset?96:Math.max(96,state.shown||96),matches.length);renderPack();browseAll.hidden=!featured;
   count.textContent=featured?`${matches.length} featured · ${native.length.toLocaleString()} native items`:`${matches.length.toLocaleString()} ${state.showSaved?'custom':'native'} items`;if(!matches.length)grid.append(el('p','editor-hint',state.showSaved?'No matching custom items. Clone a native item to get started.':'No matching items.'));
   if(reset){viewport.scrollTop=0;viewport.scrollLeft=0;state.scroll=0;}else{viewport.scrollTop=state.scroll||0;viewport.scrollLeft=state.scrollLeft||0;}
  }
  function makeTile(item){
   const tile=action('',()=>open(item),'stash-item');tile.dataset.catalogItem=item.id;tile.dataset.tone=item.backgroundColor||'default';tile.setAttribute('aria-label',`${item.name}, ${item.width} by ${item.height} cells${item.cloneable===false?', browse only':''}`);tile.setAttribute('aria-describedby',tooltip.id);
   const icon=el('span','stash-item-icon');icon.dataset.itemIcon=item.id;icon.append(placeholder('Loading icon','loading'));tile.append(icon,el('span','stash-item-name',item.shortName||item.name));
   if(item.width>1||item.height>1)tile.append(el('span','stash-item-size',`${item.width}×${item.height}`));if(item.cloneable===false&&!item.custom){tile.classList.add('stash-browse-only');tile.append(el('span','stash-readonly','QUEST / READ ONLY'));}
   tile.addEventListener('pointerenter',()=>showTip(item,tile));tile.addEventListener('focus',()=>showTip(item,tile));tile.addEventListener('pointerleave',hideTip);tile.addEventListener('blur',hideTip);
   if(item.custom&&remove)tile.addEventListener('contextmenu',event=>{event.preventDefault();hideTip();contextMenu.replaceChildren();const inspect=action('Inspect item',()=>{closeContext();open(item);},'stash-context-action'),del=action('Delete item',()=>{closeContext();void remove(items.find(d=>d.id===item.id));},'stash-context-action is-danger');inspect.setAttribute('role','menuitem');del.setAttribute('role','menuitem');contextMenu.append(inspect,del);const bounds=root.getBoundingClientRect();contextMenu.hidden=false;contextMenu.style.left=Math.max(0,Math.min(event.clientX-bounds.left,root.clientWidth-160))+'px';contextMenu.style.top=Math.max(0,event.clientY-bounds.top)+'px';del.focus();});
   return tile;
  }
  function registerTileIcon(tile,item){
   const icon=tile.querySelector('[data-item-icon]');if(!icon)return;
   if(item.custom&&item.asset){
    const key=assetKey(item),cached=cachedPreview(thumbnails,key,item);
    if(cached)paint(icon,cached);else{icon.dataset.customPreview=key;customObserver.observe(icon);}
   }else{
    const cached=cacheGet(iconCache,nativeKey(item));if(cached)paint(icon,cached);else observer.observe(icon);
   }
  }
  function showTip(item,tile){tooltip.replaceChildren(el('strong','',item.name),el('span','',categoryNames.get(item.categoryId)||'Inventory item'),el('code','',item.id),el('span','',`${item.width} x ${item.height} cells${item.revision?' / revision '+item.revision:''}`));if(item.cloneable===false&&!item.custom)tooltip.append(el('span','','Quest-only or unlootable template: browsing only.'));if(['category','unavailable'].includes(tile.dataset.iconSource))tooltip.append(el('span','','Exact item icon unavailable.'));if(item.asset)tooltip.append(el('span','',tile.dataset.iconSource==='custom-model'?'Custom model and texture preview.':'Generating custom model preview…'));tooltip.hidden=false;const bounds=root.getBoundingClientRect(),at=tile.getBoundingClientRect();tooltip.style.left=Math.max(0,Math.min(at.left-bounds.left,root.clientWidth-300))+'px';tooltip.style.top=Math.max(0,at.top-bounds.top-tooltip.offsetHeight-8)+'px';}
  function hideTip(){tooltip.hidden=true;}
  function open(item){
   closeContext();
   remember();state.selected=item.id;hideTip();if(item.custom){void select(items.find(d=>d.id===item.id));return;}
   dialog.replaceChildren();const title=el('h2','',item.name),preview=el('div','stash-dialog-icon');const cached=cacheGet(iconCache,nativeKey(item));if(cached)paint(preview,cached);dialog.append(title,preview,el('p','editor-hint',item.description||''),el('code','',item.id),el('p','editor-hint',`${item.width} x ${item.height} cells / ${categoryNames.get(item.categoryId)||'Inventory item'}`));
   if(item.isWeapon)dialog.append(el('p','editor-hint','Inventory footprint includes the factory attachments. The clone keeps the original base template and compatible properties.'));
   const actions=el('div','stash-dialog-actions');actions.append(action('Back to browser',()=>dialog.close()));if(item.cloneable!==false)actions.append(action('Clone this item',()=>{dialog.close();void create(item);},'primary-button'));else dialog.append(el('p','editor-hint','This quest-only or unlootable template can be inspected here, but cannot be cloned as a player item.'));dialog.append(actions);dialog.showModal();
  }
  function placeholder(label,state){const node=el('span','stash-icon-placeholder');node.dataset.state=state;node.title=label;node.setAttribute('aria-hidden','true');return node;}
  function paint(frame,result){frame.replaceChildren();if(result.dataUrl){const img=el('img');img.src=result.dataUrl;img.alt='';img.decoding='async';if(result.source==='category')img.title='Category icon';frame.append(img);}else frame.append(placeholder('Icon unavailable','unavailable'));if(frame.parentElement?.dataset.catalogItem){frame.parentElement.dataset.iconSource=result.source||'unavailable';if(result.source==='custom-model')frame.parentElement.dataset.iconAngle=result.matched?'vanilla-reference':'automatic';}}
  function pumpCustomPreviews(){
   while(previewActive<PREVIEW_WORKERS&&previewQueue.length&&!disposed){
    const frame=previewQueue.shift();if(!grid.contains(frame))continue;
    const item=savedById.get(frame.dataset.itemIcon);if(!item?.asset)continue;
    previewActive++;void requestPreview(thumbnails,frame.dataset.customPreview,item).then(icon=>{
     if(!disposed&&grid.contains(frame))paint(frame,icon);
    }).catch(error=>{
     if(!disposed&&grid.contains(frame))paint(frame,{source:'unavailable'});
     console.warn('Custom item thumbnail unavailable:',error);
    }).finally(()=>{previewActive--;pumpCustomPreviews();});
   }
  }
  function pump(){
   while(active<2&&queue.length&&!disposed){
    const batch=queue.splice(0,12);active++;
    void window.spt.getItemIcons(batch).then(result=>{if(!result?.ok)return;for(const icon of result.icons){
     const key=nativeKey(savedById.get(icon.id)||byId.get(icon.id));
     if(key&&icon.dataUrl&&icon.source!=='category'){if(iconCache.size>=300)iconCache.delete(iconCache.keys().next().value);iconCache.set(key,icon);}
     if(!disposed)for(const frame of grid.querySelectorAll('[data-item-icon="'+icon.id+'"]'))if(!frame.dataset.customPreview)paint(frame,icon);
    }}).catch(()=>{}).finally(()=>{batch.forEach(id=>inflight.delete(id));active--;pump();});
   }
  }
  const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);const id=entry.target.dataset.itemIcon;if(!inflight.has(id)){inflight.add(id);queue.push(id);}}pump();},{root:viewport,rootMargin:'160px'});
  const customObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){customObserver.unobserve(entry.target);if(!previewQueue.includes(entry.target))previewQueue.push(entry.target);}pumpCustomPreviews();},{root:viewport,rootMargin:'120px'});
  const loadObserver=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)&&shown<matches.length)append();},{root:viewport,rootMargin:'200px'});loadObserver.observe(sentinel);
  search.addEventListener('input',()=>{state.query=search.value;clearTimeout(request);request=setTimeout(()=>{categoryNav();filter(true);},100);});viewport.addEventListener('scroll',()=>{remember();hideTip();},{passive:true});
  function fitViewport(){if(disposed||shellMode())return;const top=viewport.getBoundingClientRect().top+window.scrollY;const height=Math.max(220,Math.floor(window.innerHeight-top-(document.querySelector('.statusbar')?.offsetHeight||43)-parseFloat(getComputedStyle(document.getElementById('generation-workspace')).marginBottom||0)-8));if(viewport.style.height!==height+'px')viewport.style.height=height+'px';}
  const resize=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{fitViewport();renderPack();});});resize.observe(viewport);resize.observe(root);window.addEventListener('resize',fitViewport);
  root.dataset.mode=state.showSaved?'saved':'native';nativeTab.setAttribute('aria-pressed',String(!state.showSaved));savedTab.setAttribute('aria-pressed',String(!!state.showSaved));organize.hidden=!state.showSaved;categoryNav();fitViewport();filter(false);
  return{dispose(){
   remember();disposed=true;queue=[];previewQueue.length=0;clearTimeout(request);cancelAnimationFrame(frame);
   observer.disconnect();customObserver.disconnect();loadObserver.disconnect();resize.disconnect();
   window.removeEventListener('resize',fitViewport);statusWatch.disconnect();document.removeEventListener('pointerdown',dismissStatus);document.removeEventListener('pointerdown',dismissContext);
   refreshHome.replaceWith(refresh);bannerHome.replaceWith(banner);if(dialog.open)dialog.close();
  }};
 };
})();
