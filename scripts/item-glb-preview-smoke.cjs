const { _electron:electron }=require('playwright');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const { contentFixture,write }=require('../tests/content-fixtures.cjs');
const id='591094e086f7747caa7bb2ef';
function glb({external=false,scale=1}={}){
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR4nGPc4qb8n4GBgYEJRIAwACCJAiDGnOuiAAAAAElFTkSuQmCC','base64');
 const geometry=Buffer.alloc(96);
 [-scale,0,0,scale,0,0,0,1,0,0,0,1,0,0,1,0,0,1,0,0,1,0,.5,1].forEach((v,i)=>geometry.writeFloatLE(v,i*4));
 const data=Buffer.alloc((geometry.length+png.length+3)&~3);geometry.copy(data);png.copy(data,96);
 const j={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},material:0}]}],
  materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0}}],
  textures:[{source:0}],images:[external?{uri:'https://example.invalid/texture.png'}:{bufferView:3,mimeType:'image/png'}],
  buffers:[{byteLength:data.length}],
  bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:36},{buffer:0,byteOffset:72,byteLength:24},{buffer:0,byteOffset:96,byteLength:png.length}],
  accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-scale,0,0],max:[scale,1,0]},{bufferView:1,componentType:5126,count:3,type:'VEC3'},{bufferView:2,componentType:5126,count:3,type:'VEC2'}]};
 const str=Buffer.from(JSON.stringify(j)),json=Buffer.alloc((str.length+3)&~3,0x20);str.copy(json);
 const header=Buffer.alloc(20);header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+data.length,8);header.writeUInt32LE(json.length,12);header.write('JSON',16);
 const bin=Buffer.alloc(8);bin.writeUInt32LE(data.length,0);bin.write('BIN',4);
 return Buffer.concat([header,json,bin,data]);
}
(async()=>{
 const f=await contentFixture(true),native=process.env.SPT_RUNTIME_PATH||'E:/SPT 4.1.X/SPT_Runtime',tf=path.join(f.db,'templates/items.json'),hf=path.join(f.db,'templates/handbook.json');
 const read=async file=>JSON.parse(await fs.readFile(file,'utf8')),t=await read(tf),h=await read(hf),source=await read(path.join(native,'SPT_Data/database/templates/items.json'));
 for(let key=id;key&&source[key]&&!t[key];key=source[key]._parent)t[key]=source[key];
 h.Items.push({Id:id,ParentId:'54009119af1c881c07000029',Price:100});await write(tf,t);await write(hf,h);
 const stream=path.join(f.server,'EscapeFromTarkov_Data/StreamingAssets');await fs.mkdir(stream,{recursive:true});
 await fs.symlink(path.resolve(native,'../EscapeFromTarkov_Data/StreamingAssets/Windows'),path.join(stream,'Windows'),'junction');
 await f.service.install();
 const env={...process.env,SPT_GEN_TEST_DATA:path.join(f.root,'settings'),SPT_GEN_TEST_HIDDEN:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env});
 try{
  const page=await app.firstWindow();page.setDefaultTimeout(30000);
  const errors=[],outside=[];page.on('pageerror',err=>errors.push(err.message));page.on('request',r=>{if(r.url().includes('example.invalid'))outside.push(r.url());});
  await page.waitForFunction(()=>document.body?.dataset.ready==='true');await page.locator('[data-home-kind="items"]').click();
  await page.locator('#item-catalog-search').fill(id);await page.locator('[data-catalog-item="'+id+'"]').click();
  await page.getByRole('button',{name:'Clone this item',exact:true}).click();await page.locator('#item-tab-appearance').click();
  await page.waitForFunction(()=>document.querySelector('#item-bundle-preview')?.dataset.loaded==='true');
  const doc=path.join(f.modPath,'content/generations.json'),initial=await fs.readFile(doc);
  const input=page.locator('#item-glb-file'),status=page.locator('#item-bundle-status');
  const first=process.env.GLB_PREVIEW_FIXTURE?await fs.readFile(process.env.GLB_PREVIEW_FIXTURE):glb();
  await input.setInputFiles({name:'NewArmorRepairkit.glb',mimeType:'model/gltf-binary',buffer:first});
  await page.getByText('NewArmorRepairkit.glb (preview only, not applied)',{exact:true}).waitFor();
  assert.equal(await page.locator('#item-bundle-preview canvas').count(),1);
  assert.ok(Number(await page.locator('#item-bundle-preview').getAttribute('data-glb-mesh-count'))>0);
  assert.ok(Number(await page.locator('#item-bundle-preview').getAttribute('data-glb-texture-count'))>0);
  assert.equal(await page.locator('#use-item-bundle').isVisible(),false);
  await page.locator('#item-preview-turn-left').click();
  assert.notEqual(await page.locator('#item-bundle-preview').getAttribute('data-model-rotation'),'[0,0,0]');
  await input.setInputFiles({name:'broken.glb',mimeType:'model/gltf-binary',buffer:Buffer.from('invalid')});
  await page.waitForFunction(()=>document.querySelector('#item-bundle-status')?.textContent.includes('not a valid GLB'));
  assert.match(await page.locator('#current-item-bundle').innerText(),/NewArmorRepairkit/);
  await input.setInputFiles({name:'external.glb',mimeType:'model/gltf-binary',buffer:glb({external:true})});
  await page.waitForFunction(()=>document.querySelector('#item-bundle-status')?.textContent.includes('External files and URLs'));
  await page.evaluate(data=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(data)],'OtherKit.glb',{type:'model/gltf-binary'}));document.getElementById('item-glb-drop').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));},[...glb({scale:.8})]);
  await page.getByText('OtherKit.glb (preview only, not applied)',{exact:true}).waitFor();
  assert.deepEqual(await fs.readFile(doc),initial);
  await page.locator('#show-applied-model').click();
  await page.waitForFunction(()=>document.querySelector('#item-bundle-preview')?.dataset.loaded==='true'&&document.querySelector('#item-bundle-status')?.textContent.startsWith('Applied model loaded.'));
  assert.match(await page.locator('#current-item-bundle').innerText(),/original item model/);
  assert.equal(await page.locator('#item-bundle-preview').getAttribute('data-glb-mesh-count'),null);
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  console.log('PASS: renamed GLB with texture, working view controls, drag/drop, invalid/external file rejection, unchanged saved data, and return to the applied model.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1;});
