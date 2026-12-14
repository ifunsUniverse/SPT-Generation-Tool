using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        [Serializable] sealed class VanillaSpawnData
        {
            public int schema;
            public string mapId;
            public bool hasLoot, hasCharacters;
            public VanillaSpawnPoint[] points;
        }
        [Serializable] sealed class VanillaCandidate { public string id; public float weight; }
        [Serializable] sealed class VanillaSpawnPoint
        {
            public string id, sourceId, kind, source, group, zone, infiltration, categories, sides;
            public float[] position;
            public float probability, groupWeight, yaw;
            public VanillaCandidate[] pool;
            public int layer = -1;
            public Vector3 World => new Vector3(position[0], position[1], position[2]);
        }

        static readonly string[] vanillaKinds = { "loot", "ai", "aipmc", "pmc" };
        static readonly string[] vanillaLabels = { "Loose loot", "Scavs & bosses", "AI PMCs", "PMC player starts" };
        static readonly Color[] vanillaColors = {
            new Color32(185, 111, 247, 255), new Color32(248, 151, 67, 255),
            new Color32(233, 213, 108, 255), new Color32(88, 174, 245, 255),
        };
        const float VanillaDisplayDistance = 110f;
        readonly bool[] vanillaLayers = new bool[4];
        readonly int[] vanillaCounts = new int[4];
        readonly Matrix4x4[][] vanillaMatrices = {
            new Matrix4x4[1023], new Matrix4x4[1023], new Matrix4x4[1023], new Matrix4x4[1023]
        };
        readonly int[] vanillaBatchCounts = new int[4];
        VanillaSpawnData vanillaData;
        VanillaSpawnPoint vanillaSelected;
        bool vanillaInspect = true;
        Vector2 vanillaInspectorScroll;
        Mesh vanillaSphere, vanillaArrow;
        Material[] vanillaMaterials;

        void ClearVanillaSpawns()
        {
            vanillaData = null;
            vanillaSelected = null;
            Array.Clear(vanillaCounts, 0, vanillaCounts.Length);
        }

        void ReadVanillaSpawns(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                var data = JsonUtility.FromJson<VanillaSpawnData>(File.ReadAllText(path));
                if (data?.points == null || data.schema != 1 || data.mapId != currentMapId) return;
                data.points = data.points.Where(p => p?.position?.Length == 3).ToArray();
                foreach (var point in data.points)
                {
                    point.layer = Array.IndexOf(vanillaKinds, point.kind);
                    if (point.layer >= 0) vanillaCounts[point.layer]++;
                }
                vanillaData = data;
            }
            catch (Exception error) { AddDiagnostic("Vanilla spawn data unavailable: " + error.Message); }
        }

        bool EnsureVanillaGeometry()
        {
            if (vanillaMaterials != null) return true;
            var template = Resources.Load<Material>("RaidVanillaMarkerMaterial");
            if (template == null || !SystemInfo.supportsInstancing) return false;
            var primitive = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            vanillaSphere = primitive.GetComponent<MeshFilter>().sharedMesh;
            primitive.SetActive(false);
            Destroy(primitive);
            vanillaArrow = new Mesh { name = "Read-only vanilla spawn arrow" };
            vanillaArrow.vertices = new[] {
                new Vector3(-.27f,0,-.47f), new Vector3(.27f,0,-.47f), new Vector3(.27f,0,.13f),
                new Vector3(.58f,0,.13f), new Vector3(0,0,.85f), new Vector3(-.58f,0,.13f), new Vector3(-.27f,0,.13f),
            };
            vanillaArrow.triangles = new[] {0,1,2,0,2,6,3,4,5};
            vanillaArrow.RecalculateBounds();
            vanillaMaterials = vanillaColors.Select(color => new Material(template) { color = color }).ToArray();
            return true;
        }

        Vector3 VanillaMarkerCenter(VanillaSpawnPoint point)
        {
            return point.World + Vector3.up * (point.layer == 0 ? .10f : .14f);
        }

        void DrawVanillaBatch(int layer)
        {
            var count = vanillaBatchCounts[layer];
            if (count == 0) return;
            Graphics.DrawMeshInstanced(layer == 3 ? vanillaArrow : vanillaSphere, 0, vanillaMaterials[layer],
                vanillaMatrices[layer], count, null, ShadowCastingMode.Off, false, 0, view, LightProbeUsage.Off);
            vanillaBatchCounts[layer] = 0;
        }

        void RenderVanillaSpawns()
        {
            if (state != "loaded" || view == null || vanillaData?.points == null ||
                !(vanillaLayers[0] || vanillaLayers[1] || vanillaLayers[2] || vanillaLayers[3]) || !EnsureVanillaGeometry()) return;
            var cameraPosition = view.transform.position;
            foreach (var point in vanillaData.points)
            {
                var layer = point.layer;
                if (layer < 0 || !vanillaLayers[layer] || (point.World - cameraPosition).sqrMagnitude > VanillaDisplayDistance * VanillaDisplayDistance) continue;
                var scale = layer == 0 ? .19f : layer == 3 ? .86f : .30f;
                if (point == vanillaSelected) scale *= 1.6f;
                var rotation = layer == 3 ? Quaternion.Euler(0, point.yaw, 0) : Quaternion.identity;
                vanillaMatrices[layer][vanillaBatchCounts[layer]++] = Matrix4x4.TRS(VanillaMarkerCenter(point), rotation, Vector3.one * scale);
                if (vanillaBatchCounts[layer] == vanillaMatrices[layer].Length) DrawVanillaBatch(layer);
            }
            for (var layer = 0; layer < vanillaLayers.Length; layer++) DrawVanillaBatch(layer);
        }

        void SetVanillaLayer(int layer, bool shown)
        {
            if (layer < 0 || layer >= vanillaLayers.Length) return;
            vanillaLayers[layer] = shown;
            if (shown) vanillaBranchOpen = true;
            if (!shown && vanillaSelected?.layer == layer) vanillaSelected = null;
        }

        bool UpdateVanillaPicking()
        {
            if (!Input.GetMouseButtonDown(0) || cameraControl || dragging || placingHinge != null || IsOverUi()) return false;
            if (!vanillaInspect || vanillaData?.points == null || view == null ||
                !(vanillaLayers[0] || vanillaLayers[1] || vanillaLayers[2] || vanillaLayers[3])) return false;
            // Keep a live edit or scene scan in charge of the mouse until the user clears it.
            if (sceneScanActive || (gizmoRoot != null && gizmoRoot.activeSelf && vanillaSelected == null)) return false;
            var picked = FindVanillaMarker(Input.mousePosition);
            if (picked == null) { vanillaSelected = null; return false; }
            SelectVanillaMarker(picked);
            return true;
        }

        VanillaSpawnPoint FindVanillaMarker(Vector2 screen)
        {
            VanillaSpawnPoint best = null;
            var bestScore = float.PositiveInfinity;
            var cameraPosition = view.transform.position;
            // Honor blocking geometry when the scene has a collider; these markers never add colliders.
            var ray = view.ScreenPointToRay(screen);
            var maxDistance = Physics.Raycast(ray, out var hit, VanillaDisplayDistance, EnvironmentRaycastLayers, QueryTriggerInteraction.Ignore)
                ? hit.distance + .45f : VanillaDisplayDistance;
            foreach (var point in vanillaData.points)
            {
                if (point.layer < 0 || !vanillaLayers[point.layer] || (point.World - cameraPosition).sqrMagnitude > maxDistance * maxDistance) continue;
                var p = view.WorldToScreenPoint(VanillaMarkerCenter(point));
                if (p.z <= 0) continue;
                var dist = (screen - (Vector2)p).sqrMagnitude;
                var radius = point.layer == 3 ? 16f : 11f;
                if (dist > radius * radius) continue;
                var score = dist + p.z * .4f;
                if (score < bestScore) { best = point; bestScore = score; }
            }
            return best;
        }

        void SelectVanillaMarker(VanillaSpawnPoint point)
        {
            selectedAddedId = "";
            ClearNativeSelection();
            Select("");
            vanillaSelected = point;
            vanillaInspectorScroll = Vector2.zero;
        }

        void FocusVanillaMarker(VanillaSpawnPoint point)
        {
            if (view == null || point == null) return;
            var center = VanillaMarkerCenter(point);
            view.transform.position = center + new Vector3(0, 2.5f, -4f);
            view.transform.LookAt(center);
            yaw = view.transform.eulerAngles.y;
            pitch = view.transform.eulerAngles.x > 180f ? view.transform.eulerAngles.x - 360f : view.transform.eulerAngles.x;
        }

        void DrawVanillaLayers()
        {
            GUILayout.Label("Vanilla spawn markers", editorSectionStyle);
            if (vanillaData == null || !(vanillaData.hasLoot || vanillaData.hasCharacters))
            { GUILayout.Label("Spawn data is unavailable for this map.", mutedStyle); return; }
            for (var layer = 0; layer < vanillaLayers.Length; layer++)
            {
                var label = vanillaLabels[layer] + " (" + vanillaCounts[layer] + ")";
                if (GUILayout.Button((vanillaLayers[layer] ? "Hide " : "Show ") + label, vanillaLayers[layer] ? editorSaveStyle : editorButtonStyle, GUILayout.Height(25)))
                    SetVanillaLayer(layer, !vanillaLayers[layer]);
            }
            if (vanillaLayers.Any(shown => shown))
            {
                if (ToolButton(vanillaInspect ? "Marker picking: On" : "Marker picking: Off", vanillaInspect))
                { vanillaInspect = !vanillaInspect; if (!vanillaInspect) vanillaSelected = null; }
                GUILayout.Label("Read-only. Markers within 110 m. Click a marker to inspect it.", mutedStyle);
            }
        }

        void DrawVanillaMarkerInspector()
        {
            var point = vanillaSelected;
            if (point == null) return;
            DrawInspectorSelection("VANILLA  /  READ-ONLY", vanillaLabels[point.layer]);
            vanillaInspectorScroll = BeginInspectorScroll(vanillaInspectorScroll);
            BeginInspectorCard("Marker");
            GUILayout.Label("Position: " + point.World.ToString("F2"), mutedStyle);
            if (!string.IsNullOrWhiteSpace(point.sourceId)) GUILayout.Label("Source: " + point.sourceId, mutedStyle);
            if (ToolButton("Focus marker")) FocusVanillaMarker(point);
            if (ToolButton("Clear marker selection")) vanillaSelected = null;
            EndHierarchyCard();
            BeginInspectorCard(point.layer == 0 ? "Loot table" : "Spawn details");
            if (point.layer == 0)
            {
                GUILayout.Label(point.source == "forced" ? "Forced loot table entry" : "Randomized loot point", editorSectionStyle);
                if (!string.IsNullOrEmpty(point.group))
                    GUILayout.Label("Alternate/group position: " + point.group + (point.groupWeight > 0 ? " (weight " + point.groupWeight + ")" : ""), mutedStyle);
                if (point.source != "forced" && point.probability >= 0)
                    GUILayout.Label("Base spawn probability: " + point.probability.ToString("P1") + " (before raid modifiers)", mutedStyle);
                var pool = point.pool ?? Array.Empty<VanillaCandidate>();
                GUILayout.Label("POSSIBLE ITEMS  /  " + pool.Length, editorSectionStyle);
                if (pool.Length == 0) GUILayout.Label("No item candidates are listed for this point.", mutedStyle);
                foreach (var candidate in pool)
                    GUILayout.Label((lootCatalogById.TryGetValue(candidate.id, out var item) ? item.name : candidate.id) +
                        (candidate.weight > 0 ? "   /   weight " + candidate.weight.ToString("0.##") : ""), mutedStyle);
                GUILayout.Label("A marker is a possible location, not a guaranteed item in the raid.", mutedStyle);
            }
            else
            {
                if (!string.IsNullOrEmpty(point.zone)) GUILayout.Label("Bot zone: " + point.zone, mutedStyle);
                if (!string.IsNullOrEmpty(point.infiltration)) GUILayout.Label("Infiltration: " + point.infiltration, mutedStyle);
                GUILayout.Label("Categories: " + point.categories, mutedStyle);
                GUILayout.Label("Sides: " + point.sides, mutedStyle);
                GUILayout.Label("Facing: " + point.yaw.ToString("0.0") + "\u00B0", mutedStyle);
            }
            EndHierarchyCard();
            GUILayout.EndScrollView();
        }
    }
}
