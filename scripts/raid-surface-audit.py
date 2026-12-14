"""Inspect oversized or textureless cached map renderers without changing the cache."""
import argparse
import json
import math
import struct
from pathlib import Path


def bounds(path):
    with path.open("rb") as stream:
        magic, count, _ = struct.unpack("<4sII", stream.read(12))
        if magic != b"SPM2":
            return None
        low = [math.inf] * 3
        high = [-math.inf] * 3
        for _ in range(count):
            vertex = struct.unpack("<3f", stream.read(12))
            stream.read(20)
            for axis in range(3):
                low[axis] = min(low[axis], vertex[axis])
                high[axis] = max(high[axis], vertex[axis])
        return low, high


def local_matrix(value):
    x, y, z, w = value["rotation"]
    sx, sy, sz = value["scale"]
    return [
        [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, value["position"][0]],
        [2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz, value["position"][1]],
        [2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, value["position"][2]],
        [0, 0, 0, 1],
    ]


def multiply(a, b):
    return [[sum(a[row][k] * b[k][col] for k in range(4)) for col in range(4)] for row in range(4)]


def transformed_bounds(low, high, matrix):
    points = [[sum(matrix[row][axis] * (high[axis] if corner & (1 << axis) else low[axis]) for axis in range(3)) + matrix[row][3]
               for row in range(3)] for corner in range(8)]
    return [min(point[axis] for point in points) for axis in range(3)], [max(point[axis] for point in points) for axis in range(3)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest")
    parser.add_argument("--point", nargs=3, type=float)
    parser.add_argument("--radius", type=float, default=100)
    parser.add_argument("--limit", type=int, default=80)
    args = parser.parse_args()
    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    mesh_root = Path(args.manifest).parent / "meshes"
    mesh_cache = {}
    rows = []
    for summary in manifest["scenes"]:
        scene = json.loads(Path(summary["path"]).read_text(encoding="utf-8"))
        transforms = {item["id"]: item for item in scene["transforms"]}
        world_cache = {}
        identity = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]

        def world(key):
            if key not in world_cache:
                value = transforms.get(key)
                world_cache[key] = multiply(world(value["parent"]), local_matrix(value)) if value else identity
            return world_cache[key]

        materials = {item["id"]: item for item in scene["materials"]}
        for instance in scene["instances"]:
            filename = instance["mesh"]
            if filename not in mesh_cache:
                mesh_cache[filename] = bounds(mesh_root / filename)
            local = mesh_cache[filename]
            if not local:
                continue
            low, high = transformed_bounds(*local, world(instance["transform"]))
            size = [high[axis] - low[axis] for axis in range(3)]
            if args.point and not all(low[axis] - args.radius <= args.point[axis] <= high[axis] + args.radius for axis in range(3)):
                continue
            material = materials.get(next(iter(instance["materials"]), ""), {})
            rank = max(size) * (2 if not material.get("texture") else 1)
            rows.append((rank, {"scene": scene["sceneName"], "name": instance["name"], "mesh": filename,
                                "material": material.get("id", ""), "texture": material.get("texture", ""),
                                "low": [round(value, 1) for value in low], "high": [round(value, 1) for value in high],
                                "size": [round(value, 1) for value in size]}))
    for _, row in sorted(rows, key=lambda item: -item[0])[:args.limit]:
        print(json.dumps(row))


if __name__ == "__main__":
    main()
