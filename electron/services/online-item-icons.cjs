const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const INDEX_URL='https://json.tarkov.dev/regular/items';
const MAX_IMAGE=2*1024*1024,MAX_INDEX=32*1024*1024;
function imageMime(bytes){
  if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'image/png';
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
  if(bytes.subarray(0,3).toString('hex')==='ffd8ff')return 'image/jpeg';
  return null;
}
function trustedImage(url,id){try{const u=new URL(url);return u.protocol==='https:'&&u.hostname==='assets.tarkov.dev'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&new RegExp(`^/${id}-(?:grid-image|base-image|icon|image)\\.(?:webp|png|jpg)$`).test(u.pathname);}catch{return false;}}
async function boundedBody(response,limit){
  if(!response.ok)throw Object.assign(new Error(`Item image service returned HTTP ${response.status}.`),{httpStatus:response.status});
  if(Number(response.headers.get('content-length'))>limit)throw new Error('Image service response is too large.');
  const reader=response.body.getReader(),parts=[];let length=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit)throw new Error('Image service response is too large.');parts.push(Buffer.from(value));}return Buffer.concat(parts,length);}
  finally{await reader.cancel().catch(()=>{});}
}
function createOnlineItemIcons(directory,options={}){
  const fetcher=options.fetch || fetch;
  let indexPromise,index,offlineUntil=0,active=0,writes=0;
  const pending=new Map(),failed=new Map(),queue=[];
  async function atomic(file,bytes){await fs.mkdir(directory,{recursive:true});const temp=`${file}.${randomUUID()}.tmp`;try{await fs.writeFile(temp,bytes,{flag:'wx'});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}}
  async function catalog(){
    if(index)return index;if(indexPromise)return indexPromise;
    indexPromise=(async()=>{
      let saved;try{saved=JSON.parse(await fs.readFile(path.join(directory,'index.json'),'utf8'));}catch{}
      if(saved?.schemaVersion===1&&saved.items&&Date.now()-saved.fetchedAt<7*86400000)return index=saved.items;
      if(Date.now()<offlineUntil)return saved?.items || {};
      try{
        const response=await fetcher(INDEX_URL,{redirect:'error',signal:AbortSignal.timeout(6000),headers:{Accept:'application/json'}});
        const json=JSON.parse((await boundedBody(response,MAX_INDEX)).toString('utf8')),items={};
        for(const item of Object.values(json.data?.items || {}))if(/^[a-f0-9]{24}$/.test(item.id)){
          const url=[item.gridImageLink,item.baseImageLink,item.iconLink].find(url=>trustedImage(url,item.id));if(url)items[item.id]=url;
        }
        if(!Object.keys(items).length)throw new Error('No item images were supplied.');
        await atomic(path.join(directory,'index.json'),JSON.stringify({schemaVersion:1,fetchedAt:Date.now(),items}));return index=items;
      }catch{offlineUntil=Date.now()+30000;return saved?.items ? index=saved.items : {};}
    })();try{return await indexPromise;}finally{indexPromise=null;}
  }
  function pump(){while(active<4&&queue.length){const job=queue.shift();active++;job().finally(()=>{active--;pump();});}}
  async function prune(){
    const files=(await fs.readdir(directory)).filter(n=>/^[a-f0-9]{24}\.img$/.test(n));
    const entries=await Promise.all(files.map(async name=>({name,...await fs.stat(path.join(directory,name))})));
    entries.sort((a,b)=>a.mtimeMs-b.mtimeMs);let bytes=entries.reduce((n,f)=>n+f.size,0),count=entries.length;
    for(const file of entries){if(bytes<=256*1024*1024&&count<=5000)break;await fs.rm(path.join(directory,file.name),{force:true});bytes-=file.size;count--;}
  }
  async function get(id){
    if(!/^[a-f0-9]{24}$/.test(id))throw new Error('Invalid item image ID.');
    const file=path.join(directory,`${id}.img`);
    try{const stat=await fs.stat(file);if(stat.size<=MAX_IMAGE){const bytes=await fs.readFile(file),mime=imageMime(bytes);if(mime)return {id,source:'tarkov-dev',dataUrl:`data:${mime};base64,${bytes.toString('base64')}`};}}catch{}
    if((failed.get(id) || 0)>Date.now()||Date.now()<offlineUntil)return null;
    if(pending.has(id))return pending.get(id);
    const work=new Promise(resolve=>{queue.push(async()=>{
      try{
        const items=await catalog(),url=items[id];if(!trustedImage(url,id)||Date.now()<offlineUntil)return resolve(null);
        const response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'image/webp,image/png,image/jpeg'}});
        const bytes=await boundedBody(response,MAX_IMAGE),mime=imageMime(bytes);if(!mime)throw new Error('Response is not a supported item image.');
        await atomic(file,bytes);if(++writes%25===0)await prune();
        resolve({id,source:'tarkov-dev',dataUrl:`data:${mime};base64,${bytes.toString('base64')}`});
      }catch(error){failed.set(id,Date.now()+(error.httpStatus===404?86400000:60000));if(error.httpStatus!==404)offlineUntil=Date.now()+10000;resolve(null);}
      finally{pending.delete(id);}
    });pump();});pending.set(id,work);return work;
  }
  return {get};
}
module.exports={createOnlineItemIcons,imageMime,trustedImage};
