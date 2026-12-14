(() => {
  const names = { bots: 'Bot presets', encounters: 'Story encounters', items: 'Player items', traders: 'Traders', quests: 'Quests', raid: 'Raid editor', zones: 'Quest zones' };
  const single = { bots: 'bot preset', encounters: 'story encounter', items: 'item', traders: 'trader', quests: 'quest', raid: 'map point', zones: 'quest zone' };
  const configurations = {
    bots: { group: 'bots', title: 'Bot Gen', label: 'BOT PRESETS', library: 'Bot library', description: 'Create and manage your custom bot presets.', headline: 'Build your next encounter.', introduction: 'Choose a base role and give your bots their own identity, equipment, and generation rules.', action: 'Create a bot preset', icon: 'bot', features: [['Choose a role', 'Start from a bot role in your installation.'], ['Make it your own', 'Set names, levels, health, and equipment.'], ['Send it to Tarkov', 'Save the preset directly to your server mod.']] },
    encounters: { group: 'bots', title: 'Story Encounters', label: 'STORY ENCOUNTERS', library: 'Encounter library', description: 'Connect a rare item to a sequence of NPC encounters.', headline: 'A discovery can change the next raids.', introduction: 'Choose a custom item with random loot distribution and three saved squad leaders for the escalating hunt.', action: 'Create a story encounter', icon: 'bot', features: [['Choose the discovery', 'Use a custom item distributed through loot pools.'], ['Choose the hunters', 'Assign a leader preset to each stage.'], ['Track survival', 'The encounter advances on successful extraction.']] },
    items: { group: 'items', title: 'Item Gen', label: 'PLAYER ITEMS', library: 'Item library', description: 'Create player items from your installation’s handbook.', headline: 'Give your next item an identity.', introduction: 'Start from a playable handbook item, customize its properties, and save your own version.', action: 'Create an item', icon: 'item', features: [['Choose a source', 'Search the playable items in your handbook.'], ['Customize the details', 'Set names, prices, and item properties.'], ['Use it in your world', 'Add saved items to trader offers and quests.']] },
    traders: { group: 'traders', title: 'Trader Gen', label: 'TRADERS', library: 'Trader library', description: 'Build your traders, their inventory, and their stories.', headline: 'Build your corner of Tarkov.', introduction: 'Give a trader a new identity, create their inventory, and use Custom quests to build their story.', action: 'Create a trader', icon: 'trader', features: [['Create a trader', 'Start from a stock trader and portrait.'], ['Stock the shelves', 'Set prices, stock, loyalty, and unlocks.'], ['Build their story', 'Create tasks in the Custom quests tab.']] },
    quests: { group: 'traders', title: 'Trader Gen', label: 'CUSTOM QUESTS', library: 'Quest library', description: 'Create custom quests for your stock and generated traders.', headline: 'Give your trader a story.', introduction: 'Create handover, elimination, and survival tasks, then connect them to a trader and meaningful rewards.', action: 'Create a quest', icon: 'trader', features: [['Choose a quest giver', 'Use a stock trader or one you created.'], ['Set the objectives', 'Combine tasks, locations, and prerequisites.'], ['Reward the player', 'Offer XP, money, standing, and custom items.']] },
    raid: { group: 'raid', title: 'Raid Editor', label: 'MAP AUTHORING', library: 'Scene hierarchy', description: 'Place and inspect authored raid content from a live in-game editor session.', headline: '', introduction: '', action: '', icon: 'bot', features: [] },
    zones: { group: 'zones', title: 'WTT Zone System', label: 'QUEST ZONES', library: 'Zone library', description: 'Manage zones created in Raid Editor and enable them for quests.', headline: '', introduction: '', action: '', icon: 'zone', features: [] }
  };
  const freshSpaces = () => Object.fromEntries(Object.keys(names).map(kind => [kind, { draft: null, dirty: false, query: '', scroll: 0 }]));
  const ws = { data: null, kind: 'bots', draft: null, draftKind: null, dirty: false, saving: false, server: null, spaces: freshSpaces() };
  ws.botPage = 'gallery';
  let botTab = 'identity';
  let traderTab = 'general';
  let questReturnTraderId = null;
  let itemEditorTab='details';
  let equipmentPreviewEnabled=localStorage.getItem('spt-equipment-preview')==='on';
  const sourceState = { selected: 'assault', category: 'All types', query: '' };
  let disposeBotSource;
  let botGallery;
  let followerGallery;
  let followerLeader=null;
  let disposeEquipment;
  let disposeVoice;
  let disposeNpcEditorTools;
  let disposeItemCatalog;
  let disposeRaidEditor;
  let disposeZoneWorkspace;
  let history=null;
  let storyAssets=null;
  const storyAssetOpen=()=>ws.kind==="encounters"&&!!storyAssets;
  const itemBrowse={selected:null,query:'',category:''};
  function clearBotSource() {
    disposeNpcEditorTools?.();disposeNpcEditorTools=null;
    disposeRaidEditor?.();disposeRaidEditor=null;
    disposeZoneWorkspace?.();disposeZoneWorkspace=null;
    followerGallery?.dispose();followerGallery=null; disposeVoice?.();disposeVoice=null; botGallery?.dispose();botGallery=null;
    const closeCatalog=disposeItemCatalog;disposeItemCatalog=null;
    try{closeCatalog?.();}catch(error){console.error('Item browser cleanup failed:',error);}
    disposeEquipment?.();disposeEquipment=null;disposeBotSource?.();disposeBotSource=null;
  }
  async function showBotGallery(){if(!await leave())return;ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;ws.botPage='gallery';followerLeader=null;renderWorkspace();}
  async function showTraderGallery(){if(!await leave())return;ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;renderWorkspace();}
  function showBotSource() { ws.botPage = 'source'; renderWorkspace(); }
  const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
  const button = (text, action, className = 'secondary-button') => { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', action); return b; };
  const id = () => [...crypto.getRandomValues(new Uint8Array(12))].map(v => v.toString(16).padStart(2, '0')).join('');
  function resetHistory(){history=ws.draft?{id:ws.draft.id,baseline:structuredClone(ws.draft),current:structuredClone(ws.draft),undo:[],redo:[]}:null;}
  function updateEditActions(){
    for(const b of document.querySelectorAll('[data-edit-action]'))b.disabled=ws.saving || (b.dataset.editAction==='undo'?!history?.undo.length:b.dataset.editAction==='redo'?!history?.redo.length:false);
    const saveNote=$('item-editor-save-note');
    if(saveNote)saveNote.textContent=ws.saving?'Saving to your SPT server…':ws.dirty?'Draft changes haven’t been saved to your SPT server.':ws.draft?.revision?'Saved to your SPT server.':'This item has not been saved to your SPT server.';
    if($('draft-state'))$('draft-state').textContent=ws.dirty?'UNSAVED CHANGES':ws.draft?.revision?'SAVED ? r'+ws.draft.revision:($('draft-state').classList.contains('q-pill')?'New draft':'NEW GENERATION');
    window.spt.setUnsavedChanges?.(ws.dirty || storyAssetOpen()&&storyAssets.caseDirty || window.raidEditorDirty?.() || Object.entries(ws.spaces).some(([kind,space])=>kind!==ws.kind&&(space.dirty||space.storyAssets?.caseDirty)));
  }
  const setDirty = () => {
    if(!history||history.id!==ws.draft?.id)resetHistory();
    if(history&&JSON.stringify(history.current)!==JSON.stringify(ws.draft)){history.undo.push(history.current);if(history.undo.length>60)history.undo.shift();history.redo=[];history.current=structuredClone(ws.draft);}
    ws.dirty=!!history&&JSON.stringify(history.baseline)!==JSON.stringify(ws.draft);updateEditActions();
  };
  const leave = async () => !ws.dirty || (await window.spt.confirmDiscard())===true;
  function restoreHistory(direction){
    if(ws.saving||!history?.[direction].length)return;
    history[direction==='undo'?'redo':'undo'].push(structuredClone(ws.draft));ws.draft=structuredClone(history[direction].pop());history.current=structuredClone(ws.draft);
    ws.dirty=JSON.stringify(history.baseline)!==JSON.stringify(ws.draft);renderWorkspace();updateEditActions();
  }
  async function cancelEdit(){if(ws.saving||!await leave())return;if(storyAssetOpen()){closeStoryAssetEditor();return;}ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;ws.spaces[ws.kind]={draft:null,dirty:false,query:ws.kind==='traders'?$('library-search').value:'',scroll:0};if(ws.kind==='bots')ws.botPage='gallery';if(ws.kind==='quests'){await returnToTraderQuests();return;}renderWorkspace();updateEditActions();}
  async function returnToTraderQuests() {
    const trader = ws.data?.document.traders.find(entry => entry.id === questReturnTraderId);
    await open('traders');
    if (!trader) return;
    traderTab = 'quests';
    if (!ws.draft || ws.draft.id !== trader.id) await edit('traders', trader);
    else renderEditor();
  }
  function editActions(parent){const actions=el('div','edit-actions');for(const [key,label]of [['undo','Undo'],['redo','Redo'],['cancel','Cancel editing']]){const b=button(label,()=>key==='cancel'?cancelEdit():restoreHistory(key));b.dataset.editAction=key;actions.append(b);}parent.append(actions);updateEditActions();return actions;}
  function itemCatalog(parent){
    const mounted=window.mountItemCatalog({parent,catalog:ws.data.catalog,items:ws.data.document.items.filter(d=>!d.storyWorkspace),state:itemBrowse,installation:ws.server,
      select:item=>edit('items',item),create:source=>newDraft('items',null,source),remove:item=>removeSaved('items',item)});disposeItemCatalog=mounted.dispose;
  }
  const check = result => { if (!result?.ok) throw new Error(result?.message || 'The operation could not be completed.'); return result; };
  async function removeSaved(kind,definition){
    if(ws.saving||!definition||!await leave())return;
    if(await window.spt.confirmDelete({kind,name:definition.name})!==true)return;
    ws.saving=true;
    try{
      const result=check(await window.spt.deleteDefinition({kind,id:definition.id,expectedRevision:definition.revision,expectedDocumentRevision:ws.data.document.revision}));
      ws.data.document=result.document;ws.data.status=result.status;
      if(ws.draft?.id===definition.id){ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;}
      renderWorkspace();toast(`${definition.name} deleted. Restart SPT to apply the change.`);
    }catch(error){toast(error.message,true);}
    finally{ws.saving=false;updateEditActions();}
  }
  const itemOptions = () => [...ws.data.catalog.items, ...ws.data.document.items.map(d => ({ ...d, name: `${d.name} (custom)` }))];
  const traderOptions = () => [...ws.data.catalog.traders, ...ws.data.document.traders.map(t => ({ id: t.id, name: `${t.nickname} (custom)`,loyaltyLevels:ws.data.catalog.traders.find(n=>n.id===t.cloneFrom)?.loyaltyLevels||1 }))];
  const questOptions = () => [...ws.data.catalog.quests, ...ws.data.document.quests.map(q => ({ id: q.id, name: `${q.name} (custom)` }))];

  function rememberWorkspace() {
    ws.spaces[ws.kind] = { draft: ws.draft, draftKind: ws.draftKind, storyAssets: storyAssetOpen()?storyAssets:null, dirty: ws.dirty, query: $('library-search').value, scroll: $('generation-editor').scrollTop, libraryScroll: document.querySelector('.library')?.scrollTop || 0, history };
  }
  function closeMenu(restoreFocus = true) {
    $('generator-menu').hidden = true;
    $('generator-menu-backdrop').hidden = true;
    $('generator-menu-toggle').setAttribute('aria-expanded', 'false');
    $('generator-menu-toggle').setAttribute('aria-label', 'Open generator menu');
    $('generator-menu-toggle').title = 'Open generator menu';
    document.querySelector('main').inert = false;
    if (restoreFocus && document.body.dataset.view === 'workspace') $('generator-menu-toggle').focus({ preventScroll: true });
  }
  function openMenu() {
    if (document.body.dataset.view !== 'workspace') return;
    $('generator-menu').hidden = false;
    $('generator-menu-backdrop').hidden = false;
    $('generator-menu-toggle').setAttribute('aria-expanded', 'true');
    $('generator-menu-toggle').setAttribute('aria-label', 'Close generator menu');
    $('generator-menu-toggle').title = 'Close generator menu';
    document.querySelector('main').inert = true;
    const selected = document.querySelector(`.workspace-nav[data-kind="${configurations[ws.kind].group}"]`);
    (selected || $('generator-menu-close')).focus({ preventScroll: true });
  }
  function workspaceHeader() {
    const config = configurations[ws.kind];
    document.body.dataset.workshopShell = config.group;
    document.body.dataset.traderShell = String(config.group === 'traders' || config.group === 'items');
    document.body.dataset.itemShell = String(config.group === 'items');
    for (const nav of document.querySelectorAll('[data-trader-nav]')) {
      if (nav.dataset.traderNav === config.group) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
    document.querySelectorAll('[data-workspace-shortcut]').forEach(b=>b.setAttribute('aria-current',b.dataset.workspaceShortcut===config.group?'page':'false'));
    $('generation-workspace').dataset.generator = config.group;
    $('generation-workspace').dataset.kind = ws.kind;
    $('workspace-eyebrow').textContent = `${config.title.toUpperCase()} / YOUR WORKSPACE`;
    $('workspace-title').textContent = config.title;
    const modStatus = ws.data?.catalog.modStatus;
    $('workspace-description').textContent = config.description + (modStatus?.backport
      ? modStatus.synced ? ' · WTT content synced.'
        : modStatus.snapshotAvailable ? ' · Using the last server catalog; restart SPT and refresh to include later mod changes.'
        : ' · WTT detected: start the updated server once, then refresh to sync its content.'
      : '');
    $('breadcrumb-current').textContent = ws.kind === 'quests' ? 'Trader Gen / Custom quests' : ws.kind==='encounters'?'Character Workshop / Story encounters':config.title;
    $('library-heading').textContent = config.library;
    $('library-scope').textContent = config.label;
    $('library-search').placeholder = `Find a ${single[ws.kind]}…`;
    $('library-search').setAttribute('aria-label', `Search ${names[ws.kind].toLowerCase()}`);
    $('character-sections').hidden = config.group !== 'bots';
    document.querySelectorAll('.workspace-nav').forEach(nav => {
      const selected = nav.dataset.kind === config.group;
      nav.classList.toggle('active', selected);
      if (selected) nav.setAttribute('aria-current', 'page'); else nav.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-rail-kind]').forEach(nav => {
      if (nav.dataset.railKind === config.group) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    });
    for (const kind of ['bots', 'encounters']) {
      $(`tab-${kind}`).setAttribute('aria-selected', String(ws.kind === kind));
      $(`tab-${kind}`).tabIndex = ws.kind === kind ? 0 : -1;
    }
    const panel = $('generator-panel');
    if (config.group === 'bots') { panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', `tab-${ws.kind}`); }
    else { panel.removeAttribute('role'); panel.removeAttribute('aria-labelledby'); }
    if (ws.data) {
      for (const count of document.querySelectorAll('.generator-count')) count.textContent = String((count.dataset.group==='bots'||count.dataset.group==='items'?ws.data.document[count.dataset.group].filter(d=>!d.storyWorkspace).length:ws.data.document[count.dataset.group].length) + (count.dataset.group === 'traders' ? ws.data.document.quests.length : 0));
      if($('encounter-tab-count'))$('encounter-tab-count').textContent = ws.data.document.encounters.length;
    }
  }
  function renderWorkspace() {
    clearBotSource();
    workspaceHeader();
    $('generator-panel').classList.toggle('raid-workspace',ws.kind==='raid');
    $('generator-panel').classList.toggle('zone-workspace-panel',ws.kind==='zones');
    $('generator-panel').dataset.editorOpen = String(!!ws.draft && ['items','bots','traders','quests'].includes(ws.draftKind));
    $('library-search').hidden=['raid','zones'].includes(ws.kind);$('library-scope').hidden=['raid','zones'].includes(ws.kind);
    if(ws.kind==='raid'){renderRaidEditor();status();updateEditActions();return;}
    if(ws.kind==='zones'){
      $('generation-list').replaceChildren();$('new-buttons').replaceChildren();$('library-total').textContent='';
      disposeZoneWorkspace=window.mountZoneWorkspace({parent:$('generation-editor'),openRaidEditor:()=>open('raid')});
      status();updateEditActions();return;
    }
    library();
    $('generation-workspace').dataset.storyEditor=storyAssetOpen()?(ws.draftKind||'library'):'';
    if(storyAssetOpen()&&!ws.draft){renderStoryAssets($('generation-editor'));status();updateEditActions();return;}
    const source = ws.kind === 'bots' && ws.botPage === 'source';
    $('generation-workspace').dataset.botPage = source ? 'source' : ws.kind==='bots'&&ws.botPage==='gallery'?'gallery':'editor';
    if (source) {
      $('generation-editor').replaceChildren();
      disposeBotSource = window.mountBotSource({ parent: $('generation-editor'), bots: ws.data.catalog.bots.filter(b=>!followerLeader||b.id!==followerLeader.baseRole), state: sourceState,
        savedCount: ws.data.document.bots.filter(d=>!d.storyWorkspace).length,
        clone: role => newDraft('bots', role),
        openLibrary: showBotGallery
      });
    } else if (ws.kind==='bots'&&ws.botPage==='gallery') dashboard();else if (ws.draft) renderEditor(); else dashboard();
    status();updateEditActions();
  }

  function renderRaidEditor(){
    $('generation-list').replaceChildren();$('new-buttons').replaceChildren();$('library-total').textContent='';
    disposeRaidEditor=window.mountRaidEditor({parent:$('generation-editor'),catalog:ws.data.catalog,document:ws.data.document});
  }

  function field(parent, key, label, value, apply, options = {}) {
    const wrapper = el('div', 'editor-field'); const lbl = el('label', '', label); lbl.htmlFor = `edit-${key}`;
    let input;
    if (options.choices) {
      input = el('select', 'workspace-input');
      for (const choice of options.choices) { const option = el('option', '', choice.name ?? choice); option.value = choice.id ?? choice; input.append(option); }
    } else input = el(options.multiline ? 'textarea' : 'input', 'workspace-input');
    input.id = `edit-${key}`; input.value = value ?? '';
    if (!options.choices && !options.multiline) input.type = options.type || 'text';
    if (options.type === 'number') { input.min = options.min ?? 0; input.max = options.max ?? 1e10; input.step = options.step ?? 1; }
    if (options.required) input.required = true;
    if (options.multiline) input.rows = options.rows || 3;
    if (options.readonly) input.readOnly = true;
    let validationMessage;
    if (options.trimRequired) {
      validationMessage = el('p', 'editor-field-error', `${label} is required.`);
      validationMessage.id = `edit-${key}-error`;
      validationMessage.hidden = true;
      input.setAttribute('aria-describedby', validationMessage.id);
      const validate = () => {
        const invalid = !input.value.trim();
        input.setCustomValidity(invalid ? `${label} is required.` : '');
        input.setAttribute('aria-invalid', String(invalid));
        validationMessage.hidden = !invalid;
      };
      input.addEventListener('blur', validate);
      input.addEventListener('invalid', validate);
      input.addEventListener('input', () => { if (!validationMessage.hidden) validate(); });
    }
    input.addEventListener(options.choices ? 'change' : 'input', () => { apply(options.type === 'number' ? (input.value === '' ? NaN : Number(input.value)) : input.value); setDirty(); });
    wrapper.append(lbl, input); if (validationMessage) wrapper.append(validationMessage); if (options.hint) wrapper.append(el('p', 'editor-hint', options.hint)); parent.append(wrapper); return input;
  }
  function picker(parent, key, label, collection, value, apply, optional = false) {
    const wrapper = el('div', 'editor-field picker-field'); const lbl = el('label', '', label); lbl.htmlFor = `edit-${key}`;
    const input = el('input', 'workspace-input'); input.id = `edit-${key}`; input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false;
    input.placeholder = optional ? 'None' : 'Search by name or paste an ID…'; input.required = !optional;
    const list = el('datalist'); list.id = `options-${key}`; input.setAttribute('list', list.id);
    const current = collection.find(v => v.id === value); input.value = current ? `${current.name} [${current.id}]` : value || '';
    const update = () => {
      const term = input.value.toLowerCase();
      const options = collection.filter(v => `${v.name} ${v.id}`.toLowerCase().includes(term)).slice(0, 50);
      list.replaceChildren(...options.map(v => { const option = el('option'); option.value = `${v.name} [${v.id}]`; return option; }));
    };
    input.addEventListener('input', () => {
      const raw = input.value.trim(); const match = /\[([a-f0-9]{24})\]$/.exec(raw);
      const candidate = match?.[1] || collection.find(v => v.id === raw || v.name.toLowerCase() === raw.toLowerCase())?.id || raw;
      apply(candidate); setDirty(); update();
    });
    input.addEventListener('focus', () => { if (input.value.includes('[')) input.select(); update(); });
    update(); wrapper.append(lbl, input, list); parent.append(wrapper); return input;
  }
  function section(parent, title, description) { const s = el('section', 'editor-section'); s.append(el('h3', '', title)); if (description) s.append(el('p', 'editor-hint', description)); parent.append(s); return s; }
  function row(parent, remove) { const r = el('div', 'collection-row'); const fields = el('div', 'row-fields'); r.append(fields, button('×', () => { remove(); r.remove(); setDirty(); }, 'remove-row')); parent.append(r); return fields; }
  function error(message) { const target = $('editor-error'); if (target) { target.textContent = message; target.hidden = false; target.scrollIntoView({ block: 'nearest' }); } else toast(message, true); }
  function status() {
    const s = ws.data.status;
    $('connection-status').textContent = `SPT ${state.saved?.displayVersion || ''} INSTALLED`.trim();
    $('active-workshop-status').textContent = configurations[ws.kind].title.toUpperCase();
    $('companion-title').textContent = !s.installed ? 'Connect your content to the server' : s.runtime?.success === false ? 'The server reported a content error' : s.restartRequired ? 'Saved content is waiting for a server restart' : `Revision ${s.documentRevision} loaded by the server`;
    $('companion-description').textContent = !s.installed ? 'Install the companion once. Every save will then write directly into its content folder.' : s.runtime?.success === false ? s.runtime.error : s.restartRequired ? 'Restart your SPT server, then reconnect the game to use the latest content.' : 'Your saved generations match the last successful server load.';
    $('install-companion').hidden = s.installed && (!s.clientRequired || !s.clientAvailable || s.clientInstalled);
    $('install-companion').textContent = s.updateRequired ? 'Update companions' : s.clientRequired ? 'Install companions' : 'Install server companion';
    if (s.updateRequired) {
      $('companion-title').textContent = 'Update your server companion';
      $('companion-description').textContent = 'Install the bundled update to load the latest generated content. Saved generations are preserved.';
    }
    if(s.installed&&s.clientRequired&&s.clientAvailable&&!s.clientInstalled){$('companion-title').textContent='Install the in-game client companion';$('companion-description').textContent='Install companions to enable in-raid editing and player relationship behavior.';}
    if (s.companionState && s.companionState !== 'ready') {
      const [title, description, action] = companionCopy(s);
      $('companion-title').textContent = title;
      $('companion-description').textContent = description;
      $('install-companion').hidden = !s.canInstall;
      if (action) $('install-companion').textContent = action;
    }
    $('companion-banner').dataset.state = s.runtime?.success === false ? 'error' : s.installed ? (s.restartRequired ? 'pending' : 'ready') : 'missing';
    if ($('save-generation')) $('save-generation').disabled = !s.installed || ws.saving || $('save-generation').dataset.propertiesLoading==='true';
  }
  async function load(refresh = false) {
    try {
      $('refresh-workspace').disabled = true;
      ws.data = check(await (refresh ? window.spt.refreshWorkspace() : window.spt.getWorkspace()));
      renderWorkspace();
    } catch (e) { $('companion-title').textContent = 'Workspace unavailable'; $('companion-description').textContent = e.message; toast(e.message, true); }
    finally { $('refresh-workspace').disabled = false; }
  }
  const workshopNames={bots:'Character Workshop',items:'Item Workshop',traders:'Trader Gen',raid:'Raid Editor',zones:'WTT Zone System'};
  let routeVersion=0, workspaceRequest;
  function fetchWorkspace(server){
    if(workspaceRequest?.server===server)return workspaceRequest.promise;
    const entry={server};
    entry.promise=Promise.resolve().then(()=>window.spt.getWorkspace()).then(check).catch(error=>{if(workspaceRequest===entry)workspaceRequest=null;throw error;});
    workspaceRequest=entry;return entry.promise;
  }
  // Warm a single shared read after the picker can paint. Fast clicks join it.
  function warmWorkspace() {
    const server=state.saved?.serverPath;
    if (!server || !window.spt.getWorkspace) return;
    const run=()=>{
      if(state.saved?.serverPath!==server || document.body.dataset.view!=='welcome' || ws.data) return;
      void fetchWorkspace(server).catch(()=>{}); // Retry remains user-visible on open.
    };
    if(window.requestIdleCallback) window.requestIdleCallback(run,{timeout:500});
    else setTimeout(run,0);
  }
  window.addEventListener('spt:ready',warmWorkspace);
  window.addEventListener('spt:companion-status', event => {
    const next = event.detail;
    if (workspaceRequest?.server === next.serverPath) workspaceRequest = null;
    if (ws.data && ws.server === next.serverPath) {
      ws.data.status = { ...ws.data.status, ...next, ...(!next.installed ? { runtime: null, restartRequired: true } : {}) };
      if (document.body.dataset.view === 'workspace') status();
    }
  });
  window.addEventListener('spt:connected',event=>{
    if(workspaceRequest?.server!==event.detail.serverPath) workspaceRequest=null;
    warmWorkspace();
  });
  function showWorkspaceLoading(kind, error){
    const loading=$('workspace-loading'), name=workshopNames[configurations[kind].group];
    loading.dataset.state=error?'error':'loading';
    $('workspace-loading-title').textContent=error?name+' could not open':'Opening '+name;
    $('workspace-loading-message').textContent=error?error.message:'Reading your SPT catalog and saved creations.';
    $('workspace-loading-retry').hidden=!error;
    $('workspace-loading-retry').onclick=error?()=>open(kind):null;
    loading.hidden=false;
    (error?$('workspace-loading-retry'):$('workspace-loading-title')).focus({preventScroll:true});
  }
  async function open(kind = 'bots') {
    if (!Object.hasOwn(names, kind) || ws.saving || kind==='encounters'&&!state.storyEncountersEnabled) return;
    if (!state.saved?.valid) { showFolderPicker(); return; }
    if ($('workspace-home').hidden && $('workspace-loading').hidden) rememberWorkspace();
    const ticket=++routeVersion;
    clearBotSource();
    const changedServer = ws.server !== state.saved?.serverPath;
    if (changedServer) { ws.spaces = freshSpaces(); ws.data = null; }
    ws.server = state.saved?.serverPath;
    ws.kind = kind;
    const space = ws.spaces[kind];
    storyAssets=kind==='encounters'?space.storyAssets||null:null;
    ws.draft = space.draft; ws.draftKind = space.draft ? (space.draftKind||kind) : null; ws.dirty = space.dirty; history=space.history || null;
    $('library-search').value = space.query;
    closeMenu(false);
    document.body.dataset.view = 'workspace';
    $('workspace-home').hidden = true;
    $('home-button').classList.remove('active');
    workspaceHeader();
    if (!ws.data) {
      $('generation-workspace').hidden=true;
      $('active-workshop-status').textContent=workshopNames[configurations[kind].group].toUpperCase();
      showWorkspaceLoading(kind);
      const server=ws.server, current=()=>ticket===routeVersion&&document.body.dataset.view==='workspace'&&state.saved?.serverPath===server;
      try {const result=await fetchWorkspace(server);if(!current())return;ws.data=result;workspaceRequest=null;}
      catch(error){if(current())showWorkspaceLoading(kind,error);return;}
    }
    $('generation-workspace').hidden=false;
    renderWorkspace();
    $('workspace-loading').hidden=true;
    $('generation-editor').scrollTop = space.scroll || 0;
    if (document.querySelector('.library')) document.querySelector('.library').scrollTop = space.libraryScroll || 0;
    (document.querySelector('.item-stash-heading h2, #zone-workspace-title, #encounter-dossier-title')||$('workspace-title')).focus({ preventScroll: true });
  }
  function openHome() {
    if (ws.saving) return;
    if ($('workspace-home').hidden && $('workspace-loading').hidden) rememberWorkspace();
    routeVersion++;
    $('workspace-loading').hidden = true;
    if (ws.server !== state.saved?.serverPath) { ws.spaces = freshSpaces(); ws.data = null; ws.server = state.saved?.serverPath; }
    clearBotSource(); closeMenu(false);
    document.body.dataset.view = 'welcome';
    delete document.body.dataset.workshopShell;
    document.body.dataset.traderShell = 'false';
    document.body.dataset.itemShell = 'false';
    $('generation-workspace').hidden = true;
    $('workspace-home').hidden = false;
    $('breadcrumb-current').textContent = 'Workspaces';
    $('active-workshop-status').textContent = 'WORKSPACES';
    galleryStatus();
    void rescanGeneratorCompanion();
    for (const nav of document.querySelectorAll('[data-rail-kind]')) {
      if (nav.dataset.railKind === 'home') nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
    $('picker-title').focus({preventScroll:true});
  }
  function library() {
    if (!ws.data) return;
    const doc = ws.data.document; const kind = ws.kind;
    const records=['bots','items'].includes(kind)?doc[kind].filter(d=>!d.storyWorkspace):doc[kind];
    $('library-total').textContent = records.length;
    $('new-buttons').replaceChildren(button(`+ New ${single[kind]}`, () => newDraft(kind), 'new-button'));
    const query = $('library-search').value.toLowerCase();
    const definitions = records.map(definition => ({ kind, definition })).filter(x => `${x.definition.name} ${x.definition.id}`.toLowerCase().includes(query));
    $('generation-list').replaceChildren(...definitions.map(({ kind, definition }) => {
      const b = button('', () => edit(kind, definition), `library-entry${ws.draft?.id === definition.id ? ' selected' : ''}`);
      b.append(el('span', 'entry-type', names[kind]), el('strong', '', definition.name), el('span', 'entry-revision', `r${definition.revision} · ${definition.id.slice(-8)}`)); return b;
    }));
    if (!definitions.length) $('generation-list').append(el('p', 'library-empty', query ? `No matching ${names[kind].toLowerCase()}.` : `Your ${single[kind]} library starts here. Create your first one above.`));
  }
  async function importTraderGen() {
    if (ws.kind !== 'traders' || !await leave()) return;
    const server = ws.server;
    const trigger = document.activeElement;
    if (trigger instanceof HTMLButtonElement) trigger.disabled = true;
    try {
      const result = check(await window.spt.importTraderGen());
      if (result.canceled || ws.kind !== 'traders' || ws.server !== server) return;
      const {definition,report} = result;
      const dialog = el('dialog','trader-item-dialog tradergen-import-dialog');
      dialog.setAttribute('aria-labelledby','tradergen-import-title');
      const title = el('h2','', 'Review TraderGen import'); title.id = 'tradergen-import-title';
      const heading = el('div','trader-item-dialog-heading');
      heading.append(title,button('Cancel',()=>dialog.close()));
      const summary = el('p','', `${definition.name}: ${report.offers} of ${report.totalOffers} offers, ${report.tiers} loyalty tiers, ${report.portraitImported ? 'portrait included' : 'no portrait imported'}.`);
      const details = el('div','tradergen-import-details');
      for (const warning of report.warnings) details.append(el('p','editor-hint',warning));
      if (report.skipped.length) {
        const skipped=el('details'); skipped.append(el('summary','',`${report.skipped.length} offers not imported`));
        const list=el('ul');
        for (const offer of report.skipped) list.append(el('li','',`#${offer.row} · ${offer.name}: ${offer.reason}`));
        skipped.append(list); details.append(skipped);
      }
      if (report.quests.length) {
        const quests=el('details'); quests.append(el('summary','',`${report.quests.length} story quests remain in the source pack`));
        const list=el('ul'); for (const name of report.quests) list.append(el('li','',name)); quests.append(list); details.append(quests);
      }
      const actions=el('div','tradergen-import-actions');
      actions.append(button('Open trader draft',()=>{
        dialog.close();
        if(ws.kind!=='traders'||ws.server!==server)return;
        ws.draft=definition; ws.draftKind='traders'; ws.dirty=false; traderTab='general';
        resetHistory();renderWorkspace();
      },'primary-button'));
      dialog.append(heading,summary,details,el('p','editor-hint','This opens an editable draft. Nothing is written to the connected SPT install until you choose Create Trader.'),actions);
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      document.body.append(dialog); dialog.showModal();
    } catch (error) { toast(error.message,true); }
    finally { if (trigger instanceof HTMLButtonElement) trigger.disabled=false; }
  }

  function dashboard() {
    const parent = $('generation-editor'); parent.replaceChildren();
    if(ws.kind==='items'){itemCatalog(parent);return;}
    if(ws.kind==='encounters'){encounterDashboard(parent);return;}
    if(ws.kind==='bots'){botGallery=window.mountBotGallery({parent,directory:true,bots:ws.data.document.bots.filter(b=>!b.leaderId&&!b.storyWorkspace),catalog:ws.data.catalog,items:ws.data.document.items,query:$('library-search').value,select:bot=>edit('bots',bot),create:()=>newDraft('bots'),remove:bot=>removeSaved('bots',bot),onQuery:value=>{$('library-search').value=value;}});return;}
    if(ws.kind==='traders'){
      window.mountTraderGallery({parent,traders:ws.data.document.traders,catalog:ws.data.catalog.traders,query:$('library-search').value,select:trader=>edit('traders',trader),create:()=>newDraft('traders'),importPack:importTraderGen,onQuery:value=>{$('library-search').value=value;},setEnabled:async(trader,enabled)=>{
        if(ws.saving||!ws.data.status.installed)return;
        ws.saving=true;
        try { const result=check(await window.spt.saveDefinition({kind:'traders',definition:{...trader,enabled},expectedDocumentRevision:ws.data.document.revision}));
          ws.data.document=result.document;ws.data.status=result.status;Object.assign(trader,result.definition);status();toast(`${trader.name} ${enabled?'enabled':'disabled'}. Restart SPT to apply the change.`);
        } catch(error){toast(error.message,true);} finally{ws.saving=false;}
      }});return;
    }
    const config = configurations[ws.kind];
    const intro = el('div', 'generator-intro');
    const emblem = el('div', 'intro-emblem');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.classList.add('icon');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use'); use.setAttribute('href', `#i-${config.icon}`); svg.append(use); emblem.append(svg);
    intro.append(el('span', 'eyebrow', `${config.title.toUpperCase()} / ${config.label}`), emblem, el('h2', '', config.headline), el('p', '', config.introduction));
    const kind = ws.kind;
    intro.append(button(`${config.action} →`, () => newDraft(kind), 'primary-button generator-start-button'));
    const capabilities = el('div', 'generator-capabilities');
    config.features.forEach(([title, description], index) => { const card = el('div', 'generator-capability'); card.append(el('span', '', `0${index + 1}`), el('h3', '', title), el('p', '', description)); capabilities.append(card); });
    const context = el('div', 'generator-context');
    const totals = [String(ws.data.document[kind].length), kind === 'bots' ? String(ws.data.catalog.bots.length) : kind === 'encounters' ? String(ws.data.document.bots.filter(b=>!b.leaderId).length) : kind === 'items' ? ws.data.catalog.items.length.toLocaleString() : String(traderOptions().length)];
    const labels = [`saved ${names[kind].toLowerCase()}`, kind === 'bots' ? 'base roles available' : kind === 'encounters' ? 'saved squad leaders' : kind === 'items' ? 'handbook items available' : 'quest givers available'];
    totals.forEach((total, index) => { const summary = el('span'); summary.append(el('strong', '', total), document.createTextNode(labels[index])); context.append(summary); });
    intro.append(capabilities, context); parent.append(intro);
  }
  const encounterStages=[
    ['00','Discovery','The player picks up your custom trigger item in raid.'],
    ['01','The Watchers','Introduce the first squad after the discovery.'],
    ['02','The Hunt','Assign the squad that keeps the pressure on.'],
    ['03','The Reckoning','Stage the final encounter before the reward unlocks.']
  ];
  const isEncounterTrigger=item=>!!(item?.lootDistribution?.enabled&&(item.lootDistribution.mode==='independent'?item.lootDistribution.defaultWeight>0:item.lootDistribution.chancePercent>0));
  const eligibleEncounterItems=()=>ws.data.document.items.filter(isEncounterTrigger);
  const encounterLeaders=()=>ws.data.document.bots.filter(bot=>!bot.leaderId&&bot.revision>0);

  function buildDirectorIncident(){
    const dialog=el('dialog','trader-item-dialog story-base-dialog');dialog.setAttribute('aria-labelledby','director-pack-title');
    const form=el('form','director-pack-form'),h=el('h2','','Raid Director incident');h.id='director-pack-title';
    const hint=el('p','editor-hint','Export an add-on for the standalone Raid Director. This does not install another director or change your current raid.');
    const control=(label,key,choices,value,min,max)=>{
      const row=el('label','editor-field'),input=el(choices?'select':'input','workspace-input');input.name=key;
      if(choices){for(const [name,id] of choices){const option=el('option','',name);option.value=id;input.append(option);}}
      else if(min!==undefined){input.type='number';input.min=min;input.max=max;input.step=1;input.required=true;}
      else {input.type='text';input.maxLength=key==='title'?80:1000;input.required=key==='title';}
      input.value=value;row.append(el('span','',label),input);form.append(row);return {input,row};
    };
    form.append(h,hint);
    const title=control('Incident name','title',null,'Manhunter Pack');
    const trigger=control('What queues it?','trigger',[['Kill ordinary Scavs in one raid','scavKills'],['Pick up a saved story item','itemPickup']],'scavKills');
    const storyItems=ws.data.document.items.filter(i=>i.storyWorkspace);
    const item=control('Story item','itemId',[['Choose a story item',''],...storyItems.map(i=>[i.name,i.id])],'');
    const threshold=control('Ordinary Scav kills needed','threshold',null,3,1,100);
    const sync=()=>{const useItem=trigger.input.value==='itemPickup';item.row.hidden=!useItem;item.input.required=useItem;threshold.row.hidden=useItem;threshold.input.disabled=useItem;};
    trigger.input.addEventListener('change',sync);sync();
    control('Selection weight (not a percent)','weight',null,80,1,100);
    control('Max Scavs affected','hunters',null,3,1,6);
    control('Delay after entering (seconds)','delaySeconds',null,45,10,600);
    control('Time between Scavs (seconds)','intervalSeconds',null,30,10,180);
    const map=control('Map IDs, optional','maps',null,'');map.input.placeholder='e.g. shoreline, woods';
    const notice=el('p','editor-hint','The next eligible PMC raid may draw this incident. A major story case takes priority.');notice.setAttribute('role','status');
    const actions=el('div','story-asset-actions');
    const save=el('button','primary-button','Export incident pack');save.type='submit';
    actions.append(button('Close',()=>dialog.close(),'secondary-button'),save);form.append(notice,actions);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const raw=Object.fromEntries(new FormData(form));
      for(const k of ['weight','hunters','delaySeconds','intervalSeconds'])raw[k]=Number(raw[k]);
      raw.threshold=Number(raw.threshold??1);
      save.disabled=true;
      try{const result=check(await window.spt.exportDirectorPack(raw));if(!result.canceled)notice.textContent='Pack exported. Put it in the Raid Director packs folder. If you edit this incident later, replace the previous file.';}
      catch(e){notice.textContent=e.message;}
      finally{save.disabled=false;}
    });
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.append(form);document.body.append(dialog);dialog.showModal();title.input.focus();title.input.select();
  }
  function encounterDashboard(parent){
    const home=el('section','encounter-dossier');
    const hero=el('header','encounter-hero'),intro=el('div','encounter-hero-copy');
    const title=el('h2','','Story Encounters');title.id='encounter-dossier-title';title.tabIndex=-1;home.setAttribute('aria-labelledby',title.id);
    const actions=el('div','encounter-hero-actions');
    actions.append(button('+ New encounter',()=>newDraft('encounters'),'primary-button encounter-create'),button('Raid Director',buildDirectorIncident,'secondary-button director-pack-button'),button('Refresh status',()=>$('refresh-workspace').click(),'secondary-button'));
    intro.append(el('span','eyebrow','CHARACTER WORKSHOP / CASE FILES'),title,el('p','','Turn a loot discovery into a story that follows the player across raids.'),actions);
    const seal=el('div','encounter-seal');seal.setAttribute('aria-hidden','true');seal.append(el('span','','FIELD OPERATIONS'),el('strong','','03'),el('span','','RAID STAGES'));
    hero.append(intro,seal);
    const path=el('section','encounter-route');
    path.append(el('div','encounter-section-title'));
    path.firstChild.append(el('h3','','How a case unfolds'),el('p','','Successful extracts advance the case. Death keeps the current stage.'));
    const trail=el('ol','encounter-route-grid');
    for(const [number,label,help] of encounterStages){
      const row=el('li','encounter-route-card');
      row.append(el('span','encounter-stage-number','RAID '+number),el('strong','',label),el('p','',help));trail.append(row);
    }
    path.append(trail);
    const bottom=el('div','encounter-library-grid'),files=el('section','encounter-files'),guide=el('aside','encounter-guide');
    const heading=el('div','encounter-file-heading'),count=el('small','encounter-file-count'),search=el('input','workspace-input');
    search.type='search';search.placeholder='Search case files';search.setAttribute('aria-label','Search case files');search.value=$('library-search').value;
    heading.append(el('h3','','Case library'),count,search);
    const list=el('div','encounter-file-list');files.append(heading,list);
    const records=ws.data.document.encounters;
    const itemNames=new Map(ws.data.document.items.map(item=>[item.id,item.name]));
    function updateFiles(){
      const query=search.value.trim().toLowerCase();
      const matches=records.filter(r=>[r.name,r.id,itemNames.get(r.triggerItemId)].some(value=>value?.toLowerCase().includes(query)));
      count.textContent=matches.length+(matches.length===1?' case':' cases');list.replaceChildren();
      for(const r of matches){
        const card=button('',()=>edit('encounters',r),'encounter-file');
        card.setAttribute('aria-label','Open case: '+r.name);
        card.append(el('span','encounter-stage-number','CASE / R'+r.revision),el('strong','',r.name),
          el('small','','Trigger: '+(itemNames.get(r.triggerItemId)||'Item unavailable')),el('span','encounter-file-open','Open case ›'));
        list.append(card);
      }
      if(!matches.length)list.append(el('p','encounter-library-empty',records.length?'No matching case files.':'No cases yet. Start a new encounter when you have a loot item and a squad leader.'));
    }
    search.addEventListener('input',()=>{$('library-search').value=search.value;updateFiles();});updateFiles();
    guide.append(el('span','eyebrow','BEFORE YOU START'),el('h3','','Get the pieces ready'));
    for(const [label,help,count,onClick] of [
      ['Story items','Create the discovery item and configure where it can be found.',ws.data.document.items.filter(d=>d.storyWorkspace&&isEncounterTrigger(d)).length,()=>openStoryAssets('items')],
      ['Story NPCs','Build squad leaders and their followers here.',encounterLeaders().filter(d=>d.storyWorkspace).length,()=>openStoryAssets('bots')]
    ]){
      const line=el('div','encounter-guide-row'),meta=el('div');meta.append(el('strong','',label),el('p','',help));
      line.append(el('span','encounter-ready-count',count),meta,button(label,onClick,'secondary-button'));guide.append(line);
    }
    bottom.append(files,guide);home.append(hero,path,bottom);parent.append(home);
  }

  function storyAssetActions(parent,kind,target,input,selected){
    const controls=el('div','story-asset-actions');
    const create=button(kind==='items'?'+ Create story item':'+ Create story NPC',()=>openStoryAssets(kind,target,true),'secondary-button story-create-'+kind);
    const editAsset=button('Edit selected',()=>{
      const entry=ws.data.document[kind].find(d=>d.id===selected()&&d.storyWorkspace);
      if(entry){openStoryAssets(kind,target);void edit(kind,entry);}
    },'secondary-button');
    const sync=()=>{editAsset.hidden=!ws.data.document[kind].some(d=>d.id===selected()&&d.storyWorkspace);};
    input.addEventListener('input',sync);sync();
    const browse=button(kind==='items'?'Browse story items':'Browse story NPCs',()=>openStoryAssets(kind,target),'secondary-button');
    controls.append(create,browse,editAsset);parent.append(controls);
  }
  function openStoryAssets(kind,target=null,create=false){
    if(ws.saving||ws.kind!=='encounters'||storyAssetOpen())return;
    storyAssets={kind,target,caseDraft:ws.draft,caseDirty:ws.dirty,caseHistory:history,scroll:document.querySelector('.encounter-editor-body')?.scrollTop||0};
    ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;
    renderWorkspace();
    if(create)chooseStoryBase(kind);
  }
  function finishStoryAssets(entry){
    const previous=storyAssets;
    if(!previous)return;
    storyAssets=null;ws.draft=previous.caseDraft;ws.draftKind=ws.draft?'encounters':null;ws.dirty=previous.caseDirty;history=previous.caseHistory;
    if(entry&&ws.draft&&previous.target!==null){
      if(previous.target==='trigger')ws.draft.triggerItemId=entry.id;
      else ws.draft.stages[previous.target].botId=entry.id;
      setDirty();
    }
    renderWorkspace();
    const body=document.querySelector('.encounter-editor-body');
    if(body)body.scrollTop=previous.scroll;
    const focus=previous.target==='trigger'?'edit-trigger-item':previous.target!==null?'edit-stage-'+previous.target+'-bot':'encounter-dossier-title';
    $(focus)?.focus({preventScroll:true});
  }
  function closeStoryAssetEditor(){
    const leader=ws.draft?.leaderId&&ws.data.document.bots.find(d=>d.id===ws.draft.leaderId&&d.storyWorkspace);
    if(leader){
      ws.draft=structuredClone(leader);ws.draftKind='bots';ws.dirty=false;resetHistory();botTab='followers';renderWorkspace();return;
    }
    if(storyAssets.target!==null){finishStoryAssets();return;}
    ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;renderWorkspace();
    $('story-assets-heading')?.focus({preventScroll:true});
  }
  function renderStoryAssets(parent){
    parent.replaceChildren();
    const current=storyAssets,kind=current.kind,isItem=kind==='items';
    const root=el('section','encounter-dossier story-assets');
    const head=el('header','story-assets-heading');
    const copy=el('div');
    const title=el('h2','',isItem?'Story Items':'Story NPCs');title.id='story-assets-heading';title.tabIndex=-1;
    copy.append(el('span','eyebrow','STORY ENCOUNTERS / '+(isItem?'DISCOVERY':'CAST')),title,el('p','editor-hint',isItem?'Make the item the player discovers, then set its natural loot pools.':'Build and outfit the characters who appear in your encounters.'));
    const actions=el('div','story-asset-actions');
    actions.append(button(current.caseDraft?'Back to case':'Case library',()=>finishStoryAssets(),'secondary-button'),button(isItem?'+ Create story item':'+ Create story NPC',()=>chooseStoryBase(kind),'primary-button story-asset-create'));
    head.append(copy,actions);root.append(head);
    const library=el('section','encounter-files');const toolbar=el('div','encounter-file-heading');
    const search=el('input','workspace-input');search.type='search';search.placeholder='Find '+(isItem?'a story item':'a story NPC');search.setAttribute('aria-label',search.placeholder);
    toolbar.append(el('h3','','Saved '+(isItem?'story items':'squad leaders')),search);
    const list=el('div','encounter-file-list');library.append(toolbar,list);root.append(library);parent.append(root);
    const all=ws.data.document[kind].filter(d=>d.storyWorkspace&&!d.leaderId);
    const draw=()=>{
      const q=search.value.trim().toLowerCase();list.replaceChildren();
      const matches=all.filter(d=>d.name.toLowerCase().includes(q)||d.id.includes(q));
      for(const d of matches){
        const card=el('article','encounter-file');
        const used=isItem&&ws.data.document.encounters.find(e=>e.triggerItemId===d.id&&e.id!==current.caseDraft?.id);
        const detail=isItem?(used?'Attached to '+used.name:isEncounterTrigger(d)?'Loot configured':'Loot not configured'):(ws.data.catalog.bots.find(r=>r.id===d.baseRole)?.name||d.baseRole);
        card.append(el('span','encounter-stage-number',(isItem?'DISCOVERY':'SQUAD LEADER')+' / R'+d.revision),el('strong','',d.name),el('small','',detail));
        const buttons=el('div','story-asset-actions');
        const open=button('Edit',()=>edit(kind,d));open.setAttribute('aria-label','Edit '+d.name);
        buttons.append(open);
        if(current.target!==null&&(!isItem||(!used&&isEncounterTrigger(d))))buttons.append(button('Use in case',()=>finishStoryAssets(d),'primary-button'));
        else if(current.target===null){const remove=button('Delete',()=>removeSaved(kind,d));remove.setAttribute('aria-label','Delete '+d.name);buttons.append(remove);}
        card.append(buttons);list.append(card);
      }
      if(!matches.length)list.append(el('p','encounter-library-empty',q?'No matches.':'Nothing saved here yet. Create your first '+(isItem?'story item.':'story NPC.')));
    };
    search.addEventListener('input',draw);draw();
  }
  function chooseStoryBase(kind,leader=null){
    if(!storyAssetOpen()||ws.saving)return;
    const current=storyAssets,isItem=kind==='items';
    const dialog=el('dialog','trader-item-dialog story-base-dialog');dialog.setAttribute('aria-labelledby','story-base-title');
    const heading=el('h2','','Choose a base '+(isItem?'item':'NPC'));heading.id='story-base-title';
    const search=el('input','workspace-input');search.type='search';search.placeholder=isItem?'Search Tarkov items':'Search NPC archetypes';search.setAttribute('aria-label',search.placeholder);
    const list=el('select','workspace-input');list.size=8;list.setAttribute('aria-label',isItem?'Base item':'Base NPC');
    const count=el('p','editor-hint');count.setAttribute('aria-live','polite');
    const sources=isItem?ws.data.catalog.items:ws.data.catalog.bots.filter(b=>b.id!==leader?.baseRole);
    const controls=el('div','story-asset-actions');let busy=false;
    const next=button('Open editor',async()=>{
      if(!list.value||busy||storyAssets!==current)return;
      const value=list.value;next.disabled=true;busy=true;
      if(await createStoryAsset(kind,value,leader))dialog.close();
      else{busy=false;next.disabled=!list.value;}
    },'primary-button');
    const draw=()=>{
      const q=search.value.trim().toLowerCase();
      const matches=sources.filter(v=>[v.name,v.id,v.shortName].some(key=>key?.toLowerCase().includes(q)));
      list.replaceChildren(...matches.slice(0,80).map(v=>{const entry=el('option','',v.name+(isItem?'':' ('+v.id+')'));entry.value=v.id;return entry;}));
      list.selectedIndex=-1;next.disabled=true;count.textContent=matches.length>80?'Showing 80 of '+matches.length+'. Search to narrow the list.':matches.length+' matching sources';
    };
    list.addEventListener('change',()=>{next.disabled=!list.value||busy;});
    list.addEventListener('dblclick',()=>next.click());
    search.addEventListener('input',draw);
    controls.append(button('Cancel',()=>dialog.close()),next);
    dialog.append(heading,el('p','editor-hint',isItem?'The original stays unchanged. Configure discovery loot in the story item editor.':'The original role stays unchanged. Story NPCs do not replace random raid bots.'),search,list,count,controls);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.append(dialog);draw();dialog.showModal();search.focus();
  }
  async function createStoryAsset(kind,source,leader){
    if(!storyAssetOpen()||ws.saving||!await leave())return false;
    const current=storyAssets,route=routeVersion;
    try{
      const {definition:d}=check(await window.spt.newDefinition(kind));
      d.storyWorkspace=true;
      if(kind==='items'){
        const item=check(await window.spt.getItemDetails(source)).item;
        Object.assign(d,{cloneFrom:item.id,name:'Story '+item.name,shortName:item.shortName||item.name.slice(0,100),description:item.description,price:item.price});
      }else{
        d.baseRole=source;d.chance=0;
        if(leader)d.leaderId=leader.id;
      }
      if(!storyAssetOpen()||current!==storyAssets||route!==routeVersion)return false;
      if(kind==='items')itemEditorTab='details';else botTab='identity';
      ws.draft=d;ws.draftKind=kind;ws.dirty=false;resetHistory();renderWorkspace();$('generation-editor').scrollTop=0;
      return true;
    }catch(error){toast(error.message,true);return false;}
  }
  async function newDraft(kind, baseRole, sourceItem) {
    if(kind==='items'&&!sourceItem){if(!await leave())return;ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;itemBrowse.showSaved=false;renderWorkspace();return;}
    if (kind === 'bots' && !baseRole) { followerLeader=null;showBotSource(); return; }
    if (!await leave()) return;
    const server = ws.server;
    try {
      const result = check(await window.spt.newDefinition(kind));
      if(kind==='items')itemEditorTab='details';
      if(kind==='traders')traderTab='general';
      if(sourceItem){const detail=check(await window.spt.getItemDetails(sourceItem.id)).item;Object.assign(result.definition,{cloneFrom:detail.id,name:'Custom '+detail.name,shortName:detail.shortName,description:detail.description,price:detail.price});itemBrowse.selected=detail.id;}
      if (kind === 'bots') { result.definition.baseRole = baseRole; botTab = 'identity';if(followerLeader){result.definition.leaderId=followerLeader.id;result.definition.chance=0;followerLeader=null;} }
      if (server !== ws.server) return;
      if (kind === 'bots') ws.botPage = 'editor';
      if (kind !== ws.kind) { ws.spaces[kind] = { draft: result.definition, dirty: false, query: '', scroll: 0 }; return; }
      ws.draft = result.definition; ws.draftKind = kind; ws.dirty = false; resetHistory(); if (kind === 'bots') ws.botPage = 'editor'; renderWorkspace(); $('generation-editor').scrollTop = 0;
      if(kind==='items')$('edit-name')?.focus({preventScroll:true});
    }
    catch (e) { toast(e.message, true); }
  }
  async function edit(kind, definition) { if (!await leave()) return; if(kind==='quests'&&definition.traderGenStory){
      showImportedTraderGenQuest(definition.traderId,{published:structuredClone(definition),documentRevision:ws.data.document.revision,
        quest:{...structuredClone(definition.traderGenStory),name:definition.name,description:definition.description},
        quests:questOptions()});return;
    } ws.draft = structuredClone(definition); ws.draftKind = kind; ws.dirty = false; resetHistory(); if (kind === 'bots') ws.botPage = 'editor'; if(kind==='traders')traderTab='general'; if(kind==='items')itemEditorTab='details'; renderWorkspace(); $('generation-editor').scrollTop = 0; }
  function renderEditor() {
    clearBotSource();
    $('generation-workspace').classList.remove('npc-show-library');
    const d = ws.draft, kind = ws.draftKind; let parent = $('generation-editor');
    const previousSheet = parent.querySelector('.quest-sheet-form');
    const scrollY = previousSheet?.dataset.questSheetId === d.id ? previousSheet.querySelector('.q-body').scrollTop : 0;
    parent.replaceChildren();
    if(!history||history.id!==d.id)resetHistory();
    $('generation-workspace').dataset.botPage = kind === 'bots' ? 'identity' : 'editor';
    if (kind === 'bots') { renderBotWorkspace(parent, d); return; }
    if(kind==='items'){renderItemWorkspace(parent,d);return;}
    const form = el('form', kind === 'encounters' ? 'content-form story-encounter-editor' : kind === 'traders' ? 'content-form trader-workspace-editor' : kind === 'quests' ? 'content-form quest-workspace-editor' : 'content-form'); form.id = 'content-form';
    
    if (kind === 'bots') form.append(button('← Choose a source NPC', showBotSource, 'secondary-button bot-editor-back'));
    const header = el('div', 'editor-header'); const title = el('div', 'editor-title'); title.append(el('span', 'eyebrow', names[kind].toUpperCase()), el('h2', '', d.revision ? d.name : `New ${single[kind]}`));
    const draftState = el('span', 'draft-state', ws.dirty ? 'UNSAVED CHANGES' : d.revision ? `SAVED · r${d.revision}` : 'NEW GENERATION'); draftState.id = 'draft-state'; header.append(title, draftState); if(kind==='traders'){header.append(button('← Trader library',showTraderGallery,'secondary-button trader-browser-back'));if(d.revision)header.append(button('Delete trader',()=>removeSaved('traders',d),'secondary-button danger-button trader-delete'));} form.append(header);editActions(header);
    const storyBody=kind==='encounters'?el('div','encounter-editor-body'):null;
    if(storyBody)form.append(storyBody);
    const identity = section(storyBody||form, kind==='encounters'?'01 / Case details':'Identity');
    field(identity, 'name', kind === 'traders' ? 'Full Name' : 'Name', d.name, v => d.name = v, { required: true, trimRequired: kind === 'traders' });
    field(identity, 'description', 'Description', d.description, v => d.description = v, { multiline: true });
    const permanent = el('p', 'permanent-id', `${kind === 'traders' ? 'TRADER ID' : 'PERMANENT ID'}  ${d.id}`); identity.append(permanent);
    
    if (kind === 'bots') botEditor(form, d);
    if (kind === 'traders') { traderEditor(form, d); renderTraderTabs(form, d); }
    const showQuestSheet = kind === 'quests';
    if (showQuestSheet) questEditor(form, d);
    if (kind === 'quests' && questReturnTraderId) {
      const trader = ws.data.document.traders.find(entry => entry.id === questReturnTraderId);
      if (trader) header.append(button(`← Back to ${trader.nickname || trader.name}`, returnToTraderQuests, 'secondary-button'));
    }
    if (kind === 'encounters') {
      const back=header.querySelector('[data-edit-action="cancel"]');
      back.textContent='← Case library';back.classList.add('encounter-return');
      header.append(button('Refresh status',()=>$('refresh-workspace').click(),'secondary-button'));
      encounterEditor(storyBody, d);
    }
    if (kind === 'encounters' && d.revision) header.append(button('Delete encounter',()=>removeSaved('encounters',d),'secondary-button danger-button'));
    const footer = el('div', 'editor-save-bar');
    const message = el('p', 'editor-error'); message.id = 'editor-error'; message.hidden = true; message.setAttribute('role', 'alert');
    const save = el('button', 'primary-button', 'Save to server →'); save.id = 'save-generation'; save.type = 'submit'; save.disabled = !ws.data.status.installed;
    if (kind === 'traders') save.textContent = d.revision ? 'Save Trader' : 'Create Trader';
    if (kind === 'quests') save.textContent = d.revision ? 'Save Quest' : 'Create Quest';
    if (kind === 'encounters') save.textContent = d.revision ? 'Save encounter' : 'Create encounter';
    footer.append(message, el('p', 'editor-hint', 'Writes to your generation mod. A server restart applies the saved revision.'), save);
    if (kind === 'traders') {
      const cancel = header.querySelector('[data-edit-action="cancel"]');
      if (cancel) { cancel.textContent = 'Cancel'; const actions = el('div','trader-save-actions'); actions.append(cancel,save); footer.append(actions); }
    }
    form.append(footer);
    if (showQuestSheet) renderQuestSheet(form, d, header, footer);
    form.addEventListener('submit', saveDraft); parent.append(form);
    if (showQuestSheet && scrollY) form.querySelector('.q-body').scrollTop = scrollY;
  }
  function encounterEditor(form,d) {
    const discovery=section(form,'02 / Discovery','Build a story item here or choose an existing trigger. Picking it up in raid starts the encounter.');
    const items=eligibleEncounterItems().filter(item=>!ws.data.document.encounters.some(c=>c.id!==d.id&&c.triggerItemId===item.id)).map(item=>({id:item.id,name:item.name+(item.storyWorkspace?'':' (existing item)')}));
    const trigger=picker(discovery,'trigger-item','Item that starts the encounter',items,d.triggerItemId,value=>d.triggerItemId=value);
    storyAssetActions(discovery,'items','trigger',trigger,()=>d.triggerItemId);
    const hunters=section(form,'03 / The three hunts','Create or choose a squad leader for each raid stage. Followers belong to their leader. Extraction advances the case; death does not.');
    const bots=encounterLeaders().map(bot=>({id:bot.id,name:bot.name+(bot.storyWorkspace?'':' (existing NPC)')}));
    hunters.classList.add('encounter-hunts');
    const grid=el('div','encounter-hunt-grid');hunters.append(grid);
    const stageNames=encounterStages.slice(1);
    d.stages??=Array.from({length:3},()=>({botId:'',count:1}));
    d.stages.forEach((stage,index)=>{
      const panel=el('section','encounter-stage');panel.append(el('span','encounter-stage-number','RAID '+(stageNames[index]?.[0]||index+1)),el('h4','',stageNames[index]?.[1]||'Stage '+(index+1)));
      const input=picker(panel,'stage-'+index+'-bot','Squad leader NPC',bots,stage.botId,value=>stage.botId=value);
      storyAssetActions(panel,'bots',index,input,()=>stage.botId);
      field(panel,'stage-'+index+'-count','Hunters in this stage',stage.count,value=>stage.count=value,{type:'number',min:1,max:8});
      grid.append(panel);
    });
    const outcome=section(form,'04 / Progress and reward','Three successful extractions after discovery complete the encounter. Death keeps the current stage. The selected item becomes the player’s unlocked reward.');
    outcome.classList.add('encounter-outcome');
  }
  function renderBotWorkspace(parent, d) {
    const form = el('form', 'content-form npc-editor'); form.id = 'content-form';
    const top = el('div', 'npc-editor-heading');
    const squadLeader=d.leaderId?ws.data.document.bots.find(b=>b.id===d.leaderId):null;
    const heading = el('div'); heading.append(el('span',squadLeader?'eyebrow faction-leader-label':'eyebrow',squadLeader?'Faction Leader: '+squadLeader.name:storyAssetOpen()?'STORY ENCOUNTERS / CAST':'CHARACTER WORKSHOP / NPC CLONE'),el('h2','',d.revision ? d.name : 'New NPC preset'));
    const draftState = el('span','draft-state',ws.dirty ? 'UNSAVED CHANGES' : d.revision ? `SAVED · r${d.revision}` : 'NEW GENERATION'); draftState.id='draft-state';
    const editorActions=el('div','npc-editor-actions');
    const sourceButton=button('\u2190 Source NPCs',async()=>{if(!await leave())return;botTab='identity';followerLeader=d.leaderId?ws.data.document.bots.find(b=>b.id===d.leaderId):null;if(followerLeader)followerLeader={id:followerLeader.id,name:followerLeader.name,baseRole:followerLeader.baseRole};showBotSource();},'secondary-button');sourceButton.setAttribute('aria-label','Source NPCs');if(storyAssetOpen()){const back=button(storyAssets.target!==null?'Back to case':'Back to Story NPCs',cancelEdit,'secondary-button');back.id='story-asset-back';editorActions.prepend(back);sourceButton.hidden=true;}
    const tools=el('details','bot-source-tools npc-editor-tools'),toolsSummary=el('summary','','Workshop tools'),toolsPanel=el('div','bot-source-tools-panel');
    if(!storyAssetOpen())toolsPanel.append(button('My bots',showBotGallery,'secondary-button'));editActions(toolsPanel);
    const moved=(storyAssetOpen()?['refresh-workspace','companion-banner']:['character-sections','refresh-workspace','companion-banner']).map(key=>$(key)).filter(Boolean).map(node=>{const marker=document.createComment(node.id+' home');node.before(marker);toolsPanel.append(node);return [node,marker];});
    const dismiss=event=>{if(!tools.contains(event.target))tools.open=false;};
    document.addEventListener('pointerdown',dismiss);
    tools.addEventListener('keydown',event=>{if(event.key==='Escape'){tools.open=false;toolsSummary.focus();}});
    disposeNpcEditorTools=()=>{document.removeEventListener('pointerdown',dismiss);for(const [node,marker] of moved)marker.replaceWith(node);};
    tools.append(toolsSummary,toolsPanel);editorActions.append(sourceButton,tools);top.append(heading,editorActions);form.append(top);
    const tabs=el('div','npc-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','NPC editor sections');
    const labels={identity:'Identity',appearance:'Appearance',equipment:'Equipment',health:'Health',behavior:'Behavior',...(!d.leaderId?{followers:'Followers'}:{}),deployment:storyAssetOpen()?'Story use':'Deployment'};if(!labels[botTab])botTab='identity';
    const panels=el('div','npc-fields');
    const body=el('div','npc-editor-body'), preview=el('div','npc-live-panel');
    const role=ws.data.catalog.bots.find(b=>b.id===d.baseRole);
    const previewState={...sourceState,selected:d.baseRole};
    const previewEquipment=()=>Object.fromEntries(Object.entries(d.equipment || {}).map(([slot,pool])=>[slot,[...pool]]));
    disposeBotSource=window.mountBotSource({parent:preview,bots:ws.data.catalog.bots,state:previewState,previewOnly:true,appearance:d.appearance || {},equipment:previewEquipment(),weaponBuilds:d.weaponBuilds||{},clone:()=>{},openLibrary:()=>{},savedCount:0});
    const liveCaption=el('p','npc-live-caption','Live character preview');preview.prepend(el('p','npc-editor-preview-label','Character preview'));preview.append(liveCaption);
    if(d.leaderId){const leader=ws.data.document.bots.find(b=>b.id===d.leaderId);if(leader)toolsPanel.append(button('Back to '+leader.name,()=>{botTab='followers';void edit('bots',leader);},'secondary-button'));}
    const sections={};
    for(const [key,label] of Object.entries(labels)) {
      const tab=button(label,()=>selectTab(key),'npc-tab'); tab.id=`npc-tab-${key}`;tab.setAttribute('role','tab');tab.setAttribute('aria-controls',`npc-panel-${key}`);tabs.append(tab);
      const panel=el('section','npc-tab-panel');panel.id=`npc-panel-${key}`;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',tab.id);panels.append(panel);sections[key]=panel;
    }
    function selectTab(key) {
      botTab=key;
      for(const tab of tabs.children){const active=tab.id===`npc-tab-${key}`;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;}
      for(const [id,panel]of Object.entries(sections))panel.hidden=id!==key;
      body.classList.toggle('is-equipment',key==='equipment');
      form.classList.toggle('equipment-workspace',key==='equipment');
      if(key==='equipment'){previewToolbar.append(saveFooter);}else{form.append(saveFooter);}
      if(key==='equipment')equipmentEditor.layout.append(preview);else body.prepend(preview);
      body.classList.toggle('is-followers',key==='followers');
      updatePreviewVisibility();
      preview.querySelector('.equipment-preview-note').hidden=key!=='equipment';
      disposeBotSource?.setAppearance?.(d.appearance || {},key==='appearance');
    }
    tabs.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const keys=Object.keys(labels),next=event.key==='Home'?0:event.key==='End'?keys.length-1:(keys.indexOf(botTab)+(event.key==='ArrowRight'?1:-1)+keys.length)%keys.length;selectTab(keys[next]);$(`npc-tab-${keys[next]}`).focus();});
    const identity=sections.identity, fields=el('div','npc-identity-grid');
    identity.append(el('h3','','Identity & voice'),el('p','npc-identity-summary','Name this clone and decide which details to inherit.'),fields);
    field(fields,'name','Display name',d.name,v=>{d.name=v;heading.querySelector('h2').textContent=v || 'New NPC preset';},{required:true}).placeholder='Enter an NPC name';
    field(fields,'baseRole','Base archetype',d.baseRole,()=>{},{choices:[{id:d.baseRole,name:`${role?.name || d.baseRole} (${d.baseRole})`}]}).disabled=true;
    field(fields,'faction','Faction label',squadLeader?squadLeader.faction || '':d.faction || '',v=>d.faction=v,{readonly:!!squadLeader,hint:squadLeader?'Inherited from '+squadLeader.name+'. Change this label on the leader.':'Optional organization label for this preset. The game side is inherited from the base NPC.'});
    field(fields,'difficulty','Difficulty','Inherited from raid settings',()=>{},{readonly:true});
    if(sections.followers){const hint=el('p','editor-hint',d.revision?'Followers spawn beside this leader and share its native group. Edit each follower to customize its identity and equipment.':'Save this leader before adding followers.');sections.followers.append(hint);followerGallery=window.mountBotGallery({parent:sections.followers,bots:ws.data.document.bots.filter(b=>b.leaderId===d.id),catalog:ws.data.catalog,items:ws.data.document.items,select:bot=>{botTab='identity';void edit('bots',bot);},remove:bot=>removeSaved('bots',bot),create:async()=>{if(!d.revision){toast('Save this leader first.',true);return;}if(!await leave())return;followerLeader={id:d.id,name:d.name,baseRole:d.baseRole};if(storyAssetOpen()){chooseStoryBase('bots',followerLeader);followerLeader=null;return;}ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;showBotSource();}});sections.followers.querySelector('h2').textContent='Followers';sections.followers.querySelector('#add-new-npc .npc-gallery-name').textContent='Add follower';sections.followers.querySelector('#add-new-npc').disabled=!d.revision||ws.data.document.bots.filter(b=>b.leaderId===d.id).length>=8;}
    disposeVoice=window.mountVoiceEditor({parent:fields,draft:d,changed:setDirty});
    field(fields,'description','Description',d.description,v=>d.description=v,{multiline:true,rows:2}).placeholder='Optional notes';
    field(fields,'names','Bot nicknames',d.names.join('\n'),v=>d.names=v.split('\n').map(n=>n.trim()).filter(Boolean),{multiline:true,rows:2,hint:'Leave empty to use the NPC display name.'}).placeholder='One per line';
    const permanent=el('div','npc-permanent-id');permanent.append(el('span','','Permanent ID'),el('code','',d.id));identity.append(permanent);
    window.mountClothingEditor({parent:sections.appearance,catalog:ws.data.catalog,draft:d,changed:setDirty,preview:look=>disposeBotSource?.setAppearance?.(look,true)});
    const equipmentEditor=window.mountEquipmentEditor({parent:sections.equipment,catalog:ws.data.catalog,items:itemOptions(),draft:d,changed:setDirty,preview:(value,builds)=>disposeBotSource?.setEquipment?.(value,builds)});
    disposeEquipment=equipmentEditor.dispose;
    const previewNote=el('p','equipment-preview-note','Worn armor, rigs, backpacks, and head equipment update here. The active weapon is held; other weapons use their carry and holster positions. Container contents are not shown.');previewNote.hidden=true;preview.append(previewNote);
    const previewToolbar=el('div','equipment-toolbar');
    const previewToggle=button('',()=>{equipmentPreviewEnabled=!equipmentPreviewEnabled;localStorage.setItem('spt-equipment-preview',equipmentPreviewEnabled?'on':'off');updatePreviewVisibility();},'equipment-preview-toggle');
    previewToggle.id='equipment-preview-toggle';previewToggle.setAttribute('role','switch');previewToggle.setAttribute('aria-label','Character preview');previewToggle.setAttribute('aria-controls','equipment-character-preview');preview.id='equipment-character-preview';
    const equipmentHelp=el('span','equipment-workspace-label','Loadout / Armory');equipmentHelp.title='Double-click or drag to equip. Right-click gear for Inspect or Discard. Select an item, then click a storage cell to pack it.';
    previewToolbar.append(equipmentHelp,previewToggle);sections.equipment.prepend(previewToolbar);
    function updatePreviewVisibility(){
      const visible=botTab!=='followers'&&(botTab!=='equipment'||equipmentPreviewEnabled);
      preview.hidden=!visible;equipmentEditor.layout.classList.toggle('preview-hidden',!equipmentPreviewEnabled);
      previewToggle.setAttribute('aria-checked',String(equipmentPreviewEnabled));previewToggle.textContent=equipmentPreviewEnabled?'Preview on':'Preview off';
      disposeBotSource?.setVisible?.(visible);
    }
    disposeBotSource?.setEquipment?.(equipmentEditor.equipment(),d.weaponBuilds||{});
    const existing=el('div');botEditor(existing,d,false);
    const move=(id,target)=>{const input=existing.querySelector(`#edit-${id}`);if(input)target.append(input.closest('.editor-field'));};
    // Remove the duplicate identity controls created by the existing settings editor.
    existing.querySelector('#edit-baseRole')?.closest('.editor-field')?.remove();existing.querySelector('#edit-names')?.closest('.editor-field')?.remove();
    sections.health.append(el('h3','','Body-part health'),el('p','editor-hint','Unchanged limbs keep the cloned NPC?s native health pool. Enter HP to override an individual body part.'));
    const limbs=el('div','field-grid');sections.health.append(limbs);
    for(const [part,label]of [['Head','Head'],['LeftArm','Left arm'],['RightArm','Right arm'],['LeftLeg','Left leg'],['RightLeg','Right leg'],['Stomach','Stomach'],['Chest','Torso']]){
      const base=role?.bodyPartHealth?.[part],mult=d.healthMultiplier||1,range=base?(base.min===base.max?String(Math.round(base.max*mult)):Math.round(base.min*mult)+'?'+Math.round(base.max*mult)):'Inherited';
      const input=field(limbs,'health-'+part,label,d.health?.[part]??'',v=>{d.health||={};if(Number.isNaN(v)||v==='')delete d.health[part];else d.health[part]=v;},{type:'number',min:1,max:10000,step:1,hint:'Cloned default: '+range+' HP. Leave blank to inherit.'});input.required=false;input.placeholder=range;
    }
    move('levelMin',sections.health);move('levelMax',sections.health);
    if(squadLeader){
      sections.behavior.append(el('h3','','Relationships inherited from '+squadLeader.name),el('p','editor-hint','This squad shares the leader’s friendliness roll, friendly-fire warnings, hostility, and forgiveness timer. Hitting the leader or any follower counts toward the same incidents. Change these settings on the leader.'));
      const editLeader=button('Edit leader relationships',()=>{botTab='behavior';void edit('bots',squadLeader);},'secondary-button');editLeader.id='edit-leader-relationships';sections.behavior.append(editLeader);
      const inherited=el('fieldset','inherited-behavior');inherited.disabled=true;inherited.setAttribute('aria-label','Leader relationship settings');sections.behavior.append(inherited);
      window.mountBehaviorEditor({parent:inherited,draft:{behavior:squadLeader.behavior},changed:()=>{},status:ws.data.status});
    }else window.mountBehaviorEditor({parent:sections.behavior,draft:d,changed:setDirty,status:ws.data.status});
    if(!storyAssetOpen()){move('chance',sections.deployment);const maps=existing.querySelector('.map-options');if(maps)sections.deployment.append(el('label','','Maps (none selected = all maps)'),maps);}
    if(d.leaderId){sections.deployment.querySelectorAll('input,select,textarea').forEach(i=>i.disabled=true);sections.deployment.prepend(el('p','editor-hint','This follower spawns with its leader. Chance and map selection are inherited from the leader.'));}
    if(storyAssetOpen()){
      sections.deployment.append(el('h3','','Assigned cases'));
      const leadId=d.leaderId||d.id;
      const cases=ws.data.document.encounters.flatMap(e=>e.stages.flatMap((stage,i)=>stage.botId===leadId?[e.name+' / '+encounterStages[i+1][1]]:[]));
      if(cases.length){const list=el('ul','story-case-assignments');for(const name of cases)list.append(el('li','',name));sections.deployment.append(list);}
      else sections.deployment.append(el('p','editor-hint','No saved cases use this squad yet. Assign its leader to a stage in the case editor.'));
    }
    sections.deployment.append(el('p','editor-hint',storyAssetOpen()?'This character is deployed by its encounter stage, not by random NPC replacement.':'Replaces a share of bots already generated by the selected role. This does not add spawn waves.'));
    const message=el('p','editor-error');message.id='editor-error';message.hidden=true;message.setAttribute('role','alert');
    const save=el('button','primary-button',storyAssetOpen()&&storyAssets.target!==null&&!d.leaderId?'Save & attach NPC':'Save NPC Preset');save.type='submit';save.id='save-generation';save.disabled=!ws.data.status.installed;
    const saveFooter=el('div','npc-save-footer');saveFooter.append(draftState,message,save);save.title='Saves directly to your server companion. Restart SPT to apply changes.';
    body.append(preview,panels);form.append(tabs,body);form.addEventListener('submit',saveDraft);
    form.addEventListener('invalid',event=>{const panel=event.target.closest('.npc-tab-panel');if(panel)selectTab(panel.id.replace('npc-panel-',''));},true);
    parent.append(form);selectTab(botTab);
  }
  function renderItemWorkspace(parent,d){
    const form=el('form','content-form item-clone-editor');form.id='content-form';
    const toolbar=el('div','item-clone-toolbar');const title=el('h2','',d.name||'New item');const draftState=el('span','draft-state');draftState.id='draft-state';
    const back=button(storyAssetOpen()?(storyAssets.target!==null?'Back to case':'Back to Story Items'):'Item catalog',async()=>{if(!await leave())return;if(storyAssetOpen()){closeStoryAssetEditor();return;}itemBrowse.selected=d.cloneFrom;ws.draft=null;ws.draftKind=null;ws.dirty=false;history=null;renderWorkspace();});back.id='item-editor-back';
    const save=el('button','primary-button',storyAssetOpen()&&storyAssets.target!==null?'Save & attach item':'Save to server');save.id='save-generation';save.type='submit';save.dataset.propertiesLoading='true';save.disabled=true;
    back.classList.add('item-editor-back');back.prepend(el('span','item-editor-arrow','‹ '));
    const source=ws.data.catalog.items.find(i=>i.id===d.cloneFrom);
    const intro=el('div','item-editor-intro'),nameRow=el('div','item-editor-name');
    draftState.setAttribute('role','status');nameRow.append(title,draftState);
    intro.append(el('span','eyebrow',storyAssetOpen()?'STORY ENCOUNTERS / STORY ITEM':'ITEM WORKSHOP / ITEM EDITOR'),nameRow,el('p','item-editor-subtitle',source?'Edit this clone without changing the original '+source.name+'.':'Edit this clone without changing the original item.'));
    toolbar.append(back,intro);const actions=editActions(toolbar);const cancel=actions.querySelector('[data-edit-action="cancel"]');
    const server=el('details','stash-server-status item-editor-server'),serverToggle=el('summary','','Server status'),serverPanel=el('div','stash-status-panel');
    const refresh=$('refresh-workspace'),banner=$('companion-banner'),refreshHome=document.createComment('refresh home'),bannerHome=document.createComment('status home');
    refresh.before(refreshHome);banner.before(bannerHome);serverPanel.append(banner,refresh);server.append(serverToggle,serverPanel);actions.append(server);
    server.addEventListener('keydown',event=>{if(event.key==='Escape'){server.open=false;serverToggle.focus();}});
    const saveBar=el('footer','item-editor-save-bar'),saveNote=el('p','', 'This item has not been saved to your SPT server.');saveNote.id='item-editor-save-note';saveNote.setAttribute('role','status');
    saveBar.append(saveNote,cancel,save);
    const message=el('p','editor-error');message.id='editor-error';message.hidden=true;message.setAttribute('role','alert');
    const sheet=el('div','item-clone-sheet item-inspect-editor'),inspection=el('aside','item-inspect-summary'),identity=el('section','item-clone-identity'),properties=el('section','item-clone-properties');identity.setAttribute('aria-label','New item identity');properties.setAttribute('aria-label','Compatible item properties');
    inspection.setAttribute('aria-label','Item inspection');inspection.append(el('p','editor-hint','Loading item inspection.'));
    identity.append(el('span','eyebrow','ITEM IDENTITY'),el('h3','','Your cloned item'));
    field(identity,'name','Name *',d.name,v=>{d.name=v;title.textContent=v||'New item';},{required:true});
    const pair=el('div','item-editor-identity-pair');identity.append(pair);
    field(pair,'shortName','Short name *',d.shortName,v=>d.shortName=v,{required:true});
    field(pair,'price','Handbook price (RUB)',d.price,v=>d.price=v,{type:'number',min:1,max:1e10,step:'.01'});
    field(identity,'description','Description',d.description,v=>d.description=v,{multiline:true,rows:3});
    const sources=el('div','item-editor-identity-pair item-editor-source-ids');
    const base=el('div','item-clone-source'),permanent=el('div','item-clone-source');
    base.append(el('span','eyebrow','SOURCE TEMPLATE'),el('strong','',source?.name||d.cloneFrom),el('code','',d.cloneFrom));
    permanent.append(el('span','eyebrow','PERMANENT ITEM ID'),el('strong','','Generated · read-only'),el('code','permanent-id',d.id));
    sources.append(base,permanent);identity.append(sources);
    if(source?.keyType){const label=el('label','checkbox-label'),toggle=el('input');toggle.type='checkbox';toggle.id='item-unlock-all-doors';toggle.checked=!!d.canUnlockAllDoors;toggle.addEventListener('change',()=>{d.canUnlockAllDoors=toggle.checked;setDirty();});label.append(toggle,el('span','','Can Unlock all Doors'));identity.append(label,el('p','field-hint',source.keyType==='keycard'?'Unlocks all keycard doors. Mechanical locks stay unchanged. Requires the client companion; normal uses still apply.':'Unlocks all doors with mechanical key locks. Keycard readers stay unchanged. Requires the client companion; normal uses still apply.'));}
    const economyPanel=el('section','item-economy-panel');economyPanel.id='item-panel-economy';const lootPanel=el('section','item-economy-panel');lootPanel.id='item-panel-loot';const appearancePanel=el('section','item-appearance-panel');appearancePanel.id='item-panel-appearance';sheet.id='item-panel-details';const tabs=el('div','npc-tabs item-editor-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Item editor sections');const detailsTab=button('Inspect & Edit',()=>selectItemTab('details'),'npc-tab'),appearanceTab=button('Model & Appearance',()=>selectItemTab('appearance'),'npc-tab');detailsTab.id='item-tab-details';appearanceTab.id='item-tab-appearance';const economyTab=button('Economy & Distribution',()=>selectItemTab('economy'),'npc-tab');economyTab.id='item-tab-economy';const lootTab=button('Loot Pool Distribution',()=>selectItemTab('loot'),'npc-tab');lootTab.id='item-tab-loot';for(const [tab,panel]of [[detailsTab,sheet],[appearanceTab,appearancePanel],[economyTab,economyPanel],[lootTab,lootPanel]]){tab.setAttribute('role','tab');tab.setAttribute('aria-controls',panel.id);panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',tab.id);}tabs.append(detailsTab,appearanceTab,economyTab,lootTab);
    sheet.append(inspection,properties);const body=el('div','item-editor-body');body.append(sheet,appearancePanel,economyPanel,lootPanel);form.append(toolbar,tabs,message,body,saveBar);parent.append(form);form.addEventListener('submit',saveDraft);
    const disposeModel=window.mountItemModel({parent:appearancePanel,draft:d,changed:setDirty});
    window.mountItemEconomy({parent:economyPanel,draft:d,source,traders:traderOptions(),document:ws.data.document,changed:setDirty});
    let lootMounted=false;
    function selectItemTab(key){if(itemEditorTab!==key)body.scrollTop=0;itemEditorTab=key;for(const [tab,panel,k]of [[detailsTab,sheet,'details'],[appearanceTab,appearancePanel,'appearance'],[economyTab,economyPanel,'economy'],[lootTab,lootPanel,'loot']]){panel.hidden=key!==k;tab.setAttribute('aria-selected',String(key===k));tab.tabIndex=key===k?0:-1;}if(key==='loot'&&!lootMounted){lootMounted=true;window.mountItemLootDistribution({parent:lootPanel,draft:d,source,changed:setDirty});}disposeModel.setVisible?.(key==='appearance');}
    tabs.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const keys=['details','appearance','economy','loot'],index=keys.indexOf(itemEditorTab),key=keys[event.key==='Home'?0:event.key==='End'?3:(index+(event.key==='ArrowLeft'?3:1))%4];selectItemTab(key);({details:detailsTab,appearance:appearanceTab,economy:economyTab,loot:lootTab})[key].focus();}});form.addEventListener('invalid',event=>{if(sheet.contains(event.target))selectItemTab('details');if(economyPanel.contains(event.target))selectItemTab('economy');if(lootPanel.contains(event.target))selectItemTab('loot');},true);selectItemTab(['details','appearance','economy','loot'].includes(itemEditorTab)?itemEditorTab:'details');
    const disposeProperties=window.mountItemProperties({parent:properties,inspection,identity,draft:d,changed:setDirty,loaded:()=>{save.dataset.propertiesLoading='false';save.disabled=!ws.data.status.installed||ws.saving;},error:message=>error(message)});
    disposeItemCatalog=()=>{disposeModel();disposeProperties();refreshHome.replaceWith(refresh);bannerHome.replaceWith(banner);};
  }
  function botEditor(form, d, includeEquipment=true) {
    const s = section(form, 'Generation rules', 'Presets customize existing role generations. They do not create extra waves or new AI roles. Player Scavs are excluded.');
    field(s, 'baseRole', 'Base role', d.baseRole, v => d.baseRole = v, { choices: ws.data.catalog.bots });
    const grid = el('div', 'field-grid'); s.append(grid);
    field(grid, 'chance', 'Replacement chance (%)', d.chance, v => d.chance = v, { type: 'number', min: 0, max: 100, step: '.1' });
    field(grid, 'healthMultiplier', 'Health multiplier', d.healthMultiplier, v => d.healthMultiplier = v, { type: 'number', min: .1, max: 20, step: '.1' });
    field(grid, 'levelMin', 'Minimum level', d.levelMin, v => d.levelMin = v, { type: 'number', min: 1, max: 79 });
    field(grid, 'levelMax', 'Maximum level', d.levelMax, v => d.levelMax = v, { type: 'number', min: 1, max: 79 });
    field(s, 'names', 'Bot nicknames (one per line)', d.names.join('\n'), v => d.names = v.split('\n').map(n => n.trim()).filter(Boolean), { multiline: true, hint: 'Leave empty to use the preset name.' });
    const maps = el('div', 'map-options');
    for (const map of ws.data.catalog.locations) { const label = el('label', 'checkbox-label'); const input = el('input'); input.type = 'checkbox'; input.checked = d.locations.includes(map.id); input.addEventListener('change', () => { d.locations = input.checked ? [...d.locations, map.id] : d.locations.filter(m => m !== map.id); setDirty(); }); label.append(input, el('span', '', map.name)); maps.append(label); }
    s.append(el('label', '', 'Maps (none selected = all maps)'), maps);
    if(!includeEquipment)return;
    const equipment = section(form, 'Equipment pools', 'Optional. Choose one or more items per slot. Other slots keep the base role’s equipment.');
    const rows = el('div'); equipment.append(rows);
    const entries = d._equipmentRows ?? Object.entries(d.equipment).flatMap(([slot, items]) => items.map(itemId => ({ slot, itemId })));
    d._equipmentRows = entries;
    const add = entry => {
      const fields = row(rows, () => entries.splice(entries.indexOf(entry), 1));
      field(fields, `slot-${id()}`, 'Slot', entry.slot, v => { entry.slot = v; entry.itemId = ''; renderItem(); }, { choices: Object.keys(ws.data.catalog.equipment).filter(slot => ws.data.catalog.equipment[slot].length).map(id => ({ id, name: id })) });
      const itemContainer = el('div', 'objective-extra'); fields.append(itemContainer);
      const renderItem = () => {
        itemContainer.replaceChildren();
        picker(itemContainer, `equipment-${id()}`, 'Item', itemOptions().filter(i => {
          const source = ws.data.document.items.find(c => c.id === i.id)?.cloneFrom || i.id;
          return ws.data.catalog.equipment[entry.slot]?.includes(source);
        }), entry.itemId, v => entry.itemId = v);
      }; renderItem();
    };
    entries.forEach(add); equipment.append(button('+ Add equipment', () => { const entry = { slot: 'Headwear', itemId: '' }; entries.push(entry); add(entry); setDirty(); }));
  }
  function traderPortraitEditor(container, trader, form) {
    const row = el('div', 'trader-portrait-control');
    const preview = el('img', 'trader-portrait-preview');
    preview.alt = 'Trader portrait preview';
    const copy = el('div', 'trader-portrait-copy');
    const status = el('p', 'editor-hint');
    status.setAttribute('role', 'status');
    const actions = el('div', 'trader-portrait-actions');
    const picker = el('input');
    picker.id = 'trader-portrait-file';
    picker.type = 'file';
    picker.accept = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
    picker.hidden = true;
    const choose = button('Change portrait', () => picker.click(), 'secondary-button');
    const reset = button('Use default', () => {
      delete trader.portrait;
      update(); setDirty(); choose.focus();
    }, 'secondary-button');
    function update() {
      preview.src = trader.portrait || 'assets/trader-silhouette.svg';
      status.textContent = trader.portrait ? 'Custom workspace portrait' : 'No custom portrait';
      reset.hidden = !trader.portrait;
    }
    picker.addEventListener('change', async () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (!file) return;
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
        status.textContent = 'Choose a PNG, JPG or WebP under 8 MB.';
        return;
      }
      let bitmap;
      form.dataset.portraitLoading = 'true';
      choose.disabled = reset.disabled = true;
      status.textContent = 'Preparing portrait...';
      try {
        bitmap = await createImageBitmap(file);
        if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 24000000) throw Error('Choose an image with fewer than 24 megapixels.');
        const scale = Math.min(1, 384 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', {alpha:false});
        context.fillStyle = '#1a2422';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const encoded = canvas.toDataURL('image/jpeg', .85);
        if (!encoded.startsWith('data:image/jpeg;base64,') || encoded.length > 180000) throw Error('That image could not be prepared. Try a smaller picture.');
        if (!row.isConnected || ws.kind !== 'traders' || ws.draft !== trader) return;
        trader.portrait = encoded;
        update(); setDirty();
      } catch (error) { status.textContent = error.message?.startsWith('Choose') || error.message?.startsWith('That image') ? error.message : 'Could not open that image.'; }
      finally { bitmap?.close(); delete form.dataset.portraitLoading; choose.disabled = reset.disabled = false; }
    });
    actions.append(choose, reset);
    copy.append(el('strong', '', 'Trader portrait'), status, actions, picker);
    row.append(preview, copy); container.append(row); update();
  }

  function traderEditor(form, d) {
    const s = section(form, 'Trader setup', 'Add a workspace portrait. The base trader still supplies the in-game portrait and buy categories.');
    traderPortraitEditor(s, d, form);
    const baseSelect = field(s, 'cloneFrom', 'Base trader', d.cloneFrom, v => {
      const count = Math.min(4, ws.data.catalog.traders.find(t => t.id === v)?.loyaltyLevels || 1);
      if (Object.keys(d.loyaltyOverrides || {}).some(level => Number(level) > count) || d.offers.some(offer => offer.loyaltyLevel > count)) {
        baseSelect.value = d.cloneFrom;
        toast('This base trader has fewer loyalty levels. Remove the affected overrides or move the offers before switching.', true);
        return;
      }
      d.cloneFrom = v; renderEditor();
    }, { choices: ws.data.catalog.traders });
    const grid = el('div', 'field-grid'); s.append(grid);
    field(grid, 'nickname', 'Nickname', d.nickname, v => d.nickname = v, { required: true });
    field(grid, 'location', 'Location', d.location, v => d.location = v, { required: true });
    field(grid, 'currency', 'Currency', d.currency, v => d.currency = v, { choices: ['RUB', 'USD', 'EUR'] });
    field(grid, 'refreshSeconds', 'Restock interval (seconds)', d.refreshSeconds, v => d.refreshSeconds = v, { type: 'number', min: 60, max: 86400 });
    const offers = section(form, 'Assortment', `Manage what ${d.nickname || d.name || 'this trader'} sells and when each offer unlocks. Default attachments are included for assembled item presets.`);
    offers.classList.add('trader-assortment');
    const addOffer = button('+ Add offer', () => {
      const offer = { id: id(), itemId: '', price: 1000, stock: 100, loyaltyLevel: 1, questId: '' };
      chooseTraderOfferItem(offer, () => { d.offers.push(offer); add(offer); selectOffer(offer.id); applyFilter(); });
    }, 'primary-button trader-add-offer');
    offers.querySelector('h3').after(addOffer);
    const levelFilter = el('select', 'workspace-input trader-offer-filter');
    levelFilter.setAttribute('aria-label', 'Filter offers by loyalty level');
    for(const [value,label] of [['','All loyalty levels'],...Array.from({length:Math.min(4,ws.data.catalog.traders.find(t=>t.id===d.cloneFrom)?.loyaltyLevels||1)},(_,index)=>[String(index+1),`Loyalty Level ${index+1}`])]){
      const option=el('option','',label);option.value=value;levelFilter.append(option);
    }
    const layout = el('div', 'trader-assortment-layout');
    const listPanel = el('div', 'trader-assortment-list');
    listPanel.append(el('h4', '', 'Offers'), levelFilter);
    const list = el('div', 'trader-offer-index');
    const listHead = el('div', 'trader-offer-index-head');
    listHead.append(el('span', '', 'Item'), el('span', '', 'Level'), el('span', '', 'Price'), el('span', '', 'Stock'));
    listPanel.append(listHead, list);
    const detailPanel = el('div', 'trader-assortment-detail');
    detailPanel.append(el('h4', '', 'Offer Details'));
    const empty = el('p', 'editor-hint', 'Select an offer to inspect its stock and unlock rules.');
    const rows = el('div','trader-offer-list');
    detailPanel.append(empty, rows);
    layout.append(listPanel, detailPanel);
    let selectedOfferId = d.offers[0]?.id || '';
    const selectOffer = offerId => {
      selectedOfferId = offerId;
      for (const entry of rows.children) entry.hidden = entry.dataset.offerId !== offerId;
      for (const entry of list.children) entry.setAttribute('aria-selected', String(entry.dataset.offerId === offerId));
      empty.hidden = !!offerId;
    };
    const applyFilter = () => {
      const available = d.offers.filter(offer => !levelFilter.value || Number(levelFilter.value) === offer.loyaltyLevel);
      for (const entry of list.children) entry.hidden = !available.some(offer => offer.id === entry.dataset.offerId);
      if (!available.some(offer => offer.id === selectedOfferId)) selectOffer(available[0]?.id || '');
    };
    levelFilter.addEventListener('change',applyFilter);
    offers.append(layout);
    const add = offer => {
      const item = itemOptions().find(entry => entry.id === offer.itemId);
      const index = button('', () => selectOffer(offer.id), 'trader-offer-index-row');
      index.dataset.offerId = offer.id;
      const indexName = el('span', '', item?.name || 'Choose an item');
      const indexLevel = el('span', '', `LL${offer.loyaltyLevel}`);
      const indexPrice = el('span', '', `${d.currency} ${Number(offer.price).toLocaleString()}`);
      const indexStock = el('span', '', String(offer.stock));
      index.append(indexName, indexLevel, indexPrice, indexStock);list.append(index);
      const fields = row(rows, () => { d.offers.splice(d.offers.indexOf(offer), 1); index.remove(); if(selectedOfferId===offer.id)selectedOfferId=''; applyFilter(); });
      fields.parentElement.dataset.offerId=offer.id;
      fields.parentElement.querySelector('.remove-row').textContent = 'Remove offer';
      const choice = el('div', 'trader-offer-choice');
      const image = el('img', 'trader-offer-image'); image.alt = '';
      const identity = el('div', 'trader-offer-identity');
      const updateChoice = async () => {
        const item = itemOptions().find(entry => entry.id === offer.itemId);
        identity.replaceChildren(el('strong', '', item?.name || 'Choose an item'), el('small', '', item?.id || 'No item selected'));
        indexName.textContent = item?.name || 'Choose an item';
        image.hidden = !item;
        if (!item) return;
        const sourceId = item.cloneFrom || item.id;
        try { const reply = await window.spt.getItemIcons([sourceId]); const icon = reply?.icons?.find(entry => entry.id === sourceId); if (icon?.dataUrl) image.src = icon.dataUrl; else image.hidden = true; }
        catch { image.hidden = true; }
      };
      choice.append(image, identity, button(offer.itemId ? 'Change Item' : 'Pick Item', () => chooseTraderOfferItem(offer, updateChoice), 'secondary-button'));
      fields.append(choice); void updateChoice();
      field(fields, `price-${offer.id}`, 'Price', offer.price, v => {offer.price=v;indexPrice.textContent=`${d.currency} ${Number(v).toLocaleString()}`;}, { type: 'number', min: 1, step: '.01' });
      field(fields, `stock-${offer.id}`, 'Stock', offer.stock, v => {offer.stock=v;indexStock.textContent=String(v);}, { type: 'number', min: 1, max: 1e6 });
      field(fields, `loyalty-${offer.id}`, 'Loyalty level', offer.loyaltyLevel, v => {offer.loyaltyLevel=v;indexLevel.textContent=`LL${v}`;applyFilter();}, { type: 'number', min: 1, max: Math.min(4,ws.data.catalog.traders.find(t=>t.id===d.cloneFrom)?.loyaltyLevels||1) });
      picker(fields, `unlock-${offer.id}`, 'Quest unlock (optional)', ws.data.document.quests.filter(q => q.traderId === d.id), offer.questId, v => offer.questId = v, true);
    };
    d.offers.forEach(add);selectOffer(selectedOfferId);applyFilter();
  }
  function chooseTraderOfferItem(offer, updateChoice) {
    const dialog = el('dialog', 'trader-item-dialog');
    const heading = el('div', 'trader-item-dialog-heading');
    const title = el('h3', '', 'Choose an item for this offer'); title.id = 'trader-offer-picker-title';
    dialog.setAttribute('aria-labelledby', title.id);
    heading.append(title, button('Close', () => dialog.close()));
    const search = el('input', 'workspace-input'); search.type = 'search'; search.placeholder = 'Search item name or template ID';
    search.setAttribute('aria-label', 'Search item catalog');
    const results = el('div', 'trader-item-results');
    let limit = 80;
    const render = () => {
      const term = search.value.trim().toLocaleLowerCase();
      const found = itemOptions().filter(item => `${item.name} ${item.id}`.toLocaleLowerCase().includes(term));
      results.replaceChildren();
      const visible = found.slice(0, limit);
      const images = new Map();
      for (const item of visible) {
        const tile = button('', () => { offer.itemId = item.id; void updateChoice(); setDirty(); dialog.close(); }, 'trader-item-result');
        const img = el('img'); img.alt = ''; img.loading = 'lazy';
        const sourceId = item.cloneFrom || item.id;
        if (!images.has(sourceId)) images.set(sourceId, []);
        images.get(sourceId).push(img);
        tile.append(img, el('span', '', item.name), el('small', '', item.id));
        results.append(tile);
      }
      for (const batch of Array.from(images.keys()).reduce((groups, key, index) => { if (index % 12 === 0) groups.push([]); groups.at(-1).push(key); return groups; }, [])) {
        void window.spt.getItemIcons(batch).then(reply => { for (const icon of reply?.icons || []) for (const img of images.get(icon.id) || []) if (img.isConnected) { if (icon.dataUrl) img.src = icon.dataUrl; else img.hidden = true; } }).catch(() => {});
      }
      if (found.length > limit) results.append(button(`Load more (${found.length - limit} remaining)`, () => { limit += 80; render(); }));
      if (!found.length) results.append(el('p', 'editor-hint', 'No items match your search.'));
    };
    search.addEventListener('input', () => { limit = 80; render(); });
    dialog.addEventListener('close', () => dialog.remove());
    dialog.append(heading, search, results); document.body.append(dialog); dialog.showModal(); render(); search.focus();
  }
  function renderTraderTabs(form, trader) {
    const sections = [...form.querySelectorAll(':scope > .editor-section')];
    const tabs = el('div', 'trader-editor-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Trader editor sections');
    const panels = new Map();
    const labels = [['general', 'General'], ['loyalty', 'Loyalty Levels'], ['assortment', 'Assortment'], ['quests', 'Quests']];
    for (const [key, label] of labels) {
      const tab = button(label, () => select(key), 'trader-editor-tab');
      tab.id = `trader-tab-${key}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `trader-panel-${key}`);
      tabs.append(tab);
      const panel = el('section', 'trader-editor-panel');
      panel.id = `trader-panel-${key}`;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panels.set(key, panel);
    }
    const identitySection = sections[0];
    const settingsSection = sections[1];
    identitySection.classList.add('trader-identity-section');
    settingsSection.classList.add('trader-settings-section');
    const traderId = identitySection.querySelector('.permanent-id');
    const nickname = settingsSection.querySelector('#edit-nickname')?.closest('.editor-field');
    const location = settingsSection.querySelector('#edit-location')?.closest('.editor-field');
    const fullName = identitySection.querySelector('#edit-name')?.closest('.editor-field');
    const description = identitySection.querySelector('#edit-description')?.closest('.editor-field');
    if (traderId && nickname && location && fullName && description) identitySection.append(traderId, nickname, fullName, location, description);
    const generalGrid = el('div', 'trader-general-grid');
    const generalAside = el('div', 'trader-general-aside');
    const inheritedBuy = el('section', 'editor-section trader-buy-categories');
    const baseTrader = ws.data.catalog.traders.find(entry => entry.id === trader.cloneFrom);
    inheritedBuy.append(el('h3', '', 'Buy Categories'), el('p', 'editor-hint', `Inherited from ${baseTrader?.name || 'the selected base trader'}. The current SPT companion applies the base trader's buying rules.`));
    generalAside.append(settingsSection, inheritedBuy);
    generalGrid.append(identitySection, generalAside);
    panels.get('general').append(generalGrid);
    if (sections[2]) panels.get('assortment').append(sections[2]);
    const source = ws.data.catalog.traders.find(entry => entry.id === trader.cloneFrom);
    const loyalty = panels.get('loyalty');
    loyalty.append(el('h3', '', 'Loyalty Levels'), el('p', 'editor-hint', 'Keep the base trader’s defaults or customize each level. Assortment offers unlock at the same level numbers.'));
    const tiers = el('div', 'trader-loyalty-tiers');
    const config = [
      ['minLevel', 'Minimum player level', 0, 79, 1, 1],
      ['minSalesSum', 'Required trade volume (₽)', 0, 1e10, 1, 0],
      ['minStanding', 'Minimum standing', -100, 100, .01, 0],
      ['buyPriceCoef', 'Buyback discount (%)', 0, 100, 1, 40],
      ['insurancePriceCoef', 'Insurance coefficient', 0, 100, 1, 10]
    ];
    for (let i = 0; i < Math.min(4, source?.loyaltyLevels || 1); i++) {
      const level = i + 1;
      const tier = source?.loyaltyTiers?.[i];
      const card = el('section', 'trader-loyalty-tier');
      const title = el('div', 'trader-loyalty-title');
      title.append(el('strong', '', 'Loyalty Level ' + level));
      const status = el('span', 'trader-loyalty-status'); title.append(status);
      const grid = el('div', 'trader-loyalty-fields');
      const toggle = button('', () => {
        if (trader.loyaltyOverrides?.[level]) {
          delete trader.loyaltyOverrides[level];
          if (!Object.keys(trader.loyaltyOverrides).length) delete trader.loyaltyOverrides;
        } else {
          trader.loyaltyOverrides ??= {};
          trader.loyaltyOverrides[level] = Object.fromEntries(config.map(([key,,,,,fallback]) => [key,tier?.[key] ?? fallback]));
        }
        refresh(); setDirty();
        if (trader.loyaltyOverrides?.[level]) grid.querySelector('input')?.focus();
      }, 'secondary-button trader-loyalty-toggle');
      function refresh() {
        const override = trader.loyaltyOverrides?.[level];
        card.dataset.custom = String(!!override);
        status.textContent = override ? 'Custom' : 'Inherited';
        toggle.textContent = override ? 'Use base defaults' : 'Customize';
        toggle.setAttribute('aria-label', toggle.textContent + ' for loyalty level ' + level);
        grid.replaceChildren();
        for (const [key,label,min,max,step,fallback] of config) {
          const input = field(grid, 'loyalty-' + level + '-' + key, label, override?.[key] ?? tier?.[key] ?? fallback, value => { if (override) override[key] = value; }, { type:'number', min, max, step:key === 'minStanding' ? 'any' : step, required:!!override });
          input.disabled = !override;
          if (key === 'buyPriceCoef') input.title = 'SPT pays 100% minus this discount when buying from the player.';
        }
      }
      card.append(title, grid, toggle); refresh(); tiers.append(card);
    }
    loyalty.append(tiers);
    const quests = panels.get('quests');
    quests.append(el('h3', '', `${trader.nickname || trader.name} quests`));
    const hint = el('p', 'editor-hint', trader.revision ? 'Quests saved for this trader use its permanent ID.' : 'Save this trader before creating a quest for it.');
    quests.append(hint);
    if (trader.revision) quests.append(button('+ New Quest', async () => {
      questReturnTraderId = trader.id;
      await open('quests');
      await newDraft('quests');
      if (ws.kind === 'quests' && ws.draft) {
        ws.draft.traderId = trader.id;
        resetHistory();
        renderEditor();
      }
    }, 'secondary-button'));
    if (trader.revision) quests.append(button('Open Quest Tree', async () => {
      if (ws.dirty) { toast('Save or cancel your current edits before opening the Quest Tree.', true); return; }
      try { check(await window.spt.openQuestTree(trader.id)); }
      catch (error) { toast(error.message, true); }
    }, 'secondary-button'));
    const search = el('input', 'workspace-input trader-quest-search');
    search.type = 'search';
    search.placeholder = 'Search this trader’s quests';
    search.setAttribute('aria-label', 'Search this trader’s quests');
    quests.append(search);
    const list = el('div', 'trader-quest-list');
    const owned = ws.data.document.quests.filter(quest => quest.traderId === trader.id);
    const rows = owned.map(quest => {
      const row = el('div', 'trader-quest-entry');
      const openQuest = button(`${quest.name} · r${quest.revision}`, async () => {
        questReturnTraderId = trader.id;
        await open('quests');
        if (ws.kind === 'quests') await edit('quests', quest);
      }, 'trader-quest-open');
      const actions = el('div', 'trader-quest-actions');
      actions.append(button('Duplicate', async () => {
        questReturnTraderId = trader.id;
        await open('quests');
        if (ws.kind !== 'quests') return;
        await newDraft('quests');
        if (ws.kind !== 'quests' || !ws.draft) return;
        const newId = ws.draft.id;
        ws.draft = { ...structuredClone(quest), id: newId, revision: 0, name: `Copy of ${quest.name}`, traderId: trader.id };
        resetHistory();
        renderEditor();
      }, 'secondary-button'), button('Delete', () => removeSaved('quests', quest), 'secondary-button danger-button'));
      row.append(openQuest, actions);
      row.dataset.search = `${quest.name} ${quest.id}`.toLocaleLowerCase();
      list.append(row);
      return row;
    });
    search.addEventListener('input', () => {
      const query = search.value.trim().toLocaleLowerCase();
      rows.forEach(row => { row.hidden = !row.dataset.search.includes(query); });
    });
    quests.append(list);
    const loadImportedQuests = trader.revision && window.spt.listTraderGenQuests ? mountImportedTraderGenQuests(quests,trader,search,list) : null;
    const customGivers = new Set(ws.data.document.traders.map(entry => entry.id));
    const otherQuests = ws.data.document.quests.filter(quest => !customGivers.has(quest.traderId));
    if (otherQuests.length) {
      const recovery = el('details', 'trader-quest-recovery');
      recovery.append(el('summary', '', 'Quests not assigned to a custom trader (' + otherQuests.length + ')'));
      recovery.append(el('p', 'editor-hint', 'Open a quest to review its quest giver.'));
      for (const quest of otherQuests) recovery.append(button('Open ' + quest.name, async () => {
        questReturnTraderId = trader.id;
        await open('quests');
        if (ws.kind === 'quests') await edit('quests', quest);
      }, 'secondary-button'));
      quests.append(recovery);
    }
    form.querySelector('.editor-header').after(tabs, ...panels.values());
    function select(key) {
      traderTab = key;
      if(key==='quests')void loadImportedQuests?.();
      for (const [name, panel] of panels) {
        panel.hidden = name !== key;
        const tab = tabs.querySelector(`#trader-tab-${name}`);
        tab.setAttribute('aria-selected', String(name === key));
        tab.classList.toggle('active', name === key);
        tab.tabIndex = name === key ? 0 : -1;
      }
    }
    form.addEventListener('invalid', event => {
      if (event.target.closest('#trader-panel-loyalty') && traderTab !== 'loyalty') select('loyalty');
    }, true);
    tabs.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const keys = labels.map(([key]) => key);
      const index = keys.indexOf(traderTab);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length;
      select(keys[next]);
      tabs.querySelector(`#trader-tab-${keys[next]}`).focus();
    });
    select(panels.has(traderTab) ? traderTab : 'general');
  }
  let refreshImportedTraderGenQuests;
  window.spt.onTraderGenQuestsChanged?.(id=>refreshImportedTraderGenQuests?.(id));

  function mountImportedTraderGenQuests(container, trader, search, list) {
    const section = el('section','tradergen-quest-archive');
    section.setAttribute('aria-label','Imported TraderGen quests');
    const status = el('p','editor-hint','Import a TraderGen quests.json to bring quests into this list. Review compatibility before deploying.');
    status.setAttribute('role','status');
    const rows = el('div','tradergen-migrated-rows');list.append(rows);
    const server = ws.server;
    const importer = button('Import TraderGen quests',async () => {
      importer.disabled=true;
      try {
        const data = check(await window.spt.importTraderGenQuests(trader.id));
        if(!data.canceled && server===ws.server && section.isConnected) {
          render(data);
          toast(data.unchanged ? 'These TraderGen quests are already imported.' : `${data.quests.length} TraderGen quests imported and ready to edit. Nothing was deployed to SPT.`);
        }
      } catch(error){toast(error.message,true);}
      finally{importer.disabled=false;}
    });
    const header=el('div','tradergen-quest-archive-header');
    const migration=button('Review migration',async()=>{
      try{showQuestMigration(trader,check(await window.spt.migrateTraderGenQuests(trader.id)));}
      catch(error){toast(error.message,true);}
    });
    migration.hidden=true;
    const buttons=el('div','tradergen-archive-buttons');buttons.append(importer,migration);
    header.append(buttons);section.append(header,status);container.insertBefore(section,list);
    const filter=()=>{const query=search.value.trim().toLocaleLowerCase(); for(const row of rows.children)if(row.dataset.search)row.hidden=!row.dataset.search.includes(query);};
    search.addEventListener('input',filter);
    function render(data) {
      if(!section.isConnected || server!==ws.server)return;
      rows.replaceChildren();
      migration.hidden=!data.quests.length;
      const drafts=data.quests.filter(q=>!ws.data.document.quests.some(saved=>saved.id===q.id));
      if(data.quests.length)status.textContent=drafts.length+' TraderGen draft'+(drafts.length===1?'':'s')+' in this quest list. Not deployed to SPT.';
      if(!data.quests.length&&!list.querySelector('.trader-quest-entry'))rows.append(el('p','editor-hint','No quests yet. Create one or import a TraderGen pack.'));
      for(const q of drafts) {
        const row=el('div','trader-quest-entry');
        row.dataset.search=(q.name+' '+q.id).toLocaleLowerCase();
        const open=button(q.name,async()=>{
          try { const result=check(await window.spt.readTraderGenQuest(trader.id,q.id)); if(section.isConnected && server===ws.server) showImportedTraderGenQuest(trader.id,result); }
          catch(error){toast(error.message,true);}
        },'trader-quest-open tradergen-quest-open');
        open.setAttribute('aria-label','Edit imported quest '+q.name);
        row.append(open,el('span','tradergen-quest-badge','Migration draft · Not deployed'));
        rows.append(row);
      }
      filter();
    }
    let loaded=false;
    refreshImportedTraderGenQuests=async id=>{if(id!==trader.id||!section.isConnected||server!==ws.server)return;try{render(check(await window.spt.listTraderGenQuests(id)));}catch(error){status.textContent=error.message;}};
    return async () => {
      if(loaded)return;
      loaded=true;
      try{render(check(await window.spt.listTraderGenQuests(trader.id)));}
      catch(error){loaded=false;if(section.isConnected)status.textContent=error.message;}
    };
  }

  function showQuestMigration(trader, report){
    if(document.querySelector('.quest-migration-review[open]'))return;
    const dlg=el('dialog','trader-item-dialog tradergen-import-dialog quest-migration-review');
    dlg.setAttribute('aria-label','Review quest migration');
    const title=el('div','trader-item-dialog-heading');
    title.append(el('h2','','Review quest migration'),button('Close',()=>dlg.close()));
    const ready=report.rows.filter(q=>q.state==='ready'), blocked=report.rows.filter(q=>q.state==='blocked');
    const done=report.rows.filter(q=>q.state==='migrated');

    const intro=el('p','editor-hint',ready.length+' ready, '+blocked.length+' need support, '+done.length+' already migrated. Blocked quests keep their original data and stay editable drafts.');
    const body=el('div','tradergen-import-details');
    for(const [label,rows] of [['Ready to migrate',ready],['Needs support',blocked],['Already migrated',done]]){
      if(!rows.length)continue;
      const group=el('details');group.open=true;group.append(el('summary','',label+' ('+rows.length+')'));
      const items=el('ul');
      for(const q of rows)items.append(el('li','',q.name+((q.reasons.length?' — '+q.reasons.join(' '):'')+(q.warnings?.length?' — '+q.warnings.join(' '):''))));
      group.append(items);body.append(group);
    }
    const error=el('p','editor-hint');error.setAttribute('role','alert');
    const footer=el('div','tradergen-import-actions');
    const apply=button('Migrate '+ready.length+' ready quest'+(ready.length===1?'':'s')+' to SPT',async()=>{
      if(ws.dirty){error.textContent='Save or cancel your current edits first.';return;}
      apply.disabled=true;
      try{
        const result=check(await window.spt.migrateTraderGenQuests(trader.id,{token:report.token}));
        dlg.close();await load();toast(result.questIds.length+' quests migrated. Restart SPT to load them.');
      }catch(e){error.textContent=e.message;apply.disabled=false;}
    },'primary-button');
    if(ready.length)footer.append(apply);
    dlg.append(title,intro,body,error,footer);dialogClose(dlg);
  }
  function dialogClose(dialog){dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();}
  function showImportedTraderGenQuest(traderId,result) {
    if(document.querySelector('.tradergen-quest-detail[open]'))return;
    const quest=structuredClone(result.quest);
    const dialog=el('dialog','trader-item-dialog tradergen-import-dialog tradergen-quest-detail tradergen-quest-editor');
    const title=el('h2','',quest.name||(result.planning?'New quest':''));title.id='imported-tradergen-quest-title';dialog.setAttribute('aria-labelledby',title.id);
    const header=el('div','trader-item-dialog-heading');header.append(title,button('Close',()=>dialog.close()));

    const note=el('p','editor-hint',result.published?'Migrated story quest. Saving updates the generation companion. Restart SPT to load the revision.':'Editable TraderGen copy. Saving changes this app only, not the original pack or your live SPT install.');
    const body=el('div','tradergen-edit-grid');
    function card(name) { const c=el('section','tradergen-edit-card');c.append(el('h3','',name));body.append(c);return c; }
    function control(parent,key,label,value,options={}) {
      const caption=el('label','tradergen-edit-field',label);
      const input=el(options.multiline?'textarea':'input');input.name=key;
      if(!options.multiline)input.type=options.type||'text';
      if(options.max)input.maxLength=options.max;
      if(options.type==='number'){input.min='0';input.step='1';}
      input.value=value??'';caption.append(input);parent.append(caption);return input;
    }
    function json(parent,key,label,value) {
      const details=el('details','tradergen-quest-source');details.append(el('summary','',label));parent.append(details);
      const widget=control(details,key,'JSON',JSON.stringify(value,null,2),{multiline:true});widget.rows=8;
      return ()=>{
        try{const parsed=JSON.parse(widget.value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();return parsed;}
        catch{details.open=true;widget.focus();throw new Error(label+' must contain a valid JSON object.');}
      };
    }
    const identity=card('Quest details');
    const name=control(identity,'name','Quest name',quest.name,{max:300});
    const description=control(identity,'description','Description',quest.description,{multiline:true});
    const started=control(identity,'startedMessage','Start dialogue',quest.startedMessage,{multiline:true});
    const success=control(identity,'successMessage','Success dialogue',quest.successMessage,{multiline:true});
    const location=control(identity,'location','Map ID',quest.location);
    const rules=card('Unlock rules');
    const base=quest.requirements||{};
    const playerLevel=control(rules,'playerLevel','Minimum player level',base.playerLevel,{type:'number'});
    const delay=control(rules,'previousQuestDelaySeconds','Unlock delay (seconds)',base.previousQuestDelaySeconds,{type:'number'});
    const prevLabel=el('label','tradergen-edit-field','Previous quest');
    const prev=el('select');prev.name='previousQuest';prev.setAttribute('aria-label','Previous quest');
    const other=result.quests.filter(row=>row.id!==quest.id);

    if(base.previousQuest&&!other.some(row=>row.id===base.previousQuest))other.push({id:base.previousQuest,name:'External quest ('+base.previousQuest+')'});
    for(const q of [{id:'',name:'None'},...other]){const option=el('option','',q.name);option.value=q.id;prev.append(option);}
    prev.value=base.previousQuest||'';prevLabel.append(prev);rules.insertBefore(prevLabel,delay.parentElement);
    const extraRules=Object.fromEntries(Object.entries(base).filter(([k])=>!['playerLevel','previousQuestDelaySeconds','previousQuest'].includes(k)));
    const readRules=json(rules,'otherRules','Other unlock rules',extraRules);
    const objectives=card('Objectives');const objectiveRows=el('div');objectives.append(objectiveRows);
    const getters=new Map();
    function objectiveRow(obj) {
      const row=el('section','tradergen-edit-objective');
      const type=control(row,'objectiveType','Objective type',obj.type);
      const caption=control(row,'objectiveDescription','Objective description',obj.description);
      const count=control(row,'objectiveCount','Count',obj.count,{type:'number'});
      const base=Object.fromEntries(Object.entries(obj).filter(([k])=>!['type','description','count'].includes(k)));
      const extra=json(row,'objectiveExtra','Item IDs, zone, and other settings',base);
      row.append(button('Remove objective',()=>{getters.delete(row);row.remove();}));
      getters.set(row,()=>{
        const result=extra();
        if(!type.value.trim())throw new Error('Enter a type for every objective.');
        result.type=type.value.trim();
        if(caption.value||Object.hasOwn(obj,'description'))result.description=caption.value;
        if(count.value!==''){if(!count.validity.valid)throw new Error('Objective count must be a non-negative whole number.');result.count=Number(count.value);}
        return result;
      });
      objectiveRows.append(row);
    }
    quest.objectives.forEach(objectiveRow);
    objectives.append(button('Add objective',()=>objectiveRow({type:'',description:'',count:1})));
    const rewards=card('Rewards');
    const reward=quest.rewards||{};
    const xp=control(rewards,'xp','XP',reward.xp,{type:'number'});
    const readRewards=json(rewards,'rewardData','Money, items, standing and other rewards',Object.fromEntries(Object.entries(reward).filter(([k])=>k!=='xp')));

    const extra=json(identity,'otherFields','Other quest fields',Object.fromEntries(Object.entries(quest).filter(([k])=>!['id','traderId','name','description','startedMessage','successMessage','location','requirements','rewards','objectives'].includes(k))));
    const feedback=el('p','editor-hint');feedback.setAttribute('role','alert');
    const footer=el('div','trader-item-dialog-heading tradergen-editor-footer');
    const save=button('Save quest',async()=>{
      save.disabled=true;feedback.textContent='';
      try {
        if(!name.value.trim())throw new Error('Enter a quest name.');
        if([playerLevel,delay,xp].some(input=>!input.validity.valid))throw new Error('Level, delay and XP must be non-negative whole numbers.');
        const definition={...extra(),id:quest.id,traderId:quest.traderId,name:name.value.trim()};
        for(const field of [description,started,success,location])if(field.value||Object.hasOwn(quest,field.name))definition[field.name]=field.value;
        const rules={...readRules()};delete rules.previousQuest;delete rules.previousQuestDelaySeconds;delete rules.playerLevel;
        if(playerLevel.value!=='')rules.playerLevel=Number(playerLevel.value);
        if(prev.value){rules.previousQuest=prev.value;if(delay.value!=='')rules.previousQuestDelaySeconds=Number(delay.value);}
        if(Object.keys(rules).length||Object.hasOwn(quest,'requirements'))definition.requirements=rules;
        definition.objectives=[...getters.values()].map(read=>read());
        const rewards={...readRewards()};delete rewards.xp;
        if(xp.value!=='')rewards.xp=Number(xp.value);
        if(Object.keys(rewards).length||Object.hasOwn(quest,'rewards'))definition.rewards=rewards;
        if(result.published){
          const updated={...result.published,name:definition.name,description:definition.description??'',traderGenStory:definition,
            minLevel:definition.requirements?.playerLevel??1,previousQuestId:definition.requirements?.previousQuest??''};
          check(await window.spt.saveDefinition({kind:'quests',definition:updated,expectedDocumentRevision:result.documentRevision}));
          dialog.close();await load();toast('Quest saved. Restart SPT to load the revision.');
        }else{

          check(await window.spt.saveTraderGenQuest(traderId,{id:quest.id,version:result.version,quest:definition,planning:result.planning===true}));
          dialog.close();toast('Imported quest saved locally.');
        }
      } catch(error){feedback.textContent=error.message;}
      finally{save.disabled=false;}
    },'primary');
    footer.append(feedback,button('Cancel',()=>dialog.close()),save);
    dialog.append(header,note,body,footer);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
  }

  function questEditor(form, d) {
    const s = section(form, 'Quest availability');
    picker(s, 'traderId', 'Quest giver', traderOptions(), d.traderId, v => d.traderId = v);
    field(s, 'minLevel', 'Minimum player level', d.minLevel, v => d.minLevel = v, { type: 'number', min: 1, max: 79 });
    picker(s, 'previousQuestId', 'Previous quest (optional)', questOptions().filter(q => q.id !== d.id), d.previousQuestId, v => d.previousQuestId = v, true);
    const objectives = section(form, 'Objectives', 'All objectives must be completed. Visit objectives use saved quest zones from WTT Zone System.'); const rows = el('div'); objectives.append(rows);
    let zoneRequest;
    const getZones = () => zoneRequest ||= window.spt.listQuestZones().then(check);
    const add = objective => {
      const fields = row(rows, () => d.objectives.splice(d.objectives.indexOf(objective), 1));
      field(fields, `type-${objective.id}`, 'Objective type', objective.type, v => {
        objective.type = v;
        if (v === 'visit') { objective.count = 1; objective.location = ''; countInput.value = '1'; }
        countInput.closest('.editor-field').hidden = v === 'visit';
        countInput.disabled = v === 'visit';
        details();
      }, { choices: [{ id: 'handover', name: 'Hand over items' }, { id: 'kill', name: 'Eliminate enemies' }, { id: 'survive', name: 'Survive and extract' }, { id: 'visit', name: 'Visit a quest zone' }] });
      const countInput = field(fields, `count-${objective.id}`, 'Count', objective.count, v => objective.count = v, { type: 'number', min: 1, max: 10000 });
      countInput.closest('.editor-field').hidden = objective.type === 'visit';
      countInput.disabled = objective.type === 'visit';
      const extra = el('div', 'objective-extra'); fields.append(extra);
      const details = () => {
        extra.replaceChildren();
        if (objective.type === 'handover') {
          picker(extra, `target-${objective.id}`, 'Item to hand over', itemOptions(), objective.itemId, v => objective.itemId = v);
          field(extra, `fir-${objective.id}`, 'Found in raid required', String(objective.foundInRaid), v => objective.foundInRaid = v === 'true', { choices: [{ id: 'false', name: 'No' }, { id: 'true', name: 'Yes' }] });
        } else if (objective.type === 'visit') {
          const slot = el('div'); extra.append(slot);
          slot.append(el('p', 'editor-hint', 'Loading saved quest zones…'));
          getZones().then(data => {
            if (!slot.isConnected) return;
            slot.replaceChildren();
            const available = data.zones.filter(z => z.active && z.type === 'exploration');
            const saved = data.zones.find(z => z.triggerId === objective.zoneId);
            const choices = [{ id: '', name: 'Choose a quest zone' }, ...available.map(z => ({ id: z.triggerId,
              name: z.name + ' · ' + z.mapName + ' · ' + z.packName }))];
            const unavailable = objective.zoneId && !available.some(z => z.triggerId === objective.zoneId);
            if (unavailable) choices.push({ id: objective.zoneId, name: (saved?.name || objective.zoneName || 'Previously linked zone') + ' (not active)' });
            field(slot, 'quest-zone-' + objective.id, 'Quest zone', objective.zoneId || '', value => {
              const zone = available.find(z => z.triggerId === value);
              objective.zoneId = value; objective.zoneName = zone?.name || saved?.name || objective.zoneName || '';
            }, { choices, required: true });
            if (unavailable) slot.append(el('p', 'editor-hint', 'This link is preserved, but it cannot complete until the zone is enabled and deployed.'));
            else if (!available.length) slot.append(el('p', 'editor-hint', 'Add a Quest zone in Raid Editor, save the pack, and check WTT Zone System to make it available here.'));
          }).catch(error => { if (slot.isConnected) slot.replaceChildren(el('p', 'editor-hint', error.message || 'Saved quest zones could not be loaded.')); });
        } else {
          if (objective.type === 'kill') field(extra, `enemy-${objective.id}`, 'Enemy type', objective.target, v => objective.target = v, { choices: [{ id: 'Savage', name: 'Scavs' }, { id: 'AnyPmc', name: 'PMCs' }, { id: 'Any', name: 'Any enemy' }] });
          field(extra, `map-${objective.id}`, 'Map', objective.location, v => objective.location = v, { choices: [{ id: '', name: 'Any map' }, ...ws.data.catalog.locations.map(m => ({ id: m.gameId || m.id, name: m.name }))] });
        }
      }; details();
    };
    d.objectives.forEach(add); objectives.append(button('+ Add objective', () => { const o = { id: id(), type: 'handover', itemId: '', count: 1, foundInRaid: false, target: 'Savage', location: '' }; d.objectives.push(o); add(o); setDirty(); }));
    const rewards = section(form, 'Completion rewards'); const grid = el('div', 'field-grid'); rewards.append(grid);
    field(grid, 'rewardXp', 'Experience', d.rewardXp, v => d.rewardXp = v, { type: 'number', min: 0, max: 1e7 });
    field(grid, 'rewardRoubles', 'Roubles', d.rewardRoubles, v => d.rewardRoubles = v, { type: 'number', min: 0, max: 1e9 });
    field(grid, 'rewardStanding', 'Trader standing', d.rewardStanding, v => d.rewardStanding = v, { type: 'number', min: 0, max: 10, step: '.01' });
    const rewardRows = el('div'); rewards.append(rewardRows);
    const addReward = reward => { const fields = row(rewardRows, () => d.rewardItems.splice(d.rewardItems.indexOf(reward), 1)); picker(fields, `reward-${reward.id}`, 'Reward item', itemOptions(), reward.itemId, v => reward.itemId = v); field(fields, `amount-${reward.id}`, 'Count', reward.count, v => reward.count = v, { type: 'number', min: 1, max: 1e6 }); };
    d.rewardItems.forEach(addReward); rewards.append(button('+ Add item reward', () => { const r = { id: id(), itemId: '', count: 1 }; d.rewardItems.push(r); addReward(r); setDirty(); }));
  }
  function renderQuestSheet(form, d, header, footer) {
    const sections = [...form.querySelectorAll(':scope > .editor-section')];
    form.classList.add('quest-sheet-form');
    form.dataset.questSheetId = d.id;

    const top = el('div', 'q-top');
    const breadcrumb = el('div', 'q-top-left');
    const back = header.querySelector(':scope > button');
    if (back) breadcrumb.append(back);
    breadcrumb.append(el('span', 'q-crumb', d.revision ? 'Trader Gen  /  Quests  /  Edit quest' : 'Trader Gen  /  Quests  /  New quest'));
    const actions = header.querySelector('.edit-actions');
    const cancel = actions.querySelector('[data-edit-action="cancel"]');
    top.append(breadcrumb, actions);

    const hero = el('div', 'q-hero');
    const heroCopy = el('div', 'q-hero-copy');
    heroCopy.append(el('p', 'q-eyebrow', 'TRADER GEN  /  STORY QUEST'), el('h2', '', d.revision ? 'Edit quest' : 'New quest'),
      el('p', '', 'Write the brief, set the tasks, and decide what players earn.'));
    const owner = el('div', 'q-owner');
    const portrait = el('img');
    portrait.alt = '';
    const giverName = el('b');
    const byline = el('div');
    byline.append(el('small', '', 'QUEST GIVER'), giverName);
    owner.append(portrait, byline);
    hero.append(heroCopy, owner);
    header.replaceWith(top, hero);

    const body = el('div', 'q-body');
    const sidebar = el('aside', 'q-summary');
    const draftState = header.querySelector('#draft-state');
    draftState.className = 'q-pill';
    draftState.setAttribute('role', 'status');
    const draftTitle = el('h3', '', 'Untitled quest');
    const jump = el('nav', 'q-jump');
    jump.setAttribute('aria-label', 'Jump to quest section');
    const tip = el('div', 'q-note');
    tip.append(el('b', '', 'One page, any order'), el('p', '', 'Jump between sections without leaving your draft.'));
    sidebar.append(draftState, el('p', 'q-eyebrow', 'QUEST DOSSIER'), draftTitle, jump, tip);
    const grid = el('div', 'q-sheet-grid');
    body.append(sidebar, grid);
    hero.after(body);

    const cards = [
      ['details', 'Quest details', 'What players see'],
      ['unlock', 'Unlock rules', 'When the quest opens'],
      ['objectives', 'Objectives', 'What players must do'],
      ['rewards', 'Rewards', 'What players earn']
    ];
    const badges = new Map();
    sections.forEach((section, index) => {
      const [key, name, hint] = cards[index];
      const number = String(index + 1).padStart(2, '0');
      const id = 'quest-sheet-' + key;
      const panel = el('div', 'quest-step-panel');
      panel.id = id;
      const heading = section.querySelector('h3');
      heading.id = id + '-heading';
      section.setAttribute('aria-labelledby', heading.id);
      heading.textContent = name;
      heading.tabIndex = -1;
      const cardHead = el('div', 'q-card-head');
      const cardTitle = el('div');
      heading.before(cardHead);
      cardTitle.append(heading, el('p', 'q-card-sub', hint));
      cardHead.append(el('span', 'q-marker', number), cardTitle);
      panel.append(section);
      grid.append(panel);
      const link = el('a', 'q-jump-link');
      link.href = '#' + id;
      const badge = el('span', 'q-jump-count');
      badges.set(key, badge);
      link.append(el('span', 'q-jump-num', number), el('span', '', name), badge);
      link.addEventListener('click', event => {
        event.preventDefault();
        heading.focus({ preventScroll: true });
        // Scroll the form pane, not the desktop app shell.
        const pane = body.getBoundingClientRect();
        const card = panel.getBoundingClientRect();
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        body.scrollTo({ top: body.scrollTop + card.top - pane.top - 4, behavior });
      });
      jump.append(link);
    });

    const name = form.querySelector('#edit-name');
    const target = form.querySelector('#edit-traderId');
    name.placeholder = 'e.g. A Quiet Delivery';
    form.querySelector('label[for="edit-name"]').textContent = 'Quest name';
    form.querySelector('#edit-description').placeholder = 'What does the trader need, and why?';
    const empty = el('p', 'q-empty', 'No objectives yet. Add one to define what the player must do.');
    sections[2].querySelector('.editor-hint').after(empty);

    const group = el('div', 'q-actions');
    cancel.textContent = 'Cancel';
    group.append(cancel, footer.querySelector('#save-generation'));
    footer.querySelector('.editor-hint').textContent = (d.revision ? 'Save Quest' : 'Create Quest') + ' writes to your generation mod. Restart SPT to load the saved revision.';
    footer.append(group);

    const silhouette = 'assets/trader-silhouette.svg';
    function sync() {
      const title = name.value.trim();
      draftTitle.textContent = title || 'Untitled quest';
      draftState.dataset.dirty = String(ws.dirty);
      const giver = ws.data.document.traders.find(trader => trader.id === d.traderId);
      const choice = target.value.replace(/\s*\[[^\]]+\]$/, '').trim();
      giverName.textContent = giver?.nickname || giver?.name || choice || 'Choose a trader';
      const src = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(giver?.portrait || '') ? giver.portrait : silhouette;
      if (portrait.getAttribute('src') !== src) portrait.src = src;
      badges.get('details').textContent = title ? '✓' : '';
      const objectiveCount = d.objectives.length;
      badges.get('objectives').textContent = String(objectiveCount);
      badges.get('rewards').textContent = String(d.rewardItems.length);
      empty.hidden = objectiveCount > 0;
    }
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    form.addEventListener('click', () => queueMicrotask(sync));
    sync();
  }
  async function saveDraft(event) {
    if (event.currentTarget?.dataset.portraitLoading) { event.preventDefault(); toast('Wait for the portrait to finish loading.'); return; }
    event.preventDefault(); if (ws.saving) return;
    if (ws.draftKind === 'traders' && !ws.draft.name?.trim()) {
      const nameInput = $('edit-name');
      nameInput?.setCustomValidity('Full Name is required.');
      nameInput?.reportValidity();
      nameInput?.focus();
      return;
    }
    const d = structuredClone(ws.draft);
    const storySave=storyAssetOpen()&&['bots','items'].includes(ws.draftKind);
    try {
      if(storySave&&storyAssets.target!==null&&ws.draftKind==='items'&&ws.data.document.encounters.some(e=>e.triggerItemId===d.id&&e.id!==storyAssets.caseDraft?.id))throw Error('This item already starts a different case. Choose a different trigger.');
      if(storySave&&storyAssets.target!==null&&ws.draftKind==='items'&&!isEncounterTrigger(d)){document.querySelector('#item-tab-loot')?.click();throw Error('Turn on natural loot distribution and set a positive weight before attaching this trigger.');}
      if($('save-generation')?.dataset.propertiesLoading==='true')throw new Error('Wait for the compatible item properties to load before saving.');
      if(d._gunBuilder?.dirty)throw new Error('Finalize and equip the gun build, or discard its builder draft, before saving the NPC.');
      delete d._gunBuilder;delete d._equipmentMode;
      if (d._overrideText !== undefined) { try { d.overrides = JSON.parse(d._overrideText); } catch { throw new Error('Item property overrides must be valid JSON.'); } delete d._overrideText; }
      if (d._equipmentRows) { d.equipment = {}; for (const row of d._equipmentRows) { d.equipment[row.slot] ??= []; if (!d.equipment[row.slot].includes(row.itemId)) d.equipment[row.slot].push(row.itemId); } delete d._equipmentRows; }
      ws.saving = true; $('save-generation').disabled = true; $('save-generation').textContent = 'Saving to your server…'; $('editor-error').hidden = true;
      const result = check(await window.spt.saveDefinition({ kind: ws.draftKind, definition: d, expectedDocumentRevision: ws.data.document.revision }));
      ws.data.document = result.document; ws.data.status = result.status; ws.draft = structuredClone(result.definition); ws.dirty = false;resetHistory();
      if(storySave&&storyAssets.target!==null&&!result.definition.leaderId){finishStoryAssets(result.definition);toast(result.definition.name+' saved and attached. Save the encounter when ready.');return;}
      renderEditor(); library(); status(); workspaceHeader();updateEditActions(); toast(`${result.definition.name} saved to the server. Restart SPT to load this revision.`);
    } catch (e) { error(e.message); }
    finally { ws.saving = false; updateEditActions();if ($('save-generation')) { $('save-generation').disabled = !ws.data.status.installed; $('save-generation').textContent = storyAssetOpen()&&storyAssets.target!==null&&ws.draftKind==='items'?'Save & attach item':storyAssetOpen()&&storyAssets.target!==null&&ws.draftKind==='bots'&&!ws.draft?.leaderId?'Save & attach NPC':ws.draftKind === 'bots' ? 'Save NPC preset' : ws.draftKind === 'traders' ? 'Save Trader' : ws.draftKind === 'quests' ? (ws.draft?.revision ? 'Save Quest' : 'Create Quest') : ws.draftKind === 'encounters' ? (ws.draft?.revision ? 'Save encounter' : 'Create encounter') : 'Save to server →'; } }
  }
  $('generator-menu-toggle').addEventListener('click', () => $('generator-menu').hidden ? openMenu() : closeMenu());
  $('generator-menu-close').addEventListener('click', () => closeMenu());
  $('generator-menu-backdrop').addEventListener('click', () => closeMenu());
  $('home-button').addEventListener('click', openHome);
  document.querySelectorAll('[data-rail-kind]').forEach(nav => nav.addEventListener('click', () => {
    if (nav.dataset.railKind === 'home') openHome();
    else open(nav.dataset.railKind);
  }));
  document.querySelectorAll('[data-trader-nav]').forEach(nav => nav.addEventListener('click', () => {
    if (nav.dataset.traderNav === 'home') openHome();
    else open(nav.dataset.traderNav);
  }));
  document.querySelectorAll('[data-home-kind]').forEach(nav => nav.addEventListener('click', () => open(nav.dataset.homeKind)));
  const railExpanded = localStorage.getItem('spt-desktop-rail-expanded') !== 'false';
  document.body.classList.toggle('rail-expanded', railExpanded);
  $('desktop-rail-expand').setAttribute('aria-pressed', String(railExpanded));
  $('desktop-rail-expand').addEventListener('click', () => {
    const expanded = document.body.classList.toggle('rail-expanded');
    $('desktop-rail-expand').setAttribute('aria-pressed', String(expanded));
    $('desktop-rail-expand').title = expanded ? 'Collapse navigation' : 'Expand navigation';
    localStorage.setItem('spt-desktop-rail-expanded', String(expanded));
  });
  const libraryWidthKey = 'spt-workspace-library-width';
  const savedLibraryWidth = Number(localStorage.getItem(libraryWidthKey));
  const divider = $('library-divider');
  const panel = $('generator-panel');
  const setLibraryWidth = width => {
    const available = panel.clientWidth;
    const next = Math.round(Math.max(160, Math.min(420, Math.min(width, available - 470))));
    panel.style.setProperty('--library-width', `${next}px`);
    divider.setAttribute('aria-valuenow', String(next));
    localStorage.setItem(libraryWidthKey, String(next));
  };
  if (Number.isFinite(savedLibraryWidth) && savedLibraryWidth >= 160 && savedLibraryWidth <= 420) setLibraryWidth(savedLibraryWidth);
  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panel.querySelector('.library').getBoundingClientRect().width;
    divider.setPointerCapture(event.pointerId);
    const move = current => setLibraryWidth(startWidth + current.clientX - startX);
    const finish = () => { divider.removeEventListener('pointermove', move); divider.removeEventListener('pointerup', finish); };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', finish);
  });
  divider.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') $('reset-workspace-layout').click();
    else setLibraryWidth(panel.querySelector('.library').getBoundingClientRect().width + (event.key === 'ArrowRight' ? 10 : -10));
  });
  $('reset-workspace-layout').addEventListener('click', () => {
    panel.style.removeProperty('--library-width');
    divider.removeAttribute('aria-valuenow');
    localStorage.removeItem(libraryWidthKey);
  });
  document.querySelectorAll('.workspace-nav').forEach(n => n.addEventListener('click', () => open(n.dataset.kind)));
  document.querySelectorAll('[data-workspace-shortcut]').forEach(n=>n.addEventListener('click',()=>open(n.dataset.workspaceShortcut)));
  for (const kind of ['bots', 'encounters']) $(`tab-${kind}`).addEventListener('click', () => open(kind));
  $('character-sections').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if(!state.storyEncountersEnabled)return;
    const kind = event.key === 'Home' ? 'bots' : event.key === 'End' ? 'encounters' : ws.kind === 'bots' ? 'encounters' : 'bots';
    open(kind).then(() => $(`tab-${kind}`).focus());
  });
  document.addEventListener('keydown', event => {
    if ($('generator-menu').hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(); return; }
    if (event.key !== 'Tab') return;
    const controls = [$('generator-menu-toggle'), ...$('generator-menu').querySelectorAll('button:not(:disabled)')];
    const index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1).focus(); }
    else if (!event.shiftKey && (index < 0 || index === controls.length - 1)) { event.preventDefault(); controls[0].focus(); }
  });
  $('library-search').addEventListener('input',()=>{library();botGallery?.filter($('library-search').value);});
  $('refresh-workspace').addEventListener('click', () => load(true));
  window.spt.onQuestTreeEdit?.(async input => {
    if (ws.dirty) { toast('Save or cancel your current edits before opening a quest from the Quest Tree.', true); return; }
    try {
      if(input.action==='open-imported'){
        const result=check(await window.spt.readTraderGenQuest(input.traderId,input.questId));
        showImportedTraderGenQuest(input.traderId,result);return;
      }

      if(input.action==='open-plan'&&input.mode==='imported'){
        showImportedTraderGenQuest(input.traderId,input.editor);return;
      }
      questReturnTraderId = ws.data?.document.traders.some(trader => trader.id === input.traderId) ? input.traderId : null;
      await open('quests');
      if (ws.kind !== 'quests') return;
      if(input.action==='open-plan'){
        const result=check(await window.spt.newDefinition('quests'));
        await edit('quests',{...result.definition,id:input.questId,traderId:input.traderId,previousQuestId:input.previousQuestId,name:''});
      }else if (input.action === 'new') {
        await newDraft('quests');
        if (ws.draft) { ws.draft.traderId = input.traderId; resetHistory(); renderEditor(); }
      } else {
        const quest = ws.data.document.quests.find(entry => entry.id === input.questId);
        if (!quest) throw new Error('That quest is no longer saved. Refresh the Quest Tree.');
        await edit('quests', quest);
      }
    } catch (error) { toast(error.message, true); }
  });
  window.spt.onQuestTreeChanged?.(async () => {
    if (!ws.data) return;
    if (ws.dirty) { toast('Quest Tree saved a change. Save or cancel your current edits, then refresh this workspace.'); return; }
    const activeId = ws.draftKind === 'quests' ? ws.draft?.id : null;
    await load(true);
    if (activeId) {
      const updated = ws.data.document.quests.find(entry => entry.id === activeId);
      if (updated) { ws.draft = structuredClone(updated); resetHistory(); renderWorkspace(); }
    }
  });
  $('install-companion').addEventListener('click', async () => {
    $('install-companion').disabled = true;
    try { await installGeneratorCompanion(); }
    finally { $('install-companion').disabled = false; }
  });
  window.addEventListener('spt:connected', event => { if (ws.server && ws.server !== event.detail.serverPath) { clearBotSource(); ws.data = null; ws.draft = null; ws.dirty = false; ws.spaces = freshSpaces(); ws.botPage = 'gallery'; Object.assign(sourceState, { selected: 'assault', category: 'All types', query: '' }); } });
  document.addEventListener('keydown',event=>{if(document.body.dataset.view!=='workspace'||!ws.draft||!(event.ctrlKey||event.metaKey)||event.altKey)return;if(event.key.toLowerCase()==='z'||event.key.toLowerCase()==='y'){event.preventDefault();restoreHistory(event.shiftKey||event.key.toLowerCase()==='y'?'redo':'undo');}});
})();
