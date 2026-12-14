"""Verify the packaged reader can upgrade cached scenes with native door data."""
import json
import shutil
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = root / ".test-output" / "raid-0234-factory" / "manifest.json"
folder = root / ".test-output" / "raid-packaged-metadata"
reader = root / "model-reader-dist" / "model-reader" / "model-reader.exe"
folder.mkdir(parents=True, exist_ok=True)
shutil.copyfile(source, folder / "manifest.json")
(folder / "metadata-request.json").write_text(json.dumps({"root": "E:\\SPT 4.1.X", "mapId": "factory4_day"}), encoding="utf-8")
result = subprocess.run([str(reader), str(folder / "metadata-request.json"), str(folder), "--raid-metadata"],
    capture_output=True, text=True, timeout=120, check=True)
data = json.loads((folder / "scene-530-objects.json").read_text(encoding="utf-8"))
doors = [component["door"] for item in data["objects"] for component in item.get("components", []) if component.get("door")]
assert data["schemaVersion"] == 2 and doors and any(abs(door["openAngle"]) > 50 for door in doors)
print(json.dumps({"scenes": len(json.loads((folder / "manifest.json").read_text())["scenes"]),
    "doorsInFactoryOffice": len(doors), "example": doors[0]["id"], "readerOutput": result.stdout.splitlines()[-1]}))
