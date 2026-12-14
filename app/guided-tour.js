(() => {
  const key = 'generator-tour-v1';
  const pages = [
    ['Setup','Connect your SPT folder','Choose your main SPT folder or its SPT_Runtime folder. The app verifies the server version before you continue.', '#gallery-folder'],
    ['Setup','Install and verify the companion','On the launch screen, close SPT and use Install companion. Rescan checks for missing files. Reinstall and Update preserve saved creations that are still on disk.', '#home-companion'],
    ['Setup','Choose a workspace','These five cards are the starting point. The Workspaces button returns here. Use the chapter picker below to jump through this guide.', '.workspace-home-grid'],
    ['Items','Find a base item','In Item Workshop, filter the stash by category or search by name. Select an item, then clone it to create a new item without changing the original.', '.item-stash-browser', 'items'],
    ['Items','Inspect and edit your clone','Use the familiar stat groups. Backpack capacity is a grid; medical effects have timing and strength. Open All properties for settings not shown in the main editor.', '#generation-editor','items'],
    ['Items','Appearance and distribution','Use Model & Appearance for previews, Blender export or a compatible replacement. Economy controls price and offers; Loot Pool Distribution controls where the item can turn up. A model preview is not an in-raid test.', '#generation-editor','items'],
    ['Characters','Create an NPC preset','Pick a base NPC, then clone it. Change identity, clothing, health or behavior on the new preset. The original archetype is not changed.', '.npc-directory','bots'],
    ['Characters','Build a loadout','In Equipment, select a gear slot and choose from compatible items. Gun Builder only shows compatible parts for the selected mount. Review behavior, followers and deployment before saving.', '#generation-editor','bots'],
    ['Traders and quests','Build a trader','Create a trader from a base. Set identity, loyalty tiers, and assortment. An imported TraderGen pack can be reviewed before writing it into your destination.', '.trader-gallery','traders'],
    ['Traders and quests','Create or migrate quests','Open the trader’s Quests tab. Add unlock rules, objectives and rewards. Imported quests with missing items or zones need fixing in Review migration before they are ready.', '#generation-editor','traders'],
    ['Traders and quests','Check your quest chain','Open Quest Tree from the trader to inspect prerequisites and follow-up quests. Use it to spot unintended unlock order before testing the chain in SPT.', '#generation-editor','traders'],
    ['Raids','Choose a map and a pack','Open Raid Editor. Select your map and create or choose a pack. Vanilla is the unchanged baseline; a draft pack is not active in SPT.', '.raid-workspace','raid'],
    ['Raids','Place and inspect changes','Open the map viewer to place props, loot and supported interactables or lighting. Check position, rotation, and scale; test supported changes in a disposable raid.', '.raid-workspace','raid'],
    ['Raids','Save, publish, and test','Save Pack keeps the edit. Publish makes supported changes available for the game. Select the published pack in SPT and check the result; saving a draft alone does not deploy it.', '.raid-workspace','raid'],
    ['Zones','Build WTT quest zones','Use WTT Zone System for supported quest areas. Verify your WTT dependency, map and stable zone ID. Save and deploy the zone, then point your quest objective at it.', '.zone-workspace-panel','zones'],
    ['Finish','Check the server result','Save your real creation, restart SPT and reconnect the game. Check Refresh status for load errors and test on a spare profile. This tour did not save or publish anything.', null],
  ];
  const get = id => document.getElementById(id);
  const panel = get('generator-tour');
  let index = 0, highlighted = null, frame = 0;
  const local = value => { try { if (value) localStorage.setItem(key,value); return localStorage.getItem(key); } catch { return null; } };
  const overlay = get('tour-spotlight'), shade = get('tour-shade'), ring = get('tour-ring');
  const viewportResize = new ResizeObserver(() => schedulePosition());
  const schedulePosition = () => { if (!panel.hidden && !frame) frame = requestAnimationFrame(findTarget); };
  function clearHighlight() {
    if (highlighted) { highlighted.classList.remove('generator-tour-target'); viewportResize.unobserve(highlighted); }
    highlighted = null;
  }
  const visible = selector => selector && [...document.querySelectorAll(selector)].find(node => {
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
      r.left < innerWidth && r.top < innerHeight && getComputedStyle(node).visibility === 'visible';
  });
  function findTarget() {
    frame = 0;
    if (panel.hidden || get('folder-dialog').open) {
      overlay.setAttribute('hidden','');
      clearHighlight();
      delete panel.dataset.anchored;
      return;
    }
    const route = pages[index][4], active = get('generation-workspace').dataset.kind;
    const target = (!route || route === active ? visible(pages[index][3]) : null)
      || (route && (visible('[data-home-kind="'+route+'"]') || visible('[data-trader-nav="'+route+'"]'))) || null;
    if (target !== highlighted) {
      clearHighlight();
      if (target) { highlighted = target; viewportResize.observe(target); }
    }
    overlay.removeAttribute('hidden');
    const w = innerWidth, h = innerHeight;
    const outer = 'M0 0H'+w+'V'+h+'H0Z';
    if (!target) {
      shade.setAttribute('d',outer);
      ring.setAttribute('hidden','');
      delete panel.dataset.anchored;
      return;
    }
    const r = target.getBoundingClientRect(), pad=5;
    const left = Math.max(2,r.left-pad), right = Math.min(w-2,r.right+pad);
    const top = Math.max(2,r.top-pad), bottom = Math.min(h-2,r.bottom+pad);
    shade.setAttribute('d',outer+' M'+left+' '+top+'H'+right+'V'+bottom+'H'+left+'Z');
    for (const [attr,val] of [['x',left],['y',top],['width',right-left],['height',bottom-top]]) ring.setAttribute(attr,val);
    ring.removeAttribute('hidden');
    const {width:pw,height:ph}=panel.getBoundingClientRect(), edge=12, gap=16;
    const clamp = (n,max) => Math.max(edge,Math.min(n,max-edge));
    const centerY = clamp((top+bottom-ph)/2,h-ph), centerX=clamp((left+right-pw)/2,w-pw);
    const positions = [
      {x:right+gap,y:centerY,free:w-right-gap-pw},
      {x:left-gap-pw,y:centerY,free:left-gap-pw},
      {x:centerX,y:bottom+gap,free:h-bottom-gap-ph},
      {x:centerX,y:top-gap-ph,free:top-gap-ph},
    ];
    const fits = positions.find(p=>p.free>=edge) || positions.sort((a,b)=>b.free-a.free)[0];
    panel.style.setProperty('--tour-x',clamp(fits.x,w-pw)+'px');
    panel.style.setProperty('--tour-y',clamp(fits.y,h-ph)+'px');
    panel.dataset.anchored='true';
  }
  const observer = new MutationObserver(schedulePosition);
  pages.forEach(([chapter,title], value) => get('tour-chapter').add(new Option(chapter + ' / ' + title, String(value))));
  function render() {
    const [chapter,title,description,,route] = pages[index];
    get('tour-step').textContent = chapter + ' · ' + (index+1) + ' / ' + pages.length;
    get('tour-title').textContent = title;
    get('tour-description').textContent = description;
    get('tour-back').disabled = index === 0;
    get('tour-next').textContent = index === pages.length - 1 ? 'Finish' : 'Next';
    get('tour-chapter').value = String(index);
    get('tour-open').hidden = !route;
    get('tour-open').disabled = !state.saved?.valid;
    const card = route && document.querySelector('[data-home-kind="'+route+'"]');
    get('tour-open').textContent = card?.getAttribute('aria-label') || 'Open workspace';
    findTarget();
  }
  function end(value) {
    local(value);
    panel.hidden = true;
    observer.disconnect();
    viewportResize.disconnect();
    overlay.setAttribute('hidden','');
    delete panel.dataset.anchored;
    window.removeEventListener('resize',schedulePosition);
    window.removeEventListener('scroll',schedulePosition,true);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    clearHighlight();
    get('tour-launch').setAttribute('aria-expanded','false');
    get('tour-launch').focus({preventScroll:true});
  }
  function start() {
    local('started');
    delete get('tour-launch').dataset.invited;
    index = 0;
    panel.hidden = false;
    get('tour-launch').setAttribute('aria-expanded','true');
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','data-view','data-kind','open']});
    viewportResize.observe(panel);
    window.addEventListener('resize',schedulePosition);
    window.addEventListener('scroll',schedulePosition,true);
    render();
    get('tour-title').focus({preventScroll:true});
  }
  get('tour-launch').addEventListener('click',() => panel.hidden ? start() : end('skipped'));
  get('tour-back').addEventListener('click',() => { if(index){index--;render();} });
  get('tour-next').addEventListener('click',() => { if(index===pages.length-1) end('completed');else{index++;render();} });
  get('tour-skip').addEventListener('click',() => end('skipped'));
  get('tour-chapter').addEventListener('change',event => {index=Number(event.target.value);render();});
  get('tour-open').addEventListener('click',() => {
    const route = pages[index][4];
    if(route && state.saved?.valid) document.querySelector('[data-home-kind="'+route+'"]')?.click();
  });
  panel.addEventListener('keydown',event => {if(event.key==='Escape'){event.stopPropagation();end('skipped');}});
  const announce = () => {
    if (panel.hidden && (!local() || state.forceTutorial) && !get('folder-dialog').open) {
      state.forceTutorial = false;
      start();
      return;
    }
    if (!panel.hidden) render();
  };
  window.addEventListener('spt:ready',announce);
  window.addEventListener('spt:connected',announce);
  get('folder-dialog').addEventListener('close',announce);
})();
