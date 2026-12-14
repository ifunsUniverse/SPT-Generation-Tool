import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import raid_scene_export as export  # noqa: E402


class FakeHandler:
    def __init__(self, mesh):
        self.mesh = mesh
        self.m_Vertices, self.m_UV0, self.m_Normals = mesh["vertices"], [], []

    def process(self):
        pass

    def get_triangles(self):
        return self.mesh["triangles"]


class MeshClassificationTest(unittest.TestCase):
    def setUp(self):
        self.original = export.MeshHandler
        export.MeshHandler = FakeHandler
        self.folder = tempfile.TemporaryDirectory()

    def tearDown(self):
        export.MeshHandler = self.original
        self.folder.cleanup()

    def write(self, vertices, triangles):
        target = Path(self.folder.name) / "mesh.sptm"
        return export.write_mesh({"vertices": vertices, "triangles": triangles}, target), target

    def test_meshes_without_geometry_are_empty_not_failures(self):
        for vertices, triangles in (([], [[]]), ([(0, 0, 0), (1, 0, 0)], [[]])):
            reason, target = self.write(vertices, triangles)
            self.assertTrue(reason.startswith(export.EMPTY_MESH), reason)
            self.assertFalse(target.exists())

    def test_invalid_geometry_is_a_reported_failure(self):
        reason, target = self.write([(0, 0, 0)] * 3, [[(0, 1, 5)]])
        self.assertIn("outside the mesh", reason)
        self.assertFalse(reason.startswith(export.EMPTY_MESH))
        self.assertFalse(target.exists())

    def test_valid_mesh_is_written(self):
        reason, target = self.write([(0, 0, 0), (1, 0, 0), (0, 1, 0)], [[(0, 1, 2)]])
        self.assertEqual(reason, "")
        self.assertEqual(target.read_bytes()[:4], b"SPM2")


class DiffuseSlotsTest(unittest.TestCase):
    def test_legacy_and_distant_rock_slots(self):
        from types import SimpleNamespace
        tex = SimpleNamespace(m_Texture=True)
        self.assertEqual(list(export.diffuse_slots({"_Aldebo": tex, "_Normalmap": tex})), ["_Aldebo"])
        self.assertEqual(list(export.diffuse_slots({"_TopAlbedoASmoothness": tex})), [])
        mountain = dict.fromkeys(("_BaseNormalMap", "_BaseAOANoiseMask", "_TopAlbedoASmoothness"), tex)
        self.assertEqual(list(export.diffuse_slots(mountain)), ["_TopAlbedoASmoothness"])
        mountain["_BaseAlbedoASmoothness"] = tex
        self.assertEqual(list(export.diffuse_slots(mountain)), ["_BaseAlbedoASmoothness", "_TopAlbedoASmoothness"])

    def test_rock_uses_base_albedo_not_top_blend_or_normal(self):
        from types import SimpleNamespace
        entries = {key: SimpleNamespace(m_Texture=True) for key in
                   ("_BaseNormalMap", "_TopAlbedoASmoothness", "_BaseAlbedoASmoothness")}
        entries["_MainTex"] = SimpleNamespace(m_Texture=False)
        self.assertEqual(list(export.diffuse_slots(entries)), ["_BaseAlbedoASmoothness"])
        entries["_MainTex"].m_Texture = True
        self.assertEqual(list(export.diffuse_slots(entries)), ["_MainTex", "_BaseAlbedoASmoothness"])


class SceneCompletenessTest(unittest.TestCase):
    def definition(self, missing=(), unshipped=()):
        scene = {"index": 1, "name": "Main", "scene": "Assets/Main.unity"}
        return {"id": "bigmap", "displayName": "Customs", "variant": "Standard", "unityVersion": "2022.3.43f1",
                "cameraPosition": [0, 0, 0], "cameraYaw": 0, "scenes": [scene], "excludedScenes": [],
                "missingScenePaths": list(missing), "unshippedScenePaths": list(unshipped),
                "resolvedScenePaths": ["Assets/Main.unity"],
                "expectedScenePaths": ["Assets/Main.unity", *missing, *unshipped]}

    def finalize(self, definition):
        with tempfile.TemporaryDirectory() as folder:
            return export.finalize_map(definition, [{"index": 1, "instances": 3}], [], Path(folder))

    def test_scene_absent_from_the_game_build_does_not_make_the_map_partial(self):
        manifest = self.finalize(self.definition(unshipped=["Assets/Lighthouse_Loot.unity"]))
        self.assertTrue(manifest["complete"])
        self.assertEqual(manifest["sceneReferences"][1]["status"], "unshipped")

    def test_installed_scene_file_missing_still_makes_the_map_partial(self):
        manifest = self.finalize(self.definition(missing=["Assets/Other.unity"]))
        self.assertFalse(manifest["complete"])
        self.assertEqual(manifest["sceneReferences"][1]["status"], "missing")


if __name__ == "__main__":
    unittest.main()


class SceneReplacementTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        root = Path(self.folder.name)
        self.bundles = [root / "scene_a.bundle", root / "shared.bundle"]
        for bundle in self.bundles:
            bundle.write_bytes(b"x")
        self.originals = export.scan_bundles
        export.scan_bundles = lambda bundles: ({"cab-shared": str(self.bundles[1])},
                                               {"assets/mod/a_mi.unity": str(self.bundles[0])},
                                               {str(self.bundles[0]): {"cab-shared"}, str(self.bundles[1]): set()})
        native = {"id": "interchange", "scenes": [{"index": 3, "name": "A", "path": "level3", "scene": "Assets/A.unity"},
                                                  {"index": 4, "name": "B", "path": "level4", "scene": "Assets/B.unity"}],
                  "expectedScenePaths": ["Assets/A.unity", "Assets/B.unity", "Assets/AI.unity"], "resolvedScenePaths": ["Assets/A.unity", "Assets/B.unity"],
                  "diagnostic": "", "missingScenePaths": [], "excludedScenes": [{"scene": "Assets/AI.unity", "reason": "no geometry"}]}
        self.request = {"mapId": "interchange", "definition": native,
                        "replacement": {"bundles": [str(path) for path in self.bundles], "variantId": "mi", "displayName": "Rework",
                                        "scenes": [{"original": "Assets/A.unity", "replacement": "Assets/Mod/A_MI.unity"},
                                                   {"original": "Assets/AI.unity", "replacement": "Assets/Mod/AI_MI.unity"}]}}

    def tearDown(self):
        export.scan_bundles = self.originals
        self.folder.cleanup()

    def test_replaced_scenes_come_from_bundles_with_their_dependencies(self):
        definition = export.variant_definition(self.request)
        replaced = definition["scenes"][0]
        self.assertEqual((replaced["name"], replaced["path"], replaced["dependencies"]), ("A_MI", str(self.bundles[0]), [str(self.bundles[1])]))
        self.assertEqual(definition["scenes"][1]["path"], "level4")
        self.assertEqual(definition["expectedScenePaths"], ["Assets/Mod/A_MI.unity", "Assets/B.unity", "Assets/AI.unity"])
        self.assertEqual(definition["environment"]["unreplacedNativeScenes"], ["B"])

    def test_declared_replacement_without_a_bundle_never_falls_back_to_the_native_scene(self):
        self.request["replacement"]["scenes"][0]["replacement"] = "Assets/Mod/Missing.unity"
        with self.assertRaisesRegex(ValueError, "no installed bundle"):
            export.variant_definition(self.request)


class EnvironmentRulesTest(unittest.TestCase):
    """Overlay hide/move rules applied to a cached native scene, matching the mod's own matcher."""

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.output = Path(self.folder.name)
        self.original = export._scene_world
        # Parent "10" sits at (5, 0, 0) rotated 90 degrees about Y; "11" and "12" are its children.
        rotated = export._affine([5, 0, 0], [0, 0.7071068, 0, 0.7071068], [1, 1, 1])
        nodes = [{"transform": "11", "name": "Crate", "world": [5, 0, -1], "parentWorld": rotated},
                 {"transform": "12", "name": "Gate", "world": [5, 0, -3], "parentWorld": rotated},
                 {"transform": "13", "name": "Crate", "world": [40, 0, 0], "parentWorld": None}]
        export._scene_world = lambda source, names: [node for node in nodes if node["name"] in names]
        scene = {"transforms": [{"id": "10", "parent": "0", "position": [5, 0, 0]}, {"id": "11", "parent": "10", "position": [1, 0, 0]},
                                {"id": "12", "parent": "10", "position": [3, 0, 0]}, {"id": "14", "parent": "11", "position": [0, 1, 0]}],
                 "instances": [{"transform": "14", "mesh": "a"}, {"transform": "12", "mesh": "b"}, {"transform": "10", "mesh": "c"}],
                 "terrains": []}
        (self.output / "scene-7.json").write_text(json.dumps(scene), encoding="utf-8")
        self.definition = {"scenes": [{"index": 7, "name": "Lab_main", "path": "level7"},
                                      {"index": 9001, "name": "Layer", "path": "x.bundle", "overlay": True}],
                           "environment": {"rules": {
                               "hide": [{"scene": "Lab_main", "name": "Crate", "position": [5.01, 0, -1.02]},
                                        {"scene": "Lab_main", "name": "Crate", "position": [9, 9, 9]}],
                               "move": [{"scene": "Lab_main", "name": "Gate", "from": [5.2, 0, -3.1], "to": [5, 3, -3]}]}}}

    def tearDown(self):
        export._scene_world = self.original
        self.folder.cleanup()

    def test_rules_hide_subtrees_move_in_parent_space_and_are_idempotent(self):
        report = export.apply_environment_rules(self.definition, self.output)
        self.assertEqual((report["hide"]["matched"], report["hide"]["unmatched"]), (1, ["Crate"]))
        self.assertEqual(report["move"]["matched"], 1)
        scene = json.loads((self.output / "scene-7.json").read_text(encoding="utf-8"))
        # The hidden crate's child renderer goes; its sibling and the parent stay.
        self.assertEqual([item["mesh"] for item in scene["instances"]], ["b", "c"])
        gate = next(item for item in scene["transforms"] if item["id"] == "12")
        # World (5, 3, -3) under a parent at (5, 0, 0) rotated 90 degrees about Y is local (3, 3, 0).
        for actual, expected in zip(gate["position"], [3, 3, 0]):
            self.assertAlmostEqual(actual, expected, places=4)
        again = export.apply_environment_rules(self.definition, self.output)
        self.assertEqual((again["hide"]["matched"], again["move"]["matched"]), (1, 1))
        self.assertEqual(json.loads((self.output / "scene-7.json").read_text(encoding="utf-8"))["instances"], scene["instances"])
