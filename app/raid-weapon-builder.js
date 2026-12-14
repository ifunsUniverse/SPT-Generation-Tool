(() => {
  const host = document.getElementById('raid-weapon-build');
  const preview = window.mountWeaponBuildPreview(document.getElementById('raid-weapon-preview'));
  const icons = new Map(), requested = new Set();
  let timer, loading = false, closed = false, observer, builder;
  const elements = new Map();
  function updateImage(node, url) {
    if (!url || !node.isConnected) return;
    const img = document.createElement('img');
    img.src = url; img.alt = ''; img.draggable = false;
    node.replaceChildren(img);
  }
  function picture(item, style) {
    const node = document.createElement('div'); node.className = style;
    const fallback = document.createElement('span'); fallback.className = 'raid-weapon-placeholder'; fallback.setAttribute('aria-hidden','true');
    fallback.textContent = (item.shortName || item.name || 'SPT').replace(/[^A-Za-z0-9]/g, '').slice(0, 5).toUpperCase();
    node.append(fallback); node.dataset.itemIcon = item.id;
    if (icons.get(item.id)) {
      const img = document.createElement('img'); img.src = icons.get(item.id); img.alt = ''; img.draggable = false; node.replaceChildren(img);
    }
    return node;
  }
  async function loadIcons() {
    if (closed || loading) return;
    const ids = [...elements.keys()].filter(id => !requested.has(id)).slice(0, 24);
    if (!ids.length) return;
    loading = true; ids.forEach(id => requested.add(id));
    try {
      const response = await window.spt.getItemIcons(ids);
      for (const icon of response.icons || []) {
        if (!icon.dataUrl || icon.source !== 'item') continue;
        icons.set(icon.id, icon.dataUrl);
        for (const node of elements.get(icon.id) || []) updateImage(node, icon.dataUrl);
      }
    } finally {
      loading = false;
      if (!closed && [...elements.keys()].some(id => !requested.has(id))) timer = setTimeout(() => void loadIcons().catch(() => {}), 80);
    }
  }
  function scheduleIcons() {
    if (closed) return;
    observer?.disconnect(); elements.clear(); clearTimeout(timer);
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const { itemIcon } = entry.target.dataset;
        if (icons.get(itemIcon)) updateImage(entry.target, icons.get(itemIcon));
        if (!elements.has(itemIcon)) elements.set(itemIcon, new Set());
        elements.get(itemIcon).add(entry.target);
      }
      timer = setTimeout(() => void loadIcons().catch(() => {}), 50);
    }, {rootMargin:'70px'});
    for (const node of document.querySelectorAll('[data-item-icon]')) observer.observe(node);
  }
  document.getElementById('raid-weapon-cancel').addEventListener('click', () => void window.spt.cancelRaidWeapon());
  window.addEventListener('pagehide', () => { closed = true; clearTimeout(timer); observer?.disconnect(); preview.dispose(); builder?.dispose(); });
  window.spt.getRaidWeaponContext().then(result => {
    if (!result?.ok) throw Error(result?.message || 'Weapon builder could not open.');
    if (result.build) document.getElementById('raid-weapon-title').textContent = 'Edit Weapon Spawn';
    preview.setVisible(true);
    builder = window.mountGunBuilder({parent:host,draft:{},initialBuild:result.build,changed:()=>{},picture,scheduleIcons,
      onPreview:build=>preview.setBuild(build),onMap:slots=>preview.setSlots(slots),
      onPlace:async build=>{const saved=await window.spt.placeRaidWeapon(build);if(!saved?.ok)throw Error(saved?.message || 'The build could not be placed.');}});
    return builder.open();
  }).catch(error => { host.textContent = error.message; host.setAttribute('role', 'alert'); });
})();
