const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {ID}=require('./content-validation.cjs');

function createQuestPlanning(root){
  function target(install,trader){
    if(typeof trader!=='string'||!ID.test(trader))throw new Error('Select a saved quest giver.');
    const canonical=process.platform==='win32'?install.toLowerCase():install;
    return path.join(root,createHash('sha256').update(canonical).digest('hex'),trader+'.json');
  }
  async function read(file){
    try{return JSON.parse(await fs.readFile(file,'utf8'));}
    catch(error){if(error.code==='ENOENT')return [];throw error;}
  }
  let queue=Promise.resolve();
  function update(install,trader,apply){
    const file=target(install,trader);
    const job=queue.then(async()=>{
      const rows=await read(file);
      const result=apply(rows);
      if(result===false)return {ok:true,drafts:rows};
      await fs.mkdir(path.dirname(file),{recursive:true});
      const temp=file+'.'+randomUUID()+'.tmp';
      try{await fs.writeFile(temp,JSON.stringify(rows),{flag:'wx'});await fs.rename(temp,file);}
      finally{await fs.rm(temp,{force:true}).catch(()=>{});}
      return {ok:true,drafts:rows};
    });
    queue=job.catch(()=>{});return job;
  }
  function point(p){
    if(!p||![p.x,p.y].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000))throw new Error('Place the draft on the canvas.');
    return {x:p.x,y:p.y};
  }
  return {
    async list(install,trader){await queue;return {ok:true,drafts:await read(target(install,trader))};},
    change(install,trader,input) {
      if(!input||typeof input.id!=='string'||!ID.test(input.id))throw new Error('Choose a quest draft.');
      return update(install,trader,rows=>{
        const row=rows.find(q=>q.id===input.id);
        if(input.op==='add'){

          if(row||rows.length>=2000||!['generated','imported'].includes(input.mode))throw new Error('Cannot add this quest draft.');
          rows.push({id:input.id,mode:input.mode,point:point(input.point),previousQuestId:''});
          return;
        }
        if(!row||row.completed)throw new Error('That quest draft is no longer available.');
        if(input.op==='move'){row.point=point(input.point);return;}
        if(input.op==='remove'){
          if(rows.some(q=>!q.completed&&q.mode===row.mode&&q.previousQuestId===row.id))throw new Error('Unlink follow-up drafts before removing this card.');
          rows.splice(rows.indexOf(row),1);return;
        }
        if(input.op!=='link'||typeof input.previous!=='string'||(input.previous&&!ID.test(input.previous)))throw new Error('Choose a prerequisite.');
        const seen=new Set([row.id]);
        for(let id=input.previous;id;id=rows.find(q=>q.id===id&&!q.completed&&q.mode===row.mode)?.previousQuestId){
          if(seen.has(id))throw new Error('That connection would create a cycle.');
          seen.add(id);
        }
        row.previousQuestId=input.previous;
      });
    },
    complete(install,trader,id,mode){return update(install,trader,rows=>{
      const row=rows.find(q=>q.id===id&&q.mode===mode&&!q.completed);
      if(!row)return false;
      row.completed=true;
    });}
  };
}
module.exports={createQuestPlanning};
