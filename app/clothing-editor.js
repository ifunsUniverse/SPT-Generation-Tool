(() => {
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  window.mountClothingEditor=({parent,catalog,draft,changed,preview})=>{
    const labels={body:'Tops',feet:'Bottoms',hands:'First-person sleeves'};
    let part='body';const wardrobe=catalog.clothing || [];
    const header=make('div','wardrobe-header');header.append(make('h3','','Clothing wardrobe'),make('p','editor-hint','Every installed outfit is available here, across all NPC factions.'));
    const summary=make('div','wardrobe-summary');summary.id='wardrobe-summary';
    const tabs=make('div','wardrobe-parts');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Clothing part');
    for(const [key,label]of Object.entries(labels)){const b=make('button','wardrobe-part',label);b.type='button';b.dataset.part=key;b.addEventListener('click',()=>{part=key;search.value='';render();});tabs.append(b);}
    const searchLabel=make('label','visually-hidden','Search clothing');searchLabel.htmlFor='clothing-search';
    const search=make('input','workspace-input');search.id='clothing-search';search.type='search';search.placeholder='Search clothing, faction, or ID…';
    const count=make('p','wardrobe-count');count.id='clothing-count';
    const list=make('div','wardrobe-list');list.id='clothing-list';list.setAttribute('aria-label','Installed clothing');
    const note=make('p','editor-hint wardrobe-note');note.textContent='Tops and bottoms update the live model. Sleeves/hands affect the first-person view; the third-person hands follow the selected top.';
    const compatibility=make('p','wardrobe-compatibility');compatibility.textContent='Special and infected outfits can use different skeletons. Cross-skeleton combinations may need client compatibility support in game, even when the preview can display them.';
    const reset=make('button','secondary-button','Reset to base clothing');reset.type='button';reset.addEventListener('click',()=>{draft.appearance={};changed();preview(draft.appearance);render();});
    parent.append(header,summary,tabs,searchLabel,search,count,list,note,compatibility,reset);
    function choose(id){draft.appearance ||= {};if(id)draft.appearance[part]=id;else delete draft.appearance[part];
      if(part==='body'){const selected=wardrobe.find(c=>c.id===id);if(selected?.hands)draft.appearance.hands=selected.hands;else delete draft.appearance.hands;}
      changed();preview(draft.appearance);render();}
    function render(){
      for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.part===part));
      summary.replaceChildren(...Object.entries(labels).map(([key,label])=>{const row=make('div');row.append(make('span','',label),make('strong','',wardrobe.find(c=>c.id===draft.appearance?.[key])?.name || 'Inherited from base NPC'));return row;}));
      const term=search.value.trim().toLowerCase(),all=wardrobe.filter(c=>c.part===part),matches=all.filter(c=>`${c.name} ${c.internalName} ${c.id} ${c.sides.join(' ')}`.toLowerCase().includes(term));
      count.textContent=`${matches.length} / ${all.length} ${labels[part].toLowerCase()}`;
      const inherit=make('button','wardrobe-option');inherit.type='button';inherit.setAttribute('aria-pressed',String(!draft.appearance?.[part]));inherit.append(make('strong','','Inherit base NPC clothing'),make('small','','Keep the original appearance pool'));inherit.addEventListener('click',()=>choose(''));
      list.replaceChildren(inherit,...matches.map(c=>{const b=make('button','wardrobe-option');b.type='button';b.dataset.clothing=c.id;b.setAttribute('aria-pressed',String(draft.appearance?.[part]===c.id));b.append(make('strong','',c.name),make('small','',`${c.sides.join(' / ') || 'Shared'} · ${c.id}`));b.addEventListener('click',()=>choose(c.id));return b;}));
      if(!matches.length)list.append(make('p','editor-hint','No matching clothing. Try another name or faction.'));
    }
    search.addEventListener('input',render);render();
  };
})();
