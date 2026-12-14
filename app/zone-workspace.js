(() => {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function button(label, fn, cls = 'secondary-button') {
    const node = el('button', cls, label);
    node.type = 'button'; node.addEventListener('click', fn);
    return node;
  }
  const mapOf = zone => zone.mapName || zone.mapId;
  const typeOf = type => ({ visit: 'Visit zone', explore: 'Visit zone', exploration: 'Visit zone', placeitem: 'Place item', flare: 'Signal flare' })[type?.toLowerCase()] || (type ? type : 'Quest zone');
  const summarize = count => count + (count === 1 ? ' zone' : ' zones');
  const coords = position => Array.isArray(position) && position.length === 3 && position.every(Number.isFinite)
    ? position.map(value => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)).join(' / ')
    : '';
  function mountZoneWorkspace({ parent, openRaidEditor }) {
    let zones = [], disposed = false, busy = false, loaded = false, filterText = '', filterMap = '', filterStatus = '';
    const root = el('section', 'zone-workspace');
    root.setAttribute('aria-labelledby', 'zone-workspace-title');
    const header = el('header', 'zone-workspace-header');
    const headings = el('div');
    const title = el('h2', '', 'WTT Zone System'); title.id = 'zone-workspace-title'; title.tabIndex = -1;
    headings.append(el('p', 'zone-kicker', 'QUEST AUTHORING / ZONE LIBRARY'), title,
      el('p', 'zone-description', 'Manage saved Raid Editor quest zones. Disabling a zone preserves its quest links, but those objectives cannot complete until the zone is enabled again.'));
    const raid = button('Open Raid Editor', openRaidEditor);
    const refresh = button('Refresh', () => void load());
    const actions = el('div', 'zone-actions'); actions.append(raid, refresh); header.append(headings, actions);
    const filters = el('div', 'zone-filters');
    const search = el('input', 'workspace-input'); search.type = 'search';
    search.placeholder = 'Find a zone, map, or pack'; search.setAttribute('aria-label', 'Search quest zones');
    const mapFilter = el('select', 'workspace-input'); mapFilter.setAttribute('aria-label', 'Filter zones by map');
    mapFilter.append(new Option('All maps', ''));
    const statusFilter = el('select', 'workspace-input'); statusFilter.setAttribute('aria-label', 'Filter zones by status');
    statusFilter.append(new Option('Any status', ''), new Option('Enabled', 'enabled'), new Option('Disabled', 'disabled'));
    const counts = el('p', 'zone-count'); counts.setAttribute('aria-live', 'polite'); counts.setAttribute('aria-atomic', 'true');
    filters.append(search, mapFilter, statusFilter, counts);
    const feedback = el('p', 'zone-feedback'); feedback.setAttribute('role', 'status'); feedback.hidden = true;
    const list = el('div', 'zone-list');
    const sync = el('p', 'zone-feedback zone-runtime'); sync.hidden = true;
    root.append(header, filters, sync, feedback, list); parent.replaceChildren(root);
    const announce = (message, error = false) => {
      feedback.textContent = message; feedback.hidden = !message;
      feedback.classList.toggle('zone-error', error);
    };
    function readResponse(response) {
      if (!response?.ok || !Array.isArray(response.zones)) throw new Error(response?.message || 'Quest zones could not be loaded.');
      const runtime = response.runtime;
      sync.textContent = runtime?.message || runtime?.warning || (runtime?.restartRequired ? 'Restart SPT to apply the saved zone changes.' : '');
      sync.hidden = !sync.textContent;
      return response.zones;
    }
    function setBusy(value) {
      busy = value; list.setAttribute('aria-busy', String(value)); refresh.disabled = value;
      for (const toggle of list.querySelectorAll('[role="switch"]')) toggle.disabled = value;
    }
    function updateFilters() {
      const maps = new Map(zones.map(zone => [zone.mapId, mapOf(zone)]));
      if (filterMap && !maps.has(filterMap)) filterMap = '';
      mapFilter.replaceChildren(new Option('All maps', ''), ...[...maps.entries()]
        .sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => new Option(name, id)));
      mapFilter.value = filterMap;
    }
    const keyOf = zone => [zone.mapId, zone.packId, zone.id].join('/');
    async function setEnabled(zone) {
      if (busy) return;
      const key = keyOf(zone);
      setBusy(true); announce('');
      try {
        const response = await window.spt.setQuestZoneEnabled({ mapId: zone.mapId, packId: zone.packId, id: zone.id, enabled: !zone.enabled });
        if (disposed) return;
        zones = readResponse(response);
        updateFilters(); render();
        announce(zone.name + (zone.enabled ? ' disabled.' : ' enabled.'));
      } catch (error) { if (!disposed) announce(error.message, true); }
      finally {
        if (!disposed) {
          setBusy(false);
          ([...list.querySelectorAll('[role="switch"]')].find(node => node.dataset.zoneKey === key) || statusFilter).focus({ preventScroll: true });
        }
      }
    }
    function zoneRow(zone) {
      const row = el('article', 'zone-row');
      const badge = el('span', 'zone-symbol'); badge.setAttribute('aria-hidden', 'true');
      badge.innerHTML = '<svg class="icon"><use href="#i-zone"/></svg>';
      const info = el('div', 'zone-row-info');
      info.append(el('h4', '', zone.name || 'Untitled zone'), el('p', '', [zone.packName || 'Raid pack', typeOf(zone.type), ...(zone.enabled && zone.active === false ? ['Not deployed'] : [])].join(' · ')));
      const location = coords(zone.position);
      if (location) info.append(el('p', 'zone-position', 'X / Y / Z  ' + location));
      const toggle = button('', () => void setEnabled(zone), 'zone-switch'); toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-checked', String(zone.enabled)); toggle.setAttribute('aria-label', zone.name || 'Untitled zone');
      toggle.disabled = busy; toggle.dataset.zoneKey = keyOf(zone);
      const track = el('span', 'zone-switch-track'); track.setAttribute('aria-hidden', 'true');
      toggle.append(el('span', '', zone.enabled ? 'Enabled' : 'Disabled'), track);
      row.append(badge, info, toggle); return row;
    }
    function render() {
      const term = filterText.trim().toLowerCase();
      const shown = zones.filter(zone => (!filterMap || zone.mapId === filterMap)
        && (!filterStatus || zone.enabled === (filterStatus === 'enabled'))
        && (!term || [zone.name, zone.id, zone.packName, mapOf(zone)].some(value => String(value || '').toLowerCase().includes(term))));
      counts.textContent = loaded ? (shown.length === zones.length ? summarize(zones.length) : shown.length + ' of ' + summarize(zones.length)) : '';
      list.replaceChildren();
      if (!loaded) return;
      if (!shown.length) {
        const empty = el('div', 'zone-empty');
        empty.append(el('h3', '', zones.length ? 'No matching zones' : 'No quest zones yet'),
          el('p', '', zones.length ? 'Try another search or filter.' : 'Add a Quest Zone in Raid Editor, then save the pack. It will appear here automatically.'));
        if (!zones.length) empty.append(button('Open Raid Editor', openRaidEditor));
        list.append(empty); return;
      }
      const sorted = [...shown].sort((a, b) => mapOf(a).localeCompare(mapOf(b))
        || (a.packName || '').localeCompare(b.packName || '') || (a.name || '').localeCompare(b.name || ''));
      const buckets = new Map();
      for (const zone of sorted) {
        if (!buckets.has(zone.mapId)) buckets.set(zone.mapId, []);
        buckets.get(zone.mapId).push(zone);
      }
      for (const bucket of buckets.values()) {
        const group = el('section', 'zone-group');
        const heading = el('div', 'zone-group-title');
        heading.append(el('h3', '', mapOf(bucket[0])), el('span', '', summarize(bucket.length)));
        group.append(heading, ...bucket.map(zoneRow)); list.append(group);
      }
    }
    async function load() {
      if (busy) return;
      setBusy(true); announce('Reading quest zones from your saved raid packs…');
      try {
        const response = await window.spt.listQuestZones();
        if (disposed) return;
        zones = readResponse(response); loaded = true; updateFilters(); render(); announce('');
      } catch (error) { if (!disposed) announce(error.message, true); }
      finally { if (!disposed) setBusy(false); }
    }
    search.addEventListener('input', () => { filterText = search.value; render(); });
    mapFilter.addEventListener('change', () => { filterMap = mapFilter.value; render(); });
    statusFilter.addEventListener('change', () => { filterStatus = statusFilter.value; render(); });
    void load();
    return () => { disposed = true; root.remove(); };
  }
  window.mountZoneWorkspace = mountZoneWorkspace;
})();

