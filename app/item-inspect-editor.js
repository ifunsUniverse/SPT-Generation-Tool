(() => {
 const el=(tag,cls,label)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(label!=null)n.textContent=String(label);return n;};
 const button=(label,act)=>{const b=el('button','secondary-button',label);b.type='button';b.addEventListener('click',act);return b;};
 const visited=new Map(), format=new Intl.NumberFormat(undefined,{maximumFractionDigits:3});
 const num=v=>typeof v==='number'&&Number.isFinite(v)?format.format(v):'—';
 const names={HealthRate:'Health regeneration',EnergyRate:'Energy recovery',HydrationRate:'Hydration recovery',HandsTremor:'Hand tremor',RemoveAllBloodLosses:'Stops bleeding',SkillRate:'Skill',StaminaRate:'Stamina recovery',MaxStamina:'Maximum stamina'};
 const fxName=r=>r.BuffType==='SkillRate'?'Skill: '+r.SkillName:names[r.BuffType]||r.BuffType.replace(/([a-z])([A-Z])/g,'$1 $2');
 const signed=n=>(n>0?'+':'')+num(n);
 const steps=[
  ['identity','Identity',[]],['storage','Resize storage',[]],
  ['handling','Handling',['speedPenaltyPercent','mousePenalty','weaponErgonomicPenalty','Weight','Ergonomics']],
  ['armor','Protection',['armorClass','MaxDurability','Durability','ArmorMaterial','ArmorType']],
  ['effects','Edit effects',[]],
  ['use','Use rules',['medUseTime','DiscardLimit','MaxHpResource','hpResourceRate']],
  ['review','Review changes',[]],['advanced','All properties',[]]
 ];
 window.mountInspectEditor=({parent,inspection,identity,item,draft,changed,search,list})=>{
  const profile=item.stimProfile, descriptors=new Map(item.editableProperties.map(p=>[p.key,p]));
  const rows=new Map([...list.querySelectorAll('[data-property]')].map(r=>[r.dataset.property,r]));
  const primary=el('div','item-inspect-focus'),nav=el('nav','item-inspect-tabs'),technical=el('div','item-inspect-technical');
  nav.setAttribute('aria-label','Inspect and Edit sections');

  const retained=[...parent.children];technical.append(...retained);parent.append(nav,primary,technical);
  const storage=list.querySelector('.clone-storage-grid')?.parentElement;
  const stashOriginal=document.createComment('storage grid home');if(storage)storage.before(stashOriginal);
  const slots=new Map();for(const [k,row]of rows){const marker=document.createComment('property '+k);row.before(marker);slots.set(k,marker);}
  const available=steps.filter(([id,,keys])=>id==='storage'?!!storage:id==='effects'?!!profile:id==='armor'?Number(item.properties.armorClass)>0||item.armorCoverage?.length:keys.length?keys.some(k=>rows.has(k)):true);
  let page='',selected=0;const navButtons=new Map(),stats=[];
  const defaults=available.some(([id])=>id==='effects')?'effects':storage?'storage':available.some(([id])=>id==='armor')?'armor':'identity';
  const base=el('div','item-inspect-image',item.category||'Source item');
  const statList=el('div');const itemName=el('h3','',draft.name||item.name);
  inspection.replaceChildren(el('span','eyebrow','SOURCE ITEM / DRAFT STATS'),itemName,base,statList);
  void window.spt.getItemIcons?.([draft.cloneFrom]).then(reply=>{
    const icon=reply?.icons?.find(entry=>entry.id===draft.cloneFrom);
    if(!base.isConnected||!icon?.dataUrl)return;
    const img=el('img');img.alt=item.name;img.src=icon.dataUrl;base.replaceChildren(img);
  }).catch(()=>{});
  const effects=()=>draft.stimEffects??profile?.effects??[];
  const values=k=>Object.hasOwn(draft.overrides,k)?draft.overrides[k]:descriptors.get(k)?.value;
  const prettyKey=k=>window.itemPropertyLanguage.describe(k).label;
  function read(k){const v=values(k);return typeof v==='number'?signed(v):String(v??'—');}
  function prettyCoverage(){return [...new Set(item.armorCoverage||[])].map(s=>s.replace(/([a-z])([A-Z])/g,'$1 $2')).join(', ');}
  const gridDims=g=>draft.gridSizes?.[g.name]??g;
  const cellCount=()=>item.containerGrids.reduce((total,g)=>{const v=gridDims(g);return total+(Number.isFinite(v.width*v.height)?v.width*v.height:0);},0);
  function stat(label,tab,readValue,target){
    const row=el('div','item-inspect-stat');const value=el('b');const shortcut=button('',()=>select(tab,target));
    shortcut.append(value);row.append(el('span','',label),shortcut);statList.append(row);stats.push({value,shortcut,label,readValue});
  }
  if(storage)stat('Container size','storage',()=>num(cellCount())+' slots');

  if(profile)stat('Timed effects','effects',()=>effects().length+(draft.nightVision?1:0)+' effects');
  if(profile?.limbRepair)stat('Blacked-out limbs','effects',()=>draft.limbRepair==='all'?'All at once':draft.limbRepair==='targeted'?'One at a time':(item.properties.effects_damage?.DestroyedPart||item.properties.effects_damage?.['8'])?'Native surgery':'Off');
  if(available.some(([id])=>id==='armor')){
    for(const [key,label] of [['armorClass','Armor class'],['MaxDurability','Armor points'],['ArmorMaterial','Material']])if(rows.has(key))stat(label,'armor',()=>read(key),key);
    if(prettyCoverage())stat('Armor areas','armor',prettyCoverage);
  }
  for(const [key,label,id,suffix]of [
    ['speedPenaltyPercent','Movement speed','handling','%'],['mousePenalty','Turn speed','handling','%'],
    ['weaponErgonomicPenalty','Ergonomics','handling','%'],['medUseTime','Use time','use',' s'],['MaxHpResource','Healing capacity','use',''],['Weight','Weight','handling',' kg']
  ])if(rows.has(key))stat(label,id,()=>key==='Weight'?num(values(key))+suffix:read(key)+suffix,key);
  if(!stats.length)stat('Item identity','identity',()=>draft.shortName||item.name);
  const previews=[];
  if(storage){
    const groups=[...storage.querySelectorAll('.clone-storage-grid')];
    for(const [i,g]of item.containerGrids.entries()){
      const host=el('div');groups[i]?.append(host);previews.push({host,g,width:0,height:0});
    }
  }
  function refresh(){
    itemName.textContent=draft.name||item.name;
    for(const entry of stats){const value=entry.readValue();entry.value.textContent=value;entry.shortcut.setAttribute('aria-label',entry.label+': '+value);}
    for(const preview of previews){
      const {host,g}=preview,{width:w,height:h}=gridDims(g);
      if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>64||h>64||preview.width===w&&preview.height===h)continue;
      preview.width=w;preview.height=h;
      if(w*h>240){const panel=el('div','item-inspect-grid-large');panel.style.width=Math.min(w*13,390)+'px';panel.style.height=Math.min(h*13,170)+'px';panel.style.setProperty('--cell',Math.max(5,Math.min(13,390/w))+'px');host.replaceChildren(panel);}
      else {const panel=el('div','item-inspect-preview-grid');panel.style.gridTemplateColumns='repeat('+w+',minmax(3px,17px))';
        for(let i=0;i<w*h;i++)panel.append(el('span','item-inspect-grid-cell'+(i%w>=g.width||Math.floor(i/w)>=g.height?' new-cell':'')));host.replaceChildren(panel);}
      host.append(el('p','editor-hint',w+' × '+h+' · '+(w*h)+' cells (original: '+g.width+' × '+g.height+')'));
    }
  }
  function restore(){
    if(storage)stashOriginal.after(storage);
    for(const [id,marker]of slots)marker.after(rows.get(id));
    identity.hidden=true;parent.append(identity);
    primary.replaceChildren();
  }
  function select(id,target){

    if(!available.some(r=>r[0]===id))id='advanced';
    if(page!==id){
      if(search.value){search.value='';search.dispatchEvent(new Event('input'));}
      restore();page=id;
      if(visited.size>100)visited.delete(visited.keys().next().value);visited.set(draft.id,id);
      technical.hidden=id!=='advanced';primary.hidden=id==='advanced';
      for(const [key,node]of navButtons)node.setAttribute('aria-pressed',String(key===id));
      const label=available.find(r=>r[0]===id)[1];
      if(id==='identity'){identity.hidden=false;primary.append(identity);}
      else if(id==='storage'){storage.hidden=false;primary.append(storage);}
      else if(id==='effects')showEffects();
      else if(id==='review')showReview();
      else if(id!=='advanced'){
        primary.append(el('h3','',label));
        if(id==='armor'&&prettyCoverage())primary.append(el('p','editor-hint','Inherited armor coverage: '+prettyCoverage()+'. To edit a helmet accessory’s own stats, clone that part separately.'));
        for(const k of available.find(r=>r[0]===id)[2])if(rows.has(k)){const row=rows.get(k);row.hidden=false;primary.append(row);}
      }
    }
    if(target)rows.get(target)?.querySelector('input,select')?.focus({preventScroll:true});
    refresh();
  }
  function showReview(){
    const content=el('div');
    const review=(name,a,b)=>content.append(el('div','item-inspect-review-row',name+': '+a+' → '+b));
    for(const [id,value]of Object.entries(draft.overrides||{}))review(prettyKey(id),descriptors.get(id)?.value??'Original',value);
    for(const [id,dims]of Object.entries(draft.gridSizes||{})){
      const base=item.containerGrids.find(g=>g.name===id);if(base)review('Storage · '+id,base.width+' × '+base.height,dims.width+' × '+dims.height);
    }
    if(draft.stimEffects!=null&&profile){
      review('Timed effects',profile.effects.length+' original',draft.stimEffects.length+' in this clone');
      for(const r of draft.stimEffects)content.append(el('div','item-inspect-review-row',fxName(r)+' · '+num(r.Delay)+'s start · '+num(r.Duration)+'s duration · '+signed(r.Value)));
    }
    if(draft.nightVision)review('Night Vision','Off',num(draft.nightVision.minSeconds)+'s guaranteed / '+num(draft.nightVision.maxSeconds)+'s maximum');
    if(draft.limbRepair)review('Blacked-out limbs','Original treatment',draft.limbRepair==='all'?'Repair all eligible parts':'Repair the treated part');
    if(draft.canUnlockAllDoors)review('Unlock compatible doors','Native lock behavior','All compatible locks');
    if(!content.children.length)content.append(el('p','editor-hint','No stat overrides yet. Identity, appearance and distribution still save through their own fields.'));

    primary.append(el('h3','','Review changes'),el('p','editor-hint','Check the stat changes before saving. The source item stays unchanged.'),content);
  }
  const rerenderEffects=()=>{primary.replaceChildren();showEffects();refresh();};
  function writeEffects(rows){
    if(JSON.stringify(rows)===JSON.stringify(profile.effects))delete draft.stimEffects;
    else draft.stimEffects=rows;
    changed();refresh();
  }
  function showEffects(){
    primary.append(el('h3','','Timed effects'),el('p','editor-hint','Click an effect to edit its delay, duration and strength. Effects trigger when the item is successfully used. Its normal healing and use requirements still apply.'));
    if(profile.limbRepair){
      const all=profile.limbRepair==='all';
      const field=el('label','item-inspect-action'),control=el('input');control.type='checkbox';control.checked=draft.limbRepair===profile.limbRepair;control.dataset.limbRepair='true';
      field.append(control,document.createTextNode(all?' Repair all blacked-out limbs on use':' Repair the treated blacked-out limb'));
      const help=el('p','editor-hint',all?'Arms, legs and stomach return at 1 HP before timed effects start. Turn this on to add a starter regeneration effect if none is set. Head and thorax stay blacked out.':'Use the item on a blacked-out arm, leg or stomach. It returns at 1 HP; head and thorax are excluded. Existing surgical repair still works.');
      control.addEventListener('change',()=>{
        if(control.checked){
          draft.limbRepair=profile.limbRepair;
          if(all&&effects().length<64&&profile.types.includes('HealthRate')&&!effects().some(r=>r.BuffType==='HealthRate'&&r.Value>0&&r.Chance>0&&r.Duration>0)){
            writeEffects([...structuredClone(effects()),{BuffType:'HealthRate',AbsoluteValue:true,Chance:1,Delay:1,Duration:30,Value:1,SkillName:''}]);
          }
        }else delete draft.limbRepair;
        changed();rerenderEffects();primary.querySelector('[data-limb-repair]')?.focus({preventScroll:true});
      });
      primary.append(field,help);
    }
    const timeline=el('div','item-inspect-timeline');const axis=el('div','item-inspect-fx'),ticks=el('span','item-inspect-ticks');
    axis.append(el('span','','Timing'),ticks,el('span','','Start–end'));timeline.append(axis);
    const effectCaption=el('p','editor-hint');effectCaption.dataset.effectCurrent='true';const ui=[];
    for(const [i,e]of effects().entries()){
      const lane=el('div','item-inspect-fx'+(selected===i?' active':'')),track=el('div','item-inspect-track'),bar=el('i'),period=el('small');
      const label=button('',()=>{selected=i;rerenderEffects();primary.querySelector('.item-inspect-fx.active button')?.focus({preventScroll:true});});
      label.classList.add('item-inspect-fx-pick');label.setAttribute('aria-pressed',String(selected===i));
      track.addEventListener('click',()=>label.click());
      track.append(bar);lane.append(label,track,period);timeline.append(lane);
      ui.push({label,bar,period});
    }
    let visionRow;
    if(draft.nightVision){
      const lane=el('div','item-inspect-fx'+(selected==='nightVision'?' active':'')),track=el('div','item-inspect-track'),bar=el('i'),fade=el('i','item-inspect-vision-range'),period=el('small');
      const label=button('Night Vision',()=>{selected='nightVision';rerenderEffects();primary.querySelector('[data-night-vision-row]')?.focus({preventScroll:true});});
      label.classList.add('item-inspect-fx-pick');label.dataset.nightVisionRow='true';label.setAttribute('aria-pressed',String(selected==='nightVision'));
      track.addEventListener('click',()=>label.click());bar.style.left='0%';track.append(bar,fade);lane.append(label,track,period);timeline.append(lane);visionRow={bar,fade,period};
    }
    function redraw(){
      const rows=effects();const end=Math.max(draft.nightVision?.maxSeconds||0,...rows.map(r=>r.Delay+r.Duration));const max=Math.max(120,Math.ceil(end/60)*60);
      ticks.replaceChildren(...[0,.25,.5,.75,1].map(f=>el('span','',num(max*f)+'s')));
      rows.forEach((r,i)=>{
        const x=ui[i];if(!x)return;
        x.label.textContent=fxName(r);x.period.textContent=num(r.Delay)+'–'+num(r.Delay+r.Duration)+'s';
        x.bar.style.left=(r.Delay/max*100)+'%';x.bar.style.width=(r.Duration/max*100)+'%';
        x.bar.classList.toggle('penalty',r.Value<0||r.BuffType==='HandsTremor');x.bar.classList.toggle('instant',r.Duration===0);
        if(i===selected)effectCaption.textContent='Editing '+fxName(r)+' · Strength '+signed(r.Value);
      });
      if(visionRow){
        const v=draft.nightVision;
        visionRow.bar.style.width=(v.minSeconds/max*100)+'%';
        visionRow.fade.style.left=(v.minSeconds/max*100)+'%';visionRow.fade.style.width=((v.maxSeconds-v.minSeconds)/max*100)+'%';
        visionRow.period.textContent=num(v.minSeconds)+(v.maxSeconds===v.minSeconds?'':'–'+num(v.maxSeconds))+'s';
        if(selected==='nightVision')effectCaption.textContent='Night Vision: solid is guaranteed; striped is the possible extra time.';
      }
    }
    primary.append(timeline,effectCaption);
    if(!effects().length&&!draft.nightVision)effectCaption.textContent='No timed effects on this item yet. Add one to start.';
    const controls=el('div','item-inspect-effect-fields');const r=effects()[selected];
    function change(key,val){
      const rows=structuredClone(effects());

      if(!rows[selected])return;
      rows[selected][key]=val;
      if(key==='BuffType'){
        rows[selected].SkillName=val==='SkillRate'?profile.skills[0]||'':'';
        writeEffects(rows);rerenderEffects();primary.querySelector('[data-stim-effect="BuffType"]')?.focus();return;
      }
      writeEffects(rows);redraw();
    }
    function field(label,key,choices,min,max,scale=1){
      const wrap=el('label','',label),input=el(choices?'select':'input','workspace-input');
      input.dataset.stimEffect=key;input.required=true;
      if(choices){for(const k of choices){const o=el('option','',k==='true'?'Yes':k==='false'?'No':k);o.value=k;input.append(o);}input.value=String(r[key]);input.addEventListener('change',()=>change(key,key==='AbsoluteValue'?input.value==='true':input.value));}
      else {input.type='number';input.step='any';input.min=min;input.max=max;input.value=r[key]*scale;input.addEventListener('input',()=>{
        if(input.validity.valid&&Number.isFinite(input.valueAsNumber))change(key,input.valueAsNumber/scale);
      });input.addEventListener('blur',()=>{if(!input.validity.valid)input.value=effects()[selected][key]*scale;});}
      wrap.append(input);controls.append(wrap);
    }
    if(selected==='nightVision'&&draft.nightVision){
      for(const [key,label] of [['minSeconds','Guaranteed time (s)'],['maxSeconds','Maximum total time (s)']]){
        const wrap=el('label','',label),input=el('input','workspace-input');
        input.type='number';input.step='1';input.required=true;input.dataset.nightVision=key;input.value=draft.nightVision[key];
        function bounds(){
          input.min=key==='minSeconds'?1:draft.nightVision.minSeconds;
          input.max=key==='minSeconds'?draft.nightVision.maxSeconds:3600;
        }
        bounds();input.addEventListener('focus',bounds);
        input.addEventListener('input',()=>{if(input.validity.valid&&Number.isInteger(input.valueAsNumber)){draft.nightVision[key]=input.valueAsNumber;changed();redraw();refresh();}});
        input.addEventListener('blur',()=>{if(!input.validity.valid)input.value=draft.nightVision[key];});
        wrap.append(input);controls.append(wrap);
      }
      controls.append(el('p','editor-hint','Vision stays at full strength for the guaranteed time. If it lasts longer, it fades during the final 10 seconds or less. Set both numbers equal for a fixed duration.'));
    }
    if(r){
      field('Effect type','BuffType',profile.types);if(r.BuffType==='SkillRate')field('Skill','SkillName',profile.skills);
      field('Starts after (s)','Delay',null,0,1e8);field('Duration (s)','Duration',null,0,1e8);
      field('Strength','Value',null,-1e8,1e8);field('Chance (%)','Chance',null,0,100,100);
      field('Absolute strength','AbsoluteValue',['true','false']);
      if(r.AppliesTo?.length)controls.append(el('p','editor-hint','Inherited body areas: '+r.AppliesTo.join(', ')+'.'));
    }
    const actions=el('div','item-inspect-actions');
    const add=button('Add effect',()=>{
      const rows=structuredClone(effects()),type=profile.types.includes('HealthRate')?'HealthRate':profile.types[0];
      rows.push({BuffType:type,AbsoluteValue:true,Chance:1,Delay:0,Duration:30,Value:0,SkillName:type==='SkillRate'?profile.skills[0]||'':''});
      writeEffects(rows);selected=rows.length-1;rerenderEffects();
    });add.disabled=effects().length>=64;actions.append(add);
    if(profile.nightVision&&!draft.nightVision)actions.append(button('Add Night Vision',()=>{draft.nightVision={minSeconds:120,maxSeconds:300};selected='nightVision';changed();rerenderEffects();primary.querySelector('[data-night-vision="minSeconds"]')?.focus({preventScroll:true});}));
    if(selected==='nightVision'&&draft.nightVision)actions.append(button('Remove Night Vision',()=>{delete draft.nightVision;selected=0;changed();rerenderEffects();}));
    if(r)actions.append(button('Remove selected effect',()=>{const rows=structuredClone(effects());rows.splice(selected,1);writeEffects(rows);selected=Math.max(0,Math.min(selected,rows.length-1));rerenderEffects();}));

    if(draft.stimEffects!=null||draft.nightVision)actions.append(button('Restore original effects',()=>{delete draft.stimEffects;delete draft.nightVision;changed();selected=0;rerenderEffects();}));
    primary.append(controls,actions);redraw();
  }
  for(const [id,label]of available){const b=button(label,()=>select(id));navButtons.set(id,b);nav.append(b);}
  parent.addEventListener('input',refresh);parent.addEventListener('change',refresh);parent.addEventListener('click',refresh);
  parent.addEventListener('invalid',event=>{
    const field=event.target;if(identity.contains(field)){select('identity');return;}
    const row=field.closest('[data-property]');if(!row)return;
    const k=row.dataset.property;if(k.startsWith('grid-'))select('storage');else if(!primary.contains(field))select('advanced');
  },true);
  select(visited.get(draft.id)||defaults);
 };
})();
