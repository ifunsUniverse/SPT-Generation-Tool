(() => {
 const thumbnails=new Map();
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 function silhouette(directory=false){
  if(directory){const bust=el("span","npc-directory-bust");bust.setAttribute("aria-hidden","true");bust.innerHTML='<svg viewBox="0 0 120 120"><circle cx="60" cy="35" r="23"/><path d="M13 112v-11c0-24 21-38 34-39 7 6 19 6 26 0 13 1 34 15 34 39v11z"/></svg>';return bust;}
  const art=el('img','npc-gallery-silhouette');art.src='assets/anonymous-character-silhouette.png';art.alt='';art.setAttribute('aria-hidden','true');return art;}
 window.mountBotGallery=({parent,bots,catalog,items,query='',select,create,remove,onQuery,directory=false})=>{
  let disposed=false,working=false,viewer=null;const queue=[],records=[];
  const root=el('section',directory?'npc-gallery npc-directory':'npc-gallery');root.id='npc-gallery';root.setAttribute('aria-label',directory?'Character Workshop':'Saved NPC browser');
  const header=el('div','npc-gallery-heading'),title=el('div');title.append(el('span','eyebrow',directory?'CHARACTER WORKSHOP / FIELD ROSTER':'BOT GEN / YOUR CHARACTERS'),el('h2','',directory?'Character Workshop':'NPC browser'),el('p','editor-hint',directory?'Create NPCs, preview their gear, and manage your saved characters.':'Choose an NPC to continue editing, or create a new identity.'));const count=el('span','npc-gallery-count');header.append(title);if(!directory)header.append(count);
  const search=el('input','workspace-input npc-gallery-search');search.type='search';search.id='npc-gallery-search';search.placeholder=directory?'Search characters':'Search for Bots';search.setAttribute('aria-label',search.placeholder);search.value=query;search.addEventListener('input',()=>{onQuery?.(search.value);filter(search.value);});
  const grid=el('div','npc-gallery-grid'),add=el('button',directory?'npc-directory-create':'npc-gallery-card npc-gallery-add');add.type='button';add.id='add-new-npc';const addPreview=el('div','npc-gallery-art');addPreview.append(silhouette(directory),el('span','npc-gallery-plus','+'));if(directory){add.textContent='+ New character';header.append(add);}else{add.append(addPreview,el('strong','npc-gallery-name','Add new NPC'),el('span','npc-gallery-detail','Choose a base NPC'));grid.append(add);}add.addEventListener('click',create);
  const empty=el('p','editor-hint');
  const toolbar=el('div','npc-directory-toolbar');
  const rosterHeading=el('div','npc-roster-heading');if(directory)rosterHeading.append(el('h3','','Saved characters'),count);
  function mountTools(){
   const details=el('details','npc-directory-tools'),summary=el('summary','','Workshop tools'),panel=el('div','npc-directory-tools-panel');
   const moves=['character-sections','refresh-workspace','companion-banner'].map(id=>document.getElementById(id)).filter(Boolean).map(node=>{
    const marker=document.createComment(node.id+' home');node.before(marker);(node.id==='character-sections'?toolbar:panel).append(node);return [node,marker];
   });
   toolbar.append(search);details.append(summary,panel);toolbar.append(details);
   const dismiss=event=>{if(!details.contains(event.target))details.open=false;};
   document.addEventListener('pointerdown',dismiss);
   details.addEventListener('keydown',event=>{if(event.key==='Escape'){details.open=false;summary.focus();}});
   return ()=>{document.removeEventListener('pointerdown',dismiss);for(const [node,marker] of moves)marker.replaceWith(node);};
  }
  const restoreTools=directory?mountTools():()=>{};
  root.append(header);if(directory)root.append(toolbar,rosterHeading);else root.append(search);root.append(grid,empty);
  if(directory)root.append(el('p','npc-directory-footer','Local character presets'));
  parent.append(root);
  // One shared offscreen renderer produces static thumbnails, avoiding one WebGL context per card.
  const studio=el('div','npc-gallery-studio');studio.setAttribute('aria-hidden','true');document.body.append(studio);
  const motion=window.spt.getAnimationLibrary().catch(()=>null);
  const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting&&entry.target.getClientRects().length){const r=records.find(r=>r.card===entry.target);if(r&&!r.queued&&!r.loaded){r.queued=true;queue.push(r);}}void pump();},{rootMargin:'150px'});
  for(const bot of bots){
   const wrap=el('div','npc-gallery-card-wrap');
   const card=el('button','npc-gallery-card');card.type='button';card.dataset.npcId=bot.id;card.setAttribute('aria-label','Edit '+bot.name);
   const art=el('div','npc-gallery-art'),state=el('span','npc-gallery-preview-state','Loading preview…');art.append(silhouette(directory),state);if(directory)art.append(el('span','npc-directory-art-label','Saved character'));
   const role=catalog.bots.find(r=>r.id===bot.baseRole);card.append(art,el('strong','npc-gallery-name',bot.name),el('span','npc-gallery-detail',`${role?.name||bot.baseRole} · r${bot.revision}`));card.addEventListener('click',()=>select(bot));wrap.append(card);
   if(remove){const trash=el('button','npc-gallery-delete');trash.type='button';trash.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v6m4-6v6"/></svg>';trash.setAttribute('aria-label','Delete '+bot.name);trash.title='Delete '+bot.name;trash.addEventListener('click',event=>{event.stopPropagation();void remove(bot);});wrap.append(trash);}
   grid.append(wrap);
   const record={bot,wrap,card,art,state,loaded:false,queued:false,key:JSON.stringify([catalog.installation.serverPath,bot,items.map(i=>[i.id,i.revision])])};records.push(record);
   if(thumbnails.has(record.key))show(record,thumbnails.get(record.key));else observer.observe(card);
  }
  function show(record,url){const img=el('img','npc-gallery-image');img.alt=record.bot.name+' character preview';img.src=url;record.art.replaceChildren(img);if(directory)record.art.append(el('span','npc-directory-art-label','Model preview'));record.loaded=true;record.card.dataset.preview='ready';}
  async function pump(){
   if(working||disposed)return;working=true;
   try{while(queue.length&&!disposed){const record=queue.shift();if(record.wrap.hidden){record.queued=false;continue;}
    try{
     const equipment={...record.bot.equipment,...Object.fromEntries(Object.entries(record.bot.inventoryContents||{}).filter(([s])=>['TacticalVest','Backpack'].includes(s)).map(([s,c])=>[s,[c.containerId]]))};
     const result=await window.spt.getBotPreview(record.bot.baseRole,{appearance:record.bot.appearance||{},equipment,weaponBuilds:record.bot.weaponBuilds||{}});if(disposed)break;if(!result.ok)throw Error(result.message);
     viewer||=window.createCharacterViewer(studio);viewer.setPlaying(false);const animations=await motion;if(disposed)break;
     await viewer.show(result.model,record.key,animations?.ok?animations.library:null);if(disposed)break;
     const url=viewer.snapshot();thumbnails.set(record.key,url);while(thumbnails.size>64)thumbnails.delete(thumbnails.keys().next().value);show(record,url);
    }catch(error){if(!disposed){record.state.textContent='Preview unavailable';if(directory)record.art.querySelector('.npc-directory-art-label').textContent='Silhouette fallback';record.card.dataset.preview='unavailable';record.art.title=error.message;record.loaded=true;}}
   }}finally{working=false;}
  }
  function filter(value){const q=value.trim().toLowerCase();let visible=0;for(const r of records){r.wrap.hidden=!(directory?`${r.bot.name} ${r.bot.baseRole} ${catalog.bots.find(role=>role.id===r.bot.baseRole)?.name||''}`:r.bot.name).toLowerCase().includes(q);if(!r.wrap.hidden)visible++;}count.textContent=`${visible} ${visible===1?'NPC':'NPCs'}`;empty.hidden=visible>0;empty.textContent=bots.length?'No characters match that search.':directory?'No saved characters yet. Choose + New character to start from a base NPC.':'Your saved NPCs will appear here. Start with the add card.';void pump();}
  filter(query);
  return{filter,dispose(){restoreTools();disposed=true;observer.disconnect();viewer?.dispose();studio.remove();}};
 };
})();
