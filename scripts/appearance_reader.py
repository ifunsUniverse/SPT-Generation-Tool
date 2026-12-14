"""Item appearance projects: original preview, lossless color export and isolated bundle variants."""
import base64,hashlib,json,re,shutil,struct,uuid
from pathlib import Path
import UnityPy
from PIL import Image

GLOBAL={'shaders','cubemaps','defaultmaterial'}
def preview(reader,key):
    meshes=reader.export(key,'item')
    if not meshes:raise ValueError('No supported model geometry was found.')
    arrays=[list(struct.unpack('<'+'f'*(len(base64.b64decode(m['positions']))//4),base64.b64decode(m['positions']))) for m in meshes]
    minimum=[min(a[i] for a in arrays for i in range(axis,len(a),3)) for axis in range(3)]
    maximum=[max(a[i] for a in arrays for i in range(axis,len(a),3)) for axis in range(3)]
    scale=2/max(1e-6,max(maximum[i]-minimum[i] for i in range(3)))
    for mesh,a in zip(meshes,arrays):
        values=[(v-(minimum[i%3]+maximum[i%3])/2)*scale for i,v in enumerate(a)]
        mesh['positions']=base64.b64encode(struct.pack('<'+'f'*len(values),*values)).decode('ascii');mesh.pop('skin',None)
    return {'meshes':meshes,'textures':reader.textures,'warnings':reader.warnings}

def environment(source,Reader):
    env=UnityPy.Environment()
    for entry in source['files']:env.load_file(entry['file'])
    reader=Reader.__new__(Reader);reader.root=Path(source['files'][-1]['file']).parent;reader.manifest={};reader.environments={source['rootKey']:env};reader.textures={};reader.warnings=[];reader.head_anchor=None
    return env,reader

TEXTURE_SLOTS={
    'diffuse':{'_MainTex','_BaseMap','_BaseColorMap'},
    # Tarkov materials vary by Unity version. These are the map slots that carry
    # smoothness, specularity, metallic and gloss information rather than color.
    'gloss':{'_MetallicGlossMap','_SpecGlossMap','_SpecMap','_GlossMap','_SmoothnessMap','_MaskMap'},
    'normal':{'_BumpMap','_NormalMap','_NormalTexture'}
}

def editable_textures(env,key,kind):
    textures={}
    allowed=TEXTURE_SLOTS[kind]
    for obj in env.objects:
        if obj.type.name!='Material':continue
        # Select only materials reachable through the item renderer, below.
    for obj in env.objects:
        if obj.type.name not in ['MeshRenderer','SkinnedMeshRenderer']:continue
        if not any(a.type.name=='AssetBundle' and a.read().m_Name.lower()==key.lower() for a in obj.assets_file.objects.values() if a.type.name=='AssetBundle'):continue
        for pointer in obj.read().m_Materials:
            try:material=pointer.deref_parse_as_object()
            except Exception:continue
            for slot,entry in material.m_SavedProperties.m_TexEnvs:
                if str(slot) not in allowed or not entry.m_Texture:continue
                texture=entry.m_Texture.deref_parse_as_object();identity=(texture.object_reader.assets_file.name,str(texture.object_reader.path_id))
                textures[identity]=texture
    return textures

def structure_fingerprint(env):
    # Preserve all serialized rigging, transforms, colliders and mesh data.
    # Only texture payloads and AssetBundle identity are allowed to change.
    files=[]
    for bundle in env.files.values():
        if not hasattr(bundle,'files'):continue
        digest=hashlib.sha256()
        for serialized in bundle.files.values():
            if not hasattr(serialized,'objects'):continue
            for obj in sorted(serialized.objects.values(),key=lambda value:value.path_id):
                if obj.type.name in ['Texture2D','AssetBundle']:continue
                data=re.sub(rb'cab-[a-f0-9]{32}',b'CAB-'+b'0'*32,obj.get_raw_data(),flags=re.I)
                digest.update((obj.type.name+':'+str(obj.path_id)+':').encode());digest.update(data)
        files.append(digest.hexdigest())
    return hashlib.sha256(''.join(sorted(files)).encode()).hexdigest()

def operation(request,output,Reader):
    action=request['action'];source=request['source'];env,reader=environment(source,Reader)
    if action=='preview':
        bundle=next(o.read() for o in env.objects if o.type.name=='AssetBundle' and o.read().m_Name==source['rootKey'])
        prefabs=[str(name) for name,entry in bundle.m_Container if entry.asset.deref().type.name=='GameObject']
        result={'preview':preview(reader,source['rootKey']),'warnings':reader.warnings,'prefab':prefabs[0] if len(prefabs)==1 else None,'unityVersion':next(o.assets_file.unity_version for o in env.objects),'platform':19}
    elif action=='raid-preview':
        variants=reader.export_authoring(source['rootKey'], recenter=False)
        meshes=variants.get('loot') or variants.get('wearable')
        if not meshes:raise ValueError('No visible native item meshes were found.')
        result={'preview':{'meshes':meshes,'textures':reader.textures,'warnings':reader.warnings},
                'nativeScale':True,'variant':'loot' if variants.get('loot') else 'wearable'}
    elif action=='blender-export':
        from blender_export import export_glb
        variants=reader.export_authoring(source['rootKey'])
        primary='wearable' if 'wearable' in variants else 'loot'
        if primary not in variants:raise ValueError('No visible high-detail item meshes were found for Blender export.')
        result=export_glb(reader,source['rootKey'],request['destination'],variants[primary])
        result['primaryVariant']=primary
        result['variants']={primary:result['meshCount']}
        for variant,meshes in variants.items():
            if variant==primary:continue
            destination=Path(request['destination']).with_name(variant.title()+' item.glb')
            alternate=export_glb(reader,source['rootKey'],destination,meshes)
            result['variants'][variant]=alternate['meshCount']
        maps=[];maps_root=Path(request['destination']).parent/'Original maps'
        for kind in ('diffuse','gloss','normal'):
            for (asset,pid),texture in editable_textures(env,source['rootKey'],kind).items():
                identity=hashlib.sha256((asset+pid).encode()).hexdigest()[:10]
                name=re.sub('[^a-zA-Z0-9_-]','_',texture.m_Name)[:70]+'-'+identity+'.png'
                target=maps_root/kind/name;target.parent.mkdir(parents=True,exist_ok=True)
                texture.image.save(target)
                maps.append({'kind':kind,'name':name})
        result['originalMaps']=maps
    elif action=='export':
        root=Path(request['project']);kind=request.get('textureKind','diffuse')
        if kind not in TEXTURE_SLOTS:raise ValueError('Choose either diffuse or gloss textures.')
        textures=editable_textures(env,source['rootKey'],kind)
        if not textures:raise ValueError(f'No editable {kind} textures were found on this model.')
        original=root/'Textures'/kind/'Original';edit=root/'Textures'/kind/'Edit';original.mkdir(parents=True,exist_ok=True);edit.mkdir(parents=True,exist_ok=True)
        records=[]
        for (asset,pid),texture in textures.items():
            identity=hashlib.sha256((asset+pid).encode()).hexdigest()[:10];name=re.sub('[^a-zA-Z0-9_-]','_',texture.m_Name)[:70]+'-'+identity+'.png'
            image=texture.image.convert('RGBA');image.save(original/name);image.save(edit/name)
            records.append({'kind':kind,'asset':asset,'pathId':pid,'name':name,'width':image.width,'height':image.height,'originalHash':hashlib.sha256((original/name).read_bytes()).hexdigest()})
        source_copy={'rootKey':source['rootKey'],'files':[]}
        for i,entry in enumerate(source['files']):
            destination=root/'GameModel'/'Original'/'Bundles'/str(i);destination.parent.mkdir(parents=True,exist_ok=True)
            if Path(entry['file']).resolve()!=destination.resolve():shutil.copyfile(entry['file'],destination)
            source_copy['files'].append({**entry,'file':str(destination),'sha256':hashlib.sha256(destination.read_bytes()).hexdigest()})
        result={'source':source_copy,'textures':records,'folder':str(root)}
        project_file=root/'project.json';previous=json.loads(project_file.read_text(encoding='utf8')) if project_file.exists() else {'version':2,'itemId':request['itemId'],'textures':[]}
        keys={(record.get('kind'),record['asset'],record['pathId']) for record in records};previous['textures']=[record for record in previous.get('textures',[]) if (record.get('kind'),record['asset'],record['pathId']) not in keys]+records
        previous['instructions']='Edit the exported PNGs in Textures/diffuse/Edit or Textures/gloss/Edit using GIMP. Keep dimensions unchanged and export as PNG. Diffuse alpha is preserved; gloss RGBA channels are all editable.'
        project_file.write_text(json.dumps(previous,indent=2),encoding='utf8')
        (root/'README.txt').write_text('1. Export Diffuse Texture and/or Export Gloss Texture from SPT Generation Tool.\n2. Open the matching Textures/<type>/Edit folder in GIMP.\n3. Use Export As to overwrite the PNG files (XCF is not imported) and keep dimensions unchanged.\n4. Diffuse texture alpha is preserved. Gloss texture RGBA channels are editable.\n5. Return to Model & Appearance, click Import recolor, inspect the preview, then Use this model and Save to server.\n\nTextures/ = editable source maps. GameModel/ = exported original bundles. Build/ = generated bundles.\n',encoding='utf8')
    elif action=='recolor':
        root=Path(request['project']);changed=0;edited={};original_structure=structure_fingerprint(env)
        for entry in source['files']:
            if hashlib.sha256(Path(entry['file']).read_bytes()).hexdigest()!=entry['sha256']:raise ValueError('An Original bundle changed. Export a new project instead of editing Original files.')
        lookup={(o.assets_file.name,str(o.path_id)):o for o in env.objects if o.type.name=='Texture2D'}
        for record in request['textures']:
            kind=record.get('kind','diffuse')
            if kind not in TEXTURE_SLOTS:raise ValueError('The texture project has an unsupported texture type.')
            if hashlib.sha256((root/'Textures'/kind/'Original'/record['name']).read_bytes()).hexdigest()!=record['originalHash']:raise ValueError('An Original texture changed. Export a new project instead of editing Original files.')
            original=Image.open(root/'Textures'/kind/'Original'/record['name']).convert('RGBA');image=Image.open(root/'Textures'/kind/'Edit'/record['name']).convert('RGBA')
            if image.size!=(record['width'],record['height']):raise ValueError('Keep the original texture dimensions for '+record['name'])
            if kind=='diffuse':image.putalpha(original.getchannel('A'))
            if image.tobytes()==original.tobytes():continue
            texture=lookup[(record['asset'],record['pathId'])].read();texture.set_image(image,target_format=4,mipmap_count=max(1,texture.m_MipCount or 1));texture.save();edited[(record['asset'],record['pathId'])]=texture;changed+=1
        if not changed:raise ValueError('No texture changes found. Export the edited PNGs from GIMP into Textures/diffuse/Edit or Textures/gloss/Edit first.')
        build_id=request['buildId'];keymap={entry['key']:'sptgen/recolors/'+request['itemId']+'/'+build_id+'/'+str(i)+'.bundle' for i,entry in enumerate(source['files'])}
        cabmap={}
        for entry in source['files']:
            bundle=next(value for value in env.files.values() if getattr(value,'name','')==entry['file'] or getattr(value,'name','')==Path(entry['file']).name)
            for name in bundle.files:
                for cab in re.findall(r'cab-[a-f0-9]{32}',name,re.I):cabmap[cab.lower()]='CAB-'+hashlib.sha256((build_id+cab.lower()).encode()).hexdigest()[:32]
        def rename(text):return re.sub(r'cab-[a-f0-9]{32}',lambda match:cabmap.get(match.group(0).lower(),match.group(0)),text,flags=re.I)
        files=[];target=root/'Build'/build_id;target.mkdir(parents=True)
        # UnityPy environments retain the root file names as keys.
        for entry in source['files']:
            bundle=next(value for value in env.files.values() if getattr(value,'name','')==entry['file'] or getattr(value,'name','')==Path(entry['file']).name)
            for value in list(bundle.files.values()):
                if not hasattr(value,'objects'):continue
                for external in value.externals:external.path=rename(external.path)
                for obj in list(value.objects.values()):
                    if obj.type.name=='AssetBundle':
                        data=obj.read();data.m_Name=keymap[entry['key']];data.m_AssetBundleName=keymap[entry['key']];data.m_Dependencies=[rename(dep) for dep in data.m_Dependencies];data.save()
                    elif obj.type.name in ['Texture2D','Mesh']:
                        data=edited.get((obj.assets_file.name,str(obj.path_id))) or obj.read();stream=getattr(data,'m_StreamData',None)
                        if stream and stream.path:
                            stream.path=rename(stream.path);data.save()
                        elif (obj.assets_file.name,str(obj.path_id)) in edited:data.save()
                value.name=rename(value.name)
            bundle.files={rename(name):value for name,value in bundle.files.items()}
            out=target/(str(len(files))+'.bundle');out.write_bytes(bundle.save(packer='lz4'))
            files.append({'key':keymap[entry['key']],'file':str(out),'dependencyKeys':[keymap.get(dep,dep) for dep in entry.get('dependencyKeys',[])]})
        result={'source':{'rootKey':keymap[source['rootKey']],'files':files},'changedTextures':changed}
        newenv,newreader=environment(result['source'],Reader)
        if structure_fingerprint(newenv)!=original_structure:raise ValueError('Recolor verification failed: model structure changed. The recolor was not applied.')
        result['structureHash']=original_structure;result['structureVerified']=True;result['preview']=preview(newreader,result['source']['rootKey'])
    else:raise ValueError('Unknown appearance operation.')
    Path(output).write_text(json.dumps(result,separators=(',',':')),encoding='utf8')
