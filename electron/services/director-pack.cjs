
const crypto=require('node:crypto');
function buildDirectorPack(input) {
 const title=String(input?.title??'').trim();
 if(!title||title.length>80)throw Error('Give the incident a name of 1 to 80 characters.');
 const info=input.trigger, itemId=info==='itemPickup'?String(input.itemId??'').trim().toLowerCase():'';
 if(!['scavKills','itemPickup'].includes(info)||info==='itemPickup'&&!/^[a-f0-9]{24}$/.test(itemId))throw Error('Pick a valid story item or the Scav-kill trigger.');
 const integer=(key,min,max)=>{const v=input[key];if(!Number.isSafeInteger(v)||v<min||v>max)throw Error(key+' must be '+min+' to '+max+'.');return v;};
 const scope=String(input.maps??'').trim().toLowerCase();
 const maps=[...new Set(scope.split(',').map(x=>x.trim()).filter(Boolean))];
 if(maps.length>32||maps.some(x=>!/^[a-z0-9_-]{1,64}$/.test(x)))throw Error('Use comma-separated map IDs, or leave blank for every map.');
 const key=title.toLowerCase().normalize('NFKC');
 const packId='sptgen-'+crypto.createHash('sha256').update(key).digest('hex').slice(0,16);
 const incident={id:packId+'-hunt',title,trigger:info,itemId,threshold:integer('threshold',1,100),weight:integer('weight',1,100),
   hunters:integer('hunters',1,6),delaySeconds:integer('delaySeconds',10,600),intervalSeconds:integer('intervalSeconds',10,180),maps};
 return {schemaVersion:1,packId,incidents:[incident]};
}
module.exports={buildDirectorPack};
