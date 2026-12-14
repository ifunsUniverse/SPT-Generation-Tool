(() => {
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  const button=(text,action,cls='equipment-action')=>{const b=make('button',cls,text);b.type='button';b.addEventListener('click',action);return b;};
  const names={FirstPrimaryWeapon:'On sling',SecondPrimaryWeapon:'On back',Holster:'Holster'};
  const label=s=>s.replace(/^mod_/,'').replaceAll('_',' ').replace('reciever','receiver');
  window.mountGunBuilder=({parent,draft,changed,onEquip,picture,scheduleIcons,onPreview=()=>{},onPlace=null,initialBuild=null,onMap=null})=>{
    const R=window.WeaponRules,raid=typeof onPlace==='function',state=draft._gunBuilder ||= {step:initialBuild?2:1,build:initialBuild?structuredClone(initialBuild):null,destination:'',dirty:false,query:''};
    let data,disposed=false,activePath='',slotFilter='add',slotQuery='',cachedSlotsKey='',cachedSlots=[];
    const status=make('p','gun-status','Loading installed weapon models…');status.setAttribute('role','status');parent.append(status);
    const loading=window.spt.getWeaponCatalog().then(result=>{if(result.ok===false)throw new Error(result.message);data=result;if(!disposed)render();}).catch(e=>{status.textContent=e.message;});
    const title=id=>data.items[id]?.name || id;
    const item=id=>({...data.items[id],id});
    function mark(){state.dirty=true;changed();}
    function ammo(){const choices=R.ammunition(data,state.build);if(!choices.includes(state.build.ammoId))state.build.ammoId=choices.includes(data.items[state.build.baseId].defaultAmmo)?data.items[state.build.baseId].defaultAmmo:choices[0] || '';}
    async function base(id){if((!raid&&!await window.spt.confirmWeaponBuild(title(id)))||disposed)return;state.build=R.factory(data,id);slotFilter='add';slotQuery='';state.step=2;state.destination=R.placements(data,id)[0] || '';activePath='';mark();render();}
    function tile(id,action){const b=button('',action,'gun-item-card');b.dataset.gunItem=id;b.setAttribute('aria-label',title(id));b.append(picture(item(id),'gun-item-picture'),make('span','',title(id)));return b;}
    function attachmentSlots(){
      const key=JSON.stringify([state.build.baseId,state.build.parts]);
      if(key!==cachedSlotsKey){
        cachedSlotsKey=key;
        cachedSlots=R.attachmentSlots(data,state.build).map(slot=>({
          ...slot,allowed:R.candidates(data,state.build,slot.parent,slot.name)
        }));
      }
      return cachedSlots;
    }
    function mountSlot(slot){return /mod_(?:mount|scope|sight|tactical|foregrip|flashlight|laser)/i.test(slot.path);}
    function slotName(slot){
      const raw=label(slot.name);
      return raw[0].toUpperCase()+raw.slice(1);
    }
    function openSlot(path){
      activePath=path;render();
      const target=parent.querySelector('#gun-part-search');
      if(!raid)target?.scrollIntoView({block:'nearest'});
      target?.focus({preventScroll:true});
    }
    function render(){
      if(!data||disposed)return;onPreview(state.build);parent.replaceChildren();
      parent.dataset.buildStep=String(state.step);parent.dataset.choosingPart=String(!!activePath);
      const workbench=parent.closest('.visual-weapon-workbench');
      if(workbench){workbench.dataset.buildStep=String(state.step);workbench.dataset.choosingPart=String(!!activePath);}
      onMap?.(state.step===2&&state.build?attachmentSlots().filter(slot=>slot.selected||slot.required||slot.allowed.length).map(slot=>({
        path:slot.path, name:slotName(slot), required:slot.required, installed:!!slot.selected,
        title:slot.selected?title(slot.selected):'Add part on '+title(slot.owner),
        image:slot.selected?picture(item(slot.selected),'weapon-map-thumb'):null,
        active:activePath===slot.path, open:()=>openSlot(slot.path)
      })):[]);
      const steps=make('div','gun-steps');for(const [step,text]of [[1,'Base'],[2,'Attachments'],[3,raid?'Placement':'Equip']]){const b=button(`${String(step).padStart(2,'0')} / ${text}`,()=>{state.step=step;activePath='';render();},'gun-step');b.dataset.step=step;b.disabled=step>1&&!state.build;b.setAttribute('aria-current',state.step===step?'step':'false');steps.append(b);}parent.append(steps);
      const content=make('div','gun-content');content.id='gun-content';parent.append(content);
      if(state.step===1)renderBases(content);else if(state.step===2)renderAttachments(content);else renderFinalize(content);
      const footer=make('div','gun-footer');footer.append(make('p','',raid?'This build belongs to the spawn point, not an NPC preset.':state.dirty?'Build in progress — finalize and equip it before saving the NPC.':state.build?'This build is finalized. Save the NPC preset to write it to the server.':'Choose an installed base that fits at least one NPC equipment slot.'));
      if(state.build)footer.append(button('Discard builder draft',()=>{state.build=null;state.step=1;state.dirty=false;activePath='';render();}));parent.append(footer);scheduleIcons();
    }
    function renderBases(content){
      const bases=data.weapons.filter(id=>R.placements(data,id).length);
      const heading=make('div','gun-section-heading');heading.append(make('h4','','Choose a weapon base'),make('span','',`${bases.length} compatible bases`));content.append(heading);
      const search=make('input','workspace-input');search.id='gun-base-search';search.type='search';search.placeholder='Search weapon bases…';search.setAttribute('aria-label','Search weapon bases');search.value=state.query || '';
      const list=make('div','gun-item-list');list.id='gun-base-list';
      if(raid){const picks=make('div','raid-weapon-quick');for(const [label,term]of [['M4A1','M4A1'],['Glock','Glock'],['UMP','UMP'],['M1911','M1911']])picks.append(button(label,()=>{search.value=term;draw();search.focus();}));content.append(picks);}
      const draw=()=>{const q=search.value.trim().toLowerCase();state.query=search.value;const matches=bases.filter(id=>[title(id),data.items[id]?.shortName,id].join(' ').toLowerCase().includes(q));list.replaceChildren(...matches.map(id=>tile(id,()=>base(id))));if(!matches.length)list.append(make('p','editor-hint','No matching weapon bases.'));scheduleIcons();};
      search.addEventListener('input',draw);content.append(search,list);draw();
    }
    function banner(content){const b=make('div','gun-base-banner');b.append(picture(item(state.build.baseId),'gun-base-picture'),make('strong','',title(state.build.baseId)));content.append(b);}
    function renderAttachments(content){
      banner(content);const build=state.build,slots=attachmentSlots();
      if(activePath){
        const slot=slots.find(s=>s.path===activePath);if(!slot){activePath='';render();return;}
        content.append(button('Back to parts',()=>{activePath='';render();}));
        const h=make('div','gun-section-heading');h.append(make('h4','',label(slot.name)),make('span','',title(slot.owner)));content.append(h);
        const search=make('input','workspace-input');search.type='search';search.id='gun-part-search';search.placeholder='Search compatible parts…';search.setAttribute('aria-label','Search compatible attachments');
        const list=make('div','gun-item-list');list.id='gun-compatible-parts';const allowed=slot.allowed;
        const draw=()=>{const q=search.value.trim().toLowerCase();const matches=allowed.filter(id=>`${title(id)} ${id}`.toLowerCase().includes(q));list.replaceChildren(...matches.map(id=>tile(id,()=>{R.setPart(data,build,slot.parent,slot.name,id);ammo();activePath='';mark();render();})));if(!matches.length)list.append(make('p','editor-hint','No compatible parts match this slot and the current build.'));scheduleIcons();};
        if(slot.selected)content.append(button('Remove attachment and its children',()=>{R.setPart(data,build,slot.parent,slot.name,'');ammo();mark();activePath='';render();}));
        content.append(make('p','gun-compatible-count',`${allowed.length} compatible parts · conflicting parts are excluded`),search,list);search.addEventListener('input',draw);draw();return;
      }
      const browser=make('section','gun-parts-browser');
      const h=make('div','gun-section-heading');
      h.append(make('h4','','Attachment slots'));browser.append(h);
      const chips=make('div','gun-slot-filters');const filters=[
        ['add','Add parts',s=>!s.selected&&(s.allowed.length||s.required)],
        ['mount','Rail / mounts',mountSlot],
        ['installed','Installed',s=>s.selected],
        ['all','All',()=>true]
      ];
      const tabs=filters.map(([key,name,filter])=>{
        const tab=button(name+' · '+slots.filter(filter).length,()=>{slotFilter=key;drawSlots();},'equipment-action');
        tab.dataset.slotFilter=key;chips.append(tab);return tab;
      });
      const search=make('input','workspace-input');search.type='search';search.id='gun-slot-search';search.placeholder='Search slots or parts';search.setAttribute('aria-label','Search attachment slots');search.value=slotQuery;
      const list=make('div','gun-slot-list');list.id='gun-attachment-slots';
      function drawSlots(){
        tabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.slotFilter===slotFilter)));
        const query=search.value.trim().toLowerCase();
        const rows=slots.filter(filters.find(f=>f[0]===slotFilter)?.[2]||filters[0][2])
          .filter(s=>[slotName(s),title(s.owner),s.selected&&title(s.selected),mountSlot(s)&&'rail mount'].filter(Boolean).join(' ').toLowerCase().includes(query))
          .sort((a,b)=>Number(!!a.selected)-Number(!!b.selected)||Number(b.required)-Number(a.required));
        list.replaceChildren();
        for(const slot of rows){
          const b=button('',()=>openSlot(slot.path),'gun-attachment-slot');b.dataset.attachmentPath=slot.path;
          const caption=make('div');
          caption.append(make('strong','',slotName(slot)),make('small','',title(slot.owner)));
          b.append(caption,make('span','',slot.selected?title(slot.selected):slot.allowed.length?'Add part':'No compatible parts'));
          b.disabled=!slot.selected&&!slot.allowed.length;
          if(slot.required&&!slot.selected)b.classList.add('is-missing');
          list.append(b);
        }
        if(!rows.length)list.append(make('p','editor-hint',query?'No slots match your search.':'No slots in this view. Try another filter.'));
      }
      search.addEventListener('input',()=>{slotQuery=search.value;drawSlots();});
      browser.append(chips,search,list);content.append(browser);drawSlots();
      const tools=make('div','gun-build-tools');
      tools.append(button('Factory default',()=>{state.build=R.factory(data,build.baseId);mark();render();}),button('Start with bare base',()=>{state.build={baseId:build.baseId,parts:[],ammoId:''};ammo();mark();render();}));
      content.append(tools);
      renderAmmo(content);const errors=R.errors(data,build);const report=make('div','gun-validation');report.id='gun-validation';
      report.textContent=errors.length?`${errors.length} check(s) remaining. ${errors.slice(0,3).join(' · ')}`:(raid?'All required parts are installed. Ready to place.':'All required parts are installed. Ready to equip.');report.dataset.valid=String(!errors.length);content.append(report);
      content.append(button(raid?'Review placement':'Review & equip →',()=>{state.step=3;render();},'primary-button'));
    }
    function renderAmmo(content){const wrapper=make('label','gun-ammo-field','Ammunition');const select=make('select','workspace-input');select.id='gun-ammo';const choices=R.ammunition(data,state.build);if(!choices.length){const o=make('option','','No compatible ammunition — check the installed parts');o.value='';select.append(o);}for(const id of choices){const o=make('option','',title(id));o.value=id;select.append(o);}select.value=state.build.ammoId || '';select.addEventListener('change',()=>{state.build.ammoId=select.value;mark();render();});wrapper.append(select);content.append(wrapper);}
    function renderFinalize(content){
      banner(content);const summary=make('div','gun-final-summary');summary.append(make('h4','','Finalize your build'),make('p','',`${state.build.parts.length} installed attachments`),make('p','',`Ammo: ${title(state.build.ammoId)}`));content.append(summary);
      if(raid){
        const errors=R.errors(data,state.build);
        const report=make('div','gun-validation');report.id='gun-final-validation';report.dataset.valid=String(!errors.length);
        report.setAttribute('role','status');
        report.textContent=errors.length?errors.join(' · '):'Compatible parts and required slots checked. The assembled build will spawn as one item.';
        const place=button(initialBuild?'Apply changes':'Confirm placement',async()=>{
          place.disabled=true;
          try{await onPlace(structuredClone(state.build));}catch(error){if(!disposed){report.dataset.valid='false';report.textContent=error.message;place.disabled=false;}}
        },'primary-button');
        place.id='finalize-gun';place.disabled=!!errors.length;
        content.append(report,place,button('Edit attachments',()=>{state.step=2;render();}));
        return;
      }
      const destinations=make('div','gun-destinations');const valid=R.placements(data,state.build.baseId);if(!valid.includes(state.destination))state.destination=valid[0] || '';
      for(const slot of R.weaponSlots){const b=button(names[slot],()=>{state.destination=slot;render();},'gun-destination');b.dataset.weaponSlot=slot;b.disabled=!valid.includes(slot);b.setAttribute('aria-pressed',String(state.destination===slot));b.title=b.disabled?'This weapon is not compatible with this equipment slot.':`Equip in ${names[slot]}`;destinations.append(b);}content.append(destinations);
      const errors=R.errors(data,state.build,state.destination);const report=make('div','gun-validation');report.id='gun-final-validation';report.dataset.valid=String(!errors.length);report.textContent=errors.length?errors.join(' · '):'Compatible parts, required slots, ammunition, and destination checked.';content.append(report);
      const equip=button('Finalize & equip',()=>{draft.weaponBuilds ||= {};draft.weaponBuilds[state.destination]=structuredClone(state.build);delete draft.equipment[state.destination];state.dirty=false;changed();onEquip(state.destination);render();},'primary-button');equip.id='finalize-gun';equip.disabled=!!errors.length;content.append(equip);
      if(!state.dirty&&draft.weaponBuilds?.[state.destination])content.append(make('p','gun-equipped-message',`Equipped · ${names[state.destination]}. Save the NPC preset to apply it in game.`));
      content.append(button('← Edit attachments',()=>{state.step=2;render();}));
    }
    return {open:async(slot)=>{await loading;if(!data||disposed)return;if(draft.weaponBuilds?.[slot]){state.build=structuredClone(draft.weaponBuilds[slot]);state.destination=slot;state.step=2;state.dirty=false;}render();},dispose:()=>{disposed=true;}};
  };
})();
