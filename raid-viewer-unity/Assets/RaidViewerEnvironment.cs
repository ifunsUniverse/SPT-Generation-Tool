using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    [Serializable] public class NativeDoorInfo
    {
        public string id, keyId;
        public int state, axis;
        public float openAngle, closeAngle, currentAngle;
        public bool keepRotation, operatable;
    }
    [Serializable] public class NativeContainerInfo
    {
        public string id, keyId, template;
        public int state;
        public bool operatable;
    }
    [Serializable] public class NativeComponentInfo
    {
        public string type, pathId, script, meshRef;
        public bool enabled, isTrigger, approximateBounds;
        public int layer;
        public float[] center, size;
        public float radius, height;
        public NativeDoorInfo door;
        public NativeContainerInfo container;
    }
    [Serializable] public class WorldModificationMirror
    {
        public string id, sourceHash, sourceFile, transform, interactiveId, opening, lockState, alias, requiredKeyId;
        public string objectState, scope;
        public float[] position, rotation, scale;
        public NativeColliderOverride[] colliderOverrides;
        public ContainerSettingsMirror container;
        public int sceneIndex;
        public bool enabled;
    }
    [Serializable] public class NativeColliderOverride { public string pathId; public bool enabled; }
    [Serializable] public class NativeObjectInfo
    {
        public string transform, gameObject, name, parent;
        public float[] localPosition, localRotation, localScale;
        public bool active;
        public NativeComponentInfo[] components;
    }
    [Serializable] public class NativeSceneIndex
    {
        public int schemaVersion, sceneIndex;
        public string sceneName, sourceFile, sourceHash;
        public double sourceBytes, sourceMtimeMs;
        public NativeObjectInfo[] objects;
    }
    public sealed partial class RaidViewer
    {
        sealed class NativeObjectRuntime
        {
            public string key, sceneName, sourceFile, sourceHash;
            public int sceneIndex;
            public NativeObjectInfo info;
            public Transform transform;
            public Vector3 worldPosition, worldScale;
            public Quaternion worldRotation;
            public Vector3 originalLocalPosition, originalLocalScale;
            public Quaternion originalLocalRotation;
            public bool originalActive;
            public NativeDoorInfo door;
            public bool hasAssociatedRenderer;
            public bool? movableAssembly;
            public readonly List<MeshRenderer> renderers = new List<MeshRenderer>();
            public readonly List<bool> rendererStates = new List<bool>();
        }

        readonly Dictionary<string, NativeObjectRuntime> nativeObjects = new Dictionary<string, NativeObjectRuntime>();
        readonly Dictionary<Transform, NativeObjectRuntime> nativeByTransform = new Dictionary<Transform, NativeObjectRuntime>();
        readonly Dictionary<MeshRenderer, NativeObjectRuntime> nativeByRenderer = new Dictionary<MeshRenderer, NativeObjectRuntime>();
        readonly Dictionary<long, List<MeshRenderer>> nativeCells = new Dictionary<long, List<MeshRenderer>>();
        readonly List<MeshRenderer> nativeLargeRenderers = new List<MeshRenderer>();
        // Authored transforms can cross cells; retain the original index and also query their new bounds.
        readonly HashSet<MeshRenderer> relocatedNativeRenderers = new HashSet<MeshRenderer>();
        const float NativeCellSize = 25f;
        bool environmentMode;
        NativeObjectRuntime selectedNative;
        bool clearNativeInspectorFocus;
        float nativeInspectorSelectionTime = -10f;
        MeshRenderer[] selectedNativeRenderers = Array.Empty<MeshRenderer>();
        GameObject nativeHighlight;
        Material nativeHighlightMaterial;
        string worldPreviewSignature = "";
        readonly HashSet<string> previewModifiedSources = new HashSet<string>();
        readonly Dictionary<string, WorldModificationMirror> pendingWorldChanges = new Dictionary<string, WorldModificationMirror>();
        readonly HashSet<string> pendingWorldRemovals = new HashSet<string>();
        sealed class AddedObjectRuntime { public AddedEnvironmentMirror data; public GameObject gameObject; public Vector3 sourceScale; }
        readonly Dictionary<string, AddedObjectRuntime> addedObjects = new Dictionary<string, AddedObjectRuntime>();
        readonly Dictionary<string, AddedEnvironmentMirror> pendingAddedChanges = new Dictionary<string, AddedEnvironmentMirror>();
        readonly HashSet<string> pendingAddedRemovals = new HashSet<string>();
        string selectedAddedId = "";
        bool addedObjectsOpen = true, sceneBrowserOpen;
        string sceneBrowserSearch = "";
        string sceneBrowserCategory = "All";
        NativeObjectRuntime sceneBrowserPreview;
        readonly List<NativeObjectRuntime> sceneTemplates = new List<NativeObjectRuntime>();
        readonly Dictionary<string, NativeObjectRuntime> lootContainerByRoot = new Dictionary<string, NativeObjectRuntime>();
        readonly Dictionary<string, NativeObjectRuntime[]> cabinetDrawersByRoot = new Dictionary<string, NativeObjectRuntime[]>();
        Vector2 sceneBrowserScroll;
        sealed class BlockerHit
        {
            public NativeObjectRuntime source;
            public NativeComponentInfo component;
            public Bounds bounds;
            public Quaternion rotation;
            public string category;
            public GameObject outline;
        }
        readonly List<BlockerHit> blockerHits = new List<BlockerHit>();
        BlockerHit selectedBlocker;
        bool blockerScanOpen, blockerScanRunning, includeTriggerBlockers, fullMapBlockerScan, areaBlockerScan, showBlockerVisuals;
        string blockerAreaZoneId = "";
        float blockerRadius = 25f;
        float blockerOutlineOpacity = .85f;
        float lastBlockerScanMs;
        int blockerScanProcessed;
        int blockerScanGeneration;
        string blockerSearch = "";
        Material blockerLineMaterial;
        bool confirmRestoreAllWorld;
        int nativeChildLimit = 12;
        sealed class PanelHinge { public Vector3 point; public int axis = -1; }
        readonly Dictionary<string, PanelHinge> panelHinges = new Dictionary<string, PanelHinge>();
        NativeObjectRuntime placingHinge;
        PanelHinge dragHinge;
        static readonly Vector3[] HingeAxes = { Vector3.right, Vector3.up, Vector3.forward };
        string containerKeySearch = "", doorKeySearch = "";
        // Viewer-only door poses; never saved and separate from the pack's initial raid state.
        readonly Dictionary<string, string> doorPreview = new Dictionary<string, string>();

        string containerSecurityKeySearch = "";
        string KeyName(string id) => string.IsNullOrEmpty(id) ? "none" : (viewerCatalog.items?.FirstOrDefault(item => item.id == id)?.name ?? id);

        static long NativeCellKey(int x, int z) => ((long)x << 32) | (uint)z;
        static int NativeCell(float coordinate) => Mathf.FloorToInt(coordinate / NativeCellSize);
        string NativeKey(int sceneIndex, string transformId) => sceneIndex + ":" + transformId;

        void LoadNativeSceneIndex(SceneSummary summary, NativeSceneIndex index, Dictionary<string, Transform> transforms)
        {
            if (index?.objects == null || index.sceneIndex != summary.index) return;
            var metadata = index.objects.ToDictionary(item => item.transform);
            var renderedParents = new HashSet<string>(index.objects.Where(item => item.components != null &&
                item.components.Any(part => part.type == "MeshRenderer" && part.enabled)).Select(item => item.parent));
            var poses = new Dictionary<string, (Vector3 position, Quaternion rotation, Vector3 scale)>();
            (Vector3 position, Quaternion rotation, Vector3 scale) Pose(string id)
            {
                if (poses.TryGetValue(id, out var cached)) return cached;
                if (transforms.TryGetValue(id, out var existing))
                    return poses[id] = (existing.position, existing.rotation, existing.lossyScale);
                if (!metadata.TryGetValue(id, out var record)) return (Vector3.zero, Quaternion.identity, Vector3.one);
                var parent = Pose(record.parent);
                return poses[id] = (parent.position + parent.rotation * Vector3.Scale(parent.scale, V(record.localPosition, Vector3.zero)),
                    parent.rotation * Q(record.localRotation), Vector3.Scale(parent.scale, V(record.localScale, Vector3.one)));
            }
            foreach (var info in index.objects)
            {
                transforms.TryGetValue(info.transform, out var transform);
                var pose = Pose(info.transform);
                var reference = new NativeObjectRuntime { key = NativeKey(summary.index, info.transform), sceneIndex = summary.index,
                    sceneName = index.sceneName, sourceFile = index.sourceFile, sourceHash = index.sourceHash,
                    info = info, transform = transform, worldPosition = pose.position, worldRotation = pose.rotation,
                    worldScale = pose.scale, originalLocalPosition = transform != null ? transform.localPosition : V(info.localPosition, Vector3.zero),
                    originalLocalRotation = transform != null ? transform.localRotation : Q(info.localRotation),
                    originalLocalScale = transform != null ? transform.localScale : V(info.localScale, Vector3.one),
                    originalActive = transform != null ? transform.gameObject.activeSelf : info.active,
                    door = info.components?.FirstOrDefault(component => component.script == "Door")?.door,
                    hasAssociatedRenderer = (info.components?.Any(component => component.type == "MeshRenderer" && component.enabled) ?? false) ||
                        renderedParents.Contains(info.parent) };
                nativeObjects[reference.key] = reference;
                if (transform != null)
                {
                    nativeByTransform[transform] = reference;
                    transform.gameObject.name = string.IsNullOrEmpty(info.name) ? "Native object " + info.transform : info.name;
                }
            }
            AddDiagnostic(index.sceneName + ": indexed " + index.objects.Length + " build-scoped native object references.");
        }

        void IndexNativeRenderer(int sceneIndex, string transformId, MeshRenderer renderer)
        {
            if (!nativeObjects.TryGetValue(NativeKey(sceneIndex, transformId), out var source)) return;
            source.renderers.Add(renderer);
            source.rendererStates.Add(renderer.enabled);
            nativeByRenderer[renderer] = source;
            var bounds = renderer.bounds;
            int minX = NativeCell(bounds.min.x), maxX = NativeCell(bounds.max.x);
            int minZ = NativeCell(bounds.min.z), maxZ = NativeCell(bounds.max.z);
            if ((long)(maxX - minX + 1) * (maxZ - minZ + 1) > 64)
            { nativeLargeRenderers.Add(renderer); return; }
            for (var x = minX; x <= maxX; x++)
                for (var z = minZ; z <= maxZ; z++)
                {
                    var key = NativeCellKey(x, z);
                    if (!nativeCells.TryGetValue(key, out var entries)) nativeCells[key] = entries = new List<MeshRenderer>();
                    entries.Add(renderer);
                }
        }

        void SetInteractionMode(bool native)
        {
            if (environmentMode == native) return;
            placingHinge = null;
            environmentMode = native;
            if (native) { Select(""); selectedNative = null; QueueEvent("select", ""); }
            else { StopSceneScan(); ClearNativeSelection(); selectedAddedId = ""; }
            AddDiagnostic(native ? "Environment mode: native object picking enabled." : "Placement mode: native object picking disabled.");
        }

        void UpdateEnvironmentSelection()
        {
            if (!environmentMode || cameraControl || view == null || dragging || IsOverUi() || !Input.GetMouseButtonDown(0)) return;
            var ray = view.ScreenPointToRay(Input.mousePosition);
            AddedObjectRuntime closestAdded = null;
            var addedDistance = float.PositiveInfinity;
            foreach (var added in addedObjects.Values)
            {
                if (added.gameObject == null || !added.gameObject.activeInHierarchy) continue;
                foreach (var renderer in added.gameObject.GetComponentsInChildren<MeshRenderer>())
                {
                    if (!renderer.bounds.IntersectRay(ray, out var distance) || distance >= addedDistance) continue;
                    if (RayHitsNativeMesh(ray, renderer, out var exact)) distance = exact;
                    if (distance < addedDistance) { closestAdded = added; addedDistance = distance; }
                }
            }
            BlockerHit closestBlocker = null;
            var blockerDistance = float.PositiveInfinity;
            foreach (var hit in blockerHits)
            {
                if (sceneScanActive || hit.outline == null || !hit.outline.activeSelf) continue;
                var localRay = new Ray(Quaternion.Inverse(hit.rotation) * (ray.origin - hit.bounds.center),
                    Quaternion.Inverse(hit.rotation) * ray.direction);
                if (new Bounds(Vector3.zero, hit.bounds.size).IntersectRay(localRay, out var distance) && distance < blockerDistance)
                { closestBlocker = hit; blockerDistance = distance; }
            }
            var found = PickNativeRenderer(ray, out var closest);
            if (closestAdded != null && addedDistance < Mathf.Min(closest, blockerDistance)) SelectAdded(closestAdded.data.id);
            else if (closestBlocker != null && (found == null || blockerDistance < closest)) SelectBlocker(closestBlocker);
            else if (found != null && nativeByRenderer.TryGetValue(found, out var source))
            {
                selectedBlocker = null;
                var exactPart = Input.GetKey(KeyCode.LeftAlt) || Input.GetKey(KeyCode.RightAlt);
                SelectNative(ResolveNativePick(source, exactPart), true);
            }
            else
            {
                selectedAddedId = "";
                ClearNativeSelection();
            }
        }

        static readonly System.Text.RegularExpressions.Regex SafePrefabName =
            new System.Text.RegularExpressions.Regex(@"^(?:safe_\d+_[a-z]+|scontainer_gunsafe_[a-z]+)(?: \(\d+\))?$",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

        static bool IsSafePrefab(NativeObjectRuntime source) => source?.transform != null &&
            SafePrefabName.IsMatch(source.info.name ?? "") && NativeParts(source).Any(part => part.type == "LODGroup");

        NativeObjectRuntime SafePrefabRoot(NativeObjectRuntime source)
        {
            var depth = 0;
            for (var current = source?.transform; current != null && depth < 12; current = current.parent, depth++)
                if (nativeByTransform.TryGetValue(current, out var candidate) && IsSafePrefab(candidate))
                    return candidate;
            return null;
        }

        NativeObjectRuntime ResolveNativePick(NativeObjectRuntime source, bool exactPart) =>
            exactPart ? SafePrefabRoot(source) ?? source : ResolveNativeObjectRoot(source);

        // Promote only to an authored object boundary, never to a map/room/props folder.
        // A searchable lid is usually a child of the prefab that owns both lid and base.
        NativeObjectRuntime ResolveNativeObjectRoot(NativeObjectRuntime source, bool report = true)
        {
            if (source == null) return null;
            var safe = SafePrefabRoot(source);
            if (safe != null) return safe;
            NativeObjectRuntime assembly = null, container = null;
            var depth = 0;
            for (var current = source.transform; current != null && depth < 12; current = current.parent, depth++)
            {
                if (!nativeByTransform.TryGetValue(current, out var candidate)) continue;
                if (candidate.door != null) return candidate; // Retain the native hinge and door controls.
                if (container == null && LootContainerComponent(candidate) != null) container = candidate;
                if (assembly == null && IsMovableAssembly(candidate)) assembly = candidate;
            }
            container ??= FindLootContainerForVisual(source);
            var containerRoot = ContainerVisualRoot(container);
            var chosen = IsMovableAssembly(containerRoot) && source.transform != null &&
                (source.transform == containerRoot.transform || source.transform.IsChildOf(containerRoot.transform))
                ? containerRoot : assembly ?? container ?? source;
            if (report && chosen != source)
                AddDiagnostic("Selected whole object " + chosen.info.name + " from " + source.info.name + ".");
            return chosen;
        }

        static NativeComponentInfo[] NativeParts(NativeObjectRuntime source) =>
            source.info.components ?? Array.Empty<NativeComponentInfo>();

        static bool HasUnsupportedMotion(NativeObjectRuntime source, bool allowSafeDoor = false) => NativeParts(source).Any(part =>
            part.type == "Rigidbody" || part.type == "Terrain" || part.script == "Door" ||
            part.script == "WindowBreaker" || part.script == "WorldInteractiveObject" ||
            part.script == "KeycardReader" || part.script == "LootableContainersGroup" || (part.script == "Trunk" && !allowSafeDoor));

        static readonly System.Text.RegularExpressions.Regex HingedPanelName =
            new System.Text.RegularExpressions.Regex(@"(?:^|[_ .-])(?:doors?|hatch|bonnet|hood|tailgate|trunk|lid|gate|boot)(?:$|[_ .-])",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        static readonly System.Text.RegularExpressions.Regex PanelHelperName =
            new System.Text.RegularExpressions.Regex(@"(?:^|[_ .-])(?:lod\d*|collider|ballistic|glass|handle|hinge|frame|doorpost)(?:$|[_ .-])",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

        bool IsHingedPanelNode(NativeObjectRuntime source) => source?.transform != null &&
            source.transform.childCount > 0 && source.transform.parent != null &&
            HingedPanelName.IsMatch(source.info.name ?? "") && !PanelHelperName.IsMatch(source.info.name ?? "");

        bool IsMovableAssembly(NativeObjectRuntime source)
        {
            if (source?.transform == null) return false;
            if (source.movableAssembly.HasValue) return source.movableAssembly.Value;
            // LODGroup is a real asset boundary. A container wrapper without an LODGroup
            // also qualifies if the container index resolved that exact instance.
            var verifiedContainer = lootContainerByRoot.ContainsKey(source.key);
            var hingedPanel = IsHingedPanelNode(source);
            // Some safes use a Trunk component on the door. It stays a child when
            // moving the verified safe prefab; it is not a separately movable prop.
            var safePrefab = IsSafePrefab(source);
            if ((!verifiedContainer && !hingedPanel && !NativeParts(source).Any(part => part.type == "LODGroup")) || HasUnsupportedMotion(source))
                return (source.movableAssembly = false).Value;

            var pending = new Stack<Transform>();
            pending.Push(source.transform);
            var visited = 0;
            var rendered = false;
            while (pending.Count > 0)
            {
                var current = pending.Pop();
                if (++visited > 80) return (source.movableAssembly = false).Value;
                if (nativeByTransform.TryGetValue(current, out var part))
                {
                    if (HasUnsupportedMotion(part, safePrefab && part != source) || (!verifiedContainer && !hingedPanel && part != source && NativeParts(part).Any(component => component.type == "LODGroup")))
                        return (source.movableAssembly = false).Value;
                    rendered |= part.renderers.Count > 0;
                }
                foreach (Transform child in current) pending.Push(child);
            }
            source.movableAssembly = rendered;
            return rendered;
        }
        // Same picking path as a mouse click, addressed by normalized screen position (used by tests).
        void PickNativeAt(Command command)
        {
            if (command.position == null || command.position.Length < 2) throw new System.IO.InvalidDataException("Screen position is required");
            SetInteractionMode(true);
            var ray = view.ScreenPointToRay(new Vector3(command.position[0] * Screen.width, command.position[1] * Screen.height, 0));
            var found = PickNativeRenderer(ray, out _);
            if (found != null && nativeByRenderer.TryGetValue(found, out var source))
            { selectedBlocker = null; SelectNative(ResolveNativePick(source, command.kind == "exact"), true); }
            else
            {
                selectedAddedId = "";
                ClearNativeSelection();
            }
        }

        // Picking uses the native renderer index, independent of how the renderers are drawn.
        MeshRenderer PickNativeRenderer(Ray ray, out float closest)
        {
            var candidates = new HashSet<MeshRenderer>(nativeLargeRenderers);
            candidates.UnionWith(relocatedNativeRenderers);
            for (var distance = 0f; distance < Mathf.Min(800f, view.farClipPlane); distance += 5f)
            {
                var position = ray.GetPoint(distance);
                if (!nativeCells.TryGetValue(NativeCellKey(NativeCell(position.x), NativeCell(position.z)), out var entries)) continue;
                foreach (var renderer in entries) candidates.Add(renderer);
            }
            var hits = candidates.Where(renderer => renderer != null && renderer.enabled && renderer.gameObject.activeInHierarchy && renderer.bounds.IntersectRay(ray, out _))
                .Select(renderer => { renderer.bounds.IntersectRay(ray, out var distance); return (renderer, distance); })
                .Where(hit => !CulledByDistance(hit.renderer, hit.distance))
                .OrderBy(hit => hit.distance).Take(40).ToArray();
            MeshRenderer found = null;
            closest = float.PositiveInfinity;
            foreach (var hit in hits)
            {
                if (hit.distance > closest) break;
                if (!RayHitsNativeMesh(ray, hit.renderer, out var distance)) continue;
                if (distance < closest) { closest = distance; found = hit.renderer; }
            }
            if (found == null) found = hits.FirstOrDefault().renderer;
            return found;
        }

        static bool RayHitsNativeMesh(Ray worldRay, MeshRenderer renderer, out float worldDistance)
        {
            worldDistance = float.PositiveInfinity;
            var mesh = renderer.GetComponent<MeshFilter>()?.sharedMesh;
            if (mesh == null || mesh.vertexCount > 30000) return false;
            var local = new Ray(renderer.transform.InverseTransformPoint(worldRay.origin), renderer.transform.InverseTransformDirection(worldRay.direction));
            var vertices = mesh.vertices;
            var triangles = mesh.triangles;
            var found = false;
            for (var i = 0; i + 2 < triangles.Length; i += 3)
            {
                Vector3 a = vertices[triangles[i]], b = vertices[triangles[i + 1]], c = vertices[triangles[i + 2]];
                var edge1 = b - a; var edge2 = c - a;
                var cross = Vector3.Cross(local.direction, edge2);
                var determinant = Vector3.Dot(edge1, cross);
                if (Mathf.Abs(determinant) < .000001f) continue;
                var inverse = 1f / determinant;
                var start = local.origin - a;
                var u = Vector3.Dot(start, cross) * inverse;
                if (u < 0 || u > 1) continue;
                var v = Vector3.Dot(local.direction, Vector3.Cross(start, edge1)) * inverse;
                if (v < 0 || u + v > 1) continue;
                var t = Vector3.Dot(edge2, Vector3.Cross(start, edge1)) * inverse;
                if (t <= 0) continue;
                var distance = Vector3.Distance(worldRay.origin, renderer.transform.TransformPoint(local.GetPoint(t)));
                if (distance < worldDistance) { worldDistance = distance; found = true; }
            }
            return found;
        }

        void SelectNative(NativeObjectRuntime source, bool viewportClick = false)
        {
            vanillaSelected = null;
            if (source != selectedNative || selectedAddedId != "")
            {
                nativeChildLimit = 12;
                placingHinge = null;
                ResetNativeInspectorSelection();
            }
            else if (viewportClick) nativeInspectorSelectionTime = Time.unscaledTime;
            selectedAddedId = "";
            selectedNative = source;
            if (nativeHighlight != null) Destroy(nativeHighlight);
            nativeHighlight = null;
            selectedNativeRenderers = source?.transform != null ? source.transform.GetComponentsInChildren<MeshRenderer>().Where(renderer => renderer.enabled).ToArray() : Array.Empty<MeshRenderer>();
            if (source == null) return;
            if (selectedNativeRenderers.Length > 0 && selectedNativeRenderers.Length <= 500)
            {
                var bounds = selectedNativeRenderers[0].bounds;
                foreach (var renderer in selectedNativeRenderers.Skip(1)) bounds.Encapsulate(renderer.bounds);
                nativeHighlight = new GameObject("Selected native object outline");
                if (nativeHighlightMaterial == null)
                {
                    nativeHighlightMaterial = new Material(Shader.Find("Sprites/Default")) { color = new Color(.9f, .76f, .35f) };
                    nativeHighlightMaterial.renderQueue = 4000;
                }
                var min = bounds.min; var max = bounds.max;
                var corners = new[] {
                    new Vector3(min.x,min.y,min.z),new Vector3(max.x,min.y,min.z),new Vector3(max.x,min.y,max.z),new Vector3(min.x,min.y,max.z),
                    new Vector3(min.x,max.y,min.z),new Vector3(max.x,max.y,min.z),new Vector3(max.x,max.y,max.z),new Vector3(min.x,max.y,max.z) };
                int[,] edges = { { 0, 1 }, { 1, 2 }, { 2, 3 }, { 3, 0 }, { 4, 5 }, { 5, 6 }, { 6, 7 }, { 7, 4 }, { 0, 4 }, { 1, 5 }, { 2, 6 }, { 3, 7 } };
                for (var edge = 0; edge < edges.GetLength(0); edge++)
                {
                    var segment = new GameObject("Outline edge " + edge);
                    segment.transform.SetParent(nativeHighlight.transform, false);
                    var line = segment.AddComponent<LineRenderer>();
                    line.sharedMaterial = nativeHighlightMaterial;
                    line.widthMultiplier = .025f;
                    line.useWorldSpace = true;
                    line.positionCount = 2;
                    line.SetPosition(0, corners[edges[edge, 0]]);
                    line.SetPosition(1, corners[edges[edge, 1]]);
                }
            }
            AddDiagnostic("Selected native " + source.key + " / " + source.info.name + " / " + source.sceneName);
            RebuildGizmo();
        }

        void ResetNativeInspectorSelection()
        {
            inspectorScroll = Vector2.zero;
            clearNativeInspectorFocus = true;
            nativeInspectorSelectionTime = Time.unscaledTime;
            sceneScanNextRefresh = 0;
            containerInspectorPool = false;
        }

        void ClearNativeSelection()
        {
            if (selectedNative != null) ResetNativeInspectorSelection();
            selectedNative = null;
            placingHinge = null;
            selectedBlocker = null;
            selectedNativeRenderers = Array.Empty<MeshRenderer>();
            if (nativeHighlight != null) Destroy(nativeHighlight);
            nativeHighlight = null;
            RebuildGizmo();
        }

        bool CanTransformNativeLeaf(NativeObjectRuntime source) => source?.transform != null && source.door == null &&
            source.renderers.Count > 0 && !source.transform.Cast<Transform>().Any(child => nativeByTransform.ContainsKey(child)) &&
            !HasUnsupportedMotion(source) && LootContainerComponent(source) == null;

        bool CanTransformNative(NativeObjectRuntime source)
        {
            var safe = SafePrefabRoot(source);
            if (safe != null) return safe == source && IsMovableAssembly(source);
            return IsMovableAssembly(source) || CanTransformNativeLeaf(source);
        }

        void ChangeStaticWorldTransform()
        {
            if (!CanTransformNative(selectedNative)) return;
            var source = selectedNative;
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (change == null)
            {
                change = new WorldModificationMirror { id = Guid.NewGuid().ToString("N"), sourceHash = source.sourceHash,
                    sourceFile = source.sourceFile, sceneIndex = source.sceneIndex, transform = source.info.transform,
                    interactiveId = "", opening = "", lockState = "", alias = source.info.name, enabled = true };
                changes.Add(change);
            }
            change.position = Vector(source.transform.localPosition);
            change.rotation = Vector(source.transform.localEulerAngles);
            change.scale = Vector(source.transform.localScale);
            pendingWorldRemovals.Remove(NativeSourceKey(source));
            pendingWorldChanges[NativeSourceKey(source)] = change;
            packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
            QueueEvent("world-change", NativeSourceKey(source), "", JsonUtility.ToJson(change));
            foreach (var key in fieldDrafts.Keys.Where(key => key.StartsWith("native-" + source.key + "-", StringComparison.Ordinal)).ToArray())
                fieldDrafts.Remove(key);
            ApplyWorldPreviews(true);
        }

        void DrawNativeVectorDraft(NativeObjectRuntime source, string label, Vector3 value)
        {
            GUILayout.Label(label, mutedStyle);
            GUILayout.BeginHorizontal();
            for (var axis = 0; axis < 3; axis++)
            {
                var key = "native-" + source.key + "-" + label + "-" + axis;
                var current = fieldDrafts.TryGetValue(key, out var draft) ? draft : value[axis].ToString("0.###", CultureInfo.InvariantCulture);
                GUI.SetNextControlName("field-" + key);
                fieldDrafts[key] = GUILayout.TextField(current, fieldStyle);
            }
            GUILayout.EndHorizontal();
        }

        bool ApplyNativeVectorDraft(NativeObjectRuntime source, bool positionAndRotationOnly)
        {
            var vectors = new Vector3[positionAndRotationOnly ? 2 : 3];
            var labels = new[] { "Position", "Rotation", "Scale" };
            for (var row = 0; row < vectors.Length; row++)
                for (var axis = 0; axis < 3; axis++)
                {
                    var key = "native-" + source.key + "-" + labels[row] + "-" + axis;
                    if (!fieldDrafts.TryGetValue(key, out var draft) ||
                        !float.TryParse(draft, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) ||
                        float.IsNaN(value) || float.IsInfinity(value) || Mathf.Abs(value) > 10000 || (row == 2 && Mathf.Abs(value) < .0001f)) return false;
                    vectors[row][axis] = value;
                }
            source.transform.localPosition = vectors[0];
            source.transform.localRotation = Quaternion.Euler(vectors[1]);
            if (!positionAndRotationOnly) source.transform.localScale = vectors[2];
            ChangeStaticWorldTransform();
            return true;
        }

        bool CanUsePanelHinge(NativeObjectRuntime source)
        {
            if (!CanTransformNative(source)) return false;
            for (var current = source.transform; current != null; current = current.parent)
                if (nativeByTransform.TryGetValue(current, out var part) &&
                    (part.door != null || LootContainerComponent(part) != null || HasUnsupportedMotion(part))) return false;
            // Do not modify an interactive as a side effect of swinging a larger assembly.
            return !source.transform.GetComponentsInChildren<Transform>(true).Any(child =>
                nativeByTransform.TryGetValue(child, out var part) &&
                (part.door != null || LootContainerComponent(part) != null || HasUnsupportedMotion(part)));
        }

        PanelHinge ActiveGizmoHinge() => environmentMode && gizmoMode == "rotate" && selectedNative != null &&
            panelHinges.TryGetValue(selectedNative.key, out var hinge) ? hinge : null;

        static Vector3 HingeDirection(Transform target, PanelHinge hinge) =>
            hinge.axis < 0 ? Vector3.up : target.TransformDirection(HingeAxes[hinge.axis]);

        static void RotateAtHinge(Transform target, PanelHinge hinge, Vector3 anchor, Quaternion rotation)
        {
            target.rotation = rotation;
            target.position += anchor - target.TransformPoint(hinge.point);
        }

        bool SetPanelHinge(NativeObjectRuntime source, Ray ray)
        {
            if (source != selectedNative || !CanUsePanelHinge(source)) return false;
            // Refuse to place through another object or on an empty bounding box.
            var renderer = PickNativeRenderer(ray, out _);
            if (renderer == null || !renderer.transform.IsChildOf(source.transform) ||
                !RayHitsNativeMesh(ray, renderer, out var distance)) return false;
            panelHinges.TryGetValue(source.key, out var previous);
            panelHinges[source.key] = new PanelHinge {
                point = source.transform.InverseTransformPoint(ray.GetPoint(distance)), axis = previous?.axis ?? -1
            };
            placingHinge = null;
            gizmoMode = "rotate";
            RebuildGizmo();
            return true;
        }

        bool UpdateHingePicking()
        {
            if (placingHinge == null) return false;
            if (Input.GetKeyDown(KeyCode.Escape))
            {
                placingHinge = null;
                return true;
            }
            if (view == null || cameraControl || IsOverUi() || !Input.GetMouseButtonDown(0)) return false;
            if (!SetPanelHinge(placingHinge, view.ScreenPointToRay(Input.mousePosition)))
                AddDiagnostic("Click the hinge edge on the selected panel, or press Esc to cancel.");
            return true;
        }

        bool SwingPanel(float degrees)
        {
            if (selectedNative == null || !panelHinges.TryGetValue(selectedNative.key, out var hinge) ||
                !CanUsePanelHinge(selectedNative) || float.IsNaN(degrees) || float.IsInfinity(degrees) || Mathf.Abs(degrees) > 180f)
                return false;
            var target = selectedNative.transform;
            RotateAtHinge(target, hinge, target.TransformPoint(hinge.point),
                Quaternion.AngleAxis(degrees, HingeDirection(target, hinge)) * target.rotation);
            ChangeStaticWorldTransform();
            return true;
        }

        bool ApplyHingeCommand(Command command)
        {
            if (selectedNative == null || !CanUsePanelHinge(selectedNative)) return false;
            if (command.kind == "pick" && command.position?.Length == 2 && view != null)
                return SetPanelHinge(selectedNative, view.ScreenPointToRay(
                    new Vector3(command.position[0] * Screen.width, command.position[1] * Screen.height, 0)));
            if (command.kind == "swing") return SwingPanel(command.progress);
            if (command.kind == "clear")
            {
                panelHinges.Remove(selectedNative.key); placingHinge = null; RebuildGizmo(); return true;
            }
            return false;
        }

        void DrawPanelHinge(NativeObjectRuntime source)
        {
            if (!CanUsePanelHinge(source)) return;
            GUILayout.Space(8);
            GUILayout.Label("HINGE / STATIC PANEL", mutedStyle);
            if (placingHinge == source)
            {
                GUILayout.Label("Click the hinge edge on the selected panel. Esc cancels.", mutedStyle);
                if (ToolButton("Cancel hinge pick")) placingHinge = null;
            }
            else if (ToolButton(panelHinges.ContainsKey(source.key) ? "Pick a new hinge" : "Pick hinge in Scene"))
                placingHinge = source;
            if (!panelHinges.TryGetValue(source.key, out var hinge))
            {
                GUILayout.Label("Select the moving panel, not the body or frame. Only separately modeled panels can swing on their own.", mutedStyle);
                return;
            }
            GUILayout.Label("Hinge axis (Up for a door, Local X/Z for a hatch)", mutedStyle);
            GUILayout.BeginHorizontal();
            var labels = new[] { "Up", "Local X", "Local Y", "Local Z" };
            for (var i = 0; i < labels.Length; i++)
                if (ToolButton(labels[i], hinge.axis == i - 1)) { hinge.axis = i - 1; RebuildGizmo(); }
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            if (ToolButton("-90°")) SwingPanel(-90f);
            if (ToolButton("-15°")) SwingPanel(-15f);
            if (ToolButton("+15°")) SwingPanel(15f);
            if (ToolButton("+90°")) SwingPanel(90f);
            GUILayout.EndHorizontal();
            GUILayout.Label("Drag the rotate ring to fine-tune. The pose saves with the pack.", mutedStyle);
            if (ToolButton("Clear hinge (keep pose)")) { panelHinges.Remove(source.key); placingHinge = null; RebuildGizmo(); }
        }

        Vector2 uniformScalePointerStart;
        float uniformScaleStartFactor;

        bool IsContainerScaleRoot(NativeObjectRuntime source) =>
            source != null && (lootContainerByRoot.ContainsKey(source.key) || IsSafePrefab(source));

        bool IsContainerPart(NativeObjectRuntime source)
        {
            if (source?.transform == null || IsContainerScaleRoot(source)) return false;
            for (var parent = source.transform.parent; parent != null; parent = parent.parent)
                if (nativeByTransform.TryGetValue(parent, out var candidate) && IsContainerScaleRoot(candidate)) return true;
            return false;
        }

        bool TryUniformScaleTarget(out Transform target, out Vector3 original, out AddedObjectRuntime added)
        {
            target = null; original = Vector3.one; added = null;
            if (!environmentMode) return false;
            if (!string.IsNullOrEmpty(selectedAddedId) && addedObjects.TryGetValue(selectedAddedId, out added))
            {
                if (!HasContainerSettings(added.data.container)) return false;
                target = added.gameObject.transform; original = added.sourceScale; return true;
            }
            if (!IsContainerScaleRoot(selectedNative) || !CanTransformNative(selectedNative)) return false;
            target = selectedNative.transform; original = selectedNative.originalLocalScale; return true;
        }

        const float MinObjectSize = .01f, MaxObjectSize = 100f;
        // Published native clones only support this source-relative range.
        const float MinCloneSize = .25f, MaxCloneSize = 3f;

        static float ObjectSizeFactor(Vector3 current, Vector3 original, out bool uniform)
        {
            // Use the median so a single previously stretched axis does not dictate the new size.
            float Ratio(int axis) => Mathf.Abs(original[axis]) > .000001f ? Mathf.Abs(current[axis] / original[axis]) : 1f;
            var a = Ratio(0); var b = Ratio(1); var c = Ratio(2);
            var min = Mathf.Min(a, Mathf.Min(b, c)); var max = Mathf.Max(a, Mathf.Max(b, c));
            uniform = max - min < Mathf.Max(.00001f, max * .0001f) &&
                current.x * original.x >= 0 && current.y * original.y >= 0 && current.z * original.z >= 0;
            return Mathf.Clamp(a + b + c - min - max, MinObjectSize, MaxObjectSize);
        }

        void CommitUniformScale(AddedObjectRuntime added)
        {
            if (added != null) ChangeAddedEnvironmentTransform(added); else ChangeStaticWorldTransform();
            PositionGizmo();
        }

        bool BeginUniformScale(Transform target, Vector3 original, Vector2 pointer)
        {
            if (gizmoRoot == null || !gizmoRoot.activeInHierarchy) return false;
            var ray = view.ScreenPointToRay(pointer);
            var hit = Physics.RaycastAll(ray, 1000f, 1 << GizmoLayer).Any(item => handles.ContainsKey(item.collider));
            if (!hit) return false;
            dragScale = target.localScale;
            uniformScaleStartFactor = ObjectSizeFactor(dragScale, original, out _);
            uniformScalePointerStart = pointer;
            dragging = true;
            return true;
        }

        void MoveUniformScale(Transform target, Vector3 original, Vector2 pointer, bool isClone)
        {
            var delta = pointer - uniformScalePointerStart;
            if (delta.sqrMagnitude < 4f) { target.localScale = dragScale; return; }
            var factor = Mathf.Clamp(uniformScaleStartFactor * Mathf.Pow(2f, (delta.x + delta.y) / 160f),
                isClone ? MinCloneSize : MinObjectSize, isClone ? MaxCloneSize : MaxObjectSize);
            // Only scale the root. Unity carries its children, their offsets, and colliders with it.
            target.localScale = original * factor;
        }

        void EndUniformScale(Transform target, AddedObjectRuntime added)
        {
            if (!dragging) return;
            dragging = false;
            if ((target.localScale - dragScale).sqrMagnitude > .000000000001f) CommitUniformScale(added);
        }

        void TestUniformScalePointer(Command command)
        {
            if (gizmoMode != "scale" || !TryUniformScaleTarget(out var target, out var original, out var added) || gizmoRoot == null)
                throw new InvalidOperationException("Select a scalable interactable in Scale mode.");
            var center = (Vector2)view.WorldToScreenPoint(gizmoRoot.transform.position);
            if (!BeginUniformScale(target, original, center)) throw new InvalidOperationException("Uniform scale handle was not hit.");
            MoveUniformScale(target, original, center + new Vector2(command.progress, 0), added != null);
            EndUniformScale(target, added);
        }

        void DrawUniformSize(Transform target, Vector3 original, AddedObjectRuntime added)
        {
            var size = ObjectSizeFactor(target.localScale, original, out var uniform);
            var min = added != null ? MinCloneSize : MinObjectSize;
            var max = added != null ? MaxCloneSize : MaxObjectSize;
            GUILayout.Label(added != null ? "Size multiplier (0.25x to 3x, 1x = original)" : "Size multiplier (1x = original)", mutedStyle);
            if (!uniform) GUILayout.Label("Previously stretched. Apply Size or Reset Size to restore proportions.", mutedStyle);
            var key = added != null ? "added-size-" + added.data.id : "native-" + selectedNative.key + "-uniform-size";
            GUILayout.BeginHorizontal();
            GUI.SetNextControlName("field-" + key);
            var actual = size.ToString("0.###", CultureInfo.InvariantCulture);
            var value = GUILayout.TextField(fieldDrafts.TryGetValue(key, out var draft) ? draft : actual, fieldStyle);
            if (value == actual) fieldDrafts.Remove(key); else fieldDrafts[key] = value;
            if (ToolButton("Apply size"))
            {
                if (float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var requested) &&
                    requested >= min && requested <= max)
                { target.localScale = original * requested; CommitUniformScale(added); fieldDrafts.Remove(key); }
                else AddDiagnostic("Enter a size multiplier between " + min.ToString(CultureInfo.InvariantCulture) + " and " + max.ToString(CultureInfo.InvariantCulture) + ".");
            }
            if (ToolButton("Reset size"))
            { target.localScale = original; CommitUniformScale(added); fieldDrafts.Remove(key); }
            GUILayout.EndHorizontal();
            GUILayout.Label("Drag the centre cube up/right to grow, down/left to shrink.", mutedStyle);
        }

        void UpdateNativeGizmo()
        {
            var added = !string.IsNullOrEmpty(selectedAddedId) && addedObjects.TryGetValue(selectedAddedId, out var found) ? found : null;
            if (cameraControl || view == null || (added == null && !CanTransformNative(selectedNative))) return;
            if (gizmoMode == "scale" && TryUniformScaleTarget(out var scaleTarget, out var originalScale, out var scaleAdded))
            {
                if (Input.GetMouseButtonUp(0)) { EndUniformScale(scaleTarget, scaleAdded); return; }
                if (!dragging && !IsOverUi() && Input.GetMouseButtonDown(0))
                    BeginUniformScale(scaleTarget, originalScale, Input.mousePosition);
                if (dragging && Input.GetMouseButton(0)) MoveUniformScale(scaleTarget, originalScale, Input.mousePosition, scaleAdded != null);
                return;
            }
            if (Input.GetMouseButtonUp(0))
            {
                if (dragging) { if (added != null) ChangeAddedEnvironmentTransform(added); else ChangeStaticWorldTransform(); }
                dragging = false; HighlightGizmoAxis(-2);
                return;
            }
            if (!dragging && IsOverUi()) return;
            var target = added != null ? added.gameObject.transform : selectedNative.transform;
            if (Input.GetMouseButtonDown(0))
            {
                var hit = Physics.RaycastAll(view.ScreenPointToRay(Input.mousePosition), 1000f, ~0)
                    .Where(item => handles.ContainsKey(item.collider)).OrderBy(item => item.distance).FirstOrDefault();
                if (hit.collider == null || !handles.TryGetValue(hit.collider, out dragAxis)) return;
                dragHinge = ActiveGizmoHinge();
                dragOrigin = dragHinge != null ? target.TransformPoint(dragHinge.point) : target.position;
                dragRotation = target.rotation;
                dragScale = target.localScale;
                dragDirection = dragHinge != null ? HingeDirection(target, dragHinge) : dragAxis < 0 ? Vector3.zero :
                    (localAxes ? target.rotation : Quaternion.identity) * new[] { Vector3.right, Vector3.up, Vector3.forward }[dragAxis];
                var normal = dragAxis < 0 ? view.transform.forward :
                    gizmoMode == "rotate" ? dragDirection : Vector3.ProjectOnPlane(view.transform.forward, dragDirection);
                if (normal.sqrMagnitude < .0001f) normal = view.transform.up;
                dragPlane = new Plane(normal.normalized, dragOrigin);
                if (!dragPlane.Raycast(view.ScreenPointToRay(Input.mousePosition), out var distance)) return;
                dragStartHit = view.ScreenPointToRay(Input.mousePosition).GetPoint(distance);
                dragging = true; HighlightGizmoAxis(dragAxis);
            }
            if (!dragging || !Input.GetMouseButton(0)) return;
            var ray = view.ScreenPointToRay(Input.mousePosition);
            if (!dragPlane.Raycast(ray, out var currentDistance)) return;
            var current = ray.GetPoint(currentDistance);
            if (gizmoMode == "translate" || dragAxis < 0)
                target.position = dragAxis < 0 ? dragOrigin + current - dragStartHit :
                    dragOrigin + dragDirection * Vector3.Dot(current - dragStartHit, dragDirection);
            else if (gizmoMode == "scale")
            {
                var next = dragScale;
                // Native scene objects may be mirrored (negative scale); keep the sign while scaling.
                var sign = dragScale[dragAxis] < 0 ? -1f : 1f;
                next[dragAxis] = sign * Mathf.Max(.01f, Mathf.Abs(dragScale[dragAxis]) + sign * Vector3.Dot(current - dragStartHit, dragDirection));
                target.localScale = next;
            }
            else
            {
                var initial = dragStartHit - dragOrigin;
                var final = current - dragOrigin;
                if (initial.sqrMagnitude > .0001f && final.sqrMagnitude > .0001f)
                {
                    var rotation = Quaternion.AngleAxis(Vector3.SignedAngle(initial, final, dragDirection), dragDirection) * dragRotation;
                    if (dragHinge != null) RotateAtHinge(target, dragHinge, dragOrigin, rotation);
                    else target.rotation = rotation;
                }
            }
            PositionGizmo();
        }

        void ClearNativeObjects()
        {
            StopSceneScan(true);
            panelHinges.Clear(); placingHinge = null; dragHinge = null;
            ClearBlockerScan();
            foreach (var added in addedObjects.Values) if (added.gameObject != null) Destroy(added.gameObject);
            addedObjects.Clear(); pendingAddedChanges.Clear(); pendingAddedRemovals.Clear(); selectedAddedId = "";
            sceneTemplates.Clear(); sceneBrowserPreview = null; sceneBrowserOpen = false;
            lootContainerByRoot.Clear();
            cabinetDrawersByRoot.Clear();
            ClearInteractables();
            ClearNativeSelection();
            nativeObjects.Clear(); nativeByTransform.Clear(); nativeByRenderer.Clear(); nativeCells.Clear(); nativeLargeRenderers.Clear(); relocatedNativeRenderers.Clear();
            worldPreviewSignature = "";
            doorPreview.Clear();
            previewModifiedSources.Clear();
            pendingWorldChanges.Clear(); pendingWorldRemovals.Clear();
            if (nativeHighlightMaterial != null) Destroy(nativeHighlightMaterial);
            nativeHighlightMaterial = null;
        }

        void IndexSceneTemplates()
        {
            sceneTemplates.Clear();
            sceneTemplates.AddRange(nativeObjects.Values.Where(CanTransformNativeLeaf)
                .OrderBy(source => source.info.name, StringComparer.OrdinalIgnoreCase));
            AddDiagnostic("Indexed " + sceneTemplates.Count + " reconstructed static scene templates for placement.");
        }

        static NativeComponentInfo LootContainerComponent(NativeObjectRuntime source) =>
            source?.info.components?.FirstOrDefault(part => part.script == "LootableContainer");
        static bool HasContainerSettings(ContainerSettingsMirror settings) =>
            settings != null && !string.IsNullOrEmpty(settings.componentPathId);

        void IndexLootContainers()
        {
            lootContainerByRoot.Clear();
            cabinetDrawersByRoot.Clear();
            var candidates = nativeObjects.Values.Where(source => LootContainerComponent(source) != null)
                .GroupBy(source => NativeKey(source.sceneIndex, source.info.parent));
            foreach (var group in candidates)
            {
                if (!nativeObjects.TryGetValue(group.Key, out var visual) || visual.transform == null) continue;
                var containers = group.OrderBy(member => member.info.name, StringComparer.OrdinalIgnoreCase).ToArray();
                var cabinetRoot = IsFilingCabinetRoot(visual);
                if (cabinetRoot ? !IsVerifiedFilingCabinet(visual, containers) : containers.Length != 1) continue;
                var renderers = visual.transform.GetComponentsInChildren<MeshRenderer>(true);
                if (renderers.Length < 1 || renderers.Length > 32) continue;
                if (containers.Length > 1) cabinetDrawersByRoot[group.Key] = containers;
                lootContainerByRoot[group.Key] = containers[0];
            }
            AddDiagnostic("Verified " + lootContainerByRoot.Count + " native loot container visuals, including " +
                cabinetDrawersByRoot.Count + " complete four-drawer filing cabinets.");
            IndexInteractableTypes();
        }

        static readonly string[] FilingCabinetDrawerNames =
            { "card_file_box_01", "card_file_box_02", "card_file_box_03", "card_file_box_04" };

        static bool IsFilingCabinetRoot(NativeObjectRuntime visual) =>
            string.Equals(InstanceSuffix.Replace(visual.info.name ?? "", ""), "card_file", StringComparison.OrdinalIgnoreCase);

        static bool IsVerifiedFilingCabinet(NativeObjectRuntime visual, NativeObjectRuntime[] containers)
        {
            // The named cabinet body is an asset boundary, not the potentially large card_files grouping.
            if (containers.Length != FilingCabinetDrawerNames.Length ||
                !NativeParts(visual).Any(part => part.type == "LODGroup")) return false;
            if (!containers.Select(source => source.info.name).SequenceEqual(FilingCabinetDrawerNames, StringComparer.OrdinalIgnoreCase) ||
                containers.Any(source => source.transform == null || source.transform.parent != visual.transform)) return false;
            var components = containers.Select(LootContainerComponent).ToArray();
            return components.All(component => !string.IsNullOrEmpty(component?.pathId) && !string.IsNullOrEmpty(component.container?.id)) &&
                components.Select(component => component.pathId).Distinct(StringComparer.Ordinal).Count() == components.Length &&
                components.Select(component => component.container.id).Distinct(StringComparer.Ordinal).Count() == components.Length;
        }

        NativeObjectRuntime FindLootContainerForVisual(NativeObjectRuntime visual)
        {
            var start = visual;
            for (var depth = 0; visual != null && depth < 5; depth++)
            {
                if (lootContainerByRoot.TryGetValue(visual.key, out var container)) return container;
                if (!nativeObjects.TryGetValue(NativeKey(visual.sceneIndex, visual.info.parent), out visual)) break;
            }
            // A safe's visual root may have several drawers or unrelated components. Search a
            // small local subtree and resolve only when one searchable container is present.
            if (start?.transform == null) return null;
            var depthFromVisual = 0;
            for (var parent = start.transform; parent != null && depthFromVisual < 4; parent = parent.parent, depthFromVisual++)
            {
                var candidates = parent.Cast<Transform>().Prepend(parent)
                    .Select(child => nativeByTransform.TryGetValue(child, out var native) ? native : null)
                    .Where(native => native != null && LootContainerComponent(native) != null).Distinct().Take(2).ToArray();
                if (candidates.Length == 1) return candidates[0];
            }
            return null;
        }

        NativeObjectRuntime ContainerVisualRoot(NativeObjectRuntime container)
        {
            if (container == null) return null;
            var key = NativeKey(container.sceneIndex, container.info.parent);
            return lootContainerByRoot.TryGetValue(key, out var known) && (known == container || (cabinetDrawersByRoot.TryGetValue(key, out var drawers) && drawers.Contains(container))) &&
                nativeObjects.TryGetValue(key, out var root) ? root : null;
        }

        static ContainerSettingsMirror NewContainerSettings(NativeObjectRuntime source) => new ContainerSettingsMirror
        {
            componentPathId = LootContainerComponent(source)?.pathId ?? "",
            mode = "vanilla", lockState = "original", requiredKeyId = "",
            activationChance = 100f, minSelections = 1, maxSelections = 1,
            items = Array.Empty<ContainerLootEntryMirror>()
        };

        static string SceneTemplateCategory(string name)
        {
            name = (name ?? "").ToLowerInvariant();
            if (name.Contains("crate") || name.Contains("box")) return "Crates & boxes";
            if (name.Contains("table") || name.Contains("desk")) return "Tables";
            if (name.Contains("chair") || name.Contains("stool")) return "Chairs";
            if (name.Contains("shelf") || name.Contains("rack")) return "Shelves";
            if (name.Contains("cabinet") || name.Contains("locker")) return "Cabinets";
            if (name.Contains("fence") || name.Contains("barrier") || name.Contains("barricade")) return "Barriers";
            if (name.Contains("tent")) return "Tents";
            if (name.Contains("machine") || name.Contains("generator") || name.Contains("industrial")) return "Industrial";
            return "Other static";
        }

        void DrawSceneBrowser()
        {
            if (!sceneBrowserOpen) return;
            var rect = new Rect(Mathf.Max(275, (Screen.width - 680) / 2f), 108, Mathf.Min(680, Screen.width - 560),
                Mathf.Min(690, Screen.height - 125));
            GUILayout.BeginArea(rect, panelStyle);
            GUILayout.BeginHorizontal(); GUILayout.Label("SCENE OBJECT TEMPLATES", titleStyle);
            if (ToolButton("Close", false, GUILayout.Width(70))) sceneBrowserOpen = false;
            GUILayout.EndHorizontal();
            GUILayout.Label("Geometry already extracted from your installed game. These are reconstructed static scene objects, not verified gameplay prefabs.", mutedStyle);
            GUI.SetNextControlName("field-scene-browser-search");
            sceneBrowserSearch = GUILayout.TextField(sceneBrowserSearch, fieldStyle);
            var categories = new[] { "All", "Crates & boxes", "Tables", "Chairs", "Shelves", "Cabinets", "Barriers", "Tents", "Industrial", "Other static" };
            sceneBrowserCategory = categories[GUILayout.SelectionGrid(Mathf.Max(0, Array.IndexOf(categories, sceneBrowserCategory)), categories, 5, buttonStyle)];
            sceneBrowserScroll = GUILayout.BeginScrollView(sceneBrowserScroll);
            var shown = 0;
            foreach (var source in sceneTemplates)
            {
                if (sceneBrowserCategory != "All" && SceneTemplateCategory(source.info.name) != sceneBrowserCategory) continue;
                if (!string.IsNullOrEmpty(sceneBrowserSearch) && source.info.name.IndexOf(sceneBrowserSearch, StringComparison.OrdinalIgnoreCase) < 0 &&
                    source.sceneName.IndexOf(sceneBrowserSearch, StringComparison.OrdinalIgnoreCase) < 0) continue;
                if (ToolButton(source.info.name + "  /  " + source.sceneName, sceneBrowserPreview == source))
                { sceneBrowserPreview = source; SetInteractionMode(true); SelectNative(source); }
                if (++shown >= 100) break;
            }
            GUILayout.Label("Showing up to 100 matches. Search by native object or scene name.", mutedStyle);
            GUILayout.EndScrollView();
            if (sceneBrowserPreview != null && ToolButton("Place 4 m in front of camera"))
            { AddSceneObject(sceneBrowserPreview); sceneBrowserOpen = false; }
            GUILayout.EndArea();
        }

        void ApplyAddedEnvironment()
        {
            var entries = packMirror.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>();
            var keep = new HashSet<string>(entries.Select(entry => entry.id));
            foreach (var id in addedObjects.Keys.Where(id => !keep.Contains(id)).ToArray())
            { if (addedObjects[id].gameObject != null) Destroy(addedObjects[id].gameObject); addedObjects.Remove(id); }
            foreach (var entry in entries)
            {
                if (!addedObjects.TryGetValue(entry.id, out var instance))
                {
                    if (!nativeObjects.TryGetValue(NativeKey(entry.sceneIndex, entry.transform), out var source) ||
                        source.sourceHash != entry.sourceHash)
                    { AddDiagnostic("Unresolved reconstructed scene template: " + entry.name); continue; }
                    var isContainer = HasContainerSettings(entry.container);
                    var visual = isContainer ? ContainerVisualRoot(source) : CanTransformNative(source) ? source : null;
                    if (visual == null || (isContainer &&
                        (visual.info.transform != entry.visualTransform ||
                         LootContainerComponent(source)?.pathId != entry.container.componentPathId)))
                    { AddDiagnostic("Unsupported or changed environment source: " + entry.name +
                        " / container=" + isContainer + " / renderers=" + source.renderers.Count +
                        " / nativeChildren=" + (source.transform != null ? source.transform.Cast<Transform>().Count(child => nativeByTransform.ContainsKey(child)) : -1)); continue; }
                    var clone = Instantiate(visual.transform.gameObject);
                    clone.name = "Added environment / " + entry.name;
                    clone.transform.SetParent(sceneRoots.Last().transform, true);
                    foreach (var collider in clone.GetComponentsInChildren<Collider>(true)) Destroy(collider);
                    instance = new AddedObjectRuntime { data = entry, gameObject = clone, sourceScale = visual.transform.lossyScale };
                    addedObjects[entry.id] = instance;
                }
                instance.data = entry;
                instance.gameObject.transform.position = V(entry.position, Vector3.zero);
                instance.gameObject.transform.rotation = Quaternion.Euler(V(entry.rotation, Vector3.zero));
                instance.gameObject.transform.localScale = Vector3.Scale(instance.sourceScale, V(entry.scale, Vector3.one));
                instance.gameObject.SetActive(entry.enabled);
            }
            if (!string.IsNullOrEmpty(selectedAddedId) && !addedObjects.ContainsKey(selectedAddedId))
            { selectedAddedId = ""; RebuildGizmo(); }
        }

        void AddSceneObject(NativeObjectRuntime source)
        {
            if (!CanTransformNative(source) || view == null) return;
            var entry = new AddedEnvironmentMirror { id = Guid.NewGuid().ToString("N"), name = source.info.name,
                sourceHash = source.sourceHash, sourceFile = source.sourceFile, sceneIndex = source.sceneIndex,
                transform = source.info.transform, position = Vector(view.transform.position + view.transform.forward * 4f),
                rotation = Vector(source.transform.eulerAngles), scale = Vector(Vector3.one), enabled = true };
            var entries = (packMirror.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>()).ToList();
            entries.Add(entry); packMirror.addedEnvironment = entries.ToArray(); packMirror.dirty = true;
            pendingAddedChanges[entry.id] = entry;
            ApplyAddedEnvironment();
            SelectAdded(entry.id); gizmoMode = "translate"; RebuildGizmo();
            QueueEvent("environment-add", entry.id, "", JsonUtility.ToJson(entry));
        }

        void CloneLootContainer(NativeObjectRuntime source)
        {
            var visual = ContainerVisualRoot(source) ?? (source != null && cabinetDrawersByRoot.ContainsKey(source.key) ? source : null);
            if (visual == null || view == null) return;
            // Preserve the selected drawer as donor, or take the indexed first drawer for a whole cabinet selection.
            if (source == visual && cabinetDrawersByRoot.TryGetValue(visual.key, out var cabinetDrawers)) source = cabinetDrawers[0];
            var entry = new AddedEnvironmentMirror { id = Guid.NewGuid().ToString("N"), name = visual.info.name + " copy",
                sourceHash = source.sourceHash, sourceFile = source.sourceFile, sceneIndex = source.sceneIndex,
                transform = source.info.transform, visualTransform = visual.info.transform,
                position = Vector(view.transform.position + view.transform.forward * 4f),
                rotation = Vector(visual.transform.eulerAngles), scale = Vector(Vector3.one), enabled = true,
                container = NewContainerSettings(source) };
            packMirror.addedEnvironment = (packMirror.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>()).Concat(new[] { entry }).ToArray();
            pendingAddedChanges[entry.id] = entry; packMirror.dirty = true;
            ApplyAddedEnvironment(); SelectAdded(entry.id); gizmoMode = "translate"; RebuildGizmo();
            QueueEvent("environment-add", entry.id, "", JsonUtility.ToJson(entry));
        }

        void ChangeNativeContainerSettings(NativeObjectRuntime source, ContainerSettingsMirror settings)
        {
            var native = LootContainerComponent(source)?.container;
            if (native == null || string.IsNullOrEmpty(native.id) || settings == null) return;
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == source.sourceHash &&
                item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (change == null)
            {
                change = new WorldModificationMirror { id = Guid.NewGuid().ToString("N"), sourceHash = source.sourceHash,
                    sourceFile = source.sourceFile, sceneIndex = source.sceneIndex, transform = source.info.transform,
                    interactiveId = "", opening = "", lockState = "", alias = source.info.name, enabled = true };
                changes.Add(change);
            }
            change.interactiveId = native.id;
            change.container = settings;
            var key = NativeSourceKey(source);
            pendingWorldRemovals.Remove(key); pendingWorldChanges[key] = change;
            packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
            QueueEvent("world-change", key, "", JsonUtility.ToJson(change));
        }

        void RestoreNativeContainerSettings(NativeObjectRuntime source)
        {
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == source.sourceHash &&
                item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (change == null) return;
            if (!string.IsNullOrEmpty(change.lockState)) { change.container = null; CommitWorldChange(source, changes, change); return; }
            changes.Remove(change);
            var key = NativeSourceKey(source);
            pendingWorldChanges.Remove(key); pendingWorldRemovals.Add(key);
            packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
            QueueEvent("world-remove", key);
        }

        void CommitWorldChange(NativeObjectRuntime source, List<WorldModificationMirror> changes, WorldModificationMirror change)
        {
            var key = NativeSourceKey(source);
            pendingWorldRemovals.Remove(key); pendingWorldChanges[key] = change;
            packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
            QueueEvent("world-change", key, "", JsonUtility.ToJson(change));
            ApplyWorldPreviews(true);
        }

        // Native container security shares the record that holds the container's loot settings, so
        // changing the lock never resets the loot mode. lockState "" restores the native behaviour.
        void ChangeContainerSecurity(NativeObjectRuntime container, string lockState, string requiredKeyId)
        {
            var info = LootContainerComponent(container)?.container;
            if (info == null || string.IsNullOrEmpty(info.id)) return;
            if (lockState == "locked" && string.IsNullOrEmpty(requiredKeyId) && string.IsNullOrEmpty(info.keyId)) return;
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == container.sourceHash &&
                item.sceneIndex == container.sceneIndex && item.transform == container.info.transform);
            if (string.IsNullOrEmpty(lockState) && (change == null || !HasContainerSettings(change.container)))
            {
                if (change == null) return;
                changes.Remove(change);
                var key = NativeSourceKey(container);
                pendingWorldChanges.Remove(key); pendingWorldRemovals.Add(key);
                packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
                QueueEvent("world-remove", key);
                ApplyWorldPreviews(true);
                return;
            }
            if (change == null)
            {
                change = new WorldModificationMirror { id = Guid.NewGuid().ToString("N"), sourceHash = container.sourceHash,
                    sourceFile = container.sourceFile, sceneIndex = container.sceneIndex, transform = container.info.transform,
                    alias = container.info.name, enabled = true };
                changes.Add(change);
            }
            change.interactiveId = !string.IsNullOrEmpty(lockState) || HasContainerSettings(change.container) ? info.id : "";
            change.opening = "";
            change.lockState = lockState;
            change.requiredKeyId = lockState == "locked" ?
                (string.IsNullOrEmpty(requiredKeyId) ? info.keyId ?? "" : requiredKeyId) : "";
            CommitWorldChange(container, changes, change);
        }

        void DrawContainerSecurity(NativeObjectRuntime container)
        {
            BeginInspectorCard("Security / initial lock state");
            var info = LootContainerComponent(container)?.container;
            if (info == null || string.IsNullOrEmpty(info.id))
            {
                GUILayout.Label("This container's in-raid identity is not in the object index. Reload the map to re-index it; the security layout is only read for the verified game build.", mutedStyle);
                EndHierarchyCard(); return;
            }
            var change = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item =>
                item.sourceHash == container.sourceHash && item.sceneIndex == container.sceneIndex && item.transform == container.info.transform);
            var lockOverride = change?.enabled == true ? change.lockState ?? "" : "";
            var nativeLocked = info.state == 1;
            var nativeKeyName = string.IsNullOrEmpty(info.keyId) ? "none" : KeyName(info.keyId);
            GUILayout.Label("In-raid interactive ID: " + info.id, mutedStyle);
            GUILayout.Label("Native: " + (nativeLocked ? "locked" : "unlocked") + "  /  Native key: " + nativeKeyName, mutedStyle);
            if (!info.operatable) { GUILayout.Label("This container is not player-operable in the native scene, so lock overrides are unavailable.", mutedStyle); EndHierarchyCard(); return; }
            var assignedKey = lockOverride == "locked" ? change.requiredKeyId ?? "" : "";
            var effectiveKey = !string.IsNullOrEmpty(assignedKey) ? assignedKey : info.keyId;
            if (InspectorChoiceButton("Original (" + (nativeLocked ? "locked" : "unlocked") + ")", lockOverride == ""))
                ChangeContainerSecurity(container, "", "");
            if (InspectorChoiceButton("Force unlocked", lockOverride == "unlocked")) ChangeContainerSecurity(container, "unlocked", "");
            var previousEnabled = GUI.enabled;
            GUI.enabled = previousEnabled && !string.IsNullOrEmpty(effectiveKey);
            if (InspectorChoiceButton(string.IsNullOrEmpty(effectiveKey) ? "Force locked (choose a key)" : "Force locked", lockOverride == "locked"))
                ChangeContainerSecurity(container, "locked", assignedKey);
            GUI.enabled = previousEnabled;
            if (lockOverride == "locked")
            {
                GUILayout.Label("Required key: " + (string.IsNullOrEmpty(assignedKey) ? nativeKeyName + " (original key preserved)" : KeyName(assignedKey)), mutedStyle);
                if (!string.IsNullOrEmpty(assignedKey) && !string.IsNullOrEmpty(info.keyId) && ToolButton("Preserve original key (" + nativeKeyName + ")"))
                    ChangeContainerSecurity(container, "locked", "");
            }
            else if (lockOverride == "" && nativeLocked) GUILayout.Label("Required key: " + nativeKeyName + " (native)", mutedStyle);
            if (string.IsNullOrEmpty(info.keyId))
                GUILayout.Label("This container has no native key, so there is no original key to preserve. Assign a key to lock it: a locked container without a key could never be opened.", mutedStyle);
            GUILayout.Label(lockOverride == "locked" ? "Assign a different key:" : "Lock with a key (native or custom Item Workshop key):", mutedStyle);
            GUI.SetNextControlName("field-container-security-key-search");
            containerSecurityKeySearch = GUILayout.TextField(containerSecurityKeySearch, fieldStyle);
            if (containerSecurityKeySearch.Trim().Length >= 2)
                foreach (var key in (viewerCatalog.items ?? Array.Empty<CatalogEntry>())
                    .Where(item => !item.internalTemplate && item.keyType == "mechanical" &&
                        (item.name.IndexOf(containerSecurityKeySearch, StringComparison.OrdinalIgnoreCase) >= 0 ||
                         item.id.IndexOf(containerSecurityKeySearch, StringComparison.OrdinalIgnoreCase) >= 0)).Take(12))
                    if (InspectorChoiceButton(key.name, key.id == assignedKey))
                    { ChangeContainerSecurity(container, "locked", key.id); containerSecurityKeySearch = ""; }
            GUILayout.Label("Keycards are not offered: the game's container unlock only accepts mechanical key items. Loot, size and position are unchanged; only this container instance is affected.", mutedStyle);
            GUILayout.Label("Deploys with the published pack through the same native lock path as doors. Not yet verified in a live raid.", mutedStyle);
            if (!string.IsNullOrEmpty(lockOverride) && ToolButton("Restore original security")) ChangeContainerSecurity(container, "", "");
            EndHierarchyCard();
        }

        void SelectAdded(string id)
        {
            vanillaSelected = null;
            if (!addedObjects.ContainsKey(id)) return;
            if (selectedAddedId != id) ResetNativeInspectorSelection();
            ClearNativeSelection();
            selectedAddedId = id;
            RebuildGizmo();
        }

        void SetAddedSpawnChance(AddedEnvironmentMirror entry, int chance)
        {
            if (entry == null || !HasContainerSettings(entry.container)) return;
            entry.spawnChance = Mathf.Clamp(chance, 0, 100);
            UpdateAddedEnvironment(entry);
        }

        void UpdateAddedEnvironment(AddedEnvironmentMirror entry)
        {
            if (entry == null) return;
            pendingAddedRemovals.Remove(entry.id);
            pendingAddedChanges[entry.id] = entry;
            packMirror.dirty = true;
            QueueEvent("environment-set", entry.id, "", JsonUtility.ToJson(entry));
            ApplyAddedEnvironment();
        }

        void ChangeAddedEnvironmentTransform(AddedObjectRuntime instance)
        {
            if (instance == null) return;
            var entry = instance.data;
            entry.position = Vector(instance.gameObject.transform.position);
            entry.rotation = Vector(instance.gameObject.transform.eulerAngles);
            var scale = instance.gameObject.transform.localScale;
            entry.scale = Vector(new Vector3(
                Mathf.Abs(instance.sourceScale.x) > .0001f ? scale.x / instance.sourceScale.x : 1f,
                Mathf.Abs(instance.sourceScale.y) > .0001f ? scale.y / instance.sourceScale.y : 1f,
                Mathf.Abs(instance.sourceScale.z) > .0001f ? scale.z / instance.sourceScale.z : 1f));
            UpdateAddedEnvironment(entry);
        }

        void DeleteAddedEnvironment(string id)
        {
            if (string.IsNullOrEmpty(id)) return;
            packMirror.addedEnvironment = (packMirror.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>())
                .Where(entry => entry.id != id).ToArray();
            pendingAddedChanges.Remove(id); pendingAddedRemovals.Add(id);
            packMirror.dirty = true;
            QueueEvent("environment-delete", id);
            ApplyAddedEnvironment();
        }

        void ClearBlockerScan()
        {
            blockerScanGeneration++;
            foreach (var hit in blockerHits) if (hit.outline != null) Destroy(hit.outline);
            blockerHits.Clear(); selectedBlocker = null; blockerScanOpen = false; blockerScanRunning = false;
            showBlockerVisuals = false; lastBlockerScanMs = 0;
            if (blockerLineMaterial != null) Destroy(blockerLineMaterial);
            blockerLineMaterial = null;
        }

        void SetBlockerOutlines(bool enabled)
        {
            showBlockerVisuals = enabled;
            foreach (var hit in blockerHits) if (hit.outline != null) hit.outline.SetActive(enabled);
            if (!enabled) return;
            if (!blockerScanRunning && blockerHits.Count == 0) StartNearbyBlockerScan();
            else UpdateBlockerVisuals();
            hierarchyOpen = true;
            blockerScanOpen = true;
        }

        void StartNearbyBlockerScan()
        {
            if (view == null || blockerScanRunning) return;
            ClearBlockerScan();
            showBlockerVisuals = true;
            fullMapBlockerScan = false; areaBlockerScan = false;
            blockerScanOpen = true;
            StartCoroutine(ScanBlockers());
        }

        void StartFullMapBlockerScan()
        {
            if (view == null || blockerScanRunning) return;
            ClearBlockerScan();
            showBlockerVisuals = true;
            fullMapBlockerScan = true; areaBlockerScan = false; blockerScanOpen = true;
            StartCoroutine(ScanBlockers());
        }

        void StartAreaBlockerScan()
        {
            var zone = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(point =>
                point.id == blockerAreaZoneId && point.kind == "zone");
            if (zone == null || blockerScanRunning) return;
            ClearBlockerScan();
            showBlockerVisuals = true;
            fullMapBlockerScan = false; areaBlockerScan = true; blockerScanOpen = true;
            StartCoroutine(ScanBlockers());
        }

        System.Collections.IEnumerator ScanBlockers()
        {
            var generation = blockerScanGeneration;
            blockerScanRunning = true;
            blockerScanProcessed = 0;
            var started = Time.realtimeSinceStartup;
            var origin = view.transform.position;
            var area = areaBlockerScan ? (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(point =>
                point.id == blockerAreaZoneId && point.kind == "zone") : null;
            var areaCenter = area != null ? V(area.position, Vector3.zero) : Vector3.zero;
            var areaRotation = area != null ? Quaternion.Inverse(Quaternion.Euler(V(area.rotation, Vector3.zero))) : Quaternion.identity;
            var areaHalf = area != null ? V(area.dimensions, Vector3.zero) * .5f : Vector3.zero;
            var count = 0;
            foreach (var source in nativeObjects.Values)
            {
                if (generation != blockerScanGeneration) yield break;
                foreach (var component in source.info.components ?? Array.Empty<NativeComponentInfo>())
                {
                    if (!IsNativeCollider(component) || (!includeTriggerBlockers && component.isTrigger)) continue;
                    var size = NativeColliderSize(component);
                    if (size == Vector3.zero) continue;
                    var center = source.transform != null ? source.transform.TransformPoint(V(component.center, Vector3.zero)) :
                        source.worldPosition + source.worldRotation * Vector3.Scale(source.worldScale, V(component.center, Vector3.zero));
                    if (area != null)
                    {
                        var local = areaRotation * (center - areaCenter);
                        var margin = size.magnitude * .5f;
                        if (Mathf.Abs(local.x) > areaHalf.x + margin || Mathf.Abs(local.y) > areaHalf.y + margin ||
                            Mathf.Abs(local.z) > areaHalf.z + margin) continue;
                    }
                    else if (!fullMapBlockerScan && Vector3.Distance(center, origin) > blockerRadius + size.magnitude * .5f) continue;
                    var visible = HasAssociatedRenderer(source);
                    var category = component.isTrigger ? "Trigger / non-solid" : visible ? "Visible obstruction" : "Invisible solid";
                    blockerHits.Add(new BlockerHit { source = source, component = component,
                        bounds = new Bounds(center, Vector3.Scale(size, AbsScale(source.transform != null ? source.transform.lossyScale : source.worldScale))),
                        rotation = source.transform != null ? source.transform.rotation : source.worldRotation, category = category });
                }
                if (++count % 500 == 0) { blockerScanProcessed = count; yield return null; }
            }
            if (generation != blockerScanGeneration) yield break;
            blockerHits.Sort((a, b) => Vector3.Distance(a.bounds.center, origin).CompareTo(Vector3.Distance(b.bounds.center, origin)));
            foreach (var hit in blockerHits.Take(80)) DrawBlockerOutline(hit);
            UpdateBlockerVisuals();
            blockerScanProcessed = count;
            blockerScanRunning = false;
            lastBlockerScanMs = (Time.realtimeSinceStartup - started) * 1000f;
            AddDiagnostic("Native blocker scan: " + blockerHits.Count + " components in " +
                lastBlockerScanMs.ToString("0") + " ms; " + count + " objects indexed.");
        }

        static bool IsNativeCollider(NativeComponentInfo part) => part.type == "BoxCollider" || part.type == "SphereCollider" ||
            part.type == "CapsuleCollider" || part.type == "MeshCollider" || part.type == "TerrainCollider";

        bool HasAssociatedRenderer(NativeObjectRuntime source)
        {
            if (source.hasAssociatedRenderer || source.renderers.Any(renderer => renderer != null && renderer.enabled)) return true;
            var ancestor = source.transform?.parent;
            for (var depth = 0; depth < 2 && ancestor != null; depth++, ancestor = ancestor.parent)
            {
                if (nativeByTransform.TryGetValue(ancestor, out var parent) &&
                    parent.renderers.Any(renderer => renderer != null && renderer.enabled)) return true;
                if (ancestor.childCount <= 12 && ancestor.GetComponentsInChildren<MeshRenderer>().Any(renderer => renderer.enabled)) return true;
            }
            return false;
        }

        static Vector3 AbsScale(Vector3 scale) => new Vector3(Mathf.Abs(scale.x), Mathf.Abs(scale.y), Mathf.Abs(scale.z));

        static Vector3 NativeColliderSize(NativeComponentInfo part)
        {
            if (part.size?.Length == 3) return new Vector3(Mathf.Abs(part.size[0]), Mathf.Abs(part.size[1]), Mathf.Abs(part.size[2]));
            if (part.type == "SphereCollider") return Vector3.one * part.radius * 2f;
            if (part.type == "CapsuleCollider") return new Vector3(part.radius * 2f, part.height, part.radius * 2f);
            return Vector3.zero; // Terrain or unresolved mesh bounds are not guessed.
        }

        void DrawBlockerOutline(BlockerHit hit)
        {
            var color = hit.component.isTrigger ? new Color(.3f,.65f,1f,.8f) :
                hit.category == "Invisible solid" ? new Color(1f,.38f,.26f,.85f) : new Color(1f,.77f,.3f,.8f);
            hit.outline = new GameObject("Blocker scan diagnostic " + hit.component.pathId);
            if (blockerLineMaterial == null) blockerLineMaterial = new Material(Shader.Find("Sprites/Default"));
            var half = hit.bounds.size * .5f;
            var corners = new[] { new Vector3(-half.x,-half.y,-half.z), new Vector3(half.x,-half.y,-half.z),
                new Vector3(half.x,-half.y,half.z),new Vector3(-half.x,-half.y,half.z),
                new Vector3(-half.x,half.y,-half.z),new Vector3(half.x,half.y,-half.z),
                new Vector3(half.x,half.y,half.z),new Vector3(-half.x,half.y,half.z) };
            int[,] edges = {{0,1},{1,2},{2,3},{3,0},{4,5},{5,6},{6,7},{7,4},{0,4},{1,5},{2,6},{3,7}};
            for (var i = 0; i < edges.GetLength(0); i++)
            {
                var line = new GameObject("edge").AddComponent<LineRenderer>();
                line.transform.SetParent(hit.outline.transform, false);
                line.sharedMaterial = blockerLineMaterial; line.startColor = color; line.endColor = color;
                line.widthMultiplier = .02f; line.positionCount = 2; line.useWorldSpace = true;
                line.SetPosition(0, hit.bounds.center + hit.rotation * corners[edges[i,0]]);
                line.SetPosition(1, hit.bounds.center + hit.rotation * corners[edges[i,1]]);
            }
            hit.outline.SetActive(showBlockerVisuals);
        }

        void SelectBlocker(BlockerHit hit)
        {
            if (hit.outline == null) DrawBlockerOutline(hit);
            UpdateBlockerVisuals();
            SetInteractionMode(true);
            SelectNative(hit.source);
            selectedBlocker = hit;
        }

        void ChangeColliderState(bool enabled)
        {
            if (selectedBlocker == null) return;
            var source = selectedBlocker.source;
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (change == null)
            {
                change = new WorldModificationMirror { id = Guid.NewGuid().ToString("N"), sourceHash = source.sourceHash,
                    sourceFile = source.sourceFile, sceneIndex = source.sceneIndex, transform = source.info.transform,
                    interactiveId = "", opening = "", lockState = "", alias = source.info.name, enabled = true };
                changes.Add(change);
            }
            var overrides = (change.colliderOverrides ?? Array.Empty<NativeColliderOverride>()).Where(item => item.pathId != selectedBlocker.component.pathId).ToList();
            overrides.Add(new NativeColliderOverride { pathId = selectedBlocker.component.pathId, enabled = enabled });
            change.colliderOverrides = overrides.ToArray();
            pendingWorldRemovals.Remove(NativeSourceKey(source));
            pendingWorldChanges[NativeSourceKey(source)] = change;
            packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
            QueueEvent("world-change", NativeSourceKey(source), "", JsonUtility.ToJson(change));
            ApplyWorldPreviews(true);
        }

        string NativeSourceKey(NativeObjectRuntime source) => source.sourceHash + ":" + source.sceneIndex + ":" + source.info.transform;

        NativeObjectRuntime ResolveWorldTarget(WorldModificationMirror modification)
        {
            if (modification == null || !nativeObjects.TryGetValue(NativeKey(modification.sceneIndex, modification.transform), out var source)) return null;
            return source.sourceHash == modification.sourceHash &&
                (string.IsNullOrEmpty(modification.interactiveId) || source.door?.id == modification.interactiveId ||
                 LootContainerComponent(source)?.container?.id == modification.interactiveId) ? source : null;
        }

        static Vector3 NativeAxis(int index)
        {
            switch (index) { case 0: return Vector3.right; case 1: return Vector3.up; case 2: return Vector3.forward;
                case 3: return Vector3.left; case 4: return Vector3.down; case 5: return Vector3.back; default: return Vector3.zero; }
        }

        void ApplyWorldPreviews(bool force = false)
        {
            var changes = packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>();
            var signature = string.Join("|", changes.Select(change => JsonUtility.ToJson(change)));
            if (!force && signature == worldPreviewSignature) return;
            worldPreviewSignature = signature;
            foreach (var key in previewModifiedSources)
            {
                if (!nativeObjects.TryGetValue(key, out var source)) continue;
                if (source.transform == null) continue;
                source.transform.localPosition = source.originalLocalPosition;
                source.transform.localRotation = source.originalLocalRotation;
                source.transform.localScale = source.originalLocalScale;
                source.transform.gameObject.SetActive(source.originalActive);
                for (var i = 0; i < source.renderers.Count; i++)
                    if (source.renderers[i] != null) source.renderers[i].enabled = source.rendererStates[i];
                foreach (var proxy in source.transform.GetComponents<Collider>()) proxy.enabled = true;
            }
            previewModifiedSources.Clear();
            relocatedNativeRenderers.Clear();
            foreach (var change in changes)
            {
                if (!change.enabled) continue;
                var source = ResolveWorldTarget(change);
                if (source == null) { AddDiagnostic("Unresolved native world reference: " + change.sourceHash + ":" + change.sceneIndex + ":" + change.transform); continue; }
                if (source.transform == null) continue;
                previewModifiedSources.Add(source.key);
                if (change.position?.Length == 3) source.transform.localPosition = new Vector3(change.position[0], change.position[1], change.position[2]);
                if (change.rotation?.Length == 3) source.transform.localRotation = Quaternion.Euler(change.rotation[0], change.rotation[1], change.rotation[2]);
                if (change.scale?.Length == 3) source.transform.localScale = new Vector3(change.scale[0], change.scale[1], change.scale[2]);
                if (change.position?.Length == 3 || change.rotation?.Length == 3 || change.scale?.Length == 3)
                    foreach (var renderer in source.transform.GetComponentsInChildren<MeshRenderer>(true))
                        if (nativeByRenderer.ContainsKey(renderer)) relocatedNativeRenderers.Add(renderer);
                if (change.objectState == "disabled" || change.objectState == "removed")
                {
                    if (change.scope == "children") source.transform.gameObject.SetActive(false);
                    else
                    {
                        foreach (var renderer in source.renderers) if (renderer != null) renderer.enabled = false;
                        foreach (var proxy in source.transform.GetComponents<Collider>()) proxy.enabled = false;
                    }
                }
                if (change.objectState == "enabled")
                {
                    if (change.scope == "children") source.transform.gameObject.SetActive(true);
                    else foreach (var renderer in source.renderers) if (renderer != null) renderer.enabled = true;
                }
                if (source.door == null) continue;
                if (source.door.keepRotation || !source.door.operatable || NativeAxis(source.door.axis) == Vector3.zero) continue;
                if (change.opening == "open" || change.opening == "closed")
                {
                    var angle = change.opening == "open" ? source.door.openAngle : source.door.closeAngle;
                    source.transform.localRotation = Quaternion.AngleAxis(angle - source.door.currentAngle, NativeAxis(source.door.axis)) * source.originalLocalRotation;
                }
            }
            foreach (var preview in doorPreview)
            {
                if (!nativeObjects.TryGetValue(preview.Key, out var door) || door.door == null || door.transform == null) continue;
                if (door.door.keepRotation || !door.door.operatable || NativeAxis(door.door.axis) == Vector3.zero) continue;
                previewModifiedSources.Add(door.key);
                var angle = preview.Value == "open" ? door.door.openAngle : door.door.closeAngle;
                door.transform.localRotation = Quaternion.AngleAxis(angle - door.door.currentAngle, NativeAxis(door.door.axis)) * door.originalLocalRotation;
            }
            if (selectedNative != null) SelectNative(selectedNative);
            UpdateBlockerVisuals();
        }

        void UpdateBlockerVisuals()
        {
            var changes = packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>();
            foreach (var hit in blockerHits)
            {
                if (hit.outline == null) continue;
                var change = changes.FirstOrDefault(item => item.enabled && item.sourceHash == hit.source.sourceHash &&
                    item.sceneIndex == hit.source.sceneIndex && item.transform == hit.source.info.transform);
                var disabled = change != null && ((change.objectState == "disabled" || change.objectState == "removed") ||
                    (change.colliderOverrides ?? Array.Empty<NativeColliderOverride>()).Any(part => part.pathId == hit.component.pathId && !part.enabled));
                var color = disabled ? new Color(.55f, .55f, .55f, blockerOutlineOpacity) : hit.component.isTrigger ?
                    new Color(.3f,.65f,1f,blockerOutlineOpacity) : hit.category == "Invisible solid" ?
                    new Color(1f,.38f,.26f,blockerOutlineOpacity) : new Color(1f,.77f,.3f,blockerOutlineOpacity);
                foreach (var line in hit.outline.GetComponentsInChildren<LineRenderer>())
                    line.startColor = line.endColor = color;
            }
        }

        void ChangeWorldState(string opening = null, string lockState = null, bool restore = false, bool? enabled = null, string requiredKeyId = null)
        {
            if (selectedNative?.door == null) return;
            var source = selectedNative;
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (restore)
            {
                if (change == null) return;
                changes.Remove(change);
                pendingWorldChanges.Remove(NativeSourceKey(source));
                pendingWorldRemovals.Add(NativeSourceKey(source));
                QueueEvent("world-remove", NativeSourceKey(source));
            }
            else
            {
                if (change == null)
                {
                    change = new WorldModificationMirror { id = Guid.NewGuid().ToString("N"), sourceHash = source.sourceHash,
                        sourceFile = source.sourceFile, sceneIndex = source.sceneIndex, transform = source.info.transform,
                        interactiveId = source.door.id, opening = "", lockState = "", alias = source.info.name, enabled = true };
                    changes.Add(change);
                }
                if (opening != null) change.opening = opening;
                if (lockState != null) change.lockState = lockState;
                if (requiredKeyId != null) change.requiredKeyId = requiredKeyId;
                if (enabled.HasValue) change.enabled = enabled.Value;
                if (change.lockState != "locked") change.requiredKeyId = "";
                // A door that starts locked starts closed.
                if (change.lockState == "locked" && change.opening == "open") change.opening = "closed";
                if (string.IsNullOrEmpty(change.opening) && string.IsNullOrEmpty(change.lockState))
                {
                    changes.Remove(change);
                    pendingWorldChanges.Remove(NativeSourceKey(source));
                    pendingWorldRemovals.Add(NativeSourceKey(source));
                    QueueEvent("world-remove", NativeSourceKey(source));
                    packMirror.worldModifications = changes.ToArray(); packMirror.dirty = true;
                    ApplyWorldPreviews(true);
                    return;
                }
                pendingWorldRemovals.Remove(NativeSourceKey(source));
                pendingWorldChanges[NativeSourceKey(source)] = change;
                QueueEvent("world-change", NativeSourceKey(source), "", JsonUtility.ToJson(change));
            }
            packMirror.worldModifications = changes.ToArray();
            packMirror.dirty = true;
            ApplyWorldPreviews(true);
        }

        bool CanChangeNativeVisibility(NativeObjectRuntime source) =>
            source?.transform != null && source.door == null &&
            (source.renderers.Count > 0 || IsMovableAssembly(source));

        void ChangeStaticWorldState(string state)
        {
            var source = selectedNative;
            if (source == null || source.door != null || (state != "original" && !CanChangeNativeVisibility(source))) return;
            var changes = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            var change = changes.FirstOrDefault(item => item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (state == "original")
            {
                if (change == null) return;
                changes.Remove(change);
                pendingWorldChanges.Remove(NativeSourceKey(source));
                pendingWorldRemovals.Add(NativeSourceKey(source));
                QueueEvent("world-remove", NativeSourceKey(source));
            }
            else
            {
                if (change == null)
                {
                    change = new WorldModificationMirror { id = Guid.NewGuid().ToString("N"), sourceHash = source.sourceHash,
                        sourceFile = source.sourceFile, sceneIndex = source.sceneIndex, transform = source.info.transform,
                        interactiveId = "", opening = "", lockState = "", alias = source.info.name, enabled = true };
                    changes.Add(change);
                }
                change.objectState = state;
                // A selected prefab can have no renderer on its root. Apply to the
                // verified assembly, not just the shell mesh or arbitrary parent groups.
                change.scope = IsMovableAssembly(source) ? "children" : "selected";
                change.enabled = true;
                pendingWorldRemovals.Remove(NativeSourceKey(source));
                pendingWorldChanges[NativeSourceKey(source)] = change;
                QueueEvent("world-change", NativeSourceKey(source), "", JsonUtility.ToJson(change));
            }
            packMirror.worldModifications = changes.ToArray();
            packMirror.dirty = true;
            ApplyWorldPreviews(true);
        }

        void SetWorldModificationEnabled(WorldModificationMirror change, bool enabled)
        {
            if (change == null) return;
            change.enabled = enabled;
            var key = change.sourceHash + ":" + change.sceneIndex + ":" + change.transform;
            pendingWorldRemovals.Remove(key);
            pendingWorldChanges[key] = change;
            packMirror.dirty = true;
            QueueEvent("world-change", key, "", JsonUtility.ToJson(change));
            ApplyWorldPreviews(true);
        }

        static string WorldModificationKey(WorldModificationMirror change) =>
            change.sourceHash + ":" + change.sceneIndex + ":" + change.transform;

        static string WorldModificationLabel(WorldModificationMirror change) =>
            !string.IsNullOrEmpty(change.alias) ? change.alias :
            !string.IsNullOrEmpty(change.interactiveId) ? change.interactiveId : "Object " + change.transform;

        void RestoreWorldModification(WorldModificationMirror change)
        {
            var changes = packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>();
            if (change == null || !changes.Contains(change)) return;
            var key = WorldModificationKey(change);
            packMirror.worldModifications = changes.Where(item => WorldModificationKey(item) != key).ToArray();
            pendingWorldChanges.Remove(key);
            pendingWorldRemovals.Add(key);
            var source = ResolveWorldTarget(change);
            if (source != null) doorPreview.Remove(source.key);
            confirmRestoreAllWorld = false;
            packMirror.dirty = true;
            QueueEvent("world-remove", key);
            ApplyWorldPreviews(true);
        }

        void RestoreAllWorldStates()
        {
            foreach (var change in packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>())
            {
                var key = change.sourceHash + ":" + change.sceneIndex + ":" + change.transform;
                pendingWorldChanges.Remove(key);
                pendingWorldRemovals.Add(key);
            }
            packMirror.worldModifications = Array.Empty<WorldModificationMirror>();
            packMirror.dirty = true;
            confirmRestoreAllWorld = false;
            ApplyWorldPreviews(true);
            QueueEvent("world-restore-all");
        }

        Bounds? NativeSelectionBounds()
        {
            if (selectedNative == null || selectedNativeRenderers.Length == 0) return null;
            var bounds = selectedNativeRenderers[0].bounds;
            foreach (var renderer in selectedNativeRenderers.Skip(1)) bounds.Encapsulate(renderer.bounds);
            return bounds;
        }

        void FocusNativeSelection()
        {
            if (selectedNative == null || view == null) return;
            var bounds = selectedNativeRenderers.Length > 0 ? selectedNativeRenderers[0].bounds :
                selectedBlocker != null && selectedBlocker.source == selectedNative ? selectedBlocker.bounds :
                new Bounds(selectedNative.transform != null ? selectedNative.transform.position : selectedNative.worldPosition, Vector3.one);
            foreach (var renderer in selectedNativeRenderers.Skip(1)) bounds.Encapsulate(renderer.bounds);
            var distance = Mathf.Max(3f, bounds.extents.magnitude * 2.5f);
            view.transform.position = bounds.center - view.transform.forward * distance;
            view.transform.LookAt(bounds.center);
            pitch = view.transform.eulerAngles.x > 180f ? view.transform.eulerAngles.x - 360f : view.transform.eulerAngles.x;
            yaw = view.transform.eulerAngles.y;
        }

        GUIStyle inspectorChoiceStyle, inspectorChoiceSelectedStyle, inspectorChoiceBadgeStyle;
        GUIStyle inspectorCardStyle, inspectorCardTitleStyle, inspectorToggleTextStyle, inspectorTabStyle, inspectorTabActiveStyle;
        Texture2D inspectorOffTrack;

        void EnsureInspectorTheme()
        {
            if (inspectorCardStyle != null) return;
            inspectorCardStyle = new GUIStyle(hierarchyCardStyle)
            {
                margin = new RectOffset(0, 0, 0, 9), padding = new RectOffset(10, 10, 8, 8)
            };
            inspectorCardTitleStyle = new GUIStyle(editorBrandStyle) { wordWrap = true, clipping = TextClipping.Clip };
            inspectorToggleTextStyle = new GUIStyle(editorLabelStyle)
            {
                alignment = TextAnchor.MiddleRight, fontSize = 10, fontStyle = FontStyle.Bold
            };
            inspectorTabStyle = new GUIStyle(editorButtonStyle) { alignment = TextAnchor.MiddleCenter };
            inspectorTabActiveStyle = new GUIStyle(editorSelectedStyle) { alignment = TextAnchor.MiddleCenter };
            inspectorOffTrack = ColorTexture(new Color32(70, 80, 73, 255));
        }

        void BeginInspectorCard(string title = null)
        {
            EnsureInspectorTheme();
            GUILayout.BeginVertical(inspectorCardStyle);
            if (!string.IsNullOrEmpty(title)) { GUILayout.Label(title, inspectorCardTitleStyle); GUILayout.Space(3); }
        }

        Vector2 BeginInspectorScroll(Vector2 position) => GUILayout.BeginScrollView(
            new Vector2(0, position.y), false, false, GUIStyle.none, GUI.skin.verticalScrollbar, GUILayout.ExpandHeight(true));

        bool InspectorToggle(string label, bool on)
        {
            EnsureInspectorTheme();
            EnsureInspectorChoices();
            var bounds = GUILayoutUtility.GetRect(GUIContent.none, GUIStyle.none, GUILayout.Height(32), GUILayout.ExpandWidth(true));
            var enabled = GUI.enabled;
            if (Event.current.type == EventType.Repaint)
                GUI.DrawTexture(bounds, on && enabled ? editorSaveTexture : editorRuleTexture);
            var body = new Rect(bounds.x + 1, bounds.y + 1, bounds.width - 2, bounds.height - 2);
            var clicked = GUI.Button(body, new GUIContent(label, label + (on ? ": On" : ": Off")),
                on ? inspectorChoiceSelectedStyle : inspectorChoiceStyle);
            if (Event.current.type == EventType.Repaint)
            {
                var track = new Rect(bounds.xMax - 43, bounds.y + 8, 34, 16);
                GUI.DrawTexture(track, on && enabled ? editorFieldTexture : inspectorOffTrack);
                GUI.DrawTexture(new Rect(track.x + (on ? 18 : 2), track.y + 2, 14, 12),
                    on && enabled ? editorSaveTexture : editorRuleTexture);
                inspectorToggleTextStyle.normal.textColor = on && enabled ? EditorGreen : EditorMuted;
                GUI.Label(new Rect(bounds.xMax - 83, bounds.y, 34, bounds.height), on ? "ON" : "OFF", inspectorToggleTextStyle);
            }
            return clicked ? !on : on;
        }

        bool InspectorAction(string label) => InspectorChoiceButton(label, false);


        void EnsureInspectorChoices()
        {
            if (inspectorChoiceStyle == null)
            {
                inspectorChoiceStyle = new GUIStyle(GUIStyle.none)
                {
                    fontSize = 12, alignment = TextAnchor.MiddleLeft, clipping = TextClipping.Clip,
                    padding = new RectOffset(10, 10, 0, 0),
                };
                inspectorChoiceStyle.normal.background = ColorTexture(new Color32(39, 51, 44, 255));
                inspectorChoiceStyle.normal.textColor = EditorInk;
                inspectorChoiceStyle.hover.background = ColorTexture(new Color32(49, 65, 55, 255));
                inspectorChoiceStyle.hover.textColor = EditorInk;
                inspectorChoiceStyle.active.background = hierarchyActiveTexture;
                inspectorChoiceStyle.active.textColor = EditorGreen;
                inspectorChoiceStyle.focused.background = inspectorChoiceStyle.hover.background;
                inspectorChoiceStyle.focused.textColor = EditorInk;
                inspectorChoiceSelectedStyle = new GUIStyle(inspectorChoiceStyle) { fontStyle = FontStyle.Bold, padding = new RectOffset(10, 82, 0, 0) };
                inspectorChoiceSelectedStyle.normal.background = hierarchyActiveTexture;
                inspectorChoiceSelectedStyle.normal.textColor = EditorGreen;
                inspectorChoiceSelectedStyle.hover.background = ColorTexture(new Color32(68, 86, 62, 255));
                inspectorChoiceSelectedStyle.hover.textColor = EditorGreen;
                inspectorChoiceSelectedStyle.focused.background = inspectorChoiceSelectedStyle.hover.background;
                inspectorChoiceSelectedStyle.focused.textColor = EditorGreen;
                inspectorChoiceBadgeStyle = new GUIStyle(editorLabelStyle)
                {
                    fontSize = 10, fontStyle = FontStyle.Bold, alignment = TextAnchor.MiddleRight,
                };
                inspectorChoiceBadgeStyle.normal.textColor = EditorGreen;
            }

        }

        bool InspectorChoiceButton(string label, bool selected)
        {
            EnsureInspectorChoices();
            var rect = GUILayoutUtility.GetRect(GUIContent.none, GUIStyle.none, GUILayout.Height(31), GUILayout.ExpandWidth(true));
            var outline = GUI.enabled && selected ? editorSaveTexture : editorRuleTexture;
            if (Event.current.type == EventType.Repaint) GUI.DrawTexture(rect, outline);
            var inset = new Rect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2);
            var clicked = GUI.Button(inset, new GUIContent(label, label + (selected ? " (Selected)" : "")), selected ? inspectorChoiceSelectedStyle : inspectorChoiceStyle);
            if (selected)
                GUI.Label(new Rect(rect.xMax - 79, rect.y, 68, rect.height), "Selected", inspectorChoiceBadgeStyle);
            return clicked && !selected;
        }

        bool containerInspectorPool;
        string itemBrowserContainerId = "";
        bool itemBrowserAddedContainer;

        bool HasEditableContainerPool(ContainerSettingsMirror settings) => HasContainerSettings(settings) &&
            (settings.mode == "hybrid" || settings.mode == "custom");

        WorldModificationMirror FindNativeContainerChange(NativeObjectRuntime source) => source == null ? null :
            (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item =>
                item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex &&
                item.transform == source.info.transform && HasContainerSettings(item.container));

        ContainerSettingsMirror FindContainerPool(string id, bool added, out Action commit)
        {
            commit = null;
            if (added)
            {
                if (!addedObjects.TryGetValue(id, out var runtime)) return null;
                commit = () => UpdateAddedEnvironment(runtime.data);
                return runtime.data.container;
            }
            if (!nativeObjects.TryGetValue(id, out var source)) return null;
            var settings = FindNativeContainerChange(source)?.container;
            if (settings != null) commit = () => ChangeNativeContainerSettings(source, settings);
            return settings;
        }

        void SetContainerLootMode(ContainerSettingsMirror settings, string mode, Action commit)
        {
            if (settings == null || (mode != "vanilla" && mode != "hybrid" && mode != "custom")) return;
            settings.mode = mode;
            containerInspectorPool = false;
            commit();
        }

        bool DrawContainerTabsAndPool(string id, ContainerSettingsMirror settings, bool added)
        {
            if (!HasEditableContainerPool(settings)) { containerInspectorPool = false; return false; }
            GUILayout.BeginHorizontal();
            if (InspectorTabButton("Properties", !containerInspectorPool)) SetContainerInspectorTab(false);
            if (InspectorTabButton("Loot Pool", containerInspectorPool)) SetContainerInspectorTab(true);
            GUILayout.EndHorizontal();
            GUILayout.Space(7);
            if (!containerInspectorPool) return false;
            inspectorScroll = BeginInspectorScroll(inspectorScroll);
            DrawContainerLootPool(id, added, settings);
            GUILayout.EndScrollView();
            return true;
        }

        void SetContainerInspectorTab(bool pool)
        {
            if (containerInspectorPool == pool) return;
            containerInspectorPool = pool;
            inspectorScroll = Vector2.zero;
            if (Event.current != null) GUI.FocusControl(null);
        }

        int AddContainerPoolItems(string id, bool added, IEnumerable<string> itemIds)
        {
            var settings = FindContainerPool(id, added, out var commit);
            if (!HasEditableContainerPool(settings) || commit == null) return 0;
            var items = (settings.items ?? Array.Empty<ContainerLootEntryMirror>()).ToList();
            var count = items.Count;
            var seen = new HashSet<string>(items.Select(item => item.sourceId), StringComparer.Ordinal);
            foreach (var sourceId in itemIds)
            {
                if (items.Count >= 100) break;
                if (!lootCatalogById.TryGetValue(sourceId, out var candidate) || candidate.internalTemplate || !seen.Add(sourceId)) continue;
                items.Add(new ContainerLootEntryMirror { sourceId = sourceId, weight = 1, minQuantity = 1, maxQuantity = 1, enabled = true });
            }
            if (items.Count != count) { settings.items = items.ToArray(); commit(); }
            return items.Count - count;
        }

        void DrawContainerLootPool(string id, bool added, ContainerSettingsMirror settings)
        {
            var current = FindContainerPool(id, added, out var commit);
            if (current == null || commit == null) return;
            var items = current.items ?? Array.Empty<ContainerLootEntryMirror>();
            var owner = (added ? "added:" : "native:") + id;
            BeginInspectorCard("Loot pool");
            GUILayout.Label(settings.mode == "hybrid" ? "Custom items are added to native loot." : "Only items in this pool can appear inside the container.", mutedStyle);
            GUILayout.Label(items.Length + " / 100 items", editorLabelStyle);
            GUILayout.BeginHorizontal();
            var enabled = GUI.enabled;
            GUI.enabled = enabled && items.Length < 100;
            if (GUILayout.Button("+ Add Single", editorSaveStyle, GUILayout.ExpandWidth(true))) OpenContainerItemBrowser(id, added, false);
            if (ToolButton("+ Add Multiple", false, GUILayout.ExpandWidth(true))) OpenContainerItemBrowser(id, added, true);
            GUI.enabled = enabled;
            GUILayout.EndHorizontal();
            EndHierarchyCard();
            if (items.Length == 0) GUILayout.Label("No custom items yet. Add one or choose several.", mutedStyle);
            var totalWeight = items.Where(item => item.enabled && item.weight > 0).Sum(item => (double)item.weight);
            foreach (var item in items)
            {
                BeginInspectorCard();
                lootCatalogById.TryGetValue(item.sourceId ?? "", out var catalogItem);
                GUILayout.BeginHorizontal();
                var icon = GUILayoutUtility.GetRect(40, 40, GUILayout.Width(40), GUILayout.Height(40));
                if (Event.current.type == EventType.Repaint)
                {
                    GUI.DrawTexture(icon, editorFieldTexture);
                    if (!string.IsNullOrEmpty(item.sourceId) && catalogIcons.TryGetValue(item.sourceId, out var texture))
                        GUI.DrawTexture(new Rect(icon.x + 3, icon.y + 3, 34, 34), texture, ScaleMode.ScaleToFit, true);
                    else if (!string.IsNullOrEmpty(item.sourceId) && icon.yMax >= inspectorScroll.y - 40 && icon.y <= inspectorScroll.y + inspectorRect.height)
                        RequestItemIconIds(new[] { item.sourceId });
                }
                GUILayout.Label(catalogItem?.name ?? item.sourceId, inspectorCardTitleStyle, GUILayout.ExpandWidth(true));
                if (GUILayout.Button(new GUIContent("x", "Remove item from this loot pool"), hierarchyDeleteStyle, GUILayout.Width(27)))
                { current.items = items.Where(entry => entry != item).ToArray(); commit(); }
                GUILayout.EndHorizontal();
                var itemEnabled = InspectorToggle("Eligible to spawn", item.enabled);
                if (itemEnabled != item.enabled) { item.enabled = itemEnabled; commit(); }
                var prefix = "container-item-" + owner + "-" + item.sourceId;
                GUILayout.Label("Weight  /  Min qty  /  Max qty", mutedStyle);
                GUILayout.BeginHorizontal();
                DrawContainerPoolField(prefix + "-w", item.weight.ToString("0.###", CultureInfo.InvariantCulture), 62);
                DrawContainerPoolField(prefix + "-min", item.minQuantity.ToString(), 48);
                DrawContainerPoolField(prefix + "-max", item.maxQuantity.ToString(), 48);
                if (ToolButton("Apply", false, GUILayout.Width(55))) TryApplyContainerItem(item, prefix, commit);
                GUILayout.EndHorizontal();
                GUILayout.Label((totalWeight > 0 && item.enabled ? item.weight / totalWeight * 100d : 0d).ToString("0.#") + "% of custom pool weight", editorLabelStyle);
                EndHierarchyCard();
            }
            BeginInspectorCard("Custom loot rolls");
            GUILayout.Label("Activation chance: " + current.activationChance.ToString("0") + "%", mutedStyle);
            var chance = Mathf.Round(GUILayout.HorizontalSlider(current.activationChance, 0, 100));
            if (Mathf.Abs(chance - current.activationChance) >= .5f) { current.activationChance = chance; commit(); }
            GUILayout.Label("Selections per container / min and max (0-20)", mutedStyle);
            GUILayout.BeginHorizontal();
            var minKey = "container-min-" + owner; var maxKey = "container-max-" + owner;
            DrawContainerPoolField(minKey, current.minSelections.ToString(), 55);
            DrawContainerPoolField(maxKey, current.maxSelections.ToString(), 55);
            if (ToolButton("Apply count", false, GUILayout.Width(95)) && int.TryParse(fieldDrafts[minKey], out var min) &&
                int.TryParse(fieldDrafts[maxKey], out var max) && min >= 0 && max >= min && max <= 20)
            { current.minSelections = min; current.maxSelections = max; commit(); fieldDrafts.Remove(minKey); fieldDrafts.Remove(maxKey); }
            GUILayout.EndHorizontal();
            GUILayout.Label("Weights are relative. Item fit is checked in raid.", mutedStyle);
            EndHierarchyCard();
        }

        void DrawContainerPoolField(string key, string fallback, int width)
        {
            GUI.SetNextControlName("field-" + key);
            fieldDrafts[key] = GUILayout.TextField(fieldDrafts.TryGetValue(key, out var text) ? text : fallback, fieldStyle, GUILayout.Width(width));
        }

        bool TryApplyContainerItem(ContainerLootEntryMirror item, string prefix, Action commit)
        {
            if (!float.TryParse(fieldDrafts[prefix + "-w"], NumberStyles.Float, CultureInfo.InvariantCulture, out var weight) ||
                !(weight >= 0 && weight <= 1000000) || !int.TryParse(fieldDrafts[prefix + "-min"], out var min) ||
                !int.TryParse(fieldDrafts[prefix + "-max"], out var max) || min < 1 || max < min || max > 10000) return false;
            item.weight = weight; item.minQuantity = min; item.maxQuantity = max; commit();
            fieldDrafts.Remove(prefix + "-w"); fieldDrafts.Remove(prefix + "-min"); fieldDrafts.Remove(prefix + "-max");
            return true;
        }

        Reply TestContainerPool(Command command)
        {
            var added = !string.IsNullOrEmpty(selectedAddedId);
            var id = added ? selectedAddedId : selectedNative?.key ?? "";
            var settings = FindContainerPool(id, added, out var commit);
            if (settings == null || commit == null) throw new InvalidOperationException("No editable container selected.");
            switch (command.kind)
            {
                case "mode": SetContainerLootMode(settings, command.name, commit); break;
                case "pool": if (HasEditableContainerPool(settings)) SetContainerInspectorTab(true); break;
                case "browse": if (HasEditableContainerPool(settings)) OpenContainerItemBrowser(id, added, true); break;
                case "choose":
                    if (!itemBrowserOpen || itemBrowserContainerId != id) throw new InvalidOperationException("No matching catalog open.");
                    ConfirmItemBrowserSelection((command.payload ?? "").Split(',')); break;
                case "weight":
                    var item = (settings.items ?? Array.Empty<ContainerLootEntryMirror>()).First(entry => entry.sourceId == command.name);
                    var field = "container-item-" + (added ? "added:" : "native:") + id + "-" + item.sourceId;
                    fieldDrafts[field + "-w"] = command.payload;
                    fieldDrafts[field + "-min"] = "1";
                    fieldDrafts[field + "-max"] = "3";
                    if (!TryApplyContainerItem(item, field, commit)) throw new InvalidDataException("Invalid item weight.");
                    break;
                case "read": break;
                default: throw new InvalidDataException("Unknown container pool test action.");
            }
            return new Reply { ok = true, message = JsonUtility.ToJson(settings), state = settings.mode,
                pauseOpen = itemBrowserOpen, sceneScanActive = containerInspectorPool };
        }

        void DrawContainerSettings(ContainerSettingsMirror settings, Action commit, bool includeLock = true)
        {
            if (settings == null) return;
            settings.items ??= Array.Empty<ContainerLootEntryMirror>();
            BeginInspectorCard("Loot generation");
            foreach (var mode in new[] { "vanilla", "hybrid", "custom" })
                if (InspectorChoiceButton(mode == "vanilla" ? "Vanilla / original loot" : mode == "hybrid" ?
                    "Hybrid / original + custom" : "Custom / authored pool only", settings.mode == mode))
                { SetContainerLootMode(settings, mode, commit); }
            EndHierarchyCard();
            if (!includeLock) return;
            BeginInspectorCard("Initial lock state");
            foreach (var state in new[] { "original", "unlocked", "locked" })
                if (InspectorChoiceButton(state == "original" ? "Original" : state == "unlocked" ? "Unlocked" : "Locked", settings.lockState == state))
                { settings.lockState = state; if (state != "locked") settings.requiredKeyId = ""; commit(); }
            if (settings.lockState == "locked")
            {
                GUILayout.Label("Required key: " + (string.IsNullOrEmpty(settings.requiredKeyId) ? "not assigned" :
                    (viewerCatalog.items?.FirstOrDefault(item => item.id == settings.requiredKeyId)?.name ?? settings.requiredKeyId)), mutedStyle);
                if (!string.IsNullOrEmpty(settings.requiredKeyId) && ToolButton("Clear required key"))
                { settings.requiredKeyId = ""; commit(); }
                GUI.SetNextControlName("field-container-key-search");
                containerKeySearch = GUILayout.TextField(containerKeySearch, fieldStyle);
                if (containerKeySearch.Trim().Length >= 2)
                    foreach (var key in (viewerCatalog.items ?? Array.Empty<CatalogEntry>())
                        .Where(item => !item.internalTemplate && item.keyType == "mechanical" &&
                            (item.name.IndexOf(containerKeySearch, StringComparison.OrdinalIgnoreCase) >= 0 ||
                             item.id.IndexOf(containerKeySearch, StringComparison.OrdinalIgnoreCase) >= 0)).Take(12))
                        if (ToolButton(key.name))
                        { settings.requiredKeyId = key.id; commit(); containerKeySearch = ""; }
                GUILayout.Label("Containers open only with mechanical keys. Cloned containers are editor previews until in-raid spawning exists.", mutedStyle);
            }
            EndHierarchyCard();
        }

        void DrawNativeVisibility(NativeObjectRuntime source)
        {
            if (!CanChangeNativeVisibility(source)) return;
            var change = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item =>
                item.enabled && item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            GUILayout.Space(6);
            BeginInspectorCard("Visibility");
            GUILayout.Label(IsMovableAssembly(source) ? "Whole object" : "Selected mesh", mutedStyle);
            if (InspectorChoiceButton("Remove", change?.objectState == "removed")) ChangeStaticWorldState("removed");
            if (InspectorChoiceButton("Disable", change?.objectState == "disabled")) ChangeStaticWorldState("disabled");
            if (InspectorChoiceButton("Enable", change?.objectState == "enabled")) ChangeStaticWorldState("enabled");
            EndHierarchyCard();
        }

        string inspectorDetailsKey = "";
        bool inspectorDetailsOpen;

        void DrawInspectorSelection(string type, string name, string detail = null, string action = null, Action onAction = null, bool scan = false)
        {
            BeginInspectorCard();
            if (scan)
            {
                var strip = GUILayoutUtility.GetRect(1f, 2f, GUILayout.ExpandWidth(true));
                if (Event.current.type == EventType.Repaint) GUI.DrawTexture(strip, editorDirtyTexture);
            }
            GUILayout.Label(scan ? type + "  /  SCENE SCAN" : type, editorSectionStyle);
            GUILayout.Label(new GUIContent(string.IsNullOrWhiteSpace(name) ? type : name, name ?? ""), inspectorCardTitleStyle, GUILayout.ExpandWidth(true));
            if (!string.IsNullOrEmpty(detail)) GUILayout.Label(detail, mutedStyle);
            if (onAction != null && InspectorAction(action)) onAction();
            EndHierarchyCard();
            GUILayout.Space(6);
        }

        bool ShowInspectorDetails(string key)
        {
            if (inspectorDetailsKey != key) { inspectorDetailsKey = key; inspectorDetailsOpen = false; }
            BeginInspectorCard();
            if (InspectorAction(inspectorDetailsOpen ? "Hide technical details" : "Show technical details"))
                inspectorDetailsOpen = !inspectorDetailsOpen;
            EndHierarchyCard();
            return inspectorDetailsOpen;
        }

        void DrawNativeInspector()
        {
            if (clearNativeInspectorFocus && Event.current.type == EventType.Repaint)
            {
                clearNativeInspectorFocus = false;
                GUIUtility.keyboardControl = 0;
            }
            if (!string.IsNullOrEmpty(selectedAddedId) && addedObjects.TryGetValue(selectedAddedId, out var added))
            { DrawAddedEnvironmentInspector(added); return; }
            if (selectedNative == null)
            {
                GUILayout.Label(sceneScanActive ? "Scan Scene is active. Click an outlined object to select it." :
                    "Click a native object in the viewport to inspect it.", mutedStyle);
                return;
            }
            var source = selectedNative;
            DrawInspectorSelection(source.door != null ? "NATIVE DOOR" :
                LootContainerComponent(source) != null || FindLootContainerForVisual(source) != null ? "NATIVE CONTAINER" :
                "SCENE OBJECT", source.info.name, scan: sceneScanActive);
            var components = source.info.components ?? Array.Empty<NativeComponentInfo>();
            var exactDrawer = LootContainerComponent(source) != null;
            var lootContainer = exactDrawer ? source : FindLootContainerForVisual(source);
            var cabinet = ContainerVisualRoot(lootContainer);
            var cabinetSummary = !exactDrawer && cabinet != null && cabinetDrawersByRoot.ContainsKey(cabinet.key);
            var containerChange = cabinetSummary ? null : FindNativeContainerChange(lootContainer);
            if (DrawContainerTabsAndPool(lootContainer?.key ?? "", containerChange?.container, false)) return;
            inspectorScroll = BeginInspectorScroll(inspectorScroll);
            if (cabinetSummary && cabinetDrawersByRoot.TryGetValue(cabinet.key, out var nativeDrawers))
            {
                BeginInspectorCard("Native filing cabinet");
                GUILayout.Label("Clone moves all " + nativeDrawers.Length + " drawers together. Select a drawer below to edit that drawer's original loot or security.", mutedStyle);
                if (ToolButton("Clone full filing cabinet")) CloneLootContainer(lootContainer);
                EndHierarchyCard();
                lootContainer = null; // Never edit a representative drawer from the cabinet root.
            }
            if (lootContainer != null)
            {
                if (ContainerVisualRoot(lootContainer) != null && ToolButton(cabinet != null && cabinetDrawersByRoot.ContainsKey(cabinet.key) ? "Clone full filing cabinet" : "Clone as loot container")) CloneLootContainer(lootContainer);
                if (containerChange == null)
                {
                    if (ToolButton("Configure this native container"))
                        ChangeNativeContainerSettings(lootContainer, NewContainerSettings(lootContainer));
                }
                else
                {
                    DrawContainerSettings(containerChange.container,
                        () => ChangeNativeContainerSettings(lootContainer, containerChange.container), includeLock: false);
                    if (ToolButton("Restore original loot settings")) RestoreNativeContainerSettings(lootContainer);
                }
                DrawContainerSecurity(lootContainer);
                GUILayout.Space(8);
            }
            if (selectedBlocker != null && selectedBlocker.source == source)
            {
                var hit = selectedBlocker;
                BeginInspectorCard("Native collider");
                GUILayout.Label(hit.category.ToUpperInvariant(), editorSectionStyle);
                GUILayout.Label(hit.component.type + "  /  PathID " + hit.component.pathId, mutedStyle);
                GUILayout.Label("Source enabled: " + hit.component.enabled + "  /  Trigger: " + hit.component.isTrigger +
                    "  /  Layer: " + hit.component.layer, mutedStyle);
                GUILayout.Label("Center: " + hit.bounds.center.ToString("F2") + "  /  Size: " + hit.bounds.size.ToString("F2") +
                    (hit.component.approximateBounds ? "  /  mesh bounds approximation" : ""), mutedStyle);
                GUILayout.Label("Verified source component; standalone collider geometry is not reconstructed. In-raid effects are pending verification.", mutedStyle);
                GUILayout.BeginHorizontal();
                if (ToolButton("Focus collider")) FocusNativeSelection();
                if (ToolButton("Copy diagnostic")) GUIUtility.systemCopyBuffer = currentMapId + " / " +
                    source.sceneName + " / " + source.sourceHash + ":" + source.sceneIndex + ":" + source.info.transform +
                    " / " + hit.component.type + " PathID " + hit.component.pathId + " / " + hit.category;
                if (ToolButton(hit.outline != null && hit.outline.activeSelf ? "Hide box" : "Show box") && hit.outline != null)
                    hit.outline.SetActive(!hit.outline.activeSelf);
                GUILayout.EndHorizontal();
                if (nativeObjects.TryGetValue(NativeKey(source.sceneIndex, source.info.parent), out var colliderParent) &&
                    ToolButton("Inspect parent: " + colliderParent.info.name)) { selectedBlocker = null; SelectNative(colliderParent); }
                if (!hit.component.isTrigger)
                {
                    GUILayout.BeginHorizontal();
                    if (ToolButton("Disable collider")) ChangeColliderState(false);
                    if (ToolButton("Enable collider")) ChangeColliderState(true);
                    GUILayout.EndHorizontal();
                }
                else GUILayout.Label("Gameplay trigger: edits disabled until its role is verified.", mutedStyle);
                EndHierarchyCard();
            }
            var door = source.door;
            if (door != null)
            {
                var change = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item => item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
                var savedOpening = change?.enabled == true ? change.opening ?? "" : "";
                var nativeKeyName = string.IsNullOrEmpty(door.keyId) ? "none" : KeyName(door.keyId);
                var lockOverride = change?.enabled == true ? change.lockState ?? "" : "";
                var startsLocked = lockOverride == "locked" || (lockOverride == "" && door.state == 1);
                if (door.operatable)
                {
                    BeginInspectorCard("Initial door state");
                    GUILayout.Label("Applied when the raid starts.", mutedStyle);
                    var controlsEnabled = GUI.enabled;
                    if (InspectorChoiceButton("Vanilla (" + (door.state == 4 ? "open" : "closed") + ")", savedOpening == "") && savedOpening != "") ChangeWorldState(opening: "");
                    GUI.enabled = controlsEnabled && !startsLocked;
                    if (InspectorChoiceButton("Open", savedOpening == "open")) ChangeWorldState(opening: "open");
                    GUI.enabled = controlsEnabled;
                    if (InspectorChoiceButton("Closed", savedOpening == "closed")) ChangeWorldState(opening: "closed");
                    if (startsLocked) GUILayout.Label("A locked door starts closed. Unlock it to start it open.", mutedStyle);
                    EndHierarchyCard();
                }
                if (door.operatable)
                {
                    BeginInspectorCard("Initial lock state");
                    var controlsEnabled = GUI.enabled;
                    var effectiveKey = lockOverride == "locked" && !string.IsNullOrEmpty(change.requiredKeyId) ? change.requiredKeyId : door.keyId;
                    if (InspectorChoiceButton("Original (" + (door.state == 1 ? "locked" : "unlocked") + ")", lockOverride == "") && change != null && lockOverride != "")
                        ChangeWorldState(lockState: "");
                    if (InspectorChoiceButton("Unlocked", lockOverride == "unlocked")) ChangeWorldState(lockState: "unlocked");
                    GUI.enabled = controlsEnabled && !string.IsNullOrEmpty(effectiveKey);
                    if (InspectorChoiceButton(string.IsNullOrEmpty(effectiveKey) ? "Locked (choose a key)" : "Locked", lockOverride == "locked"))
                        ChangeWorldState(lockState: "locked", requiredKeyId: effectiveKey);
                    GUI.enabled = controlsEnabled;
                    GUILayout.Label("Required key: " + (lockOverride == "locked" ? KeyName(effectiveKey) : startsLocked ? nativeKeyName + " (native)" : "none - door opens freely"), mutedStyle);
                    GUILayout.Label(lockOverride == "locked" ? "Choose a different key to change it:" : "Choose a key to lock this door with it:", mutedStyle);
                    GUI.SetNextControlName("field-door-key-search");
                    doorKeySearch = GUILayout.TextField(doorKeySearch, fieldStyle);
                    if (doorKeySearch.Trim().Length >= 2)
                        foreach (var key in (viewerCatalog.items ?? Array.Empty<CatalogEntry>())
                            .Where(item => !item.internalTemplate && item.keyType == "mechanical" &&
                                (item.name.IndexOf(doorKeySearch, StringComparison.OrdinalIgnoreCase) >= 0 ||
                                 item.id.IndexOf(doorKeySearch, StringComparison.OrdinalIgnoreCase) >= 0)).Take(12))
                            if (InspectorChoiceButton(key.name, key.id == change?.requiredKeyId))
                            { ChangeWorldState(lockState: "locked", requiredKeyId: key.id); doorKeySearch = ""; }
                    GUILayout.Label("Native doors take mechanical keys; keycard readers use a different native type. Publish the pack and pick it on the map screen to apply these in a raid.", mutedStyle);
                    EndHierarchyCard();
                }
                else GUILayout.Label("This door is not player-operable in the native scene, so lock overrides are unavailable.", mutedStyle);
                if (!door.keepRotation && door.operatable && NativeAxis(door.axis) != Vector3.zero)
                {
                    doorPreview.TryGetValue(source.key, out var previewPose);
                    BeginInspectorCard("Hinge preview");
                    GUILayout.Label("Uses the native pivot. Preview only, not saved.", mutedStyle);
                    if (InspectorChoiceButton("Show initial state", string.IsNullOrEmpty(previewPose))) { doorPreview.Remove(source.key); ApplyWorldPreviews(true); }
                    if (InspectorChoiceButton("Preview open", previewPose == "open")) { doorPreview[source.key] = "open"; ApplyWorldPreviews(true); }
                    if (InspectorChoiceButton("Preview closed", previewPose == "closed")) { doorPreview[source.key] = "closed"; ApplyWorldPreviews(true); }
                    EndHierarchyCard();
                }
                else GUILayout.Label("Native opening transform cannot be reconstructed safely, so the editor cannot preview its pose.", mutedStyle);
                if (change != null && InspectorAction("Restore original door state")) ChangeWorldState(restore: true);
            }
            else
            {
                BeginInspectorCard("Transform and object state");
                NativeObjectRuntime interactiveParent = null;
                for (var ancestor = source.transform?.parent; ancestor != null; ancestor = ancestor.parent)
                    if (nativeByTransform.TryGetValue(ancestor, out var candidate) && candidate.door != null) { interactiveParent = candidate; break; }
                if (interactiveParent != null && ToolButton("Inspect interactive parent: " + interactiveParent.info.name)) SelectNative(interactiveParent);
                else if (components.Any(component => component.script == "BrokenDoor" || component.script == "DoorHandle"))
                    GUILayout.Label("Door-related component found; no verified opening data for this object.", mutedStyle);
                else GUILayout.Label("Class: static or unsupported native object", mutedStyle);
                if (interactiveParent != null) GUILayout.Label("Individual door part (Alt+click). A normal click selects the door itself.", mutedStyle);
                var ownRenderers = source.renderers.Count;
                var change = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item => item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
                if (change?.rotation != null || change?.position != null || change?.scale != null)
                    GUILayout.Label("This static transform is authored for the selected raid pack. Publication checks its native identity and associated colliders.", mutedStyle);
                GUILayout.Label("Own renderers: " + ownRenderers + "  /  Direct children: " + (source.transform?.childCount ?? 0), mutedStyle);
                if (!CanChangeNativeVisibility(source))
                    GUILayout.Label("No verified object visibility controls here. Select a renderable child or an indexed collider to edit it.", mutedStyle);
                if (change != null && ToolButton("Restore original state")) ChangeStaticWorldState("original");
                if (CanTransformNative(source))
                {
                    GUILayout.Label(IsMovableAssembly(source) ? "Whole object: the gizmo moves the attached parts together." :
                        "Move, rotate and scale this object with the gizmo.", mutedStyle);
                    GUILayout.Label("Original: " + source.originalLocalPosition.ToString("F2") + " / " +
                        source.originalLocalRotation.eulerAngles.ToString("F1") + " / " + source.originalLocalScale.ToString("F2"), mutedStyle);
                    DrawNativeVectorDraft(source, "Position", source.transform.localPosition);
                    DrawNativeVectorDraft(source, "Rotation", source.transform.localEulerAngles);
                    var uniform = IsContainerScaleRoot(source);
                    var attached = IsContainerPart(source);
                    if (!uniform && !attached) DrawNativeVectorDraft(source, "Scale", source.transform.localScale);
                    if (ToolButton(uniform || attached ? "Apply position / rotation" : "Apply local transform") &&
                        !ApplyNativeVectorDraft(source, uniform || attached))
                        AddDiagnostic("Enter finite X/Y/Z values; scales must not be zero.");
                    if (uniform) DrawUniformSize(source.transform, source.originalLocalScale, null);
                    else if (attached) GUILayout.Label("Select the whole container to resize it.", mutedStyle);
                }
                else GUILayout.Label("Transform locked: this is not a verified movable object boundary.", mutedStyle);
                DrawPanelHinge(source);
                GUILayout.Label("Only colliders verified as part of this object move with it. AI navigation is unchanged.", mutedStyle);
                EndHierarchyCard();
            }
            DrawNativeVisibility(source);
            var namedChange = (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item =>
                item.sourceHash == source.sourceHash && item.sceneIndex == source.sceneIndex && item.transform == source.info.transform);
            if (namedChange != null)
            {
                BeginInspectorCard("Pack modification");
                GUILayout.Label("Modification name", mutedStyle);
                var aliasKey = "world-alias-" + namedChange.id;
                var alias = fieldDrafts.TryGetValue(aliasKey, out var aliasDraft) ? aliasDraft : namedChange.alias;
                GUILayout.BeginHorizontal();
                GUI.SetNextControlName("field-" + aliasKey);
                fieldDrafts[aliasKey] = GUILayout.TextField(alias ?? "", fieldStyle);
                if (ToolButton("Rename", false, GUILayout.Width(68)) && !string.IsNullOrWhiteSpace(alias) && alias.Length <= 100)
                { namedChange.alias = alias.Trim(); SetWorldModificationEnabled(namedChange, namedChange.enabled); fieldDrafts.Remove(aliasKey); }
                GUILayout.EndHorizontal();
                EndHierarchyCard();
            }
            DrawAuthoredLightAttachmentControls(source);
            if (ShowInspectorDetails("native-" + source.key))
            {
                if (lootContainer != null)
                {
                    BeginInspectorCard("Native searchable container");
                    GUILayout.Label("Verified LootableContainer component PathID " + LootContainerComponent(lootContainer).pathId, mutedStyle);
                    GUILayout.Label("Native type: " + lootContainer.info.name + "  /  Interactive ID: " +
                        (LootContainerComponent(lootContainer).container?.id ?? "unavailable"), mutedStyle);
                    GUILayout.Label("Original loot: native SPT container distribution (preserved in Vanilla mode)", mutedStyle);
                    EndHierarchyCard();
                }
                if (door != null)
                {
                    BeginInspectorCard("Door details");
                    GUILayout.Label("Class: native hinged door", mutedStyle);
                    GUILayout.Label("In-raid interactive ID: " + door.id, mutedStyle);
                    GUILayout.Label("Original state: " + (door.state == 1 ? "Locked" : door.state == 4 ? "Open" : "Closed"), mutedStyle);
                    GUILayout.Label("Native angle: " + door.closeAngle.ToString("F1") + "° closed / " + door.openAngle.ToString("F1") + "° open", mutedStyle);
                    GUILayout.Label("Native lock: " + (door.state == 1 ? "locked" : "unlocked") + "  /  Native key: " + (string.IsNullOrEmpty(door.keyId) ? "none" : KeyName(door.keyId)), mutedStyle);
                    EndHierarchyCard();
                }
                BeginInspectorCard("Object details");
                GUILayout.Label("Map: " + currentMapName + "  /  Scene: " + source.sceneName, mutedStyle);
                GUILayout.Label("Build-scoped reference: " + source.sourceHash + ":" + source.sceneIndex + ":" + source.info.transform, mutedStyle);
                GUILayout.Label("GameObject PathID: " + source.info.gameObject, mutedStyle);
                GUILayout.Label("World position: " + (source.transform != null ? source.transform.position : source.worldPosition).ToString("F3"), mutedStyle);
                GUILayout.Label("Local position: " + (source.transform != null ? source.transform.localPosition : source.originalLocalPosition).ToString("F3"), mutedStyle);
                GUILayout.Label("World rotation: " + (source.transform != null ? source.transform.eulerAngles : source.worldRotation.eulerAngles).ToString("F2"), mutedStyle);
                GUILayout.Label("Original local rotation: " + source.originalLocalRotation.eulerAngles.ToString("F2"), mutedStyle);
                GUILayout.Label("Preview local rotation: " + (source.transform != null ? source.transform.localEulerAngles : source.originalLocalRotation.eulerAngles).ToString("F2"), mutedStyle);
                GUILayout.Label("Local scale: " + (source.transform != null ? source.transform.localScale : source.originalLocalScale).ToString("F3"), mutedStyle);
                GUILayout.Label("Visible renderers: " + selectedNativeRenderers.Length, mutedStyle);
                GUILayout.Label("Source components: " + string.Join(", ", components.Select(component => component.script ?? component.type).Distinct()), mutedStyle);
                GUILayout.Label("Source colliders: " + components.Count(component => component.type != null && component.type.EndsWith("Collider")), mutedStyle);
                EndHierarchyCard();
                BeginInspectorCard("Scene hierarchy");
                if (source.transform?.parent != null && nativeByTransform.TryGetValue(source.transform.parent, out var parent))
                    if (ToolButton("↑  Parent: " + parent.info.name)) SelectNative(parent);
                GUILayout.Label("CHILD OBJECTS", mutedStyle);
                for (var i = 0; i < Mathf.Min(source.transform?.childCount ?? 0, nativeChildLimit); i++)
                {
                    var child = source.transform.GetChild(i);
                    if (nativeByTransform.TryGetValue(child, out var childSource) && ToolButton("›  " + childSource.info.name)) SelectNative(childSource);
                }
                if ((source.transform?.childCount ?? 0) > nativeChildLimit && ToolButton("Show more children (" + source.transform.childCount + ")")) nativeChildLimit += 24;
                if (ToolButton("Focus selected object")) FocusNativeSelection();
                if (ToolButton("Copy object information"))
                    GUIUtility.systemCopyBuffer = currentMapId + " / " + source.sceneName + " / " + source.info.name + " / " + source.sourceHash + ":" + source.sceneIndex + ":" + source.info.transform + (source.door != null ? " / " + source.door.id : "");
                EndHierarchyCard();
            }
            GUILayout.EndScrollView();
        }

        void DrawAddedEnvironmentInspector(AddedObjectRuntime added)
        {
            var entry = added.data;
            DrawInspectorSelection(HasContainerSettings(entry.container) ? "ADDED CONTAINER" : "ADDED OBJECT", entry.name,
                HasContainerSettings(entry.container) ? null : "Editor preview only");
            if (DrawContainerTabsAndPool(entry.id, entry.container, true)) return;
            inspectorScroll = BeginInspectorScroll(inspectorScroll);
            if (HasContainerSettings(entry.container))
            {
                if (cabinetDrawersByRoot.TryGetValue(NativeKey(entry.sceneIndex, entry.visualTransform), out var drawers))
                    GUILayout.Label("This copy includes all " + drawers.Length + " native drawers. The settings below apply to each drawer.", mutedStyle);
                BeginInspectorCard("Spawn settings");
                GUILayout.Label("Spawn chance  " + entry.spawnChance + "%", editorSectionStyle);
                var chance = Mathf.RoundToInt(GUILayout.HorizontalSlider(entry.spawnChance, 0f, 100f));
                if (chance != entry.spawnChance) SetAddedSpawnChance(entry, chance);
                GUILayout.Label("Rolled once per raid for the entire object. Loot rolls are separate.", mutedStyle);
                EndHierarchyCard();
                DrawSupplyCrateType(entry);
                DrawContainerSettings(entry.container, () => UpdateAddedEnvironment(entry));
            }
            BeginInspectorCard("Transform");
            GUILayout.Label("Position: " + added.gameObject.transform.position.ToString("F2"), mutedStyle);
            GUILayout.Label("Rotation: " + added.gameObject.transform.eulerAngles.ToString("F1"), mutedStyle);
            if (HasContainerSettings(entry.container)) DrawUniformSize(added.gameObject.transform, added.sourceScale, added);
            else GUILayout.Label("Scale relative to source: " + V(entry.scale, Vector3.one).ToString("F2"), mutedStyle);
            EndHierarchyCard();
            BeginInspectorCard("Object settings");
            var nameKey = "added-name-" + entry.id;
            var name = fieldDrafts.TryGetValue(nameKey, out var draft) ? draft : entry.name;
            GUI.SetNextControlName("field-" + nameKey);
            fieldDrafts[nameKey] = GUILayout.TextField(name, fieldStyle);
            if (ToolButton("Rename") && !string.IsNullOrWhiteSpace(name) && name.Length <= 100)
            { entry.name = name.Trim(); UpdateAddedEnvironment(entry); fieldDrafts.Remove(nameKey); }
            var enabled = InspectorToggle("Object enabled", entry.enabled);
            if (enabled != entry.enabled) { entry.enabled = enabled; UpdateAddedEnvironment(entry); }
            if (ToolButton("Focus added object"))
            {
                view.transform.position = added.gameObject.transform.position - view.transform.forward * 5f;
            }
            if (ToolButton("Duplicate added object"))
            {
                var copy = new AddedEnvironmentMirror { id = Guid.NewGuid().ToString("N"), name = entry.name + " copy",
                    sourceHash = entry.sourceHash, sourceFile = entry.sourceFile, sceneIndex = entry.sceneIndex,
                    transform = entry.transform, visualTransform = entry.visualTransform,
                    position = Vector(added.gameObject.transform.position + view.transform.right), rotation = Vector(added.gameObject.transform.eulerAngles),
                    scale = (float[])entry.scale.Clone(), enabled = true, spawnChance = entry.spawnChance,
                    container = HasContainerSettings(entry.container) ? JsonUtility.FromJson<ContainerSettingsMirror>(JsonUtility.ToJson(entry.container)) : null };
                packMirror.addedEnvironment = (packMirror.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>()).Concat(new[] { copy }).ToArray();
                UpdateAddedEnvironment(copy); SelectAdded(copy.id);
            }
            if (ToolButton("Delete added object")) DeleteAddedEnvironment(entry.id);
            EndHierarchyCard();
            if (ShowInspectorDetails("added-" + entry.id))
            {
                BeginInspectorCard("Source details");
                GUILayout.Label("Native source: " + entry.sourceFile + " / " + entry.transform, mutedStyle);
                GUILayout.Label("Source hash: " + entry.sourceHash, mutedStyle);
                GUILayout.Label("The editor previews the source mesh. Gameplay components are initialized only for supported raid clones.", mutedStyle);
                EndHierarchyCard();
            }
            GUILayout.EndScrollView();
        }

        void DrawBlockerScanPanel()
        {
            if (ToolButton((blockerScanOpen ? "v  " : ">  ") + "BLOCKER SCAN  /  " + blockerHits.Count)) blockerScanOpen = !blockerScanOpen;
            if (!blockerScanOpen) return;
            GUILayout.Label("Authentic indexed colliders with supported bounds. Candidates may be normal map structure.", mutedStyle);
            if (DrawViewSwitch(GUILayoutUtility.GetRect(100f, 28f, GUILayout.ExpandWidth(true)), "Blocker outlines", showBlockerVisuals))
                SetBlockerOutlines(!showBlockerVisuals);
            if (!blockerScanRunning && blockerHits.Count == 0)
                GUILayout.Label("No blockers found yet. Scan nearby, increase the radius, or scan the full map.", mutedStyle);
            GUILayout.Label("Radius (m): " + blockerRadius.ToString("0"), mutedStyle);
            blockerRadius = GUILayout.HorizontalSlider(blockerRadius, 5f, 100f);
            GUILayout.Label("Outline opacity: " + Mathf.RoundToInt(blockerOutlineOpacity * 100f) + "%", mutedStyle);
            var outlineOpacity = GUILayout.HorizontalSlider(blockerOutlineOpacity, .15f, 1f);
            if (Mathf.Abs(outlineOpacity - blockerOutlineOpacity) > .001f)
            { blockerOutlineOpacity = outlineOpacity; UpdateBlockerVisuals(); }
            includeTriggerBlockers = GUILayout.Toggle(includeTriggerBlockers, "Include triggers");
            var zones = (packMirror.points ?? Array.Empty<PlacementMirror>()).Where(point => point.kind == "zone").ToArray();
            if (zones.Length > 0)
            {
                var selectedZone = zones.FirstOrDefault(zone => zone.id == blockerAreaZoneId) ?? zones[0];
                blockerAreaZoneId = selectedZone.id;
                if (ToolButton("Area: " + selectedZone.name + "  /  choose next"))
                    blockerAreaZoneId = zones[(Array.IndexOf(zones, selectedZone) + 1) % zones.Length].id;
            }
            GUILayout.BeginHorizontal();
            if (ToolButton(blockerScanRunning ? "Scanning " + blockerScanProcessed : "Scan nearby") && !blockerScanRunning) StartNearbyBlockerScan();
            if (zones.Length > 0 && ToolButton("Scan area") && !blockerScanRunning) StartAreaBlockerScan();
            if (ToolButton("Full map") && !blockerScanRunning) StartFullMapBlockerScan();
            if (ToolButton("Clear")) ClearBlockerScan();
            GUILayout.EndHorizontal();
            GUI.SetNextControlName("field-blocker-search");
            blockerSearch = GUILayout.TextField(blockerSearch, fieldStyle);
            GUILayout.Label("Red: invisible solid  /  Yellow: visible obstruction  /  Blue: trigger", mutedStyle);
            GUILayout.Label("Invisible " + blockerHits.Count(hit => hit.category == "Invisible solid") +
                "  /  Visible " + blockerHits.Count(hit => hit.category == "Visible obstruction") +
                "  /  Triggers " + blockerHits.Count(hit => hit.component.isTrigger), mutedStyle);
            GUILayout.Label("Showing outlines for the 80 closest results. Mesh collider boxes approximate source mesh bounds.", mutedStyle);
            foreach (var hit in blockerHits.Where(item => string.IsNullOrEmpty(blockerSearch) ||
                item.source.info.name.IndexOf(blockerSearch, StringComparison.OrdinalIgnoreCase) >= 0).Take(100))
                if (ToolButton(hit.category + "  /  " + hit.source.info.name + "  /  " + hit.component.type,
                    hit == selectedBlocker)) SelectBlocker(hit);
            if (blockerHits.Count > 100) GUILayout.Label("Showing first 100. Refine the search to inspect more.", mutedStyle);
        }
    }
}
