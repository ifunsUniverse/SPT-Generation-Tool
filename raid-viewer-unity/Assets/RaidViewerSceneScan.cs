using System.Collections.Generic;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        // The existing spatial index covers the whole map. Draw one lightweight batch
        // for the current part of the scene rather than adding a renderer per object.
        const KeyCode ToggleInteractionModeKey = KeyCode.F5;
        const KeyCode StartSceneScanKey = KeyCode.F6;
        const KeyCode EndSceneScanKey = KeyCode.F7;
        const float SceneScanRange = 75f;
        const int SceneScanOutlineLimit = 192;
        const float SceneScanRefreshSeconds = .4f;
        static readonly int[] SceneScanEdges = { 0,1, 1,2, 2,3, 3,0, 4,5, 5,6, 6,7, 7,4, 0,4, 1,5, 2,6, 3,7 };
        readonly Plane[] sceneScanPlanes = new Plane[6];
        readonly HashSet<MeshRenderer> sceneScanSeen = new HashSet<MeshRenderer>();
        readonly Dictionary<NativeObjectRuntime, NativeObjectRuntime> sceneScanRoots = new Dictionary<NativeObjectRuntime, NativeObjectRuntime>();
        readonly Dictionary<NativeObjectRuntime, Bounds> sceneScanBounds = new Dictionary<NativeObjectRuntime, Bounds>();
        readonly List<KeyValuePair<NativeObjectRuntime, Bounds>> sceneScanRanked = new List<KeyValuePair<NativeObjectRuntime, Bounds>>();
        readonly List<Vector3> sceneScanVertices = new List<Vector3>(SceneScanOutlineLimit * 8);
        readonly List<int> sceneScanIndices = new List<int>(SceneScanOutlineLimit * 24);
        readonly List<Color32> sceneScanColors = new List<Color32>(SceneScanOutlineLimit * 8);
        bool sceneScanActive;
        int sceneScanOutlineCount;
        float sceneScanNextRefresh;
        GameObject sceneScanObject;
        Mesh sceneScanMesh;
        Material sceneScanMaterial;

        void HandleSceneShortcut(KeyCode key)
        {
            if (state != "loaded" || EditorModalOpen || openToolbarMenu != "" || dragging ||
                settingsOpen || sceneBrowserOpen || interactableBrowserOpen || itemBrowserOpen ||
                EventSystemHasTextFocus()) return;
            if (key == ToggleInteractionModeKey)
            {
                if (!draggingLightAngle && string.IsNullOrEmpty(placingAuthoredLightId) && !HierarchyContextOpen && placingHinge == null)
                    SetInteractionMode(!environmentMode);
            }
            else if (key == EndSceneScanKey) StopSceneScan();
            else if (key == StartSceneScanKey && !sceneScanActive && !StartSceneScan())
                NotifySceneScanUnavailable();
        }

        bool StartSceneScan()
        {
            if (state != "loaded" || view == null || nativeByRenderer.Count == 0) return false;
            if (sceneScanObject == null)
            {
                var shader = Shader.Find("Sprites/Default");
                if (shader == null) return false;
                sceneScanMaterial = new Material(shader) { renderQueue = 3100 };
                sceneScanMesh = new Mesh { name = "Scene scan outline batch" };
                sceneScanMesh.MarkDynamic();
                sceneScanObject = new GameObject("Scene scan highlights");
                sceneScanObject.layer = 2;
                sceneScanObject.AddComponent<MeshFilter>().sharedMesh = sceneScanMesh;
                var renderer = sceneScanObject.AddComponent<MeshRenderer>();
                renderer.sharedMaterial = sceneScanMaterial;
                renderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                renderer.receiveShadows = false;
            }
            SetInteractionMode(true);
            sceneScanActive = true;
            sceneScanObject.SetActive(true);
            sceneScanNextRefresh = 0;
            RefreshSceneScan();
            AddDiagnostic("Scene scan: viewport picking is active. Alt-click inspects the exact mesh.");
            return true;
        }

        void StopSceneScan(bool release = false)
        {
            sceneScanActive = false;
            sceneScanOutlineCount = 0;
            if (sceneScanObject != null) sceneScanObject.SetActive(false);
            if (!release) return;
            if (sceneScanObject != null) Destroy(sceneScanObject);
            if (sceneScanMesh != null) Destroy(sceneScanMesh);
            if (sceneScanMaterial != null) Destroy(sceneScanMaterial);
            sceneScanObject = null; sceneScanMesh = null; sceneScanMaterial = null;
            sceneScanSeen.Clear(); sceneScanRoots.Clear(); sceneScanBounds.Clear(); sceneScanRanked.Clear();
            sceneScanVertices.Clear(); sceneScanIndices.Clear(); sceneScanColors.Clear();
        }

        void RefreshSceneScan()
        {
            if (!sceneScanActive || view == null || sceneScanMesh == null || Time.unscaledTime < sceneScanNextRefresh) return;
            sceneScanNextRefresh = Time.unscaledTime + SceneScanRefreshSeconds;
            var eye = view.transform.position;
            var rangeSquared = SceneScanRange * SceneScanRange;
            GeometryUtility.CalculateFrustumPlanes(view, sceneScanPlanes);
            sceneScanSeen.Clear();
            sceneScanBounds.Clear();
            sceneScanRanked.Clear();

            void Collect(MeshRenderer renderer)
            {
                if (renderer == null || !sceneScanSeen.Add(renderer) || !renderer.enabled ||
                    !renderer.gameObject.activeInHierarchy || !nativeByRenderer.TryGetValue(renderer, out var part)) return;
                var bounds = renderer.bounds;
                var distanceSquared = bounds.SqrDistance(eye);
                if (distanceSquared > rangeSquared || !GeometryUtility.TestPlanesAABB(sceneScanPlanes, bounds) ||
                    CulledByDistance(renderer, Mathf.Sqrt(distanceSquared))) return;
                if (!sceneScanRoots.TryGetValue(part, out var root))
                    sceneScanRoots[part] = root = ResolveNativeObjectRoot(part, false);
                if (root == null || root == selectedNative) return;
                // Scene-size surfaces still pick normally, but giant boxes hide smaller objects.
                if (root.door == null && LootContainerComponent(root) == null && bounds.size.sqrMagnitude > 2500f) return;
                if (sceneScanBounds.TryGetValue(root, out var combined))
                { combined.Encapsulate(bounds); sceneScanBounds[root] = combined; }
                else sceneScanBounds[root] = bounds;
            }

            for (int x = NativeCell(eye.x - SceneScanRange); x <= NativeCell(eye.x + SceneScanRange); x++)
                for (int z = NativeCell(eye.z - SceneScanRange); z <= NativeCell(eye.z + SceneScanRange); z++)
                    if (nativeCells.TryGetValue(NativeCellKey(x,z), out var cell))
                        foreach (var renderer in cell) Collect(renderer);
            foreach (var renderer in nativeLargeRenderers) Collect(renderer);
            foreach (var renderer in relocatedNativeRenderers) Collect(renderer);

            sceneScanRanked.AddRange(sceneScanBounds);
            sceneScanRanked.Sort((a, b) => a.Value.SqrDistance(eye).CompareTo(b.Value.SqrDistance(eye)));
            sceneScanOutlineCount = Mathf.Min(SceneScanOutlineLimit, sceneScanRanked.Count);
            sceneScanVertices.Clear(); sceneScanIndices.Clear(); sceneScanColors.Clear();
            for (var i = 0; i < sceneScanOutlineCount; i++)
            {
                var entry = sceneScanRanked[i];
                var bounds = entry.Value;
                bounds.Expand(.045f);
                var min = bounds.min; var max = bounds.max; var start = sceneScanVertices.Count;
                sceneScanVertices.Add(new Vector3(min.x,min.y,min.z)); sceneScanVertices.Add(new Vector3(max.x,min.y,min.z));
                sceneScanVertices.Add(new Vector3(max.x,min.y,max.z)); sceneScanVertices.Add(new Vector3(min.x,min.y,max.z));
                sceneScanVertices.Add(new Vector3(min.x,max.y,min.z)); sceneScanVertices.Add(new Vector3(max.x,max.y,min.z));
                sceneScanVertices.Add(new Vector3(max.x,max.y,max.z)); sceneScanVertices.Add(new Vector3(min.x,max.y,max.z));
                var color = entry.Key.door != null || LootContainerComponent(entry.Key) != null
                    ? new Color32(174,231,152,218) : new Color32(142,215,187,134);
                for (var j = 0; j < 8; j++) sceneScanColors.Add(color);
                foreach (var edge in SceneScanEdges) sceneScanIndices.Add(start + edge);
            }
            sceneScanMesh.Clear(false);
            sceneScanMesh.SetVertices(sceneScanVertices);
            sceneScanMesh.SetColors(sceneScanColors);
            sceneScanMesh.SetIndices(sceneScanIndices, MeshTopology.Lines, 0);
        }
    }
}
