const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {testDirectory}=require('./fixtures.cjs');
const {createOnlineItemIcons,trustedImage}=require('../electron/services/online-item-icons.cjs');
const {createItemIcons}=require('../electron/services/item-icons.cjs');
const {contentFixture,BANDAGE}=require('./content-fixtures.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
const image=id=>`https://assets.tarkov.dev/${id}-grid-image.webp`;
const json=items=>new Response(JSON.stringify({data:{items}}),{headers:{'content-type':'application/json'}});
test('API images are deduplicated, cached to disk, and reused offline across sessions',async()=>{
 const root=await testDirectory('online-icons');let requests=0;
 const online=createOnlineItemIcons(root,{fetch:async url=>{requests++;return url.includes('/regular/items')?json({[BANDAGE]:{id:BANDAGE,gridImageLink:image(BANDAGE)}}):new Response(png);}});
 const [a,b]=await Promise.all([online.get(BANDAGE),online.get(BANDAGE)]);assert.equal(requests,2);assert.deepEqual(a,b);assert.equal(a.source,'tarkov-dev');assert.match(a.dataUrl,/^data:image\/png;base64,/);
 const offline=createOnlineItemIcons(root,{fetch:async()=>{throw new Error('Offline');}});assert.deepEqual(await offline.get(BANDAGE),a);assert.ok((await fs.stat(path.join(root,`${BANDAGE}.img`))).size>0);
});
test('only the exact item ID on the trusted image host may be downloaded',async()=>{
 assert.equal(trustedImage(image(BANDAGE),BANDAGE),true);
 for(const url of ['https://localhost/image.webp','https://assets.tarkov.dev/other-grid-image.webp',`https://assets.tarkov.dev/${BANDAGE}-grid-image.webp?redirect=x`,'file:///etc/passwd'])assert.equal(trustedImage(url,BANDAGE),false);
 const root=await testDirectory('invalid-icon-source');let requests=0;const online=createOnlineItemIcons(root,{fetch:async()=>{requests++;return json({[BANDAGE]:{id:BANDAGE,gridImageLink:'https://other.example/image.png'}});}});
 assert.equal(await online.get(BANDAGE),null);assert.equal(requests,1);await assert.rejects(online.get('../outside'),/Invalid/);
});
test('one missing image does not prevent other valid images from loading',async()=>{
 const second='5449016a4bdc2d6f028b456f',root=await testDirectory('missing-online-icon');
 const online=createOnlineItemIcons(root,{fetch:async url=>url.includes('/regular/items')?json({[BANDAGE]:{id:BANDAGE,gridImageLink:image(BANDAGE)},[second]:{id:second,gridImageLink:image(second)}}):url===image(BANDAGE)?new Response('',{status:404}):new Response(png)});
 assert.equal(await online.get(BANDAGE),null);assert.equal((await online.get(second)).source,'tarkov-dev');
});
test('untrusted or oversized image content falls back safely',async()=>{
 for(const bad of [()=>new Response('<html>Not an image</html>'),()=>new Response(png,{headers:{'content-length':'3000000'}})]){
  const root=await testDirectory('bad-image');const online=createOnlineItemIcons(root,{fetch:async url=>url.includes('/regular/items')?json({[BANDAGE]:{id:BANDAGE,gridImageLink:image(BANDAGE)}}):bad()});assert.equal(await online.get(BANDAGE),null);
 }
});
test('installed-item icon lookup uses online pictures before category placeholders',async()=>{
 const f=await contentFixture();const remote={id:BANDAGE,source:'tarkov-dev',dataUrl:`data:image/png;base64,${png.toString('base64')}`};
 const icons=createItemIcons(f.settings,{roots:[],online:{get:async id=>{assert.equal(id,BANDAGE);return remote;}}});assert.deepEqual((await icons.load([BANDAGE])).icons,[remote]);
});
