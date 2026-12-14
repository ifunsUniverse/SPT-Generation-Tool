const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentFixture,write}=require('./content-fixtures.cjs');
const policy={enabled:true,friendlyChance:100,guardEnabled:true,warningDistance:10,attackDistance:5,forgivenessEnabled:true,forgivenessSeconds:60,aimWarning:true,voiceWarning:true,aiRelationships:'inherit'};
test('behavior saves require the installed matching client; installation preserves saved generations',async()=>{
 const f=await contentFixture(),bytes=Buffer.from('isolated fake client binary'),manifest=JSON.parse(await fs.readFile(path.join(f.bundle,'loader-manifest.json'),'utf8'));manifest.client={sha256:createHash('sha256').update(bytes).digest('hex')};await write(path.join(f.bundle,'loader-manifest.json'),manifest);await fs.writeFile(path.join(f.bundle,'SPT.Generation.Client.dll'),bytes);await f.service.install();
 const draft=(await f.service.draft('bots')).definition;draft.name='Friendly guard';draft.behavior=policy;
 await assert.rejects(f.service.save({kind:'bots',definition:draft,expectedDocumentRevision:0}),/client companion/);
 await fs.mkdir(path.join(f.installation,'BepInEx/core'),{recursive:true});await fs.writeFile(path.join(f.installation,'BepInEx/core/BepInEx.dll'),'fixture');
 const installed=await f.service.install();assert.equal(installed.status.clientInstalled,true);
 const saved=await f.service.save({kind:'bots',definition:draft,expectedDocumentRevision:0});assert.deepEqual(saved.definition.behavior,policy);
 const before=await fs.readFile(path.join(f.modPath,'content/generations.json'));await f.service.install();assert.deepEqual(await fs.readFile(path.join(f.modPath,'content/generations.json')),before);
 const config=JSON.parse(await fs.readFile(path.join(f.installation,'BepInEx/plugins/SPT-Generation/client-settings.json'),'utf8'));assert.equal(config.runtimeFile,path.join(f.modPath,'behavior-runtime.json'));
 await fs.writeFile(path.join(f.installation,'BepInEx/plugins/SPT-Generation/SPT.Generation.Client.dll'),'changed');assert.equal((await f.service.workspace()).status.clientInstalled,false);
});
test('invalid behavior percentages, distance zones and forgiveness times cannot be saved',async()=>{
 const f=await contentFixture();await f.service.install();const d=(await f.service.draft('bots')).definition;d.name='Guard validation';d.behavior={...policy,enabled:false};
 for(const change of [{friendlyChance:101},{friendlyChance:-1},{attackDistance:10},{warningDistance:0},{forgivenessSeconds:0},{aiRelationships:'invented'}])await assert.rejects(f.service.save({kind:'bots',definition:{...d,behavior:{...d.behavior,...change}},expectedDocumentRevision:0}));
 assert.equal((await f.service.workspace()).document.revision,0);
});
