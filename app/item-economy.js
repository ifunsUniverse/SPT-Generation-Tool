(() => {
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 window.mountItemEconomy=({parent,draft,source,traders,document:content,changed})=>{
  let settings=structuredClone(draft.economy||{fleaAllowed:draft.overrides?.CanSellOnRagfair??source?.canSellOnRagfair??true,referencePrice:source?.referenceFleaPrice||draft.price,traderEnabled:false,offers:[]});
  const commit=()=>{draft.economy=structuredClone(settings);delete draft.overrides.CanSellOnRagfair;changed();};
  const section=(title,hint)=>{const s=el('section','economy-section');s.append(el('h3','',title),el('p','editor-hint',hint));parent.append(s);return s;};
  const checkbox=(p,label,value,fn,id)=>{const row=el('label','checkbox-label'),input=el('input');input.type='checkbox';input.checked=value;input.id=id;row.append(input,el('span','',label));input.addEventListener('change',()=>{fn(input.checked);commit();});p.append(row);return input;};
  const field=(p,label,value,fn,options={})=>{const wrap=el('label','workspace-field'),input=el(options.choices?'select':'input','workspace-input');input.setAttribute('aria-label',label);wrap.append(el('span','',label),input);if(options.choices)for(const choice of options.choices){const option=el('option','',choice.name);option.value=choice.id;input.append(option);}else{input.type='number';input.min=options.min??1;input.max=options.max??1e10;input.step=options.step??1;}input.value=value;input.required=true;if(options.id)input.id=options.id;input.addEventListener(options.choices?'change':'input',()=>{fn(options.choices?input.value:input.value===''?NaN:Number(input.value));commit();});p.append(wrap);return input;};
  const market=section('Flea market','Guide SPT market pricing separately from the handbook price.');
  checkbox(market,'Allow flea market listings',settings.fleaAllowed,v=>settings.fleaAllowed=v,'economy-flea-allowed');
  market.classList.add('item-market-card');
  const prices=el('div','economy-fields');market.append(prices);field(prices,'Reference flea value (RUB)',settings.referencePrice,v=>settings.referencePrice=v,{id:'economy-reference-price'});market.append(el('p','editor-hint','Allowing listings does not bypass other server-wide item or category restrictions.'));
  const distribution=section('Trader distribution','Traders use their usual restock schedule. A limit of 0 means no per-player limit.');
  distribution.classList.add('item-offers-card');
  checkbox(distribution,'Enable trader availability',settings.traderEnabled,v=>{settings.traderEnabled=v;availability();},'economy-trader-enabled');
  const offers=el('div','economy-offers');distribution.append(offers);const add=el('button','secondary-button','+ Add trader offer');add.type='button';add.id='economy-add-offer';distribution.append(add);
  const warning=el('p','editor-hint','Trader availability is disabled. Saved offers are retained and will not be registered.');distribution.append(warning);
  function availability(){for(const control of offers.querySelectorAll('input,select,button'))control.disabled=!settings.traderEnabled;offers.hidden=!settings.traderEnabled;add.hidden=!settings.traderEnabled;warning.hidden=settings.traderEnabled;}
  function render(){offers.replaceChildren();settings.offers.forEach((o,index)=>{
    const row=el('section','economy-offer');row.dataset.economyOffer=o.id;const heading=el('div','economy-offer-heading'),remove=el('button','secondary-button economy-remove-offer','Remove offer');remove.type='button';remove.addEventListener('click',()=>{settings.offers.splice(index,1);commit();render();});heading.append(el('h4','','Offer '+(index+1)),remove);row.append(heading);const fields=el('div','economy-fields');row.append(fields);
    const choices=traders.map(t=>({id:t.id,name:t.name}));if(!choices.some(t=>t.id===o.traderId))choices.unshift({id:o.traderId,name:'Unavailable trader ('+o.traderId+')'});
    let loyalty,limit,hint;field(fields,'Trader',o.traderId,v=>{o.traderId=v;const max=Math.min(4,traders.find(t=>t.id===v)?.loyaltyLevels||1);o.loyaltyLevel=Math.min(o.loyaltyLevel,max);loyalty.max=max;loyalty.value=o.loyaltyLevel;if(v==='579dc571d53a0658a154fbec'){o.loyaltyLevel=1;loyalty.value=1;o.buyLimit=0;limit.value=0;}hint.hidden=v!=='579dc571d53a0658a154fbec';limit.readOnly=loyalty.readOnly=!hint.hidden;},{choices});
    loyalty=field(fields,'Loyalty level',o.loyaltyLevel,v=>o.loyaltyLevel=v,{max:Math.min(4,traders.find(t=>t.id===o.traderId)?.loyaltyLevels||1)});
    field(fields,'Currency',o.currency,v=>o.currency=v,{choices:['RUB','USD','EUR'].map(id=>({id,name:id}))});field(fields,'Purchase price',o.price,v=>o.price=v,{step:'any'});field(fields,'Available stock',o.stock,v=>o.stock=v,{max:1e6});limit=field(fields,'Limit per player / restock',o.buyLimit,v=>o.buyLimit=v,{min:0,max:1e6});hint=el('p','editor-hint','Fence uses LL1 fixed stock. His native buying path does not support per-player limits, so the limit stays at 0.');hint.hidden=o.traderId!=='579dc571d53a0658a154fbec';limit.readOnly=loyalty.readOnly=!hint.hidden;row.append(hint);offers.append(row);
  });}
  add.addEventListener('click',()=>{if(!traders.length||settings.offers.length>=100)return;const id=[...crypto.getRandomValues(new Uint8Array(12))].map(v=>v.toString(16).padStart(2,'0')).join('');settings.offers.push({id,traderId:traders[0].id,currency:'RUB',price:Math.max(1,draft.price),loyaltyLevel:1,stock:100,buyLimit:0});commit();render();});
  const buyers=section('Who buys this item from you','Choose where the player can sell this custom item. This is separate from offering the item for sale in a trader’s shop. The original item keeps its normal rules.');
  buyers.classList.add('item-buyers-card');
  checkbox(buyers,'Only selected traders may buy this item',Array.isArray(settings.playerSellTraderIds),enabled=>{settings.playerSellTraderIds=enabled?(settings.playerSellTraderIds||[]):null;buyerAvailability();},'economy-custom-buyers');
  const buyerList=el('div','economy-buyer-list');buyers.append(buyerList);
  const buyerHint=el('p','editor-hint');buyers.append(buyerHint);
  const knownIds=new Set(traders.map(t=>t.id));
  const buyerChoices=[...traders.map(t=>({id:t.id,name:t.name})),...(settings.playerSellTraderIds||[]).filter(id=>!knownIds.has(id)).map(id=>({id,name:`Unavailable trader (${id})`}))];
  for(const trader of buyerChoices)checkbox(buyerList,trader.name,settings.playerSellTraderIds?.includes(trader.id)||false,checked=>{
    const selected=new Set(settings.playerSellTraderIds||[]);
    if(checked)selected.add(trader.id);else selected.delete(trader.id);
    settings.playerSellTraderIds=[...selected];buyerAvailability();
  },`economy-buyer-${trader.id}`);
  function buyerAvailability(){
    const enabled=Array.isArray(settings.playerSellTraderIds);
    buyerList.hidden=!enabled;
    buyerHint.textContent=enabled?(settings.playerSellTraderIds.length?'Only checked traders will buy this item. Their normal prices and item-condition rules still apply.':'Select at least one trader before saving.'):'The game’s default trader buying rules apply to this item.';
  }
  const related=content.traders.flatMap(t=>(t.offers||[]).filter(o=>o.itemId===draft.id).map(o=>({trader:t,offer:o})));
  if(related.length){const legacy=section('Offers managed in Trader Workshop','These existing offers are preserved independently of this switch. Edit or remove them in Trader Workshop.');const list=el('ul','economy-existing-offers');for(const r of related)list.append(el('li','',`${r.trader.nickname||r.trader.name} / LL ${r.offer.loyaltyLevel} / ${r.offer.price.toLocaleString()} ${r.trader.currency} / stock ${r.offer.stock}`));legacy.append(list);}
  const sync=el('p','editor-hint item-economy-sync','Save to server, then restart the SPT server to register these settings. Installed mod traders appear after a companion catalog sync.');distribution.append(sync);render();availability();buyerAvailability();return()=>{};
 };
})();
