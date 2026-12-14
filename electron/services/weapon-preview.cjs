const fs=require('node:fs/promises'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto'),{execFile}=require('node:child_process');
const {loadCatalog}=require('./catalog.cjs'),{weaponCatalog}=require('./weapons.cjs'),Rules=require('../../app/weapon-rules.js'),{bundleSource}=require('./mod-content.cjs');
const identity=()=>[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];
const multiply=(a,b)=>a.map((row,i)=>row.map((_,j)=>row.reduce((sum,v,k)=>sum+v*b[k][j],0)));
function inverse(matrix){
 const rows=matrix.map((r,i)=>[...r,...identity()[i]]);
 for(let col=0;col<4;col++){let pivot=col;for(let r=col+1;r<4;r++)if(Math.abs(rows[r][col])>Math.abs(rows[pivot][col]))pivot=r;
  [rows[col],rows[pivot]]=[rows[pivot],rows[col]];const scale=rows[col][col];if(Math.abs(scale)<1e-10)throw Error('Invalid weapon mounting transform.');rows[col]=rows[col].map(n=>n/scale);
  for(let r=0;r<4;r++)if(r!==col){const factor=rows[r][col];rows[r]=rows[r].map((n,i)=>n-factor*rows[col][i]);}}
 return rows.map(r=>r.slice(4));
}
function transformNormals(packed,matrix){
 if(!packed)return packed;
 const inverseMatrix=inverse(matrix),bytes=Buffer.from(packed,'base64'),values=Buffer.alloc(bytes.length);
 for(let offset=0;offset<bytes.length;offset+=12){
  const normal=[bytes.readFloatLE(offset),bytes.readFloatLE(offset+4),bytes.readFloatLE(offset+8)];
  const v=normal.map((_,i)=>normal.reduce((sum,x,j)=>sum+inverseMatrix[j][i]*x,0)),length=Math.hypot(...v)||1;
  for(let i=0;i<3;i++)values.writeFloatLE(v[i]/length,offset+i*4);
 }
 return values.toString('base64');
}
function partialBuild(data,input){
 if(!input||!data.weapons.includes(input.baseId)||!Array.isArray(input.parts)||input.parts.length>100)throw Error('Choose an installed weapon base and at most 100 attachments.');
 const clean={baseId:input.baseId,parts:[],ammoId:''},seen=new Set();
 if(!input.parts.every(Rules.validPart))throw Error('Invalid attachment path.');
 for(const part of [...input.parts].sort((a,b)=>a.parent.split('/').length-b.parent.split('/').length)){
  const key=Rules.pathOf(part);if(seen.has(key))throw Error('Duplicate attachment slot.');seen.add(key);Rules.setPart(data,clean,part.parent,part.slot,part.tpl);
 }
 return clean;
}
function validComponent(component){
 return !!component&&!Object.hasOwn(component,'error')&&Array.isArray(component.meshes)&&component.meshes.length>0&&component.meshes.every(m=>m&&typeof m.positions==='string'&&Array.isArray(m.materials))&&component.textures&&typeof component.textures==='object'&&component.slots&&typeof component.slots==='object';
}
function assemble(build,components,character=false,nativeWorld=false){
 const meshes=[],textures={},warnings=[],transforms=new Map([['root',character&&components[build.baseId]?.rootMount?inverse(components[build.baseId].rootMount):identity()]]),renderedPaths=[],mounts={};
 const nodes=Rules.nodes(build).sort((a,b)=>a.path.split('/').length-b.path.split('/').length);
 for(const node of nodes){
  const component=components[node.tpl];if(!validComponent(component)){warnings.push(`${node.path}: ${component?.error||'Model data is unavailable or incomplete.'}`);continue;}
  if(node.path!=='root'){
   const owner=nodes.find(n=>n.path===node.parent),parent=components[owner?.tpl],socket=parent?.slots?.[node.slot],matrix=transforms.get(node.parent);
   if(!socket||!matrix){warnings.push(`${node.path}: the model's mounting point is unavailable.`);continue;}transforms.set(node.path,multiply(multiply(matrix,socket),component.mount||identity()));
  }
  const matrix=transforms.get(node.path);
  if(!character&&!nativeWorld)for(const [name,socket] of Object.entries(component.slots)){
   if(!Array.isArray(socket)||socket.length!==4||!socket.every(row=>Array.isArray(row)&&row.length===4&&row.every(Number.isFinite)))continue;
   mounts[node.path+'/'+name]=multiply(matrix,socket).slice(0,3).map(row=>row[3]);
  }
  for(const raw of component.meshes){const bytes=Buffer.from(raw.positions,'base64'),values=Buffer.alloc(bytes.length);
   for(let offset=0;offset<bytes.length;offset+=12){const v=[bytes.readFloatLE(offset),bytes.readFloatLE(offset+4),bytes.readFloatLE(offset+8)];for(let i=0;i<3;i++)values.writeFloatLE(matrix[i][3]+v.reduce((sum,x,j)=>sum+matrix[i][j]*x,0),offset+i*4);}
   meshes.push({...raw,name:`${node.path}: ${raw.name}`,part:'weapon',attachmentPath:node.path,positions:values.toString('base64'),normals:transformNormals(raw.normals,matrix)});
  }
  Object.assign(textures,character?component.texturesSmall||component.textures:component.textures);renderedPaths.push(node.path);
 }
 if(!renderedPaths.includes('root'))throw Error(warnings[0]||'The weapon base model could not be loaded.');
 if(character||nativeWorld)return{meshes,textures,warnings,renderedPaths};
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const mesh of meshes){const b=Buffer.from(mesh.positions,'base64');for(let i=0;i<b.length;i+=4){const axis=(i/4)%3,v=b.readFloatLE(i);min[axis]=Math.min(min[axis],v);max[axis]=Math.max(max[axis],v);}}
 const scale=2/Math.max(1e-6,...max.map((v,i)=>v-min[i]));
 for(const mesh of meshes){const b=Buffer.from(mesh.positions,'base64');for(let i=0;i<b.length;i+=4){const axis=(i/4)%3;b.writeFloatLE((b.readFloatLE(i)-(min[axis]+max[axis])/2)*scale,i);}mesh.positions=b.toString('base64');}
 const center=min.map((v,i)=>(v+max[i])/2);
 for(const point of Object.values(mounts))for(let i=0;i<3;i++)point[i]=(point[i]-center[i])*scale;
 return{meshes,textures,warnings,renderedPaths,mounts};
}
function createWeaponPreview(settings,cache,helper){
 const memory=new Map();let queue=Promise.resolve();
 async function preview(input,character=false,nativeWorld=false){const saved=await settings.load(),catalog=await loadCatalog(saved.directory),build=partialBuild(weaponCatalog(catalog),input),ids=[...new Set(Rules.nodes(build).map(n=>n.tpl))],components={},missing=[];
  await fs.mkdir(cache,{recursive:true});
  for(const id of ids){const key=catalog.templates[id]?._props?.Prefab?.path;if(!key){components[id]={error:'No installed prefab for this item.'};continue;}
   const source=await bundleSource(catalog.installation,key),stamps=await Promise.all(source.files.map(async f=>{const s=await fs.stat(f.file);return[f.file,s.size,s.mtimeMs];})),hash=createHash('sha256').update(JSON.stringify([8,key,stamps])).digest('hex'),file=path.join(cache,hash+'.json');
   let component=memory.get(hash);if(!component)try{component=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
   if(validComponent(component)){components[id]=component;memory.delete(hash);memory.set(hash,component);}else missing.push({id,source,hash,file});
  }
  if(missing.length){const token=randomUUID(),inputFile=path.join(cache,token+'.request.json'),output=path.join(cache,token+'.output.json');await fs.writeFile(inputFile,JSON.stringify({entries:missing.map(({id,source})=>({id,source}))}));
   try{await new Promise((resolve,reject)=>execFile(helper,[inputFile,output,'--weapon-components'],{windowsHide:true,timeout:180000,maxBuffer:1024*1024},(error,stdout)=>{if(!error)return resolve();let message;try{message=JSON.parse(stdout.trim().split('\n').at(-1)).message;}catch{}reject(Error(message||'Weapon components could not be decoded.'));}));const result=JSON.parse(await fs.readFile(output,'utf8'));for(const record of missing){const component=result.components[record.id];if(!component)throw Error('Incomplete weapon preview response.');components[record.id]=component;if(!validComponent(component))continue;memory.set(record.hash,component);const temporary=record.file+'.'+randomUUID()+'.tmp';await fs.writeFile(temporary,JSON.stringify(component));await fs.rename(temporary,record.file);}}
   finally{await fs.rm(inputFile,{force:true});await fs.rm(output,{force:true});}
  }
  if(character&&!components[build.baseId]?.rootMount)throw Error('This model has no native weapon mounting point.');
  while(memory.size>96)memory.delete(memory.keys().next().value);
  return{ok:true,preview:assemble(build,components,character,nativeWorld),baseId:build.baseId,partCount:build.parts.length,cacheHits:ids.length-missing.length};
 }
 function submit(input,character,nativeWorld){const work=queue.catch(()=>{}).then(()=>preview(input,character,nativeWorld));queue=work;return work;}
 return{load:input=>submit(input,false,false),character:input=>submit(input,true,false),world:input=>submit(input,false,true)};
}
module.exports={createWeaponPreview,partialBuild,assemble,multiply,inverse,validComponent};
