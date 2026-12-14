const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {contentFixture,write,BANDAGE,RUB}=require('./content-fixtures.cjs');
const {createItemIcons,itemIconHash}=require('../electron/services/item-icons.cjs');

test('inventory icons resolve the native item hash and fall back to a labeled category image',async()=>{
  const f=await contentFixture(),root=path.join(f.root,'icons');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
  // Verified against the installed native cache: army bandage resolves to file 239.
  assert.equal(itemIconHash(BANDAGE),528336853);
  await write(path.join(root,'index.json'),{[itemIconHash(BANDAGE)]:239});await fs.writeFile(path.join(root,'239.png'),png);
  const handbookFile=path.join(f.db,'templates','handbook.json'),handbook=JSON.parse(await fs.readFile(handbookFile));
  handbook.Categories[0].Icon='/files/handbook/test.png';await write(handbookFile,handbook);
  const imagePath=path.join(f.server,'SPT_Data','images','handbook');await fs.mkdir(imagePath,{recursive:true});await fs.writeFile(path.join(imagePath,'test.png'),png);
  const icons=createItemIcons(f.settings,{roots:[root]});
  const result=await icons.load([BANDAGE,RUB]);
  assert.equal(result.icons[0].source,'item');assert.equal(result.icons[1].source,'category');assert.match(result.icons[0].dataUrl,/^data:image\/png;base64,/);
  await assert.rejects(icons.load(['../outside']),/installed item icons/);
  await assert.rejects(icons.load(Array(61).fill(BANDAGE)),/60/);
  assert.equal((await icons.load(['111111111111111111111111'])).icons[0].id,'111111111111111111111111');
  await assert.rejects(icons.load(['999999999999999999999999']),/handbook/);
});

test('a missing game icon cache does not stop inventory browsing',async()=>{
  const f=await contentFixture();const result=await createItemIcons(f.settings,{roots:[path.join(f.root,'missing')]}).load([BANDAGE]);
  assert.deepEqual(result.icons,[{id:BANDAGE,dataUrl:null,source:'unavailable'}]);
});
test('custom icons use the native generated-ID cache and clearly identify source-image fallback',async()=>{
 const f=await contentFixture(),root=path.join(f.root,'custom-icons'),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'),id='abcdefabcdefabcdefabcdef';await write(path.join(f.modPath,'content/generations.json'),{items:[{id,cloneFrom:BANDAGE,revision:1,overrides:{},asset:{bundleKey:'custom.bundle'}}]});await write(path.join(root,'index.json'),{[itemIconHash(id)]:7,[itemIconHash(BANDAGE)]:8});await fs.writeFile(path.join(root,'7.png'),png);await fs.writeFile(path.join(root,'8.png'),png);const service=createItemIcons(f.settings,{roots:[root]});assert.equal((await service.load([id])).icons[0].source,'item');await fs.unlink(path.join(root,'7.png'));assert.equal((await service.load([id])).icons[0].source,'clone-source');
});
