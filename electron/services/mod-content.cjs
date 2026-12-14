const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
async function rows(root){const out=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){if(e.isSymbolicLink())continue;const file=path.join(dir,e.name);if(e.isDirectory())await walk(file);else if(/\.(dll|jsonc?)$/i.test(e.name)){const s=await fs.stat(file);out.push(`${path.relative(root,file).replaceAll('\\','/')}\t${s.size}\t${Math.floor(s.mtimeMs)}\n`);}}}for(const e of await fs.readdir(root,{withFileTypes:true}))if(e.isDirectory()&&e.name!=='SPT-Generation')await walk(path.join(root,e.name));return out.sort();}
async function fingerprint(root){return createHash('sha256').update((await rows(root)).join('')).digest('hex');}
async function detect(installation){const folders=await fs.readdir(installation.modsPath);let plugins=[];try{async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){if(e.isSymbolicLink())continue;if(e.isDirectory())await walk(path.join(dir,e.name));else if(e.name.endsWith('.dll'))plugins.push(e.name);}}await walk(path.join(installation.rootPath,'BepInEx/plugins'));}catch{}
 return{backport:folders.includes('WTT-ContentBackport'),commonLib:folders.includes('WTT-ServerCommonLib'),clientBackport:plugins.includes('WTT-ContentBackportClient.dll'),clientCommonLib:plugins.includes('WTT-ClientCommonLib.dll')};}
async function snapshot(installation){
 const detected=await detect(installation);let data=null,synced=false;
 try{
  const value=JSON.parse(await fs.readFile(path.join(installation.modsPath,'SPT-Generation/catalog-snapshot.json'),'utf8'));
  if(value.schemaVersion===1&&value.templates&&value.handbook){
   data=value;
   synced=value.fingerprint===await fingerprint(installation.modsPath);
  }
 }catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
 // A mod may write runtime JSON after the server captured the catalog. Keep the
 // last server catalog usable so existing saved references remain editable.
 return{data,status:{...detected,synced,snapshotAvailable:!!data}};
}
async function bundleFiles(installation){const files=new Map();for(const dir of await fs.readdir(installation.modsPath,{withFileTypes:true})){if(!dir.isDirectory())continue;const root=path.join(installation.modsPath,dir.name);let manifest;try{manifest=JSON.parse(await fs.readFile(path.join(root,'bundles.json'),'utf8'));}catch{continue;}for(const e of manifest.manifest||[]){if(typeof e.key!=='string'||e.key.includes('..')||path.isAbsolute(e.key))continue;const file=path.resolve(root,'bundles',e.key);if(!file.startsWith(path.resolve(root,'bundles')+path.sep))continue;try{await fs.access(file);files.set(e.key,{key:e.key,file,dependencyKeys:e.dependencyKeys||[]});}catch{}}}return files;}
async function closure(catalog,rootKeys,nativeManifest){const installed=await bundleFiles(catalog.installation),result=[],seen=new Set();async function add(key){if(seen.has(key)||nativeManifest[key])return;seen.add(key);const entry=installed.get(key);if(!entry)throw Error('An installed mod bundle is missing: '+key);for(const dep of entry.dependencyKeys)await add(dep);result.push(entry);}for(const key of rootKeys)await add(key);return result;}
async function bundleSource(installation,rootKey){let root;for(const candidate of [installation.serverPath,installation.rootPath]){const folder=path.join(candidate,'EscapeFromTarkov_Data/StreamingAssets/Windows');try{await fs.access(path.join(folder,'Windows.json'));root=folder;break;}catch{}}if(!root)throw Error('Game assets are missing.');const native=JSON.parse(await fs.readFile(path.join(root,'Windows.json'),'utf8')),mods=await bundleFiles(installation),seen=new Set(),files=[];async function add(key){if(seen.has(key)||['shaders','cubemaps','defaultmaterial'].includes(key))return;seen.add(key);let entry;if(native[key]){const file=path.resolve(root,key);if(!file.startsWith(path.resolve(root)+path.sep))throw Error('Invalid bundle path.');entry={key,file,dependencyKeys:native[key].Dependencies||[]};}else entry=mods.get(key);if(!entry)throw Error('A model dependency is missing: '+key);for(const dep of entry.dependencyKeys)await add(dep);files.push(entry);}await add(rootKey);return{rootKey,files};}
module.exports={snapshot,fingerprint,bundleFiles,closure,detect,bundleSource};
