const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{execFile}=require('node:child_process');const {loadCatalog}=require('./catalog.cjs'),{gameRoot}=require('./model-preview.cjs'),{supportsItemRecolor}=require('./bundle-imports.cjs');
function createAppearanceService(settings,bundleImports,cacheRoot,helper){
 async function run(request){await fs.mkdir(cacheRoot,{recursive:true});const id=randomUUID(),input=path.join(cacheRoot,id+'.request.json'),output=path.join(cacheRoot,id+'.output.json');await fs.writeFile(input,JSON.stringify(request));try{await new Promise((resolve,reject)=>execFile(helper,[input,output,'--appearance'],{windowsHide:true,timeout:180000,maxBuffer:1024*1024},(error,stdout)=>{if(!error)return resolve();let message;try{message=JSON.parse(stdout.trim().split('\n').at(-1)).message;}catch{}reject(Error(message||'The appearance files could not be processed.'));}));return JSON.parse(await fs.readFile(output,'utf8'));}finally{await fs.rm(input,{force:true});await fs.rm(output,{force:true});}}
 async function context(itemId){const saved=await settings.load(),catalog=await loadCatalog(saved.directory);if(!catalog.items.has(itemId))throw Error('Choose an installed source item.');return{catalog,modPath:path.join(catalog.installation.modsPath,'SPT-Generation')};}
 async function source(itemId,asset){const ctx=await context(itemId);if(asset)return{ctx,source:await bundleImports.source(ctx,asset)};const rootKey=ctx.catalog.items.get(itemId).properties.Prefab?.path;if(!rootKey)throw Error('This item has no model.');return{ctx,source:await require('./mod-content.cjs').bundleSource(ctx.catalog.installation,rootKey)};}
 async function preview(itemId,asset){const data=await source(itemId,asset),result=await run({action:'preview',source:data.source});return{ok:true,...result,recolorSupported:supportsItemRecolor(data.ctx.catalog,itemId)};}
 async function raidPreview(itemId,asset){const data=await source(itemId,asset),result=await run({action:'raid-preview',source:data.source});return{ok:true,...result};}
 async function exportProject(itemId,asset,itemIdentity,itemName,textureKind,projectId){
  if(!/^[a-f0-9]{24}$/.test(itemIdentity))throw Error('Invalid cloned item identity.');
  if(!['diffuse','gloss'].includes(textureKind))throw Error('Choose either diffuse or gloss textures.');
  let data=await source(itemId,asset);
  if(!supportsItemRecolor(data.ctx.catalog,itemId))throw Error('Recolors currently support static loot items, storage cases and backpacks.');
  const id=projectId||randomUUID();let existing=null,folder;
  if(projectId){
   existing=await receipt(projectId);
   if(existing.itemId!==itemId||existing.itemIdentity!==itemIdentity||(existing.baseAsset||null)!==(asset?.sha256||null))throw Error('This texture project belongs to another item or model.');
   folder=existing.folder;data={ctx:data.ctx,source:existing.source};
  }else{
   const root=await authoringFolder(data.ctx,data.ctx.catalog.items.get(itemId),itemName);
   folder=path.join(root,'Projects',id);
   await fs.mkdir(folder,{recursive:true});
  }
  let result;
  try{result=await run({action:'export',source:data.source,project:folder,itemId:itemIdentity,textureKind});}
  catch(error){if(!projectId)await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});throw error;}
  const prior=existing?.textures||[],key=record=>`${record.kind}:${record.asset}:${record.pathId}`;
  const textures=[...prior.filter(record=>record.kind!==textureKind),...result.textures].filter((record,index,all)=>all.findIndex(other=>key(other)===key(record))===index);
  const record={id,itemId,itemIdentity,folder,baseAsset:asset?.sha256||null,source:result.source,textures};
  await fs.writeFile(path.join(cacheRoot,'project-'+id+'.json'),JSON.stringify(record));
  return{ok:true,projectId:id,folder,textureCount:textures.length,diffuseCount:textures.filter(record=>record.kind==='diffuse').length,glossCount:textures.filter(record=>record.kind==='gloss').length};
 }
 async function exportGameAsset(itemId,asset,itemName){let data,sourceKind='original';try{data=await source(itemId,null);}catch(error){if(!asset)throw error;data=await source(itemId,asset);sourceKind='applied';}const itemFolder=await authoringFolder(data.ctx,data.ctx.catalog.items.get(itemId),itemName);const folder=path.join(itemFolder,'GameModel','Exported-'+randomUUID().slice(0,8)),bundles=path.join(folder,'Bundles');await fs.mkdir(bundles,{recursive:true});const files=[];for(const entry of data.source.files){const relative=entry.key.replaceAll('/',path.sep);if(!entry.key||entry.key.includes('..')||path.isAbsolute(relative))throw Error('The game asset has an unsafe bundle key.');const target=path.resolve(bundles,relative);if(!target.startsWith(path.resolve(bundles)+path.sep))throw Error('The asset export would leave its selected folder.');const stat=await fs.lstat(entry.file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>512*1024*1024)throw Error('A required game asset is not a regular supported bundle.');await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(entry.file,target);files.push({key:entry.key,dependencyKeys:entry.dependencyKeys||[],bytes:stat.size});}const manifest={schemaVersion:1,kind:sourceKind==='original'?'original-game-asset':'applied-game-asset',sourceItemId:itemId,rootBundle:data.source.rootKey,files,notice:`Read-only export of ${sourceKind==='original'?'the original game':'the current applied'} asset bundles. Do not import these files directly as a custom bundle; build a uniquely named SDK bundle first.`};await fs.writeFile(path.join(folder,'asset-manifest.json'),JSON.stringify(manifest,null,2)+'\n');return{ok:true,folder,rootBundle:data.source.rootKey,fileCount:files.length,sourceKind};}
 async function exportBlenderAsset(itemId,asset,itemName){
  const exported=await exportGameAsset(itemId,asset,itemName);
  const hasOriginal=exported.sourceKind==='original',folder=exported.folder;
  // Preserve the exported game files even if one of the GLB conversions fails.
  const archived=await source(itemId,hasOriginal?null:asset);
  const rootFile=archived.source.files.find(entry=>entry.key===archived.source.rootKey);
  if(!rootFile)throw Error('The archived model bundle could not be located.');
  const bundlePath=path.join(folder,hasOriginal?'Original.bundle':'Current.bundle');
  await fs.copyFile(rootFile.file,bundlePath);
  const modelPath=path.join(folder,'Open in Blender.glb');
  const originalModelPath=path.join(folder,'Original DONT_MODIFY.glb');
  let original=null,blender=null,blenderError=null,originalError=null;
  async function writeModel(spec,destination){
   try{return await run({action:'blender-export',source:spec,destination});}
   catch(error){await fs.unlink(destination).catch(()=>{});throw error;}
  }
  if(hasOriginal){
   try{original=await writeModel(archived.source,originalModelPath);}
   catch(error){originalError=error.message;}
  }else originalError='The original game model bundle is unavailable.';
  try{
   if(!asset){
    if(!original)throw Error(originalError||'The original game model could not be exported.');
    await fs.copyFile(originalModelPath,modelPath);
    blender=original;
   }else{
    // The helper writes maps and secondary variants beside its output.
    // Keep the replacement's extras separate so they never overwrite the originals.
    const current=hasOriginal?await source(itemId,asset):archived;
    const extras=path.join(folder,'Current model assets');await fs.mkdir(extras,{recursive:true});
    const staged=path.join(extras,'Open in Blender.glb');
    blender=await writeModel(current.source,staged);
    await fs.rename(staged,modelPath);
   }
  }catch(error){blender=null;blenderError=error.message;}
  await fs.writeFile(path.join(folder,'START HERE.txt'),[
   'Open in Blender.glb - the working copy. Use Blender > File > Import > glTF 2.0. This is the current replacement or recolor if selected, otherwise the original model.',
   'Original DONT_MODIFY.glb - the original game model. Keep this copy untouched as your reference.',
   'Wearable item.glb / Loot item.glb - some original game assets have a second variant beside the original GLB. Do not overlay both variants.',
   'Original maps/ - diffuse, gloss and normal PNGs from the original model where available.',
   'Current model assets/ - maps and any secondary GLB from the custom model, when available.',
   'Original.bundle and Bundles/ - the original game asset and its dependency tree. If the original is unavailable, Current.bundle and Bundles/ hold the current bundle and its dependencies instead.',
   'asset-manifest.json - archive bundle keys and dependencies.',
   '',
   'The GLB is an editable representation, not a lossless Unity prefab. Game shaders, scripts, colliders, rigging and references are not exported.',
   'Blender cannot save an EFT .bundle. For geometry changes, import the edited model into the compatible EFT Unity SDK and build a new bundle there.',
   'For color or gloss changes only, use Export diffuse/gloss texture and Import texture edits in the app.',
   blenderError?'Working GLB unavailable: '+blenderError:'',
   originalError?'Original GLB unavailable: '+originalError:'',
  ].join('\n'),'utf8');
  return{...exported,bundlePath,modelPath:blender?modelPath:null,originalModelPath:original?originalModelPath:null,workingSource:asset?'current':'original',meshCount:blender?.meshCount||0,textureCount:blender?.textureCount||0,originalMapCount:original?.originalMaps?.length||0,primaryVariant:blender?.primaryVariant||null,variants:blender?.variants||{},blenderError,originalError};
 }

 async function receipt(id){if(!/^[a-f0-9-]{36}$/.test(id||''))throw Error('Export a texture project first.');return JSON.parse(await fs.readFile(path.join(cacheRoot,'project-'+id+'.json'),'utf8'));}
 async function projectUsable(record){
  if(!record?.folder||!Array.isArray(record.source?.files)||!record.source.files.length||!Array.isArray(record.textures))return false;
  try{
   const folder=await fs.lstat(record.folder);if(!folder.isDirectory()||folder.isSymbolicLink())return false;
   for(const file of record.source.files){if(typeof file.file!=='string')return false;const relative=path.relative(record.folder,file.file);if(relative.startsWith('..')||path.isAbsolute(relative))return false;const info=await fs.lstat(file.file);if(!info.isFile()||info.isSymbolicLink())return false;}
   for(const texture of record.textures)for(const kind of ['Original','Edit']){
    if(!['diffuse','gloss'].includes(texture.kind)||typeof texture.name!=='string'||path.basename(texture.name)!==texture.name)return false;
    const file=path.join(record.folder,'Textures',texture.kind,kind,texture.name);
    const info=await fs.lstat(file);if(!info.isFile()||info.isSymbolicLink())return false;
   }
   return true;
  }catch(error){if(error.code==='ENOENT')return false;throw error;}
 }
 async function project(id){const r=await receipt(id);if(!await projectUsable(r))return{ok:false,code:'stale-project',message:'This texture project is incomplete. Export a texture to start a fresh project; existing files are kept.'};return{ok:true,projectId:id,folder:r.folder,textureCount:r.textures.length,baseAsset:r.baseAsset||null,itemIdentity:r.itemIdentity,sourceId:r.itemId};}
 async function apply(projectId,itemId,itemIdentity,asset){const r=await receipt(projectId);if(r.itemId!==itemId||r.itemIdentity!==itemIdentity)throw Error('This project belongs to another item.');if((asset?.sha256||null)!==r.baseAsset&&asset?.projectId!==projectId)throw Error('The applied model changed since export. Export a new project for the current model.');
  if((await fs.lstat(r.folder)).isSymbolicLink())throw Error('Use the original project folder, not a linked replacement.');try{const build=await fs.lstat(path.join(r.folder,'Build'));if(build.isSymbolicLink()||!build.isDirectory())throw Error('The Build folder must be a regular project folder.');}catch(error){if(error.code!=='ENOENT')throw error;}
  for(const file of r.source.files)await safeFile(r.folder,file.file);for(const record of r.textures){if(!['diffuse','gloss'].includes(record.kind)||path.basename(record.name)!==record.name)throw Error('Invalid texture record.');await safeFile(r.folder,path.join(r.folder,'Textures',record.kind,'Edit',record.name));await safeFile(r.folder,path.join(r.folder,'Textures',record.kind,'Original',record.name));}
  const built=await run({action:'recolor',source:r.source,project:r.folder,textures:r.textures,buildId:randomUUID().replaceAll('-',''),itemId:itemIdentity});const info=await bundleImports.stageGroup(built.source,built.preview);if(!built.structureVerified)throw Error('The recolor structure check did not complete.');const ctx=await context(itemId);Object.assign(info.asset,{projectId,kind:'recolor',sourceId:itemId,sourceBundle:ctx.catalog.items.get(itemId).properties.Prefab.path});await bundleImports.markRecolor(info.asset,{sha256:info.asset.sha256,sourceId:itemId,sourceBundle:info.asset.sourceBundle,structureHash:built.structureHash});return{...info,changedTextures:built.changedTextures,folder:r.folder};}
 async function authoringFolder(ctx,item,itemName){let manifest;try{manifest=JSON.parse(await fs.readFile(path.join(ctx.modPath,'loader-manifest.json'),'utf8'));}catch{throw Error('Install the SPT Generation server companion before exporting item assets.');}if(manifest.modGuid!=='com.sptgeneration.server')throw Error('The SPT-Generation mod folder is not owned by this tool.');const folder=path.join(ctx.modPath,'CustomItems',assetCategory(item),safeName(itemName||item.name||'Custom item'));await fs.mkdir(folder,{recursive:true});return folder;}
 function safeName(value){const name=String(value).normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'');if(!name||name==='.'||name==='..')throw Error('Give the custom item a valid name before exporting textures.');return name.slice(0,96);}
 function assetCategory(item){const names={backpacks:'Backpacks',rigs:'Tactical Rigs',armor:'Armor',headsets:'Headsets',equipment:'Equipment',weapons:'Weapons',mods:'Weapon Mods',magazines:'Magazines',ammo:'Ammunition',medical:'Medical',food:'Food & Drinks',containers:'Containers',keys:'Keys',keycards:'Keycards',valuables:'Valuables',barter:'Barter Items',special:'Special Equipment'};return names[(item.browserCategories||[]).find(category=>names[category])]||'Miscellaneous';}
 async function safeFile(root,file){const relative=path.relative(root,file);if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('A project file points outside its project.');let current=root;for(const part of relative.split(path.sep)){current=path.join(current,part);if((await fs.lstat(current)).isSymbolicLink())throw Error('Use regular folders and files in appearance projects.');}const stat=await fs.stat(file);if(!stat.isFile()||stat.size>256*1024*1024)throw Error('An appearance project file is invalid.');}
 async function organizeProject(record,itemName,ctx){
  const itemFolder=await authoringFolder(ctx,ctx.catalog.items.get(record.itemId),itemName);
  const destination=path.join(itemFolder,'Projects',record.id);
  if(path.resolve(record.folder).toLowerCase()===path.resolve(destination).toLowerCase())return record;
  const original=JSON.parse(await fs.readFile(path.join(record.folder,'project.json'),'utf8'));
  if(original.itemId!==record.itemIdentity)throw Error('The saved texture project does not belong to this item.');
  await fs.mkdir(path.dirname(destination),{recursive:true});
  let exists=false;try{exists=(await fs.lstat(destination)).isDirectory();}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!exists){
   const stage=destination+'.tmp-'+randomUUID();
   try{
    const allowed=new Set(['project.json','Textures','Build','Original','Edit','GameModel']);
    await fs.cp(record.folder,stage,{recursive:true,force:false,errorOnExist:true,filter:async file=>{
     const relative=path.relative(record.folder,file);if(relative){const top=relative.split(path.sep)[0];if(!allowed.has(top))return false;}
     const info=await fs.lstat(file);if(info.isSymbolicLink()||(!info.isFile()&&!info.isDirectory()))throw Error('A texture project contains an unsupported link or file.');return true;
    }});
    await fs.rename(stage,destination);
   }finally{await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});}
  }else{const existing=JSON.parse(await fs.readFile(path.join(destination,'project.json'),'utf8'));if(existing.itemId!==record.itemIdentity)throw Error('An organized project folder belongs to another item.');}
  const source={...record.source,files:(record.source?.files||[]).map(entry=>{
   const relative=path.relative(record.folder,entry.file);
   if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('A texture project source is outside its project folder.');
   return{...entry,file:path.join(destination,relative)};
  })};
  const updated={...record,folder:destination,source};
  await fs.writeFile(path.join(cacheRoot,'project-'+record.id+'.json'),JSON.stringify(updated));
  return updated;
 }
 async function exportProjectManaged(itemId,asset,itemIdentity,itemName,textureKind,projectId){
  if(projectId){
   let record;try{record=await receipt(projectId);}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
   if(!record||record.itemId!==itemId||record.itemIdentity!==itemIdentity||(record.baseAsset||null)!==(asset?.sha256||null)||!await projectUsable(record))projectId=null;
   else{
    const ctx=await context(itemId),root=path.join(ctx.modPath,'CustomItems'),relative=path.relative(root,record.folder);
    if(relative.startsWith('..')||path.isAbsolute(relative)){
     try{await organizeProject(record,itemName,ctx);}catch(error){if(error.code==='ENOENT')projectId=null;else throw error;}
    }
   }
  }
  const result=await exportProject(itemId,asset,itemIdentity,itemName,textureKind,projectId);
  return{...result,baseAsset:asset?.sha256||null,itemIdentity,sourceId:itemId};
 }
 async function organizeExisting(){
  const saved=await settings.load(),catalog=await loadCatalog(saved.directory),ctx={catalog,modPath:path.join(catalog.installation.modsPath,'SPT-Generation')};
  const doc=JSON.parse(await fs.readFile(path.join(ctx.modPath,'content','generations.json'),'utf8'));
  const items=new Map((doc.items||[]).map(item=>[item.id,item]));let projects=0,folders=0;const skipped=[];
  for(const item of items.values()){
   const root=await authoringFolder(ctx,catalog.items.get(item.cloneFrom),item.name);
   for(const folder of ['Textures','GameModel','Build'])await fs.mkdir(path.join(root,folder),{recursive:true});
   const info={id:item.id,name:item.name,cloneFrom:item.cloneFrom,revision:item.revision};
   await fs.writeFile(path.join(root,'item-info.json'),JSON.stringify(info,null,2)+'\n');folders++;
  }
  await fs.mkdir(cacheRoot,{recursive:true});
  for(const name of await fs.readdir(cacheRoot)){
   if(!/^project-[a-f0-9-]{36}\.json$/.test(name))continue;
   const record=JSON.parse(await fs.readFile(path.join(cacheRoot,name),'utf8'));
   const item=items.get(record.itemIdentity);
   if(!item||item.cloneFrom!==record.itemId)continue;
   try{await organizeProject(record,item.name,ctx);projects++;}catch(error){skipped.push(`${item.name}: ${error.message}`);}
  }
  return{ok:true,folders,projects,skipped,root:path.join(ctx.modPath,'CustomItems')};
 }
 return{preview,raidPreview,exportProject:exportProjectManaged,exportGameAsset,exportBlenderAsset,apply,project,organizeExisting};
}
module.exports={createAppearanceService};
