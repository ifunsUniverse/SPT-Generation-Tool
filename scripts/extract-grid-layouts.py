"""Extract native UI compartment positions; no textures or models are copied.

Usage: python scripts/extract-grid-layouts.py <EscapeFromTarkov_Data/resources.assets>
Coordinates use EFT's 63-pixel cell pitch. Runtime dimensions come from SPT templates.
"""
import json
import sys
from pathlib import Path
import UnityPy

env = UnityPy.load(sys.argv[1])
layouts = {}
for obj in env.objects:
    if obj.type.name != 'GameObject':
        continue
    game_object = obj.read()
    for component in game_object.m_Component:
        transform = component.component.deref()
        if transform.type.name != 'RectTransform':
            continue
        transform = transform.read()
        if transform.m_Father:
            continue
        grids = []
        for child in transform.m_Children:
            rect = child.deref_parse_as_object()
            if rect.m_GameObject.deref_parse_as_object().m_Name.startswith('GridView'):
                grids.append({'x': rect.m_AnchoredPosition.x, 'y': -rect.m_AnchoredPosition.y})
        if grids:
            x, y = min(g['x'] for g in grids), min(g['y'] for g in grids)
            layouts[game_object.m_Name] = [{'x': (g['x']-x)/63, 'y': (g['y']-y)/63} for g in grids]
output = Path(__file__).resolve().parent.parent / 'electron/data/grid-layouts.json'
output.write_text(json.dumps(layouts, separators=(',', ':')), encoding='utf-8')
print(f'Extracted {len(layouts)} native compartment layouts into {output}')
