const {test}=require('node:test'),assert=require('node:assert/strict');
const {contentFixture,BANDAGE,TRADER}=require('./content-fixtures.cjs');
const {validateEconomy}=require('../electron/services/item-economy.cjs');
function economy(){return{fleaAllowed:false,referencePrice:54321,traderEnabled:true,offers:[{id:'aaaaaaaaaaaaaaaaaaaaaa01',traderId:'54cb50c76803fa8b248b4571',currency:'RUB',price:12345,loyaltyLevel:2,stock:30,buyLimit:3},{id:'aaaaaaaaaaaaaaaaaaaaaa02',traderId:'54cb50c76803fa8b248b4571',currency:'USD',price:99,loyaltyLevel:1,stock:50,buyLimit:0}]};}
test('economy and multiple offers persist independently of handbook price; offers can be edited, removed and disabled',async()=>{
 const f=await contentFixture();await f.service.install();const d=(await f.service.draft('items')).definition;Object.assign(d,{cloneFrom:BANDAGE,name:'Economy bandage',shortName:'EB',description:'',price:1200,overrides:{},economy:economy()});let saved=await f.service.save({kind:'items',definition:d,expectedDocumentRevision:0});assert.equal(saved.definition.price,1200);assert.deepEqual(saved.definition.economy,economy());let data=await f.service.workspace();assert.deepEqual(data.document.items[0].economy,economy());assert.equal(data.catalog.items.find(i=>i.id===BANDAGE).price,1000);
 const edit=structuredClone(saved.definition);edit.economy.offers[0].price=42;edit.economy.offers.splice(1,1);edit.economy.traderEnabled=false;saved=await f.service.save({kind:'items',definition:edit,expectedDocumentRevision:1});assert.equal(saved.definition.economy.offers.length,1);assert.equal(saved.definition.economy.offers[0].price,42);assert.equal(saved.definition.economy.traderEnabled,false);
});
test('economy rejects invalid currency, trader, duplicate IDs, fractional limits, prices and loyalty levels',()=>{
 const catalog={traders:new Map([['54cb50c76803fa8b248b4571',{loyaltyLevels:[{},{},{},{}]}]])};
 for(const change of [{currency:'BTC'},{traderId:'missing'},{loyaltyLevel:5},{stock:0},{buyLimit:-1},{buyLimit:1.5},{price:Infinity},{price:0}]){const e=economy();Object.assign(e.offers[0],change);assert.throws(()=>validateEconomy({economy:e},catalog,{traders:[]},()=>{}));}
 for(const change of [{fleaAllowed:1},{traderEnabled:'yes'},{referencePrice:0}])assert.throws(()=>validateEconomy({economy:{...economy(),...change}},catalog,{traders:[]},()=>{}));
 assert.doesNotThrow(()=>validateEconomy({},catalog,{traders:[]},()=>{}));const e=economy();e.offers[0].traderId='custom';assert.doesNotThrow(()=>validateEconomy({economy:e},catalog,{traders:[{id:'custom',cloneFrom:'54cb50c76803fa8b248b4571'}]},()=>{}));
});
test('registered mod traders join native traders without a dependency and retain loyalty limits',async()=>{
 const fs=require('node:fs/promises'),path=require('node:path'),{contentFixture,write}=require('./content-fixtures.cjs'),{fingerprint}=require('../electron/services/mod-content.cjs'),{loadCatalog,publicCatalog}=require('../electron/services/catalog.cjs');const f=await contentFixture();await f.service.install();const handbook=JSON.parse(await fs.readFile(path.join(f.db,'templates/handbook.json'),'utf8'));await write(path.join(f.modPath,'catalog-snapshot.json'),{schemaVersion:1,fingerprint:await fingerprint(path.join(f.server,'user/mods')),templates:f.items,handbook,locale:{},itemPresets:{},customization:{},traders:[{_id:'cccccccccccccccccccccccc',nickname:'Registered mod trader',loyaltyLevels:[{},{},{}]}]});const c=await loadCatalog(f.installation,true);const trader=publicCatalog(c).traders.find(t=>t.id==='cccccccccccccccccccccccc');assert.equal(trader.name,'Registered mod trader');assert.equal(trader.loyaltyLevels,3);assert.ok(c.traders.size>=2);
});
test('Fence configuration accepts native fixed stock but rejects unenforced per-player limits',()=>{const id='579dc571d53a0658a154fbec',c={traders:new Map([[id,{loyaltyLevels:[{}]}]])},e=economy();e.offers=[{...e.offers[0],traderId:id,loyaltyLevel:1,buyLimit:0}];assert.doesNotThrow(()=>validateEconomy({economy:e},c,{traders:[]},()=>{}));e.offers[0].buyLimit=3;assert.throws(()=>validateEconomy({economy:e},c,{traders:[]},()=>{}),/Fence/);});
test('a custom item can restrict which registered traders buy it without changing older economy records',async()=>{
 const f=await contentFixture();await f.service.install();const d=(await f.service.draft('items')).definition;
 Object.assign(d,{cloneFrom:BANDAGE,name:'Restricted bandage',shortName:'RB',price:1200,overrides:{},economy:{...economy(),playerSellTraderIds:[TRADER]}});
 const saved=await f.service.save({kind:'items',definition:d,expectedDocumentRevision:0});
 assert.deepEqual(saved.definition.economy.playerSellTraderIds,[TRADER]);
 assert.deepEqual((await f.service.workspace()).document.items[0].economy.playerSellTraderIds,[TRADER]);
 const catalog={traders:new Map([[TRADER,{loyaltyLevels:[{},{},{},{}]}]])};const settings={...economy(),playerSellTraderIds:[TRADER]};
 for(const ids of [[],[TRADER,TRADER],['missing'],'invalid'])assert.throws(()=>validateEconomy({economy:{...settings,playerSellTraderIds:ids}},catalog,{traders:[]},()=>{}));
 assert.doesNotThrow(()=>validateEconomy({economy:{...settings,playerSellTraderIds:null}},catalog,{traders:[]},()=>{}));
});
