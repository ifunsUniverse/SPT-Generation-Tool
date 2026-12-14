"""Extract native EFT scene meshes for the independent Raid Editor viewer.

This reads the user's installed Unity player data. It never edits game files.
The cache is intentionally an environment-only derivative: scripts, AI, loot,
and player systems are not copied into the viewer.
"""
import argparse
import hashlib
import json
import math
import os
import re
import struct
import sys
import time
import uuid
from pathlib import Path

import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler


CACHE_SCHEMA = 6
EXTRACTION_REVISION = 7
# Lossless; level 3 encodes ~30% faster than the default 6 for ~1% larger cached textures.
# SPTGEN_RAID_BASELINE=1 reproduces the pre-optimization extractor for benchmarking.
BASELINE = os.environ.get("SPTGEN_RAID_BASELINE") == "1"
PNG_COMPRESS_LEVEL = 6 if BASELINE else 3
CACHE_STATS = {"hits": 0, "misses": 0}
EXCLUDED_SCENE_ROLES = ("scripts", "light", "lights", "culling", "quest", "quests", "sound", "ai", "loot")
HELPER_NAME = re.compile(r"audio|portal|trigger|triger|blocker|spawn|subpoint|navmesh|occlusion|collider|rainfall|atmosphere|stencil", re.I)
ROLE_HELPER_NAME = re.compile(r"(?:^|[_ ])(?:sun|moon|quad|cube|center|clear|space)(?:$|[ _(])", re.I)
LOWER_LOD = re.compile(r"(?:^|[_ ])lod[_ ]?[1-9]|shadow|collider", re.I)
OBJECT_METADATA_SCHEMA = 4
DOOR_ASSEMBLY_SHA256 = "ee25cee1259777b38ed8b3e7841fdc2db3c98540b1469fa539b1ff183476e436"


def _install_dependency_cache():
    """UnityPy re-parses every external file each time a texture reads a .resS stream.

    Profiling Streets showed 76% of extraction time in repeated SerializedFile parsing.
    Already-loaded files are identical, so only load names the environment does not have.
    """
    serialized = __import__("importlib").import_module("UnityPy.files.SerializedFile").SerializedFile
    if getattr(serialized.load_dependencies, "_sptgen_cached", False):
        return

    def load_dependencies(self, possible_dependencies=None):
        environment = self.environment
        missing = environment.__dict__.setdefault("_sptgen_missing_dependencies", set())
        names = [file_id.path for file_id in self.externals] + list(possible_dependencies or [])
        for name in names:
            key = str(name).replace("\\", "/").rsplit("/", 1)[-1].lower()
            if key in missing or name in environment.files or environment.get_cab(name) is not None:
                continue
            try:
                loaded = environment.load_file(name, True)
            except FileNotFoundError:
                loaded = None
            if loaded is None and environment.__dict__.get("_sptgen_game_search"):
                # Mod bundles reference native game files (and their .resS streams) by name.
                try:
                    loaded = _load_game_stream(environment, key) if key.endswith((".ress", ".resource")) else environment.find_file(key)
                except FileNotFoundError:
                    loaded = None
            if loaded is None:
                missing.add(key)

    load_dependencies._sptgen_cached = True
    serialized.load_dependencies = load_dependencies


if not BASELINE:
    _install_dependency_cache()


def game_data_for(source):
    """The EscapeFromTarkov_Data folder for a level file or for a mod bundle inside the SPT install."""
    path = Path(source).resolve()
    if (path.parent / "Managed").is_dir():
        return path.parent
    for ancestor in path.parents:
        if (ancestor / "EscapeFromTarkov_Data").is_dir():
            return ancestor / "EscapeFromTarkov_Data"
    return None


def is_bundle_scene(source):
    return str(source).lower().endswith(".bundle")


def prepare_bundle_environment(environment, source, dependencies):
    """Resolve a mod scene bundle the way the game does: its sibling asset bundles by CAB name,
    then Unity's built-in resources and the game's own asset files by file name."""
    from UnityPy.environment import simplify_name
    if dependencies:
        environment.load([str(Path(path)) for path in dependencies if Path(path).is_file()])
    data = game_data_for(source)
    if data is None:
        return
    builtin = data / "Resources" / "unity default resources"
    if builtin.is_file():
        environment.load([str(builtin)])
    files = [entry for folder in (data, data / "Resources") if folder.is_dir() for entry in folder.iterdir() if entry.is_file()]
    environment.local_files = [str(entry) for entry in files]
    environment.local_files_simple = [str(entry.parent / simplify_name(entry.name)) for entry in files]
    environment.__dict__["_sptgen_game_search"] = True


def _load_game_stream(environment, key):
    """Register a raw texture/mesh stream file. Content sniffing can mistake some .resS
    files for serialized assets, so streams found by name are registered as raw readers."""
    from UnityPy.streams import EndianBinaryReader
    path = next((entry for entry in environment.local_files if Path(entry).name.lower() == key), None)
    if path is None:
        return None
    reader = EndianBinaryReader(open(path, "rb"))
    environment.register_cab(Path(path).name, reader)
    environment.files[Path(path).name] = reader
    return reader


def scan_bundles(bundles):
    """One pass over a mod's bundles: CAB name -> bundle, scene path -> bundle, and bundle references."""
    index, scenes, references = {}, {}, {}
    for bundle in bundles:
        bundle = str(bundle)
        environment = UnityPy.load(bundle)
        refs = set()
        for container in environment.files.values():
            for name, serialized in getattr(container, "files", {}).items():
                index[name.lower()] = bundle
                for external in getattr(serialized, "externals", []):
                    refs.add(external.path.replace("archive:/", "").rsplit("/", 1)[-1].lower())
        references[bundle] = refs
        for obj in environment.objects:
            if obj.type.name == "AssetBundle":
                tree = obj.read_typetree()
                if tree.get("m_IsStreamedSceneAssetBundle"):
                    for entry in tree.get("m_Container", []):
                        if str(entry[0]).lower().endswith(".unity"):
                            scenes[str(entry[0]).lower()] = bundle
    return index, scenes, references


def dependency_closure(bundle, index, references):
    needed, pending = set(), [str(bundle)]
    while pending:
        for name in references.get(pending.pop(), ()):
            target = index.get(name)
            if target and target != str(bundle) and target not in needed:
                needed.add(target)
                pending.append(target)
    return sorted(needed)


def bundle_cab_index(bundles):
    """Map each serialized file inside a set of bundles (CAB-... names) to its bundle path."""
    index = {}
    for bundle in bundles:
        for container in UnityPy.load(str(bundle)).files.values():
            for name in getattr(container, "files", {}):
                index[name.lower()] = str(bundle)
    return index


def bundle_dependencies(bundle, index):
    """Bundles a scene bundle needs, following CAB references transitively."""
    needed, pending = set(), [str(bundle)]
    while pending:
        current = pending.pop()
        for container in UnityPy.load(current).files.values():
            for serialized in getattr(container, "files", {}).values():
                for external in getattr(serialized, "externals", []):
                    target = index.get(external.path.replace("archive:/", "").rsplit("/", 1)[-1].lower())
                    if target and target != str(bundle) and target not in needed:
                        needed.add(target)
                        pending.append(target)
    return sorted(needed)


def bundle_scenes(bundle):
    scenes = []
    for obj in UnityPy.load(str(bundle)).objects:
        if obj.type.name == "AssetBundle":
            tree = obj.read_typetree()
            if tree.get("m_IsStreamedSceneAssetBundle"):
                scenes += [entry[0] for entry in tree.get("m_Container", []) if str(entry[0]).lower().endswith(".unity")]
    return scenes


def supported_door_nodes(source):
    """Read only the serialization layout verified against this SPT game assembly."""
    data = game_data_for(source)
    assembly = data / "Managed" / "Assembly-CSharp.dll" if data else None
    schema = Path(__file__).parent / "data" / "eft-door-typetree-4.1.json"
    if assembly is None or not assembly.is_file() or not schema.is_file():
        return None
    with assembly.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != DOOR_ASSEMBLY_SHA256:
            return None
    return json.loads(schema.read_text(encoding="utf-8"))


def supported_container_nodes(source):
    """LootableContainer layout generated from the same verified game assembly as the door layout."""
    schema = Path(__file__).parent / "data" / "eft-container-typetree-4.1.json"
    if supported_door_nodes(source) is None or not schema.is_file():
        return None
    return json.loads(schema.read_text(encoding="utf-8"))


def is_helper(name, scene_name):
    mixed = any(segment in EXCLUDED_SCENE_ROLES for segment in scene_name.lower().split("_"))
    return bool(HELPER_NAME.search(name) or (mixed and ROLE_HELPER_NAME.search(name)))


def is_disabled_primitive(renderer, mesh_object):
    """Native debug/damage volumes are disabled built-in cubes/cylinders, not scenery."""
    return not renderer.m_Enabled and mesh_object is not None and \
        "unity default resources" in mesh_object.assets_file.name.lower()


def scene_has_undrawn_terrain(source):
    """Older caches skipped native terrain tiles whose draw flag was off in the file."""
    for obj in UnityPy.load(str(source)).objects:
        if obj.type.name == "Terrain":
            terrain = obj.read()
            if terrain.m_Enabled and not terrain.m_DrawHeightmap and pointer_id(terrain.m_TerrainData):
                return True
    return False


def scene_has_environment(source):
    """Inspect role-named scenes: some contain real static props despite their names."""
    found = 0
    inspected = 0
    examples = []
    try:
        for obj in UnityPy.load(str(source)).objects:
            if obj.type.name != "MeshRenderer":
                continue
            inspected += 1
            renderer = obj.read()
            game_object = renderer.m_GameObject.deref_parse_as_object()
            name = game_object.m_Name
            if not game_object.m_IsActive or LOWER_LOD.search(name) or HELPER_NAME.search(name) or ROLE_HELPER_NAME.search(name):
                continue
            components = game_components(game_object)
            if "MeshFilter" not in components or not pointer_id(components["MeshFilter"].deref_parse_as_object().m_Mesh):
                continue
            if is_disabled_primitive(renderer, components["MeshFilter"].deref_parse_as_object().m_Mesh.deref()):
                continue
            found += 1
            if len(examples) < 8:
                examples.append(name)
        if found:
            return True, f"{found} candidate renderers; examples: {', '.join(examples)}"
        return False, f"No static environment geometry found among {inspected} renderers"
    except Exception as error:
        # Keep the scene so extraction reports the real failure rather than silently omitting it.
        return True, f"Scene inspection failed; extraction required: {error}"


def legacy_scene_needs_repair(source, name):
    """Detect geometry the previous extractor discarded solely due to m_Enabled."""
    for obj in UnityPy.load(str(source)).objects:
        if obj.type.name != "MeshRenderer":
            continue
        renderer = obj.read()
        if renderer.m_Enabled:
            continue
        game_object = renderer.m_GameObject.deref_parse_as_object()
        if not game_object.m_IsActive or LOWER_LOD.search(game_object.m_Name) or is_helper(game_object.m_Name, name):
            continue
        components = game_components(game_object)
        if "MeshFilter" in components and pointer_id(components["MeshFilter"].deref_parse_as_object().m_Mesh) and \
                not is_disabled_primitive(renderer, components["MeshFilter"].deref_parse_as_object().m_Mesh.deref()):
            return True
    return False


def export_ui_assets(game, output):
    """Copy the native location-select region map and location banners from the user's game."""
    data = Path(game) / "EscapeFromTarkov_Data"
    target = Path(output)
    target.mkdir(parents=True, exist_ok=True)
    wanted = {"region_map_external"}
    found = {}
    banners = {}

    def scan(file, include_banners):
        environment = UnityPy.load(str(file))
        for obj in environment.objects:
            if obj.type.name != "Texture2D":
                continue
            try:
                name = obj.peek_name()
            except Exception:
                continue
            if not name or not (name in wanted or (include_banners and name.startswith("banner_"))) or name in found or name in banners:
                continue
            texture = obj.read()
            image = texture.image
            if image.width > 1024 or image.height > 1024:
                image.thumbnail((1024, 1024))
            filename = f"{name}.png"
            image.save(target / filename, compress_level=6)
            (found if name in wanted else banners)[name] = filename

    scan(data / "resources.assets", True)
    shared = sorted((file for file in data.glob("sharedassets*.assets")),
                    key=lambda file: int(re.findall(r"\d+", file.name)[0]) if re.findall(r"\d+", file.name) else 0)
    for file in shared:
        if wanted <= found.keys():
            break
        try:
            scan(file, False)
        except Exception:
            continue
    manifest = {"schemaVersion": 1, "regionMap": found.get("region_map_external", ""), "banners": banners}
    (target / "ui-assets.json").write_text(json.dumps(manifest), encoding="utf-8")
    return {"ok": True, **manifest}


def discover_maps(game, progress=None):
    """Use SPT location records and their native ScenePreset bundles as the registry."""
    root = Path(game)
    data = root / "EscapeFromTarkov_Data"
    database = root / "SPT_Runtime" / "SPT_Data" / "database" / "locations"
    environment = UnityPy.load(str(data / "globalgamemanagers"))
    build = next(obj.read() for obj in environment.objects if obj.type.name == "BuildSettings")
    by_path = {scene.lower(): index for index, scene in enumerate(build.scenes)}
    maps = []
    folders = [folder for folder in sorted(database.iterdir()) if (folder / "base.json").is_file() and
               folder.name not in ("hideout", "develop", "privatearea", "suburbs", "town")]
    for number, folder in enumerate(folders):
        base = folder / "base.json"
        if progress:
            progress(number, len(folders), folder.name)
        location = json.loads(base.read_text(encoding="utf-8-sig"))
        preset = (location.get("Scene") or {}).get("path") or ""
        bundle = data / "StreamingAssets" / "Windows" / preset if preset else None
        paths = []
        diagnostic = ""
        if not bundle or not bundle.is_file():
            diagnostic = "No installed scene preset bundle is registered for this location."
        else:
            try:
                source = UnityPy.load(str(bundle))
                for obj in source.objects:
                    if obj.type.name != "MonoBehaviour":
                        continue
                    tree = obj.read_typetree()
                    for reference in tree.get("_scenesResourceKeys", []):
                        path = reference.get("path") or ""
                        if path and path not in paths:
                            paths.append(path)
            except Exception as error:
                diagnostic = f"Scene preset could not be read: {error}"
        missing = []
        unshipped = []
        selected = []
        excluded = []
        resolved = []
        for scene in paths:
            index = by_path.get(scene.lower())
            name = Path(scene).stem.lower()
            if index is None:
                # Not in this build's scene list: the game cannot load it either, so it is
                # a stale preset reference rather than missing environment geometry.
                unshipped.append(scene)
                continue
            source = data / f"level{index}"
            if source.is_file():
                resolved.append(scene)
                role_named = any(segment in EXCLUDED_SCENE_ROLES for segment in name.split("_"))
                inspection = "Scene preset environment reference"
                if role_named:
                    has_environment, inspection = scene_has_environment(source)
                    if not has_environment:
                        excluded.append({"scene": scene, "index": index, "reason": inspection})
                        continue
                selected.append({"index": index, "name": Path(scene).stem, "path": str(source), "scene": scene,
                                 "terrainHint": "terrain" in name, "inspection": inspection})
            else:
                missing.append(scene)
        if not selected and not diagnostic:
            diagnostic = "No usable environment scenes were found in the installed preset."
        warning = f"{len(missing)} referenced scenes are missing from the installed game." if missing else ""
        spawn = next((point for point in location.get("SpawnPointParams", [])
                      if "Player" in point.get("Categories", []) and
                      ("Pmc" in point.get("Sides", []) or "All" in point.get("Sides", []))), None)
        if not spawn:
            spawn = next((point for point in location.get("SpawnPointParams", []) if "Player" in point.get("Categories", [])), None)
        position = (spawn or {}).get("Position") or {}
        camera = [float(position.get("x", 0)), float(position.get("y", 0)) + 2, float(position.get("z", 0))]
        identifier = folder.name
        variant = "Night" if "night" in identifier else "High level" if identifier.endswith("_high") else "Day" if identifier.endswith("_day") else "Standard"
        maps.append({"id": identifier, "displayName": location.get("Name") or identifier, "variant": variant,
                     "locationId": location.get("_Id"), "enabled": bool(location.get("Enabled")),
                     "scenePreset": str(bundle) if bundle else "", "scenes": selected,
                     "terrainScenes": sum(scene["terrainHint"] for scene in selected),
                     "cameraPosition": camera, "cameraYaw": float((spawn or {}).get("Rotation") or 0),
                     "unityVersion": build.m_Version, "diagnostic": diagnostic, "warning": warning, "missingScenePaths": missing,
                     "unshippedScenePaths": unshipped,
                     "expectedScenePaths": paths, "resolvedScenePaths": resolved, "excludedScenes": excluded,
                     "nativeCoordinates": "Unity left-handed metres; scene local transforms are unchanged"})
    return maps


def factory_scenes(game):
    data = Path(game) / "EscapeFromTarkov_Data"
    env = UnityPy.load(str(data / "globalgamemanagers"))
    settings = next(obj.read() for obj in env.objects if obj.type.name == "BuildSettings")
    if settings.m_Version != "2022.3.43f1":
        raise ValueError(f"Factory extraction needs the installed 2022.3.43f1 layout; found {settings.m_Version}")
    selected = []
    for index, scene in enumerate(settings.scenes):
        if "Assets/Content/Locations/Factory_Rework/" not in scene:
            continue
        name = Path(scene).stem
        if any(skip in name.lower() for skip in ("scripts", "light", "quests", "_ai", "sound", "culling")):
            continue
        selected.append((index, name, data / f"level{index}"))
    return selected


def pointer_id(ptr):
    return int(getattr(ptr, "m_PathID", 0))


def vec(value):
    return [float(value.x), float(value.y), float(value.z)]


def quat(value):
    return [float(value.x), float(value.y), float(value.z), float(value.w)]


def game_components(game_object):
    result = {}
    for component in game_object.m_Component:
        try:
            target = component.component.deref() if pointer_id(component.component) else None
            if target is not None:
                result[target.type.name] = component.component
        except Exception:
            continue
    return result


def export_object_metadata(index, name, source, scene_file, destination, scene_objects=None):
    """Add build-scoped native identity without touching geometry or textures."""
    from UnityPy.classes.PPtr import PPtr
    scene = json.loads(Path(scene_file).read_text(encoding="utf-8"))
    wanted = {str(item["id"]) for item in scene.get("transforms", [])}
    # Only the scene file's own objects: PathIDs are unique per file, and a reused environment
    # also holds dependency files loaded while resolving meshes.
    scene_objects = scene_objects if scene_objects is not None else list(UnityPy.load(str(source)).objects)
    door_nodes = supported_door_nodes(source)
    container_nodes = supported_container_nodes(source)
    by_id = {str(obj.path_id): obj for obj in scene_objects if obj.type.name == "Transform"}
    collider_types = {"BoxCollider", "MeshCollider", "CapsuleCollider", "SphereCollider", "TerrainCollider"}
    for component in scene_objects:
        if component.type.name not in collider_types:
            continue
        try:
            collider = component.read()
            game_object = collider.m_GameObject.deref_parse_as_object()
            transform_ptr = game_components(game_object).get("Transform")
            transform_id = str(pointer_id(transform_ptr))
            while transform_id in by_id and transform_id not in wanted:
                wanted.add(transform_id)
                transform_id = str(pointer_id(by_id[transform_id].read().m_Father))
        except Exception:
            continue
    scripts = {}
    mesh_bounds = {}
    objects = []
    components_seen = {}
    for transform_id in wanted:
        reader = by_id.get(transform_id)
        if reader is None:
            continue
        try:
            transform = reader.read()
            go_pointer = transform.m_GameObject
            game_object = go_pointer.deref_parse_as_object()
            parts = []
            for component in game_object.m_Component:
                try:
                    target = component.component.deref()
                    if target is None:
                        continue
                    kind = target.type.name
                    record = {"type": kind, "pathId": str(target.path_id)}
                    if kind == "MeshRenderer":
                        record["enabled"] = bool(target.read().m_Enabled)
                    if kind in collider_types:
                        collider = target.read()
                        record["enabled"] = bool(getattr(collider, "m_Enabled", True))
                        record["isTrigger"] = bool(getattr(collider, "m_IsTrigger", False))
                        record["layer"] = int(getattr(game_object, "m_Layer", 0))
                        if hasattr(collider, "m_Center"):
                            record["center"] = vec(collider.m_Center)
                        if hasattr(collider, "m_Size"):
                            record["size"] = vec(collider.m_Size)
                        if hasattr(collider, "m_Radius"):
                            record["radius"] = float(collider.m_Radius)
                        if hasattr(collider, "m_Height"):
                            record["height"] = float(collider.m_Height)
                        if kind == "MeshCollider":
                            mesh_pointer = getattr(collider, "m_Mesh", None)
                            record["meshRef"] = str(pointer_id(mesh_pointer))
                            if pointer_id(mesh_pointer):
                                mesh_key = (mesh_pointer.m_FileID, pointer_id(mesh_pointer))
                                if mesh_key not in mesh_bounds:
                                    try:
                                        mesh = mesh_pointer.deref().read()
                                        bounds = mesh.m_LocalAABB
                                        mesh_bounds[mesh_key] = (vec(bounds.m_Center),
                                            [float(v) * 2 for v in vec(bounds.m_Extent)])
                                    except Exception:
                                        mesh_bounds[mesh_key] = None
                                if mesh_bounds[mesh_key]:
                                    record["center"], record["size"] = mesh_bounds[mesh_key]
                                    record["approximateBounds"] = True
                    if kind == "MonoBehaviour":
                        tree = target.read_typetree(check_read=False)
                        script_ref = tree.get("m_Script")
                        if script_ref:
                            key = (script_ref["m_FileID"], script_ref["m_PathID"])
                            if key not in scripts:
                                script = PPtr(**script_ref, assetsfile=target.assets_file).deref()
                                scripts[key] = script.read().m_ClassName if script else "Unresolved script"
                            record["script"] = scripts[key]
                            if scripts[key] == "Door" and door_nodes is not None:
                                native = target.read_typetree(nodes=door_nodes, check_read=False)
                                angle = float(native.get("OpenAngle", float("nan")))
                                closed = float(native.get("CloseAngle", float("nan")))
                                axis = native.get("DoorAxis")
                                state = native.get("_doorState")
                                identity = native.get("Id")
                                if (isinstance(identity, str) and identity and math.isfinite(angle) and math.isfinite(closed)
                                        and -360 <= angle <= 360 and -360 <= closed <= 360
                                        and axis in range(6) and state in (1, 2, 4)):
                                    record["door"] = {"id": identity, "state": state, "openAngle": angle,
                                        "closeAngle": closed, "currentAngle": float(native.get("_currentAngle", closed)),
                                        "axis": axis, "keepRotation": bool(native.get("_keepRotation", 0)),
                                        "operatable": bool(native.get("Operatable", 0)), "keyId": native.get("KeyId") or ""}
                            if scripts[key] == "LootableContainer" and container_nodes is not None:
                                native = target.read_typetree(nodes=container_nodes, check_read=False)
                                identity, state = native.get("Id"), native.get("_doorState")
                                if isinstance(identity, str) and identity and state in (1, 2, 4):
                                    record["container"] = {"id": identity, "state": state, "keyId": native.get("KeyId") or "",
                                        "template": native.get("Template") or "", "operatable": bool(native.get("Operatable", 0))}
                    parts.append(record)
                    components_seen[record.get("script", kind)] = components_seen.get(record.get("script", kind), 0) + 1
                except Exception:
                    continue
            objects.append({"transform": transform_id, "gameObject": str(pointer_id(go_pointer)),
                "name": game_object.m_Name, "parent": str(pointer_id(transform.m_Father)),
                "localPosition": vec(transform.m_LocalPosition), "localRotation": quat(transform.m_LocalRotation),
                "localScale": vec(transform.m_LocalScale), "active": bool(game_object.m_IsActive), "components": parts})
        except Exception:
            continue
    stamp = Path(source).stat()
    result = {"schemaVersion": OBJECT_METADATA_SCHEMA, "sceneIndex": index, "sceneName": name,
        "sourceFile": Path(source).name, "sourceBytes": stamp.st_size, "sourceMtimeMs": stamp.st_mtime_ns / 1_000_000,
        "sourceHash": hashlib.sha256(f"{Path(source).name}:{stamp.st_size}:{stamp.st_mtime_ns}".encode()).hexdigest()[:16],
        "objects": objects, "componentCounts": components_seen}
    temporary = Path(str(destination) + ".tmp")
    temporary.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    temporary.replace(destination)
    return {"path": str(destination), "objects": len(objects), "components": components_seen}


def _publish(target, write):
    """Write through a unique temporary file, then rename it into place.

    Parallel extraction workers share mesh/texture/terrain folders, so a reader must
    never observe a partial file and two writers of the same asset must not collide.
    """
    temporary = target.with_name(f"{target.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
    try:
        if write(temporary) is False:
            return False
        try:
            os.replace(temporary, target)
        except PermissionError:
            # Another worker is publishing the same asset; its content is identical.
            if not target.exists():
                raise
        return True
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


EMPTY_MESH = "empty"


def write_mesh(mesh, destination):
    """Write a viewer mesh. Returns "" on success, EMPTY_MESH-prefixed text for meshes
    with no drawable triangles in the game data, or a failure reason."""
    handler = MeshHandler(mesh)
    handler.process()
    vertices = handler.m_Vertices or []
    if not vertices:
        return f"{EMPTY_MESH}: the native mesh stores no vertices"
    if len(vertices) > 250000:
        return f"{len(vertices)} vertices exceeds the viewer limit of 250000"
    triangle_sets = handler.get_triangles()
    submeshes = [[index for tri in subset for index in tri] for subset in triangle_sets]
    if not submeshes or not any(submeshes):
        return f"{EMPTY_MESH}: the native mesh has {len(vertices)} vertices but no triangle indices"
    if any(indices and max(indices) >= len(vertices) for indices in submeshes):
        return "triangle indices reference vertices outside the mesh"
    uv = handler.m_UV0 or []
    normals = handler.m_Normals or []
    flat = []
    for i, vertex in enumerate(vertices):
        normal = normals[i] if i < len(normals) else (0, 1, 0)
        tex = uv[i] if i < len(uv) else (0, 0)
        flat.extend(vertex[:3]); flat.extend(normal[:3]); flat.extend(tex[:2])
    if len(flat) != len(vertices) * 8:
        raise struct.error("mesh vertex attribute has an unexpected length")
    parts = [struct.pack("<4sII", b"SPM2", len(vertices), len(submeshes)), struct.pack(f"<{len(flat)}f", *flat)]
    for indices in submeshes:
        parts.append(struct.pack("<I", len(indices)))
        parts.append(struct.pack(f"<{len(indices)}I", *indices))
    _publish(destination, lambda temporary: temporary.write_bytes(b"".join(parts)))
    return ""


def diffuse_slots(entries):
    # ANGRYMESH rock/ravine shaders pack smoothness into the base albedo alpha.
    # Some older rocks use the literal misspelling "_Aldebo".
    # Distant Lighthouse mountain materials omit their base map altogether.
    # Their authored top layer is the closest available single-texture preview.
    slots = ["_MainTex", "_BaseMap", "_MainTex0", "_BaseAlbedoASmoothness", "_Aldebo"]
    if "_BaseNormalMap" in entries and "_BaseAOANoiseMask" in entries:
        slots.append("_TopAlbedoASmoothness")
    return (slot for slot in slots if slot in entries and entries[slot].m_Texture)


def export_material(ptr, output):
    if not ptr:
        return None
    material_obj = ptr.deref()
    if material_obj is None:
        return None
    key = f"{material_obj.assets_file.name}_{material_obj.path_id}".replace("/", "_").replace("\\", "_")
    material = material_obj.read()
    colors = dict(material.m_SavedProperties.m_Colors)
    texture_entries = dict(material.m_SavedProperties.m_TexEnvs)
    chosen_slot, texture_obj = None, None
    for slot in diffuse_slots(texture_entries):
        texture_obj = texture_entries[slot].m_Texture.deref()
        if texture_obj is not None:
            chosen_slot = slot
            break
    tint = {"_MainTex0": colors.get("_Color0"),
            "_BaseAlbedoASmoothness": colors.get("_BaseColor"),
            "_TopAlbedoASmoothness": colors.get("_TopColor")}.get(chosen_slot)
    tint = tint or colors.get("_Color") or colors.get("_BaseColor")
    color = [float(tint.r), float(tint.g), float(tint.b)] if tint else [1, 1, 1]
    texture_name = ""
    texture_scale = [1, 1]
    texture_offset = [0, 0]
    if chosen_slot:
        entry = texture_entries[chosen_slot]
        texture_scale = [float(entry.m_Scale.x), float(entry.m_Scale.y)]
        texture_offset = [float(entry.m_Offset.x), float(entry.m_Offset.y)]
        # Keep RGB rock previews isolated from any other materials using the same texture.
        suffix = "-rock-albedo" if chosen_slot in ("_BaseAlbedoASmoothness", "_Aldebo", "_TopAlbedoASmoothness") else ""
        texture_name = f"{texture_obj.assets_file.name}_{texture_obj.path_id}{suffix}.png".replace("/", "_").replace("\\", "_")
        target = output / "textures" / texture_name
        cached = target.exists()
        CACHE_STATS["hits" if cached else "misses"] += 1
        if not cached:
            target.parent.mkdir(parents=True, exist_ok=True)
            image = texture_obj.read().image
            if suffix:
                image = image.convert("RGB")
            image.thumbnail((1024, 1024))
            _publish(target, lambda temporary: image.save(temporary, format="PNG", compress_level=PNG_COMPRESS_LEVEL))
    return {"id": key, "texture": texture_name, "color": color,
            "textureScale": texture_scale, "textureOffset": texture_offset}



PROJECTED_DECAL_REVISION = 1
DECAL_LAYOUT = struct.Struct("<iqB3xiq4x4fiqi8f")


def export_projected_decals(scene, output, objects=None):
    """Extract authored projection boxes/atlas data independently of the mesh cache."""
    from UnityPy.classes.PPtr import PPtr
    source = Path(scene["source"] if "source" in scene else scene["path"])
    output = Path(output)
    sidecar = output / f"scene-{scene['index']}-projected-decals-v{PROJECTED_DECAL_REVISION}.json"
    stamp = source.stat()
    if sidecar.is_file():
        try:
            prior = json.loads(sidecar.read_text(encoding="utf-8"))
            if prior.get("sourceBytes") == stamp.st_size and abs(prior.get("sourceMtimeMs", 0) - stamp.st_mtime_ns / 1_000_000) < 1:
                return len(prior["decals"])
        except (OSError, ValueError, KeyError):
            pass
    # Version this fixed serial layout and fail closed for unknown builds rather than guessing offsets.
    if supported_door_nodes(source) is None:
        return 0
    if objects is None:
        environment = UnityPy.load(str(source))
        objects = list(environment.objects)
    decals, materials, scripts, active, poses = [], {}, {}, {}, {}

    def ptr(owner, file_id, path_id):
        return PPtr(m_FileID=file_id, m_PathID=path_id, assetsfile=owner.assets_file)

    def pose_for(transform):
        key = str(transform.path_id)
        if key in active:
            return active[key]
        t = transform.read()
        parent = t.m_Father.deref() if t.m_Father else None
        this_active = bool(t.m_GameObject.deref().read().m_IsActive) and (parent is None or pose_for(parent))
        active[key] = this_active
        if this_active:
            poses[key] = {"id": key, "parent": str(pointer_id(t.m_Father)), "position": vec(t.m_LocalPosition),
                          "rotation": quat(t.m_LocalRotation), "scale": vec(t.m_LocalScale)}
        return this_active

    for obj in objects:
        if obj.type.name != "MonoBehaviour" or obj.byte_size != 104:
            continue
        try:
            record = DECAL_LAYOUT.unpack_from(obj.get_raw_data())
            gf, gp, enabled, sf, sp = record[:5]
            if not enabled or not gp or not sp or (is_bundle_scene(source) and obj.assets_file.name != source.name):
                continue
            if (sf, sp) not in scripts:
                script = ptr(obj, sf, sp).deref()
                scripts[sf, sp] = script.read().m_ClassName if script is not None else ""
            if scripts[sf, sp] != "StaticDeferredDecal":
                continue
            mf, mp, queue, dot, normal_fade, edge, edge_fade, *tint = record[9:]
            if not mp or not all(math.isfinite(value) for value in (*record[5:9], dot, normal_fade, edge, edge_fade, *tint)):
                continue
            if (mf, mp) not in materials:
                mptr = ptr(obj, mf, mp)
                material = mptr.deref().read()
                tex = dict(material.m_SavedProperties.m_TexEnvs).get("_MainTex")
                alpha = float(dict(material.m_SavedProperties.m_Floats).get("_AlphaMultiplier", 1))
                if tex is None or not tex.m_Texture or not math.isfinite(alpha) or alpha <= 0:
                    materials[mf, mp] = None
                else:
                    texture = tex.m_Texture.deref().read()
                    saved = export_material(mptr, output)
                    if saved and saved["texture"] and texture.m_Width > 0 and texture.m_Height > 0:
                        saved["alpha"] = alpha
                        saved["size"] = (texture.m_Width, texture.m_Height)
                        saved["name"] = material.m_Name
                        colors = dict(material.m_SavedProperties.m_Colors)
                        saved["alpha"] *= float(getattr(colors.get("_Color"), "a", 1))
                        materials[mf, mp] = saved
                    else:
                        materials[mf, mp] = None
            saved = materials[mf, mp]
            if saved is None:
                continue
            game_object = ptr(obj, gf, gp).deref().read()
            transform = next((component.component.deref() for component in game_object.m_Component
                              if component.component.deref().type.name == "Transform"), None)
            if transform is None or not pose_for(transform):
                continue
            width, height = saved["size"]
            x0, y0, x1, y1 = record[5:9]
            if abs(x1 - x0) + abs(y1 - y0) < .01:
                x0, y0, x1, y1 = 0, 0, width - 1, height - 1
            decals.append({"transform": str(transform.path_id), "material": saved["id"], "name": game_object.m_Name,
                           "uv": [x0 / width, y0 / height, x1 / width, y1 / height], "queue": queue,
                           "normalClip": dot, "normalFade": normal_fade, "edgeClip": edge,
                           "edgeFade": edge_fade, "tint": tint})
        except (AttributeError, IndexError, KeyError, OSError, ValueError, TypeError, StopIteration, struct.error):
            continue
    payload = {"sourceBytes": stamp.st_size, "sourceMtimeMs": stamp.st_mtime_ns / 1_000_000,
               "transforms": list(poses.values()), "decals": decals, "materials": [m for m in materials.values() if m]}
    encoded = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    _publish(sidecar, lambda temporary: temporary.write_bytes(encoded))
    return len(decals)


def export_scene(index, name, source, output, mesh_limit=None, progress=None, scene_objects=None):
    started = time.perf_counter()
    objects = scene_objects if scene_objects is not None else list(UnityPy.load(str(source)).objects)
    by_type = {}
    for obj in objects:
        by_type.setdefault(obj.type.name, []).append(obj)
    transforms = {}
    transform_active = {}
    for obj in by_type.get("Transform", []):
        value = obj.read()
        try:
            transform_active[str(obj.path_id)] = bool(value.m_GameObject.deref_parse_as_object().m_IsActive)
        except Exception:
            transform_active[str(obj.path_id)] = True
        transforms[str(obj.path_id)] = {
            "id": str(obj.path_id), "parent": str(pointer_id(value.m_Father)),
            "position": vec(value.m_LocalPosition), "rotation": quat(value.m_LocalRotation),
            "scale": vec(value.m_LocalScale),
        }
    hierarchy_active = {}
    def active_in_hierarchy(transform_id):
        if transform_id in hierarchy_active:
            return hierarchy_active[transform_id]
        visited = []
        current = transform_id
        result = True
        while current != "0" and current in transforms:
            if current in hierarchy_active:
                result = hierarchy_active[current]
                break
            if current in visited or not transform_active.get(current, True):
                result = False
                break
            visited.append(current)
            current = transforms[current]["parent"]
        for node in visited:
            hierarchy_active[node] = result
        return result
    geometry = []
    terrains = []
    terrain_audit = {"nativeComponents": len(by_type.get("Terrain", [])), "undrawnTilesIncluded": 0}
    used = set()
    materials = {}
    errors = []
    audit = {"totalRenderers": 0, "disabledIncluded": 0, "disabledPrimitivesSkipped": 0, "eligibleRenderers": 0,
             "extractedRenderers": 0, "unresolvedMeshDependencies": 0,
             "unexportableMeshes": 0, "rendererErrors": 0, "unresolvedExamples": [],
             "emptyMeshes": 0, "emptyMeshExamples": [], "unexportableExamples": []}
    empty_keys = {}
    mesh_dir = output / "meshes"
    mesh_dir.mkdir(parents=True, exist_ok=True)
    renderer_objects = by_type.get("MeshRenderer", [])
    audit["totalRenderers"] = len(renderer_objects)
    renderer_total = len(renderer_objects) if mesh_limit is None else min(len(renderer_objects), mesh_limit)
    for renderer_index, obj in enumerate(renderer_objects):
        if mesh_limit is not None and len(geometry) >= mesh_limit:
            break
        if progress and renderer_index % 400 == 0:
            progress(renderer_index, renderer_total, len(used), len(materials))
        try:
            renderer = obj.read()
            game_object = renderer.m_GameObject.deref_parse_as_object()
            if not game_object.m_IsActive or LOWER_LOD.search(game_object.m_Name) or is_helper(game_object.m_Name, name):
                continue
            components = game_components(game_object)
            if "MeshFilter" not in components or "Transform" not in components:
                continue
            if not active_in_hierarchy(str(pointer_id(components["Transform"]))):
                continue
            mesh_pointer = components["MeshFilter"].deref_parse_as_object().m_Mesh
            if not pointer_id(mesh_pointer):
                continue
            mesh_obj = mesh_pointer.deref()
            if mesh_obj is None:
                audit["unresolvedMeshDependencies"] += 1
                if len(audit["unresolvedExamples"]) < 10:
                    audit["unresolvedExamples"].append(game_object.m_Name)
                continue
            if is_disabled_primitive(renderer, mesh_obj):
                audit["disabledPrimitivesSkipped"] += 1
                continue
            audit["eligibleRenderers"] += 1
            if not renderer.m_Enabled:
                audit["disabledIncluded"] += 1
            mesh_key = f"{mesh_obj.assets_file.name}_{mesh_obj.path_id}".replace("/", "_").replace("\\", "_")
            mesh_file = mesh_dir / f"{mesh_key}.sptm"
            if mesh_key in empty_keys:
                continue
            if mesh_key not in used:
                cached = mesh_file.is_file()
                CACHE_STATS["hits" if cached else "misses"] += 1
                problem = "" if cached else write_mesh(mesh_obj.read(), mesh_file)
                if problem:
                    record = {"gameObject": game_object.m_Name, "mesh": getattr(mesh_obj.read(), "m_Name", "") or "(unnamed)",
                              "assetFile": mesh_obj.assets_file.name, "pathId": str(mesh_obj.path_id), "reason": problem}
                    if problem.startswith(EMPTY_MESH):
                        # Nothing drawable exists in the game files, so the game renders nothing either.
                        empty_keys[mesh_key] = record
                        audit["emptyMeshes"] += 1
                        if len(audit["emptyMeshExamples"]) < 20:
                            audit["emptyMeshExamples"].append(record)
                    else:
                        audit["unexportableMeshes"] += 1
                        if len(audit["unexportableExamples"]) < 20:
                            audit["unexportableExamples"].append(record)
                    continue
                used.add(mesh_key)
            material_keys = []
            for material_ptr in renderer.m_Materials:
                material_obj = material_ptr.deref() if pointer_id(material_ptr) else None
                material_key = ""
                if material_obj is not None:
                    material_key = f"{material_obj.assets_file.name}_{material_obj.path_id}".replace("/", "_").replace("\\", "_")
                    if material_key not in materials:
                        try:
                            materials[material_key] = export_material(material_ptr, output)
                        except Exception as error:
                            materials[material_key] = {"id": material_key, "texture": "", "color": [0.7, 0.7, 0.7]}
                            if len(errors) < 100:
                                errors.append(f"Material {material_key}: {error}")
                material_keys.append(material_key)
            geometry.append({"transform": str(pointer_id(components["Transform"])), "mesh": mesh_file.name,
                             "name": game_object.m_Name, "materials": material_keys})
            audit["extractedRenderers"] += 1
        except Exception as error:
            audit["rendererErrors"] += 1
            if len(errors) < 100:
                errors.append(f"{obj.path_id}: {error}")
    terrain_dir = output / "terrains"
    for obj in by_type.get("Terrain", []):
        try:
            terrain = obj.read()
            if not terrain.m_Enabled:
                continue
            game_object = terrain.m_GameObject.deref_parse_as_object()
            components = game_components(game_object)
            transform_id = str(pointer_id(components["Transform"]))
            if not active_in_hierarchy(transform_id):
                continue
            terrain_object = terrain.m_TerrainData.deref()
            if terrain_object is None:
                raise ValueError("external TerrainData reference could not be resolved")
            terrain_data = terrain_object.read()
            heightmap = terrain_data.m_Heightmap
            resolution = int(heightmap.m_Resolution)
            heights = heightmap.m_Heights
            if resolution < 2 or resolution > 4097 or len(heights) != resolution * resolution:
                raise ValueError("native terrain heightmap has invalid dimensions")
            key = f"{terrain_object.assets_file.name}_{terrain_object.path_id}".replace("/", "_").replace("\\", "_")
            terrain_dir.mkdir(parents=True, exist_ok=True)
            target = terrain_dir / f"{key}.sptt"
            if not target.exists():
                size = [(resolution - 1) * float(heightmap.m_Scale.x), float(heightmap.m_Scale.y),
                        (resolution - 1) * float(heightmap.m_Scale.z)]
                data = struct.pack("<4sI3f", b"SPTH", resolution, *size) + struct.pack(f"<{len(heights)}H", *heights)
                _publish(target, lambda temporary: temporary.write_bytes(data))
            splat = terrain_data.m_SplatDatabase
            layer_entries = []
            for layer_pointer in splat.m_TerrainLayers or []:
                layer_object = layer_pointer.deref()
                if layer_object is None:
                    continue
                layer = layer_object.read()
                diffuse_object = layer.m_DiffuseTexture.deref() if layer.m_DiffuseTexture else None
                texture_file = ""
                if diffuse_object is not None:
                    texture_file = f"{diffuse_object.assets_file.name}_{diffuse_object.path_id}.png".replace("/", "_").replace("\\", "_")
                    texture_target = terrain_dir / texture_file
                    if not texture_target.exists():
                        image = diffuse_object.read().image
                        image.thumbnail((1024, 1024))
                        _publish(texture_target, lambda temporary: image.save(temporary, format="PNG", compress_level=PNG_COMPRESS_LEVEL))
                tile = [float(layer.m_TileSize.x), float(layer.m_TileSize.y)]
                tile = [value if math.isfinite(value) and 0.01 < value < 10000 else 20.0 for value in tile]
                layer_entries.append({"diffuse": texture_file, "tileSize": tile})
            alpha_entries = []
            for alpha_pointer in splat.m_AlphaTextures or []:
                alpha_object = alpha_pointer.deref()
                if alpha_object is None:
                    continue
                alpha_file = f"{alpha_object.assets_file.name}_{alpha_object.path_id}.png".replace("/", "_").replace("\\", "_")
                alpha_target = terrain_dir / alpha_file
                if not alpha_target.exists():
                    alpha_image = alpha_object.read().image
                    _publish(alpha_target, lambda temporary: alpha_image.save(temporary, format="PNG", compress_level=PNG_COMPRESS_LEVEL))
                alpha_entries.append(alpha_file)
            terrains.append({"transform": transform_id, "file": target.name, "name": game_object.m_Name,
                             "resolution": resolution, "layers": layer_entries, "alphamaps": alpha_entries,
                             "alphamapResolution": int(splat.m_AlphamapResolution or 0)})
            if not terrain.m_DrawHeightmap:
                terrain_audit["undrawnTilesIncluded"] += 1
        except Exception as error:
            if len(errors) < 100:
                errors.append(f"Terrain {obj.path_id}: {error}")
    needed = set()
    for instance in geometry + terrains:
        current = instance["transform"]
        while current != "0" and current in transforms and current not in needed:
            needed.add(current)
            current = transforms[current]["parent"]
    scene = {"schemaVersion": CACHE_SCHEMA, "extractionRevision": EXTRACTION_REVISION,
             "source": str(source), "sceneIndex": index, "sceneName": name,
             "coordinateSystem": "Unity left-handed; original local transforms; metres",
             "transforms": [transforms[key] for key in needed], "instances": geometry,
             "terrains": terrains,
             "materials": list(materials.values()),
             "meshCount": len(used), "terrainCount": len(terrains), "terrainAudit": terrain_audit,
             "rendererAudit": audit, "errors": errors}
    scene_path = output / f"scene-{index}.json"
    scene_bytes = json.dumps(scene, separators=(",", ":")).encode("utf-8")
    _publish(scene_path, lambda temporary: temporary.write_bytes(scene_bytes))
    if progress:
        progress(renderer_total, renderer_total, len(used), len(materials))
    return {"index": index, "name": name, "source": str(source), "instances": len(geometry),
            "meshes": len(used), "terrains": len(terrains), "errors": len(errors),
            "rendererAudit": audit, "extractionRevision": EXTRACTION_REVISION,
            "seconds": round(time.perf_counter()-started, 2), "path": str(scene_path)}


def map_definition(request):
    """Use the definition the app already discovered; rediscovery reads every map preset (~36 s)."""
    definition = request.get("definition")
    if not isinstance(definition, dict) or definition.get("id") != request.get("mapId") or \
            not isinstance(definition.get("scenes"), list) or "expectedScenePaths" not in definition:
        definition = next((entry for entry in discover_maps(request["root"]) if entry["id"] == request.get("mapId")), None)
    if not definition or not definition["scenes"] or definition["diagnostic"]:
        raise ValueError((definition or {}).get("diagnostic") or "The selected map has no usable native environment scenes.")
    return definition


def _reuse_scene(scene, previous, output, reason):
    """Return a manifest entry for a cached scene that is still valid, otherwise None."""
    scene_file = output / f"scene-{scene['index']}.json"
    if not previous or not scene_file.is_file():
        return None
    stamp = Path(scene["path"]).stat()
    try:
        content = json.loads(scene_file.read_text(encoding="utf-8"))
        matching = content.get("source") == scene["path"] and (
            not previous.get("sourceBytes") or (previous["sourceBytes"] == stamp.st_size and previous.get("sourceMtimeMs") == stamp.st_mtime_ns / 1_000_000))
        if not matching or (reason and reason != "Legacy geometry needs completeness review"):
            return None
        has_legacy_helpers = any(is_helper(item.get("name", ""), scene["name"]) for item in content.get("instances", []))
        revision = content.get("extractionRevision", 0)
        has_legacy_primitives = revision < 4 and any(
            "unity default resources" in item.get("mesh", "").lower() for item in content.get("instances", []))
        has_undrawn_terrain = revision < 5 and scene_has_undrawn_terrain(scene["path"])
        reusable = revision >= EXTRACTION_REVISION or (
            revision >= 3 and not has_undrawn_terrain and not has_legacy_primitives and not has_legacy_helpers) or (
            revision < 3 and not has_legacy_primitives and not has_legacy_helpers and
            not has_undrawn_terrain and not legacy_scene_needs_repair(scene["path"], scene["name"]))
        if not reusable:
            return None
        content["extractionRevision"] = EXTRACTION_REVISION
        content.setdefault("rendererAudit", {"totalRenderers": len(content.get("instances", [])),
            "disabledIncluded": 0, "eligibleRenderers": len(content.get("instances", [])),
            "extractedRenderers": len(content.get("instances", [])),
            "unresolvedMeshDependencies": 0, "unexportableMeshes": 0, "rendererErrors": 0})
        scene_file.write_text(json.dumps(content, separators=(",", ":")), encoding="utf-8")
        result = dict(previous)
        result.update({"path": str(scene_file), "source": scene["path"],
            "rendererAudit": content["rendererAudit"], "extractionRevision": EXTRACTION_REVISION,
            "sourceBytes": stamp.st_size, "sourceMtimeMs": stamp.st_mtime_ns / 1_000_000})
        return result
    except Exception:
        return None


def plan_map(request, output, definition):
    """Split a map into reusable cached scenes and scenes that need extraction."""
    try:
        prior = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        prior = {}
    prior_by_index = {entry["index"]: entry for entry in prior.get("scenes", []) if isinstance(entry.get("index"), int)}
    repair_reasons = {entry["index"]: entry["reason"] for entry in request.get("invalidScenes", [])}
    reused, pending = [], []
    for scene in definition["scenes"]:
        result = None if request.get("forceRebuild") else \
            _reuse_scene(scene, prior_by_index.get(scene["index"]), output, repair_reasons.get(scene["index"], ""))
        (pending if result is None else reused).append(result or scene)
    return reused, pending


def extract_scene(scene, output, progress=None, metadata=False):
    """Extract one scene; optionally write its native-object sidecar from the same loaded file."""
    stamp = Path(scene["path"]).stat()
    environment = UnityPy.load(str(scene["path"]))
    # Captured before mesh resolution loads dependency files into the same environment.
    scene_objects = list(environment.objects)
    if is_bundle_scene(scene["path"]):
        prepare_bundle_environment(environment, scene["path"], scene.get("dependencies") or [])
    result = export_scene(scene["index"], scene["name"], scene["path"], output, progress=progress, scene_objects=scene_objects)
    result.update({"sourceBytes": stamp.st_size, "sourceMtimeMs": stamp.st_mtime_ns / 1_000_000})
    if metadata:
        sidecar = output / f"scene-{scene['index']}-objects.json"
        export_object_metadata(scene["index"], scene["name"], scene["path"], result["path"], sidecar, scene_objects=scene_objects)
        result["metadata"] = str(sidecar)
    return result


def scene_failure(scene, result):
    audit = result.get("rendererAudit") or {}
    if audit.get("unresolvedMeshDependencies", 0) or audit.get("unexportableMeshes", 0) or audit.get("rendererErrors", 0):
        return {"index": scene["index"], "name": scene["name"],
                "reason": f"{audit.get('unresolvedMeshDependencies', 0)} unresolved meshes, {audit.get('unexportableMeshes', 0)} unexportable meshes, {audit.get('rendererErrors', 0)} renderer errors"
                          + "".join(f"; {item['gameObject']} / {item['mesh']} ({item['assetFile']} #{item['pathId']}): {item['reason']}"
                                    for item in (audit.get("unexportableExamples") or [])[:5])
                          + "".join(f"; unresolved mesh on {name}" for name in (audit.get("unresolvedExamples") or [])[:5])}
    return None


OVERLAY_SCENE_BASE = 9000


def _rule_rows(rows, keys):
    valid = []
    for row in rows or []:
        try:
            if not isinstance(row.get("scene"), str) or not isinstance(row.get("name"), str) or not row["name"]:
                continue
            vectors = [[float(value) for value in row[key]] for key in keys]
            if any(len(vector) != 3 or not all(math.isfinite(value) for value in vector) for vector in vectors):
                continue
            valid.append({"scene": row["scene"], "name": row["name"], **dict(zip(keys, vectors))})
        except (KeyError, TypeError, ValueError):
            continue
    return valid


def replacement_definition(request):
    """Swap the native scenes a mod replaces for the scenes in its bundles."""
    definition = json.loads(json.dumps(map_definition(request)))
    replacement = request["replacement"]
    bundles = [Path(path) for path in replacement.get("bundles", [])]
    missing = [path.name for path in bundles if not path.is_file()]
    if missing:
        raise ValueError(f"{len(missing)} declared bundles are missing, for example {missing[0]}.")
    index, scene_bundles, references = scan_bundles(bundles)
    mapping = {str(entry["original"]).lower(): str(entry["replacement"]) for entry in replacement.get("scenes", [])
               if entry.get("original") and entry.get("replacement")}
    scenes, replaced = [], {}
    for scene in definition["scenes"]:
        target = mapping.get(scene["scene"].lower())
        if not target:
            scenes.append(scene)
            continue
        bundle = scene_bundles.get(target.lower())
        if not bundle:
            # Never fall back to the native scene: the variant would silently be the original map.
            raise ValueError(f"{Path(target).name} replaces {Path(scene['scene']).name}, but no installed bundle contains it.")
        replaced[scene["scene"]] = target
        scenes.append({"index": OVERLAY_SCENE_BASE + len(replaced), "name": Path(target).stem, "path": bundle, "scene": target,
                       "replaces": scene["scene"], "terrainHint": scene.get("terrainHint", False), "replacement": True,
                       "dependencies": dependency_closure(bundle, index, references),
                       "inspection": f"Replacement for {Path(scene['scene']).stem} from {Path(bundle).name}"})
    if not replaced:
        raise ValueError("None of the mod's replacement scenes match an environment scene of this map.")
    definition["scenes"] = scenes
    for key in ("expectedScenePaths", "resolvedScenePaths"):
        definition[key] = [replaced.get(path, path) for path in definition.get(key, [])]
    definition["variant"] = replacement.get("displayName") or definition.get("variant")
    definition["environment"] = {"variantId": replacement.get("variantId", ""), "displayName": replacement.get("displayName", ""),
        "kind": "scene-replacement", "sourceMod": replacement.get("sourceMod", ""),
        "replacedScenes": [{"original": original, "replacement": target} for original, target in replaced.items()],
        "unreplacedNativeScenes": [scene["name"] for scene in scenes if not scene.get("replacement")]}
    return definition


def variant_definition(request):
    """Expand a native map definition with an installed overlay environment's scenes and rules."""
    if request.get("replacement"):
        return replacement_definition(request)
    definition = json.loads(json.dumps(map_definition(request)))
    overlay = request["overlay"]
    added = []
    for bundle in overlay.get("bundles", []):
        path = Path(bundle).resolve()
        if not path.is_file():
            raise ValueError(f"Overlay bundle {path.name} is missing.")
        scenes = []
        for obj in UnityPy.load(str(path)).objects:
            if obj.type.name != "AssetBundle":
                continue
            tree = obj.read_typetree()
            if tree.get("m_IsStreamedSceneAssetBundle"):
                scenes += [entry[0] for entry in tree.get("m_Container", []) if str(entry[0]).lower().endswith(".unity")]
        if len(scenes) != 1:
            raise ValueError(f"{path.name} contains {len(scenes)} scenes; overlay bundles with exactly one additive scene are supported.")
        added.append({"index": OVERLAY_SCENE_BASE + len(added) + 1, "name": Path(scenes[0]).stem, "path": str(path),
                      "scene": scenes[0], "terrainHint": False, "overlay": True,
                      "inspection": f"Additive environment scene from {path.name}"})
    if not added:
        raise ValueError("The overlay environment declares no scene bundles.")

    def rules(file, key, fields):
        if not file:
            return []
        try:
            return _rule_rows(json.loads(Path(file).read_text(encoding="utf-8-sig")).get(key), fields)
        except (OSError, ValueError) as error:
            raise ValueError(f"Environment rules {Path(file).name} could not be read: {error}")

    definition["scenes"] += added
    for key in ("expectedScenePaths", "resolvedScenePaths"):
        definition[key] = list(definition.get(key, [])) + [scene["scene"] for scene in added]
    definition["variant"] = overlay.get("displayName") or definition.get("variant")
    definition["environment"] = {"variantId": overlay.get("variantId", ""), "displayName": overlay.get("displayName", ""),
        "kind": "overlay", "sourceMod": overlay.get("sourceMod", ""), "overlayScenes": [scene["name"] for scene in added],
        "rules": {"hide": rules(overlay.get("hideFile"), "hide", ("position",)),
                  "move": rules(overlay.get("moveFile"), "moved", ("from", "to"))}}
    return definition


def _affine(position, rotation, scale):
    x, y, z, w = rotation
    rows = [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
            [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
            [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]]
    return [[rows[i][0] * scale[0], rows[i][1] * scale[1], rows[i][2] * scale[2], position[i]] for i in range(3)]


def _compose(parent, child):
    return [[sum(parent[i][k] * child[k][j] for k in range(3)) + (parent[i][3] if j == 3 else 0) for j in range(4)] for i in range(3)]


def _inverse_point(matrix, point):
    """Solve matrix * local = point for the local position (Cramer's rule on the 3x3 part)."""
    a = [row[:3] for row in matrix]
    b = [point[i] - matrix[i][3] for i in range(3)]
    det = lambda m: (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
                     + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
    base = det(a)
    if abs(base) < 1e-12:
        raise ValueError("degenerate parent transform")
    return [det([[b[r] if c == column else a[r][c] for c in range(3)] for r in range(3)]) / base for column in range(3)]


def _scene_world(source, names):
    """World matrices for native transforms whose GameObject name is in names."""
    nodes, objects = {}, {}
    for obj in UnityPy.load(str(source)).objects:
        if obj.type.name == "Transform":
            value = obj.read()
            nodes[str(obj.path_id)] = (str(pointer_id(value.m_Father)), _affine(vec(value.m_LocalPosition), quat(value.m_LocalRotation), vec(value.m_LocalScale)),
                                       pointer_id(value.m_GameObject))
        elif obj.type.name == "GameObject":
            objects[obj.path_id] = obj
    worlds = {}

    def world(node):
        chain = []
        while node in nodes and node not in worlds:
            chain.append(node)
            node = nodes[node][0]
        matrix = worlds.get(node)
        for current in reversed(chain):
            local = nodes[current][1]
            matrix = local if matrix is None else _compose(matrix, local)
            worlds[current] = matrix
        return worlds.get(chain[0] if chain else node)

    found = []
    for node, (parent, _, game_object) in nodes.items():
        reader = objects.get(game_object)
        if reader is None:
            continue
        name = reader.read().m_Name
        if name in names:
            matrix = world(node)
            found.append({"transform": node, "name": name, "world": [matrix[0][3], matrix[1][3], matrix[2][3]],
                          "parentWorld": world(parent) if parent in nodes else None})
    return found


def apply_environment_rules(definition, output):
    """Apply an overlay environment's own hide and move rules to the cached native scenes.

    Matching mirrors the mod: hidden props by exact name within 0.05 m on each axis, moved objects
    by exact name within 0.5 m of their source position, searching the named scene before others
    that share its prefix. Re-applying to an already processed cache changes nothing.
    """
    environment = definition.get("environment") or {}
    rules = environment.get("rules") or {}
    hide, move = list(rules.get("hide") or []), list(rules.get("move") or [])
    report = {"hide": {"total": len(hide), "matched": 0, "unmatched": []},
              "move": {"total": len(move), "matched": 0, "withoutGeometry": [], "unmatched": []}}
    if not hide and not move:
        return report
    native = [scene for scene in definition["scenes"] if not scene.get("overlay")]
    names = {row["name"] for row in hide + move}
    prefixes = {row["scene"][:row["scene"].find("_") + 1] for row in hide + move if "_" in row["scene"]}
    candidates = [scene for scene in native if any(scene["name"].startswith(prefix) for prefix in prefixes) or
                  any(scene["name"] == row["scene"] for row in hide + move)]
    found = {scene["index"]: _scene_world(scene["path"], names) for scene in candidates}
    edits = {}

    def ordered(row):
        exact = [scene for scene in candidates if scene["name"] == row["scene"]]
        prefix = row["scene"][:row["scene"].find("_") + 1] if "_" in row["scene"] else row["scene"]
        return exact + [scene for scene in candidates if scene not in exact and scene["name"].startswith(prefix)]

    taken = set()
    for row in hide:
        match = next(((scene, node) for scene in ordered(row) for node in found[scene["index"]]
                      if (scene["index"], node["transform"]) not in taken and node["name"] == row["name"] and
                      all(abs(node["world"][axis] - row["position"][axis]) < 0.05 for axis in range(3))), None)
        if match is None:
            report["hide"]["unmatched"].append(row["name"])
            continue
        taken.add((match[0]["index"], match[1]["transform"]))
        edits.setdefault(match[0]["index"], {"hide": set(), "move": {}})["hide"].add(match[1]["transform"])
        report["hide"]["matched"] += 1
    for row in move:
        match = next(((scene, node) for scene in ordered(row) for node in found[scene["index"]]
                      if node["name"] == row["name"] and sum((node["world"][axis] - row["from"][axis]) ** 2 for axis in range(3)) < 0.25), None)
        if match is None:
            report["move"]["unmatched"].append(row["name"])
            continue
        scene, node = match
        local = list(row["to"]) if node["parentWorld"] is None else _inverse_point(node["parentWorld"], row["to"])
        edits.setdefault(scene["index"], {"hide": set(), "move": {}})["move"][node["transform"]] = (row["name"], local)
        report["move"]["matched"] += 1
    for index, change in edits.items():
        scene_file = output / f"scene-{index}.json"
        if not scene_file.is_file():
            continue
        content = json.loads(scene_file.read_text(encoding="utf-8"))
        parents = {item["id"]: item["parent"] for item in content.get("transforms", [])}

        def hidden(node):
            seen = 0
            while node in parents and seen < 10000:
                if node in change["hide"]:
                    return True
                node, seen = parents[node], seen + 1
            return node in change["hide"]

        content["instances"] = [item for item in content.get("instances", []) if not hidden(item["transform"])]
        content["terrains"] = [item for item in content.get("terrains", []) if not hidden(item["transform"])]
        by_id = {item["id"]: item for item in content.get("transforms", [])}
        for node, (name, local) in change["move"].items():
            if node in by_id:
                by_id[node]["position"] = [float(value) for value in local]
            else:
                report["move"]["withoutGeometry"].append(name)
        content["environmentRules"] = {"hidden": sorted(change["hide"]), "moved": sorted(change["move"])}
        scene_bytes = json.dumps(content, separators=(",", ":")).encode("utf-8")
        _publish(scene_file, lambda temporary: temporary.write_bytes(scene_bytes))
    return report


def finalize_map(definition, results, failed, output):
    """Write the cache manifest. Results are ordered like the map's scene list."""
    order = {scene["index"]: number for number, scene in enumerate(definition["scenes"])}
    results = sorted(results, key=lambda entry: order.get(entry["index"], len(order)))
    failed = sorted(failed, key=lambda entry: order.get(entry["index"], len(order)))
    references = []
    selected_results = {entry["index"]: entry for entry in results}
    excluded_paths = {entry["scene"]: entry for entry in definition["excludedScenes"]}
    missing_paths = set(definition["missingScenePaths"])
    unshipped_paths = set(definition.get("unshippedScenePaths", []))
    selected_paths = {entry["scene"]: entry for entry in definition["scenes"]}
    for scene_path in definition["expectedScenePaths"]:
        if scene_path in unshipped_paths:
            references.append({"scene": scene_path, "status": "unshipped",
                "reason": "Referenced by the map's scene preset but absent from this game build's scene list; the game cannot load it either"})
        elif scene_path in missing_paths:
            references.append({"scene": scene_path, "status": "missing", "reason": "Scene file absent from installed game"})
        elif scene_path in excluded_paths:
            references.append({"scene": scene_path, "status": "excluded", "reason": excluded_paths[scene_path]["reason"]})
        else:
            index = selected_paths[scene_path]["index"]
            scene_failed = next((entry["reason"] for entry in failed if entry["index"] == index), "")
            references.append({"scene": scene_path, "status": ("partial" if scene_failed else "extracted") if index in selected_results else "failed",
                "index": index, "renderers": selected_results.get(index, {}).get("instances", 0), "reason": scene_failed})
    manifest = {"schemaVersion": CACHE_SCHEMA, "completenessVersion": 3,
        "complete": not failed and not definition["missingScenePaths"], "mapId": definition["id"],
        "displayName": definition["displayName"], "variant": definition["variant"],
        "unity": definition["unityVersion"], "cameraPosition": definition["cameraPosition"],
        "cameraYaw": definition["cameraYaw"], "scenes": results,
        "expectedScenePaths": definition["expectedScenePaths"], "discoveredScenePaths": [entry["scene"] for entry in definition["scenes"]],
        "resolvedScenePaths": definition["resolvedScenePaths"], "excludedScenes": definition["excludedScenes"],
        "missingScenePaths": definition["missingScenePaths"], "unshippedScenePaths": definition.get("unshippedScenePaths", []), "failedScenes": failed, "sceneReferences": references}
    if definition.get("environment"):
        environment = {key: value for key, value in definition["environment"].items() if key != "rules"}
        environment["rules"] = apply_environment_rules(definition, output)
        manifest["environment"] = environment
    temporary = output / "manifest.json.tmp"
    temporary.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    temporary.replace(output / "manifest.json")
    return manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--game", required=True)
    parser.add_argument("--output")
    parser.add_argument("--scene", type=int)
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    scenes = factory_scenes(args.game)
    if not args.output:
        print(json.dumps({"unity": "2022.3.43f1", "scenes": [{"index": i, "name": n, "exists": p.exists(), "bytes": p.stat().st_size if p.exists() else 0} for i, n, p in scenes]}))
        return
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    selected = [row for row in scenes if args.scene is None or row[0] == args.scene]
    if not selected:
        raise ValueError("No matching Factory geometry scene")
    result = []
    for index, name, source in selected:
        if not source.exists():
            raise FileNotFoundError(source)
        result.append(export_scene(index, name, source, output, args.limit))
        print(json.dumps(result[-1]), flush=True)
    (output / "manifest.json").write_text(json.dumps({"schemaVersion": 4, "complete": True, "mapId": "factory4_day", "unity": "2022.3.43f1", "scenes": result}, indent=2), encoding="utf-8")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Factory extraction failed: {error}", file=sys.stderr)
        sys.exit(1)
