"""Read-only inspection of serialized EFT door fields for a known native scene."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".tools" / "typetree"))

import UnityPy
from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator
from UnityPy.classes.PPtr import PPtr

scene = Path(sys.argv[1])
managed = Path(sys.argv[2])
environment = UnityPy.load(str(scene))
door_ids = []
for obj in environment.objects:
    if obj.type.name != "MonoBehaviour":
        continue
    try:
        base = obj.read_typetree(check_read=False)
        script = PPtr(**base["m_Script"], assetsfile=obj.assets_file).deref()
        if script and script.read().m_ClassName == "Door":
            game_object = PPtr(**base["m_GameObject"], assetsfile=obj.assets_file).deref()
            door_ids.append((obj.path_id, game_object.read().m_Name if game_object else "missing"))
    except Exception:
        continue
generator = TypeTreeGenerator(environment.objects[0].assets_file.unity_version)
generator.load_local_dll_folder(str(managed))
environment.typetree_generator = generator
count = 0
for obj in environment.objects:
    match = next((name for path_id, name in door_ids if path_id == obj.path_id), None)
    if match is None:
        continue
    try:
        tree = obj.read_typetree(check_read=False)
        print("DOOR", obj.path_id, obj.byte_size, match)
        print({key: value for key, value in tree.items() if key in (
            "Id", "_doorState", "OpenAngle", "CloseAngle", "DoorAxis", "DoorForward", "_currentAngle", "_keepRotation", "ShutShift")})
        count += 1
        if count >= 2:
            break
    except Exception as error:
        print("ERROR", obj.path_id, type(error).__name__, error)
