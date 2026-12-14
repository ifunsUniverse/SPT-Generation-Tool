(() => {
  let retained = null;
  let backgroundBridge = null;
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const button = (label, handler, className = '') => { const node = make('button', className, label); node.type = 'button'; node.addEventListener('click', handler); return node; };
  const uuid = () => crypto.randomUUID();
  const isVolume = kind => kind === 'zone' || kind === 'quest-zone';
  const fixed = value => Number(value).toFixed(2);

  window.mountRaidEditor = ({ parent, catalog, document: generations }) => {
    if (backgroundBridge) {
      backgroundBridge.stop();
      retained = backgroundBridge.snapshot();
      backgroundBridge = null;
    }
    let disposed = false;
    let background = false;
    let pack = retained?.pack || { schemaVersion: 1, id: uuid(), name: 'Raid placements', mapId: 'factory4_day', points: [], groups: [] };
    let selected = retained?.selected || null;
    let viewerState = 'closed';
    let busy = false;
    let dirty = retained?.dirty || false;
    window.raidEditorDirty = () => dirty;
    let mode = 'translate';
    let axes = 'world';
    let markerVisible = true, previewVisible = true;
    let previewWarning = '';
    let lootGroupDraftPoint = null;
    let packs = [];
    let maps = [];
    let discoveryBusy = false;
    let activeMapId = pack.mapId;
    let baseline = JSON.stringify(pack);
    let savedSnapshot = baseline;
    const undoStack = [], redoStack = [];
    let mirrorQueue = Promise.resolve();
    const shell = make('section', 'standalone-raid');
    const mapBrowser = make('section', 'standalone-raid-maps');
    const mapHeading = make('div', 'standalone-raid-map-heading');
    const mapCards = make('div', 'standalone-raid-map-cards');
    const discoveryActivity = make('div', 'standalone-raid-discovery');
    const discoveryIcon = make('span', 'standalone-raid-loading-icon');
    const discoveryText = make('span', 'standalone-raid-loading-text', 'Scanning installed map scenes…');
    discoveryActivity.setAttribute('role', 'status');
    discoveryActivity.setAttribute('aria-live', 'polite');
    discoveryActivity.append(discoveryIcon, discoveryText, make('span', 'standalone-raid-loading-track'));
    discoveryActivity.hidden = true;
    const mapInfo = make('div', 'standalone-raid-map-info', 'Select a map to inspect its extracted cache and compatibility.');
    mapHeading.append(make('strong', '', 'Native maps'), button('Refresh map discovery', () => { void refreshMaps(true); }));
    mapBrowser.append(mapHeading, discoveryActivity, mapCards, mapInfo);
    const toolbar = make('div', 'standalone-raid-toolbar');
    const body = make('div', 'standalone-raid-body');
    const hierarchy = make('aside', 'standalone-raid-hierarchy');
    const viewport = make('section', 'standalone-raid-viewport');
    const inspector = make('aside', 'standalone-raid-inspector');
    const footer = make('div', 'standalone-raid-footer');
    const status = make('span', '', 'Viewer closed');
    const notice = make('p', 'standalone-raid-notice', 'Maps use original game scene meshes. The independent viewer opens in its own window.');
    const viewportActivity = make('div', 'standalone-raid-viewport-loading');
    const viewportLoadingIcon = make('span', 'standalone-raid-loading-icon');
    const viewportLoadingText = make('span', 'standalone-raid-viewport-loading-text', 'Preparing environment…');
    const viewportProgress = make('span', 'standalone-raid-loading-track');
    const viewportProgressFill = make('span', 'standalone-raid-loading-fill');
    viewportProgress.append(viewportProgressFill);
    viewportActivity.append(viewportLoadingIcon, viewportLoadingText, viewportProgress);
    viewportActivity.setAttribute('role', 'status');
    viewportActivity.setAttribute('aria-live', 'polite');
    viewportActivity.hidden = true;
    const selector = make('select', 'workspace-input');
    const packList = make('select', 'workspace-input');
    const extractionSelect = make('select', 'workspace-input');
    extractionSelect.title = 'Map loading mode sets extraction workers and caps cached loading work. Automatic checks available memory.';
    const reserveSelect = make('select', 'workspace-input');
    reserveSelect.title = 'Available system memory that map extraction always leaves free';
    for (const value of [2, 4, 6, 8, 10, 12, 16]) reserveSelect.append(new Option(`Keep ${value} GB free`, String(value)));
    const saveExtraction = async () => {
      try {
        const reply = await window.spt.raidSetExtractionMode(extractionSelect.value, Number(reserveSelect.value));
        status.textContent = `Map extraction: ${reply.modes.find(entry => entry.id === reply.mode)?.label} · ${reply.reserveGB} GB memory reserve`;
      } catch (error) { status.textContent = error.message; }
    };
    extractionSelect.addEventListener('change', saveExtraction);
    reserveSelect.addEventListener('change', saveExtraction);
    void window.spt.raidExtractionSettings?.().then(reply => {
      extractionSelect.replaceChildren(...reply.modes.map(entry => new Option(`Extraction: ${entry.label}`, entry.id)));
      extractionSelect.value = reply.mode;
      if (![...reserveSelect.options].some(option => Number(option.value) === reply.reserveGB)) reserveSelect.append(new Option(`Keep ${reply.reserveGB} GB free`, String(reply.reserveGB)));
      reserveSelect.value = String(reply.reserveGB);
    }).catch(() => { extractionSelect.hidden = true; reserveSelect.hidden = true; });
    const hierarchyList = make('div', 'standalone-raid-tree');
    const inspectorContent = make('div', 'standalone-raid-fields');
    selector.append(new Option('Discovering maps…', ''));
    selector.title = 'Map whose extracted cache the advanced tools act on';
    // Advanced cache tools act on the map chosen here, never on the pack being edited in Unity.
    const cacheMap = () => selector.value || activeMapId;
    const cacheTools = make('div', 'raid-landing-tools');
    cacheTools.append(selector,
      button('Validate cache', async () => { try { const result = await window.spt.raidCacheAction(cacheMap(), 'validate'); if (!result.ok) throw Error(result.message); status.textContent = `${cacheMap()}: ${result.status}`; await refreshMaps(); } catch (error) { status.textContent = error.message; } }),
      button('Cache info', async () => {
        const result = await window.spt.raidCacheAction(cacheMap(), 'info');
        if (!result.ok) { status.textContent = result.message; return; }
        mapInfo.textContent = `${cacheMap()} · ${result.status} · ${result.cacheSizeBytes ? (result.cacheSizeBytes / 1048576).toFixed(0) + ' MB' : 'No cache size'} · ${result.lastExtracted ? new Date(result.lastExtracted).toLocaleString() : 'Never extracted'}${result.diagnostic ? ' · ' + result.diagnostic : ''}`;
      }),
      button('Rebuild cache', async () => {
        if (busy) return;
        busy = true;
        setViewportLoading(true, 'Rebuilding map cache…');
        try { const result = await window.spt.raidCacheAction(cacheMap(), 'rebuild'); if (!result.ok) throw Error(result.message); status.textContent = `${cacheMap()} cache rebuilt in ${Math.round(result.extractionSeconds + result.metadataSeconds)} s.`; await refreshMaps(); }
        catch (error) { status.textContent = error.message; }
        finally { busy = false; setViewportLoading(false); }
      }),
      button('Open cache', async () => { const result = await window.spt.raidCacheAction(cacheMap(), 'open'); if (!result.ok) status.textContent = result.message; }),
      button('Delete cache', async () => { if (!confirm(`Delete ${cacheMap()}'s extracted map cache?`)) return; const result = await window.spt.raidCacheAction(cacheMap(), 'delete'); status.textContent = result.ok ? 'Map cache deleted.' : result.message; await refreshMaps(); }),
      extractionSelect,
      reserveSelect);
    toolbar.append(
      button('Unload map', async () => { try { await window.spt.raidCommand({ action: 'unload' }); resetLootPreviews(); viewerState = 'idle'; updateStatus(); } catch (error) { status.textContent = error.message; } }),
      button('+ Loot point', () => addPoint('loot')),
      button('+ Bot point', () => addPoint('bot')),
      button('+ Activity zone', () => addPoint('zone')),
      button('+ Quest zone', () => addPoint('quest-zone')),
      button('Snap to surface', () => { if (selected) void snapPoint(pack.points.find(point => point.id === selected)); }),
      button('Save pack', () => { void saveAndSync().catch(error => { status.textContent = error.message; }); }, 'primary-button'),
      packList,
      button('Load pack', loadPack));
    const modes = make('div', 'standalone-raid-modes');
    for (const [key, label] of [['translate', 'Move (W)'], ['rotate', 'Rotate (E)'], ['scale', 'Scale (R)']]) {
      const control = button(label, () => { mode = key; renderModes(); if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'mode', kind: mode }); }); control.dataset.mode = key; modes.append(control);
    }
    const renderModes = () => { modes.querySelectorAll('button').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.mode === mode))); };
    renderModes();
    const coord = make('span', 'standalone-raid-coord', 'World coordinates · metres');
    const axesButton = button('World axes', () => { axes = axes === 'world' ? 'local' : 'world'; axesButton.textContent = axes === 'world' ? 'World axes' : 'Local axes'; if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'axes', kind: axes }); });
    const markersButton = button('Markers shown', () => { markerVisible = !markerVisible; markersButton.textContent = markerVisible ? 'Markers shown' : 'Markers hidden'; if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'marker-visibility', kind: markerVisible ? 'show' : 'hide' }); });
    const zonesButton = button('Zones shown', () => { zoneVisible = !zoneVisible; zonesButton.textContent = zoneVisible ? 'Zones shown' : 'Zones hidden'; if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'zone-visibility', kind: zoneVisible ? 'show' : 'hide' }); });
    const previewButton = button('Preview shown', () => { previewVisible = !previewVisible; previewButton.textContent = previewVisible ? 'Preview shown' : 'Preview hidden'; if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'preview-visibility', kind: previewVisible ? 'show' : 'hide' }).then(queueLootPreviews); });
    toolbar.append(modes, axesButton, markersButton, zonesButton, previewButton, coord);
    selector.addEventListener('change', () => { const map = maps.find(entry => entry.id === selector.value); if (map) mapInfo.textContent = `${map.displayName} · ${map.variant} · ${map.cache?.status || 'Unsupported'} · ${map.scenes?.length || 0} native scenes`; });
    hierarchy.append(make('h3', '', 'Placement hierarchy'), make('p', '', 'Only your custom points and groups appear here.'), hierarchyList);
    viewport.append(make('span', 'eyebrow', 'NATIVE ENVIRONMENT / STANDALONE VIEWER'), make('h3', '', 'World view'), viewportActivity, notice, status,
      make('p', 'standalone-raid-help', 'In the Unity window: middle click to toggle navigation, W A S D to fly, Q/E for height, Shift for speed, scroll to adjust speed. Middle click or Escape to release the cursor.'));
    inspector.append(make('h3', '', 'Inspector'), inspectorContent);
    body.append(hierarchy, viewport, inspector);
    footer.textContent = 'Editor pack only · not deployed to raids. Map geometry stays in native coordinates.';
    // The visible page is a launcher; the editor state machine below keeps running for Unity.
    const landing = make('section', 'raid-landing');
    const hero = make('header', 'raid-landing-hero');
    const title = make('div', 'raid-landing-intro');
    title.append(make('span', 'eyebrow', 'Map picker'), make('h2', '', 'Raid Editor'),
      make('p', 'raid-landing-description', 'Pick a map and open its raid-pack workspace.'),
      make('p', 'raid-landing-local', 'Local SPT workspace'));
    const launchButton = button('Launch', () => { void launch({ kind: 'main' }); }, 'primary-button raid-landing-launch');
    launchButton.setAttribute('aria-label', 'Launch Map Editor');
    const badge = make('span', 'raid-landing-badge', 'Not running');
    badge.setAttribute('role', 'status');
    badge.hidden = true;
    const launchRow = make('div', 'raid-landing-launch-row');
    launchRow.append(badge, launchButton);
    const launchError = make('p', 'raid-landing-error');
    launchError.setAttribute('role', 'alert');
    launchError.hidden = true;
    hero.append(title, launchRow, viewportActivity, launchError);
    const recentPanel = make('section', 'raid-landing-panel');
    const packHeading = make('h3', '', 'Pack validation');
    packHeading.id = 'raid-pack-validation-heading';
    const recentList = make('div', 'raid-landing-list raid-landing-pack-list');
    recentList.tabIndex = 0;
    recentList.setAttribute('role', 'region');
    recentList.setAttribute('aria-labelledby', packHeading.id);
    recentList.append(make('p', 'standalone-raid-empty', 'Checking saved raid packs…'));
    const savedPackFooter = make('span', 'raid-landing-pack-count');
    const packHeader = make('div', 'raid-landing-pack-header');
    packHeader.append(packHeading, savedPackFooter);
    recentPanel.append(packHeader, make('p', 'raid-landing-pack-subtitle', 'Compatibility with this SPT installation.'), recentList);
    const packFeedback = make('p', 'raid-pack-feedback');
    packFeedback.hidden = true;
    packFeedback.setAttribute('role', 'status');
    packFeedback.setAttribute('aria-live', 'polite');
    recentPanel.append(packFeedback);
    const packMenu = make('div', 'raid-pack-context-menu');
    packMenu.setAttribute('popover', 'manual');
    packMenu.setAttribute('role', 'menu');
    packMenu.setAttribute('aria-label', 'Raid pack actions');
    const packDialog = make('dialog', 'raid-pack-delete-dialog');
    const packDialogHeading = make('h3', '', 'Delete raid pack?');
    packDialogHeading.id = 'raid-pack-delete-heading';
    packDialog.setAttribute('aria-labelledby', packDialogHeading.id);
    const packDialogDetail = make('p', '', '');
    packDialogDetail.id = 'raid-pack-delete-detail';
    packDialog.setAttribute('aria-describedby', packDialogDetail.id);
    const packDialogActions = make('div', 'raid-pack-delete-actions');
    const cancelPackDelete = button('Cancel', () => packDialog.close());
    cancelPackDelete.autofocus = true;
    const confirmPackDelete = button('Delete pack', () => { void deleteLandingPack(); }, 'raid-pack-danger');
    packDialogActions.append(cancelPackDelete, confirmPackDelete);
    packDialog.append(packDialogHeading, packDialogDetail, packDialogActions);
    const deletePackAction = button('Delete pack…', () => {
      if (!packMenuTarget || deletePackAction.disabled) return;
      packDeleteTarget = packMenuTarget;
      closePackMenu();
      const { entry } = packDeleteTarget;
      packDialogHeading.textContent = 'Delete ' + entry.name + '?';
      packDialogDetail.textContent = [entry.locationName, entry.variantName].filter(Boolean).join(' / ') + '. ' +
        (entry.published ? 'This permanently deletes the saved pack and removes its published copy.' : 'This permanently deletes the saved pack.');
      packDialog.showModal();
      cancelPackDelete.focus();
    }, 'raid-pack-danger');
    deletePackAction.setAttribute('role', 'menuitem');
    packMenu.append(deletePackAction);
    recentPanel.append(packMenu, packDialog);
    let packMenuTarget = null, packDeleteTarget = null, packDeleting = false;
    const packMenuEvents = new AbortController();
    function closePackMenu(restoreFocus = false) {
      const row = packMenuTarget?.row;
      if (packMenu.matches(':popover-open')) packMenu.hidePopover();
      packMenuTarget = null;
      row?.setAttribute('aria-expanded', 'false');
      if (restoreFocus) row?.focus({ preventScroll: true });
    }
    function openPackMenu(entry, row, x, y) {
      if (packDeleting || packDialog.open) return;
      closePackMenu();
      packMenuTarget = { entry, row };
      row.setAttribute('aria-expanded', 'true');
      deletePackAction.disabled = !canDeleteLandingPack();
      deletePackAction.textContent = deletePackAction.disabled ? 'Close the map editor to delete' : 'Delete pack…';
      packMenu.style.left = '0px';
      packMenu.style.top = '0px';
      packMenu.showPopover();
      const rect = packMenu.getBoundingClientRect();
      packMenu.style.left = Math.max(0, Math.min(x, window.innerWidth - rect.width - 6)) + 'px';
      packMenu.style.top = Math.max(0, Math.min(y, window.innerHeight - rect.height - 6)) + 'px';
      (deletePackAction.disabled ? packMenu : deletePackAction).focus({ preventScroll: true });
    }
    packMenu.tabIndex = -1;
    function canDeleteLandingPack() {
      // Unity can retain an open pack through a shell workspace switch. Do not delete
      // from the shell while any Unity session can still save or republish the pack.
      return viewerState === 'closed' && !launchButton.disabled;
    }
    function reportPackAction(message, error = false) {
      packFeedback.textContent = message;
      packFeedback.dataset.error = String(error);
      packFeedback.hidden = !message;
    }
    async function deleteLandingPack() {
      if (packDeleting || !packDeleteTarget) return;
      const { entry } = packDeleteTarget;
      packDialog.close();
      if (!canDeleteLandingPack()) { reportPackAction('Close the map editor before deleting a raid pack.', true); return; }
      packDeleting = true;
      reportPackAction('Deleting ' + entry.name + '…');
      try {
        // Verify fresh process state before deletion, rather than relying on the status poll.
        const current = await window.spt.raidStatus();
        if (current.state !== 'closed') throw new Error('Close the map editor before deleting a raid pack.');
        const reply = await window.spt.raidDeletePack(entry.id, entry.mapId);
        if (!reply.ok) throw new Error(reply.message || 'The raid pack could not be deleted.');
        if (landingRenderTask) await landingRenderTask;
        await renderLanding();
        reportPackAction(entry.name + ' deleted.' + (reply.unpublished ? ' Its published copy was also removed.' : ''));
        recentList.focus({ preventScroll: true });
      } catch (error) { reportPackAction(error.message, true); }
      finally { packDeleting = false; }
    }
    packDialog.addEventListener('close', () => {
      const row = packDeleteTarget?.row;
      packDeleteTarget = null;
      if (row?.isConnected) row.focus({ preventScroll: true });
    });
    packMenu.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        closePackMenu(true);
      }
    });
    document.addEventListener('pointerdown', event => {
      if (packMenuTarget && !packMenu.contains(event.target)) closePackMenu();
    }, { signal: packMenuEvents.signal });
    recentList.addEventListener('scroll', () => closePackMenu());
    window.addEventListener('resize', () => closePackMenu(), { signal: packMenuEvents.signal });
    const locationPanel = make('section', 'raid-landing-tools-panel');
    const locationList = make('div', 'raid-landing-list');
    locationPanel.append(make('h3', '', 'Recent locations'), locationList);
    const quickPanel = make('section', 'raid-landing-tools-panel');
    const quickList = make('div', 'raid-landing-list');
    quickList.append(button('Create new raid pack', () => { void launch({ kind: 'locations' }); }, 'raid-landing-row'),
      button('Browse saved packs', () => { void launch({ kind: 'packs' }); }, 'raid-landing-row'),
      button('Open packs folder', async () => { const result = await window.spt.raidPackFolder(activeMapId); if (!result.ok) status.textContent = result.message; }, 'raid-landing-row'));
    quickPanel.append(make('h3', '', 'Quick access'), quickList);
    const grid = make('div', 'raid-landing-grid');
    grid.append(locationPanel, quickPanel);
    const advanced = make('details', 'raid-landing-advanced');
    const cacheSettings = make('details', 'raid-landing-cache');
    cacheSettings.append(make('summary', '', 'Map caches and extraction'),
      make('p', 'standalone-raid-hint', 'These tools are also available in the map editor settings. Rebuilding extracts the selected map without loading it.'),
      cacheTools, discoveryActivity, mapInfo);
    status.classList.add('raid-landing-tools-status');
    advanced.append(make('summary', '', 'Raid tools'), status, notice, grid, cacheSettings);
    landing.append(hero, recentPanel, advanced);
    shell.append(landing); parent.replaceChildren(shell);

    function setDiscoveryLoading(active, error = '') {
      discoveryBusy = active;
      mapBrowser.setAttribute('aria-busy', String(active));
      discoveryActivity.hidden = !active && !error;
      discoveryActivity.dataset.error = String(!!error);
      discoveryText.textContent = error ? `Map discovery failed: ${error}` : 'Scanning installed map scenes and caches…';
      if (active && !maps.length) {
        mapCards.replaceChildren();
        for (let index = 0; index < 5; index++) {
          const skeleton = make('div', 'standalone-raid-map-skeleton');
          skeleton.setAttribute('aria-hidden', 'true');
          skeleton.append(make('span'), make('span'), make('span'));
          mapCards.append(skeleton);
        }
        mapInfo.textContent = 'Checking available native maps…';
      }
    }
    function setViewportLoading(active, label = '', progress) {
      viewport.setAttribute('aria-busy', String(active));
      viewportActivity.hidden = !active;
      if (!active) return;
      viewportLoadingText.textContent = label || 'Preparing environment…';
      const known = Number.isFinite(progress) && progress >= 0 && progress <= 1;
      viewportProgress.dataset.indeterminate = String(!known);
      viewportProgressFill.style.width = known ? `${Math.round(progress * 100)}%` : '';
    }

    const entries = kind => kind === 'loot'
      ? [...(catalog.browseItems || catalog.items || []).map(item => ({ id: item.id, name: item.name, sourceId: item.id,
          internalTemplate: item.cloneable === false || /DO_NOT_USE|\bUNUSED\b|\bDEPRECATED\b/i.test(item.name || '') })),
        ...(generations.items || []).map(item => ({ id: item.id, name: `${item.name} (custom)`, sourceId: item.cloneFrom, asset: item.asset, internalTemplate: false }))]
      : [...(catalog.bots || []).map(bot => ({ id: bot.id, name: bot.name })), ...(generations.bots || []).filter(bot => !bot.leaderId).map(bot => ({ id: bot.id, name: `${bot.name} (custom)` }))];
    const validContainerEvent = value => value && /^\d+$/.test(value.componentPathId) &&
      ['', 'medical', 'technical', 'ration'].includes(value.crateType ?? '') &&
      ['vanilla', 'hybrid', 'custom'].includes(value.mode) &&
      ['original', 'unlocked', 'locked'].includes(value.lockState) &&
      typeof value.requiredKeyId === 'string' && value.requiredKeyId.length <= 128 &&
      Number.isFinite(value.activationChance) && value.activationChance >= 0 && value.activationChance <= 100 &&
      Number.isInteger(value.minSelections) && Number.isInteger(value.maxSelections) &&
      value.minSelections >= 0 && value.maxSelections >= value.minSelections && value.maxSelections <= 20 &&
      Array.isArray(value.items) && value.items.length <= 100 && value.items.every(item =>
        typeof item?.sourceId === 'string' && item.sourceId.length <= 128 &&
        Number.isFinite(item.weight) && item.weight >= 0 && item.weight <= 1000000 &&
        Number.isInteger(item.minQuantity) && Number.isInteger(item.maxQuantity) &&
        item.minQuantity >= 1 && item.maxQuantity >= item.minQuantity && item.maxQuantity <= 10000 &&
        typeof item.enabled === 'boolean');
    const findPatrol = id => {
      for (const zone of pack.points.filter(point => point.kind === 'zone')) {
        const waypoint = (zone.patrolPoints || []).find(entry => entry.id === id);
        if (waypoint) return { zone, waypoint };
      }
      return null;
    };
    let zoneVisible = true;
    const syncViewer = () => {
      if (viewerState !== 'loaded') return mirrorQueue;
      const addedEnvironment = (pack.addedEnvironment || []).map(entry => ({ ...entry, spawnChance: entry.spawnChance ?? 100 }));
      const payload = JSON.stringify({ ...pack, addedEnvironment, selectedId: selected || '', dirty });
      const epoch = lootPreviewScene;
      mirrorQueue = mirrorQueue.catch(() => {}).then(async () => {
        if (disposed || epoch !== lootPreviewScene || viewerState !== 'loaded') return;
        await window.spt.raidCommand({ action: 'pack-snapshot', payload });
        if (epoch === lootPreviewScene) queueLootPreviews();
      }).catch(error => { status.textContent = `Viewer sync: ${error.message}`; });
      return mirrorQueue;
    };
    const markDirty = () => {
      const current = JSON.stringify(pack);
      if (current !== baseline) { undoStack.push(baseline); if (undoStack.length > 40) undoStack.shift(); redoStack.length = 0; baseline = current; }
      dirty = true; footer.textContent = 'Unsaved editor changes · pack is not deployed to raids.';
      window.spt.setUnsavedChanges?.(true);
      void syncViewer();
    };
    async function marker(point) {
      try { if (viewerState === 'loaded') await window.spt.raidCommand({ action: 'marker', id: point.id, kind: point.kind, name: point.name, position: point.position, rotation: point.rotation, scale: isVolume(point.kind) ? point.dimensions : point.scale }); }
      catch (error) { status.textContent = error.message; }
    }
    // Model lifetime belongs to the placement, not the current selection. Queue
    // one extraction at a time to avoid flooding the viewer when loading a pack.
    const lootPreviewEntries = new Map(entries('loot').map(entry => [entry.id, entry]));
    const lootPreviewJobs = new Map();
    let lootPreviewScene = 0, pumpingLootPreviews = false, clearingLootMarkers = false;
    function resetLootPreviews() { lootPreviewScene++; lootPreviewJobs.clear(); }
    async function clearLootMarkers() {
      clearingLootMarkers = true;
      resetLootPreviews();
      try { await window.spt.raidCommand({ action: 'clear-markers' }); }
      finally { clearingLootMarkers = false; }
    }
    function queueLootPreviews() {
      if (disposed || clearingLootMarkers || viewerState !== 'loaded') return;
      const active = new Set();
      for (const point of pack.points) {
        if (point.kind !== 'loot') continue;
        active.add(point.id);
        const source = point.enabled === false ? '' : point.itemPool?.length
          ? point.itemPool.find(item => item.enabled && item.weight > 0)?.sourceId
          : point.sourceId;
        const entry = point.weaponBuild && source ? { sourceId: source, weaponBuild: point.weaponBuild } : lootPreviewEntries.get(source);
        const key = entry ? JSON.stringify([entry.sourceId, entry.asset?.sha256 || null, entry.weaponBuild || null]) : '';
        const prior = lootPreviewJobs.get(point.id);
        if (prior?.key === key) continue;
        const ready = prior?.key
          ? window.spt.raidCommand({ action: 'preview-state', id: point.id, kind: 'clear' }).catch(() => {})
          : Promise.resolve();
        lootPreviewJobs.set(point.id, { key, entry, ready, pending: !!entry });
      }
      for (const id of lootPreviewJobs.keys()) if (!active.has(id)) lootPreviewJobs.delete(id);
      if (previewVisible) void pumpLootPreviews();
    }
    async function pumpLootPreviews() {
      if (pumpingLootPreviews) return;
      pumpingLootPreviews = true;
      try {
        while (!disposed && !clearingLootMarkers && viewerState === 'loaded' && previewVisible) {
          const candidate = lootPreviewJobs.get(selected)?.pending ? [selected, lootPreviewJobs.get(selected)]
            : Array.from(lootPreviewJobs).find(([, job]) => job.pending);
          if (!candidate) break;
          const [id, job] = candidate;
          job.pending = false;
          await job.ready;
          if (disposed || lootPreviewJobs.get(id) !== job) continue;
          try {
            const result = await window.spt.raidPreviewItem({ pointId: id, sourceId: job.entry.sourceId, asset: job.entry.asset || null, weaponBuild: job.entry.weaponBuild || null });
            if (!result.ok) throw Error(result.message);
          } catch (error) {
            if (selected === id && lootPreviewJobs.get(id) === job) {
              previewWarning = `Item preview unavailable: ${error.message}. The marker remains editable.`;
              notice.textContent = previewWarning;
            }
          }
        }
      } finally { pumpingLootPreviews = false; }
    }
    function previewItem() { queueLootPreviews(); }
    async function addPoint(kind) {
      if (viewerState !== 'loaded') { status.textContent = 'Load a map before placing a point.'; return; }
      try { const reply = await window.spt.raidCommand({ action: 'create-marker', kind }); if (!reply.ok) throw Error(reply.message); status.textContent = 'Point placed in Unity; syncing the editor pack…'; }
      catch (error) { status.textContent = `Placement failed: ${error.message}`; }
    }
    let buildingWeapon = false;
    async function openWeaponSpawn(placementId = '') {
      if (buildingWeapon || disposed || viewerState !== 'loaded') throw Error('Open a raid map before building a weapon spawn.');
      const current = placementId ? pack.points.find(p => p.id === placementId && p.weaponBuild) : null;
      if (placementId && !current) throw Error('This weapon placement is no longer available.');
      const packId = pack.id;
      buildingWeapon = true;
      try {
        const result = await window.spt.openRaidWeaponBuilder(current?.weaponBuild || null);
        if (!result.ok) throw Error(result.message || 'Could not open the weapon builder.');
        if (result.cancelled || disposed || viewerState !== 'loaded' || pack.id !== packId)
          return { cancelled: true };
        const build = result.build, name = String(result.name || 'Weapon spawn').trim().slice(0, 100);
        if (!/^[a-f0-9]{24}$/.test(build?.baseId || '') || !Array.isArray(build.parts))
          throw Error('The weapon builder did not return a complete build.');
        if (current) {
          // Replace only the authored item; keep transform, name, probability and group.
          const point = pack.points.find(p => p.id === placementId && p.weaponBuild);
          if (!point) throw Error('This weapon placement is no longer available.');
          point.weaponBuild = build; point.sourceId = build.baseId;
          markDirty(); renderTree(); renderInspector(); await syncViewer();
        } else {
          const placed = await window.spt.raidCommand({ action: 'create-marker', kind: 'weapon', name, payload: JSON.stringify(build) });
          if (!placed.ok) throw Error(placed.message || 'Could not place this weapon.');
        }
        return {};
      } finally {
        buildingWeapon = false;
      }
    }
    async function snapPoint(point) {
      if (!point || point.kind !== 'loot' || viewerState !== 'loaded') return;
      try {
        const result = await window.spt.raidCommand({ action: 'snap-surface', id: point.id, progress: point.snapDistance || 3 });
        if (!result.ok) throw Error(result.message);
        if (!result.selectedPosition) { status.textContent = result.message || 'No supporting surface found nearby.'; return; }
        point.position = result.selectedPosition; markDirty(); renderInspector();
        status.textContent = 'Loot point snapped to a nearby surface.';
      } catch (error) { status.textContent = `Surface snap: ${error.message}`; }
    }
    async function duplicatePoint(point) {
      if (!point) return;
      const copy = structuredClone(point); copy.id = uuid(); copy.name += ' copy';
      if (copy.kind === 'zone') copy.patrolPoints = (copy.patrolPoints || []).map(waypoint => ({ ...waypoint, id: uuid() }));
      pack.points.push(copy); selected = copy.id; markDirty(); renderTree(); renderInspector();
      await marker(copy);
      if (viewerState === 'loaded') await window.spt.raidCommand({ action: 'select-marker', id: copy.id });
      void syncViewer();
    }
    async function deletePoint(point) {
      if (!point) return;
      if (point.kind === 'zone') for (const bot of pack.points.filter(p => p.kind === 'bot' && p.zoneId === point.id)) bot.zoneId = '';
      pack.points = pack.points.filter(p => p.id !== point.id); selected = null;
      markDirty(); renderTree(); renderInspector();
      if (viewerState === 'loaded') await window.spt.raidCommand({ action: 'delete-marker', id: point.id });
      void syncViewer();
    }
    function renderTree() {
      hierarchyList.replaceChildren();
      for (const [kind, heading] of [['loot', 'Loot points'], ['bot', 'Bot spawn points'], ['zone', 'Bot activity zones'], ['quest-zone', 'Quest zones']]) {
        const points = pack.points.filter(point => point.kind === kind);
        hierarchyList.append(make('h4', '', `${heading} · ${points.length}`));
        if (!points.length) hierarchyList.append(make('p', 'standalone-raid-empty', 'No placements yet'));
        for (const point of points) {
          const row = button(point.name, () => { selected = point.id; previewWarning = ''; renderTree(); renderInspector(); void syncViewer(); if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'select-marker', id: point.id }).then(() => previewItem(point)); }, 'standalone-raid-row');
          row.title = point.name; row.dataset.kind = kind; row.setAttribute('aria-selected', String(selected === point.id));
          hierarchyList.append(row);
          if (kind === 'zone') (point.patrolPoints || []).forEach((waypoint, index) => {
            const waypointRow = button(`↳ Patrol waypoint ${index + 1}`, () => { selected = waypoint.id; renderTree(); renderInspector(); void syncViewer(); if (viewerState === 'loaded') void window.spt.raidCommand({ action: 'select-marker', id: waypoint.id }); }, 'standalone-raid-row standalone-raid-waypoint');
            waypointRow.setAttribute('aria-selected', String(selected === waypoint.id)); hierarchyList.append(waypointRow);
          });
        }
      }
    }
    function field(parent, label, value, change, type = 'text') {
      const wrapper = make('label', 'standalone-raid-field'); wrapper.append(make('span', '', label));
      const input = make('input', 'workspace-input'); input.type = type; input.value = value;
      input.addEventListener(type === 'checkbox' ? 'change' : 'input', () => { change(type === 'checkbox' ? input.checked : type === 'number' ? Number(input.value) : input.value); markDirty(); });
      if (type === 'checkbox') input.checked = !!value;
      wrapper.append(input); parent.append(wrapper); return input;
    }
    function groupNamed(name, except) {
      return (pack.groups || []).find(group => group.id !== except && group.name.trim().toLowerCase() === name.toLowerCase());
    }
    function createLootGroup(point, value) {
      const name = value.trim();
      if (!name || name.length > 100) return 'Enter a group name (1 to 100 characters).';
      if (groupNamed(name)) return 'That name already exists. Choose it from the list.';
      if ((pack.groups || []).length >= 200) return 'This pack already has 200 loot groups.';
      if (point?.kind !== 'loot') return 'Select a loot point first.';
      const group = { id: uuid(), name, mapId: pack.mapId, type: 'placement', enabled: true, probability: 100, notes: '' };
      (pack.groups ||= []).push(group);
      point.placementGroupId = group.id;
      point.placementWeight ??= 1;
      markDirty(); renderInspector();
      return '';
    }
    function renderLootGroupControls(point) {
      const groups = pack.groups || [];
      const assigned = groups.find(group => group.id === point.placementGroupId);
      const enabled = Boolean(assigned || lootGroupDraftPoint === point.id);
      const toggle = make('label', 'standalone-raid-field');
      const input = make('input'); input.type = 'checkbox'; input.checked = enabled;
      toggle.append(make('span', '', 'Part of a loot group'), input);
      inspectorContent.append(toggle);
      input.addEventListener('change', () => {
        lootGroupDraftPoint = input.checked ? point.id : null;
        if (!input.checked && point.placementGroupId) { point.placementGroupId = ''; markDirty(); }
        renderInspector();
      });
      if (!enabled) return;
      const card = make('fieldset', 'standalone-raid-group-card');
      card.append(make('legend', '', 'Loot Group'));
      inspectorContent.append(card);
      if (groups.length) {
        const select = make('select', 'workspace-input');
        select.setAttribute('aria-label', 'Choose existing loot group');
        const placeholder = new Option('Choose existing group', ''); placeholder.disabled = true; select.append(placeholder);
        for (const group of [...groups].sort((a,b) => a.name.localeCompare(b.name))) select.append(new Option(group.name, group.id));
        select.value = assigned?.id || '';
        select.addEventListener('change', () => {
          point.placementGroupId = select.value; point.placementWeight ??= 1; markDirty(); renderInspector();
        });
        card.append(select);
      }
      const name = make('input', 'workspace-input');
      name.placeholder = 'New group name'; name.maxLength = 100; name.setAttribute('aria-label', 'New group name');
      const error = make('p', 'standalone-raid-hint');
      const create = button('Create and join', () => { const message = createLootGroup(point, name.value); if (message) error.textContent = message; });
      create.disabled = true;
      name.addEventListener('input', () => { error.textContent = ''; create.disabled = !name.value.trim(); });
      name.addEventListener('keydown', event => { if (event.key === 'Enter' && !create.disabled) create.click(); });
      card.append(name, create, error);
      if (assigned) {
        field(card, 'Weight within group', point.placementWeight ?? 1, value => { point.placementWeight = value; }, 'number');
        const details = make('details');
        details.append(make('summary', '', 'Group settings'));
        const rename = make('input', 'workspace-input');
        rename.value = assigned.name; rename.maxLength = 100; rename.setAttribute('aria-label', 'Group name');
        rename.addEventListener('change', () => {
          const next = rename.value.trim();
          if (!next || groupNamed(next, assigned.id)) { rename.value = assigned.name; return; }
          assigned.name = next; markDirty(); renderInspector();
        });
        details.append(rename);
        field(details, 'Group enabled', assigned.enabled, value => { assigned.enabled = value; }, 'checkbox');
        field(details, 'Group activation chance (%)', assigned.probability, value => { assigned.probability = Math.max(0, Math.min(100, value)); }, 'number');
        details.append(button('Test 10,000 rolls', () => { void simulateLootGroup(assigned, 10000); }));
        details.append(button('Delete group', () => {
          if (!confirm('Delete this group for all members? Their points will spawn independently.')) return;
          removeLootGroup(assigned);
        }, 'danger-button'));
        card.append(details);
      }
    }
    function removeLootGroup(group) {
      for (const point of pack.points) if (point.placementGroupId === group.id) point.placementGroupId = '';
      pack.groups = pack.groups.filter(entry => entry.id !== group.id);
      lootGroupDraftPoint = null; markDirty(); renderInspector();
    }
    async function simulateLootGroup(group, trials) {
      const members = pack.points.filter(point => point.placementGroupId === group.id);
      const report = await window.spt.raidSimulatePack({ ...pack, points: members, groups: [group] }, trials, 1);
      status.textContent = group.name + ': ' + report.trials + ' trials, ' + report.noSpawn + ' with no spawn.';
      if (viewerState === 'loaded') await window.spt.raidCommand({ action: 'notice', payload: status.textContent });
    }
    function renderInspector() {
      if (lootGroupDraftPoint && lootGroupDraftPoint !== selected) lootGroupDraftPoint = null;
      inspectorContent.replaceChildren();
      const point = pack.points.find(p => p.id === selected);
      const patrol = findPatrol(selected);
      if (patrol) {
        const { zone, waypoint } = patrol;
        inspectorContent.append(make('strong', '', `PATROL WAYPOINT · ${zone.name}`), make('p', 'standalone-raid-hint', 'The connecting lines show intended order, not verified paths.'));
        for (const [key, label] of [['position', 'World position'], ['rotation', 'Facing rotation']]) {
          const wrapper = make('div', 'standalone-raid-vector'); wrapper.append(make('strong', '', label));
          for (let axis = 0; axis < 3; axis++) { const input = field(wrapper, 'XYZ'[axis], fixed(waypoint[key][axis]), value => { waypoint[key][axis] = value; }, 'number'); input.dataset.transform = key; input.dataset.axis = axis; }
          inspectorContent.append(wrapper);
        }
        field(inspectorContent, 'Wait duration (seconds)', waypoint.waitSeconds, value => { waypoint.waitSeconds = value; }, 'number');
        const index = zone.patrolPoints.indexOf(waypoint);
        inspectorContent.append(button('Move earlier', () => { if (index > 0) { [zone.patrolPoints[index - 1], zone.patrolPoints[index]] = [waypoint, zone.patrolPoints[index - 1]]; markDirty(); renderTree(); renderInspector(); } }),
          button('Move later', () => { if (index < zone.patrolPoints.length - 1) { [zone.patrolPoints[index + 1], zone.patrolPoints[index]] = [waypoint, zone.patrolPoints[index + 1]]; markDirty(); renderTree(); renderInspector(); } }),
          button('Delete waypoint', () => { zone.patrolPoints.splice(index, 1); selected = zone.id; markDirty(); renderTree(); renderInspector(); }, 'danger-button'));
        return;
      }
      if (!point) { inspectorContent.append(make('p', 'standalone-raid-empty', 'Select a placement to edit its properties.')); return; }
      field(inspectorContent, 'Name', point.name, value => { point.name = value; renderTree(); void marker(point); });
      field(inspectorContent, 'Enabled', point.enabled, value => { point.enabled = value; }, 'checkbox');
      if (isVolume(point.kind)) {
        inspectorContent.append(make('p', 'standalone-raid-hint', point.kind === 'quest-zone'
          ? 'Visit-area objective. Save this pack to make the zone available in WTT Zone System and Trader Gen.'
          : 'Authoring only. NPC activity behavior will require the 0.4.0 game companion. Dimensions are in native metres.'));
        for (const [key, label] of [['position', 'Position'], ['rotation', 'Rotation'], ['dimensions', 'Width / Height / Depth']]) {
          const wrapper = make('div', 'standalone-raid-vector'); wrapper.append(make('strong', '', label));
          for (let axis = 0; axis < 3; axis++) { const input = field(wrapper, 'XYZ'[axis], fixed(point[key][axis]), value => { if (Number.isFinite(value) && (key !== 'dimensions' || value > 0)) { point[key][axis] = value; void marker(point); } }, 'number'); input.dataset.transform = key; input.dataset.axis = axis; }
          inspectorContent.append(wrapper);
        }
        inspectorContent.append(button('Grow uniformly 10%', () => { point.dimensions = point.dimensions.map(value => value * 1.1); markDirty(); void marker(point); renderInspector(); }),
          button('Shrink uniformly 10%', () => { point.dimensions = point.dimensions.map(value => value * .9); markDirty(); void marker(point); renderInspector(); }));
        if (point.kind === 'quest-zone') {
          inspectorContent.append(button('Focus camera', () => { void window.spt.raidCommand({ action: 'focus', id: point.id }); }), button('Duplicate', () => { void duplicatePoint(point); }), button('Delete zone', () => { void deletePoint(point); }, 'danger-button'));
          return;
        }
        const preset = make('select', 'workspace-input'); for (const value of ['hold', 'roam', 'patrol', 'guard']) preset.append(new Option(({ hold: 'Hold Position', roam: 'Roam Within Zone', patrol: 'Patrol', guard: 'Guard Area' })[value], value));
        preset.value = point.behavior.preset; preset.addEventListener('change', () => { point.behavior.preset = preset.value; markDirty(); renderInspector(); }); inspectorContent.append(preset);
        const speed = make('select', 'workspace-input'); for (const value of ['walk', 'run']) speed.append(new Option(value, value)); speed.value = point.behavior.speed; speed.addEventListener('change', () => { point.behavior.speed = speed.value; markDirty(); }); inspectorContent.append(speed);
        for (const [key, label] of [['idleMin', 'Minimum idle (seconds)'], ['idleMax', 'Maximum idle (seconds)'], ['maxExcursion', 'Maximum excursion (metres)']]) field(inspectorContent, label, point.behavior[key], value => { point.behavior[key] = value; }, 'number');
        for (const [key, label] of [['returnToZone', 'Return to zone'], ['leaveForCombat', 'Leave during combat'], ['resumeAfterCombat', 'Resume after combat']]) field(inspectorContent, label, point.behavior[key], value => { point.behavior[key] = value; }, 'checkbox');
        field(inspectorContent, 'Notes', point.notes || '', value => { point.notes = value; });
        const assigned = pack.points.filter(entry => entry.kind === 'bot' && entry.zoneId === point.id);
        inspectorContent.append(make('h4', '', `Assigned NPCs · ${assigned.length}`));
        for (const bot of assigned) inspectorContent.append(button(`Remove ${bot.name}`, () => { bot.zoneId = ''; markDirty(); renderInspector(); }));
        const addBot = make('select', 'workspace-input'); addBot.append(new Option('Assign an unassigned bot…', ''));
        for (const bot of pack.points.filter(entry => entry.kind === 'bot' && !entry.zoneId)) addBot.append(new Option(bot.name, bot.id));
        addBot.addEventListener('change', () => { const bot = pack.points.find(entry => entry.id === addBot.value); if (bot) { bot.zoneId = point.id; markDirty(); renderInspector(); } }); inspectorContent.append(addBot);
        if (point.behavior.preset === 'patrol') {
          inspectorContent.append(make('h4', '', 'Patrol waypoints'));
          const routeMode = make('select', 'workspace-input'); routeMode.append(new Option('Loop to first waypoint', 'loop'), new Option('Reverse at ends', 'reverse'));
          routeMode.value = point.patrolMode || 'loop'; routeMode.addEventListener('change', () => { point.patrolMode = routeMode.value; markDirty(); }); inspectorContent.append(routeMode);
          for (const waypoint of point.patrolPoints || []) {
            const index = point.patrolPoints.indexOf(waypoint);
            inspectorContent.append(make('p', 'standalone-raid-hint', `Waypoint ${index + 1}`));
            for (let axis = 0; axis < 3; axis++) field(inspectorContent, `Position ${'XYZ'[axis]}`, waypoint.position[axis], value => { waypoint.position[axis] = value; }, 'number');
            field(inspectorContent, 'Wait (seconds)', waypoint.waitSeconds, value => { waypoint.waitSeconds = value; }, 'number');
            inspectorContent.append(button('Move up', () => { if (index > 0) { [point.patrolPoints[index - 1], point.patrolPoints[index]] = [point.patrolPoints[index], point.patrolPoints[index - 1]]; markDirty(); renderInspector(); } }), button('Delete waypoint', () => { point.patrolPoints.splice(index, 1); markDirty(); renderInspector(); }));
          }
          inspectorContent.append(button('+ Waypoint at zone center', () => { (point.patrolPoints ||= []).push({ id: uuid(), position: [...point.position], rotation: [0, 0, 0], waitSeconds: 0 }); markDirty(); renderInspector(); }));
        }
        inspectorContent.append(button('Focus camera', () => { void window.spt.raidCommand({ action: 'focus', id: point.id }); }), button('Duplicate', () => { void duplicatePoint(point); }), button('Delete zone', () => { void deletePoint(point); }, 'danger-button'));
        return;
      }
      if (point.weaponBuild) {
        inspectorContent.append(make('p', 'standalone-raid-hint', 'One saved weapon build spawns here.'), button('Edit weapon build', () => {
          void openWeaponSpawn(point.id).catch(error => { status.textContent = error.message; });
        }));
      }
      const sourceWrap = make('label', 'standalone-raid-field'); sourceWrap.append(make('span', '', point.kind === 'loot' ? 'Item (native or custom)' : 'NPC role or custom preset'));
      const source = make('input', 'workspace-input'); source.setAttribute('list', 'raid-source-options'); source.placeholder = 'Search name or enter template ID';
      const options = make('datalist'); options.id = 'raid-source-options';
      const values = entries(point.kind);
      const suggest = () => {
        const query = source.value.trim().toLowerCase();
        options.replaceChildren();
        for (const entry of values.filter(item => !item.internalTemplate && `${item.name} ${item.id}`.toLowerCase().includes(query)).slice(0, 50)) {
          const option = make('option'); option.value = `${entry.name} [${entry.id}]`; options.append(option);
        }
      };
      source.value = values.find(entry => entry.id === point.sourceId)?.name || point.sourceId;
      source.addEventListener('input', suggest); source.addEventListener('focus', suggest);
      source.addEventListener('change', () => { const match = /\[([^\]]+)\]$/.exec(source.value); point.sourceId = match?.[1] || values.find(entry => entry.name === source.value)?.id || source.value.trim(); markDirty(); void previewItem(point); });
      if (!point.weaponBuild) { sourceWrap.append(source, options); inspectorContent.append(sourceWrap); }
      for (const [key, label] of [['position', 'Position'], ['rotation', 'Rotation'], ['scale', 'Scale']]) {
        const group = make('div', 'standalone-raid-vector'); group.append(make('strong', '', label));
        for (let axis = 0; axis < 3; axis++) { const input = field(group, 'XYZ'[axis], fixed(point[key][axis]), value => { if (Number.isFinite(value)) { point[key][axis] = value; void marker(point); } }, 'number'); input.dataset.transform = key; input.dataset.axis = axis; }
        if (key === 'scale') field(group, 'All axes', fixed(point.scale[0]), value => {
          if (!Number.isFinite(value) || value <= 0) return;
          point.scale = [value, value, value];
          group.querySelectorAll('[data-transform="scale"]').forEach(input => { input.value = fixed(value); });
          void marker(point);
        }, 'number');
        inspectorContent.append(group);
      }
      if (point.kind === 'loot' && point.placementGroupId) inspectorContent.append(make('p', 'standalone-raid-hint', 'This point is in a placement group. Only group activation and member weights are rolled.'));
      else field(inspectorContent, 'Spawn chance (%)', point.probability, value => { point.probability = value; }, 'number');
      if (point.kind === 'loot') {
        field(inspectorContent, 'Surface assistance', point.gravity || false, value => { point.gravity = value; if (value) void snapPoint(point); }, 'checkbox');
        field(inspectorContent, 'Snap search distance (metres)', point.snapDistance || 3, value => { point.snapDistance = value; }, 'number');
        inspectorContent.append(button('Snap to surface', () => { void snapPoint(point); }));
        renderLootGroupControls(point);
        if (!point.weaponBuild) {
        inspectorContent.append(make('strong', '', 'Item selection'));
        const poolToggle = button(point.itemPool?.length ? 'Weighted item pool' : 'Single item', () => {
          if (point.itemPool?.length) delete point.itemPool;
          else point.itemPool = [{ sourceId: point.sourceId || entries('loot').find(entry => !entry.internalTemplate)?.id || '', weight: 1, enabled: true }];
          markDirty(); renderInspector();
        }); inspectorContent.append(poolToggle);
        if (point.itemPool?.length) {
          const total = point.itemPool.reduce((sum, entry) => sum + (entry.enabled && entry.weight > 0 ? entry.weight : 0), 0);
          point.itemPool.forEach((entry, index) => {
            const choice = make('input', 'workspace-input'); choice.setAttribute('list', 'raid-source-options'); choice.value = entries('loot').find(item => item.id === entry.sourceId)?.name || entry.sourceId;
            choice.addEventListener('change', () => { const match = /\[([^\]]+)\]$/.exec(choice.value); entry.sourceId = match?.[1] || entries('loot').find(item => item.name === choice.value)?.id || choice.value.trim(); markDirty(); });
            inspectorContent.append(choice);
            field(inspectorContent, `Item ${index + 1} weight`, entry.weight, value => { entry.weight = value; }, 'number');
            field(inspectorContent, 'Eligible', entry.enabled, value => { entry.enabled = value; }, 'checkbox');
            inspectorContent.append(make('span', 'standalone-raid-hint', `${total ? ((entry.enabled ? entry.weight : 0) / total * 100).toFixed(1) : 0}% when selected`));
            inspectorContent.append(button('Remove item', () => { point.itemPool.splice(index, 1); markDirty(); renderInspector(); }));
          });
          inspectorContent.append(button('+ Item choice', () => { point.itemPool.push({ sourceId: '', weight: 1, enabled: true }); markDirty(); renderInspector(); }));
        }
        field(inspectorContent, 'Minimum quantity', point.minQuantity, value => { point.minQuantity = value; }, 'number');
        field(inspectorContent, 'Maximum quantity', point.maxQuantity, value => { point.maxQuantity = value; }, 'number');
        }
        inspectorContent.append(make('p', 'standalone-raid-hint', 'The selected item model is loaded on demand. The cyan marker remains the saved spawn position. Preview scale is editor-only.'));
      } else {
        const zoneSelect = make('select', 'workspace-input'); zoneSelect.append(new Option('No activity zone', ''));
        for (const zone of pack.points.filter(entry => entry.kind === 'zone')) zoneSelect.append(new Option(zone.name, zone.id));
        zoneSelect.value = point.zoneId || ''; zoneSelect.addEventListener('change', () => { point.zoneId = zoneSelect.value; markDirty(); });
        inspectorContent.append(make('strong', '', 'Activity zone'), zoneSelect);
        const difficulty = make('select', 'workspace-input'); for (const level of ['easy', 'normal', 'hard', 'impossible']) difficulty.append(new Option(level, level)); difficulty.value = point.difficulty;
        difficulty.addEventListener('change', () => { point.difficulty = difficulty.value; markDirty(); });
        const wrap = make('label', 'standalone-raid-field'); wrap.append(make('span', '', 'Difficulty'), difficulty); inspectorContent.append(wrap);
      }
      inspectorContent.append(button('Focus camera', async () => { try { await window.spt.raidCommand({ action: 'focus', id: point.id }); } catch (error) { status.textContent = error.message; } }),
        button('Duplicate', () => { void duplicatePoint(point); }),
        button('Delete point', () => { void deletePoint(point); }, 'danger-button'));
    }
    function renderMaps() {
      const chosen = selector.value;
      selector.replaceChildren(); mapCards.replaceChildren();
      for (const map of maps) {
        selector.append(new Option(`${map.displayName} · ${map.variant}`, map.id));
        const card = button('', () => { void switchMap(map.id, true); }, 'standalone-raid-map-card');
        card.dataset.status = map.cache?.status || 'Unsupported';
        card.setAttribute('aria-pressed', String(map.id === activeMapId));
        card.append(make('span', 'standalone-raid-map-symbol', map.displayName.slice(0, 2).toUpperCase()),
          make('strong', '', map.displayName), make('small', '', map.variant),
          make('em', '', map.cache?.status || 'Unsupported'));
        if (map.cache?.cacheSizeBytes) card.append(make('small', '', `${(map.cache.cacheSizeBytes / 1048576).toFixed(0)} MB cached`));
        if (map.cache?.lastExtracted) card.append(make('small', '', `Extracted ${new Date(map.cache.lastExtracted).toLocaleDateString()}`));
        if (map.diagnostic || map.warning || map.cache?.diagnostic) card.title = [map.diagnostic, map.warning, map.cache?.diagnostic].filter(Boolean).join('\n');
        card.disabled = !map.scenes?.length || !!map.diagnostic;
        mapCards.append(card);
      }
      selector.value = maps.some(map => map.id === chosen) ? chosen : activeMapId;
      const active = maps.find(map => map.id === selector.value);
      if (active) mapInfo.textContent = `${active.displayName} · ${active.variant} · ${active.cache?.status || 'Unsupported'} · ${active.scenes?.length || 0} native scenes${active.diagnostic || active.warning ? ' · ' + (active.diagnostic || active.warning) : ''}`;
    }
    async function refreshMaps(force = false) {
      if (discoveryBusy) return;
      setDiscoveryLoading(true);
      try {
        const reply = await window.spt.raidDiscoverMaps(force);
        if (!Array.isArray(reply)) throw new Error(reply?.message || 'Map discovery failed.');
        maps = reply; setDiscoveryLoading(false); renderMaps();
      } catch (error) { setDiscoveryLoading(false, error.message); mapCards.replaceChildren(); status.textContent = `Map discovery: ${error.message}`; }
    }
    async function switchMap(mapId, load = false) {
      if (busy || !mapId) return;
      const map = maps.find(entry => entry.id === mapId);
      if (!map || !map.scenes?.length || map.diagnostic) { status.textContent = map?.diagnostic || 'This map has no compatible environment scenes.'; selector.value = activeMapId; return; }
      if (mapId !== activeMapId) {
        if (dirty) {
          const decision = await window.spt.raidConfirmSwitch(pack.name);
          if (decision.choice === 'cancel' || !decision.ok) { selector.value = activeMapId; return; }
          if (decision.choice === 'save') { try { await saveAndSync(); } catch (error) { status.textContent = error.message; selector.value = activeMapId; return; } }
        }
        if (viewerState === 'loaded' || viewerState === 'loading') await window.spt.raidCommand({ action: 'unload' }).catch(() => {});
        resetLootPreviews(); activeMapId = mapId; viewerState = 'idle'; selected = null; dirty = false;
        undoStack.length = 0; redoStack.length = 0;
        pack = { schemaVersion: 1, id: uuid(), name: `${map.displayName} placements`, mapId, points: [], groups: [] };
        baseline = JSON.stringify(pack); savedSnapshot = baseline;
        window.spt.setUnsavedChanges?.(false); renderTree(); renderInspector(); await refreshPacks(); renderMaps();
      }
      if (!load) return;
      busy = true; viewerState = 'starting'; status.textContent = `Preparing ${map.displayName} in the Unity viewer…`;
      setViewportLoading(true, `Preparing ${map.displayName}…`);
      try {
        const result = await window.spt.raidLoadMap(mapId);
        if (!result.ok) throw Error(result.message);
        viewerState = result.state; status.textContent = `${map.displayName} loading in Unity viewer…`;
        await refreshMaps();
      } catch (error) { viewerState = 'error'; status.textContent = error.message; }
      finally { busy = false; setViewportLoading(viewerState === 'starting' || viewerState === 'loading', `Loading ${map.displayName}…`); }
    }
    async function refreshPacks() {
      const reply = await window.spt.raidListPacks(activeMapId);
      if (!reply.ok) return;
      packs = reply.packs; packList.replaceChildren(new Option('Choose saved pack…', ''));
      for (const entry of packs) packList.append(new Option(`${entry.name} (${entry.points})${entry.published ? ' · published' : ''}`, entry.id));
      packList.value = packs.some(entry => entry.id === pack.id) ? pack.id : '';
    }
    async function savePack() {
      const previous = { createdAt: pack.createdAt, updatedAt: pack.updatedAt };
      pack.updatedAt = new Date().toISOString();
      pack.createdAt ||= pack.updatedAt;
      let reply;
      try { reply = await window.spt.raidSavePack(pack); }
      catch (error) { Object.assign(pack, previous); throw error; }
      if (!reply.ok) { Object.assign(pack, previous); throw new Error(reply.message); }
      pendingCreate = false;
      dirty = false; baseline = JSON.stringify(pack); savedSnapshot = baseline; footer.textContent = 'Saved editor pack · checking server registry.'; status.textContent = `Saved ${pack.points.length} points to ${reply.path}`; window.spt.setUnsavedChanges?.(false); await refreshPacks().catch(error => console.warn(`[Raid Pack] Saved pack list refresh failed: ${error.message}`)); void syncViewer();
      return reply;
    }
    // A gizmo drag updates Unity immediately, before the next periodic status poll.
    async function captureViewerTransform() {
      if (viewerState !== 'loaded' || !selected) return;
      let reply;
      try { reply = await window.spt.raidStatus(); }
      catch (error) { console.warn(`[Raid Pack] Could not read the final viewer transform before saving: ${error.message}`); return; }
      if (!reply.ok || reply.selectedId !== selected) return;
      const point = pack.points.find(entry => entry.id === selected) || findPatrol(selected)?.waypoint;
      if (!point) return;
      let changed = false;
      for (const [key, values] of [['position', reply.selectedPosition], ['rotation', reply.selectedRotation],
        [isVolume(point.kind) ? 'dimensions' : 'scale', reply.selectedScale]]) {
        if (!Array.isArray(point[key]) || !Array.isArray(values) || values.length !== 3) continue;
        values.forEach((value, axis) => {
          if (!Number.isFinite(value) || Math.abs(point[key][axis] - value) <= .001) return;
          point[key][axis] = value; changed = true;
        });
      }
      if (changed) markDirty();
    }
    // Save = editor pack, then the deployable copy through the existing publish pipeline. A failed
    // or unsupported publish never replaces the last valid published revision.
    let saveInProgress = false;
    async function saveAndSync() {
      if (saveInProgress) return { outcome: 'failure', failedStage: 'Save request', code: 'SAVE_IN_PROGRESS',
        message: 'A save is already in progress. Wait for it to finish.', errors: ['A save is already in progress.'] };
      saveInProgress = true;
      try { return await performSaveAndSync(); }
      catch (error) {
        const message = `The local editor pack could not be saved: ${error.message}`;
        status.textContent = message;
        return { outcome: 'failure', packId: pack.id, mapId: pack.mapId, packName: pack.name, mapName: workspace?.location?.name || pack.mapId,
          failedStage: 'Local workspace save', code: 'LOCAL_SAVE_FAILED', message, errors: [error.message],
          localStatus: 'Not saved; changes remain in this editor', validationStatus: 'Not run', publishedStatus: 'Not written', serverStatus: 'Not updated', registryStatus: 'Not checked',
          technical: error.stack || String(error) };
      } finally { saveInProgress = false; }
    }
    async function performSaveAndSync() {
      const notify = text => window.spt.raidCommand({ action: 'notice', payload: text }).catch(() => {});
      await captureViewerTransform();
      void notify('Saving editor configuration…');
      const saved = await savePack();
      const draftPath = saved.path;
      const previous = saved.previousPublished;
      const result = saved.publication || { ok: false, code: 'PUBLISH_RESULT_MISSING', message: 'Save returned no publication result.' };
      const warnings = (result.warnings || []).map(line => ` ${line}`).join('');
      if (!result.ok) {
        const reason = (result.errors || [result.message]).join(' ');
        const message = `Editor configuration saved to ${draftPath}. Server synchronization failed: ${reason}` +
          (previous ? ` The SPT server keeps the previously published revision ${previous.revision.slice(0, 12)}.` : ' This pack is not available in raids.') + warnings;
        footer.textContent = 'Saved editor pack · server synchronization failed.'; status.textContent = message;
        return { outcome: 'partial', synced: false, message, draftPath, packId: pack.id, mapId: pack.mapId, packName: pack.name,
          mapName: workspace?.location?.name || pack.mapId, failedStage: result.code === 'RUNTIME_VALIDATION_FAILED' ? 'Runtime validation' : 'Server synchronization',
          code: result.code || 'SERVER_SYNC_FAILED', errors: result.errors || [result.message || reason], issues: result.issues || [],
          localStatus: 'Saved', validationStatus: result.code === 'RUNTIME_VALIDATION_FAILED' ? 'Failed' : 'Not confirmed',
          publishedStatus: previous ? 'Previous valid revision retained' : 'No published runtime file',
          serverStatus: 'Not updated', registryStatus: 'Not refreshed',
          previousRevision: previous?.revision || '' };
      }
      void notify(`Server pack written to ${result.path} · waiting for the SPT server registry…`);
      const registry = await window.spt.raidRegistryStatus(pack.id, result.revision).catch(error => ({ state: 'stale', error: error.message }));
      await refreshPacks().catch(error => console.warn(`[Raid Pack] Saved pack list refresh failed: ${error.message}`));
      const message = registry.state === 'refreshed'
        ? `Saved and synchronized. Server pack written to ${result.path}; the SPT server registry was refreshed, so the pack is in the in-game selector for the next raid.${warnings}`
        : registry.state === 'rejected'
          ? `Server pack written to ${result.path}, but the SPT server rejected it: ${registry.error}${warnings}`
          : `Server pack written to ${result.path}. The SPT server did not refresh its registry (server not running or running an older mod build); restart the SPT server to list it in the raid selector.${warnings}`;
      footer.textContent = registry.state === 'refreshed' ? `Published ${pack.name} · revision ${result.revision.slice(0, 12)} · listed by the running SPT server.` : `Published ${pack.name} · revision ${result.revision.slice(0, 12)} · ${registry.state === 'rejected' ? 'rejected by the server' : 'restart the SPT server to list it'}.`;
      status.textContent = message;
      return { outcome: registry.state === 'refreshed' ? 'success' : 'partial',
        synced: registry.state === 'refreshed', written: true, registry: registry.state, message, draftPath,
        serverPath: result.path, revision: result.revision, packId: pack.id, mapId: pack.mapId, packName: pack.name, mapName: workspace?.location?.name || pack.mapId,
        failedStage: registry.state === 'refreshed' ? '' : 'Server registry refresh',
        code: registry.state === 'rejected' ? 'SERVER_REGISTRY_REJECTED' : registry.state === 'stale' ? 'REGISTRY_PENDING' : '',
        errors: registry.state === 'rejected' ? [registry.error] : registry.state === 'stale' ? ['The running server has not registered this revision yet. Restart the server or update its companion.'] : [],
        localStatus: 'Saved', validationStatus: 'Passed', publishedStatus: 'Written and read back',
        serverStatus: 'Published file verified', registryStatus: registry.state,
        previousRevision: previous?.revision || '' };
    }
    async function loadPack() {
      if (!packList.value) return;
      if (dirty && !confirm('Discard unsaved placement edits?')) return;
      const reply = await window.spt.raidLoadPack(packList.value, activeMapId);
      if (!reply.ok) { status.textContent = reply.message; return; }
      pack = reply.pack; selected = null; dirty = false; baseline = JSON.stringify(pack); savedSnapshot = baseline; undoStack.length = 0; redoStack.length = 0; renderTree(); renderInspector(); window.spt.setUnsavedChanges?.(false);
      if (viewerState === 'loaded') {
        await window.spt.raidCommand({ action: 'world-reset-pending' });
        await clearLootMarkers();
        for (const point of pack.points) await marker(point);
        if (selected) await previewItem(pack.points.find(point => point.id === selected));
      }
      status.textContent = `Loaded ${pack.points.length} editor points.`;
      void syncViewer();
    }
    async function restoreHistory(next) {
      pack = JSON.parse(next);
      if (!pack.points.some(point => point.id === selected) && !findPatrol(selected) && !(pack.groups || []).some(group => group.id === selected)) selected = null;
      baseline = next; dirty = next !== savedSnapshot;
      footer.textContent = dirty ? 'Unsaved editor changes · pack is not deployed to raids.' : 'Saved editor pack · not deployed to raids.';
      window.spt.setUnsavedChanges?.(dirty);
      renderTree(); renderInspector();
      if (viewerState === 'loaded') {
        await window.spt.raidCommand({ action: 'world-reset-pending' });
        await clearLootMarkers();
        for (const point of pack.points) await marker(point);
        if (selected) {
          await window.spt.raidCommand({ action: 'select-marker', id: selected });
          const selectedPoint = pack.points.find(point => point.id === selected);
          if (selectedPoint) await previewItem(selectedPoint);
        }
      }
      await syncViewer();
    }
    async function undo() {
      if (!undoStack.length) return;
      redoStack.push(JSON.stringify(pack)); await restoreHistory(undoStack.pop());
    }
    async function redo() {
      if (!redoStack.length) return;
      undoStack.push(JSON.stringify(pack)); await restoreHistory(redoStack.pop());
    }
    async function initializeViewer() {
      resetLootPreviews();
      for (const point of pack.points) await marker(point);
      const categoryGroups = catalog.browserCategories || [];
      const categoryIds = new Set(categoryGroups.map(group => group.id));
      const browseItems = new Map((catalog.browseItems || catalog.items || []).map(item => [item.id, item]));
      await window.spt.raidCommand({ action: 'catalog-snapshot', payload: JSON.stringify({
        items: entries('loot').map(({ id, name, internalTemplate, sourceId }) => {
          const categories = browseItems.get(id)?.browserCategories || browseItems.get(sourceId)?.browserCategories || [];
          return { id, name, internalTemplate,
            category: categories.find(key => categoryIds.has(key)) || '',
            keyType: categories.includes('keycards') ? 'keycard' : categories.includes('keys') ? 'mechanical' : '' };
        }),
        bots: entries('bot').map(({ id, name }) => ({ id, name })),
        categories: categoryGroups.map(({ id, name }) => ({ id, name }))
      }) });
      await window.spt.raidCommand({ action: 'marker-visibility', kind: markerVisible ? 'show' : 'hide' });
      await window.spt.raidCommand({ action: 'zone-visibility', kind: zoneVisible ? 'show' : 'hide' });
      await window.spt.raidCommand({ action: 'preview-visibility', kind: previewVisible ? 'show' : 'hide' });
      await syncViewer();
      if (selected) {
        await window.spt.raidCommand({ action: 'select-marker', id: selected });
        const selectedPoint = pack.points.find(point => point.id === selected);
        if (selectedPoint) await previewItem(selectedPoint);
      }
    }
    async function handleUnitySet(event) {
      const point = pack.points.find(item => item.id === event.id);
      if (!point) return;
      const key = event.key, value = event.value;
      if (key === 'name') { if (!value.trim() || value.length > 100) return; point.name = value; renderTree(); await marker(point); }
      else if (key === 'enabled') point.enabled = value === 'true';
      else if (key === 'sourceId') {
        if (point.weaponBuild) return;
        if (!entries(point.kind).some(item => item.id === value)) return;
        point.sourceId = value; void previewItem(point);
      }
      else if (key === 'difficulty' && ['easy', 'normal', 'hard', 'impossible'].includes(value)) point.difficulty = value;
      else if (key === 'zoneId' && point.kind === 'bot' && (!value || pack.points.some(entry => entry.kind === 'zone' && entry.id === value))) point.zoneId = value;
      else if (key === 'placementGroupId' && point.kind === 'loot' && (!value || (pack.groups || []).some(entry => entry.id === value))) { point.placementGroupId = value; point.placementWeight ??= 1; }
      else if (key === 'placementWeight' && point.kind === 'loot' && Number.isFinite(Number(value)) && Number(value) >= 0) point.placementWeight = Number(value);
      else if (key === 'gravity' && point.kind === 'loot') { point.gravity = value === 'true'; if (point.gravity) void snapPoint(point); }
      else if (key === 'snapDistance' && point.kind === 'loot') { const number = Number(value); if (number <= 0 || number > 20) return; point.snapDistance = number; }
      else if (key === 'behavior.preset' && point.kind === 'zone' && ['hold', 'roam', 'patrol', 'guard'].includes(value)) point.behavior.preset = value;
      else if (key === 'behavior.speed' && point.kind === 'zone' && ['walk', 'run'].includes(value)) point.behavior.speed = value;
      else if (/^behavior\.(returnToZone|leaveForCombat|resumeAfterCombat)$/.test(key) && point.kind === 'zone') point.behavior[key.split('.')[1]] = value === 'true';
      else if (key === 'patrolMode' && point.kind === 'zone' && ['loop', 'reverse'].includes(value)) point.patrolMode = value;
      else if (key === 'notes' && point.kind === 'zone' && value.length <= 500) point.notes = value;
      else if (/^pool-weight\.\d+$/.test(key) && point.kind === 'loot' && point.itemPool) { const index = Number(key.split('.')[1]), number = Number(value); if (!point.itemPool[index] || !Number.isFinite(number) || number < 0) return; point.itemPool[index].weight = number; }
      else if (/^behavior\.(idleMin|idleMax|maxExcursion)$/.test(key) && point.kind === 'zone') { const number = Number(value); if (!Number.isFinite(number) || number < 0) return; point.behavior[key.split('.')[1]] = number; }
      else if (/^(position|rotation|scale|dimensions)\.[012]$/.test(key)) {
        const [vector, axis] = key.split('.'); const number = Number(value);
        if (!Number.isFinite(number) || Math.abs(number) >= 10000 || (['scale', 'dimensions'].includes(vector) && number <= 0)) return;
        point[vector][Number(axis)] = number; await marker(point);
      }
      else if (['probability', 'minQuantity', 'maxQuantity'].includes(key)) {
        if (point.weaponBuild && key !== 'probability') return;
        const number = Number(value);
        if (!Number.isFinite(number)) return;
        if (key === 'probability' && (number < 0 || number > 100)) return;
        if (key !== 'probability' && (!Number.isInteger(number) || number < 1 || number > 10000)) return;
        point[key] = number;
      } else return;
      markDirty(); renderInspector();
    }
    // Unity's Texture2D.LoadImage supports PNG/JPEG, while the shared icon service
    // can supply WebP. Decode locally in Chromium and send a bounded PNG thumbnail.
    async function viewerIconData(dataUrl) {
      const match = /^data:(image\/(?:webp|png|jpeg));base64,(.+)$/.exec(dataUrl || '');
      if (!match) return null;
      let bitmap;
      try {
        bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(match[2]), c => c.charCodeAt(0))], { type: match[1] }));
        const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
      } catch { return null; } finally { bitmap?.close(); }
    }
    async function handleUnityEvent(event) {
      try {
        if (event.action === 'create') {
          const point = JSON.parse(event.value);
          if (!/^[a-f0-9]{32}$/i.test(point.id) || !['loot', 'bot', 'zone', 'quest-zone'].includes(point.kind) || !Array.isArray(point.position) || point.position.length !== 3) throw Error('Invalid placement from viewer.');
          if (pack.points.some(existing => existing.id === point.id)) return;
          pack.points.push(point);
          selected = point.id; mode = 'translate'; renderModes(); markDirty(); renderTree(); renderInspector();
          status.textContent = `${point.name} placed 4 m ahead of the camera.`;
          return;
        }
        if (event.action === 'cancel') { status.textContent = 'Canceling map loading…'; await window.spt.raidCancelLoad(); return; }
        // Requests run without blocking the event loop so a long map load can still be canceled.
        if (event.action === 'request') { void handleRequest(event); return; }
        if (event.action === 'publish' || event.action === 'save') {
          const result = await saveAndSync();
          await window.spt.raidCommand({ action: 'save-result', payload: JSON.stringify(result) });
          return;
        }
        if (event.action === 'add-loot') return await addPoint('loot');
        if (event.action === 'add-bot') return await addPoint('bot');
        if (event.action === 'add-zone') return await addPoint('zone');
        if (event.action === 'zone-uniform') { const zone = pack.points.find(item => item.id === event.id && isVolume(item.kind)); const factor = Number(event.value); if (zone && factor > 0 && factor < 10) { zone.dimensions = zone.dimensions.map(value => value * factor); markDirty(); renderInspector(); await marker(zone); } return; }
        if (event.action === 'pool-toggle') { const point = pack.points.find(item => item.id === event.id && item.kind === 'loot'); if (point && !point.weaponBuild) { if (point.itemPool?.length) delete point.itemPool; else point.itemPool = [{ sourceId: point.sourceId || entries('loot').find(item => !item.internalTemplate)?.id || '', weight: 1, enabled: true }]; markDirty(); renderInspector(); } return; }
        if (event.action === 'pool-add') { const point = pack.points.find(item => item.id === event.id && item.kind === 'loot'); if (point?.itemPool && entries('loot').some(item => item.id === event.value)) { point.itemPool.push({ sourceId: event.value, weight: 1, enabled: true }); markDirty(); renderInspector(); } return; }
        if (event.action === 'pool-add-many') {
          const point = pack.points.find(item => item.id === event.id && item.kind === 'loot');
          if (!point || point.weaponBuild) return;
          const valid = new Set(entries('loot').filter(item => !item.internalTemplate).map(item => item.id));
          const chosen = [...new Set(event.value.split(',').filter(id => valid.has(id)))].slice(0, 100);
          if (!chosen.length) return;
          const pool = point.itemPool?.length ? point.itemPool : (point.sourceId ? [{ sourceId: point.sourceId, weight: 1, enabled: true }] : []);
          const existing = new Set(pool.map(item => item.sourceId));
          const additions = chosen.filter(id => !existing.has(id));
          if (!additions.length) return;
          for (const id of additions) pool.push({ sourceId: id, weight: 1, enabled: true });
          point.itemPool = pool; point.sourceId = pool[0].sourceId;
          markDirty(); renderInspector(); await previewItem(point); return;
        }
        if (event.action === 'pool-remove') {
          const point = pack.points.find(item => item.id === event.id && item.kind === 'loot');
          const index = Number(event.value);
          if (!point || point.weaponBuild || !Number.isInteger(index) || index < 0) return;
          if (point.itemPool?.length) {
            if (index >= point.itemPool.length) return;
            point.itemPool.splice(index, 1);
            point.sourceId = point.itemPool[0]?.sourceId || '';
            if (!point.itemPool.length) delete point.itemPool;
          } else {
            if (index !== 0 || !point.sourceId) return;
            point.sourceId = '';
          }
          markDirty(); renderInspector();
          previewItem();
          return;
        }
        if (event.action === 'pool-enabled') { const point = pack.points.find(item => item.id === event.id && item.kind === 'loot'); const index = Number(event.key); if (point?.itemPool?.[index]) { point.itemPool[index].enabled = event.value === 'true'; markDirty(); renderInspector(); } return; }
        if (event.action === 'loot-group-create') {
          const error = createLootGroup(pack.points.find(point => point.id === event.id), event.value);
          if (error) await window.spt.raidCommand({ action: 'notice', payload: error });
          return;
        }
        if (event.action === 'group-delete') {
          const group = (pack.groups || []).find(entry => entry.id === event.id);
          if (group) removeLootGroup(group);
          return;
        }
        if (event.action === 'group-set') {
          const group = (pack.groups || []).find(entry => entry.id === event.id); if (!group) return;
          if (event.key === 'name' && event.value.trim() && event.value.length <= 100 && !groupNamed(event.value.trim(), group.id)) group.name = event.value.trim();
          else if (event.key === 'probability' && Number(event.value) >= 0 && Number(event.value) <= 100) group.probability = Number(event.value);
          else if (event.key === 'enabled') group.enabled = event.value === 'true';
          else return;
          markDirty(); renderTree(); renderInspector(); return;
        }
        if (event.action === 'group-simulate') {
          const group = (pack.groups || []).find(entry => entry.id === event.id);
          if (group) await simulateLootGroup(group, Number(event.value));
          return;
        }
        if (event.action === 'world-change') {
          const change = JSON.parse(event.value);
          if (change.container && !change.container.componentPathId) delete change.container;
          // Unity's JsonUtility writes unset arrays as []; an empty vector means "unchanged", not an invalid value.
          for (const key of ['position', 'rotation', 'scale', 'colliderOverrides']) if (Array.isArray(change[key]) && !change[key].length) delete change[key];
          const reference = `${change.sourceHash}:${change.sceneIndex}:${change.transform}`;
          if (reference !== event.id || !/^[a-f0-9]{16}:\d+:\d+$/i.test(reference) ||
              !/^[a-f0-9]{32}$/i.test(change.id) || !/^(?:level\d+|[A-Za-z0-9_.-]{1,120}\.bundle)$/.test(change.sourceFile) ||
              typeof change.interactiveId !== 'string' || change.interactiveId.length > 160 ||
              !['', 'open', 'closed'].includes(change.opening) || !['', 'locked', 'unlocked'].includes(change.lockState) ||
              typeof (change.requiredKeyId ?? '') !== 'string' || (change.requiredKeyId ?? '').length > 128 ||
              (change.requiredKeyId && change.lockState !== 'locked') ||
              (change.lockState === 'locked' && change.opening === 'open') ||
              typeof change.enabled !== 'boolean' ||
              !['', 'original', 'enabled', 'disabled', 'removed'].includes(change.objectState || '') ||
              !['', 'selected', 'children'].includes(change.scope || '') ||
              (change.colliderOverrides !== undefined && (!Array.isArray(change.colliderOverrides) ||
                change.colliderOverrides.length > 64 || change.colliderOverrides.some(part => !/^\d+$/.test(part?.pathId) || typeof part.enabled !== 'boolean'))) ||
              (change.container !== undefined && !validContainerEvent(change.container)) ||
              ['position', 'rotation', 'scale'].some(key => change[key] !== undefined &&
                (!Array.isArray(change[key]) || change[key].length !== 3 || change[key].some(n => typeof n !== 'number' || !Number.isFinite(n)))))
            throw Error('Invalid native world modification from viewer.');
          const changes = (pack.worldModifications ||= []);
          const index = changes.findIndex(item => `${item.sourceHash}:${item.sceneIndex}:${item.transform}` === reference);
          if (index < 0) changes.push(change); else changes[index] = change;
          markDirty(); return;
        }
        if (event.action === 'world-remove') {
          if (!/^[a-f0-9]{16}:\d+:\d+$/i.test(event.id)) return;
          const before = (pack.worldModifications || []).length;
          pack.worldModifications = (pack.worldModifications || []).filter(item => `${item.sourceHash}:${item.sceneIndex}:${item.transform}` !== event.id);
          if (pack.worldModifications.length !== before) markDirty();
          return;
        }
        if (event.action === 'world-restore-all') {
          if ((pack.worldModifications || []).length) { pack.worldModifications = []; markDirty(); }
          return;
        }
        if (event.action === 'light-upsert') {
          const light = JSON.parse(event.value);
          if (light.parent && !light.parent.transform && !light.parent.sourceHash) delete light.parent;
          const vector = value => Array.isArray(value) && value.length === 3 && value.every(n => Number.isFinite(n) && Math.abs(n) < 10000);
          const bounded = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
          if (event.id !== light.id || !/^[a-f0-9]{32}$/i.test(light.id) ||
              typeof light.name !== 'string' || !light.name.trim() || light.name.length > 100 ||
              !['point', 'spot'].includes(light.type) || !/^#[a-f0-9]{6}$/i.test(light.color) ||
              typeof light.enabled !== 'boolean' || !vector(light.position) || !vector(light.rotation) ||
              !bounded(light.intensity, 0, 20) || !bounded(light.range, .25, 100) || !bounded(light.spotAngle, 1, 179) ||
              (light.parent != null && (!/^[a-f0-9]{16}$/i.test(light.parent.sourceHash) || !/^\d+$/.test(light.parent.transform) ||
                !/^(?:level\d+|[A-Za-z0-9_.-]{1,120}\.bundle)$/.test(light.parent.sourceFile) ||
                !Number.isInteger(light.parent.sceneIndex) || light.parent.sceneIndex < 0 || light.parent.sceneIndex > 10000)))
            throw Error('Invalid light source from viewer.');
          const lights = (pack.authoredLights ||= []);
          const index = lights.findIndex(item => item.id === light.id);
          if (index < 0 && lights.length >= 128) throw Error('A raid pack can contain at most 128 lights.');
          if (index < 0) lights.push(light); else lights[index] = light;
          markDirty(); return;
        }
        if (event.action === 'light-delete') {
          const lights = pack.authoredLights || [];
          if (lights.some(light => light.id === event.id)) {
            pack.authoredLights = lights.filter(light => light.id !== event.id);
            markDirty();
          }
          return;
        }
        if (event.action === 'environment-add' || event.action === 'environment-set') {
          const entry = JSON.parse(event.value);
          if (entry.container && !entry.container.componentPathId) delete entry.container;
          if (event.id !== entry.id || !/^[a-f0-9]{32}$/i.test(entry.id) ||
              !/^[a-f0-9]{16}$/i.test(entry.sourceHash) || !/^(?:level\d+|[A-Za-z0-9_.-]{1,120}\.bundle)$/.test(entry.sourceFile) ||
              !/^\d+$/.test(entry.transform) || !Number.isInteger(entry.sceneIndex) ||
              typeof entry.name !== 'string' || !entry.name || entry.name.length > 100 ||
              (entry.container !== undefined && (!validContainerEvent(entry.container) || !/^\d+$/.test(entry.visualTransform))) ||
              (entry.spawnChance !== undefined && (!Number.isInteger(entry.spawnChance) || entry.spawnChance < 0 || entry.spawnChance > 100)) ||
              ['position', 'rotation', 'scale'].some(key => !Array.isArray(entry[key]) || entry[key].length !== 3 ||
                entry[key].some(n => typeof n !== 'number' || !Number.isFinite(n))) || typeof entry.enabled !== 'boolean')
            throw Error('Invalid added environment object from viewer.');
          const entries = (pack.addedEnvironment ||= []);
          const index = entries.findIndex(item => item.id === entry.id);
          if (index < 0) entries.push(entry); else entries[index] = entry;
          markDirty(); return;
        }
        if (event.action === 'environment-delete') {
          const before = (pack.addedEnvironment || []).length;
          pack.addedEnvironment = (pack.addedEnvironment || []).filter(item => item.id !== event.id);
          if (pack.addedEnvironment.length !== before) markDirty();
          return;
        }
        if (event.action === 'snap') return await snapPoint(pack.points.find(item => item.id === event.id));
        if (event.action === 'patrol-add') { const zone = pack.points.find(item => item.id === event.id && item.kind === 'zone'); if (zone) { (zone.patrolPoints ||= []).push({ id: uuid(), position: [...zone.position], rotation: [0, 0, 0], waitSeconds: 0 }); markDirty(); renderInspector(); } return; }
        if (event.action === 'select-patrol') { selected = findPatrol(event.id) ? event.id : null; renderTree(); renderInspector(); void syncViewer(); return; }
        if (event.action === 'patrol-delete') { const patrol = findPatrol(event.id); if (patrol) { patrol.zone.patrolPoints = patrol.zone.patrolPoints.filter(entry => entry.id !== event.id); selected = patrol.zone.id; markDirty(); renderTree(); renderInspector(); } return; }
        if (event.action === 'patrol-reorder') { const patrol = findPatrol(event.id); if (patrol) { const index = patrol.zone.patrolPoints.indexOf(patrol.waypoint); const target = index + (event.value === 'up' ? -1 : 1); if (target >= 0 && target < patrol.zone.patrolPoints.length) { [patrol.zone.patrolPoints[index], patrol.zone.patrolPoints[target]] = [patrol.zone.patrolPoints[target], patrol.zone.patrolPoints[index]]; markDirty(); renderTree(); renderInspector(); } } return; }
        if (event.action === 'patrol-move') { const patrol = findPatrol(event.id); if (patrol) { const values = event.value.split(',').map(Number); if (values.length === 3 && values.every(Number.isFinite)) { patrol.waypoint.position = values; markDirty(); renderInspector(); } } return; }
        if (event.action === 'set' && event.key.startsWith('patrol-')) {
          const patrol = findPatrol(event.id); if (!patrol) return;
          const value = Number(event.value); if (!Number.isFinite(value) || Math.abs(value) >= 10000) return;
          if (event.key === 'patrol-wait') { if (value < 0 || value > 3600) return; patrol.waypoint.waitSeconds = value; }
          else if (/^patrol-(position|rotation)\.[012]$/.test(event.key)) { const [, key, axis] = /^patrol-(position|rotation)\.([012])$/.exec(event.key); patrol.waypoint[key][Number(axis)] = value; }
          else return;
          markDirty(); renderInspector(); return;
        }
        if (event.action === 'select') { selected = pack.points.some(item => item.id === event.id) ? event.id : null; previewWarning = ''; renderTree(); renderInspector(); void syncViewer(); if (selected) void previewItem(pack.points.find(item => item.id === selected)); return; }
        if (event.action === 'mode') { mode = event.value; renderModes(); return; }
        if (event.action === 'axes') { axes = event.value; axesButton.textContent = axes === 'local' ? 'Local axes' : 'World axes'; return; }
        if (event.action === 'markers') { markerVisible = event.value === 'show'; markersButton.textContent = markerVisible ? 'Markers shown' : 'Markers hidden'; return; }
        if (event.action === 'zones') { zoneVisible = event.value === 'show'; zonesButton.textContent = zoneVisible ? 'Zones shown' : 'Zones hidden'; return; }
        if (event.action === 'preview') { previewVisible = event.value === 'show'; previewButton.textContent = previewVisible ? 'Preview shown' : 'Preview hidden'; queueLootPreviews(); return; }
        if (event.action === 'duplicate') return await duplicatePoint(pack.points.find(item => item.id === event.id));
        if (event.action === 'delete') return await deletePoint(pack.points.find(item => item.id === event.id));
        if (event.action === 'focus') { if (event.id) await window.spt.raidCommand({ action: 'focus', id: event.id }); return; }

        if (event.action === 'undo') return await undo();
        if (event.action === 'redo') return await redo();
        if (event.action === 'pack-name') { if (event.value.trim() && event.value.length <= 100) { pack.name = event.value.trim(); markDirty(); } return; }
        if (event.action === 'catalog-icons') {
          const valid = new Set(entries('loot').map(item => item.id));
          const ids = [...new Set(event.value.split(',').filter(id => valid.has(id)))].slice(0, 12);
          if (!ids.length) return;
          let icons;
          try { icons = (await window.spt.getItemIcons(ids)).icons || []; }
          catch { icons = ids.map(id => ({ id, dataUrl: null })); }
          const byId = new Map(icons.map(icon => [icon.id, icon.dataUrl]));
          const thumbnails = await Promise.all(ids.map(async id => ({ id, dataUrl: await viewerIconData(byId.get(id)) })));
          await window.spt.raidCommand({ action: 'catalog-icons', payload: JSON.stringify({ icons: thumbnails }) });
          return;
        }
        if (event.action === 'set') return await handleUnitySet(event);
      } catch (error) { status.textContent = `Viewer action failed: ${error.message}`; }
    }
    let pendingCreate = false;
    let locationsCache = null;
    let uiAssetsCache = null;
    let workspace = null;
    const respond = (id, ok, data, error = '') => window.spt.raidCommand({ action: 'response', id,
      payload: JSON.stringify({ ok, error, data: JSON.stringify(data ?? {}) }) }).catch(() => {});
    let locationsPending = null;
    // One discovery at a time: overlapping requests (menu start, picker, settings) share the same run.
    async function ensureLocations(refresh = false) {
      if (locationsCache && !refresh && !locationsPending) return locationsCache;
      if (locationsPending && !refresh) return locationsPending;
      const run = (async () => {
        const reply = await window.spt.raidLocations(refresh);
        if (!reply.ok) { locationsCache = null; throw new Error(reply.message || 'Map discovery failed.'); }
        locationsCache = reply;
        return reply;
      })();
      locationsPending = run;
      try { return await run; } finally { if (locationsPending === run) locationsPending = null; }
    }
    function findEnvironment(mapId, variantId = 'original') {
      for (const location of locationsCache?.locations || []) {
        const variant = location.variants.find(entry => entry.mapId === mapId && entry.id === variantId);
        if (variant) return { location, variant };
      }
      return null;
    }
    function replacedStandardPack(mapId, variantId) {
      return variantId === 'original' && locationsCache?.locations.some(location =>
        location.variants.some(entry => entry.mapId === mapId && entry.replacesOriginal));
    }
    const replacedStandardMessage = 'Manimal Labs Boiler replaces Standard Labs on this installation. This saved pack was made for the original Labs and has not been changed.';
    // Legacy packs predate environment variants; the editor could only load original
    // environments then, so binding them to the original environment is evidence-based.
    function describePack(entry) {
      const variantId = entry.environment?.variantId || 'original';
      const found = findEnvironment(entry.mapId, variantId);
      const name = found?.variant.displayName || entry.environment?.displayName || (variantId === 'original' ? 'Original' : variantId);
      let compatibility = 'ready', note = entry.legacy ? 'Legacy pack: bound to the original environment it was created with.' : '';
      if (!found) {
        compatibility = 'blocked';
        note = replacedStandardPack(entry.mapId, variantId) ? replacedStandardMessage : variantId === 'original' ? `Location ${entry.mapId} is not available in this SPT installation.`
          : `Requires ${name}${entry.environment?.sourceMod ? ` from ${entry.environment.sourceMod}` : ''}, which is not installed.`;
      } else if (!found.variant.loadable) {
        compatibility = 'blocked';
        note = `${name} is detected but cannot be loaded by the editor yet. ${found.variant.diagnostics.join(' ')}`;
      } else {
        const warnings = [];
        if (entry.environment?.sourceVersion && found.variant.modVersion && entry.environment.sourceVersion !== found.variant.modVersion)
          warnings.push(`Created against ${name} ${entry.environment.sourceVersion}; ${found.variant.modVersion} is installed.`);
        if (entry.gameVersion && locationsCache?.gameVersion && entry.gameVersion !== locationsCache.gameVersion)
          warnings.push(`Created with game ${entry.gameVersion}; ${locationsCache.gameVersion} is installed. Native object placements may have moved.`);
        if (warnings.length) { compatibility = 'warning'; note = warnings.join(' '); }
      }
      return { id: entry.id, mapId: entry.mapId, name: entry.name, description: entry.description || '', author: entry.author || '',
        locationId: found?.location.id || entry.environment?.locationId || '', locationName: found?.location.name || entry.mapId,
        variantId, variantName: name, legacy: !!entry.legacy, createdAt: entry.createdAt || '', updatedAt: entry.updatedAt || '',
        gameVersion: entry.gameVersion || '', points: entry.points || 0, worldModifications: entry.worldModifications || 0,
        addedEnvironment: entry.addedEnvironment || 0, published: !!entry.published, schemaVersion: entry.schemaVersion || 1,
        compatibility, compatibilityNote: note, banner: found ? bannerFor(found.location) : '' };
    }
    function bannerFor(location) {
      const file = uiAssetsCache?.banners?.[location.banner];
      return file ? `${uiAssetsCache.folder}\\${file}` : '';
    }
    function compactLocations(reply) {
      return { gameVersion: reply.gameVersion, sptPath: reply.sptPath,
        regionMap: uiAssetsCache?.regionMap ? `${uiAssetsCache.folder}\\${uiAssetsCache.regionMap}` : '',
        locations: reply.locations.map(location => ({ id: location.id, name: location.name, x: location.x ?? -1, y: location.y ?? -1,
          available: location.available, banner: bannerFor(location),
          variants: location.variants.map(variant => {
            const bundles = (variant.assetReferences || []).find(entry => entry.kind === 'bundles');
            return { id: variant.id, mapId: variant.mapId, name: variant.displayName, kind: variant.kind, original: !!variant.original,
              sourceMod: variant.sourceMod || '', version: variant.modVersion || '', loadable: !!variant.loadable,
              compatibility: variant.compatibility, cacheId: variant.cacheId, preview: variant.preview || '',
              cacheStatus: variant.loadable ? (variant.cache?.status || 'Unknown') : 'Not extractable yet',
              cacheSizeMB: Math.round((variant.cache?.cacheSizeBytes || 0) / 1048576), lastExtracted: variant.cache?.lastExtracted || '',
              sceneCount: (variant.sceneReferences || []).length, bundleCount: bundles?.count || 0, bundleMB: Math.round((bundles?.bytes || 0) / 1048576),
              diagnostic: (variant.diagnostics || []).join(' '), discovery: (variant.providers || [variant.discovery]).filter(Boolean).join(' + ') };
          }) })) };
    }
    async function resetWorkspace() {
      await window.spt.raidCommand({ action: 'unload' }).catch(() => {});
      await window.spt.raidCommand({ action: 'workspace', kind: 'end' }).catch(() => {});
      pack = { schemaVersion: 1, id: uuid(), name: 'Raid placements', mapId: activeMapId, points: [], groups: [], worldModifications: [], addedEnvironment: [] };
      selected = null; dirty = false; pendingCreate = false; workspace = null;
      baseline = JSON.stringify(pack); savedSnapshot = baseline; undoStack.length = 0; redoStack.length = 0;
      window.spt.setUnsavedChanges?.(false); viewerState = 'idle'; renderTree(); renderInspector(); renderLanding();
    }
    const stage = (kind, name, progress = 0) => window.spt.raidCommand({ action: 'loading-progress', kind, name, progress, payload: '' }).catch(() => {});
    // Loads a pack into the editor against the environment it is bound to. Every stage reported
    // here corresponds to a completed check; extraction and scene loading report their own progress.
    async function openWorkspace(nextPack, { isNew = false } = {}) {
      if (busy) throw new Error('A map is already loading. Cancel it or wait for it to finish.');
      busy = true;
      const variantId = nextPack.environment?.variantId || 'original';
      try {
        await ensureLocations();
        const found = findEnvironment(nextPack.mapId, variantId);
        await window.spt.raidCommand({ action: 'workspace', kind: 'begin', name: found?.location.name || nextPack.mapId,
          path: found?.variant.displayName || variantId, payload: JSON.stringify({ packName: nextPack.name, mapId: nextPack.mapId, variantId,
            banner: found ? bannerFor(found.location) : '', isNew }) });
        await stage('Validating pack metadata', `${nextPack.name}: ${nextPack.points.length} placements, ${(nextPack.worldModifications || []).length} environment changes.`);
        await stage('Resolving selected environment', found ? `${found.location.name} · ${found.variant.displayName}` : 'Environment not found.');
        if (!found) throw new Error(replacedStandardPack(nextPack.mapId, variantId) ? replacedStandardMessage : variantId === 'original' ? `Location ${nextPack.mapId} is not available in this SPT installation.`
          : `This pack requires ${nextPack.environment?.displayName || variantId}${nextPack.environment?.sourceMod ? ` from ${nextPack.environment.sourceMod}` : ''}, which is not installed. It will not be loaded into the original environment.`);
        await stage('Checking required dependencies', found.variant.dependencies?.length ? found.variant.dependencies.join(', ') : 'Native game files only.');
        if (!found.variant.loadable) throw new Error(found.variant.compatibility === 'missing-dependency'
          ? `This pack requires ${found.variant.displayName}, which is not fully installed. ${found.variant.diagnostics.join(' ')} It will not be loaded into the original environment.`
          : `${found.variant.displayName} is detected but cannot be loaded by the editor yet. ${found.variant.diagnostics.join(' ')}`);
        const cache = await window.spt.raidCacheAction(nextPack.mapId, 'validate', variantId);
        await stage('Validating map cache', cache.ok ? `${cache.status}${cache.diagnostic ? ` · ${cache.diagnostic}` : ''}` : cache.message);
        activeMapId = nextPack.mapId;
        pack = nextPack; selected = null; dirty = false; pendingCreate = isNew;
        baseline = JSON.stringify(pack); savedSnapshot = baseline; undoStack.length = 0; redoStack.length = 0;
        workspace = { location: found.location, variant: found.variant };
        window.spt.setUnsavedChanges?.(false); renderTree(); renderInspector();
        await window.spt.raidCommand({ action: 'world-reset-pending' }).catch(() => {});
        await clearLootMarkers().catch(() => {});
        if (!isNew) await window.spt.raidTouchRecent({ packId: pack.id, mapId: pack.mapId, variantId });
        viewerState = 'starting';
        const result = await window.spt.raidLoadMap(pack.mapId, { variantId });
        if (!result.ok) throw new Error(result.message);
        viewerState = result.state || 'loading';
        await refreshPacks();
        renderLanding();
      } catch (error) {
        workspace = null; pendingCreate = false;
        await window.spt.raidCommand({ action: 'workspace', kind: 'error', payload: error.message }).catch(() => {});
        status.textContent = error.message;
        throw error;
      } finally { busy = false; }
    }
    const requests = {
      async locations(args) {
        const [reply] = await Promise.all([ensureLocations(!!args.refresh),
          (uiAssetsCache ? Promise.resolve() : window.spt.raidUiAssets().then(value => { if (value.ok) uiAssetsCache = value; }).catch(() => {}))]);
        return compactLocations(reply);
      },
      async packs() {
        await ensureLocations();
        const list = await window.spt.raidCatalogPacks();
        if (!Array.isArray(list)) throw new Error(list?.message || 'Saved packs could not be read.');
        return { packs: list.map(describePack) };
      },
      async 'create-pack'(args) {
        const reply = await window.spt.raidCreatePack({ name: args.name, description: args.description, author: args.author, mapId: args.mapId, variantId: args.variantId });
        if (!reply.ok) throw new Error(reply.message);
        await openWorkspace(reply.pack, { isNew: true });
        return { id: reply.pack.id };
      },
      async 'open-pack'(args) {
        const reply = await window.spt.raidLoadPack(args.id, args.mapId);
        if (!reply.ok) throw new Error(reply.message);
        await openWorkspace(reply.pack);
        return { id: reply.pack.id };
      },
      async 'rename-pack'(args) { const reply = await window.spt.raidRenamePack(args.id, args.mapId, args.name); if (!reply.ok) throw new Error(reply.message); renderLanding(); return reply; },
      async 'duplicate-pack'(args) { const reply = await window.spt.raidDuplicatePack(args.id, args.mapId, args.name || ''); if (!reply.ok) throw new Error(reply.message); renderLanding(); return { id: reply.pack.id, name: reply.pack.name }; },
      async 'delete-pack'(args) {
        if (workspace && pack.id === args.id) throw new Error('Return to the main menu before deleting the open pack.');
        const reply = await window.spt.raidDeletePack(args.id, args.mapId); if (!reply.ok) throw new Error(reply.message); renderLanding(); return reply;
      },
      async 'pack-folder'(args) { const reply = await window.spt.raidPackFolder(args.mapId || activeMapId); if (!reply.ok) throw new Error(reply.message); return reply; },
      async cache(args) {
        if (args.action === 'rebuild' && workspace) throw new Error('Return to the main menu before rebuilding a map cache.');
        const reply = await window.spt.raidCacheAction(args.mapId, args.action, args.variantId || 'original');
        if (!reply.ok) throw new Error(reply.message);
        if (['rebuild', 'delete'].includes(args.action)) { locationsCache = null; await refreshMaps(); }
        return { status: reply.status || '', diagnostic: reply.diagnostic || '', cacheSizeMB: Math.round((reply.cacheSizeBytes || 0) / 1048576),
          lastExtracted: reply.lastExtracted || '', folder: reply.folder || '', seconds: Math.round((reply.extractionSeconds || 0) + (reply.metadataSeconds || 0)) };
      },
      async settings() {
        const [extraction, locationsReply] = await Promise.all([window.spt.raidExtractionSettings(), ensureLocations()]);
        return { mode: extraction.mode, reserveGB: extraction.reserveGB, loadTier: extraction.loadTier, modes: extraction.modes, logicalProcessors: extraction.logicalProcessors,
          sptPath: locationsReply.sptPath, gameVersion: locationsReply.gameVersion,
          providers: (locationsReply.providers || []).map(entry => entry.label), variants: (locationsReply.variants || []).length };
      },
      async 'set-extraction'(args) {
        const reply = await window.spt.raidSetExtractionMode(args.mode, Number(args.reserveGB));
        if (!reply.ok) throw new Error(reply.message);
        extractionSelect.value = reply.mode; reserveSelect.value = String(reply.reserveGB);
        return { mode: reply.mode, reserveGB: reply.reserveGB };
      },
      async 'save-as'(args) {
        const list = await window.spt.raidCatalogPacks();
        const name = String(args.name || '').trim();
        if (!name || name.length > 100 || /[\u0000-\u001f<>:"/\\|?*]/.test(name)) throw new Error('Enter a valid pack name.');
        if (Array.isArray(list) && list.some(entry => entry.name.trim().toLowerCase() === name.toLowerCase())) throw new Error(`A pack named "${name}" already exists.`);
        await captureViewerTransform();
        const previous = pack, previousSelected = selected;
        pack = { ...structuredClone(pack), id: uuid(), name, createdAt: new Date().toISOString() };
        const copiedZones = new Map();
        for (const point of pack.points) if (point.kind === 'quest-zone') {
          const oldId = point.id;
          point.id = uuid();
          copiedZones.set(oldId, point);
          if (selected === oldId) selected = point.id;
        }
        if (viewerState === 'loaded') for (const [oldId, copy] of copiedZones) {
          await window.spt.raidCommand({ action: 'delete-marker', id: oldId });
          await marker(copy);
        }
        await syncViewer();
        const outcome = await saveAndSync();
        if (outcome.outcome === 'failure') {
          if (viewerState === 'loaded') for (const [oldId, copy] of copiedZones) {
            await window.spt.raidCommand({ action: 'delete-marker', id: copy.id });
            await marker(previous.points.find(p => p.id === oldId));
          }
          pack = previous; selected = previousSelected; await syncViewer();
          await window.spt.raidCommand({ action: 'save-result', payload: JSON.stringify(outcome) });
          throw new Error(outcome.message);
        }
        await window.spt.raidCommand({ action: 'save-result', payload: JSON.stringify(outcome) });
        await window.spt.raidTouchRecent({ packId: pack.id, mapId: pack.mapId, variantId: pack.environment?.variantId || 'original' });
        return { id: pack.id, name };
      },
      async 'main-menu'(args) {
        if (args.save) { const result = await saveAndSync(); if (result.outcome !== 'success') { await window.spt.raidCommand({ action: 'save-result', payload: JSON.stringify(result) }); throw new Error(result.message); } }
        await resetWorkspace();
        return {};
      },
      async exit(args) {
        if (args.save) { const result = await saveAndSync(); if (result.outcome !== 'success') { await window.spt.raidCommand({ action: 'save-result', payload: JSON.stringify(result) }); throw new Error(result.message); } }
        window.spt.setUnsavedChanges?.(false);
        return {};
      },
      async recent() { return recentData(); },
      async autosave(args) {
        if (!workspace || viewerState !== 'loaded' || args.id !== pack.id || args.mapId !== pack.mapId)
          throw new Error('The requested raid pack is no longer open.');
        if (!dirty) return { saved: false };
        if (saveInProgress || pendingCreate) throw new Error('Another save is already in progress.');
        saveInProgress = true;
        try {
          const target = pack;
          await captureViewerTransform();
          if (pack !== target || !workspace) throw new Error('The active pack changed before it could be saved.');
          const before = JSON.stringify(target);
          const draft = JSON.parse(before);
          draft.updatedAt = new Date().toISOString();
          draft.createdAt ||= draft.updatedAt;
          const reply = await window.spt.raidAutosaveDraft(draft);
          if (!reply.ok) throw new Error(reply.message || 'The local draft could not be saved.');
          if (pack === target && workspace) {
            savedSnapshot = JSON.stringify(draft);
            if (JSON.stringify(target) === before) {
              Object.assign(target, { createdAt: draft.createdAt, updatedAt: draft.updatedAt });
              baseline = JSON.stringify(target); savedSnapshot = baseline; dirty = false;
              footer.textContent = 'Draft autosaved locally. Save Pack to publish to SPT.';
              window.spt.setUnsavedChanges?.(false);
            }
            await syncViewer();
          }
          return { saved: true };
        } finally { saveInProgress = false; }
      },
      async 'weapon-builder'(args) { return openWeaponSpawn(args.id || ''); },
      async save() { if (!workspace) throw new Error('No raid pack is open.'); const result = await saveAndSync(); return { name: pack.name, ...result }; }
    };
    async function handleRequest(event) {
      let args = {};
      try { args = event.value ? JSON.parse(event.value) : {}; } catch { return respond(event.id, false, null, 'Malformed request.'); }
      const operation = requests[event.key];
      if (!operation || !/^[a-z0-9-]{1,40}$/.test(event.id)) return respond(event.id, false, null, 'Unsupported editor request.');
      try { await respond(event.id, true, await operation(args)); }
      catch (error) { await respond(event.id, false, null, error.message); }
      finally {
        if (event.key === 'weapon-builder' && !disposed)
          await window.spt.raidCommand({ action: 'focus-window' }).catch(() => {});
      }
    }
    async function recentData() {
      const reply = await window.spt.raidRecent();
      if (!reply.ok) return { packs: [], locations: [] };
      if (!locationsCache) await ensureLocations().catch(() => {});
      return { packs: reply.packs.map(describePack), locations: reply.locations.map(entry => {
        const found = findEnvironment(entry.mapId, entry.variantId);
        return { mapId: entry.mapId, variantId: entry.variantId, at: entry.at, name: found?.location.name || entry.mapId, variantName: found?.variant.displayName || entry.variantId, available: !!found?.variant.loadable };
      }) };
    }
    async function launch(intent) {
      if (launchButton.disabled || packDeleting || saveInProgress) return;
      launchButton.disabled = true;
      launchError.hidden = true;
      try {
        status.textContent = 'Opening the map editor…';
        const reply = await window.spt.raidLaunch();
        if (!reply.ok) throw new Error(reply.message);
        if (viewerState === 'closed') viewerState = reply.state || 'idle';
        if (intent.kind === 'pack') {
          if (workspace && pack.id === intent.id) return;
          if (workspace && dirty) {
            const decision = await window.spt.raidConfirmSwitch(pack.name);
            if (decision.choice === 'cancel' || !decision.ok) return;
            if (decision.choice === 'save') await saveAndSync();
          }
          if (workspace) await resetWorkspace();
          const loaded = await window.spt.raidLoadPack(intent.id, intent.mapId);
          if (!loaded.ok) throw new Error(loaded.message);
          await openWorkspace(loaded.pack);
        } else if (!workspace) {
          await window.spt.raidCommand({ action: 'menu', kind: intent.kind, name: intent.mapId || '', path: intent.variantId || '' });
        }
        status.textContent = workspace ? `Editing ${pack.name} in the map editor.` : 'Map editor open.';
      } catch (error) {
        status.textContent = error.message;
        launchError.textContent = error.message;
        launchError.hidden = false;
      } finally { launchButton.disabled = false; void updateStatus(); }
    }
    let landingRenderTask = null;
    function renderLanding() {
      if (disposed) return Promise.resolve();
      if (landingRenderTask) return landingRenderTask;
      landingRenderTask = renderLandingRows().finally(() => { landingRenderTask = null; });
      return landingRenderTask;
    }
    async function renderLandingRows() {
        const [data, all] = await Promise.all([
          recentData().catch(() => ({ locations: [] })),
          window.spt.raidCatalogPacks().catch(() => null),
          ensureLocations().catch(() => null)
        ]);
        if (disposed) return;
        const savedPacks = Array.isArray(all) ? all.map(describePack) : [];
        const scrollTop = recentList.scrollTop;
        closePackMenu();
        recentList.replaceChildren();
        if (!savedPacks.length) recentList.append(make('p', 'standalone-raid-empty', Array.isArray(all) ? 'No saved raid packs yet.' : 'Saved raid packs could not be loaded.'));
        if (savedPacks.length && !locationsCache) recentList.append(make('p', 'standalone-raid-empty', 'Map discovery is unavailable. Compatibility could not be checked.'));
        for (const entry of savedPacks) {
          const compatibility = locationsCache ? entry.compatibility : 'unknown';
          const canOpen = compatibility !== 'blocked' && compatibility !== 'unknown';
          const row = button('', () => { if (canOpen) void launch({ kind: 'pack', id: entry.id, mapId: entry.mapId }); }, 'raid-landing-row');
          row.setAttribute('aria-haspopup', 'menu');
          row.setAttribute('aria-expanded', 'false');
          if (!canOpen) row.setAttribute('aria-disabled', 'true');
          row.addEventListener('contextmenu', event => {
            event.preventDefault();
            openPackMenu(entry, row, event.clientX, event.clientY);
          });
          row.addEventListener('keydown', event => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
            event.preventDefault();
            const rect = row.getBoundingClientRect();
            openPackMenu(entry, row, rect.left, rect.bottom);
          });
          const primary = make('strong', '', entry.name);
          const secondary = make('small', '', [entry.locationName, entry.variantName].filter(Boolean).join(' · '));
          const identity = make('span', 'raid-landing-pack-identity');
          identity.append(primary, secondary);
          row.append(identity);
          row.dataset.compatibility = compatibility;
          const validity = make('span', 'raid-pack-validity', { blocked: 'Invalid', warning: 'Warning', ready: 'Valid', unknown: 'Not checked' }[compatibility]);
          validity.dataset.state = compatibility;
          row.append(validity);
          if (compatibility !== 'unknown' && entry.compatibilityNote) row.title = entry.compatibilityNote;
          recentList.append(row);
        }
        savedPackFooter.textContent = Array.isArray(all) ? String(savedPacks.length) : '';
        savedPackFooter.hidden = !Array.isArray(all);
        recentList.scrollTop = scrollTop;
        locationList.replaceChildren();
        if (!data.locations.length) locationList.append(make('p', 'standalone-raid-empty', 'Locations you edit appear here.'));
        for (const entry of data.locations.slice(0, 5)) {
          const row = button('', () => { void launch({ kind: 'locations', mapId: entry.mapId, variantId: entry.variantId }); }, 'raid-landing-row');
          row.append(make('strong', '', entry.name), make('small', '', entry.variantName));
          row.disabled = !entry.available;
          locationList.append(row);
        }
    }
    let pollingEvents = false;
    async function pollUnityEvents() {
      if (disposed || viewerState === 'closed' || pollingEvents) return;
      pollingEvents = true;
      try {
        const reply = await window.spt.raidCommand({ action: 'drain' });
        for (const event of reply.events || []) await handleUnityEvent(event);
      } catch { /* viewer may still be opening or may have closed */ }
      finally { pollingEvents = false; }
    }
    async function updateStatus() {
      if (disposed || busy) return;
      let reply;
      try { reply = await window.spt.raidStatus(); }
      catch (error) { status.textContent = `Viewer connection failed: ${error.message}`; setViewportLoading(false); return; }
      const previousState = viewerState;
      viewerState = reply.state;
      badge.textContent = { closed: 'Not running', idle: 'Ready · main menu', starting: 'Starting', loading: 'Loading map', loaded: `Editing · ${pack.name}`, error: 'Needs attention' }[viewerState] || viewerState;
      badge.dataset.state = viewerState;
      badge.hidden = viewerState === 'closed';
      const launchLabel = viewerState === 'closed' ? 'Launch' : 'Focus Editor';
      launchButton.textContent = launchLabel;
      launchButton.setAttribute('aria-label', viewerState === 'closed' ? 'Launch Map Editor' : 'Focus Map Editor');
      if (previousState === 'loaded' && viewerState !== 'loaded') resetLootPreviews();
      if (previousState !== 'closed' && viewerState === 'closed') { workspace = null; pendingCreate = false; }
      if (previousState !== 'loaded' && viewerState === 'loaded' && pendingCreate) {
        // A new pack is written only once its environment has loaded, so failed loads leave no record.
        void savePack().then(() => window.spt.raidTouchRecent({ packId: pack.id, mapId: pack.mapId, variantId: pack.environment?.variantId || 'original' }))
          .then(() => renderLanding()).catch(error => { status.textContent = `Pack could not be saved: ${error.message}`; });
      }
      if (previousState !== 'loaded' && viewerState === 'loaded') {
        markerVisible = reply.markersVisible !== false; previewVisible = reply.previewVisible !== false;
        markersButton.textContent = markerVisible ? 'Markers shown' : 'Markers hidden';
        previewButton.textContent = previewVisible ? 'Preview shown' : 'Preview hidden';
        void initializeViewer().catch(error => { status.textContent = `Viewer sync failed: ${error.message}`; });
      }
      if (viewerState === 'loaded' && reply.selectedId && reply.selectedId !== selected && (pack.points.some(point => point.id === reply.selectedId) || findPatrol(reply.selectedId))) {
        selected = reply.selectedId; renderTree(); renderInspector(); void syncViewer(); const selectedPoint = pack.points.find(point => point.id === selected); if (selectedPoint) void previewItem(selectedPoint);
      }
      if (viewerState === 'loaded' && reply.selectedId === selected) {
        const point = pack.points.find(item => item.id === selected) || findPatrol(selected)?.waypoint;
        if (point) for (const [key, values] of [['position', reply.selectedPosition], ['rotation', reply.selectedRotation], [isVolume(point.kind) ? 'dimensions' : 'scale', reply.selectedScale]]) {
          if (!Array.isArray(point[key])) continue;
          if (!Array.isArray(values)) continue;
          let changed = false;
          values.forEach((value, axis) => {
            if (Math.abs(point[key][axis] - value) <= .001) return;
            point[key][axis] = value; changed = true;
            const input = inspectorContent.querySelector(`[data-transform="${key}"][data-axis="${axis}"]`);
            if (input && document.activeElement !== input) input.value = fixed(value);
          });
          if (changed) markDirty();
        }
      }
      const mapName = maps.find(map => map.id === activeMapId)?.displayName || activeMapId;
      if (reply.state === 'loaded') status.textContent = `${mapName} ${reply.message?.startsWith('PARTIAL MAP') ? 'partially reconstructed' : 'loaded'} · ${reply.objects} objects · ${reply.meshes} unique meshes · ${reply.availableMemoryGB} GB free`;
      else if (reply.state === 'loading') status.textContent = `Loading ${mapName} · ${Math.round(reply.progress * 100)}% · ${reply.objects} objects`;
      else if (reply.state === 'error') status.textContent = `Viewer error: ${reply.message}`;
      else status.textContent = `Viewer ${reply.state} · ${reply.availableMemoryGB} GB free`;
      setViewportLoading(reply.state === 'starting' || reply.state === 'loading', reply.state === 'loading' ? `Loading ${mapName} · ${Math.round((reply.progress || 0) * 100)}%` : `Preparing ${mapName}…`, reply.state === 'loading' ? reply.progress : undefined);
      notice.textContent = previewWarning || (reply.message ? `Map asset warning: ${reply.message}` : '') || (reply.availableMemoryGB < 12 ? 'Available memory is below your 12 GB preference. Unload the map when finished.' : 'The viewer uses original game assets and opens in a separate window.');
      if (background && viewerState === 'closed') {
        retained = { pack, selected, dirty };
        clearInterval(interval); clearInterval(eventInterval);
        backgroundBridge = null; disposed = true;
      }
    }
    const offProgress = window.spt.onRaidProgress(progress => {
      if (disposed) return;
      const label = `${progress.stage || 'Extracting'} · ${progress.scene || progress.operation || activeMapId}`;
      status.textContent = `${label} · ${Math.round((progress.progress || 0) * 100)}%`;
      setViewportLoading(true, label, progress.progress);
    });
    const interval = setInterval(updateStatus, 1500);
    const eventInterval = setInterval(pollUnityEvents, 250);
    void refreshMaps().then(() => refreshPacks()).catch(error => { status.textContent = error.message; }); void updateStatus(); renderTree(); renderInspector(); void renderLanding();
    return () => {
      closePackMenu();
      if (packDialog.open) packDialog.close();
      packMenuEvents.abort();
      retained = { pack, selected, dirty };
      background = viewerState !== 'closed';
      if (background) backgroundBridge = {
        stop: () => { disposed = true; clearInterval(interval); clearInterval(eventInterval); },
        snapshot: () => ({ pack, selected, dirty })
      };
      else { disposed = true; clearInterval(interval); clearInterval(eventInterval); }
      offProgress();
    };
  };
})();
