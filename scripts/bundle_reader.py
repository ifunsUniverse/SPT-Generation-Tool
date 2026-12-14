"""Inspect self-contained item bundles without running their scripts."""
import json
from pathlib import Path
import UnityPy

def inspect_bundle(request, output, Reader):
    source=Path(request['file'])
    env=UnityPy.load(str(source))
    bundles=[o.read() for o in env.objects if o.type.name=='AssetBundle']
    if len(bundles)!=1: raise ValueError('Choose a Unity AssetBundle containing one bundle, not a model or archive.')
    bundle=bundles[0]
    if bundle.m_IsStreamedSceneAssetBundle: raise ValueError('Scene bundles are not supported. Build an item prefab bundle.')
    prefabs=[]
    for name,entry in bundle.m_Container:
        try:
            obj=entry.asset.deref()
            if obj.type.name=='GameObject': prefabs.append(str(name))
        except Exception: pass
    prefabs=list(dict.fromkeys(prefabs))
    first=next(iter(env.objects));version=first.assets_file.unity_version
    platform=int(first.assets_file.target_platform)
    dependencies=list(bundle.m_Dependencies or [])
    warnings=['The preview approximates materials. EFT components, physics, shaders and item behavior must be tested in game.']
    if len(prefabs)!=1: raise ValueError('Build a bundle with exactly one item prefab. This iteration does not support multiple prefab choices.')
    if platform!=19: raise ValueError('Build this bundle for Windows 64-bit in Unity.')
    if dependencies: raise ValueError('This bundle has external bundle dependencies. Rebuild as a self-contained bundle for this iteration.')
    if any(o.type.name=='SkinnedMeshRenderer' for o in env.objects): raise ValueError('Rigged character and wearable bundles are not supported in this first item-import iteration.')
    if not str(version).startswith('2022.3.'): raise ValueError('This SPT installation uses Unity 2022.3. Build with its compatible EFT SDK (2022.3.43f1 recommended).')
    # Reuse the existing mesh decoder, with this bundle as its sole environment.
    reader=Reader.__new__(Reader)
    reader.root=source.parent;reader.manifest={};reader.environments={bundle.m_Name:env};reader.textures={};reader.warnings=[];reader.head_anchor=None
    model=None
    try:
        meshes=reader.export(bundle.m_Name,'item')
        if meshes:
            import base64,struct
            arrays=[list(struct.unpack('<'+'f'*(len(base64.b64decode(m['positions']))//4),base64.b64decode(m['positions']))) for m in meshes]
            minimum=[min(a[i] for a in arrays for i in range(axis,len(a),3)) for axis in range(3)]
            maximum=[max(a[i] for a in arrays for i in range(axis,len(a),3)) for axis in range(3)]
            scale=2/max(maximum[i]-minimum[i] for i in range(3))
            for mesh,a in zip(meshes,arrays):
                a=[(v-(minimum[i%3]+maximum[i%3])/2)*scale for i,v in enumerate(a)]
                mesh['positions']=base64.b64encode(struct.pack('<'+'f'*len(a),*a)).decode('ascii')
                mesh.pop('skin',None)
            model={'meshes':meshes,'textures':reader.textures,'warnings':reader.warnings}
        else: warnings.append('No supported mesh was found for the preview. Check the prefab in Unity.')
    except Exception as error: warnings.append('Preview unavailable: '+str(error)[:160])
    result={'bundleKey':bundle.m_Name,'prefab':prefabs[0],'unityVersion':version,'platform':platform,'dependencies':dependencies,'warnings':warnings+reader.warnings,'preview':model}
    Path(output).write_text(json.dumps(result,separators=(',',':')),encoding='utf8')
    return result
