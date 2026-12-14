(() => {
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
 window.mountWeaponBuildPreview=(parent,{visual=true}={})=>{
  const heading=el('div','weapon-preview-heading'),host=el('div','weapon-preview-canvas'),stage=el('div','weapon-map-stage');
  const status=el('p','weapon-preview-status','Select a weapon base to begin.'),tools=el('div','weapon-preview-tools');
  const filters=el('div','weapon-map-filters'),hint=el('span','weapon-map-hint',''), layer=el('div','weapon-map-cards'), lines=svg('svg');
  lines.classList.add('weapon-map-lines'); lines.setAttribute('aria-hidden','true');
  host.id='weapon-build-canvas';status.id='weapon-preview-status';status.setAttribute('role','status');
  heading.append(el('h3','','Weapon build'),filters);stage.append(host,lines,layer);parent.append(heading,stage,tools,status);
  let viewer,disposed=false,visible=false,build=null,key='',displayed='',baseId='',generation=0,timer,frame=0;
  let mounts={},slots=[],cards=new Map();
  const enabled=new Set(['vital','installed','empty']);
  let showLabels=false;
  const labelToggle=el('button','secondary-button weapon-map-label-toggle','Show labels');
  labelToggle.type='button';labelToggle.setAttribute('aria-pressed','false');
  labelToggle.addEventListener('click',()=>{showLabels=!showLabels;labelToggle.textContent=showLabels?'Hide labels':'Show labels';labelToggle.setAttribute('aria-pressed',String(showLabels));queueMap();});
  for(const [kind,title] of [['vital','Vital parts'],['installed','Installed mods'],['empty','Empty slots']]){
    const label=el('label','weapon-map-filter'),box=el('input');box.type='checkbox';box.checked=enabled.has(kind);
    box.addEventListener('change',()=>{box.checked?enabled.add(kind):enabled.delete(kind);queueMap();});
    label.append(box,el('span','',title));filters.append(label);
  }
  filters.append(labelToggle,hint); filters.hidden=true;
  function queueMap(){if(!disposed&&!frame)frame=requestAnimationFrame(drawMap);}
  function arrange(row,width,spacing){
    row.sort((a,b)=>a.x-b.x);
    const edge=spacing/2+10;
    row.forEach((c,i)=>c.left=Math.max(edge+i*spacing,c.x*width,i?row[i-1].left+spacing:0));
    for(let i=row.length-1;i>=0;i--)row[i].left=Math.min(row[i].left,width-edge-(row.length-1-i)*spacing,i+1<row.length?row[i+1].left-spacing:width);
  }
  function drawMap(){
    frame=0;if(disposed)return;
    const width=stage.clientWidth,height=stage.clientHeight;
    filters.hidden=!slots.length;
    const ready=visible&&viewer&&displayed===key&&width>=340&&height>=230;
    const projected=ready?viewer.projectPoints(mounts):{};
    const filtered=slots.filter(slot=>enabled.has(slot.required?'vital':slot.installed?'installed':'empty'));
    const spacing=width<640?83:103,cap=Math.max(1,Math.floor((width-20)/spacing)),rows=[[],[]];
    const anchors=filtered.filter(s=>projected[s.path]&&projected[s.path].every(v=>v>=.015&&v<=.985))
      .sort((a,b)=>Number(b.active)-Number(a.active)||Number(b.required)-Number(a.required)||Number(b.installed)-Number(a.installed)||a.path.localeCompare(b.path));
    if(showLabels)for(const slot of anchors){
      const [x,y]=projected[slot.path];let lane=y<.49?0:1;
      if(rows[lane].length===cap) lane=1-lane;
      if(rows[lane].length<cap)rows[lane].push({slot,x,y});
    }
    const pins=new Set(anchors.map(slot=>slot.path)),visibleCards=new Set(rows.flat().map(x=>x.slot.path));
    hint.textContent=!ready?'':(showLabels?visibleCards.size:pins.size)<filtered.length?'More in attachment slots':'';
    lines.setAttribute('viewBox','0 0 '+Math.max(width,1)+' '+Math.max(height,1));
    for(const [id,entry] of cards){
      const point=projected[id];
      entry.card.hidden=true;entry.line.setAttribute('visibility','hidden');entry.dot.setAttribute('visibility','hidden');
      entry.pin.hidden=showLabels||!pins.has(id);
      if(!entry.pin.hidden){entry.pin.style.left=point[0]*width+'px';entry.pin.style.top=point[1]*height+'px';}
    }
    rows.forEach((row,lane)=>{
      arrange(row,width,spacing);
      for(const {slot,x,y,left} of row){
        const entry=cards.get(slot.path);if(!entry)continue;
        const top=lane===0?12:height-68, endpoint=lane===0?top+53:top;
        entry.card.hidden=false;entry.card.style.left=left+'px';entry.card.style.top=top+'px';
        entry.line.setAttribute('d','M '+left+' '+endpoint+' L '+(x*width)+' '+(y*height));
        entry.dot.setAttribute('cx',x*width);entry.dot.setAttribute('cy',y*height);
        entry.line.setAttribute('visibility','visible');entry.dot.setAttribute('visibility','visible');
      }
    });
  }
  function setSlots(next){
    slots=next||[];cards.clear();layer.replaceChildren();lines.replaceChildren();
    for(const slot of slots){
      const card=el('button','weapon-map-card');card.type='button';card.hidden=true;
      card.dataset.mapSlot=slot.path;card.dataset.installed=String(slot.installed);
      card.dataset.required=String(slot.required);card.dataset.active=String(slot.active);
      card.title=slot.name+' · '+slot.title;card.setAttribute('aria-label',card.title);
      card.append(el('strong','',slot.name),slot.image||el('span','weapon-map-empty',slot.required?'Required':'Empty'));
      card.addEventListener('click',slot.open);
      const pin=el('button','weapon-map-pin',slot.installed?'':'＋');
      pin.type='button';pin.hidden=true;pin.dataset.pinSlot=slot.path;pin.dataset.installed=String(slot.installed);pin.dataset.active=String(slot.active);
      pin.title=slot.name+' / '+slot.title;pin.setAttribute('aria-label',pin.title);pin.addEventListener('click',slot.open);
      layer.append(card,pin);
      const line=svg('path'),dot=svg('circle');line.setAttribute('visibility','hidden');dot.setAttribute('visibility','hidden');dot.setAttribute('r','3');
      if(slot.required)line.classList.add('vit');lines.append(line,dot);cards.set(slot.path,{card,line,dot,pin});
    }
    queueMap();
  }
  const stageObserver=new ResizeObserver(queueMap);stageObserver.observe(stage);
  const button=(label,fn)=>{const b=el('button','secondary-button',label);b.type='button';b.addEventListener('click',fn);tools.append(b);};
  button('Left',()=>viewer?.rotate(-1));button('Right',()=>viewer?.rotate(1));button('Zoom in',()=>viewer?.zoom(1));button('Zoom out',()=>viewer?.zoom(-1));button('Reset view',()=>{viewer?.resetItemView();viewer?.setView('left');});
  async function update(){
   if(disposed||!visible)return;
   if(!build){viewer?.dispose();viewer=null;mounts={};host.replaceChildren(el('p','weapon-preview-empty','Choose a weapon base to begin.'));host.dataset.loaded='false';displayed='';baseId='';queueMap();return;}
   if(key===displayed)return;
   const token=++generation,snapshot=structuredClone(build),nextKey=key;host.dataset.loaded='false';host.classList.add('is-updating');status.textContent='Loading weapon components…';
   try{const result=await window.spt.previewWeaponBuild(snapshot);if(disposed||token!==generation||!visible)return;if(!result.ok)throw Error(result.message);
    const view=viewer&&baseId===snapshot.baseId?viewer.itemViewState():null;
    if(!viewer){host.replaceChildren();viewer=window.createCharacterViewer(host,{itemPreview:true,hidePlatform:visual,weaponWorkbench:visual,onViewChange:queueMap});viewer.setPlaying(false);}
    await viewer.show(result.preview,nextKey);if(disposed||token!==generation)return;
    if(view)viewer.restoreItemView(view);else viewer.setView('left');
    mounts=result.preview.mounts||{};displayed=nextKey;baseId=snapshot.baseId;host.dataset.loaded='true';host.dataset.renderedPaths=JSON.stringify(result.preview.renderedPaths);host.classList.remove('is-updating');
    status.textContent=result.preview.warnings.length?'Some parts could not be shown: '+result.preview.warnings.join(' '):'Drag to rotate, scroll to zoom, or click a pin. Use Attachment slots to see every option.';
    queueMap();
   }catch(error){if(!disposed&&token===generation){status.textContent='Preview unavailable: '+error.message;host.classList.add('is-updating');queueMap();}}
  }
  return{setSlots,setBuild(value){const next=value?JSON.stringify([value.baseId,value.parts]):'';if(next===key)return;build=value?structuredClone(value):null;key=next;generation++;viewer?.cancelPending();clearTimeout(timer);if(!value)status.textContent='Select a weapon base to begin.';queueMap();timer=setTimeout(update,180);},setVisible(value){visible=value;viewer?.setSuspended(!value);if(!value){generation++;viewer?.cancelPending();clearTimeout(timer);}else void update();queueMap();},dispose(){disposed=true;generation++;clearTimeout(timer);cancelAnimationFrame(frame);stageObserver.disconnect();viewer?.dispose();}};
 };
})();
