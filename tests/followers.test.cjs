const {test}=require('node:test'),assert=require('node:assert/strict');
const {contentFixture}=require('./content-fixtures.cjs');const {loadCatalog}=require('../electron/services/catalog.cjs');
const {createDraft,emptyDocument,validateDocument}=require('../electron/services/content-validation.cjs');
test('followers require a different existing leader and cannot create nested squads',async()=>{
const f=await contentFixture(),c=await loadCatalog(f.installation);c.bots.set('bear',structuredClone(c.bots.get('assault')));const d=emptyDocument();
const leader={...createDraft('bots',c),revision:1,name:'Leader',chance:100,behavior:null};const child={...createDraft('bots',c),revision:1,name:'Follower',baseRole:'bear',leaderId:leader.id,chance:100};d.bots=[leader,child];assert.doesNotThrow(()=>validateDocument(d,c));
child.baseRole='assault';assert.throws(()=>validateDocument(d,c),/base NPC/);child.baseRole='bear';
child.leaderId=child.id;assert.throws(()=>validateDocument(d,c),/existing leader/);child.leaderId=leader.id;
leader.leaderId=child.id;assert.throws(()=>validateDocument(d,c),/existing leader/);delete leader.leaderId;
child.voice='111111111111111111111111';assert.throws(()=>validateDocument(d,c),/installed NPC voice/);
});
test('followers are excluded from independent replacement chance totals',async()=>{
const f=await contentFixture(),c=await loadCatalog(f.installation);c.bots.set('bear',structuredClone(c.bots.get('assault')));const d=emptyDocument();
const leader={...createDraft('bots',c),revision:1,name:'Leader',chance:100};d.bots=[leader,{...createDraft('bots',c),revision:1,name:'Independent BEAR',baseRole:'bear',chance:100},...Array.from({length:8},(_,i)=>({...createDraft('bots',c),revision:1,name:'Follower '+i,baseRole:'bear',leaderId:leader.id,chance:100}))];assert.doesNotThrow(()=>validateDocument(d,c));d.bots.push({...createDraft('bots',c),revision:1,name:'Ninth follower',baseRole:'bear',leaderId:leader.id});assert.throws(()=>validateDocument(d,c),/eight followers/);
});

test('followers always use the current leader faction and never retain behavior overrides',async()=>{
 const f=await contentFixture(),c=await loadCatalog(f.installation);c.bots.set('bear',structuredClone(c.bots.get('assault')));const d=emptyDocument();
 const leader={...createDraft('bots',c),revision:1,name:'Leader',faction:'Blackwood',chance:100};
 const follower={...createDraft('bots',c),revision:1,name:'Follower',baseRole:'bear',leaderId:leader.id,faction:'Old label',behavior:{enabled:true,friendlyChance:0}};
 d.bots=[leader,follower];validateDocument(d,c);assert.equal(follower.faction,'Blackwood');assert.equal(Object.hasOwn(follower,'behavior'),false);
 leader.faction='Renamed faction';validateDocument(d,c);assert.equal(follower.faction,'Renamed faction');delete leader.faction;validateDocument(d,c);assert.equal(follower.faction,'');
});
