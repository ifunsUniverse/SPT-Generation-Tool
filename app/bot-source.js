(() => {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const action = (text, fn, cls = 'secondary-button') => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const range = (v, suffix = '') => !v ? '—' : `${v.min}${v.min !== v.max ? `–${v.max}` : ''}${suffix}`;
  window.mountBotSource = ({ parent, bots, state, clone, openLibrary, savedCount, previewOnly = false, appearance = {}, equipment = {}, weaponBuilds = {} }) => {
    let destroyed = false, sequence = 0, viewer, warmTimer;
    let look = structuredClone(appearance), hideEquipment = false;
    let previewVisible=true;
    const wornSlots=new Set(['ArmorVest','TacticalVest','Backpack','Headwear','FaceCover','Eyewear','Earpiece','FirstPrimaryWeapon','SecondPrimaryWeapon','Holster']);
    const wornGear=value=>Object.fromEntries(Object.entries(value).filter(([slot])=>wornSlots.has(slot)));
    let gear = structuredClone(wornGear(equipment)),guns=structuredClone(weaponBuilds);
    const previewIssues = new Map();
    state.animation ||= 'idle';
    state.paused ??= window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const motionPromise = window.spt.getAnimationLibrary().catch(error => ({ ok: false, message: error.message }));
    const root = make('div', previewOnly ? 'bot-source bot-editor-live' : 'bot-source bot-source-picker');
    const intro = make('div', 'bot-source-intro');
    const title = make('div');
    title.append(make('span', 'eyebrow', 'CHARACTER WORKSHOP / ADD CHARACTER'), make('h2', '', 'Choose a source NPC'), make('p', '', 'Pick an existing NPC as a starting point. The original stays unchanged.'));
    const introActions = make('div', 'bot-source-actions');
    const back = action('\u2190 Character Browser', openLibrary, 'secondary-button bot-library-link');
    back.title = savedCount + ' saved characters'; introActions.append(back);
    let restoreTools = () => {};
    if (!previewOnly) {
      const tools = make('details','bot-source-tools'), summary=make('summary','','Workshop tools'), panel=make('div','bot-source-tools-panel');
      const moved = ['character-sections','refresh-workspace','companion-banner'].map(id=>document.getElementById(id)).filter(Boolean).map(node=>{
        const marker=document.createComment(node.id+' home'); node.before(marker); panel.append(node); return [node,marker];
      });
      const dismiss=event=>{if(!tools.contains(event.target))tools.open=false;};
      document.addEventListener('pointerdown',dismiss);
      tools.addEventListener('keydown',event=>{if(event.key==='Escape'){tools.open=false;summary.focus();}});
      tools.append(summary,panel);introActions.append(tools);
      restoreTools=()=>{document.removeEventListener('pointerdown',dismiss);for(const [node,marker] of moved)marker.replaceWith(node);};
    }
    intro.append(title,introActions); root.append(intro);
    const layout = make('div', 'bot-source-layout');
    const browser = make('section', 'bot-browser'); browser.setAttribute('aria-label', 'NPC source catalog');
    const browserHeading = make('div', 'bot-browser-heading'); browserHeading.append(make('h3', '', 'Source NPCs'));
    const count = make('span', 'bot-result-count'); count.id = 'bot-result-count'; browserHeading.append(count); browser.append(browserHeading);
    const searchLabel = make('label', 'visually-hidden', 'Search source NPCs'); searchLabel.htmlFor = 'bot-source-search';
    const search = make('input', 'workspace-input bot-source-search'); search.id = 'bot-source-search'; search.type = 'search'; search.placeholder = 'Search name or role…'; search.value = state.query; browser.append(searchLabel, search);
    const typeLabel = make('span', 'bot-filter-label', 'BOT TYPE'); typeLabel.id = 'bot-type-label';
    const types = make('div', 'bot-type-pills'); types.id = 'bot-source-types'; types.setAttribute('role', 'group'); types.setAttribute('aria-labelledby', typeLabel.id);
    const primaryCategories = ['All types', 'Scavs', 'PMCs', 'Bosses'];
    const categoryOrder = [...primaryCategories, 'Rogues', 'Raiders', 'Guards', 'Cultists', 'Infected', 'Special'];
    const extra = make('details','bot-extra-types'), extraSummary=make('summary','','More types'), extraPills=make('div','bot-extra-pills');
    extra.append(extraSummary,extraPills);
    const available = new Set(bots.map(b => b.category));
    const categories = [...categoryOrder.filter(c => c === 'All types' || available.has(c)), ...[...available].filter(c => !categoryOrder.includes(c)).sort()];
    if (!categories.includes(state.category)) state.category = 'All types';
    for (const category of categories) {
      const total = category === 'All types' ? bots.length : bots.filter(b => b.category === category).length;
      const pill = action('', () => { state.category = category; renderList(); list.scrollTop = 0; }, 'bot-type-pill');
      pill.dataset.category = category; pill.setAttribute('aria-label', `${category} (${total})`);
      pill.append(make('span', '', category==='All types'&&!previewOnly?'All':category), make('span', 'bot-pill-count', String(total))); (previewOnly||primaryCategories.includes(category)?types:extraPills).append(pill);
    }
    if (extraPills.children.length) {extra.open=categories.includes(state.category)&&!primaryCategories.includes(state.category);types.append(extra);}
    browser.append(typeLabel, types);
    const list = make('div', 'bot-source-list'); list.id = 'bot-source-list'; list.tabIndex = 0; list.setAttribute('role', 'region'); list.setAttribute('aria-label', 'Available NPCs'); browser.append(list);
    const catalogNote = make('p', 'bot-catalog-footnote', 'Read from your SPT database. Original NPCs stay unchanged.');
    const preloadState = make('span', 'bot-preload-state'); preloadState.id = 'bot-preload-state'; preloadState.hidden = true; catalogNote.append(preloadState); browser.append(catalogNote);
    function updateProgress(progress) {
      if (destroyed) return;
      preloadState.hidden = !progress.available;
      preloadState.textContent = progress.preloading ? `Batch ${progress.batchNumber} · ${progress.batchCompleted} / ${progress.batchRoles.length} ready\nSaved ${progress.completed - progress.failed} / ${progress.total} previews` : `${progress.completed - progress.failed} / ${progress.total} previews saved`;
      preloadState.title = 'The catalog is prepared in batches of five while the app is open. Saved previews remain available after you close the app.';
    }
    const unsubscribe = window.spt.onPreviewProgress(updateProgress);
    window.spt.getPreviewStatus().then(updateProgress).catch(() => {});
    function warmNearby() {
      clearTimeout(warmTimer);
      warmTimer = setTimeout(() => {
        if (destroyed) return;
        const bounds = list.getBoundingClientRect(), options = [...list.querySelectorAll('button')];
        const first = Math.max(0, options.findIndex(option => option.getBoundingClientRect().bottom > bounds.top));
        const roles = options.slice(first, first + 5).map(option => option.dataset.role);
        if (roles.length) window.spt.prioritizeBotPreviews(roles).catch(() => {});
      }, 120);
    }
    const preview = make('section', 'bot-preview'); preview.setAttribute('aria-label', 'Selected NPC preview');
    const top = make('div', 'bot-preview-top'); top.append(make('span', 'eyebrow', 'MODEL PREVIEW'));
    const badge = make('span', 'asset-badge', 'LOCAL GAME ASSETS'); top.append(badge); preview.append(top);
    const viewport = make('div', 'bot-viewport'); viewport.id = 'bot-viewport';
    const canvasHost = make('div', 'bot-canvas'); canvasHost.id = 'bot-character-canvas';
    const overlay = make('div', 'bot-preview-message'); overlay.setAttribute('role', 'status');
    const overlayTitle = make('strong'), overlayText = make('p');
    const retry = action('Retry preview', () => select(state.selected)); retry.hidden = true;
    overlay.append(overlayTitle, overlayText, retry); viewport.append(canvasHost, overlay);
    const roleMark = make('span', 'bot-role-watermark'); viewport.append(roleMark);
    const controls = make('div', 'bot-view-controls'); controls.setAttribute('aria-label', 'Character camera controls');
    for (const [text, label, fn] of [['↶', 'Rotate character left', () => viewer?.rotate(-1)], ['↷', 'Rotate character right', () => viewer?.rotate(1)], ['+', 'Zoom in', () => viewer?.zoom(1)], ['−', 'Zoom out', () => viewer?.zoom(-1)], ['Reset', 'Reset character view', () => viewer?.reset()]]) {
      const b = action(text, fn, 'bot-camera-button'); b.setAttribute('aria-label', label); b.title = label; controls.append(b);
    }
    viewport.append(controls); preview.append(viewport);
    const motionControls = make('div', 'bot-motion-controls'); motionControls.setAttribute('role', 'group'); motionControls.setAttribute('aria-label', 'Character animation');
    const motionLabel = make('label', 'visually-hidden', 'Character animation'); motionLabel.htmlFor = 'bot-animation';
    const motionSelect = make('select'); motionSelect.id = 'bot-animation'; motionSelect.disabled = true;
    const loadingMotion = make('option', '', 'Loading animations…'); motionSelect.append(loadingMotion);
    const motionToggle = action(state.paused ? 'Play' : 'Pause', () => { state.paused = !state.paused; applyMotion(); }, 'bot-camera-button'); motionToggle.id = 'bot-animation-toggle'; motionToggle.disabled = true;
    motionControls.append(motionLabel, motionSelect, motionToggle); viewport.append(motionControls);
    function applyMotion(restart = false) {
      if (!viewer) return;
      if (restart) viewer.setAnimation(state.animation);
      viewer.setPlaying(!state.paused);
      motionToggle.textContent = state.paused ? 'Play' : 'Pause'; motionToggle.setAttribute('aria-label', state.paused ? 'Play animation' : 'Pause animation');
      motionToggle.disabled = state.animation === 'pose';
      const selected = motionSelect.selectedOptions[0];
      note.textContent = state.animation === 'pose' ? 'Representative base appearance in an inspection pose. Drag to orbit · scroll to zoom.' : `Original game animation: ${selected?.textContent || 'Idle'}. Drag to orbit · scroll to zoom.`;
    }
    motionSelect.addEventListener('change', () => { state.animation = motionSelect.value; applyMotion(true); });
    motionPromise.then(result => {
      if (destroyed) return;
      motionSelect.replaceChildren();
      for (const clip of [{ id: 'pose', name: 'Inspection pose' }, ...(result.library?.clips || []).filter(c=>!c.internal)]) {
        const option = make('option', '', clip.name); option.value = clip.id; if (clip.sourceName) option.title = clip.sourceName; motionSelect.append(option);
      }
      if (!result.ok) { state.animation = 'pose'; motionSelect.title = result.message || 'The installed animations could not be loaded.'; }
      motionSelect.value = state.animation;
    });
    const details = make('div', 'bot-source-details');
    const heading = make('div', 'bot-selected-heading'), identity = make('div');
    const selectedCategory = make('span', 'eyebrow'), selectedName = make('h3'); selectedName.id = 'bot-selected-name';
    const selectedRole = make('code'); selectedRole.id = 'bot-selected-role'; const identityMeta=make('div','bot-source-role-meta');identityMeta.append(selectedCategory,selectedRole);identity.append(selectedName,identityMeta); heading.append(identity);
    const stats = make('div', 'bot-source-stats');
    const statValues = ['HEALTH POOL', 'BASE LEVEL', 'BODY OPTIONS'].map(label => { const s = make('div'); const v = make('strong'); s.append(make('span', '', label), v); stats.append(s); return v; });
    const note = make('p', 'bot-preview-note'); note.textContent = 'Representative base appearance in an inspection pose. Drag to orbit · scroll to zoom.';
    const warnings = make('p', 'bot-preview-warning'); warnings.hidden = true;
    const footer = make('div', 'bot-clone-footer'); footer.append(make('p', '', 'Local NPC catalog / No source records are changed'));
    const cloneButton = action('Clone NPC', async () => { cloneButton.disabled = true; try { await clone(state.selected); } finally { cloneButton.disabled = false; } }, 'primary-button'); cloneButton.id = 'clone-source-bot';
    footer.append(cloneButton); details.append(heading, stats, note, warnings); preview.append(details);
    if(previewOnly){details.append(footer);layout.append(preview,browser);root.append(layout);}else{layout.append(browser,preview);root.append(layout,footer);}
    parent.append(root);
    function renderList() {
      const term = state.query.toLowerCase().trim();
      const results = bots.filter(b => (state.category === 'All types' || b.category === state.category) && `${b.name} ${b.id} ${b.category}`.toLowerCase().includes(term));
      count.textContent = `${results.length} / ${bots.length}`;
      types.querySelectorAll('button').forEach(pill => pill.setAttribute('aria-pressed', String(pill.dataset.category === state.category)));
      list.replaceChildren(...results.map(bot => {
        const b = action('', () => select(bot.id), 'bot-source-option'); b.dataset.role = bot.id; b.setAttribute('aria-pressed', String(bot.id === state.selected));
        const icon = make('span', 'bot-type-monogram', { PMCs: 'P', Bosses: 'B', Guards: 'G', Scavs: 'S', Rogues: 'R', Raiders: 'R', Cultists: 'C', Infected: 'I' }[bot.category] || '◆');
        const label = make('span', 'bot-source-label'); label.append(make('strong', '', bot.name), make('small', '', bot.category));
        b.append(icon, label, make('span', 'bot-source-arrow', '↗')); return b;
      }));
      if (!results.length) list.append(make('p', 'bot-no-results', 'No NPCs match. Try another name or bot type.'));
      warmNearby();
    }
    async function select(role, preserveCamera = false) {
      if(!previewVisible)return;
      const bot = bots.find(b => b.id === role); if (!bot || destroyed) return;
      state.selected = role;
      list.querySelectorAll('button').forEach(option => option.setAttribute('aria-pressed', String(option.dataset.role === role)));
      selectedCategory.textContent = bot.category; selectedName.textContent = bot.name; selectedRole.textContent = role;
      statValues[0].textContent = range(bot.health, ' HP'); statValues[1].textContent = range(bot.level); statValues[2].textContent = String(bot.appearanceCount);
      roleMark.textContent = bot.category.toUpperCase(); warnings.hidden = true; warnings.textContent = '';
      const token = ++sequence; viewer?.cancelPending(); canvasHost.dataset.loaded = 'false';
      const modelKey = JSON.stringify([role, look, hideEquipment,gear,guns]), cameraState = preserveCamera ? viewer?.cameraState() : null;
      overlay.hidden = false; overlayTitle.textContent = 'Loading character…'; overlayText.textContent = 'Reading models and textures from your installation.'; retry.hidden = true; badge.textContent = 'LOADING ASSETS';
      controls.querySelectorAll('button').forEach(b => b.disabled = true);
      motionSelect.disabled = true; motionToggle.disabled = true;
      try {
        const result = viewer?.has(modelKey) ? { ok: true, cacheSource: 'rendered', warnings: previewIssues.get(modelKey) || [] } : await window.spt.getBotPreview(role, { appearance: look, hideEquipment,equipment:gear,weaponBuilds:guns });
        if (destroyed || token !== sequence) return;
        if (!result.ok) throw new Error(result.message);
        const motionResult = await motionPromise;
        if (destroyed || token !== sequence) return;
        if (result.model) previewIssues.set(modelKey, result.model.warnings || []);
        viewer ||= window.createCharacterViewer(canvasHost);
        if (result.cacheSource === 'rendered') viewer.showCached(modelKey); else await viewer.show(result.model, modelKey, motionResult.library);
        if (destroyed || token !== sequence) return;
        overlay.hidden = true; badge.textContent = result.cacheSource === 'generated' ? 'LOCAL GAME ASSETS' : 'CACHED PREVIEW'; canvasHost.dataset.cacheSource = result.cacheSource;
        controls.querySelectorAll('button').forEach(b => b.disabled = false);
        motionSelect.disabled = !motionResult.ok; applyMotion(true);
        if(cameraState) viewer.restoreCamera(cameraState);
        const issues = result.model?.warnings || result.warnings || [], issueCount = issues.length;
        warnings.hidden = !issueCount;
        warnings.textContent = issueCount ? 'Some equipment could not be previewed. The base character is loaded.' : '';
        warnings.title = issues.join('\n');
      } catch (error) {
        if (destroyed || token !== sequence) return;
        viewer?.dispose(); viewer = null; badge.textContent = 'PREVIEW UNAVAILABLE';
        overlayTitle.textContent = 'Character preview unavailable'; overlayText.textContent = error.message; retry.hidden = false;
      }
    }
    search.addEventListener('input', () => { state.query = search.value; renderList(); list.scrollTop = 0; });
    list.addEventListener('scroll', warmNearby, { passive: true });
    renderList(); select(bots.some(b => b.id === state.selected) ? state.selected : bots.find(b => b.id === 'assault')?.id || bots[0]?.id);
    const dispose = () => { if(destroyed)return;restoreTools();destroyed = true; sequence++; clearTimeout(warmTimer); unsubscribe(); viewer?.dispose(); window.spt.cancelBotPreview(); };
    dispose.setAppearance = (value = {}, clothesOnly = false) => {
      if(value.body === look.body && value.feet === look.feet && hideEquipment === clothesOnly) { look=structuredClone(value);return; }
      look=structuredClone(value);hideEquipment=clothesOnly;select(state.selected,true);
    };
    dispose.setEquipment = (value = {},builds = {}) => {
      value=wornGear(value);
      if(JSON.stringify(value)===JSON.stringify(gear)&&JSON.stringify(builds)===JSON.stringify(guns))return;
      gear=structuredClone(value);guns=structuredClone(builds);select(state.selected,true);
    };
    dispose.setVisible=value=>{
      if(previewVisible===value)return;previewVisible=value;viewer?.setSuspended(!value);
      if(value)select(state.selected,true);else{sequence++;window.spt.cancelBotPreview();}
    };
    return dispose;
  };
})();
