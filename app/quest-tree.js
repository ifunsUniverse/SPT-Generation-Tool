(() => {
  const $ = id => document.getElementById(id);
  const state = { quests: [], traders: [], nativeTraders: [], nativeQuests: [], revision: 0, traderId: '', view: 'current', nodes: {}, groups: [], selected: '', selectedGroup: '', linking: '', unlinking: '', zoom: 1, panX: 38, panY: 38, undo: [], redo: [], busy: false };
  const canvas = $('tree-canvas'), world = $('tree-world'), groupLayer = $('tree-groups'), nodeLayer = $('tree-nodes'), wires = $('tree-wires');
  let layoutTimer = null, fittedFirstGraph = false, importRequest = 0, viewChoice = 0;
  let importsLoaded=false, imported = [], importedNodes = new Map(), importVersion = '', importUndo=[], importRedo=[];
  const isImported = () => state.view === 'imported';
  let plans=[], placement=null, planningReady=false, planningToken=0;
  const sourceDrafts = () => imported.filter(q=>!state.quests.some(saved=>saved.id===q.id));
  const actual = () => isImported()?sourceDrafts():[...state.quests,...sourceDrafts()];
  const mode = () => isImported()?'imported':'generated';
  const pendingPlans = () => plans.filter(p=>(!isImported()||p.mode==='imported')&&!p.completed&&!actual().some(q=>q.id===p.id));
  function graphQuests(){return [...actual(),...pendingPlans().map(p=>({...p,traderId:state.traderId,name:'New quest',planning:true}))];}

  function message(value, error = false) { $('tree-message').textContent = value; $('tree-message').classList.toggle('error', error); }
  function check(result) { if (!result?.ok) throw new Error(result?.message || 'Quest Tree operation failed.'); return result; }
  function traderName(id) { return state.traders.find(t => t.id === id)?.nickname || state.traders.find(t => t.id === id)?.name || state.nativeTraders.find(t => t.id === id)?.name || id; }
  function visibleQuests(){const quests=graphQuests();return state.view==='all'?quests:quests.filter(q=>q.traderId===state.traderId);}
  function position(quest, index) { if(quest.planning)return quest.point; if(quest.sourceDraft)return importedNodes.get(quest.id); if(quest.migratedFromTraderGen&&quest.traderId===state.traderId&&!importsLoaded&&!state.nodes[quest.id])return {x:70+Math.floor(index/6)*285,y:75+(index%6)*125}; return state.nodes[quest.id] || (state.nodes[quest.id] = plans.find(p=>p.id===quest.id&&p.mode==='generated')?.point || (quest.migratedFromTraderGen?importedNodes.get(quest.id):null) || { x: 70 + Math.floor(index / 6) * 285, y: 75 + (index % 6) * 125 }); }
  function layoutSnapshot() { return structuredClone({nodes:state.nodes,groups:state.groups,importedNodes}); }
  function stacks(){return isImported()?[importUndo,importRedo]:[state.undo,state.redo];}
  function restoreLayout(snapshot){
    for(const q of sourceDrafts())if(snapshot.importedNodes.has(q.id))importedNodes.set(q.id,snapshot.importedNodes.get(q.id));
    if(!isImported()){state.nodes=snapshot.nodes;state.groups=snapshot.groups;}
  }
  function rememberLayout() { const [undo,redo]=stacks(); undo.push(layoutSnapshot()); if (undo.length > 60) undo.shift(); redo.length = 0; updateHistory(); }
  function updateHistory() { const [undo,redo]=stacks(); $('tree-undo').disabled = !undo.length; $('tree-redo').disabled = !redo.length; }
  function transform() { world.style.transform = `translate(${state.panX}px,${state.panY}px) scale(${state.zoom})`; $('tree-zoom').textContent = `${Math.round(state.zoom * 100)}%`; }
  function scheduleLayoutSave(scope='both') {
    if(importVersion && scope!=='generated' && importedNodes.size){
      const id=state.traderId;
      window.questTree.importLayout(id,Object.fromEntries(importedNodes),importVersion).then(check).then(()=>{
        if(id===state.traderId)message('Imported graph layout saved');
      }).catch(error=>message(error.message,true));
    }
    if(isImported()||scope==='imported')return;
    clearTimeout(layoutTimer);
    message('Saving graph layout…');
    layoutTimer = setTimeout(async () => {
      try { check(await window.questTree.layout({ nodes: state.nodes, groups: state.groups })); message('Graph layout saved'); }
      catch (error) { message(error.message, true); }
    }, 250);
  }
  function counts() { const quests = visibleQuests(), ids = new Set(quests.map(q => q.id)); $('tree-count').textContent = `${quests.length} quests · ${quests.filter(q => ids.has(q.previousQuestId)).length} connections`; }
  function wirePath(from, to) { const bend = Math.max(80, Math.abs(to.x - from.x) * .48); return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`; }
  function drawWires(pointer) {
    wires.replaceChildren();
    const byId = new Map(visibleQuests().map((q, i) => [q.id, { quest: q, point: position(q, i) }]));
    for (const { quest, point } of byId.values()) {
      const previous = byId.get(quest.previousQuestId);
      if (!previous || quest.id === state.unlinking) continue;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class',quest.planning||quest.sourceDraft?'tree-wire planned':'tree-wire');
      path.dataset.from = quest.previousQuestId; path.dataset.to = quest.id;
      path.setAttribute('d', wirePath({ x: previous.point.x + 220, y: previous.point.y + 46 }, { x: point.x, y: point.y + 46 }));
      wires.append(path);
    }
    if (pointer && state.linking && byId.has(state.linking)) {
      const from = byId.get(state.linking).point;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class', 'tree-wire draft');
      path.setAttribute('d', wirePath({ x: from.x + 220, y: from.y + 46 }, pointer));
      wires.append(path);
    }
  }
  function graphPoint(clientX, clientY) { const bounds = canvas.getBoundingClientRect(); return { x: (clientX - bounds.left - state.panX) / state.zoom, y: (clientY - bounds.top - state.panY) / state.zoom }; }
  function select(id) { state.selected = id; state.selectedGroup = ''; for (const node of nodeLayer.children) node.classList.toggle('selected', node.dataset.id === id); for (const group of groupLayer.children) group.classList.remove('selected'); inspect(); }
  function selectGroup(id) { state.selected = ''; state.selectedGroup = id; for (const node of nodeLayer.children) node.classList.remove('selected'); for (const group of groupLayer.children) group.classList.toggle('selected', group.dataset.id === id); inspect(); }
  function visibleGroups() { if(isImported())return []; return state.view === 'all' ? state.groups : state.groups.filter(group => group.traderId === state.traderId); }
  function renderGroups() {
    groupLayer.replaceChildren();
    for (const group of visibleGroups()) {
      const box = document.createElement('section'); box.className = 'tree-group'; box.dataset.id = group.id;
      box.style.left = `${group.x}px`; box.style.top = `${group.y}px`; box.style.width = `${group.width}px`; box.style.height = `${group.height}px`;
      box.style.setProperty('--group-color', group.color);
      box.classList.toggle('selected', state.selectedGroup === group.id);
      const head = document.createElement('div'); head.className = 'tree-group-head'; head.textContent = group.name;
      const resize = document.createElement('div'); resize.className = 'tree-group-resize'; resize.title = 'Resize chapter group';
      box.addEventListener('click', event => { if (event.target === box) selectGroup(group.id); });
      const startDrag = (event, mode) => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation(); selectGroup(group.id); rememberLayout();
        const start = graphPoint(event.clientX, event.clientY), initial = { x: group.x, y: group.y, width: group.width, height: group.height };
        const handle = event.currentTarget; handle.setPointerCapture(event.pointerId);
        const move = current => {
          const next = graphPoint(current.clientX, current.clientY);
          if (mode === 'move') { group.x = initial.x + next.x - start.x; group.y = initial.y + next.y - start.y; box.style.left = `${group.x}px`; box.style.top = `${group.y}px`; }
          else { group.width = Math.max(180, initial.width + next.x - start.x); group.height = Math.max(120, initial.height + next.y - start.y); box.style.width = `${group.width}px`; box.style.height = `${group.height}px`; }
        };
        const finish = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); scheduleLayoutSave(); };
        handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish);
      };
      head.addEventListener('pointerdown', event => startDrag(event, 'move'));
      resize.addEventListener('pointerdown', event => startDrag(event, 'resize'));
      box.append(head, resize); groupLayer.append(box);
    }
  }
  function validate() {
    const quests = graphQuests();
    const errors = new Map(), byId = new Map(quests.map(q => [q.id, q]));
    const validIds = new Set([...byId.keys(), ...state.nativeQuests.map(q => q.id)]);
    for (const quest of quests) {
      if (quest.previousQuestId === quest.id) errors.set(quest.id, 'A quest cannot require itself.');
      else if (quest.previousQuestId && !validIds.has(quest.previousQuestId)) errors.set(quest.id, 'Previous quest is missing.');
      const seen = new Set([quest.id]); let current = quest;
      while (current?.previousQuestId && byId.has(current.previousQuestId)) {
        if (seen.has(current.previousQuestId)) { errors.set(quest.id, 'Circular prerequisite chain.'); break; }
        seen.add(current.previousQuestId); current = byId.get(current.previousQuestId);
      }
      if (!state.traders.some(t => t.id === quest.traderId) && !state.nativeTraders.some(t => t.id === quest.traderId)) errors.set(quest.id, 'Quest giver is missing.');
    }
    return errors;
  }
  function inspect() {
    const panel = $('tree-inspector-content'); panel.replaceChildren(); panel.classList.remove('quest-details');
    const group = state.groups.find(entry => entry.id === state.selectedGroup);
    if (group) {
      const heading = document.createElement('h3'); heading.textContent = 'Chapter group';
      const nameLabel = document.createElement('label'); nameLabel.textContent = 'Name'; nameLabel.htmlFor = 'tree-group-name';
      const name = document.createElement('input'); name.id = 'tree-group-name'; name.value = group.name; name.maxLength = 100;
      const colorLabel = document.createElement('label'); colorLabel.textContent = 'Color'; colorLabel.htmlFor = 'tree-group-color';
      const color = document.createElement('input'); color.id = 'tree-group-color'; color.type = 'color'; color.value = group.color;
      const save = document.createElement('button'); save.textContent = 'Apply chapter details'; save.addEventListener('click', () => { rememberLayout(); group.name = name.value.trim() || 'Chapter'; group.color = color.value; render(); selectGroup(group.id); scheduleLayoutSave(); });
      const remove = document.createElement('button'); remove.textContent = 'Remove group'; remove.addEventListener('click', () => { rememberLayout(); state.groups = state.groups.filter(entry => entry.id !== group.id); state.selectedGroup = ''; render(); scheduleLayoutSave(); });
      panel.append(heading, Object.assign(document.createElement('p'), { textContent: 'Visual organization only. Removing this group keeps its quests.' }), nameLabel, name, colorLabel, color, save, remove);
      return;
    }
    const quest = visibleQuests().find(q => q.id === state.selected);
    if (!quest) { panel.append(Object.assign(document.createElement('p'), { textContent: 'Select a quest to inspect its prerequisite.' })); return; }
    const heading = document.createElement('h3'); heading.textContent = quest.name;
    const owner = document.createElement('p'); owner.textContent = traderName(quest.traderId);
    const code = document.createElement('code'); code.textContent = quest.id;
    const label = document.createElement('label'); label.textContent = 'Previous quest'; label.htmlFor = 'tree-previous';
    const selectBox = document.createElement('select'); selectBox.id = 'tree-previous';
    for (const candidate of [{ id: '', name: 'None' }, ...graphQuests().filter(q => q.id !== quest.id && (quest.planning||!q.planning) && (quest.sourceDraft||quest.mode==='imported'||!q.sourceDraft)), ...state.nativeQuests.filter(q => q.id !== quest.id)]) {
      const option = document.createElement('option'); option.value = candidate.id; option.textContent = `${candidate.name}${candidate.traderId ? ` · ${traderName(candidate.traderId)}` : ''}`; selectBox.append(option);
    }
    if(quest.previousQuestId && ![...selectBox.options].some(o=>o.value===quest.previousQuestId)){

      const unknown=document.createElement('option');unknown.value=quest.previousQuestId;unknown.textContent='Unavailable prerequisite ('+quest.previousQuestId+')';selectBox.append(unknown);
    }
    selectBox.value = quest.previousQuestId || '';
    const apply = document.createElement('button'); apply.type = 'button'; apply.textContent = 'Save prerequisite';
    apply.addEventListener('click', () => savePrerequisite(quest.id, selectBox.value, true));
    const open = document.createElement('button'); open.type = 'button'; open.textContent = 'Open quest editor';
    open.addEventListener('click', () => openQuest(quest));
    open.className = 'tree-primary';
    const identity = Object.assign(document.createElement('div'), { className: 'tree-quest-id' });
    identity.append(heading, owner, code);
    const prerequisite = Object.assign(document.createElement('div'), { className: 'tree-quest-link' });
    prerequisite.append(label, selectBox);
    const actions = Object.assign(document.createElement('div'), { className: 'tree-quest-actions' });
    actions.append(apply, open);
    if(quest.planning){
      const remove=document.createElement('button');remove.type='button';remove.textContent='Remove draft card';

      remove.addEventListener('click',()=>updatePlan({op:'remove',id:quest.id},'Draft card removed'));
      actions.append(remove);
      const hint=document.createElement('p');hint.className='tree-quest-note';hint.textContent='Unpublished draft. Place it and link its prerequisite before opening the editor.';identity.append(hint);
    }
    panel.classList.add('quest-details');
    panel.append(identity, prerequisite, actions);
    if(quest.sourceDraft && quest.previousQuestId && quest.delaySeconds>0){
      const note=document.createElement('p');note.className='tree-quest-note';note.textContent='Unlock delay: '+quest.delaySeconds+' seconds';panel.append(note);
    }
    if (quest.previousQuestId && !graphQuests().some(q => q.id === quest.previousQuestId)) {
      const note = document.createElement('p'); note.textContent = 'This prerequisite belongs to the native game or another unavailable definition.'; note.className = 'tree-quest-note'; panel.append(note);
    }
    const issue = validate().get(quest.id);
    if (issue) { const warning = document.createElement('p'); warning.style.color = '#b96d60'; warning.textContent = issue; warning.className = 'tree-quest-note'; panel.append(warning); }
  }
  async function savePrerequisite(questId, previousQuestId, allowReplace = false) {
    if (state.busy) return;
    const trader=state.traderId;
    const candidates=[...state.quests,...sourceDrafts(),...graphQuests().filter(q=>q.planning)];
    const original = candidates.find(q => q.id === questId);
    const local=!!original?.sourceDraft;
    if (!original || original.previousQuestId === previousQuestId) return;
    if (previousQuestId === questId) { message('A quest cannot require itself.', true); return; }
    const parent=candidates.find(q=>q.id===previousQuestId);
    if(parent?.sourceDraft&&!original.sourceDraft&&original.mode!=='imported'){message('Migrate that prerequisite before using it for an SPT quest.',true);return;}
    if(!original.planning && parent?.planning){
      message('Finish the draft quest before linking it as a prerequisite for a saved quest.',true);return;
    }
    if (original.previousQuestId && !allowReplace && !local && !original.planning) { message('This quest already has a prerequisite. Multiple incoming links are not supported by the current quest data.', true); return; }
    const byId = new Map(candidates.map(q => [q.id, q])), seen=new Set();
    let current = byId.get(previousQuestId);
    while (current && !seen.has(current.id)) { seen.add(current.id); if (current.id === questId) { message('That connection would create a cycle.', true); return; } current = byId.get(current.previousQuestId); }
    if(original.planning){await updatePlan({op:'link',id:questId,previous:previousQuestId},'Draft prerequisite saved',questId);return;}
    state.busy = true; message('Saving prerequisite…');
    try {
      if(local){
        const result=check(await window.questTree.importLink(trader,{id:questId,previous:previousQuestId,version:importVersion}));
        if(trader!==state.traderId)return;
        setImported(result,trader,true);render();select(questId);message('Prerequisite saved locally');
        return;
      }
      const result = check(await window.questTree.prerequisite({ questId, previousQuestId, expectedDocumentRevision: state.revision }));
      state.quests = result.quests; state.revision = result.revision; render(); select(questId); message('Prerequisite saved to server content');
    } catch (error) { if(local && /changed/.test(error.message))await loadImported('refresh'); message(error.message, true); inspect(); }
    finally { state.busy = false; }
  }
  function bindNodeDrag(node, quest, point) {
    node.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('.tree-port') || (quest.migratedFromTraderGen && quest.traderId===state.traderId && !importsLoaded)) return;
      event.stopPropagation();
      event.preventDefault();
      node.focus({preventScroll:true});
      select(quest.id);
      const start = graphPoint(event.clientX,event.clientY);
      const initial = {...point};
      const x = event.clientX, y = event.clientY;
      let moved = false;
      node.setPointerCapture(event.pointerId);
      function move(e) {
        if(e.pointerId!==event.pointerId)return;
        if(!moved) {
          if(Math.hypot(e.clientX-x,e.clientY-y)<4)return;
          if(!quest.planning)rememberLayout();
          moved=true;
          node.classList.add('dragging');
        }
        const next=graphPoint(e.clientX,e.clientY);
        point.x=initial.x+next.x-start.x;
        point.y=initial.y+next.y-start.y;
        node.style.left=point.x+'px';node.style.top=point.y+'px';
        drawWires();
      }
      function stop(e) {
        if(e.pointerId!==event.pointerId)return;
        node.removeEventListener('pointermove',move);
        node.removeEventListener('pointerup',stop);
        node.removeEventListener('pointercancel',stop);
        node.removeEventListener('lostpointercapture',stop);
        node.classList.remove('dragging');
        if(moved&&quest.planning)void updatePlan({op:'move',id:quest.id,point:{...point}},'Draft position saved',quest.id);
        else if(moved)scheduleLayoutSave(quest.sourceDraft?'imported':'generated');
      }
      node.addEventListener('pointermove',move);
      for(const type of ['pointerup','pointercancel','lostpointercapture'])node.addEventListener(type,stop);
    });
  }
  function render() {
    if (state.selected && !visibleQuests().some(quest => quest.id === state.selected)) state.selected = '';
    if (state.selectedGroup && !visibleGroups().some(group => group.id === state.selectedGroup)) state.selectedGroup = '';
    renderGroups();
    nodeLayer.replaceChildren();
    const quests = visibleQuests(), issues = validate();
    quests.forEach((quest, index) => {
      const point = position(quest, index);
      const node = document.createElement('article'); node.className = 'tree-node'; node.dataset.id = quest.id;
      if(quest.planning)node.classList.add('planned-quest');
      if (quest.previousQuestId) node.classList.add('follow-up');
      if (issues.has(quest.id)) node.classList.add('invalid');
      node.style.left = `${point.x}px`; node.style.top = `${point.y}px`;
      const head = document.createElement('div'); head.className = 'tree-node-head'; head.textContent = quest.name;
      const body = document.createElement('div'); body.className = 'tree-node-body';
      const owner = document.createElement('span'); owner.textContent = traderName(quest.traderId);
      const objectiveCount = quest.sourceDraft ? quest.objectiveCount : (quest.traderGenStory?.objectives?.length || quest.objectives?.length || 0);
      const summary = document.createElement('span'); summary.className = 'tree-node-meta'; summary.textContent = `${objectiveCount} ${objectiveCount === 1 ? 'objective' : 'objectives'} · ${quest.previousQuestId ? 'Follow-up' : 'Entry quest'}`;
      if(quest.planning)summary.textContent='Draft · Not saved to SPT';
      if(quest.sourceDraft)summary.textContent=objectiveCount+' objectives · Migration draft';
      body.append(owner, summary);
      node.tabIndex=0;
      if(quest.sourceDraft||quest.mode==='imported')node.classList.add('imported-quest');
      node.addEventListener('keydown',event=>{if(event.target===node&&(event.key==='Enter'||event.key===' ')){event.preventDefault();select(quest.id);}});
      const input = document.createElement('button'); input.type = 'button'; input.className = 'tree-port input'; input.dataset.id = quest.id; input.setAttribute('aria-label', `Prerequisite input for ${quest.name}`);
      const output = document.createElement('button'); output.type = 'button'; output.className = 'tree-port output'; output.dataset.id = quest.id; output.setAttribute('aria-label', `Prerequisite output for ${quest.name}`);
      input.addEventListener('click', event => { event.stopPropagation(); if (state.linking && event.detail === 0) { const from = state.linking; clearLinking(); if (from !== quest.id) void savePrerequisite(quest.id, from); } else select(quest.id); });
      input.addEventListener('pointerdown', event => { if(event.button !== 0 || !quest.previousQuestId)return; event.stopPropagation(); state.linking=quest.previousQuestId;state.unlinking=quest.id;input.classList.add('armed');message('Release on empty canvas to remove this prerequisite. Escape restores it.'); });
      output.addEventListener('pointerdown', event => { if (event.button !== 0) return; event.stopPropagation(); state.linking = quest.id; output.classList.add('armed'); markEligibleInputs(quest.id); });
      output.addEventListener('click', event => { event.stopPropagation(); if (event.detail === 0) { state.linking = quest.id; output.classList.add('armed'); markEligibleInputs(quest.id); message('Choose a prerequisite input port.'); } });
      node.addEventListener('click', () => select(quest.id));
      node.addEventListener('dblclick', () => openQuest(quest));
      bindNodeDrag(node,quest,point);
      node.append(head, body, input, output); nodeLayer.append(node);
    });
    $('tree-empty').hidden = quests.length > 0 || visibleGroups().length > 0;
    document.body.dataset.questView=state.view;
    document.querySelector('.tree-hint').textContent='Drag cards to arrange · Drag between ports to link · Scroll to zoom';
    counts(); drawWires(); transform(); updateHistory(); inspect();
    $('tree-add').disabled=!state.traderId||!planningReady;
    $('tree-add-chapter').disabled=isImported();
  }
  async function load() {
    try {
      const [data, layout] = await Promise.all([window.questTree.data(), window.questTree.layout()]);
      check(data); check(layout); state.quests = data.quests; state.traders = data.traders; state.nativeTraders = data.nativeTraders; state.nativeQuests = data.nativeQuests; state.revision = data.revision; state.nodes = layout.layout?.nodes || {}; state.groups = layout.layout?.groups || [];
      $('tree-trader-name').textContent = traderName(state.traderId) || 'QUEST TREE';
      render();
      if (!fittedFirstGraph && (visibleQuests().length || visibleGroups().length)) { fit(); fittedFirstGraph = true; }
      message(isImported() ? 'TraderGen import: editable local copy' : 'Ready');
    } catch (error) { message(error.message, true); }
  }
  function fit() {
    const quests = visibleQuests(), groups = visibleGroups(); if (!quests.length && !groups.length) return;
    const points = quests.map((quest, index) => position(quest, index));
    const minX = Math.min(...points.map(p => p.x), ...groups.map(g => g.x)), minY = Math.min(...points.map(p => p.y), ...groups.map(g => g.y));
    const maxX = Math.max(...points.map(p => p.x + 220), ...groups.map(g => g.x + g.width)), maxY = Math.max(...points.map(p => p.y + 95), ...groups.map(g => g.y + g.height));
    const bounds = canvas.getBoundingClientRect();
    const maxZoom = quests.length === 1 && !groups.length ? 1 : 1.25;
    state.zoom = Math.max(quests.some(q=>q.sourceDraft) ? .035 : .30, Math.min(maxZoom, (bounds.width - 100) / Math.max(220, maxX - minX), (bounds.height - 110) / Math.max(95, maxY - minY)));
    state.panX = (bounds.width - (maxX - minX) * state.zoom) / 2 - minX * state.zoom;
    state.panY = (bounds.height - (maxY - minY) * state.zoom) / 2 - minY * state.zoom; transform();
  }
  async function loadPlans(){
    const id=state.traderId, token=++planningToken;
    if(!id)return;
    try{
      const result=check(await window.questTree.planning(id));
      if(id!==state.traderId||token!==planningToken)return;
      plans=result.drafts;planningReady=true;render();
    }catch(error){if(id===state.traderId)message(error.message,true);}
  }
  async function updatePlan(input,note,selected){
    if(state.busy||!planningReady)return;
    const id=state.traderId;state.busy=true;++planningToken;
    try{
      const result=check(await window.questTree.planning(id,input));
      if(id!==state.traderId)return;
      plans=result.drafts;render();if(selected)select(selected);message(note);
    }catch(error){
      if(id===state.traderId){await loadPlans();message(error.message,true);}
    }finally{state.busy=false;}
  }
  async function openQuest(quest){
    if(quest.planning && pendingPlans().some(p=>p.id===quest.previousQuestId)){
      message('Finish the prerequisite draft first, then open this quest.',true);return;
    }
    try{check(await window.questTree.edit({action:quest.planning?'open-plan':quest.sourceDraft?'open-imported':'open',questId:quest.id,traderId:quest.traderId}));}
    catch(error){message(error.message,true);}
  }
  const add=$('tree-add');
  add.title='Drag onto the canvas to place a blank quest, or click and then pick a spot';
  add.setAttribute('aria-pressed','false');
  let suppressAddClick=false;
  function stopPlacement(){
    if(!placement)return;
    placement.ghost?.remove();placement=null;canvas.classList.remove('placing-quest');
    add.setAttribute('aria-pressed','false');
  }
  function placeQuest(x,y){
    const p=graphPoint(x,y);
    const id=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
    stopPlacement();void updatePlan({op:'add',id,mode:mode(),point:{x:p.x-110,y:p.y-46}},'Draft placed. Link its prerequisite or open the quest editor.',id);
  }
  function inCanvas(x,y){
    const bounds=canvas.getBoundingClientRect();
    return x>=bounds.left&&x<=bounds.right&&y>=bounds.top&&y<=bounds.bottom&&!document.elementFromPoint(x,y)?.closest('.tree-dock');
  }
  add.addEventListener('pointerdown',event=>{
    if(event.button!==0||add.disabled||state.busy)return;
    if(placement?.click)return; stopPlacement();suppressAddClick=false;

    const x=event.clientX,y=event.clientY,id=event.pointerId;
    add.setPointerCapture(id);
    function move(e){
      if(e.pointerId!==id)return;
      if(!placement){
        if(Math.hypot(e.clientX-x,e.clientY-y)<5)return;
        const ghost=document.createElement('div');ghost.className='tree-placement-ghost';ghost.textContent='New quest · Draft';
        document.body.append(ghost);placement={ghost};
      }
      if(!placement.ghost)return;
      placement.ghost.style.left=e.clientX+'px';placement.ghost.style.top=e.clientY+'px';
      placement.ghost.classList.toggle('outside',!inCanvas(e.clientX,e.clientY));
    }
    function finish(e){
      if(e.pointerId!==id)return;
      add.removeEventListener('pointermove',move);
      for(const type of ['pointerup','pointercancel','lostpointercapture'])add.removeEventListener(type,finish);
      if(!placement?.ghost)return;
      suppressAddClick=true;
      if(e.type==='pointerup'&&inCanvas(e.clientX,e.clientY))placeQuest(e.clientX,e.clientY);
      else stopPlacement();
    }
    add.addEventListener('pointermove',move);
    for(const type of ['pointerup','pointercancel','lostpointercapture'])add.addEventListener(type,finish);
  });
  add.addEventListener('click',event=>{
    if(suppressAddClick&&event.detail){suppressAddClick=false;return;}
    if(state.busy)return;
    if(placement?.click){
      const b=canvas.getBoundingClientRect();placeQuest(b.left+b.width/2,b.top+b.height/2);return;
    }
    placement={click:true};canvas.classList.add('placing-quest');add.setAttribute('aria-pressed','true');
    message('Click the canvas to place a draft, or press the button again to place it in the center.');
  });
  canvas.addEventListener('pointerdown',event=>{
    if(placement?.click&&event.button===0&&inCanvas(event.clientX,event.clientY)){
      event.preventDefault();event.stopImmediatePropagation();placeQuest(event.clientX,event.clientY);
    }
  },true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&placement){stopPlacement();message('Placement cancelled.');}});
  $('tree-add-chapter').addEventListener('click', () => {
    if (!state.traderId) return;
    rememberLayout();
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
    const center = graphPoint(canvas.getBoundingClientRect().left + canvas.clientWidth / 2, canvas.getBoundingClientRect().top + canvas.clientHeight / 2);
    state.groups.push({ id, traderId: state.traderId, name: `Chapter ${state.groups.filter(group => group.traderId === state.traderId).length + 1}`, color: '#879d70', x: center.x - 175, y: center.y - 130, width: 350, height: 260 });
    render(); selectGroup(id); scheduleLayoutSave();
  });
  $('tree-layout').addEventListener('click', () => {
    if(isImported()){rememberLayout();importedNodes=importedLayout(imported);render();fit();scheduleLayoutSave();return;}
    rememberLayout(); const quests = visibleQuests().filter(q=>!q.planning); const byId = new Map(graphQuests().map(q => [q.id, q]));
    const depth = quest => { const seen = new Set([quest.id]); let level = 0, current = quest; while (byId.has(current.previousQuestId) && !seen.has(current.previousQuestId)) { seen.add(current.previousQuestId); current = byId.get(current.previousQuestId); level++; } return level; };
    const levels = new Map(); for (const quest of quests) { const d = depth(quest), row = levels.get(d) || 0; const point={x:90+d*280,y:80+row*135};if(quest.sourceDraft)importedNodes.set(quest.id,point);else state.nodes[quest.id]=point; levels.set(d, row + 1); }
    render(); fit(); scheduleLayoutSave();
  });
  $('tree-validate').addEventListener('click', () => { const issues = validate(); render(); message(issues.size ? `${issues.size} quest issue${issues.size === 1 ? '' : 's'} found. Select marked nodes for details.` : 'No quest relationship errors found.', !!issues.size); });
  $('tree-undo').addEventListener('click', () => { const [undo,redo]=stacks(); if (!undo.length) return; redo.push(layoutSnapshot()); restoreLayout(undo.pop()); render(); scheduleLayoutSave(); });
  $('tree-redo').addEventListener('click', () => { const [undo,redo]=stacks(); if (!redo.length) return; undo.push(layoutSnapshot()); restoreLayout(redo.pop()); render(); scheduleLayoutSave(); });
  $('tree-fit').addEventListener('click', fit);
  $('tree-inspector-toggle').addEventListener('click', event => {
    const button = event.currentTarget, inspector = button.closest('.tree-inspector');
    const oldHeight = canvas.clientHeight;
    const collapsed = inspector.classList.toggle('is-folded');
    button.setAttribute('aria-expanded', String(!collapsed));
    button.textContent = collapsed ? 'Show details' : 'Hide details';
    state.panY += (canvas.clientHeight - oldHeight) / 2;
    transform();
  });
  function changeView(view) {
    stopPlacement();
    clearLinking();
    state.view=view;
    $('tree-view').value=view;
    state.selected=''; state.selectedGroup='';
    $('tree-search').value='';
    render(); fit();
    message(view==='imported'?'TraderGen import: editable local copy':'Ready');
  }
  function importedLayout(quests) {
    const graph=new Map(quests.map(q=>[q.id,q])), point=new Map(), counts=new Map();
    // Starting quest at the left, depth increases once for each internal prerequisite.
    const depth=q=>{let level=0, next=q; const seen=new Set([q.id]); while(graph.has(next.previousQuestId) && !seen.has(next.previousQuestId)){seen.add(next.previousQuestId);next=graph.get(next.previousQuestId);level++;}return level;};
    for(const q of quests){
      const col=depth(q), row=counts.get(col)||0;
      counts.set(col,row+1);point.set(q.id,{x:60+col*280,y:60+row*130});
    }
    return point;
  }
  function setImported(result,id,keepPositions=false){
    importVersion=result.version;
    const existing=new Map([...Object.entries(result.positions||{}),...(keepPositions?importedNodes:[])]);
    imported=result.quests.map(q=>({...q,traderId:id,previousQuestId:q.previous,sourceDraft:true}));
    importedNodes=importedLayout(imported);
    for(const [key,p] of existing)if(importedNodes.has(key))importedNodes.set(key,p);
  }
  async function loadImported(mode) {
    if(!window.questTree.imports||!state.traderId)return;
    const token=++importRequest, id=state.traderId, choice=viewChoice;
    try{
      const result=check(await window.questTree.imports(id));
      if(token!==importRequest||id!==state.traderId)return;
      importsLoaded=true;setImported(result,id,imported.length>0);
      const option=$('tree-view').querySelector('[value="imported"]');
      option.hidden=option.disabled=!sourceDrafts().length;
      if(!sourceDrafts().length && isImported())changeView('current');
      else if(sourceDrafts().length && choice===viewChoice && mode==='imported')changeView('imported');
      else {render();if(mode==='auto'&&sourceDrafts().length&&choice===viewChoice){fit();fittedFirstGraph=true;}}
    }catch(error){if(token===importRequest){importsLoaded=true;render();if(mode==='imported')message(error.message,true);}}
  }
  $('tree-view').addEventListener('change', event => { viewChoice++; changeView(event.target.value); });
  $('tree-search').addEventListener('input', event => {
    const term = event.target.value.trim().toLocaleLowerCase(); if (!term) return;
    const quest = visibleQuests().find(q => `${q.name} ${q.id}`.toLocaleLowerCase().includes(term));
    if (!quest) { message('No matching quest.'); return; }
    select(quest.id); if(quest.sourceDraft)state.zoom=Math.max(.85,state.zoom); const point = position(quest, visibleQuests().indexOf(quest)); const rect = canvas.getBoundingClientRect();
    state.panX = rect.width / 2 - (point.x + 110) * state.zoom; state.panY = rect.height / 2 - (point.y + 45) * state.zoom; transform();
  });
  canvas.addEventListener('pointerdown', event => {
    if (event.target !== canvas || event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    const x = event.clientX, y = event.clientY, px = state.panX, py = state.panY;
    canvas.classList.add('panning'); canvas.setPointerCapture(event.pointerId);
    const move = e => { state.panX = px + e.clientX - x; state.panY = py + e.clientY - y; transform(); };
    const finish = () => { canvas.classList.remove('panning'); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', finish); };
    canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', finish);
  });
  function zoomAt(factor, clientX, clientY) {
    const before = graphPoint(clientX, clientY), rect = canvas.getBoundingClientRect();
    state.zoom = Math.max(visibleQuests().some(q=>q.sourceDraft) ? .035 : .3, Math.min(2.2, state.zoom * factor));
    state.panX = clientX - rect.left - before.x * state.zoom;
    state.panY = clientY - rect.top - before.y * state.zoom;
    transform();
  }
  function zoomCenter(factor) {
    const rect = canvas.getBoundingClientRect();
    zoomAt(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }
  $('tree-zoom-out').addEventListener('click', () => zoomCenter(1 / 1.2));
  $('tree-zoom-in').addEventListener('click', () => zoomCenter(1.2));
  canvas.addEventListener('wheel', event => { if (event.target.closest('.tree-dock')) return; event.preventDefault(); zoomAt(event.deltaY < 0 ? 1.1 : 1 / 1.1, event.clientX, event.clientY); }, { passive: false });
  function markEligibleInputs(sourceId) {
    for (const port of nodeLayer.querySelectorAll('.tree-port.input')) {
      const quests=graphQuests();
      const quest = quests.find(entry => entry.id === port.dataset.id);
      const source=quests.find(q=>q.id===sourceId);
      port.classList.toggle('eligible', !!quest && quest.id !== sourceId && (!source?.planning||quest.planning) && (quest.planning || quest.sourceDraft || !quest.previousQuestId));
    }
  }
  function clearLinking() {
    state.linking = '';
    state.unlinking = '';
    nodeLayer.querySelectorAll('.tree-port.armed,.tree-port.eligible').forEach(port => port.classList.remove('armed', 'eligible'));
    drawWires();
  }
  document.addEventListener('pointermove', event => { if (state.linking) drawWires(graphPoint(event.clientX, event.clientY)); });
  document.addEventListener('pointerup', event => {
    if (!state.linking) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const input = target?.closest('.tree-port.input');
    const source = state.linking;
    const unlinking = state.unlinking;
    clearLinking();
    if (unlinking) { if (target === canvas) void savePrerequisite(unlinking, '', true); return; }
    if (input && input.dataset.id !== source) void savePrerequisite(input.dataset.id, source);
  });
  document.addEventListener('pointercancel', clearLinking);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && state.linking) clearLinking(); });
  window.questTree.onContext?.(context => {
    const id=typeof context==='string'?context:context?.traderId;
    if(!id)return;
    state.traderId=id;
    plans=[];planningReady=false;
    importsLoaded=false;imported=[]; importedNodes=new Map(); importUndo=[];importRedo=[];importVersion='';
    const option=$('tree-view').querySelector('[value="imported"]');
    option.hidden=option.disabled=true;
    $('tree-trader-name').textContent=traderName(id);
    changeView('current');
    fittedFirstGraph=visibleQuests().length>0||visibleGroups().length>0;
    void loadPlans();void loadImported(context?.mode||'auto');
  });
  window.questTree.onImportsChanged?.(()=>{void loadPlans();void loadImported('refresh');});
  window.questTree.onRefresh?.(() => { void loadPlans();void load(); });
  void load();
})();
