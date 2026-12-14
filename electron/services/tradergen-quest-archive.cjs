const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { ID } = require('./content-validation.cjs');
const { packJson } = require('./tradergen-import.cjs');

function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }

async function readTraderGenQuests(file, traderId) {
  if (typeof traderId !== 'string' || !ID.test(traderId)) throw new Error('Select a saved trader first.');
  if (typeof file !== 'string' || !path.isAbsolute(file) || path.basename(file).toLowerCase() !== 'quests.json') throw new Error('Choose the TraderGen pack’s quests.json file.');
  const dir = await fs.realpath(path.dirname(file));
  const source = await packJson(dir, path.basename(file));
  const quests = Array.isArray(source) ? source : source?.storyQuests;
  if (!Array.isArray(quests) || !quests.length || quests.length > 1000) throw new Error('This file doesn’t contain a supported TraderGen story quest list.');
  const header = await packJson(dir, 'trader.json', true);
  if (header && header.id !== traderId) throw new Error('This quest file belongs to a different trader. Select that trader before importing.');
  const ids = new Set();
  for (const quest of quests) {
    if (!object(quest) || typeof quest.id !== 'string' || !ID.test(quest.id) || ids.has(quest.id) ||
        typeof quest.name !== 'string' || !quest.name.trim() || quest.name.length > 300 ||
        !Array.isArray(quest.objectives) || !quest.objectives.every(object)) {
      throw new Error('The source has an invalid or duplicate story quest. No quests were imported.');
    }
    if (quest.traderId !== traderId && !(quest.traderId == null && header?.id === traderId)) {
      throw new Error('One or more quests belong to a different trader. No quests were imported.');
    }
    ids.add(quest.id);
  }
  return source;
}
function createTraderGenQuestArchive(root) {
  const keyFor = (install,traderId) => {
    if (typeof traderId !== 'string' || !ID.test(traderId)) throw new Error('Invalid trader ID.');
    const canonical = path.resolve(install);
    const key = createHash('sha256').update(process.platform==='win32' ? canonical.toLowerCase() : canonical).digest('hex');
    return path.join(root,key,traderId);
  };
  const listFrom = source => Array.isArray(source) ? source : source.storyQuests;
  const rowsFor = archive => [...listFrom(archive.source).map(q => archive.edits?.[q.id] ?? q), ...Object.values(archive.created||{})];
  const version = archive => archive.importedAt + ':' + (archive.revision || 0);
  const summary = archive => {
    const rows=rowsFor(archive);
    return { quests:rows.map(q=>({id:q.id,name:q.name,objectiveCount:q.objectives.length,previous:typeof q.requirements?.previousQuest==='string'?q.requirements.previousQuest:'', delaySeconds:Number.isFinite(q.requirements?.previousQuestDelaySeconds)?q.requirements.previousQuestDelaySeconds:0})),
      importedAt:archive.importedAt, version:version(archive), positions:archive.positions||{}, zoneCount:Array.isArray(archive.source.zones)?archive.source.zones.length:0 };
  };
  const get = async (install,id) => {
    const folder = keyFor(install,id);
    try { return await packJson(folder,'archive.json',false,8 * 1024 * 1024); }
    catch(error){if(error.code==='ENOENT')return null;throw error;}
  };
  let pending = Promise.resolve();
  function exclusive(run) {
    const result = pending.then(run);
    pending = result.catch(()=>{});
    return result;
  }
  async function write(install,id,archive) {
    const folder=keyFor(install,id), json=JSON.stringify(archive);
    if(Buffer.byteLength(json)>8*1024*1024)throw new Error('This quest workspace is too large.');
    await fs.mkdir(folder,{recursive:true});
    const temp=path.join(folder,randomUUID()+'.tmp');
    try {
      await fs.writeFile(temp,json,{flag:'wx'});
      await fs.rename(temp,path.join(folder,'archive.json'));
    } finally { await fs.rm(temp,{force:true}).catch(()=>{}); }
  }
  return {
    layout(install,id,positions,expectedVersion) { return exclusive(async ()=>{
      const archive=await get(install,id);
      if(!archive || !object(positions))throw new Error('Invalid imported quest layout.');
      if(typeof expectedVersion!=='string'||!expectedVersion.startsWith(archive.importedAt+':'))throw new Error('The imported layout changed. Reopen the tree.');
      const ids=new Set(rowsFor(archive).map(q=>q.id)), entries=Object.entries(positions);
      if(entries.length>ids.size || entries.some(([key,p])=>!ids.has(key)||!Number.isFinite(p?.x)||!Number.isFinite(p?.y)||Math.abs(p.x)>100000||Math.abs(p.y)>100000))throw new Error('Invalid imported quest positions.');
      archive.positions={...archive.positions,...Object.fromEntries(entries.map(([key,p])=>[key,{x:p.x,y:p.y}]))};
      await write(install,id,archive);
      return {ok:true};
    }); },

    edit(install,id,input,knownIds=[],planned=null) { return exclusive(async ()=>{
      const archive=await get(install,id);
      if(!archive || !input || input.version!==version(archive))throw new Error('The imported quests changed. Reopen the quest before saving.');
      const rows=rowsFor(archive), saved=rows.find(q=>q.id===input.id);
      if(planned && (saved||!input.quest||planned.id!==input.id||rows.length>=1000))throw new Error('This draft cannot be added to the imported quests.');
      const before=saved||(planned?{id:planned.id,traderId:id}:null);
      if(!before)throw new Error('This imported quest no longer exists.');
      const quest=input.quest===undefined ? {...before,requirements:{...before.requirements,previousQuest:input.previous}} : input.quest;
      const prior=quest?.requirements?.previousQuest ?? '', oldPrior=before.requirements?.previousQuest ?? '';
      if(!object(quest)||quest.id!==before.id||quest.traderId!==before.traderId||
         typeof quest.name!=='string'||!quest.name.trim()||quest.name.length>300||
         !Array.isArray(quest.objectives)||quest.objectives.length>500||!quest.objectives.every(object)||
         (quest.requirements!=null&&!object(quest.requirements))||(quest.rewards!=null&&!object(quest.rewards))||
         typeof prior!=='string'||(prior&&!ID.test(prior))||Buffer.byteLength(JSON.stringify(quest))>512000)throw new Error('Invalid imported quest fields. Check the name, objectives, unlock rules and rewards.');
      if(prior!==oldPrior) {
        const byId=new Map(rows.map(q=>[q.id,q]));
        if(prior&&!byId.has(prior)&&!knownIds.includes(prior))throw new Error('That prerequisite is missing.');
        const seen=new Set([quest.id]);
        for(let next=prior;next;next=byId.get(next)?.requirements?.previousQuest){
          if(seen.has(next))throw new Error('That connection would create a cycle.');
          seen.add(next);
        }
        if(!prior){delete quest.requirements?.previousQuest;delete quest.requirements?.previousQuestDelaySeconds;}
      }
      if(planned || Object.hasOwn(archive.created||{},quest.id)){
        archive.created={...archive.created,[quest.id]:quest};
        if(planned)archive.positions={...archive.positions,[quest.id]:planned.point};
      }else archive.edits={...archive.edits,[quest.id]:quest};
      archive.revision=(archive.revision||0)+1;
      await write(install,id,archive);
      return {ok:true,...summary(archive)};
    }); },
    async migrationSource(install,id) {
      const archive=await get(install,id);
      if(!archive)throw new Error('Import a quests.json file first.');
      return {version:version(archive),quests:rowsFor(archive),zones:archive.source.zones||[],positions:archive.positions||{}};
    },
    async list(install,id) {
      const archive=await get(install,id);
      return { ok:true, ...(archive?summary(archive):{quests:[],zoneCount:0}) };
    },
    async detail(install,id,questId) {
      if(typeof questId!=='string'||!ID.test(questId))throw new Error('Invalid quest ID.');
      const archive=await get(install,id);
      const quest=archive && rowsFor(archive).find(row=>row.id===questId);
      if(!quest)throw new Error('This quest is not in your local import.');
      return {ok:true,quest,version:version(archive),quests:summary(archive).quests};
    },
    import(install,id,file) { return exclusive(async ()=>{
      const source=await readTraderGenQuests(file,id);
      const prior=await get(install,id);
      if(prior && JSON.stringify(prior.source)===JSON.stringify(source))return {ok:true,unchanged:true,...summary(prior)};
      const folder=keyFor(install,id);
      await fs.mkdir(folder,{recursive:true});
      const archive={schemaVersion:1,importedAt:new Date().toISOString(),source};
      if(prior)await fs.writeFile(path.join(folder,'archive-backup-'+randomUUID()+'.json'),JSON.stringify(prior),'utf8');
      const ids=new Set(listFrom(source).map(q=>q.id));
      archive.created={...prior?.created};
      if(Object.keys(archive.created).some(id=>ids.has(id)))throw new Error('A source quest conflicts with a locally authored quest ID.');
      for(const id of Object.keys(archive.created))ids.add(id);
      for(const key of ['edits','positions'])archive[key]=Object.fromEntries(Object.entries(prior?.[key]||{}).filter(([id])=>ids.has(id)));
      await write(install,id,archive);
      return {ok:true,...summary(archive)};
    }); }
  };
}

module.exports={createTraderGenQuestArchive,readTraderGenQuests};
