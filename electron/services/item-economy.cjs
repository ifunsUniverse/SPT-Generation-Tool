const CURRENCIES=new Set(['RUB','USD','EUR']);
function validateEconomy(d,catalog,doc,claim){
 const e=d.economy;if(e===undefined||e===null)return;
 const fail=message=>{throw Error(message);};
 const integer=(v,min,max,label)=>{if(!Number.isInteger(v)||v<min||v>max)fail(label+' is out of range.');};
 const price=(v,label)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<1||v>1e10)fail(label+' must be between 1 and 10000000000.');};
 if(typeof e!=='object'||Array.isArray(e)||typeof e.fleaAllowed!=='boolean'||typeof e.traderEnabled!=='boolean')fail('Invalid item economy settings.');
 price(e.referencePrice,'Reference flea value');
 if(e.playerSellTraderIds!==undefined&&e.playerSellTraderIds!==null){
  if(!Array.isArray(e.playerSellTraderIds)||e.playerSellTraderIds.length<1||e.playerSellTraderIds.length>100)fail('Choose at least one trader who buys this item.');
  const seen=new Set();
  for(const id of e.playerSellTraderIds){
   if(typeof id!=='string'||seen.has(id)||!(catalog.traders.has(id)||doc.traders.some(t=>t.id===id)))fail('Choose unique registered traders who can buy this item.');
   seen.add(id);
  }
 }
 if(!Array.isArray(e.offers)||e.offers.length>100)fail('An item can have up to 100 trader offers.');
 for(const o of e.offers){
  if(!o||typeof o!=='object')fail('Invalid item trader offer.');claim(o.id);
  const native=catalog.traders.get(o.traderId),custom=doc.traders.find(t=>t.id===o.traderId),base=native||catalog.traders.get(custom?.cloneFrom);
  if(!base)fail('Choose a registered trader for this item.');
  if(!CURRENCIES.has(o.currency))fail('Choose RUB, USD, or EUR for this offer.');price(o.price,'Trader purchase price');
  if(o.traderId==='579dc571d53a0658a154fbec'&&(o.buyLimit!==0||o.loyaltyLevel!==1))fail('Fence uses LL1 stock and does not support per-player purchase limits.');
  integer(o.loyaltyLevel,1,Math.min(4,base.loyaltyLevels?.length||1),'Loyalty level');integer(o.stock,1,1000000,'Available stock');integer(o.buyLimit,0,1000000,'Purchase limit');
 }
}
module.exports={validateEconomy};
