"""Summarize locally installed map scene coverage without extracting geometry."""
import argparse
from raid_scene_export import discover_maps

parser = argparse.ArgumentParser()
parser.add_argument("game")
args = parser.parse_args()
for entry in discover_maps(args.game):
    print(f"{entry['id']}: {len(entry['scenes'])} selected, "
          f"{len(entry['excludedScenes'])} excluded, "
          f"{len(entry['missingScenePaths'])} missing; {entry['diagnostic']}")
