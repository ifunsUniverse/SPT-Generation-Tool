"""Read-only EFT bundle reader. Emits local preview geometry; never changes game assets."""
import base64
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import struct
import sys
import zlib

import UnityPy
from UnityPy.export import Texture2DConverter  # Load native texture support at startup.
from UnityPy.helpers.MeshHelper import MeshHandler
from animation_reader import export_animations, normalize_skin

VERSION = 7


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def packed(values, fmt="f"):
    return base64.b64encode(struct.pack("<" + str(len(values)) + fmt, *values)).decode("ascii")


def identity():
    return [[float(i == j) for j in range(4)] for i in range(4)]


def multiply(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def inverse(m):
    rows = [list(m[i]) + identity()[i] for i in range(4)]
    for col in range(4):
        pivot = max(range(col, 4), key=lambda r: abs(rows[r][col]))
        rows[col], rows[pivot] = rows[pivot], rows[col]
        scale = rows[col][col]
        if abs(scale) < 1e-10:
            raise ValueError("Invalid character bind pose")
        rows[col] = [v / scale for v in rows[col]]
        for r in range(4):
            if r != col:
                scale = rows[r][col]
                rows[r] = [v - scale * w for v, w in zip(rows[r], rows[col])]
    return [r[4:] for r in rows]


def transform_matrix(t):
    q = t.m_LocalRotation
    x, y, z, w = q.x, q.y, q.z, q.w
    s = t.m_LocalScale
    m = [[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w), t.m_LocalPosition.x],
         [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w), t.m_LocalPosition.y],
         [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y), t.m_LocalPosition.z],
         [0, 0, 0, 1]]
    for i in range(3):
        for j, scale in enumerate([s.x, s.y, s.z]):
            m[i][j] *= scale
    return m


def world_transform(game_object):
    t = next(c.component.deref_parse_as_object() for c in game_object.m_Component
             if c.component and c.component.deref().type.name == "Transform")
    chain = []
    while t:
        chain.append(transform_matrix(t))
        t = t.m_Father.deref_parse_as_object() if t.m_Father else None
    m = identity()
    for local in reversed(chain):
        m = multiply(m, local)
    return m


def point(m, v):
    return [sum(m[i][j] * v[j] for j in range(3)) + m[i][3] for i in range(3)]


class Reader:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.manifest = read_json(self.root / "Windows.json")
        self.environments = {}
        self.textures = {}
        self.warnings = []
        self.head_anchor = None

    def bundle_path(self, name):
        name = name.replace("\\", "/").lower()
        path = (self.root / name).resolve()
        if not path.is_relative_to(self.root) or name not in self.manifest:
            raise ValueError("Asset is outside the installed game manifest")
        return path

    def environment(self, name):
        if name in self.environments:
            return self.environments[name]
        env = UnityPy.Environment()
        loaded = set()

        def load(bundle):
            if bundle in loaded or bundle in ["shaders", "cubemaps", "defaultmaterial"]:
                return
            loaded.add(bundle)
            for dep in self.manifest.get(bundle, {}).get("Dependencies", []):
                load(dep)
            env.load_file(str(self.bundle_path(bundle)))
        load(name)
        self.environments[name] = env
        return env

    def texture(self, ptr):
        obj = ptr.deref_parse_as_object()
        key = str(obj.object_reader.assets_file.name) + str(obj.object_reader.path_id)
        texture_id = hashlib.sha256(key.encode()).hexdigest()[:24]
        if texture_id not in self.textures:
            image = obj.image
            if not getattr(self, 'authoring', False):
                image.thumbnail((2048, 2048))
            output = io.BytesIO()
            # PNG preserves cutout masks used by eyes, hair, and equipment.
            image.save(output, format="PNG")
            self.textures[texture_id] = "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")
        return texture_id

    def material(self, ptr):
        if not ptr:
            return {"color": [0.6, 0.6, 0.6], "name": "Unassigned material"}
        mat = ptr.deref_parse_as_object()
        colors = dict(mat.m_SavedProperties.m_Colors)
        color = colors.get("_Color")
        result = {"name": mat.m_Name, "color": [color.r, color.g, color.b] if color else [1, 1, 1]}
        for key, value in mat.m_SavedProperties.m_TexEnvs:
            if str(key) == "_MainTex" and value.m_Texture:
                try:
                    result["map"] = self.texture(value.m_Texture)
                    tex = value.m_Texture.deref_parse_as_object()
                    settings = getattr(tex, 'm_TextureSettings', None)
                    legacy_wrap = getattr(settings, 'm_WrapMode', None)
                    mode_u = getattr(settings, 'm_WrapU', None)
                    mode_v = getattr(settings, 'm_WrapV', None)
                    result['sampling'] = {
                        'wrap': [mode_u if mode_u is not None else legacy_wrap if legacy_wrap is not None else 0,
                                 mode_v if mode_v is not None else legacy_wrap if legacy_wrap is not None else 0],
                        'scale': [value.m_Scale.x, value.m_Scale.y],
                        'offset': [value.m_Offset.x, value.m_Offset.y],
                    }
                except Exception as error:
                    self.warnings.append("A texture could not be decoded: " + mat.m_Name + " (" + str(error)[:140] + ")")
        return result

    def export(self, bundle, part, attachment=None, object_keys=None, weapon=False):
        env = self.environment(bundle)
        # Only renderers belonging to the requested bundle, not its dependencies.
        if object_keys is not None:
            objects = [o for o in env.objects if (o.assets_file.name, o.path_id) in object_keys]
        else:
            objects = [o for o in env.objects if any(
                a.type.name == "AssetBundle" and a.read().m_Name.lower() == bundle.lower()
                for a in o.assets_file.objects.values() if a.type.name == "AssetBundle")]
        if part=='feet':
            from UnityPy.classes.PPtr import PPtr
            for candidate in objects:
                if candidate.type.name!='MonoBehaviour':continue
                try:
                    tree=candidate.read_typetree();pointer=tree.get('_holster')
                    if pointer and pointer.get('m_PathID'):
                        anchor=PPtr(**pointer,assetsfile=candidate.assets_file).deref_parse_as_object();p,q=anchor.m_LocalPosition,anchor.m_LocalRotation
                        self.holster={'anchor':'pistol' if tree.get('_isRightLeg',True) else 'pistolLeft','position':[-p.x,p.y,p.z],'rotation':[q.x,-q.y,-q.z,q.w]};break
                except Exception:continue
        renderers = []
        for obj in objects:
            if obj.type.name not in ["SkinnedMeshRenderer", "MeshRenderer"]:
                continue
            r = obj.read()
            g = r.m_GameObject.deref_parse_as_object()
            if weapon and (not g.m_IsActive or not r.m_Enabled):
                continue
            name = g.m_Name
            lod = re.search(r"lod[_ ]?(\d+)", name, re.I)
            if lod and int(lod.group(1)) != 0:
                continue
            if "shadow" in name.lower():
                continue
            if obj.type.name == "SkinnedMeshRenderer":
                mesh_ptr = r.m_Mesh
            else:
                mesh_ptr = next((c.component.deref_parse_as_object().m_Mesh for c in g.m_Component
                                 if c.component and c.component.deref().type.name == "MeshFilter"), None)
            if mesh_ptr:
                renderers.append((obj, r, g, mesh_ptr.deref_parse_as_object()))
        # Wearables contain a dropped-item copy as well as a rigged character copy.
        if not weapon and any(o.type.name == "SkinnedMeshRenderer" for o, _, _, _ in renderers):
            renderers = [entry for entry in renderers if entry[0].type.name == "SkinnedMeshRenderer"]
        output = []
        seen = set()
        bone_paths = {}
        for candidate in objects:
            if candidate.type.name == 'MonoBehaviour':
                try:
                    tree = candidate.read_typetree()
                    if '_bonePaths' in tree:
                        bone_paths[tree['_skinnedMeshRenderer']['m_PathID']] = tree['_bonePaths']
                except Exception:
                    continue
        for obj, renderer, game_object, mesh in renderers:
            if mesh.object_reader.path_id in seen:
                continue
            seen.add(mesh.object_reader.path_id)
            handler = MeshHandler(mesh)
            handler.process()
            # EFT's skin binder replaces prefab rotations when attaching to the body rig.
            # All rigged meshes share the same Z-up bind space, even when the prefab
            # happens to have an identity transform (pants, armor, backpacks).
            matrix = [[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]] if obj.type.name == "SkinnedMeshRenderer" and not weapon else world_transform(game_object)
            if part == "head" and self.head_anchor is None:
                for mb in objects:
                    if mb.type.name != "MonoBehaviour":
                        continue
                    try:
                        tree = mb.read_typetree()
                        if tree.get("_skinnedMeshRenderer", {}).get("m_PathID") != obj.path_id:
                            continue
                        for name, pose in zip(tree.get("_bonePaths", []), mesh.m_BindPose):
                            if name.endswith("Base HumanHead"):
                                bind = [[getattr(pose, f"e{i}{j}") for j in range(4)] for i in range(4)]
                                anchor = multiply(matrix, inverse(bind))
                                # Equipment prefabs are authored in body-facing axes.
                                # The head bone's local axes differ from those prefab axes.
                                self.head_anchor = identity()
                                for axis in range(3):
                                    self.head_anchor[axis][3] = anchor[axis][3]
                    except Exception:
                        continue
            if part in ["Headwear", "FaceCover", "Eyewear", "Earpiece"] and obj.type.name == "MeshRenderer":
                if self.head_anchor is None:
                    self.warnings.append("Head equipment could not be attached to this skeleton.")
                    continue
                anchor = [row[:] for row in self.head_anchor]
                if attachment:
                    parent_env = self.environment(attachment["bundle"])
                    for transform in parent_env.objects:
                        if transform.type.name == "Transform":
                            transform = transform.read()
                            if transform.m_GameObject.deref_parse_as_object().m_Name == attachment["slot"]:
                                position = transform.m_LocalPosition
                                for axis, value in enumerate([position.x, position.y, position.z]):
                                    anchor[axis][3] += value
                                break
                matrix = multiply(anchor, matrix)
            positions = []
            for vertex in handler.m_Vertices:
                x, y, z = point(matrix, vertex)
                positions.extend([-x, y, z])  # Unity left-handed -> WebGL right-handed
            normals = []
            if handler.m_Normals and len(handler.m_Normals) == len(handler.m_Vertices):
                normal_matrix = inverse(matrix)
                for normal in handler.m_Normals:
                    vector = [sum(normal_matrix[j][i] * normal[j] for j in range(3)) for i in range(3)]
                    vector[0] = -vector[0]
                    length = math.sqrt(sum(value * value for value in vector)) or 1.0
                    normals.extend(value / length for value in vector)
            materials = [self.material(ptr) for ptr in renderer.m_Materials]
            indices = []
            groups = []
            for i, triangles in enumerate(handler.get_triangles()):
                start = len(indices)
                for a, b, c in triangles:
                    indices.extend([a, c, b])
                groups.append({"start": start, "count": len(indices)-start, "materialIndex": min(i, max(0, len(materials)-1))})
            uv = [v for pair in handler.m_UV0 for v in pair[:2]] if handler.m_UV0 else []
            item = {"name": mesh.m_Name, "part": part, "positions": packed(positions),
                           "normals": packed(normals) if normals else '',
                           "uv": packed(uv), "indices": packed(indices, "I"), "groups": groups,
                           "materials": materials or [{"color": [0.6, 0.6, 0.6]}]}
            paths = bone_paths.get(obj.path_id)
            if not weapon and paths and handler.m_BoneWeights and handler.m_BoneIndices:
                path_hashes = {zlib.crc32(path.encode('utf-8')): path for path in paths}
                if mesh.m_BoneNameHashes:
                    paths = [path_hashes[value] for value in mesh.m_BoneNameHashes]
                if len(paths) != len(mesh.m_BindPose):
                    raise ValueError('Character skin and bind-pose bone counts differ.')
                mirror = [[-1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]
                canonical = [[1,0,0,0],[0,0,1,0],[0,-1,0,0],[0,0,0,1]]
                inverses = []
                for pose in mesh.m_BindPose:
                    bind = [[getattr(pose, f'e{i}{j}') for j in range(4)] for i in range(4)]
                    converted = multiply(multiply(multiply(mirror, bind), inverse(canonical)), mirror)
                    inverses.append([v for row in converted for v in row])
                skin_indices, skin_weights = normalize_skin(handler.m_BoneIndices, handler.m_BoneWeights, len(paths))
                item['skin'] = {'paths': paths, 'inverses': inverses,
                                'indices': packed(skin_indices, 'H'), 'weights': packed(skin_weights)}
            elif obj.type.name == 'MeshRenderer' and part in ['Headwear','FaceCover','Eyewear','Earpiece']:
                item['attachTo'] = 'Base HumanHead'
            output.append(item)
        if not output:
            self.warnings.append("No supported character mesh in " + part)
        return output

    def export_authoring(self, bundle, recenter=True):
        """Extract the visible high-detail item renderers without preview rig transforms."""
        env = self.environment(bundle)
        self.authoring = True
        root_files = {o.assets_file for o in env.objects if o.type.name == 'AssetBundle'
                      and o.read().m_Name.lower() == bundle.lower()}
        variants = {'wearable': [], 'loot': []}
        for obj in env.objects:
            if obj.assets_file not in root_files or obj.type.name not in ('MeshRenderer', 'SkinnedMeshRenderer'):
                continue
            renderer = obj.read()
            game_object = renderer.m_GameObject.deref_parse_as_object()
            name = game_object.m_Name
            if not game_object.m_IsActive or not renderer.m_Enabled or re.search(r'lod[_ ]?[1-9]', name, re.I):
                continue
            if re.search(r'shadow|collider', name, re.I):
                continue
            if obj.type.name == 'SkinnedMeshRenderer':
                mesh_ptr = renderer.m_Mesh
            else:
                mesh_ptr = next((c.component.deref_parse_as_object().m_Mesh for c in game_object.m_Component
                                 if c.component and c.component.deref().type.name == 'MeshFilter'), None)
            if not mesh_ptr:
                continue
            mesh = mesh_ptr.deref_parse_as_object()
            handler = MeshHandler(mesh)
            handler.process()
            if not handler.m_Vertices:
                continue
            matrix = world_transform(game_object)
            positions = []
            for vertex in handler.m_Vertices:
                x, y, z = point(matrix, vertex)
                positions.extend((-x, y, z))
            normals = []
            if handler.m_Normals and len(handler.m_Normals) == len(handler.m_Vertices):
                normal_matrix = inverse(matrix)
                for normal in handler.m_Normals:
                    vector = [sum(normal_matrix[j][i] * normal[j] for j in range(3)) for i in range(3)]
                    vector[0] = -vector[0]
                    length = math.sqrt(sum(value * value for value in vector)) or 1.0
                    normals.extend(value / length for value in vector)
            indices, groups = [], []
            for material_index, triangles in enumerate(handler.get_triangles()):
                start = len(indices)
                for a, b, c in triangles:
                    indices.extend((a, c, b))
                groups.append({'start': start, 'count': len(indices) - start, 'materialIndex': material_index})
            if not indices:
                continue
            materials = [self.material(ptr) for ptr in renderer.m_Materials]
            item = {'name': name, 'part': 'item', 'positions': packed(positions),
                    'normals': packed(normals) if normals else '',
                    'uv': packed([value for pair in handler.m_UV0 for value in pair[:2]]) if handler.m_UV0 else '',
                    'indices': packed(indices, 'I'), 'groups': groups,
                    'materials': materials or [{'color': [0.6, 0.6, 0.6]}]}
            # EFT keeps a wearable body mesh and a dropped loot mesh in some
            # bundles. They occupy different spaces and must not be overlaid.
            transform = next((c.component.deref_parse_as_object() for c in game_object.m_Component
                              if c.component and c.component.deref().type.name == 'Transform'), None)
            ancestors = []
            while transform and transform.m_Father:
                transform = transform.m_Father.deref_parse_as_object()
                ancestors.append(transform.m_GameObject.deref_parse_as_object().m_Name.lower())
            if transform:
                root_scale = transform.m_LocalScale
                root_position = transform.m_LocalPosition
                item['nativeRootScale'] = [root_scale.x, root_scale.y, root_scale.z]
                item['nativeRootPosition'] = [root_position.x, root_position.y, root_position.z]
            variant = ('wearable' if 'skin' in ancestors or obj.type.name == 'SkinnedMeshRenderer'
                       else 'loot')
            variants[variant].append(item)
        for meshes in variants.values():
            if not meshes:
                continue
            if not recenter:
                continue
            coordinates = [struct.unpack('<' + 'f' * (len(base64.b64decode(mesh['positions'])) // 4),
                                         base64.b64decode(mesh['positions'])) for mesh in meshes]
            low = [min(value for values in coordinates for value in values[axis::3]) for axis in range(3)]
            high = [max(value for values in coordinates for value in values[axis::3]) for axis in range(3)]
            offset = ((low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2)
            for mesh, values in zip(meshes, coordinates):
                mesh['positions'] = packed([value - offset[index % 3] for index, value in enumerate(values)])
        return {variant: meshes for variant, meshes in variants.items() if meshes}


def main():
    request = read_json(sys.argv[1])
    if len(sys.argv)>3 and sys.argv[3]=='--raid-discover':
        from raid_scene_export import discover_maps
        report = lambda done, total, name: print(json.dumps({'discovery': True, 'done': done, 'total': total, 'location': name}), flush=True)
        print(json.dumps({'maps':discover_maps(request['root'], report)}),flush=True)
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-variant-definition':
        from raid_scene_export import variant_definition
        print(json.dumps({'ok':True,'definition':variant_definition(request)}),flush=True)
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-ui-assets':
        from raid_scene_export import export_ui_assets
        print(json.dumps(export_ui_assets(request['root'], sys.argv[2])),flush=True)
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-projected-decals':
        from raid_scene_export import export_projected_decals
        output = Path(sys.argv[2]).resolve()
        count = 0
        scenes = request.get('scenes', [])
        warnings = []
        for number, scene in enumerate(scenes):
            print(json.dumps({'stage': 'Restoring native map decals', 'scene': scene['name'],
                'operation': 'Reading native projection boxes and atlas textures.',
                'progress': number / max(1, len(scenes)), 'completedScenes': number, 'totalScenes': len(scenes)}), flush=True)
            try:
                count += export_projected_decals(scene, output)
            except (OSError, ValueError, KeyError, AttributeError) as error:
                warnings.append(f"{scene['name']}: {error}")
        print(json.dumps({'ok': True, 'count': count, 'warnings': warnings}), flush=True)
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-metadata':
        from raid_scene_export import export_object_metadata, OBJECT_METADATA_SCHEMA
        output = Path(sys.argv[2]).resolve()
        manifest_file = output/'manifest.json'
        manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
        for number, scene in enumerate(manifest.get('scenes', [])):
            sidecar = output/f"scene-{scene['index']}-objects.json"
            stamp = Path(scene['source']).stat()
            fresh = False
            if sidecar.is_file():
                try:
                    prior = json.loads(sidecar.read_text(encoding='utf-8'))
                    fresh = prior.get('schemaVersion') == OBJECT_METADATA_SCHEMA and prior.get('sourceBytes') == stamp.st_size and abs(prior.get('sourceMtimeMs', 0) - stamp.st_mtime_ns/1_000_000) < 1
                except (OSError, ValueError):
                    pass
            if not fresh:
                print(json.dumps({'stage':'Indexing native objects','operation':scene['name'],
                    'progress':number/max(1,len(manifest['scenes']))}),flush=True)
                export_object_metadata(scene['index'],scene['name'],scene['source'],scene['path'],sidecar)
            scene['metadata'] = str(sidecar)
        temporary = output/'manifest.json.tmp'
        temporary.write_text(json.dumps(manifest,indent=2),encoding='utf-8')
        temporary.replace(manifest_file)
        print(json.dumps({'ok':True,'manifest':str(manifest_file),'metadataScenes':len(manifest['scenes'])}),flush=True)
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-map':
        # Compatibility mode: the original one-process, one-scene-at-a-time extraction.
        from raid_scene_export import map_definition, plan_map, extract_scene, scene_failure, finalize_map
        output = Path(sys.argv[2]).resolve()
        output.mkdir(parents=True, exist_ok=True)
        definition = map_definition(request)
        reused, pending = plan_map(request, output, definition)
        reused_by_index = {entry['index']:entry for entry in reused}
        results = []
        failed = []
        scenes = definition['scenes']
        for scene_number, scene in enumerate(scenes):
            def scene_progress(processed, total, unique_meshes, materials):
                print(json.dumps({'stage':'Extracting native assets','operation':'Resolving scene meshes, terrain and materials',
                    'progress':(scene_number+processed/max(1,total))/len(scenes),'scene':scene['name'],
                    'completedScenes':scene_number,'totalScenes':len(scenes),'meshesDone':processed,
                    'meshesTotal':total,'materialsDone':materials,'materialsTotal':0,'uniqueMeshes':unique_meshes}),flush=True)
            index = scene['index']
            try:
                result = reused_by_index.get(index) or extract_scene(scene, output, progress=scene_progress)
                results.append(result)
                failure = scene_failure(scene, result)
                if failure:
                    failed.append(failure)
                print(json.dumps({'stage':'Extracting native assets','operation':'Scene ready' if result.get('seconds') else 'Reused complete scene',
                    'progress':(scene_number+1)/len(scenes),'scene':scene['name'],'completedScenes':scene_number+1,
                    'totalScenes':len(scenes),'instances':result['instances'],'terrains':result['terrains'],
                    'seconds':result.get('seconds',0)}),flush=True)
            except Exception as error:
                failed.append({'index':index,'name':scene['name'],'reason':str(error)})
                print(json.dumps({'stage':'Extracting native assets','operation':'Scene failed: '+str(error),
                    'progress':(scene_number+1)/len(scenes),'scene':scene['name'],'completedScenes':scene_number+1,
                    'totalScenes':len(scenes)}),flush=True)
        manifest = finalize_map(definition, results, failed, output)
        print(json.dumps({'ok':True,'manifest':str(output/'manifest.json'),'scenes':len(results),
            'complete':manifest['complete'],'failedScenes':failed}),flush=True)
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-worker':
        from raid_worker import serve
        serve()
        return
    if len(sys.argv)>3 and sys.argv[3]=='--raid-factory':
        from raid_scene_export import factory_scenes, export_scene
        output = Path(sys.argv[2]).resolve()
        output.mkdir(parents=True, exist_ok=True)
        selected = factory_scenes(request['root'])
        results = []
        for scene_number, (index, name, source) in enumerate(selected):
            def scene_progress(processed, total, unique_meshes, materials):
                print(json.dumps({'stage':'Extracting native assets','operation':'Resolving scene meshes and materials',
                    'progress':(scene_number+processed/max(1,total))/len(selected),'scene':name,
                    'completedScenes':scene_number,'totalScenes':len(selected),'meshesDone':processed,
                    'meshesTotal':total,'materialsDone':materials,'materialsTotal':0,'uniqueMeshes':unique_meshes}), flush=True)
            results.append(export_scene(index, name, source, output, progress=scene_progress))
            print(json.dumps({'stage':'Extracting native assets','operation':'Serialized scene cache',
                'progress':len(results)/len(selected),'scene':name,'completedScenes':len(results),
                'totalScenes':len(selected),'meshesDone':0,'meshesTotal':0,'materialsDone':0,'materialsTotal':0,
                'instances':results[-1]['instances'],'seconds':results[-1]['seconds']}), flush=True)
        (output/'manifest.json').write_text(json.dumps({'schemaVersion':4,'complete':True,'mapId':'factory4_day','unity':'2022.3.43f1','scenes':results},indent=2),encoding='utf-8')
        print(json.dumps({'ok':True,'manifest':str(output/'manifest.json'),'scenes':len(results)}))
        return
    if len(sys.argv)>3 and sys.argv[3]=='--voice':
        from voice_reader import sample
        sample(request,sys.argv[2])
        print(json.dumps({'ok':True}))
        return
    if len(sys.argv) > 3 and sys.argv[3] == '--animations':
        result = export_animations(request['root'], sys.argv[2])
        print(json.dumps({'ok': True, 'clips': len(result['clips'])}))
        return
    if len(sys.argv) > 3 and sys.argv[3] == '--bundle':
        from bundle_reader import inspect_bundle
        inspect_bundle(request, sys.argv[2], Reader)
        print(json.dumps({'ok': True}))
        return
    if len(sys.argv) > 3 and sys.argv[3] == '--appearance':
        from appearance_reader import operation
        operation(request, sys.argv[2], Reader)
        print(json.dumps({'ok': True}))
        return
    if len(sys.argv)>3 and sys.argv[3]=='--weapon-components':
        from weapon_reader import components
        components(request,sys.argv[2],Reader)
        print(json.dumps({'ok':True}))
        return
    reader = Reader(request["root"])
    files = {entry['key']: entry for entry in request.get('bundleFiles', [])}
    if files:
        native_path = reader.bundle_path
        reader.bundle_path = lambda key: Path(files[key]['file']) if key in files else native_path(key)
        reader.manifest.update({key: {'Dependencies': entry.get('dependencyKeys', [])} for key, entry in files.items()})
    meshes = []
    for entry in request["parts"]:
        try:
            meshes.extend(reader.export(entry["bundle"], entry["part"], entry.get("attachment")))
        except Exception as error:
            reader.warnings.append(entry["part"] + ": " + str(error)[:180])
    present = {m["part"] for m in meshes}
    if not {"body", "feet", "head"}.issubset(present):
        raise ValueError("The installed character could not be loaded completely. " + "; ".join(reader.warnings))
    if not reader.textures:
        raise ValueError("Character textures could not be loaded. " + "; ".join(reader.warnings))
    result = {"version": VERSION, "meshes": meshes, "textures": reader.textures,
              "holster":getattr(reader,"holster",None),"warnings": list(dict.fromkeys(reader.warnings)), "source": "Installed game assets"}
    target = Path(sys.argv[2])
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    temporary.replace(target)
    print(json.dumps({"ok": True, "meshes": len(meshes), "warnings": result["warnings"]}))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"ok": False, "message": str(error)}))
        sys.exit(1)
