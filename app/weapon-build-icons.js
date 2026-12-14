(() => {
 const images=new Map(),pending=new Map();let queue=Promise.resolve(),viewer,studio,idle;
 window.weaponBuildIconKey=(build,namespace='')=>JSON.stringify([namespace,build.baseId,[...build.parts].map(p=>[p.parent,p.slot,p.tpl]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
 function release(){if(pending.size)return;viewer?.dispose();viewer=null;studio?.remove();studio=null;}
 window.getWeaponBuildIcon=(build,namespace)=>{
  const key=window.weaponBuildIconKey(build,namespace);if(images.has(key)){const url=images.get(key);images.delete(key);images.set(key,url);return Promise.resolve(url);}if(pending.has(key))return pending.get(key);
  clearTimeout(idle);const snapshot=structuredClone(build);
  const work=queue.catch(()=>{}).then(async()=>{
   const result=await window.spt.previewWeaponBuild(snapshot);if(!result.ok)throw Error(result.message);if(result.preview.warnings.length)throw Error(result.preview.warnings.join(' '));
   if(!viewer){studio=document.createElement('div');studio.className='weapon-icon-studio';studio.setAttribute('aria-hidden','true');document.body.append(studio);viewer=window.createCharacterViewer(studio,{itemPreview:true});viewer.setPlaying(false);}
   await viewer.show(result.preview,key);const url=viewer.snapshotIcon();images.set(key,url);while(images.size>128)images.delete(images.keys().next().value);return url;
  });queue=work;pending.set(key,work);work.finally(()=>{pending.delete(key);idle=setTimeout(release,10000);}).catch(()=>{});return work;
 };
})();
