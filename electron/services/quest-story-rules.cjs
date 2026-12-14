const {ID}=require('./content-validation.cjs');
const OBJECTIVES={
 handover_item:['itemTpl'],handover_fir_item:['itemTpl'],find_item:['itemTpl','handoverAfterFind','countInRaid'],
 leave_item_at_location:['itemTpl','zoneId','location','plantTime'],kill_enemy:['target','location','oneSessionOnly'],
 survive_location:['location','oneSessionOnly'],extract_location:['location','oneSessionOnly'],
 zone_visit:['zoneId','location'],zone_place_item:['zoneId','location','plantItemTpl']
};
const CURRENCIES=new Set(['5449016a4bdc2d6f028b456f','5696686a4bdc2da3298b456a','569668774bdc2da2298b4568']);
const ZONES={leave_item_at_location:'placeitem',zone_place_item:'placeitem',zone_visit:'visit'};
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
function storyIssues(q,zones,catalog,document,{wtt=true}={}) {
 const issues=new Set(), zoneMap=new Map();
 const add=s=>issues.add(s);
 const fields=(object,allowed,where)=>{
   if(object==null)return;
   if(!plain(object)){add('Invalid '+where+'.');return;}
   for(const [key,v] of Object.entries(object))if(!allowed.includes(key)&&v!=null&&v!==''&&v!==false&&v!==0&&(!Array.isArray(v)||v.length))add('Unsupported '+where+': '+key+'.');
 };
 if(!plain(q))return ['Invalid advanced quest record.'];
 const optionalText=(v,n)=>v==null||typeof v==='string'&&v.length<=n;

 fields(q,['id','traderId','name','description','startedMessage','successMessage','failureMessage','location','image','completionLogic','requirements','objectives','rewards','timedQuest'],'quest field');
 if(q.completionLogic&&q.completionLogic!=='all')add('Alternative objective paths are not supported.');
 if(q.timedQuest?.enabled||q.timedQuest&&!plain(q.timedQuest))add('Timed failure penalties are not supported.');
 for(const key of ['startedMessage','successMessage','failureMessage'])if(!optionalText(q[key],20000))add('Invalid quest dialogue.');
 const maps=new Set(['any','factory4','reserve',...[...catalog.locations.values()].flatMap(x=>[x.id,x.gameId]).filter(Boolean).map(x=>x.toLowerCase())]);
 const mapOk=v=>v==null||v===''||typeof v==='string'&&maps.has(v.toLowerCase());
 if(!mapOk(q.location))add('Quest map is not installed: '+q.location+'.');
 const rules=q.requirements||{};
 fields(rules,['playerLevel','previousQuest','previousQuestDelaySeconds'],'unlock rule');
 if(!integer(rules.playerLevel??1,1,79)||rules.previousQuest&&!ID.test(rules.previousQuest)||
   !integer(rules.previousQuestDelaySeconds??0,0,2592000)||rules.previousQuestDelaySeconds&&!rules.previousQuest)add('Invalid prerequisite, level, or unlock delay.');
 const templates=new Set([...Object.keys(catalog.templates),...document.items.map(x=>x.id)]);
 function item(id){if(typeof id!=='string'||!ID.test(id)||!templates.has(id))add('Missing item template: '+(id||'(no ID)')+'.');}
 function vector(v,keys,positive=false){return plain(v)&&keys.every(k=>typeof v[k]==='string'&&v[k].trim()&&Number.isFinite(Number(v[k]))&&Math.abs(Number(v[k]))<=100000&&(!positive||Number(v[k])>0));}
 for(const z of Array.isArray(zones)?zones:[]){
   if(!plain(z)||typeof z.zoneId!=='string'||!/^[A-Za-z0-9_. -]{1,120}$/.test(z.zoneId)||zoneMap.has(z.zoneId)||typeof z.zoneName!=='string'||z.zoneName.length>120||!mapOk(z.zoneLocation)||!z.zoneLocation||
      !['visit','placeitem'].includes(z.zoneType)||!vector(z.position,['x','y','z'])||!vector(z.rotation,['x','y','z','w'])||!vector(z.scale,['x','y','z'],true))add('Invalid or duplicate story zone: '+(z?.zoneId||'(no ID)')+'.');
   else zoneMap.set(z.zoneId,z);
 }
 if(!Array.isArray(q.objectives)||!q.objectives.length||q.objectives.length>50)add('Add between 1 and 50 objectives.');
 const objectives=Array.isArray(q.objectives)?q.objectives:[];
 const ids=new Map();
 for(const [i,o] of objectives.entries()){

   if(!plain(o)||typeof o.type!=='string'||!Object.hasOwn(OBJECTIVES,o.type)){add('Unsupported objective: '+(o?.type||'unknown')+'.');continue;}
   fields(o,['id','type','count','description','visibilityPrerequisites',...OBJECTIVES[o.type]],'objective rule');
   const maxCount=o.type.startsWith('handover')&&CURRENCIES.has(o.itemTpl)?100000000:1000000;
   if(!integer(o.count??1,1,maxCount))add('Invalid count for '+o.type+'.');
   if(!mapOk(o.location))add('Objective map is not installed: '+o.location+'.');
   if(!optionalText(o.description,20000))add('Invalid objective description.');
   const id=o.id??String(i);
   if(typeof id!=='string'||!id||id.length>120||ids.has(id))add('Duplicate or invalid objective ID.');
   else ids.set(id,o);
   if(Object.hasOwn(ZONES,o.type)){
     if(!wtt)add('Install WTT ServerCommonLib and ClientCommonLib for the named quest zones.');
     if(zoneMap.get(o.zoneId)?.zoneType!==ZONES[o.type])add('Missing or mismatched quest zone: '+(o.zoneId||'(no ID)')+'.');
   }
   if(OBJECTIVES[o.type].includes('itemTpl'))item(o.itemTpl);
   if(OBJECTIVES[o.type].includes('plantItemTpl'))item(o.plantItemTpl);
   if(o.plantTime!=null&&(typeof o.plantTime!=='number'||o.plantTime<0||o.plantTime>600))add('Invalid plant duration.');
   for(const key of ['oneSessionOnly','handoverAfterFind','countInRaid'])if(o[key]!=null&&typeof o[key]!=='boolean')add('Invalid '+key+' setting.');
 }
 const visited=new Set(), visiting=new Set();
 function checkVisibility(id){
   if(visiting.has(id)){add('Objective visibility dependencies form a cycle.');return;}
   if(visited.has(id))return;
   const current=ids.get(id);if(!current){add('Objective visibility dependency is missing: '+id+'.');return;}
   visiting.add(id);
   if(current.visibilityPrerequisites!=null&&!Array.isArray(current.visibilityPrerequisites))add('Invalid objective visibility rules.');
   else for(const previous of current.visibilityPrerequisites||[])checkVisibility(previous);
   visiting.delete(id);visited.add(id);
 }
 for(const id of ids.keys())checkVisibility(id);
 const rewards=q.rewards||{};
 fields(rewards,['xp','xpHidden','money','traderStanding','traderStandingHidden','items','initialEquipment','stashRows','stashRowsHidden','skills'],'reward');
 if(!integer(rewards.xp??0,0,10000000)||!integer(rewards.stashRows??0,0,100)||typeof (rewards.traderStanding??0)!=='number'||(rewards.traderStanding??0)<0||(rewards.traderStanding??0)>10)add('Invalid XP, stash expansion, or trader standing reward.');
 fields(rewards.money,['currency','amount','hidden'],'money reward');

 if(rewards.money&&(!integer(rewards.money.amount??0,0,1000000000)||!['RUB','USD','EUR'].includes(rewards.money.currency??'RUB')))add('Invalid money reward.');
 for(const kind of ['items','initialEquipment','skills']){
   const list=rewards[kind]||[];
   if(!Array.isArray(list)||list.length>50){add('Invalid '+kind+' rewards.');continue;}
   for(const row of list){
     if(!plain(row)){add('Invalid '+kind+' reward.');continue;}
     if(kind==='skills'){fields(row,['name','points','hidden'],'skill reward');if(typeof row.name!=='string'||!/^[A-Za-z0-9_]{1,50}$/.test(row.name)||!integer(row.points??100,1,1000000))add('Invalid skill reward.');}
     else {fields(row,['itemTpl','count','hidden'],'equipment reward');item(row.itemTpl);if(!integer(row.count??1,1,CURRENCIES.has(row.itemTpl)?100000000:1000000))add('Invalid item reward count.');}
   }
 }
 return [...issues];
}
function storyZones(q,zones){
 const keys=new Set((q.objectives||[]).filter(o=>Object.hasOwn(ZONES,o.type)).map(o=>o.zoneId));
 return (Array.isArray(zones)?zones:[]).filter(z=>keys.has(z?.zoneId));
}
module.exports={storyIssues,storyZones};
