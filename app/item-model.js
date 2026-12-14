(() => {
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const button=(text,fn,id)=>{const b=el('button','secondary-button',text);b.type='button';if(id)b.id=id;b.addEventListener('click',fn);return b;};
 window.mountItemModel=({parent,draft,changed})=>{
  let disposed=false,visible=false,loaded=false,busy=false,candidate=null,viewer=null,supported=true,bundleSupported=true,project=null,serial=0;
  const key='spt-appearance-project-'+draft.id;
  const viewKey='spt-item-preview-view-'+draft.id;let viewState=null;try{viewState=JSON.parse(localStorage.getItem(viewKey)||'null');}catch{}

  const root=el('div','appearance-workspace');root.id='item-model-import';const model=el('section','appearance-model'),workflow=el('section','appearance-workflow');
  model.append(el('span','eyebrow','01 / LIVE MODEL PREVIEW'));
  workflow.append(el('span','eyebrow','02 / TEXTURE WORKFLOW'),el('h3','item-appearance-workflow-title','Recolor the original model'));
  const heading=el('h3','','Current applied model'),current=el('p','editor-hint');current.id='current-item-bundle';const preview=el('div','item-bundle-preview');preview.id='item-bundle-preview';const previewNote=el('p','editor-hint','Drag to rotate. Scroll to zoom. Materials are approximate; check the result in game.');
  const status=el('p','editor-hint');status.id='item-bundle-status';status.setAttribute('role','status');const restore=button('Use original model',()=>{delete draft.asset;candidate=null;use.hidden=true;changed();currentText();void loadApplied();},'reset-item-bundle'),show=button('Show applied model',()=>{candidate=null;use.hidden=true;void loadApplied();},'show-applied-model');
  const viewControls=el('div','appearance-view-controls');viewControls.id='item-preview-controls';viewControls.setAttribute('aria-label','Item preview orientation and camera controls');const rotationRow=el('div','appearance-view-row');rotationRow.append(el('span','','Model'));
  const upright=button('Stand upright',()=>viewer?.standUpright(),'item-preview-upright');upright.title='Align the model?s longest dimension vertically in this preview';rotationRow.append(upright);
  for(const [id,label,axis,degrees]of [['tip-back','Tip back','x',-90],['tip-forward','Tip forward','x',90],['roll-left','Roll left','z',90],['roll-right','Roll right','z',-90],['turn-left','Turn left','y',-45],['turn-right','Turn right','y',45]]){const b=button(label,()=>viewer?.rotateModel(axis,degrees),'item-preview-'+id);b.title=label+' by '+Math.abs(degrees)+' degrees';rotationRow.append(b);}
  const cameraRow=el('div','appearance-view-row');const viewLabel=el('label','','View');viewLabel.htmlFor='item-preview-view';const viewSelect=el('select','workspace-input');viewSelect.id='item-preview-view';for(const [id,label]of [['perspective','3/4 view'],['front','Front'],['back','Back'],['left','Left side'],['right','Right side'],['top','Top'],['bottom','Bottom']]){const option=el('option','',label);option.value=id;viewSelect.append(option);}viewSelect.addEventListener('change',()=>viewer?.setView(viewSelect.value));cameraRow.append(viewLabel,viewSelect,button('Zoom in',()=>viewer?.zoom(1),'item-preview-zoom-in'),button('Zoom out',()=>viewer?.zoom(-1),'item-preview-zoom-out'),button('Reset preview',()=>{viewSelect.value='perspective';viewer?.resetItemView();},'item-preview-reset'));
  viewControls.append(rotationRow,cameraRow,el('small','','Preview only - these controls do not change the model in game.'));const previewButtons=[...viewControls.querySelectorAll('button,select')];previewButtons.forEach(b=>b.disabled=true);
  const previewToolbar=el('div','appearance-preview-toolbar');previewToolbar.append(viewControls);model.append(heading,current,preview,previewToolbar,previewNote,restore,show,status);const steps=el('ol','appearance-steps');
  const exportStep=el('li');exportStep.append(el('h3','','Export textures for GIMP'),el('p','editor-hint','Export a copy of the original diffuse or gloss map to your item project.'));
  const exportDiffuse=button('Export diffuse texture',()=>exportTextures('diffuse'),'export-item-diffuse'),exportGloss=button('Export gloss texture',()=>exportTextures('gloss'),'export-item-gloss'),exportFeedback=el('p','editor-hint');exportFeedback.setAttribute('role','status');exportStep.append(exportDiffuse,exportGloss,exportFeedback);
  const editStep=el('li');editStep.append(el('h3','','Edit the PNGs in GIMP'),el('p','editor-hint','Open the editable diffuse or gloss PNGs in GIMP. Use File > Export As to overwrite the PNG files and keep their dimensions unchanged. Diffuse alpha stays protected; gloss-map RGBA channels are editable.'));
  const projectPath=el('p','appearance-project-path');projectPath.id='appearance-project-path';const tree=el('pre','appearance-folder-tree','Textures/diffuse/  color maps to edit\nTextures/gloss/    gloss and smoothness maps to edit\nGameModel/         original exported bundle files\nBuild/             generated game bundles');
  const openEdit=button('Open editable textures',()=>openFolder(true),'open-edit-textures'),openRoot=button('Open project folder',()=>openFolder(false),'open-appearance-project');editStep.append(projectPath,tree,openEdit,openRoot);
  const importStep=el('li');importStep.append(el('h3','','Import texture edits and save'),el('p','editor-hint','Review the imported preview, choose Use this model, then Save to server. Restart SPT to check it in game.'));
  const recolor=button('Import texture edits',()=>run(async()=>{if(!project)throw Error('Export a diffuse or gloss texture first.');const result=check(await window.spt.applyItemRecolor({...input(),projectId:project.projectId}));await showCandidate(result);status.textContent='Texture edits built. Review the preview, choose Use this model, then Save to server.';}),'import-item-recolor');importStep.append(recolor,el('p','editor-hint','Diffuse alpha stays protected. Gloss map channels are applied exactly as edited; normals, shaders and model structure remain unchanged.'));
  const folderNotes=el('details','item-texture-notes');folderNotes.append(el('summary','','Project folder reference'),tree);editStep.insertBefore(folderNotes,openEdit);
  steps.append(exportStep,editStep,importStep);workflow.append(steps);
  const bundle=el('details','appearance-bundle-import');bundle.open=true;bundle.append(el('summary','','Replace the model with an SDK bundle'));const assetFeedback=el('p','editor-hint');assetFeedback.setAttribute('role','status');const exportAsset=button('Export for Blender',()=>run(async()=>{
   const result=check(await window.spt.exportBlenderAsset({sourceId:draft.cloneFrom,asset:draft.asset||null,itemName:draft.name}));
   if(result.canceled)return;
   const working=result.modelPath?'Open in Blender.glb is your '+(result.workingSource==='current'?'current model':'editable copy')+'.':'Working GLB unavailable: '+result.blenderError;
   const original=result.originalModelPath?'Original DONT_MODIFY.glb preserves the game original.':'Original GLB unavailable: '+result.originalError;
   assetFeedback.textContent=working+' '+original+' Folder: '+result.folder;
   status.textContent=result.openError?'Windows could not open the export folder: '+result.openError:result.blenderError||result.originalError?'Export finished with missing files. See START HERE.txt.':'Both Blender files exported. See START HERE.txt for Unity SDK steps.';
  }),'export-game-asset');
  const assetHint=el('p','editor-hint','Edit Open in Blender.glb. It contains your current replacement or recolor, if selected. Keep Original DONT_MODIFY.glb untouched as the game original. The export also keeps the original bundle and any available maps. Geometry changes still need a Unity SDK bundle to return to the game.');const localPanel=el('div','item-bundle-drop item-local-glb','Drop an edited .glb here');localPanel.id='item-glb-drop';
  const glbFile=el('input');glbFile.type='file';glbFile.accept='.glb';glbFile.id='item-glb-file';glbFile.hidden=true;
  const chooseGlb=button('Preview GLB',()=>glbFile.click(),'preview-item-glb');
  localPanel.append(chooseGlb,glbFile,el('p','editor-hint','Preview only. To use it in SPT, build and import a Unity .bundle.'));
  glbFile.addEventListener('change',()=>{const file=glbFile.files[0];glbFile.value='';if(file)void loadGlb(file);});
  localPanel.addEventListener('dragover',e=>{e.preventDefault();localPanel.classList.add('is-dragging');});
  localPanel.addEventListener('dragleave',()=>localPanel.classList.remove('is-dragging'));
  localPanel.addEventListener('drop',e=>{
   e.preventDefault();localPanel.classList.remove('is-dragging');const files=[...e.dataTransfer.files];
   if(files.length!==1){status.textContent='Drop one .glb file to preview.';return;}
   void loadGlb(files[0]);
  });
  const drop=el('div','item-bundle-drop','Drop a finished .bundle here');drop.setAttribute('aria-label','Drop a compiled item bundle');const choose=button('Choose bundle',()=>run(async()=>{const result=check(await window.spt.browseItemBundle());if(!result.canceled)await showCandidate(result);}),'choose-item-bundle');drop.append(choose);const info=el('div','item-bundle-info');bundle.append(el('p','editor-hint','For a different model, build one static item prefab in the compatible EFT SDK and import its self-contained Windows bundle.'),exportAsset,assetFeedback,assetHint,localPanel,drop,info);workflow.append(bundle);
  const use=button('Use this model',()=>{if(!candidate)return;draft.asset=structuredClone(candidate);candidate=null;use.hidden=true;heading.textContent='Current applied model';currentText();status.textContent='Appearance selected for this item. Save to server to install it in game.';changed();},'use-item-bundle');use.hidden=true;importStep.insertBefore(use,recolor.nextSibling);root.append(model,workflow);parent.append(root);
  const check=result=>{if(!result?.ok)throw Error(result?.message||'The appearance operation failed.');return result;};const input=()=>({sourceId:draft.cloneFrom,itemId:draft.id,asset:draft.asset||null});
  function currentText(){current.textContent=draft.asset?'Custom model: '+draft.asset.bundleKey:'Using the original item model.';restore.hidden=!draft.asset;}
  async function exportTextures(textureKind){exportFeedback.textContent='Exporting '+textureKind+' textures…';await run(async()=>{const result=check(await window.spt.exportItemAppearance({...input(),itemName:draft.name,textureKind,projectId:project?.projectId||null}));project=result;localStorage.setItem(key,result.projectId);renderProject();exportFeedback.textContent=`${textureKind==='diffuse'?'Diffuse':'Gloss'} textures exported to ${result.folder}.`;status.textContent=`${textureKind==='diffuse'?'Diffuse':'Gloss'} texture export ready. ${result.diffuseCount||0} diffuse and ${result.glossCount||0} gloss map(s) are available in the organized item folder.`;});}
  function renderProject(){projectPath.textContent=project?.folder||'No texture project exported for this item yet.';for(const b of [openEdit,openRoot,recolor])b.disabled=!project||busy;}
  async function openFolder(edit){if(!project)return;try{check(await window.spt.openAppearanceProject({projectId:project.projectId,edit}));}catch(error){status.textContent=error.message;}}
  async function run(action){if(busy)return;busy=true;for(const b of [choose,chooseGlb,exportDiffuse,exportGloss,recolor,exportAsset])b.disabled=true;status.textContent='Processing appearance files...';try{await action();}catch(error){if(!disposed){status.textContent=error.message;exportFeedback.textContent=error.message;assetFeedback.textContent=error.message;}}finally{if(!disposed){busy=false;choose.disabled=!bundleSupported;exportDiffuse.disabled=!supported;exportGloss.disabled=!supported;exportAsset.disabled=false;chooseGlb.disabled=false;renderProject();}}}
  function newViewer(){return window.createCharacterViewer(preview,{itemPreview:true,onViewChange:state=>{
   viewState=state;const direction=state.position.map((v,i)=>v-state.target[i]),length=Math.hypot(...direction);let name='perspective';
   for(const [axis,positive,negative]of [[0,'right','left'],[1,'top','bottom'],[2,'front','back']])if(Math.abs(direction[axis])/length>.995)name=direction[axis]>0?positive:negative;
   viewSelect.value=name;try{localStorage.setItem(viewKey,JSON.stringify(state));}catch{}
  }});}
  function readyViewer(instance){instance.setSuspended(!visible);preview.dataset.loaded='true';previewButtons.forEach(b=>b.disabled=false);}
  async function display(data,id){
   if(disposed)return;
   const previous=viewState;previewButtons.forEach(b=>b.disabled=true);viewer?.dispose();viewer=null;preview.replaceChildren();preview.dataset.loaded='false';
   delete preview.dataset.glbMeshCount;delete preview.dataset.glbTextureCount;
   if(!data){preview.textContent='A preview is not available for this model.';return;}
   const instance=viewer=newViewer();await instance.show(data,id);
   if(disposed||viewer!==instance)return;
   instance.restoreItemView(previous);readyViewer(instance);
  }
  async function loadGlb(file){
   if(disposed||busy)return;
   busy=true;chooseGlb.disabled=show.disabled=restore.disabled=use.disabled=true;
   status.textContent='Loading '+file.name+' for preview...';
   const sequence=++serial;
   try{
    if(!viewer){preview.replaceChildren();viewer=newViewer();}
    const instance=viewer,shown=await instance.showGlb(file,'local-glb-'+sequence);
    if(!shown||disposed||viewer!==instance||serial!==sequence)return;
    candidate=null;use.hidden=true;info.replaceChildren();heading.textContent='Local GLB preview';
    current.textContent=file.name+' (preview only, not applied)';
    status.textContent='Previewing '+file.name+'. Your item and saved model are unchanged.';
    loaded=true;readyViewer(instance);
   }catch(error){if(!disposed&&serial===sequence){status.textContent=error.message;if(!loaded)void loadApplied().then(()=>{if(!disposed&&serial===sequence+1)status.textContent=error.message;});}}
   finally{if(!disposed){busy=false;chooseGlb.disabled=show.disabled=restore.disabled=use.disabled=false;}}
  }
  async function loadApplied(){const sequence=++serial;currentText();heading.textContent='Current applied model';status.textContent='Loading applied model...';try{const result=check(draft.asset?await window.spt.getItemBundle(draft.asset):await window.spt.previewItemAppearance(input()));if(disposed||sequence!==serial)return;await display(result.preview,draft.asset?.sha256||draft.cloneFrom);if(disposed||sequence!==serial)return;loaded=true;status.textContent=supported?'Applied model loaded. Follow the steps to make a recolor.':'Preview only. Recolors currently support static loot items, storage cases and backpacks; other wearable gear and weapons are not supported yet.';}catch(error){if(!disposed&&sequence===serial){preview.textContent='The current model could not be previewed.';status.textContent=error.message;}}}
  async function showCandidate(result){if(disposed)return;serial++;candidate=result.asset;info.replaceChildren();const select=el('select','workspace-input');select.id='item-bundle-prefab';select.setAttribute('aria-label','Item prefab in imported bundle');const option=el('option','',result.prefab);option.value=result.prefab;select.append(option);info.append(select);for(const warning of result.warnings||[])info.append(el('p','item-bundle-warning',warning));heading.textContent='Preview of new appearance';current.textContent='Not applied yet. Choose Use this model to attach this appearance to the item.';use.hidden=false;await display(result.preview,result.asset.sha256);if(!disposed)use.scrollIntoView({block:"nearest"});}
  drop.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('is-dragging');});drop.addEventListener('dragleave',()=>drop.classList.remove('is-dragging'));drop.addEventListener('drop',event=>{event.preventDefault();drop.classList.remove('is-dragging');const files=[...event.dataTransfer.files];if(files.length!==1){status.textContent='Drop one .bundle file.';return;}void run(async()=>{await showCandidate(check(await window.spt.importItemBundle(files[0])));});});
  void window.spt.getItemDetails(draft.cloneFrom).then(result=>{if(disposed)return;if(result.ok){supported=result.item.recolorSupported!==false;bundleSupported=result.item.assetImportSupported!==false;choose.disabled=!bundleSupported||busy;exportAsset.disabled=busy;exportDiffuse.disabled=!supported||busy;exportGloss.disabled=!supported||busy;bundle.hidden=false;}});
  const projectId=localStorage.getItem(key);if(projectId)void window.spt.getAppearanceProject(projectId).then(result=>{if(disposed)return;if(result.ok&&result.itemIdentity===draft.id&&result.sourceId===draft.cloneFrom&&result.baseAsset===(draft.asset?.sha256||null)){project=result;renderProject();}else{localStorage.removeItem(key);exportFeedback.textContent=result?.code==='stale-project'?result.message:'The saved texture project belongs to a different model. Export new textures to start a project for this model.';}});renderProject();currentText();
  const dispose=()=>{disposed=true;serial++;viewer?.dispose();};dispose.setVisible=value=>{visible=value;viewer?.setSuspended(!value);if(value&&!loaded&&!busy)void loadApplied();};return dispose;
 };
})();
