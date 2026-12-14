"""Read-only, socket-aware weapon component extraction. No game assets are modified."""
import base64,json,struct,math,io
from PIL import Image
from pathlib import Path
import UnityPy
from UnityPy.classes.PPtr import PPtr

def components(request,output,Reader):
    # Imported lazily so the normal character reader remains unchanged.
    from importlib import import_module
    import sys
    module=sys.modules.get('__main__')
    if not hasattr(module,'world_transform'):
        module=import_module('model-reader')
    world,inverse,multiply=module.world_transform,module.inverse,module.multiply
    mirror=[[-1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]
    env=UnityPy.Environment();loaded=set()
    for entry in request['entries']:
        for file in entry['source']['files']:
            if file['file'] not in loaded:env.load_file(file['file']);loaded.add(file['file'])
    reader=Reader.__new__(Reader);reader.environments={e['source']['rootKey']:env for e in request['entries']};reader.textures={};reader.warnings=[];reader.head_anchor=None
    result={}
    def key(o):return(o.assets_file.name,o.path_id)
    def transform(g):return next(c.component.deref_parse_as_object() for c in g.m_Component if c.component and c.component.deref().type.name=='Transform')
    def hierarchy(root):
        objects=set();transforms=[]
        def visit(t,is_root=False):
            g=t.m_GameObject.deref_parse_as_object()
            if not is_root and not g.m_IsActive:return
            objects.add(key(g.object_reader));transforms.append(t)
            for c in g.m_Component:
                if c.component:objects.add(key(c.component.deref()))
            for child in t.m_Children:visit(child.deref_parse_as_object())
        visit(transform(root),True);return objects,transforms
    for entry in request['entries']:
        try:
            bundle=entry['source']['rootKey']
            # Mod bundle keys can include directories while the serialized
            # AssetBundle name is only a filename. Resolve the actual loaded file.
            root_file=next(f['file'] for f in entry['source']['files'] if f['key']==bundle)
            loaded_file=env.files[root_file]
            own_objects=[o for file in loaded_file.files.values() if hasattr(file,'objects') for o in file.objects.values()]
            asset=next((o.read() for o in own_objects if o.type.name=='AssetBundle'),None)
            if asset is None:raise ValueError('The model bundle has no AssetBundle metadata.')
            prefabs=[(str(name),value.asset.deref_parse_as_object()) for name,value in asset.m_Container if value.asset and value.asset.deref().type.name=='GameObject']
            # Weapon containers can reference their model prefab through a
            # MonoBehaviour rather than containing it in the transform hierarchy.
            for name,container in list(prefabs):
                for c in container.m_Component:
                    if not c.component or c.component.deref().type.name!='MonoBehaviour':continue
                    mb=c.component.deref()
                    try:tree=mb.read_typetree()
                    except Exception:continue
                    pointer=tree.get('_weaponObject')
                    if pointer and pointer.get('m_PathID'):
                        model=PPtr(**pointer,assetsfile=mb.assets_file).deref_parse_as_object()
                        prefabs.append((name+'#weapon-model',model))
            def score(pair):
                name=pair[0].lower()
                return (1000 if name.endswith('#weapon-model') else 100 if name.endswith('_model.generated.prefab') else 60 if name.endswith('.generated.prefab') else 50)-('simple' in name)*100-('container' in name)*80
            meshes=[]
            for prefab,root in sorted(prefabs,key=score,reverse=True):
                allowed,transforms=hierarchy(root);meshes=reader.export(bundle,'weapon',object_keys=allowed,weapon=True)
                if meshes:break
            if not meshes:raise ValueError('No supported visible prefab geometry.')
            local=multiply(multiply(mirror,inverse(world(root))),mirror)
            normal_matrix=inverse(local)
            def convert(values,m):return[sum(m[i][j]*values[j] for j in range(3))+m[i][3] for i in range(3)]
            for mesh in meshes:
                raw=base64.b64decode(mesh['positions']);a=struct.unpack('<'+'f'*(len(raw)//4),raw);values=[]
                for i in range(0,len(a),3):values.extend(convert(a[i:i+3],local))
                mesh['positions']=base64.b64encode(struct.pack('<'+'f'*len(values),*values)).decode('ascii');mesh.pop('skin',None)
                if mesh.get('normals'):
                    # The renderer export has Unity-to-viewer normals, but they
                    # still need the inverse transpose of this prefab rebase.
                    normals=base64.b64decode(mesh['normals'])
                    values=[]
                    for normal in struct.iter_unpack('<fff',normals):
                        v=[sum(normal_matrix[j][i]*normal[j] for j in range(3)) for i in range(3)]
                        length=math.sqrt(sum(x*x for x in v)) or 1.0
                        values.extend(x/length for x in v)
                    mesh['normals']=base64.b64encode(struct.pack('<'+'f'*len(values),*values)).decode('ascii')
            slots={}
            for t in transforms:
                g=t.m_GameObject.deref_parse_as_object();name=g.m_Name
                if name.startswith('mod_'):
                    slots.setdefault(name,multiply(multiply(local,mirror),multiply(world(g),mirror)))
            root_mount=next((multiply(multiply(local,mirror),multiply(world(t.m_GameObject.deref_parse_as_object()),mirror)) for t in transforms if t.m_GameObject.deref_parse_as_object().m_Name=='Weapon_root'),None)
            # ContainerCollectionView.SlotView.InsertItem uses ModPlacer when
            # present, otherwise a +90 degree X rotation on every inserted mod.
            position={'x':0,'y':0,'z':0};rotation={'x':90,'y':0,'z':0};scale={'x':1,'y':1,'z':1}
            for c in root.m_Component:
                if not c.component or c.component.deref().type.name!='MonoBehaviour':continue
                try:
                    tree=c.component.deref().read_typetree()
                    if all(k in tree for k in ['ModPosition','ModRotation','ModScale']):
                        position,rotation,scale=tree['ModPosition'],tree['ModRotation'],tree['ModScale'];break
                except Exception:pass
            x,y,z=[math.radians(rotation[k]) for k in ['x','y','z']]
            rx=[[1,0,0,0],[0,math.cos(x),-math.sin(x),0],[0,math.sin(x),math.cos(x),0],[0,0,0,1]]
            ry=[[math.cos(y),0,math.sin(y),0],[0,1,0,0],[-math.sin(y),0,math.cos(y),0],[0,0,0,1]]
            rz=[[math.cos(z),-math.sin(z),0,0],[math.sin(z),math.cos(z),0,0],[0,0,1,0],[0,0,0,1]]
            mount=multiply(multiply(ry,rx),rz)
            for i,k in enumerate(['x','y','z']):
                mount[i][3]=position[k]
                for j,axis in enumerate(['x','y','z']):mount[i][j]*=scale[axis]
            mount=multiply(multiply(mirror,mount),mirror)
            used={m.get('map') for mesh in meshes for m in mesh['materials'] if m.get('map')}
            textures={k:v for k,v in reader.textures.items() if k in used};small={}
            for k,url in textures.items():
                image=Image.open(io.BytesIO(base64.b64decode(url.split(',',1)[1])));image.thumbnail((512,512));buffer=io.BytesIO();image.save(buffer,format='PNG');small[k]='data:image/png;base64,'+base64.b64encode(buffer.getvalue()).decode('ascii')
            result[entry['id']]={'meshes':meshes,'textures':textures,'texturesSmall':small,'slots':slots,'mount':mount,'rootMount':root_mount,'prefab':prefab}
        except Exception as error:result[entry['id']]={'error':str(error) or type(error).__name__}
    Path(output).write_text(json.dumps({'components':result},separators=(',',':')),encoding='utf8')
