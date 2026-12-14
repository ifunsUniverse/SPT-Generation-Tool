const {createHash}=require('node:crypto');
const {KINDS,validateDocument}=require('./content-validation.cjs');
const object=v=>v && typeof v==='object' && !Array.isArray(v);
const present=v=>v!=null&&v!==false&&v!==''&&v!==0&&(!Array.isArray(v)||v.length>0);
const rowId=(id,kind,index)=>createHash('sha256').update('tradergen:'+id+':'+kind+':'+index).digest('hex').slice(0,24);
function buildQuestMigration(snapshot,traderId,document,catalog,options={}){
 const {storyIssues,storyZones}=require('./quest-story-rules.cjs');
 const definitions=[], rows=[], queued=[];
 const occupied=new Set(KINDS.flatMap(kind=>document[kind].map(d=>d.id)));
 const existing=new Set(document.quests.filter(q=>q.traderId===traderId&&q.migratedFromTraderGen===true).map(q=>q.id));
 const targetIds=new Set([...document.quests.map(q=>q.id),...Object.keys(catalog.quests)]);
 const only=(value,keys,label,notes)=>{
   if(value==null)return;
   if(!object(value)){notes.add('Invalid '+label+'.');return;}
   for(const [key,val] of Object.entries(value))if(!keys.includes(key)&&present(val))notes.add('Unsupported '+label+': '+key+'.');
 };
 for(const source of snapshot.quests){
   const row={id:source.id,name:source.name,state:'blocked',reasons:[]}; rows.push(row);
   if(existing.has(source.id)){row.state='migrated';continue;}
   const notes=new Set();
   if(occupied.has(source.id)||catalog.quests[source.id])notes.add('This quest ID is already in use.');
   only(source,['id','traderId','name','description','requirements','objectives','rewards','completionLogic','location'],'quest field',notes);
   if(source.completionLogic && source.completionLogic!=='all')notes.add('Alternative objective paths need runtime support.');
   if(source.location && source.location!=='any')notes.add('Quest-level map selection is not supported.');
   const requirements=source.requirements||{};
   only(requirements,['playerLevel','previousQuest'],'unlock rule',notes);
   const rewards=source.rewards||{};

   only(rewards,['xp','traderStanding','money','items'],'reward',notes);
   const money=rewards.money;
   only(money,['currency','amount'],'money rule',notes);
   if(money?.currency && money.currency!=='RUB')notes.add('Only Rouble rewards can migrate.');
   const rewardItems=(Array.isArray(rewards.items)?rewards.items:[]).map((item,i)=>{
     only(item,['itemTpl','count'],'item reward',notes);
     return {id:rowId(source.id,'reward',i),itemId:item?.itemTpl,count:item?.count};
   });
   if(rewards.items!=null&&!Array.isArray(rewards.items))notes.add('Invalid item rewards.');
   const objectives=source.objectives.map((objective,i)=>{
     const type=objective.type;
     if(!['handover_item','handover_fir_item'].includes(type)){
       notes.add('Unsupported objective: '+String(type||'unknown')+'.');return null;
     }
     only(objective,['type','itemTpl','count'],'handover rule',notes);
     return {id:rowId(source.id,'objective',i),type:'handover',itemId:objective.itemTpl,count:objective.count,foundInRaid:type==='handover_fir_item'};
   });
   if(!objectives.length)notes.add('Add at least one objective.');
   if(notes.size&&options.advanced){
     const story={...source,traderId,completionLogic:source.completionLogic||'all'};
     const zones=storyZones(story,snapshot.zones);
     row.reasons=storyIssues(story,zones,catalog,document,options);
     if(occupied.has(source.id)||catalog.quests[source.id])row.reasons.push('This quest ID is already in use.');
     if(row.reasons.length)continue;
     if(story.image)row.warnings=['Quest uses the default SPT icon until its original image is imported.'];
     queued.push({row,quest:{id:story.id,traderId,name:story.name,description:story.description??'',revision:1,minLevel:requirements.playerLevel??1,
       previousQuestId:requirements.previousQuest??'',objectives:[],rewardXp:0,rewardRoubles:0,rewardStanding:0,rewardItems:[],migratedFromTraderGen:true,traderGenStory:story,traderGenZones:zones}});
     continue;
   }
   if(notes.size){row.reasons=[...notes];continue;}
   queued.push({row,quest:{id:source.id,traderId,name:source.name,description:source.description??'',revision:1,
     minLevel:requirements.playerLevel??1, previousQuestId:requirements.previousQuest??'',objectives,
     rewardXp:rewards.xp??0,rewardRoubles:money?.amount??0,rewardStanding:rewards.traderStanding??0,rewardItems,migratedFromTraderGen:true}});
 }
 let progress=true;
 while(progress){
   progress=false;
   for(const entry of queued){
     if(entry.done || entry.quest.previousQuestId&&!targetIds.has(entry.quest.previousQuestId))continue;
     entry.done=true;progress=true;
     try{
       validateDocument({...document,quests:[...document.quests,...definitions,entry.quest]},catalog,{deferLootPools:true});
       definitions.push(entry.quest);targetIds.add(entry.quest.id);entry.row.state='ready';
     }catch(error){entry.row.reasons=[error.message];}
   }
 }
 const names=new Map(snapshot.quests.map(q=>[q.id,q.name]));
 for(const {done,row,quest} of queued)if(!done)row.reasons=['Prerequisite is not ready: '+(names.get(quest.previousQuestId)||quest.previousQuestId)+'.'];
 return {report:{rows,ready:definitions.length,version:snapshot.version,revision:document.revision},definitions};
}
module.exports={buildQuestMigration};
