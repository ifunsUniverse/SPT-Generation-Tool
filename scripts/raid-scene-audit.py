"""Read-only counts for installed raid scenes; useful when a map looks incomplete."""
import argparse
import json
import re
from pathlib import Path

import UnityPy

from raid_scene_export import discover_maps, game_components, pointer_id


def audit_scene(scene):
    environment = UnityPy.load(scene["path"])
    counts = {}
    for obj in environment.objects:
        counts[obj.type.name] = counts.get(obj.type.name, 0) + 1
    stats = {"renderers": counts.get("MeshRenderer", 0), "active": 0,
             "withFilter": 0, "resolvedMeshes": 0, "unresolvedMeshes": 0,
             "disabled": 0, "disabledExamples": [], "disabledLod0": 0,
             "disabledNonLod": 0, "disabledActiveLod0": 0, "disabledActiveNonLod": 0,
             "activeLod0": 0, "resolvedExamples": [], "errors": 0, "examples": []}
    for obj in environment.objects:
        if obj.type.name != "MeshRenderer":
            continue
        try:
            renderer = obj.read()
            if not renderer.m_Enabled:
                stats["disabled"] += 1
                if len(stats["disabledExamples"]) < 16:
                    try:
                        stats["disabledExamples"].append(renderer.m_GameObject.deref_parse_as_object().m_Name)
                    except Exception:
                        pass
                try:
                    name = renderer.m_GameObject.deref_parse_as_object().m_Name
                    active = renderer.m_GameObject.deref_parse_as_object().m_IsActive
                    if re.search(r"(?:^|[_ ])lod[_ ]?0", name, re.I):
                        stats["disabledLod0"] += 1
                        if active: stats["disabledActiveLod0"] += 1
                    elif not re.search(r"(?:^|[_ ])lod[_ ]?[1-9]|shadow|collider", name, re.I):
                        stats["disabledNonLod"] += 1
                        if active: stats["disabledActiveNonLod"] += 1
                except Exception:
                    pass
                continue
            game_object = renderer.m_GameObject.deref_parse_as_object()
            if not game_object.m_IsActive:
                continue
            stats["active"] += 1
            if re.search(r"(?:^|[_ ])lod[_ ]?0", game_object.m_Name, re.I):
                stats["activeLod0"] += 1
            components = game_components(game_object)
            if "MeshFilter" not in components:
                continue
            stats["withFilter"] += 1
            mesh = components["MeshFilter"].deref_parse_as_object().m_Mesh
            if pointer_id(mesh) and mesh.deref() is not None:
                stats["resolvedMeshes"] += 1
                if len(stats["resolvedExamples"]) < 16:
                    stats["resolvedExamples"].append(game_object.m_Name)
            else:
                stats["unresolvedMeshes"] += 1
                if len(stats["examples"]) < 6:
                    stats["examples"].append(game_object.m_Name)
        except Exception as exc:
            stats["errors"] += 1
            if len(stats["examples"]) < 6:
                stats["examples"].append(str(exc)[:100])
    return {"name": scene["name"], "index": scene["index"], "counts": counts, "meshAudit": stats}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--game", required=True)
    parser.add_argument("--map", default="interchange")
    parser.add_argument("--scene", action="append")
    parser.add_argument("--index", type=int, action="append")
    args = parser.parse_args()
    definition = next(m for m in discover_maps(args.game) if m["id"] == args.map)
    scenes = definition["scenes"]
    if args.index:
        data = Path(args.game) / "EscapeFromTarkov_Data"
        build = next(obj.read() for obj in UnityPy.load(str(data / "globalgamemanagers")).objects
                     if obj.type.name == "BuildSettings")
        scenes = [{"name": Path(build.scenes[index]).stem, "index": index,
                   "path": str(data / f"level{index}")} for index in args.index]
    for scene in scenes:
        if args.scene and scene["name"] not in args.scene:
            continue
        print(json.dumps(audit_scene(scene)), flush=True)
