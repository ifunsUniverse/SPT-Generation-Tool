const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash,generateKeyPairSync,sign}=require('node:crypto');
const { createReleaseFeed, compareVersions, verifyDescriptor }=require('../electron/services/companion-release-feed.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'pem'});
const bytes={'SPT.Generation.dll':Buffer.from('server test bytes'),'SPT.Generation.Client.dll':Buffer.from('client test bytes')};
const d={schemaVersion:1,modGuid:'com.sptgeneration.server',clientGuid:'com.sptgeneration.server',channel:'public',storyEncountersEnabled:false,version:'1.0.1',sptVersion:'4.1.6',minimumAppVersion:'1.0.0-rc.2',files:Object.fromEntries(Object.entries(bytes).map(([k,v])=>[k,{sha256:sha(v),bytes:v.length}]))};
const ctx={sptVersion:'4.1.6',installedVersion:'1.0.0-rc.2',appVersion:'1.0.0'};
const descriptor=(input=d)=>Buffer.from(JSON.stringify(input));
const signature=raw=>sign(null,raw,privateKey);
const parse=(input,context=ctx)=>{const raw=descriptor(input);return verifyDescriptor(raw,signature(raw),key,context);};
test('chooses a signed compatible stable release and never downgrades',()=>{
 assert.equal(compareVersions('1.0.0','1.0.0-rc.10'),1);
 assert.equal(compareVersions('1.0.0-rc.10','1.0.0-rc.2'),1);
 assert.equal(parse(d).version,'1.0.1');
 assert.equal(parse({...d,sptVersion:'4.1.7'}),null);
 assert.equal(parse(d,{...ctx,appVersion:'0.4.6-beta.1'}),null);
 assert.equal(parse(d,{...ctx,installedVersion:'1.1.0'}),null);
 assert.equal(parse({...d,maximumAppVersionExclusive:'1.0.0'}),null);
 assert.throws(()=>parse({...d,storyEncountersEnabled:true}),/identity/);
 assert.throws(()=>verifyDescriptor(descriptor(d),signature(descriptor({...d,version:'1.0.2'})),key,ctx),/signature/);
});
test('check is metadata-only; explicit request downloads and verifies both binaries',async()=>{
 const calls=[];
 let tamper=false;
 const feed=createReleaseFeed({repository:'BlackwoodStudio/Test',publicKey:key,fetcher:async url=>{
   const name=url.pathname.split('/').pop();calls.push(name);
   const raw=descriptor(d);
   if(name.endsWith('.json'))return new Response(raw);
   if(name.endsWith('.sig'))return new Response(signature(raw));
   return new Response(tamper && name.includes('Client')?Buffer.alloc(bytes[name].length,1):bytes[name]);
 }});
 assert.equal((await feed.check(ctx)).version,'1.0.1');
 assert.equal(calls.length,2);
 assert.equal(calls.some(n=>n.endsWith('.dll')),false);
 assert.deepEqual((await feed.downloadPair(ctx,'1.0.1')).binaries,bytes);
 await assert.rejects(feed.downloadPair(ctx,'1.0.2'),/changed/);
 tamper=true;
 await assert.rejects(feed.downloadPair(ctx,'1.0.1'),/signed release/);
});
test('rejects untrusted redirects without requesting them',async()=>{
 let calls=0;
 const feed=createReleaseFeed({repository:'BlackwoodStudio/Test',publicKey:key,fetcher:async()=>{
  calls++;return new Response(null,{status:302,headers:{location:'https://example.invalid/fake'}});
 }});
 await assert.rejects(feed.check(ctx),/Unexpected update host/);
 assert.equal(calls,2);
});
