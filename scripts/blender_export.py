"""Write an editable glTF binary from the existing item mesh preview reader.

The original Unity bundles are exported separately. glTF is an authoring aid,
not a lossless Unity prefab or a replacement for the EFT SDK build step.
"""
import base64
import json
import struct
from pathlib import Path


def export_glb(reader, key, destination, meshes=None):
    if meshes is None:
        variants = reader.export_authoring(key)
        meshes = variants.get('wearable') or variants.get('loot')
    if not meshes:
        raise ValueError('No supported item mesh was found for Blender export.')
    blob = bytearray()
    document = {
        'asset': {'version': '2.0', 'generator': 'SPT Generation Tool'},
        'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [],
        'buffers': [{'byteLength': 0}], 'bufferViews': [], 'accessors': [],
        'materials': [], 'textures': [], 'images': [],
    }
    texture_lookup = {}

    def view(payload, target=None):
        while len(blob) % 4:
            blob.append(0)
        index = len(document['bufferViews'])
        record = {'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(payload)}
        if target:
            record['target'] = target
        document['bufferViews'].append(record)
        blob.extend(payload)
        return index

    def accessor(payload, component, kind, count, target, minimum=None, maximum=None):
        record = {'bufferView': view(payload, target), 'componentType': component,
                  'count': count, 'type': kind}
        if minimum is not None:
            record['min'] = minimum
            record['max'] = maximum
        document['accessors'].append(record)
        return len(document['accessors']) - 1

    for mesh in meshes:
        positions = base64.b64decode(mesh['positions'])
        indices = base64.b64decode(mesh['indices'])
        if len(positions) % 12 or len(indices) % 4 or not positions or not indices:
            continue
        coordinates = struct.unpack('<' + 'f' * (len(positions) // 4), positions)
        low = [min(coordinates[axis::3]) for axis in range(3)]
        high = [max(coordinates[axis::3]) for axis in range(3)]
        attributes = {'POSITION': accessor(positions, 5126, 'VEC3', len(positions) // 12, 34962, low, high)}
        normals = base64.b64decode(mesh.get('normals', ''))
        if len(normals) == len(positions):
            attributes['NORMAL'] = accessor(normals, 5126, 'VEC3', len(normals) // 12, 34962)
        uv = base64.b64decode(mesh.get('uv', ''))
        if len(uv) == (len(positions) // 12) * 8:
            values = struct.unpack('<' + 'f' * (len(uv) // 4), uv)
            # Unity UVs start at the bottom; glTF texture coordinates start at
            # the top. Keep the PNG untouched and flip only the V coordinates.
            converted = struct.pack('<' + 'f' * len(values),
                                    *(1.0 - value if index % 2 else value
                                      for index, value in enumerate(values)))
            attributes['TEXCOORD_0'] = accessor(converted, 5126, 'VEC2', len(uv) // 8, 34962)
        materials = []
        for material in mesh.get('materials', []):
            color = [max(0.0, min(1.0, float(v))) for v in material.get('color', [1, 1, 1])[:3]]
            entry = {'name': material.get('name', 'Material'), 'pbrMetallicRoughness': {
                'baseColorFactor': color + [1.0], 'metallicFactor': 0.0, 'roughnessFactor': 1.0},
                'doubleSided': True}
            texture_id = material.get('map')
            if texture_id in reader.textures:
                if texture_id not in texture_lookup:
                    image_data = base64.b64decode(reader.textures[texture_id].split(',', 1)[1])
                    document['images'].append({'bufferView': view(image_data), 'mimeType': 'image/png',
                                               'name': texture_id})
                    document['textures'].append({'source': len(document['images']) - 1})
                    texture_lookup[texture_id] = len(document['textures']) - 1
                entry['pbrMetallicRoughness']['baseColorTexture'] = {'index': texture_lookup[texture_id]}
            document['materials'].append(entry)
            materials.append(len(document['materials']) - 1)
        groups = mesh.get('groups') or [{'start': 0, 'count': len(indices) // 4, 'materialIndex': 0}]
        primitives = []
        for group in groups:
            start, count = int(group['start']), int(group['count'])
            if count < 3 or start < 0 or start + count > len(indices) // 4:
                continue
            subset = indices[start * 4:(start + count) * 4]
            primitive = {'attributes': attributes, 'indices': accessor(subset, 5125, 'SCALAR', count, 34963), 'mode': 4}
            if materials:
                primitive['material'] = materials[min(int(group.get('materialIndex', 0)), len(materials) - 1)]
            primitives.append(primitive)
        if primitives:
            document['meshes'].append({'name': mesh.get('name', 'Item mesh'), 'primitives': primitives})
            document['nodes'].append({'name': mesh.get('name', 'Item mesh'), 'mesh': len(document['meshes']) - 1})
            document['scenes'][0]['nodes'].append(len(document['nodes']) - 1)
    if not document['meshes']:
        raise ValueError('No supported triangles were found for Blender export.')
    document['buffers'][0]['byteLength'] = len(blob)
    payload = json.dumps(document, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    payload += b' ' * (-len(payload) % 4)
    blob.extend(b'\0' * (-len(blob) % 4))
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix('.tmp')
    with temporary.open('wb') as target:
        target.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(payload) + 8 + len(blob)))
        target.write(struct.pack('<I4s', len(payload), b'JSON'))
        target.write(payload)
        target.write(struct.pack('<I4s', len(blob), b'BIN\0'))
        target.write(blob)
    temporary.replace(destination)
    return {'meshCount': len(document['meshes']), 'textureCount': len(document['images']), 'warnings': reader.warnings}
