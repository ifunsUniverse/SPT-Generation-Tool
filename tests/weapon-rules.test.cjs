const {test}=require('node:test');const assert=require('node:assert/strict');const R=require('../app/weapon-rules.js');
function fixture(){
 const filter=(allow,exclude=[])=>[{allow,exclude}];
 const data={items:{gun:{weapon:true,slots:[{name:'receiver',required:true,filters:filter(['receivers'])},{name:'magazine',required:false,filters:filter(['mags'],['badmag'])}],ammoSlots:[{filters:filter(['nine'])}],defaultAmmo:'round'},receivers:{},receiver:{parentId:'receivers',slots:[{name:'optic',required:false,filters:filter(['optics'])}]},optics:{},optic:{parentId:'optics',conflicts:['laser']},mags:{},mag:{parentId:'mags',ammoSlots:[{filters:filter(['nine'])}]},badmag:{parentId:'mags'},laser:{},nine:{},round:{parentId:'nine'},rifleRound:{}},weapons:['gun'],parts:['receiver','optic','mag','badmag','laser'],ammo:['round','rifleRound'],equipment:{Holster:filter(['gun'])},defaults:{}};
 return {data,build:{baseId:'gun',parts:[{parent:'root',slot:'receiver',tpl:'receiver'}],ammoId:'round'}};
}
test('attachment inheritance, exclusions, nested slots and descendant removal are enforced',()=>{
 const {data,build}=fixture();assert.deepEqual(R.candidates(data,build,'root','magazine'),['mag']);
 assert.ok(R.attachmentSlots(data,build).some(s=>s.path==='root/receiver/optic'));
 R.setPart(data,build,'root/receiver','optic','optic');assert.equal(build.parts.length,2);R.setPart(data,build,'root','receiver','');assert.equal(build.parts.length,0);assert.match(R.errors(data,build).join(' '),/Required/);
});
test('global conflicts and ammunition mismatch are rejected before finalization',()=>{
 const {data,build}=fixture();data.items.gun.slots.push({name:'laser',filters:[{allow:['laser']}],required:false});R.setPart(data,build,'root','laser','laser');assert.deepEqual(R.candidates(data,build,'root/receiver','optic'),[]);assert.throws(()=>R.setPart(data,build,'root/receiver','optic','optic'),/incompatible/);
 build.ammoId='rifleRound';assert.match(R.errors(data,build).join(' '),/ammunition/);assert.deepEqual(R.placements(data,'gun'),['Holster']);assert.match(R.errors(data,build,'FirstPrimaryWeapon').join(' '),/weapon slot/);
});
test('duplicate slots and orphaned attachment trees cannot be finalized',()=>{
 const {data,build}=fixture();build.parts.push({...build.parts[0]},{parent:'root/missing',slot:'optic',tpl:'optic'});assert.match(R.errors(data,build).join(' '),/Duplicate/);assert.match(R.errors(data,build).join(' '),/Incompatible/);
});

test('invalid records are rejected before inspecting any attachment paths',()=>{
 const {data,build}=fixture();
 for(const entry of [null, {parent:'root',slot:'receiver',tpl:''}, {parent:'root',slot:'x'.repeat(81),tpl:'optic'}]){
   const invalid={...build,parts:[...build.parts,entry]};
   assert.match(R.errors(data,invalid).join(' '),/Invalid attachment record/);
 }
});
