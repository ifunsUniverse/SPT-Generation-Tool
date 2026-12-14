(() => {
  const el = (tag, className, value) => { const n = document.createElement(tag); if (className) n.className = className; if (value !== undefined) n.textContent = value; return n; };
  window.mountTraderGallery = ({ parent, traders, catalog, query = '', select, create, importPack, onQuery, setEnabled }) => {
    const root = el('section', 'trader-gallery');
    root.setAttribute('aria-label', 'Trader library');
    const heading = el('div', 'trader-gallery-heading');
    const title = el('div');
    title.append(el('span','eyebrow','BLACKWOOD STUDIO / TRADER GEN'),el('h2','','Trader library'),
      el('p','editor-hint','Manage trader profiles, assortments, loyalty and quests.'));
    heading.append(title);
    const toolbar = el('div','trader-library-toolbar');
    const listing = el('div','trader-library-title');
    const count = el('span','trader-gallery-count');
    listing.append(el('h3','','Custom traders'),count);
    const search = el('input','workspace-input trader-gallery-search');
    search.type = 'search'; search.placeholder = 'Find a trader...';
    search.setAttribute('aria-label','Search traders'); search.value = query;
    const add = el('button','primary-button trader-gallery-add','+ New Trader');
    add.type = 'button'; add.setAttribute('aria-label','Add new trader'); add.addEventListener('click',create);
    toolbar.append(listing,search);
    if(importPack){
      const importButton=el('button','secondary-button trader-library-import','Import TraderGen pack');
      importButton.type='button'; importButton.addEventListener('click',importPack); toolbar.append(importButton);
    }
    toolbar.append(add);
    const grid = el('div','trader-gallery-grid');
    const cards = traders.map(trader => {
      const card = el('div','trader-gallery-card');
      const portrait = el('img','trader-library-portrait');
      portrait.src = trader.portrait || 'assets/trader-silhouette.svg'; portrait.alt = '';
      const base = catalog.find(entry => entry.id === trader.cloneFrom);
      const labels = el('div','trader-gallery-labels');
      labels.append(el('strong','trader-gallery-name',trader.name),
        el('span','trader-gallery-detail',trader.nickname || ('Based on ' + (base?.name || 'base trader'))));
      const count = base?.loyaltyLevels;
      const tier = el('span','trader-library-tiers',count ? count + (count === 1 ? ' loyalty level' : ' loyalty levels') : '');
      const toggle = el('button','trader-gallery-toggle');
      toggle.type = 'button'; toggle.setAttribute('role','switch');
      const updateToggle = () => {
        const enabled = trader.enabled !== false;
        toggle.textContent = enabled ? 'Enabled' : 'Disabled';
        toggle.setAttribute('aria-checked',String(enabled));
        toggle.setAttribute('aria-label',(enabled ? 'Disable ' : 'Enable ') + trader.name);
      };
      updateToggle();
      toggle.addEventListener('click',async () => {
        toggle.disabled = true;
        try { await setEnabled(trader,trader.enabled === false); updateToggle(); }
        finally { toggle.disabled = false; }
      });
      const open = el('button','secondary-button trader-gallery-open','Open ↗');
      open.type = 'button'; open.setAttribute('aria-label','Edit ' + trader.name);
      open.addEventListener('click',() => select(trader));
      card.append(portrait,labels,tier,toggle,open); grid.append(card);
      return {card,trader};
    });
    const empty = el('p','trader-gallery-empty');
    root.append(heading,toolbar,grid,empty); parent.append(root);
    function filter(value) {
      const normalized = value.trim().toLocaleLowerCase();
      let visible = 0;
      for (const {card,trader} of cards) {
        card.hidden = !(trader.name + ' ' + (trader.nickname || '')).toLocaleLowerCase().includes(normalized);
        if (!card.hidden) visible++;
      }
      count.textContent = '· ' + visible;
      empty.hidden = visible !== 0;
      empty.textContent = traders.length ? 'No traders match your search.' : 'No traders yet. Create one or import a TraderGen pack.';
    }
    search.addEventListener('input',() => {onQuery(search.value);filter(search.value);}); filter(query);
  };
})();
