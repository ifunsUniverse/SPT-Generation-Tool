"""Read-only audit of native scene MonoBehaviour classes and candidate doors."""
import collections
import sys
import UnityPy
from UnityPy.classes.PPtr import PPtr

scene = sys.argv[1]
env = UnityPy.load(scene)
classes = collections.Counter()
matches = []
scripts = {}
for obj in env.objects:
    if obj.type.name != "MonoBehaviour":
        continue
    try:
        tree = obj.read_typetree(check_read=False)
        script_ref = tree.get("m_Script")
        key = (script_ref["m_FileID"], script_ref["m_PathID"])
        if key not in scripts:
            script = PPtr(**script_ref, assetsfile=obj.assets_file).deref()
            scripts[key] = script.read().m_ClassName if script else "unresolved"
        kind = scripts[key]
        classes[kind] += 1
        if any(word in kind.lower() for word in ("door", "interactive", "gate")):
            game_object = PPtr(**tree["m_GameObject"], assetsfile=obj.assets_file).deref()
            matches.append((obj.path_id, kind, game_object.read().m_Name if game_object else "unresolved", list(tree.keys())[:35]))
    except Exception:
        continue
print(scene, "components", sum(classes.values()), "classes", len(classes))
print("common", classes.most_common(12))
for match in matches if len(sys.argv) > 2 and sys.argv[2] == '--all' else matches[:50]:
    print("interactive", match)
