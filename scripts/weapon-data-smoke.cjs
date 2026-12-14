const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {loadCatalog}=require('../electron/services/catalog.cjs');
const {weaponCatalog,validateWeaponBuilds}=require('../electron/services/weapons.cjs');
const R=require('../app/weapon-rules.js');
async function run(){
 const c=await loadCatalog(process.env.SPT_RUNTIME_PATH || 'E:\\SPT 4.1.X'),data=weaponCatalog(c);
 const m4=R.factory(data,'5447a9cd4bdc2dbd208b4567'),glock=R.factory(data,'63088377b5cd696784087147');
 assert.deepEqual(R.errors(data,m4),[]);assert.deepEqual(R.errors(data,glock),[]);
 const barrel=m4.parts.find(p=>p.slot==='mod_barrel').tpl,drum='5c6592372e221600133e47d7';
 assert.equal(R.candidates(data,glock,'root','mod_barrel').includes(barrel),false);
 assert.equal(R.candidates(data,glock,'root','mod_magazine').includes(drum),false);
 const bad=structuredClone(glock);bad.parts.find(p=>p.slot==='mod_barrel').tpl=barrel;assert.throws(()=>validateWeaponBuilds({Holster:bad},c),/Incompatible/);
 const receiver=m4.parts.find(p=>p.slot==='mod_reciever');assert.ok(R.attachmentSlots(data,m4).some(s=>s.parent===R.pathOf(receiver)),'Receiver must expose its child slots');
 const axmc=R.factory(data,'627e14b21713922ded6f2c15'),rail='root/mod_pistol_grip/mod_reciever/mod_handguard/mod_mount_001',railSlot='mod_tactical_000';
 const allowed=R.candidates(data,axmc,rail,railSlot);assert.ok(allowed.length);assert.ok(!allowed.includes(drum));assert.ok(!allowed.includes(barrel));
 const part={parent:rail,slot:railSlot,tpl:allowed[0]};
 const valid=structuredClone(axmc);R.setPart(data,valid,part.parent,part.slot,part.tpl);assert.deepEqual(R.errors(data,valid),[]);
 validateWeaponBuilds({FirstPrimaryWeapon:valid},c);
 const invalid={...axmc,parts:[...axmc.parts,{...part,tpl:drum}]};
 assert.throws(()=>R.setPart(data,axmc,rail,railSlot,drum),/incompatible/);
 assert.throws(()=>validateWeaponBuilds({FirstPrimaryWeapon:invalid},c),/Incompatible/);
 const {partialBuild}=require('../electron/services/weapon-preview.cjs');
 assert.doesNotThrow(()=>partialBuild(data,valid));
 assert.throws(()=>partialBuild(data,invalid),/incompatible/);
 for(const parts of [[{...part,tpl:''}], [part,null]])assert.throws(()=>partialBuild(data,{...axmc,parts}),/Invalid attachment path/);
 const all=[];for(const id of data.weapons){const build=R.factory(data,id),slot=R.placements(data,id)[0];if(!R.errors(data,build,slot).length){validateWeaponBuilds({[slot]:build},c);all.push({slot,build});}}
 await fs.mkdir('.test-output',{recursive:true});await fs.writeFile('.test-output/weapon-build-fixtures.json',JSON.stringify({m4,glock,axmc:valid,invalidRail:invalid,all,wrongBarrel:barrel,wrongMagazine:drum},null,2));
 console.log(`PASS: all ${data.weapons.length} bases exposed; ${all.length} factory builds pass checks; M4 barrels/magazines are rejected for Glock, and the nested AXMC rail agrees across picker, preview, and save.`);
}
run().catch(e=>{console.error(e);process.exitCode=1;});
