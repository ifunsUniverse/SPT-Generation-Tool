using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Rendering;

namespace SptGeneration.RaidViewer
{
    [Serializable] public class SceneManifest { public string sceneName; public SceneTransform[] transforms; public SceneInstance[] instances; public SceneMaterial[] materials; public SceneTerrain[] terrains; }
    [Serializable] public class SceneTerrain { public string transform; public string file; public string name; public int resolution; public TerrainLayerDefinition[] layers; public string[] alphamaps; public int alphamapResolution; }
    [Serializable] public class TerrainLayerDefinition { public string diffuse; public float[] tileSize; }
    [Serializable] public class SceneTransform { public string id; public string parent; public float[] position; public float[] rotation; public float[] scale; }
    [Serializable] public class SceneInstance { public string transform; public string mesh; public string name; public string material; public string[] materials; }
    [Serializable] public class SceneMaterial { public string id; public string texture; public float[] color; public float[] textureScale; public float[] textureOffset; }
    [Serializable] public class ItemPreviewManifest { public ItemPreviewPart[] meshes; }
    [Serializable] public class ItemPreviewPart { public string file; public string texture; public float[] color; }
    [Serializable] public class CacheManifest { public string mapId; public string displayName; public string variant; public bool complete; public string[] missingScenePaths; public string[] unshippedScenePaths; public SceneFailure[] failedScenes; public SceneReference[] sceneReferences; public float[] cameraPosition; public float cameraYaw; public SceneSummary[] scenes; }
    [Serializable] public class SceneFailure { public int index; public string name; public string reason; }
    [Serializable] public class SceneReference { public int index; public string scene; public string status; public string reason; public int renderers; }
    [Serializable] public class SceneSummary { public int index; public string name; public string path; public string metadata; public RendererAudit rendererAudit; }
    [Serializable] public class RendererAudit { public int emptyMeshes; public EmptyMeshRecord[] emptyMeshExamples; }
    [Serializable] public class EmptyMeshRecord { public string gameObject, mesh, assetFile, pathId, reason; }
    [Serializable] public class SceneLoadStatus { public int index; public string name; public int expectedRenderers; public int instantiatedRenderers; public int missingMeshes; }
    [Serializable] public class Command { public string action; public string path; public string id; public string kind; public string name; public string payload; public float[] position; public float[] rotation; public float[] scale; public float progress; public float availableMemoryGB; public int completedScenes; public int totalScenes; public int meshesDone; public int meshesTotal; public int materialsDone; public int materialsTotal; public bool scheduler; public float cpuPercent; public int activeWorkers, maxWorkers, targetWorkers, pendingJobs, completedJobs, totalJobs, cacheHits, cacheMisses; public float throughputPerMinute, extractionMemoryMB, elapsedSeconds, etaSeconds; public string performanceMode, schedulerNote; public float gpuPercent = -1, vramUsedMB = -1, vramTotalMB = -1; }
    [Serializable] public class ViewerEvent { public string action; public string id; public string key; public string value; }
    [Serializable] public class Reply { public int authoredLightCount, activeAuthoredLights; public string selectedAuthoredLightId, selectedAuthoredLightType; public float[] selectedAuthoredLightWorldPosition, selectedAuthoredLightLocalPosition, selectedAuthoredLightWorldForward, selectedAuthoredLightLocalRotation, lightRangeHandle, lightAngleHandle; public bool ok; public string message; public string state; public string unityVersion; public int objects; public int meshes; public int[] vanillaSpawnCounts; public bool[] vanillaSpawnLayers; public string vanillaSelectedId; public float[] vanillaSelectedPosition; public int vanillaSelectedPoolCount; public int nativeObjects; public int worldModifications; public int addedEnvironment; public int cloneableLootContainers; public int sceneTemplates; public string sampleSceneTemplate; public string lastDiagnostic; public string selectedAddedId; public float[] selectedAddedPosition; public string nativeSelectedKey; public bool nativeCanTransform; public int nativeVisibleRenderers; public string interactionMode; public float[] nativeLocalPosition; public float[] nativeLocalRotation; public float[] nativeLocalScale; public float progress; public float[] cameraPosition; public float[] cameraForward; public string selectedId; public float[] selectedPosition; public float[] selectedRotation; public float[] selectedScale; public float[] previewBoundsSize; public float[] previewBoundsCenter; public ViewerEvent[] events; public SceneLoadStatus[] sceneLoadStatuses; public float selectedMarkerOpacity; public bool selectedMarkerVisible; public bool gizmoActive; public float gizmoWorldScale; public float[] gizmoPosition; public float workingSetMB; public bool markersVisible; public bool previewVisible; public bool itemPreviewLoading; public int visibleLootPreviews; public float markerCreationMs; public float itemPreviewMs; public int screenWidth; public int screenHeight; public bool sceneScanActive; public int sceneScanOutlines; public bool blockerOutlinesVisible; public int blockerActiveOutlines; public int blockerResults, blockerInvisible, blockerTriggers; public bool blockerScanRunning; public float blockerScanMs; public string renderMode, performanceReport; public bool benchmarkRunning, detailAuto; public int fpsPreference, fpsCap, adaptiveFpsGoal; public float detailRenderDistance; public float[] nativeBoundsCenter, nativeBoundsSize; public int interactableTypes, interactableThumbnails, addedSelectedContainer; public string interactableSample; public bool pauseOpen, cursorLocked, discoveryActive; public string discoveryStage, discoveryError, discoveryRegistry; public string unsavedPrompt, pauseMessage, autosaveDialog, addedSelectedCrateType; public int autosaveMinutes; public string menuScreen, menuMessage, workspaceTitle, lastRequestReply, selectedLocation, selectedVariant; public int locationCount, packCount, pendingRequests; public string[] completedStages; }

    public sealed partial class RaidViewer : MonoBehaviour
    {
        readonly Dictionary<string, GameObject> markers = new Dictionary<string, GameObject>();
        readonly Dictionary<string, Vector3> markerScales = new Dictionary<string, Vector3>();
        readonly Dictionary<string, Material> zoneMaterials = new Dictionary<string, Material>();
        readonly Dictionary<string, Material> zoneEdgeMaterials = new Dictionary<string, Material>();
        readonly Dictionary<string, GameObject> patrolVisuals = new Dictionary<string, GameObject>();
        readonly Dictionary<string, string> patrolSignatures = new Dictionary<string, string>();
        readonly Dictionary<string, string> patrolOwners = new Dictionary<string, string>();
        readonly Dictionary<string, Mesh> meshes = new Dictionary<string, Mesh>();
        readonly Dictionary<string, Material> materials = new Dictionary<string, Material>();
        readonly Dictionary<string, Texture2D> textures = new Dictionary<string, Texture2D>();
        readonly List<GameObject> sceneRoots = new List<GameObject>();
        readonly List<SceneLoadStatus> sceneLoadStatuses = new List<SceneLoadStatus>();
        readonly List<TerrainData> terrainData = new List<TerrainData>();
        readonly List<TerrainLayer> terrainLayers = new List<TerrainLayer>();
        readonly List<Renderer> decorativeRenderers = new List<Renderer>();
        readonly List<MeshRenderer> environmentRenderers = new List<MeshRenderer>();
        readonly Dictionary<Collider, int> handles = new Dictionary<Collider, int>();
        readonly List<Material> gizmoMaterials = new List<Material>();
        readonly Material[] gizmoAxisMaterials = new Material[3];
        readonly Color[] gizmoAxisColors = { new Color(.83f, .19f, .17f), new Color(.24f, .78f, .26f), new Color(.23f, .42f, .91f) };
        Mesh gizmoArrowMesh;
        Mesh gizmoRingMesh;
        sealed class LootPreview
        {
            public GameObject root;
            public string path;
            public bool ready;
            public readonly List<Material> materials = new List<Material>();
            public readonly HashSet<string> meshes = new HashSet<string>();
            public readonly HashSet<string> textures = new HashSet<string>();
        }
        readonly Dictionary<string, LootPreview> itemPreviews = new Dictionary<string, LootPreview>();
        readonly HashSet<string> previewRequests = new HashSet<string>();
        readonly Dictionary<string, Mesh> itemMeshCache = new Dictionary<string, Mesh>();
        readonly Dictionary<string, Texture2D> itemTextureCache = new Dictionary<string, Texture2D>();
        Camera view;
        Camera gizmoCamera;
        const int GizmoLayer = 31;
        static int EnvironmentRaycastLayers => Physics.DefaultRaycastLayers & ~(1 << GizmoLayer);
        TcpListener listener;
        Material environmentMaterial;
        Shader meshDecalShader;
        readonly Dictionary<Material, Material> meshDecalMaterials = new Dictionary<Material, Material>();
        Material zoneBaseMaterial;
        Material terrainMaterial;
        Material lootMaterial;
        readonly Dictionary<string, Material> lootMarkerMaterials = new Dictionary<string, Material>();
        string loadedPreviewPointId => HasLootPreview(selectedId) ? selectedId : "";
        float loadedMarkerOpacity = .15f;
        Material botMaterial;
        readonly Dictionary<string, Material> botMarkerMaterials = new Dictionary<string, Material>();
        string state = "idle";
        string currentMapId = "";
        string currentMapName = "";
        string currentVariant = "";
        int qualityPreset;
        string issue = "";
        int objectCount;
        float progress;
        float moveSpeed = 8f;
        float yaw, pitch;
        bool cameraControl;
        bool markersVisible = true;
        bool zonesVisible = true;
        float zoneOpacity = .10f;
        bool previewVisible = true;
        string selectedId = "";
        string gizmoMode = "translate";
        bool localAxes;
        bool gizmoVisible = true;
        const float GizmoWorldScale = .75f;
        const float GizmoMaxDistance = 15f;
        GameObject gizmoRoot;
        GameObject itemRoot => HasLootPreview(selectedId) ? itemPreviews[selectedId].root : null;
        bool itemPreviewLoading => previewRequests.Contains(selectedId);
        bool HasLootPreview(string id) => id != null && itemPreviews.TryGetValue(id, out var preview) && preview.ready;
        float lastMarkerCreationMs, lastItemPreviewMs;
        bool dragging;
        int dragAxis;
        int highlightedAxis = -2;
        Plane dragPlane;
        Vector3 dragStartHit, dragOrigin, dragScale, dragDirection;
        Quaternion dragRotation;
        readonly List<MeshCollider> dragSurfaceColliders = new List<MeshCollider>();
        Vector3 dragColliderOrigin;
        float dragSnapDistance;
        const float GravitySnapSkin = .10f;
        const float GravityColliderRefresh = .50f;
        readonly RaycastHit[] gravityRayHits = new RaycastHit[64];
        // The handle is editor-only. The marker still owns the actual pack/spawn transform.
        readonly Dictionary<string, Vector3> gravityHandles = new Dictionary<string, Vector3>();
        readonly Dictionary<string, float> lootSupportHeights = new Dictionary<string, float>();
        bool dragGravity;

        void Start()
        {
            InitializeUi();
            ConfigureWindow();
            QualitySettings.shadows = ShadowQuality.Disable;
            QualitySettings.vSyncCount = PlayerPrefs.GetInt("raid.render.vsync", QualitySettings.vSyncCount);
            RenderSettings.fog = false;
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = PlayerPrefs.GetInt("raid.lighting.bright", 1) != 0 ? new Color(.68f, .72f, .72f) : new Color(.38f, .42f, .43f);
            view = new GameObject("Editor camera").AddComponent<Camera>();
            view.transform.position = new Vector3(0, 12, -25);
            view.transform.rotation = Quaternion.Euler(15, 0, 0);
            view.backgroundColor = new Color(.025f, .04f, .05f);
            view.clearFlags = CameraClearFlags.SolidColor;
            view.fieldOfView = PlayerPrefs.GetFloat("raid.render.fov", 60);
            // The transform gizmo lives on its own layer and is drawn by a depth-cleared
            // overlay camera, so walls and props never hide it while it is being dragged.
            view.cullingMask = ~(1 << GizmoLayer);
            gizmoCamera = new GameObject("Gizmo overlay camera").AddComponent<Camera>();
            gizmoCamera.transform.SetParent(view.transform, false);
            gizmoCamera.clearFlags = CameraClearFlags.Depth;
            gizmoCamera.cullingMask = 1 << GizmoLayer;
            gizmoCamera.depth = view.depth + 1;
            gizmoCamera.allowHDR = false;
            gizmoCamera.allowMSAA = view.allowMSAA;
            ApplyQuality(HasEnvironmentQualityOverride ? 1 : PlayerPrefs.GetInt(RenderPrefKey("raid.environment.quality"), AutomaticQuality()));
            InitializePerformance();
            var baseMaterial = Resources.Load<Material>("RaidEnvironment");
            if (baseMaterial == null) throw new InvalidOperationException("Viewer material is missing from the build");
            environmentMaterial = new Material(baseMaterial);
            meshDecalShader = Resources.Load<Shader>("RaidMeshDecal");
            zoneBaseMaterial = Resources.Load<Material>("RaidZone");
            if (zoneBaseMaterial == null) throw new InvalidOperationException("Transparent zone material is missing from the build");
            terrainMaterial = Resources.Load<Material>("RaidTerrain");
            environmentMaterial.color = new Color(.56f, .59f, .58f);
            lootMaterial = new Material(baseMaterial); lootMaterial.color = Color.cyan;
            loadedMarkerOpacity = Mathf.Clamp01(PlayerPrefs.GetFloat("raid.marker.loadedOpacity", .15f));
            botMaterial = new Material(baseMaterial); botMaterial.color = new Color(1f, .34f, .12f);
            var configuredPort = Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_PORT");
            var port = int.TryParse(configuredPort, out var testPort) && testPort >= 1024 && testPort <= 65535 ? testPort : 47612;
            try { listener = new TcpListener(IPAddress.Loopback, port); listener.Start(); }
            catch (Exception error)
            {
                // Another editor already owns the control port: focus it rather than run a second instance.
                if (SignalExistingInstance(port)) { quitConfirmed = true; Application.Quit(); return; }
                issue = "Local control port unavailable: " + error.Message; state = "error";
            }
            Application.wantsToQuit += AllowQuit;
        }

        void Update()
        {
            scriptWatch.Restart();
            UpdateCore();
            updateMs += scriptWatch.Elapsed.TotalMilliseconds;
        }

        void UpdateCore()
        {
            PollCommands();
            UpdateAutosave();
            if (Time.unscaledTime >= preferenceFlushAt) FlushViewerPreferences();
            if (state != "loaded" || EditorModalOpen)
            {
                if (cameraControl) SetNavigation(false);
                if (Input.GetKeyDown(KeyCode.Escape)) HandleModalEscape();
                else if (saveResult != null && Input.GetKeyDown(KeyCode.Return)) saveResult = null;
                return;
            }
            if (openToolbarMenu != "")
            {
                if (Input.GetKeyDown(KeyCode.Escape)) openToolbarMenu = "";
                return;
            }
            if (Input.GetKeyDown(KeyCode.F8) && !pauseOpen && !settingsOpen) StartViewCapture();
            if (UpdateHingePicking()) return;
            if (Input.GetKeyDown(EndSceneScanKey)) HandleSceneShortcut(EndSceneScanKey);
            else if (Input.GetKeyDown(StartSceneScanKey)) HandleSceneShortcut(StartSceneScanKey);
            else if (Input.GetKeyDown(ToggleInteractionModeKey)) HandleSceneShortcut(ToggleInteractionModeKey);
            if (UpdateLightShapeGizmo()) return;
            if (UpdateAuthoredLightGizmo()) return;
            if (UpdateAuthoredLightPicking()) return;
            if (UpdateVanillaPicking()) return;
            UpdateGizmo();
            UpdateEnvironmentSelection();
            if (itemBrowserOpen)
            {
                if (Input.GetKeyDown(KeyCode.Escape)) itemBrowserOpen = false;
                if (cameraControl) SetNavigation(false);
                return;
            }
            if (Input.GetMouseButtonDown(2)) SetNavigation(!cameraControl);
            if (Input.GetKeyDown(KeyCode.Escape))
            {
                if (cameraControl) { SetNavigation(false); OpenPauseMenu(); }
                else if (sceneBrowserOpen) sceneBrowserOpen = false;
                else if (HierarchyContextOpen) CloseHierarchyContext();
                else if (interactableBrowserOpen) interactableBrowserOpen = false;
                else if (settingsOpen) settingsOpen = false;
                else if (EventSystemHasTextFocus()) GUI.FocusControl(null);
                else OpenPauseMenu();
            }
            if (!environmentMode && !cameraControl && !EventSystemHasTextFocus() && Input.GetKeyDown(KeyCode.Delete)) DeleteLocalPoint(selectedId);
            if (!cameraControl && !dragging && !IsOverUi() && !EventSystemHasTextFocus())
            {
                if (Input.GetKeyDown(KeyCode.Alpha1) || Input.GetKeyDown(KeyCode.Keypad1)) SetMode("translate");
                else if (Input.GetKeyDown(KeyCode.Alpha2) || Input.GetKeyDown(KeyCode.Keypad2)) SetMode("rotate");
                else if (Input.GetKeyDown(KeyCode.Alpha3) || Input.GetKeyDown(KeyCode.Keypad3)) SetMode("scale");
            }
            if (!environmentMode && !cameraControl && Input.GetKeyDown(KeyCode.F) && markers.TryGetValue(selectedId, out var focusMarker))
                view.transform.position = focusMarker.transform.position - view.transform.forward * 5f;
            if (environmentMode && !cameraControl && Input.GetKeyDown(KeyCode.F)) FocusNativeSelection();
            if (!cameraControl) return;
            yaw += Input.GetAxis("Mouse X") * mouseSensitivity;
            pitch = Mathf.Clamp(pitch - Input.GetAxis("Mouse Y") * mouseSensitivity, -89f, 89f);
            view.transform.rotation = Quaternion.Euler(pitch, yaw, 0);
            var direction = new Vector3(Input.GetKey(KeyCode.D) ? 1 : Input.GetKey(KeyCode.A) ? -1 : 0,
                Input.GetKey(KeyCode.E) ? 1 : Input.GetKey(KeyCode.Q) ? -1 : 0,
                Input.GetKey(KeyCode.W) ? 1 : Input.GetKey(KeyCode.S) ? -1 : 0);
            view.transform.Translate(direction.normalized * moveSpeed * (Input.GetKey(KeyCode.LeftShift) ? sprintMultiplier : 1f) * Time.deltaTime);
            moveSpeed = Mathf.Clamp(moveSpeed * (1f + Input.mouseScrollDelta.y * .12f), 1f, 80f);
            if (Input.mouseScrollDelta.y != 0) SaveViewerFloat("raid.camera.speed", moveSpeed);
        }

        void OnApplicationFocus(bool focused) { if (!focused) { SetNavigation(false); FlushViewerPreferences(); } }

        void LateUpdate()
        {
            UpdatePerformance();
            RefreshSceneScan();
            RenderVanillaSpawns();
            if (view == null || gizmoCamera == null) return;
            gizmoCamera.fieldOfView = view.fieldOfView;
            gizmoCamera.nearClipPlane = view.nearClipPlane;
            gizmoCamera.farClipPlane = view.farClipPlane;
            PositionLightGizmo();
            RefreshGizmoVisibility();
        }

        void RefreshGizmoVisibility()
        {
            if (gizmoRoot == null) return;
            var active = gizmoVisible && view != null &&
                (view.transform.position - gizmoRoot.transform.position).sqrMagnitude < GizmoMaxDistance * GizmoMaxDistance;
            // Disable the root so hidden handles cannot intercept viewport clicks.
            if (gizmoRoot.activeSelf != active) gizmoRoot.SetActive(active);
        }

        void SetNavigation(bool value)
        {
            cameraControl = value;
            Cursor.lockState = value ? CursorLockMode.Locked : CursorLockMode.None;
            Cursor.visible = !value;
        }

        static bool HasEnvironmentQualityOverride => Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_FORCE_BALANCED") == "1";

        static int AutomaticQuality()
        {
            if (SystemInfo.systemMemorySize <= 12288 || SystemInfo.graphicsMemorySize > 0 && SystemInfo.graphicsMemorySize <= 3072 || Environment.ProcessorCount <= 4) return 0;
            if (SystemInfo.systemMemorySize >= 24576 && SystemInfo.graphicsMemorySize >= 6144 && Environment.ProcessorCount >= 12) return 2;
            return 1;
        }

        void ApplyQuality(int preset, bool useSavedOverrides = true)
        {
            qualityPreset = Mathf.Clamp(preset, 0, 2);
            ApplyProjectedDecalDepth();
            QualitySettings.masterTextureLimit = qualityPreset == 0 ? 2 : qualityPreset == 1 ? 1 : 0;
            var defaultAA = qualityPreset == 0 ? 0 : qualityPreset == 1 ? 2 : 4;
            QualitySettings.antiAliasing = useSavedOverrides ? PlayerPrefs.GetInt(RenderPrefKey("raid.render.aa"), defaultAA) : defaultAA;
            QualitySettings.shadows = ShadowQuality.Disable;
            var defaultDistance = qualityPreset == 0 ? 500f : qualityPreset == 1 ? 1200f : 2500f;
            if (view != null) view.farClipPlane = useSavedOverrides
                ? Mathf.Clamp(PlayerPrefs.GetFloat(RenderPrefKey("raid.render.distance"), defaultDistance), 100f, 2500f)
                : defaultDistance;
            foreach (var renderer in decorativeRenderers) if (renderer != null) renderer.enabled = qualityPreset != 0;
        }

        float preferenceFlushAt = float.PositiveInfinity;

        // Electron may close the viewer process without an ApplicationQuit callback.
        // Wait for the slider to settle so dragging does not write preferences every frame.
        void QueueViewerPreferenceFlush() { preferenceFlushAt = Time.unscaledTime + .35f; }
        void FlushViewerPreferences()
        {
            if (float.IsPositiveInfinity(preferenceFlushAt)) return;
            PlayerPrefs.Save();
            preferenceFlushAt = float.PositiveInfinity;
        }
        void SaveViewerFloat(string key, float value) { PlayerPrefs.SetFloat(key, value); QueueViewerPreferenceFlush(); }
        void SaveViewerInt(string key, int value) { PlayerPrefs.SetInt(key, value); QueueViewerPreferenceFlush(); }
        void SaveViewerString(string key, string value) { PlayerPrefs.SetString(key, value); QueueViewerPreferenceFlush(); }

        // Regression tests use disposable render keys, never the player profile.
        static string RenderPrefKey(string key)
        {
            if (Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") == "1" &&
                Guid.TryParseExact(Environment.GetEnvironmentVariable("SPT_GEN_RENDER_TEST_PROFILE"), "N", out var testId))
                return "test." + testId.ToString("N") + "." + key;
            return key;
        }
        void SetEnvironmentPreference(int preset)
        {
            ApplyQuality(preset);
            ApplyFrameRatePreference();
            ResetAutoDetail();
            if (!HasEnvironmentQualityOverride) SaveViewerInt(RenderPrefKey("raid.environment.quality"), qualityPreset);
        }
        void SetRenderDistance(float distance)
        {
            if (float.IsNaN(distance) || float.IsInfinity(distance)) return;
            view.farClipPlane = Mathf.Clamp(distance, 100f, 2500f);
            SaveViewerFloat(RenderPrefKey("raid.render.distance"), view.farClipPlane);
        }
        void SetAntiAliasingPreference(int samples)
        {
            QualitySettings.antiAliasing = samples;
            SaveViewerInt(RenderPrefKey("raid.render.aa"), samples);
        }

        Reply RenderPreferenceTest(Command command)
        {
            if (RenderPrefKey("raid.render.distance") == "raid.render.distance") throw new InvalidOperationException("Render preference test is disabled.");
            switch (command.kind)
            {
                case "read": break;
                case "distance": SetRenderDistance(command.progress); break;
                case "aa": SetAntiAliasingPreference((int)command.progress); break;
                case "preset": SetEnvironmentPreference((int)command.progress); break;
                case "detail": SetDetailDistance(command.progress); break;
                case "fps": SetFrameRatePreference((int)command.progress); break;
                case "clear":
                    foreach (var key in new[] { "raid.render.distance", "raid.render.aa", "raid.environment.quality", "raid.render.detailDistance", "raid.render.mode", "raid.render.fps" }) PlayerPrefs.DeleteKey(RenderPrefKey(key));
                    PlayerPrefs.Save(); break;
                default: throw new InvalidDataException("Unknown render preference test action.");
            }
            return new Reply { ok = true, progress = view.farClipPlane, objects = qualityPreset, meshes = QualitySettings.antiAliasing, detailAuto = automaticDetail, detailRenderDistance = detailDistance, fpsPreference = fpsPreference, fpsCap = Application.targetFrameRate, adaptiveFpsGoal = AdaptiveFpsGoal() };
        }

        Material MeshDecalMaterial(Material source)
        {
            if (meshDecalShader == null || source.mainTexture == null) return source;
            if (meshDecalMaterials.TryGetValue(source, out var cached)) return cached;
            var decal = new Material(meshDecalShader) { mainTexture = source.mainTexture, color = source.color };
            decal.mainTextureScale = source.mainTextureScale;
            decal.mainTextureOffset = source.mainTextureOffset;
            meshDecalMaterials.Add(source, decal);
            return decal;
        }

        static bool Decorative(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            var lower = name.ToLowerInvariant();
            return lower.Contains("tree") || lower.Contains("bush") || lower.Contains("grass") || lower.Contains("foliage") || lower.Contains("decal");
        }

        void PollCommands()
        {
            if (listener == null) return;
            for (var n = 0; n < 8 && listener.Pending(); n++)
            {
                using (var client = listener.AcceptTcpClient())
                {
                    client.ReceiveTimeout = 1000; client.SendTimeout = 1000;
                    using (var stream = client.GetStream())
                    using (var reader = new StreamReader(stream, Encoding.UTF8, false, 4096, true))
                    using (var writer = new StreamWriter(stream, new UTF8Encoding(false), 4096, true) { AutoFlush = true })
                    {
                        try { writer.WriteLine(JsonUtility.ToJson(Handle(JsonUtility.FromJson<Command>(reader.ReadLine())))); }
                        catch (Exception error) { writer.WriteLine(JsonUtility.ToJson(new Reply { ok = false, message = error.Message, state = state })); }
                    }
                }
            }
        }

        Reply Handle(Command command)
        {
            if (command == null) throw new InvalidDataException("Empty viewer command");
            switch (command.action)
            {
                case "status": break;
                case "render-preference-test": return RenderPreferenceTest(command);
                case "drain": break;
                case "loading-progress": UpdateLoading(command); break;
                case "memory-report": viewerMemoryMB = command.progress; availableMemoryGB = command.availableMemoryGB;
                    gpuPercent = command.gpuPercent; vramUsedMB = command.vramUsedMB; vramTotalMB = command.vramTotalMB; break;
                case "render-mode": SetRenderMode(command.kind); break;
                case "detail-distance": SetDetailDistance(command.progress); break;
                case "perf-overlay": showPerformance = command.kind != "hide"; SaveViewerInt("raid.performance", showPerformance ? 1 : 0); break;
                case "test-hotspot":
                    if (RenderPrefKey("raid.render.fps") == "raid.render.fps" || state != "loaded" || benchmarkInProgress)
                        throw new InvalidOperationException("Hotspot test requires an idle, disposable render profile.");
                    if (command.position?.Length != 3 || command.rotation?.Length != 3)
                        throw new InvalidDataException("Position and Euler angles required.");
                    StartCoroutine(TestHotspot(V(command.position, Vector3.zero), V(command.rotation, Vector3.zero), command.id));
                    break;
                case "perf-benchmark":
                    if (state != "loaded") throw new InvalidOperationException("Load a map before benchmarking");
                    if (benchmarkInProgress) throw new InvalidOperationException("A benchmark is already running");
                    if (!string.IsNullOrEmpty(command.kind)) SetRenderMode(command.kind);
                    StartCoroutine(RunBenchmark(command.name, Mathf.Clamp(Mathf.RoundToInt(command.progress), 0, 2), command.payload)); break;
                case "notice": uiNotice = command.payload ?? ""; uiNoticeUntil = Time.realtimeSinceStartup + 6f; AddDiagnostic(uiNotice); break;
                case "save-result": ShowSaveResult(JsonUtility.FromJson<SaveReply>(command.payload ?? "{}")); break;
                case "response": ReceiveResponse(command); break;
                case "supply-crate-test": TestSupplyCrateType(command); break;
                case "autosave-test": TestAutosave(command); break;
                case "workspace": HandleWorkspaceCommand(command); break;
                case "menu": HandleMenuCommand(command); break;
                case "focus-window": BringToFront(); break;
                case "discovery-progress": HandleDiscoveryProgress(command); break;
                // Automation hook: the event the item picker and inspector fields queue for Electron.
                case "queue-set": QueueEvent("set", command.id, command.kind, command.payload); break;
                // Diagnostic: cost of one FindObjectOfType scan for a type that is not in the scene, the call the
                // client companion's pack selector made every 0.5 s during raids.
                case "bench-find":
                {
                    var transforms = FindObjectsOfType<Transform>(true).Length;
                    double total = 0, max = 0; const int runs = 20;
                    for (var i = 0; i < runs; i++)
                    {
                        var watch = System.Diagnostics.Stopwatch.StartNew();
                        FindObjectOfType<FindProbe>();
                        var ms = watch.Elapsed.TotalMilliseconds; total += ms; max = Math.Max(max, ms);
                    }
                    return new Reply { ok = true, state = state, message = $"transforms={transforms} avgMs={total / runs:0.000} maxMs={max:0.000}" };
                }
                // Automation hooks: the same methods the pause menu, unsaved dialog and security buttons call.
                case "pause-action":
                    switch (command.kind)
                    {
                        case "resume": ClosePauseMenu(); break;
                        case "save": PauseSave(); break;
                        case "picker": RequestLeave("picker"); break;
                        case "exit": RequestLeave("exit"); break;
                        case "save-and-exit": if (!string.IsNullOrEmpty(unsavedAction)) CompleteLeave(unsavedAction, true); break;
                        case "discard-and-exit": if (!string.IsNullOrEmpty(unsavedAction)) CompleteLeave(unsavedAction, false); break;
                        case "cancel": unsavedAction = ""; break;
                        default: throw new InvalidDataException("Unknown pause action");
                    }
                    break;
                case "container-configure":
                    if (!nativeObjects.TryGetValue(command.id ?? "", out var configureTarget) || LootContainerComponent(configureTarget) == null) throw new InvalidDataException("Not a native loot container");
                    var settings = NewContainerSettings(configureTarget); settings.mode = string.IsNullOrEmpty(command.kind) ? "vanilla" : command.kind;
                    ChangeNativeContainerSettings(configureTarget, settings); break;
                case "container-security":
                    if (!nativeObjects.TryGetValue(command.id ?? "", out var securityTarget) || LootContainerComponent(securityTarget)?.container == null) throw new InvalidDataException("Not an indexed native loot container");
                    ChangeContainerSecurity(securityTarget, command.kind ?? "", command.name ?? ""); break;
                case "restore-container-loot":
                    if (nativeObjects.TryGetValue(command.id ?? "", out var lootTarget)) RestoreNativeContainerSettings(lootTarget); break;
                case "pause-menu": if (state == "loaded") { if (command.kind == "close") ClosePauseMenu(); else { SetNavigation(false); OpenPauseMenu(); } } break;
                // Automation hook: sends the same request the menu buttons send and records the reply.
                case "menu-request": lastRequestReply = "pending";
                    Request(command.kind ?? "", JsonUtility.FromJson<RequestArgs>(string.IsNullOrEmpty(command.payload) ? "{}" : command.payload),
                        reply => { lastRequestReply = reply.ok ? "ok:" + reply.data : "error:" + reply.error; if (!reply.ok) ShowMenuMessage(reply.error, true); }); break;
                case "pack-snapshot": ApplySnapshot(command.payload); break;
                case "catalog-snapshot": ApplyCatalog(command.payload); break;
                case "catalog-icons": ApplyCatalogIcons(command.payload); break;
                case "load":
                    if (state == "loading") throw new InvalidOperationException("A map is loading");
                    if (string.IsNullOrWhiteSpace(command.path)) throw new InvalidDataException("Missing cache manifest path");
                    StartCoroutine(LoadMap(command.path, command.payload, command.performanceMode, command.availableMemoryGB)); break;
                case "vanilla-layer":
                    SetVanillaLayer(Array.IndexOf(vanillaKinds, command.kind), command.id == "show");
                    break;
                case "vanilla-select":
                    var overlayPoint = vanillaData?.points.FirstOrDefault(p => p.id == command.id && p.layer >= 0 && vanillaLayers[p.layer]);
                    if (overlayPoint == null) throw new InvalidDataException("Unknown or hidden vanilla spawn marker.");
                    SelectVanillaMarker(overlayPoint);
                    break;
                case "vanilla-focus": FocusVanillaMarker(vanillaSelected); break;
                case "unload": Unload(); break;
                case "marker": SetMarker(command); break;
                case "create-marker":
                    if (command.kind == "weapon")
                    {
                        if (string.IsNullOrEmpty(command.payload) || command.payload.Length > 100000 || command.name?.Length > 100)
                            throw new InvalidDataException("Invalid weapon spawn build.");
                        var build = JsonUtility.FromJson<WeaponSpawnBuildMirror>(command.payload);
                        if (build == null || !System.Text.RegularExpressions.Regex.IsMatch(build.baseId ?? "", "^[a-f0-9]{24}$") ||
                            build.parts == null || build.parts.Length > 100)
                            throw new InvalidDataException("Invalid weapon spawn build.");
                        CreateLocalPoint("loot", build, command.name);
                    }
                    else CreateLocalPoint(command.kind == "bot" || IsVolumeKind(command.kind) ? command.kind : "loot");
                    break;
                case "weapon-builder-test":
                    if (Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1")
                        throw new InvalidOperationException("Test input is disabled.");
                    OpenWeaponSpawnBuilder(command.id ?? "");
                    break;
                case "delete-marker": RemoveMarker(command.id); break;
                case "delete-local-marker": DeleteLocalPoint(command.id); break;
                case "clear-markers": foreach (var id in markers.Keys.ToArray()) RemoveMarker(id); unsyncedCreates.Clear(); unsyncedDeletes.Clear(); Select(""); break;
                case "select-marker": DeselectAuthoredLight(); Select(command.id); break;
                case "mode": gizmoMode = ValidLightGizmoMode(command.kind == "rotate" || command.kind == "scale" ? command.kind : "translate"); RebuildGizmo(); break;
                case "light-gizmo-test-pointer":
                    if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    ApplyLightGizmoTestPointer(command); break;
                case "loot-group-test":
                    if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    TestLootGroup(command);
                    break;
                case "loot-gravity-test":
                    if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    TestLootGravity(command);
                    break;
                case "uniform-scale-test-pointer":
                    if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    TestUniformScalePointer(command); break;
                case "scene-shortcut-test":
                    if (Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    if (!Enum.TryParse<KeyCode>(command.kind, true, out var key)) throw new InvalidDataException("Unknown scene shortcut.");
                    HandleSceneShortcut(key);
                    break;
                case "interaction-mode": SetInteractionMode(command.kind == "environment"); break;
                case "light-create": case "light-select": case "light-upsert": case "light-delete": ApplyAuthoredLightCommand(command); break;
                case "native-select": DeselectAuthoredLight(); if (nativeObjects.TryGetValue(command.id ?? "", out var nativeTarget)) { SetInteractionMode(true); SelectNative(nativeTarget); } break;
                case "container-pool-test":
                    if (Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    return TestContainerPool(command);
                case "added-spawn-chance-test":
                    if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1") throw new InvalidOperationException("Test input is disabled.");
                    if (addedObjects.TryGetValue(selectedAddedId, out var chanceTarget)) SetAddedSpawnChance(chanceTarget.data, Mathf.RoundToInt(command.progress));
                    break;
                case "container-clone": if (nativeObjects.TryGetValue(command.id ?? "", out var containerTarget)) CloneLootContainer(containerTarget); break;
                case "native-focus": FocusNativeSelection(); break;
                case "native-pick": DeselectAuthoredLight(); PickNativeAt(command); break;
                case "native-hinge":
                    if (!ApplyHingeCommand(command)) throw new InvalidDataException("Select a movable, non-interactive panel and place a hinge on its mesh.");
                    break;
                case "scene-scan":
                    if (!StartSceneScan()) return new Reply { ok = false, message = "No indexed scene is ready to scan.", state = state };
                    break;
                case "scene-scan-clear": StopSceneScan(); break;
                case "interactable-browser": if (command.kind == "close") interactableBrowserOpen = false; else { OpenInteractableBrowser(); interactableSearch = command.name ?? ""; selectedInteractable = interactableTypes.FirstOrDefault(type => type.key == command.id); } break;
                case "interactable-spawn": SpawnInteractable(interactableTypes.FirstOrDefault(type => type.key == command.id) ?? throw new InvalidDataException("Unknown interactable type")); break;
                case "blocker-scan": if (command.progress >= 5 && command.progress <= 100) blockerRadius = command.progress;
                    if (command.kind == "full") StartFullMapBlockerScan();
                    else if (command.kind == "area") { blockerAreaZoneId = command.id; StartAreaBlockerScan(); }
                    else StartNearbyBlockerScan(); break;
                case "blocker-visibility": SetBlockerOutlines(command.kind != "hide"); break;
                case "blocker-clear": ClearBlockerScan(); break;
                case "world-reset-pending": pendingWorldChanges.Clear(); pendingWorldRemovals.Clear();
                    pendingAddedChanges.Clear(); pendingAddedRemovals.Clear(); ClearBlockerScan(); break;
                case "axes": localAxes = command.kind == "local"; RebuildGizmo(); break;
                case "gizmo-visibility": gizmoVisible = command.kind != "hide"; break;
                case "inspector-tab": lootInspectorTab = command.kind == "pool" ? 1 : 0; inspectorScroll = Vector2.zero; break;
                case "item-browser-open": if (markers.ContainsKey(command.id) && command.id == selectedId) OpenItemBrowser(command.id, command.kind == "multiple"); break;
                case "item-preview": LoadItemPreview(command); break;
                case "preview-state":
                    if (!lootMarkerMaterials.ContainsKey(command.id ?? "")) break;
                    if (command.kind == "loading" || command.kind == "clear") ClearItemPreview(command.id);
                    if (command.kind == "loading") previewRequests.Add(command.id);
                    else previewRequests.Remove(command.id);
                    break;
                case "marker-visibility": markersVisible = command.kind != "hide"; SaveViewerInt("raid.markers", markersVisible ? 1 : 0); foreach (var entry in markers) if (!zoneMaterials.ContainsKey(entry.Key)) foreach (var renderer in entry.Value.GetComponentsInChildren<Renderer>()) renderer.enabled = markersVisible; RefreshMarkerOpacity(); break;
                case "zone-visibility": zonesVisible = command.kind != "hide"; SaveViewerInt("raid.zones", zonesVisible ? 1 : 0); foreach (var zone in zoneMaterials.Keys) if (markers.TryGetValue(zone, out var volume)) foreach (var renderer in volume.GetComponentsInChildren<Renderer>()) renderer.enabled = zonesVisible; foreach (var route in patrolVisuals.Values) route.SetActive(zonesVisible); RefreshZones(); break;
                case "snap-surface": if (!SnapToSurface(command.id, command.progress)) return new Reply { ok = true, message = "No supporting surface found nearby.", state = state }; break;
                case "preview-visibility": previewVisible = command.kind != "hide"; SaveViewerInt("raid.previews", previewVisible ? 1 : 0); ApplyLootPreviewVisibility(); break;
                case "go-to-loot":
                    if (!GoToHierarchyLoot(command.id))
                        return new Reply { ok = false, message = "Loot point is not available in this scene.", state = state };
                    break;
                case "focus":
                    if (markers.TryGetValue(command.id, out var target)) { view.transform.position = target.transform.position - view.transform.forward * 5f; }
                    break;
                case "set-camera":
                    if (command.position == null || command.position.Length != 3 || command.rotation == null || command.rotation.Length < 2)
                        throw new InvalidDataException("Camera position and pitch/yaw are required");
                    view.transform.position = V(command.position, view.transform.position);
                    pitch = Mathf.Clamp(command.rotation[0], -89f, 89f);
                    yaw = command.rotation[1];
                    view.transform.rotation = Quaternion.Euler(pitch, yaw, 0);
                    break;
                case "screenshot":
                    if (string.IsNullOrWhiteSpace(command.path)) throw new InvalidDataException("Missing screenshot path");
                    ScreenCapture.CaptureScreenshot(command.path);
                    break;
                default: throw new InvalidDataException("Unknown action: " + command.action);
            }
            RefreshGizmoVisibility();
            markers.TryGetValue(selectedId, out var selectedMarker);
            var itemBounds = PreviewBounds();
            return new Reply { ok = true, message = issue, state = state, unityVersion = Application.unityVersion, objects = objectCount, meshes = meshes.Count,
                authoredLightCount = AuthoredLights.Length, activeAuthoredLights = authoredLightInstances.Values.Count(light => light != null && light.isActiveAndEnabled),
                selectedAuthoredLightId = selectedAuthoredLightId, selectedAuthoredLightType = SelectedAuthoredLight?.type,
                selectedAuthoredLightWorldPosition = authoredLightInstances.TryGetValue(selectedAuthoredLightId, out var selectedLightInstance) && selectedLightInstance != null ? Vector(selectedLightInstance.transform.position) : null,
                selectedAuthoredLightLocalPosition = SelectedAuthoredLight?.position,
                selectedAuthoredLightLocalRotation = SelectedAuthoredLight?.rotation,
                lightRangeHandle = lightTestEnabled ? LightTestHandle(false) : null,
                lightAngleHandle = lightTestEnabled ? LightTestHandle(true) : null,
                selectedAuthoredLightWorldForward = selectedLightInstance != null ? Vector(selectedLightInstance.transform.forward) : null,
                nativeObjects = nativeObjects.Count, worldModifications = packMirror.worldModifications?.Length ?? 0,
                addedEnvironment = addedObjects.Count, cloneableLootContainers = lootContainerByRoot.Count,
                vanillaSpawnCounts = vanillaCounts, vanillaSpawnLayers = vanillaLayers,
                vanillaSelectedId = vanillaSelected?.id ?? "",
                vanillaSelectedPosition = vanillaSelected == null ? Array.Empty<float>() : Vector(vanillaSelected.World),
                vanillaSelectedPoolCount = vanillaSelected?.pool?.Length ?? 0,
                sceneTemplates = sceneTemplates.Count,
                sampleSceneTemplate = sceneTemplates.Count > 0 ? sceneTemplates[0].key : "",
                lastDiagnostic = diagnosticLines.Count > 0 ? diagnosticLines.Last() : "",
                selectedAddedId = selectedAddedId,
                selectedAddedPosition = !string.IsNullOrEmpty(selectedAddedId) && addedObjects.TryGetValue(selectedAddedId, out var selectedAdded)
                    ? Vector(selectedAdded.gameObject.transform.position) : null,
                nativeCanTransform = CanTransformNative(selectedNative),
                nativeVisibleRenderers = selectedNative?.renderers.Count(renderer => renderer != null && renderer.enabled) ?? 0,
                nativeSelectedKey = selectedNative?.key,
                nativeBoundsCenter = NativeSelectionBounds() is Bounds selectedBounds ? Vector(selectedBounds.center) : null,
                nativeBoundsSize = NativeSelectionBounds() is Bounds sizeBounds ? Vector(sizeBounds.size) : null,
                nativeLocalPosition = selectedNative?.transform != null ? Vector(selectedNative.transform.localPosition) : null,
                nativeLocalRotation = selectedNative?.transform != null ? Vector(selectedNative.transform.localEulerAngles) : null,
                nativeLocalScale = selectedNative?.transform != null ? Vector(selectedNative.transform.localScale) : null,
                interactionMode = environmentMode ? "environment" : "placement",
                progress = progress, cameraPosition = Vector(view.transform.position), cameraForward = Vector(view.transform.forward),
                sceneScanActive = sceneScanActive, sceneScanOutlines = sceneScanOutlineCount,
                selectedId = selectedId, selectedPosition = selectedMarker ? Vector(selectedMarker.transform.position) : null,
                selectedRotation = selectedMarker ? Vector(selectedMarker.transform.eulerAngles) : null,
                selectedScale = selectedMarker && markerScales.TryGetValue(selectedId, out var scale) ? Vector(scale) : null,
                visibleLootPreviews = itemPreviews.Values.Count(item => item.ready && item.root.activeSelf),
                previewBoundsSize = itemBounds.HasValue ? Vector(itemBounds.Value.size) : null,
                previewBoundsCenter = itemBounds.HasValue ? Vector(itemBounds.Value.center) : null,
                events = command.action == "drain" ? DrainEvents() : null,
                sceneLoadStatuses = sceneLoadStatuses.ToArray(),
                selectedMarkerOpacity = lootMarkerMaterials.TryGetValue(selectedId, out var selectedMaterial) ? selectedMaterial.color.a : 1f,
                selectedMarkerVisible = selectedMarker != null && selectedMarker.GetComponent<Renderer>()?.enabled == true,
                gizmoActive = gizmoRoot != null && gizmoRoot.activeInHierarchy,
                gizmoWorldScale = gizmoRoot != null ? gizmoRoot.transform.lossyScale.x : 0f,
                gizmoPosition = gizmoRoot != null ? Vector(gizmoRoot.transform.position) : null,
                workingSetMB = viewerMemoryMB,
                markersVisible = markersVisible, previewVisible = previewVisible, itemPreviewLoading = itemPreviewLoading,
                markerCreationMs = lastMarkerCreationMs, itemPreviewMs = lastItemPreviewMs,
                screenWidth = Screen.width, screenHeight = Screen.height,
                blockerOutlinesVisible = showBlockerVisuals, blockerActiveOutlines = blockerHits.Count(hit => hit.outline != null && hit.outline.activeSelf),
                blockerResults = blockerHits.Count, blockerInvisible = blockerHits.Count(hit => hit.category == "Invisible solid"),
                blockerTriggers = blockerHits.Count(hit => hit.component.isTrigger), blockerScanRunning = blockerScanRunning,
                interactableTypes = interactableTypes.Count, interactableThumbnails = interactableTypes.Count(type => type.thumbnail != null),
                interactableSample = interactableTypes.FirstOrDefault(type => type.category != "Other")?.key ?? interactableTypes.FirstOrDefault()?.key ?? "",
                addedSelectedCrateType = SelectedSupplyCrateType(),
                addedSelectedContainer = !string.IsNullOrEmpty(selectedAddedId) && addedObjects.TryGetValue(selectedAddedId, out var addedContainer) && HasContainerSettings(addedContainer.data.container) ? 1 : 0,
                blockerScanMs = lastBlockerScanMs, renderMode = renderMode, performanceReport = performanceReport, benchmarkRunning = benchmarkRunning, detailAuto = automaticDetail, detailRenderDistance = detailDistance,
                discoveryActive = discoveryActive, discoveryStage = discoveryStage, discoveryError = discoveryError, discoveryRegistry = discoveryExtra?.registry ?? "",
                autosaveDialog = autosaveDialog.ToString(), autosaveMinutes = AutosaveMinutes, pauseOpen = pauseOpen, unsavedPrompt = unsavedAction, pauseMessage = pauseMessage, cursorLocked = cameraControl,
                menuScreen = state == "loaded" ? "editor" : workspaceActive || state == "loading" || state == "error" ? "loading" : screen,
                menuMessage = string.IsNullOrEmpty(workspaceError) ? menuMessage : workspaceError, workspaceTitle = workspaceActive ? WorkspaceTitle() : "",
                locationCount = locationsData?.locations?.Length ?? -1, packCount = packsData?.packs?.Length ?? -1, pendingRequests = requestCallbacks.Count,
                lastRequestReply = lastRequestReply, completedStages = completedStages.ToArray(), selectedLocation = selectedLocation?.id ?? "", selectedVariant = selectedVariant?.id ?? "" };
        }

        static float[] Vector(Vector3 value) => new[] { value.x, value.y, value.z };
        Bounds? PreviewBounds(bool includeHidden = false)
        {
            if (itemRoot == null || itemPreviewLoading) return null;
            var renderers = itemRoot.GetComponentsInChildren<Renderer>(includeHidden);
            if (renderers.Length == 0) return null;
            var bounds = renderers[0].bounds;
            for (var index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return bounds;
        }
        static Vector3 V(float[] v, Vector3 fallback) => v != null && v.Length == 3 ? new Vector3(v[0], v[1], v[2]) : fallback;
        static Quaternion Q(float[] v) => v != null && v.Length == 4 ? new Quaternion(v[0], v[1], v[2], v[3]) : Quaternion.identity;

        static bool IsVolumeKind(string kind) => kind == "zone" || kind == "quest-zone";

        void SetMarker(Command command)
        {
            if (string.IsNullOrWhiteSpace(command.id)) throw new InvalidDataException("Marker has no id");
            if (unsyncedDeletes.Contains(command.id)) return;
            if (!markers.TryGetValue(command.id, out var marker))
            {
                marker = GameObject.CreatePrimitive(IsVolumeKind(command.kind) ? PrimitiveType.Cube : PrimitiveType.Sphere);
                marker.name = command.name ?? command.id;
                marker.layer = 2; // Editor geometry is excluded from default environment raycasts.
                if (command.kind == "loot")
                {
                    // Keep the fade shader variant in the built player. Switching an
                    // opaque Standard material at runtime can leave the marker solid.
                    var material = new Material(zoneBaseMaterial);
                    marker.GetComponent<Renderer>().sharedMaterial = material;
                    lootMarkerMaterials[command.id] = material;
                }
                else if (IsVolumeKind(command.kind))
                {
                    var material = new Material(zoneBaseMaterial);
                    zoneMaterials[command.id] = material;
                    marker.GetComponent<Renderer>().sharedMaterial = material;
                    var edgeMaterial = new Material(environmentMaterial) { color = new Color(.28f, .83f, .95f) };
                    zoneEdgeMaterials[command.id] = edgeMaterial;
                    for (var axis = 0; axis < 3; axis++)
                        for (var first = -1; first <= 1; first += 2)
                            for (var second = -1; second <= 1; second += 2)
                            {
                                var edge = GameObject.CreatePrimitive(PrimitiveType.Cube);
                                edge.name = "Zone boundary";
                                edge.layer = 2;
                                edge.transform.SetParent(marker.transform, false);
                                edge.transform.localPosition = axis == 0 ? new Vector3(0, first * .5f, second * .5f) :
                                    axis == 1 ? new Vector3(first * .5f, 0, second * .5f) : new Vector3(first * .5f, second * .5f, 0);
                                edge.transform.localScale = axis == 0 ? new Vector3(1, .01f, .01f) :
                                    axis == 1 ? new Vector3(.01f, 1, .01f) : new Vector3(.01f, .01f, 1);
                                edge.GetComponent<Renderer>().sharedMaterial = edgeMaterial;
                                Destroy(edge.GetComponent<Collider>());
                            }
                    for (var x = -1; x <= 1; x += 2)
                        for (var y = -1; y <= 1; y += 2)
                            for (var z = -1; z <= 1; z += 2)
                            {
                                var corner = GameObject.CreatePrimitive(PrimitiveType.Cube);
                                corner.name = "Zone corner"; corner.layer = 2;
                                corner.transform.SetParent(marker.transform, false);
                                corner.transform.localPosition = new Vector3(x, y, z) * .5f;
                                corner.transform.localScale = Vector3.one * .025f;
                                corner.GetComponent<Renderer>().sharedMaterial = edgeMaterial;
                                Destroy(corner.GetComponent<Collider>());
                            }
                }
                else
                {
                    var material = new Material(botMaterial);
                    botMarkerMaterials[command.id] = material;
                    marker.GetComponent<Renderer>().sharedMaterial = material;
                }
                if (command.kind == "bot")
                {
                    var facing = GameObject.CreatePrimitive(PrimitiveType.Cube);
                    facing.name = "Facing direction";
                    facing.transform.SetParent(marker.transform, false);
                    facing.transform.localPosition = new Vector3(0, .45f, .8f);
                    facing.transform.localScale = new Vector3(.32f, .16f, 1.25f);
                    facing.GetComponent<Renderer>().sharedMaterial = botMarkerMaterials[command.id];
                    Destroy(facing.GetComponent<Collider>());
                }
                markers.Add(command.id, marker);
            }
            var position = V(command.position, marker.transform.position);
            if ((position - marker.transform.position).sqrMagnitude > .000001f)
            {
                gravityHandles.Remove(command.id);
                lootSupportHeights.Remove(command.id);
            }
            marker.transform.position = position;
            marker.transform.eulerAngles = V(command.rotation, marker.transform.eulerAngles);
            marker.transform.localScale = IsVolumeKind(command.kind) ? V(command.scale, new Vector3(10, 3, 10)) : Vector3.one * .4f;
            foreach (var renderer in marker.GetComponentsInChildren<Renderer>()) renderer.enabled = IsVolumeKind(command.kind) ? zonesVisible : markersVisible;
            markerScales[command.id] = V(command.scale, Vector3.one);
            if (IsVolumeKind(command.kind)) RefreshZones();
            RefreshMarkerOpacity();
            UpdateLootPreviewPose(command.id);
            if (selectedId == command.id) PositionGizmo();
        }

        void RemoveMarker(string id)
        {
            unsyncedCreates.Remove(id);
            if (patrolOwners.TryGetValue(id, out var owner)) { patrolOwners.Remove(id); patrolSignatures.Remove(owner); }
            if (selectedId == id) Select("");
            ClearItemPreview(id);
            if (markers.TryGetValue(id, out var marker)) { Destroy(marker); markers.Remove(id); }
            markerScales.Remove(id);
            gravityHandles.Remove(id);
            lootSupportHeights.Remove(id);
            if (zoneMaterials.TryGetValue(id, out var zoneMaterial)) { Destroy(zoneMaterial); zoneMaterials.Remove(id); }
            if (zoneEdgeMaterials.TryGetValue(id, out var edgeMaterial)) { Destroy(edgeMaterial); zoneEdgeMaterials.Remove(id); }
            if (botMarkerMaterials.TryGetValue(id, out var botMarkerMaterial)) { Destroy(botMarkerMaterial); botMarkerMaterials.Remove(id); }
            if (lootMarkerMaterials.TryGetValue(id, out var material)) { Destroy(material); lootMarkerMaterials.Remove(id); }
            RefreshMarkerOpacity();
        }

        void RefreshMarkerOpacity()
        {
            foreach (var entry in lootMarkerMaterials)
            {
                var faded = previewVisible && HasLootPreview(entry.Key);
                var alpha = faded ? loadedMarkerOpacity : 1f;
                var material = entry.Value;
                material.color = new Color(0, 1, 1, alpha);
                // The sphere is a placeholder and selection collider. Once the
                // actual item mesh is ready, keep the collider but hide its shell.
                if (markers.TryGetValue(entry.Key, out var marker))
                    foreach (var renderer in marker.GetComponentsInChildren<Renderer>())
                        renderer.enabled = markersVisible && !faded;
            }
        }

        bool SnapToSurface(string id, float requestedDistance)
        {
            if (!markers.TryGetValue(id, out var marker) || zoneMaterials.ContainsKey(id)) throw new InvalidDataException("Select a loot point to snap.");
            var point = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(entry => entry.id == id);
            if (point == null || point.kind != "loot") throw new InvalidDataException("Select a loot point to snap.");
            if (selectedId != id) Select(id);
            var distance = Mathf.Clamp(requestedDistance > 0 ? requestedDistance : 3f, .2f, 20f);
            var temporaryColliders = CollectSurfaceColliders(marker.transform.position, distance);
            Physics.SyncTransforms();
            var candidate = FindSurface(marker.transform.position, distance);
            var hasSurface = candidate.collider != null;
            var supportName = candidate.collider?.name;
            foreach (var collider in temporaryColliders) { collider.enabled = false; Destroy(collider); }
            if (!hasSurface) { uiNotice = "No supporting surface found nearby; position kept."; uiNoticeUntil = Time.realtimeSinceStartup + 5f; AddDiagnostic(uiNotice); return false; }
            var offset = 0f;
            if (loadedPreviewPointId == id && itemRoot != null)
            {
                var bounds = PreviewBounds(true);
                if (bounds.HasValue) offset = marker.transform.position.y - bounds.Value.min.y;
            }
            gravityHandles.Remove(id);
            if (point.gravity) lootSupportHeights[id] = candidate.point.y;
            marker.transform.position = new Vector3(marker.transform.position.x, candidate.point.y + offset + .005f, marker.transform.position.z);
            PositionGizmo();
            AddDiagnostic("Snapped " + point.name + " to " + supportName + ".");
            return true;
        }

        List<MeshCollider> CollectSurfaceColliders(Vector3 position, float distance, bool fromGravityHandle = false)
        {
            var colliders = new List<MeshCollider>();
            foreach (var renderer in environmentRenderers.Where(renderer => renderer != null && renderer.enabled &&
                         renderer.bounds.min.x <= position.x + .75f && renderer.bounds.max.x >= position.x - .75f &&
                         renderer.bounds.min.z <= position.z + .75f && renderer.bounds.max.z >= position.z - .75f &&
                         renderer.bounds.max.y >= position.y - distance && renderer.bounds.min.y <= position.y + (fromGravityHandle ? GravityColliderRefresh + GravitySnapSkin : distance))
                     .OrderBy(renderer => fromGravityHandle ? -Mathf.Min(renderer.bounds.max.y, position.y + GravitySnapSkin)
                         : Mathf.Abs(renderer.bounds.center.y - position.y)).Take(80))
            {
                var filter = renderer.GetComponent<MeshFilter>();
                if (filter == null || filter.sharedMesh == null || renderer.GetComponents<Collider>().Any(existing => existing.enabled)) continue;
                var collider = renderer.gameObject.AddComponent<MeshCollider>();
                collider.sharedMesh = filter.sharedMesh;
                colliders.Add(collider);
            }
            return colliders;
        }

        RaycastHit FindSurface(Vector3 position, float distance)
        {
            return Physics.RaycastAll(position + Vector3.up * distance, Vector3.down, distance * 2f,
                    Physics.DefaultRaycastLayers & ~(1 << GizmoLayer), QueryTriggerInteraction.Ignore)
                .Where(hit => hit.normal.y >= .55f && Mathf.Abs(hit.point.y - position.y) <= distance)
                .OrderBy(hit => Mathf.Abs(hit.point.y - position.y)).FirstOrDefault();
        }

        void ClearDragSurfaceColliders()
        {
            ReleaseDragSurfaceColliders();
            dragGravity = false;
        }

        void ReleaseDragSurfaceColliders()
        {
            foreach (var collider in dragSurfaceColliders) if (collider != null) { collider.enabled = false; Destroy(collider); }
            dragSurfaceColliders.Clear();
        }

        void Select(string id)
        {
            if (!string.IsNullOrEmpty(id)) DeselectAuthoredLight();
            vanillaSelected = null;
            if (selectedId != id)
            {
                weightDragKey = "";
                ResetLootGroupControls();
            }
            selectedId = !string.IsNullOrEmpty(id) && markers.ContainsKey(id) ? id : "";
            RefreshZones();
            RefreshAssignments();
            RefreshMarkerOpacity();
            RebuildGizmo();
        }

        void RefreshZones()
        {
            foreach (var entry in zoneMaterials)
            {
                var point = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == entry.Key);
                var enabled = point == null || point.enabled;
                var selectedBot = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == selectedId && item.kind == "bot");
                var quest = point?.kind == "quest-zone";
                var selected = entry.Key == selectedId || (!quest && selectedBot?.zoneId == entry.Key);
                entry.Value.color = !enabled ? new Color(.42f, .45f, .48f, zoneOpacity * .4f)
                    : quest ? new Color(.94f, .66f, .21f, zoneOpacity) : new Color(.16f, .72f, .88f, zoneOpacity);
                if (zoneEdgeMaterials.TryGetValue(entry.Key, out var edge))
                    edge.color = !enabled ? new Color(.4f, .45f, .48f)
                        : quest ? (selected ? new Color(1f, .88f, .55f) : new Color(.95f, .69f, .27f))
                        : (selected ? new Color(.66f, .96f, 1f) : new Color(.28f, .83f, .95f));
                if (markers.TryGetValue(entry.Key, out var marker))
                {
                    var collider = marker.GetComponent<Collider>();
                    if (collider != null) collider.enabled = zonesVisible && !selected;
                    foreach (var renderer in marker.GetComponentsInChildren<Renderer>())
                        if (renderer.gameObject.name == "Zone corner") renderer.enabled = zonesVisible && selected;
                }
            }
        }

        void RefreshAssignments()
        {
            var selectedBot = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == selectedId && item.kind == "bot");
            var selectedActivityZone = (packMirror.points ?? Array.Empty<PlacementMirror>()).Any(item => item.id == selectedId && item.kind == "zone");
            var activeZone = selectedActivityZone ? selectedId : selectedBot?.zoneId;
            foreach (var entry in botMarkerMaterials)
            {
                var bot = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == entry.Key);
                entry.Value.color = !string.IsNullOrEmpty(activeZone) && bot?.zoneId == activeZone ?
                    new Color(1f, .75f, .25f) : !string.IsNullOrEmpty(activeZone) ?
                    new Color(.55f, .42f, .32f) : new Color(1f, .34f, .12f);
            }
        }

        void RefreshPatrolVisuals()
        {
            var zones = (packMirror.points ?? Array.Empty<PlacementMirror>()).Where(point => point.kind == "zone").ToArray();
            var rebuilt = false;
            foreach (var id in patrolVisuals.Keys.Where(id => !zones.Any(zone => zone.id == id)).ToArray())
            {
                rebuilt = true;
                foreach (var waypoint in patrolOwners.Where(entry => entry.Value == id).Select(entry => entry.Key).ToArray())
                { markers.Remove(waypoint); markerScales.Remove(waypoint); patrolOwners.Remove(waypoint); }
                Destroy(patrolVisuals[id]); patrolVisuals.Remove(id); patrolSignatures.Remove(id);
            }
            foreach (var zone in zones)
            {
                var waypoints = zone.patrolPoints ?? Array.Empty<PatrolPointMirror>();
                var signature = zone.patrolMode + ";" + string.Join(";", waypoints.Select(point => point.id + ":" + string.Join(",", point.position ?? Array.Empty<float>())));
                if (patrolSignatures.TryGetValue(zone.id, out var current) && current == signature) continue;
                rebuilt = true;
                if (patrolVisuals.TryGetValue(zone.id, out var old))
                {
                    foreach (var waypoint in patrolOwners.Where(entry => entry.Value == zone.id).Select(entry => entry.Key).ToArray())
                    { markers.Remove(waypoint); markerScales.Remove(waypoint); patrolOwners.Remove(waypoint); }
                    Destroy(old);
                }
                var root = new GameObject("Patrol route " + zone.name);
                root.SetActive(zonesVisible);
                patrolVisuals[zone.id] = root; patrolSignatures[zone.id] = signature;
                foreach (var waypoint in waypoints)
                {
                    var dot = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                    dot.name = "Patrol waypoint"; dot.layer = 2;
                    dot.transform.SetParent(root.transform, false);
                    dot.transform.position = V(waypoint.position, Vector3.zero);
                    dot.transform.localScale = Vector3.one * .3f;
                    dot.GetComponent<Renderer>().sharedMaterial = botMaterial;
                    markers[waypoint.id] = dot;
                    markerScales[waypoint.id] = Vector3.one;
                    patrolOwners[waypoint.id] = zone.id;
                }
                var connections = waypoints.Length - 1 + (waypoints.Length > 2 && zone.patrolMode == "loop" ? 1 : 0);
                for (var index = 0; index < connections; index++)
                {
                    var start = V(waypoints[index].position, Vector3.zero);
                    var end = V(waypoints[(index + 1) % waypoints.Length].position, Vector3.zero);
                    var line = GameObject.CreatePrimitive(PrimitiveType.Cube);
                    line.name = "Intended patrol path"; line.layer = 2;
                    line.transform.SetParent(root.transform, false);
                    line.transform.position = (start + end) * .5f;
                    line.transform.rotation = Quaternion.FromToRotation(Vector3.up, end - start);
                    line.transform.localScale = new Vector3(.035f, Vector3.Distance(start, end), .035f);
                    line.GetComponent<Renderer>().sharedMaterial = botMaterial;
                    Destroy(line.GetComponent<Collider>());
                }
            }
            if (rebuilt && patrolOwners.ContainsKey(selectedId)) RebuildGizmo();
        }

        void PositionGizmo()
        {
            if (PositionLightGizmo()) return;
            if (environmentMode && gizmoRoot != null &&
                (!string.IsNullOrEmpty(selectedAddedId) && addedObjects.ContainsKey(selectedAddedId) || selectedNative != null))
            {
                var target = !string.IsNullOrEmpty(selectedAddedId) && addedObjects.TryGetValue(selectedAddedId, out var added)
                    ? added.gameObject.transform : selectedNative.transform;
                var hinge = ActiveGizmoHinge();
                gizmoRoot.transform.position = hinge != null ? target.TransformPoint(hinge.point) : target.position;
                gizmoRoot.transform.rotation = (hinge != null ? hinge.axis != -1 : localAxes) ? target.rotation : Quaternion.identity;
                return;
            }
            if (!markers.TryGetValue(selectedId, out var marker)) return;
            if (zoneMaterials.ContainsKey(selectedId)) marker.transform.localScale = markerScales[selectedId];
            var hasPreview = itemRoot != null && loadedPreviewPointId == selectedId;
            if (hasPreview)
            {
                itemRoot.transform.position = marker.transform.position;
                itemRoot.transform.rotation = marker.transform.rotation;
                itemRoot.transform.localScale = markerScales[selectedId];
            }
            if (lootSupportHeights.TryGetValue(selectedId, out var supportY))
            {
                var bounds = hasPreview ? PreviewBounds(true) : null;
                var pivotOffset = bounds.HasValue ? marker.transform.position.y - bounds.Value.min.y : 0f;
                var position = marker.transform.position;
                position.y = supportY + pivotOffset + .005f;
                marker.transform.position = position;
                if (hasPreview) itemRoot.transform.position = position;
            }
            if (gizmoRoot != null)
            {
                gizmoRoot.transform.position = gizmoMode == "translate" && gravityHandles.TryGetValue(selectedId, out var handlePosition)
                    ? handlePosition : marker.transform.position;
                gizmoRoot.transform.rotation = localAxes ? marker.transform.rotation : Quaternion.identity;
            }
        }

        void UpdateLootPreviewPose(string id)
        {
            if (!itemPreviews.TryGetValue(id, out var preview) || !markers.TryGetValue(id, out var marker)) return;
            preview.root.transform.SetPositionAndRotation(marker.transform.position, marker.transform.rotation);
            preview.root.transform.localScale = markerScales[id];
        }

        void ApplyLootPreviewVisibility()
        {
            foreach (var preview in itemPreviews.Values) preview.root.SetActive(previewVisible && preview.ready);
            RefreshMarkerOpacity();
        }

        void LoadItemPreview(Command command)
        {
            if (!lootMarkerMaterials.ContainsKey(command.id ?? "") || string.IsNullOrWhiteSpace(command.path)) throw new InvalidDataException("Choose a valid loot placement first");
            if (itemPreviews.TryGetValue(command.id, out var existing) && existing.path == command.path) return;
            ClearItemPreview(command.id);
            var preview = new LootPreview { root = new GameObject("Loot item preview " + command.id), path = command.path };
            preview.root.SetActive(false);
            itemPreviews.Add(command.id, preview);
            previewRequests.Add(command.id);
            StartCoroutine(LoadItemPreviewAsync(command.id, preview));
        }

        IEnumerator LoadItemPreviewAsync(string pointId, LootPreview preview)
        {
            var started = Time.realtimeSinceStartup;
            var readManifest = Task.Run(() => File.ReadAllText(preview.path));
            while (!readManifest.IsCompleted) yield return null;
            if (!itemPreviews.TryGetValue(pointId, out var current) || current != preview) yield break;
            if (readManifest.IsFaulted) { ClearItemPreview(pointId); AddDiagnostic("Item preview: " + readManifest.Exception?.GetBaseException().Message); yield break; }
            ItemPreviewManifest manifest = null;
            try { manifest = JsonUtility.FromJson<ItemPreviewManifest>(readManifest.Result); }
            catch (Exception error) { AddDiagnostic("Item preview manifest: " + error.Message); }
            if (manifest?.meshes == null || manifest.meshes.Length == 0) { ClearItemPreview(pointId); AddDiagnostic("Item preview has no meshes."); yield break; }
            var folder = Path.GetDirectoryName(preview.path);
            var failed = false;
            foreach (var part in manifest.meshes)
            {
                var meshPath = Path.Combine(folder, part.file);
                var texturePath = string.IsNullOrEmpty(part.texture) ? null : Path.Combine(folder, part.texture);
                preview.meshes.Add(meshPath);
                if (texturePath != null) preview.textures.Add(texturePath);
                var meshCached = itemMeshCache.TryGetValue(meshPath, out var mesh);
                Texture2D cachedTexture = null;
                var textureCached = texturePath != null && itemTextureCache.TryGetValue(texturePath, out cachedTexture);
                Task<byte[]> meshBytes = meshCached ? null : Task.Run(() => File.ReadAllBytes(meshPath));
                Task<byte[]> textureBytes = null;
                if (texturePath != null && !textureCached) textureBytes = Task.Run(() => File.ReadAllBytes(texturePath));
                while ((meshBytes != null && !meshBytes.IsCompleted) || (textureBytes != null && !textureBytes.IsCompleted)) yield return null;
                if (!itemPreviews.TryGetValue(pointId, out current) || current != preview) yield break;
                if ((meshBytes?.IsFaulted ?? false) || (textureBytes?.IsFaulted ?? false)) { AddDiagnostic("Item preview asset read failed."); failed = true; break; }
                if (!meshCached && !itemMeshCache.TryGetValue(meshPath, out mesh))
                {
                    try { mesh = ReadMesh(meshBytes.Result); }
                    catch (Exception error) { AddDiagnostic("Item preview mesh: " + error.Message); failed = true; break; }
                    itemMeshCache[meshPath] = mesh;
                }
                var material = new Material(environmentMaterial); preview.materials.Add(material);
                if (part.color != null && part.color.Length == 3) material.color = new Color(part.color[0], part.color[1], part.color[2]);
                if (texturePath != null)
                {
                    var texture = cachedTexture;
                    if (!textureCached && !itemTextureCache.TryGetValue(texturePath, out texture))
                    {
                        texture = new Texture2D(2, 2);
                        try
                        {
                            if (!texture.LoadImage(textureBytes.Result, true)) throw new InvalidDataException("Invalid preview texture");
                            itemTextureCache[texturePath] = texture;
                        }
                        catch (Exception error) { Destroy(texture); AddDiagnostic("Item preview texture: " + error.Message); failed = true; break; }
                    }
                    material.mainTexture = texture;
                }
                var obj = new GameObject("Item mesh"); obj.transform.SetParent(preview.root.transform, false);
                obj.AddComponent<MeshFilter>().sharedMesh = mesh;
                obj.AddComponent<MeshRenderer>().sharedMaterial = material;
                yield return null;
            }
            if (!itemPreviews.TryGetValue(pointId, out current) || current != preview) yield break;
            if (failed) { ClearItemPreview(pointId); yield break; }
            preview.ready = true;
            previewRequests.Remove(pointId);
            UpdateLootPreviewPose(pointId);
            preview.root.SetActive(previewVisible);
            if (pointId == selectedId) PositionGizmo();
            RefreshMarkerOpacity();
            lastItemPreviewMs = (Time.realtimeSinceStartup - started) * 1000f;
            AddDiagnostic("Item preview ready in " + lastItemPreviewMs.ToString("0") + " ms.");
        }

        void ClearItemPreview(string id)
        {
            previewRequests.Remove(id);
            if (!itemPreviews.TryGetValue(id, out var preview)) return;
            itemPreviews.Remove(id);
            preview.root.SetActive(false);
            Destroy(preview.root);
            foreach (var material in preview.materials) Destroy(material);
            RefreshMarkerOpacity();
            TrimItemCache(itemMeshCache, itemPreviews.Values.SelectMany(item => item.meshes));
            TrimItemCache(itemTextureCache, itemPreviews.Values.SelectMany(item => item.textures));
        }

        void ClearItemPreviews()
        {
            foreach (var id in itemPreviews.Keys.ToArray()) ClearItemPreview(id);
            previewRequests.Clear();
        }

        void TrimItemCache<T>(Dictionary<string, T> cache, IEnumerable<string> retained) where T : UnityEngine.Object
        {
            if (cache.Count <= 64) return;
            var active = new HashSet<string>(retained);
            foreach (var key in cache.Keys.Where(key => !active.Contains(key)).Take(cache.Count - 64).ToArray())
            { Destroy(cache[key]); cache.Remove(key); }
        }

        void RebuildGizmo()
        {
            EndLightGizmo(false);
            dragging = false;
            ClearDragSurfaceColliders();
            handles.Clear();
            foreach (var material in gizmoMaterials) Destroy(material);
            gizmoMaterials.Clear();
            if (gizmoArrowMesh != null) { Destroy(gizmoArrowMesh); gizmoArrowMesh = null; }
            if (gizmoRingMesh != null) { Destroy(gizmoRingMesh); gizmoRingMesh = null; }
            for (var axis = 0; axis < gizmoAxisMaterials.Length; axis++) gizmoAxisMaterials[axis] = null;
            highlightedAxis = -2;
            if (gizmoRoot != null) Destroy(gizmoRoot);
            gizmoRoot = null;
            if (!TryLightGizmoTarget(out _) && !markers.ContainsKey(selectedId) && !(environmentMode &&
                (CanTransformNative(selectedNative) || !string.IsNullOrEmpty(selectedAddedId) && addedObjects.ContainsKey(selectedAddedId)))) return;
            gizmoRoot = new GameObject("Editor transform gizmo");
            gizmoRoot.layer = 2;
            gizmoRoot.transform.localScale = Vector3.one * GizmoWorldScale;
            PositionGizmo();
            var hinge = ActiveGizmoHinge();
            var uniformScale = gizmoMode == "scale" && TryUniformScaleTarget(out _, out _, out _);
            if (gizmoMode == "scale" && environmentMode && IsContainerPart(selectedNative))
            { Destroy(gizmoRoot); gizmoRoot = null; return; }
            var axes = new[] { Vector3.right, Vector3.up, Vector3.forward };
            for (var axis = 0; !uniformScale && axis < 3; axis++)
            {
                if (hinge != null && axis != (hinge.axis < 0 ? 1 : hinge.axis)) continue;
                var material = new Material(environmentMaterial) { color = gizmoAxisColors[axis] };
                material.renderQueue = (int)RenderQueue.Overlay;
                gizmoMaterials.Add(material);
                gizmoAxisMaterials[axis] = material;
                if (gizmoMode == "rotate")
                {
                    if (gizmoRingMesh == null) gizmoRingMesh = CreateGizmoRingMesh();
                    var ring = new GameObject("Rotation axis ring"); ring.layer = 2;
                    ring.transform.SetParent(gizmoRoot.transform, false);
                    ring.transform.localRotation = Quaternion.FromToRotation(Vector3.forward, axes[axis]);
                    ring.AddComponent<MeshFilter>().sharedMesh = gizmoRingMesh;
                    ring.AddComponent<MeshRenderer>().sharedMaterial = material;
                    for (var part = 0; part < 8; part++)
                    {
                        var angle = part * Mathf.PI * 2 / 8;
                        var point = axis == 0 ? new Vector3(0, Mathf.Cos(angle), Mathf.Sin(angle)) :
                            axis == 1 ? new Vector3(Mathf.Cos(angle), 0, Mathf.Sin(angle)) :
                            new Vector3(Mathf.Cos(angle), Mathf.Sin(angle), 0);
                        var dot = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                        dot.name = "Rotation grab dot"; dot.layer = 2;
                        dot.transform.SetParent(gizmoRoot.transform, false);
                        dot.transform.localPosition = point * .66f;
                        dot.transform.localScale = Vector3.one * .075f;
                        dot.GetComponent<Renderer>().sharedMaterial = material;
                        var hit = dot.GetComponent<SphereCollider>(); hit.radius = 1.15f;
                        handles[hit] = axis;
                    }
                }
                else
                {
                    if (gizmoMode == "scale")
                    {
                        var stem = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                        stem.name = "Scale axis stem"; stem.layer = 2;
                        stem.transform.SetParent(gizmoRoot.transform, false);
                        stem.transform.localPosition = axes[axis] * .38f;
                        stem.transform.localRotation = Quaternion.FromToRotation(Vector3.up, axes[axis]);
                        stem.transform.localScale = new Vector3(.018f, .29f, .018f);
                        stem.GetComponent<Renderer>().sharedMaterial = material;
                        handles[stem.GetComponent<Collider>()] = axis;
                        var handle = GameObject.CreatePrimitive(PrimitiveType.Cube);
                        handle.name = "Scale axis grip";
                        handle.layer = 2;
                        handle.transform.SetParent(gizmoRoot.transform, false);
                        handle.transform.localPosition = axes[axis] * .7f;
                        handle.transform.localScale = Vector3.one * .105f;
                        handle.GetComponent<Renderer>().sharedMaterial = material;
                        handles[handle.GetComponent<Collider>()] = axis;
                    }
                    else
                    {
                        var shaft = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                        shaft.name = "Move axis shaft"; shaft.layer = 2;
                        shaft.transform.SetParent(gizmoRoot.transform, false);
                        // Leave the item itself clear at the center. The old
                        // shaft began almost at the origin and hid small loot.
                        shaft.transform.localPosition = axes[axis] * .42f;
                        shaft.transform.localRotation = Quaternion.FromToRotation(Vector3.up, axes[axis]);
                        shaft.transform.localScale = new Vector3(.022f, .30f, .022f);
                        shaft.GetComponent<Renderer>().sharedMaterial = material;
                        handles[shaft.GetComponent<Collider>()] = axis;
                        if (gizmoArrowMesh == null) gizmoArrowMesh = CreateGizmoArrowMesh();
                        var tip = new GameObject("Move axis arrow"); tip.layer = 2;
                        tip.transform.SetParent(gizmoRoot.transform, false);
                        tip.transform.localPosition = axes[axis] * .73f;
                        tip.transform.localRotation = Quaternion.FromToRotation(Vector3.up, axes[axis]);
                        tip.AddComponent<MeshFilter>().sharedMesh = gizmoArrowMesh;
                        tip.AddComponent<MeshRenderer>().sharedMaterial = material;
                        var tipCollider = tip.AddComponent<SphereCollider>();
                        tipCollider.center = new Vector3(0, .07f, 0); tipCollider.radius = .11f;
                        handles[tipCollider] = axis;
                    }
                }
            }
            if (hinge == null && (gizmoMode != "rotate" || !TryLightGizmoTarget(out _)))
            {
                var center = GameObject.CreatePrimitive(uniformScale ? PrimitiveType.Cube : PrimitiveType.Sphere);
                center.name = uniformScale ? "Uniform scale grip" : "Free move"; center.layer = 2;
                center.transform.SetParent(gizmoRoot.transform, false);
                // The through-wall gizmo draws after the scene. Its free-move
                // handle must blend rather than cover small loaded loot previews.
                var lootHub = !environmentMode && lootMarkerMaterials.ContainsKey(selectedId);
                var material = new Material(lootHub ? zoneBaseMaterial : environmentMaterial)
                {
                    color = lootHub ? new Color(.63f, .64f, .65f, .16f) : new Color(.92f, .88f, .67f)
                };
                material.renderQueue = (int)RenderQueue.Overlay;
                gizmoMaterials.Add(material);
                center.transform.localScale = Vector3.one * (uniformScale ? .24f : .17f);
                center.GetComponent<Renderer>().sharedMaterial = material;
                var collider = center.GetComponent<Collider>();
                if (collider is SphereCollider sphere) sphere.radius = .8f;
                handles[collider] = -1;
            }
            foreach (var part in gizmoRoot.GetComponentsInChildren<Transform>(true)) part.gameObject.layer = GizmoLayer;
            RefreshGizmoVisibility();
        }

        static Mesh CreateGizmoArrowMesh()
        {
            const int sides = 12;
            var vertices = new Vector3[sides + 2];
            vertices[0] = Vector3.up * .16f;
            for (var i = 0; i < sides; i++)
            {
                var angle = i * Mathf.PI * 2f / sides;
                vertices[i + 2] = new Vector3(Mathf.Cos(angle) * .09f, 0, Mathf.Sin(angle) * .09f);
            }
            var triangles = new int[sides * 6];
            for (var i = 0; i < sides; i++)
            {
                var current = i + 2; var next = (i + 1) % sides + 2;
                triangles[i * 6] = 0; triangles[i * 6 + 1] = next; triangles[i * 6 + 2] = current;
                triangles[i * 6 + 3] = 1; triangles[i * 6 + 4] = current; triangles[i * 6 + 5] = next;
            }
            var mesh = new Mesh { name = "Editor move arrow" };
            mesh.vertices = vertices; mesh.triangles = triangles; mesh.RecalculateNormals();
            return mesh;
        }

        static Mesh CreateGizmoRingMesh()
        {
            const int sections = 64, sides = 6;
            var vertices = new Vector3[sections * sides];
            var triangles = new int[sections * sides * 6];
            for (var section = 0; section < sections; section++)
            {
                var angle = section * Mathf.PI * 2f / sections;
                var radial = new Vector3(Mathf.Cos(angle), Mathf.Sin(angle), 0);
                for (var side = 0; side < sides; side++)
                {
                    var rim = side * Mathf.PI * 2f / sides;
                    vertices[section * sides + side] = radial * (.66f + Mathf.Cos(rim) * .012f) + Vector3.forward * (Mathf.Sin(rim) * .012f);
                    var nextSection = ((section + 1) % sections) * sides;
                    var nextSide = (side + 1) % sides;
                    var offset = (section * sides + side) * 6;
                    triangles[offset] = section * sides + side;
                    triangles[offset + 1] = nextSection + side;
                    triangles[offset + 2] = nextSection + nextSide;
                    triangles[offset + 3] = section * sides + side;
                    triangles[offset + 4] = nextSection + nextSide;
                    triangles[offset + 5] = section * sides + nextSide;
                }
            }
            var mesh = new Mesh { name = "Continuous rotation ring" };
            mesh.vertices = vertices; mesh.triangles = triangles; mesh.RecalculateNormals();
            return mesh;
        }

        void HighlightGizmoAxis(int axis)
        {
            if (highlightedAxis == axis) return;
            highlightedAxis = axis;
            for (var i = 0; i < gizmoAxisMaterials.Length; i++)
                if (gizmoAxisMaterials[i] != null)
                    gizmoAxisMaterials[i].color = i == axis
                        ? Color.Lerp(gizmoAxisColors[i], Color.white, .58f)
                        : gizmoAxisColors[i];
        }

        void UpdateGizmo()
        {
            if (environmentMode) { UpdateNativeGizmo(); return; }
            // An axis viewed end-on otherwise paints a solid disk over small
            // loot models. Keep its collider usable and hide only its visual.
            if (view != null && gizmoMode == "translate")
            {
                foreach (var handle in handles)
                {
                    if (handle.Value < 0) continue;
                    var renderer = handle.Key != null ? handle.Key.GetComponent<Renderer>() : null;
                    if (renderer == null) continue;
                    var direction = (localAxes && markers.TryGetValue(selectedId, out var selectedMarker)
                        ? selectedMarker.transform.rotation : Quaternion.identity) *
                        new[] { Vector3.right, Vector3.up, Vector3.forward }[handle.Value];
                    renderer.enabled = loadedPreviewPointId != selectedId ||
                        Mathf.Abs(Vector3.Dot(view.transform.forward, direction)) < .96f;
                }
            }
            if (cameraControl || view == null) return;
            if (Input.GetMouseButtonUp(0))
            {
                if (dragging && patrolOwners.ContainsKey(selectedId) && markers.TryGetValue(selectedId, out var patrolMarker))
                    QueueEvent("patrol-move", selectedId, "", string.Join(",", Vector(patrolMarker.transform.position)));
                dragging = false;
                HighlightGizmoAxis(-2);
                ClearDragSurfaceColliders();
            }
            if (!dragging && IsOverUi()) return;
            if (!markers.TryGetValue(selectedId, out var marker))
            {
                if (Input.GetMouseButtonDown(0) && Physics.Raycast(view.ScreenPointToRay(Input.mousePosition), out var selectionHit, 1000f, ~0))
                {
                    var found = markers.FirstOrDefault(entry => entry.Value.GetComponent<Collider>() == selectionHit.collider);
                    if (!string.IsNullOrEmpty(found.Key)) { Select(found.Key); QueueEvent(patrolOwners.ContainsKey(found.Key) ? "select-patrol" : "select", found.Key); }
                }
                return;
            }
            if (Input.GetMouseButtonDown(0))
            {
                var hits = Physics.RaycastAll(view.ScreenPointToRay(Input.mousePosition), 1000f, ~0)
                    .OrderBy(candidate => candidate.distance).ToArray();
                if (hits.Length == 0) return;
                var handleHit = hits.FirstOrDefault(candidate => handles.ContainsKey(candidate.collider));
                // The gizmo is drawn over all geometry, so a visible handle wins even behind a wall.
                var hit = handleHit.collider != null ? handleHit : hits[0];
                if (!handles.TryGetValue(hit.collider, out dragAxis))
                {
                    HighlightGizmoAxis(-2);
                    var found = markers.FirstOrDefault(entry => entry.Value.GetComponent<Collider>() == hit.collider);
                    if (!string.IsNullOrEmpty(found.Key)) { Select(found.Key); QueueEvent(patrolOwners.ContainsKey(found.Key) ? "select-patrol" : "select", found.Key); }
                    return;
                }
                // Translation starts at the floating handle, rotation still pivots at the loot.
                dragOrigin = gizmoMode == "translate" && gravityHandles.TryGetValue(selectedId, out var anchor)
                    ? anchor : marker.transform.position;
                dragRotation = marker.transform.rotation;
                dragScale = markerScales[selectedId];
                dragDirection = dragAxis < 0 ? Vector3.zero :
                    (localAxes ? marker.transform.rotation : Quaternion.identity) * new[] { Vector3.right, Vector3.up, Vector3.forward }[dragAxis];
                var planeNormal = dragAxis < 0 ? view.transform.forward :
                    gizmoMode == "rotate" ? dragDirection : Vector3.ProjectOnPlane(view.transform.forward, dragDirection);
                if (planeNormal.sqrMagnitude < .0001f && dragAxis >= 0) planeNormal = Vector3.ProjectOnPlane(view.transform.up, dragDirection);
                if (planeNormal.sqrMagnitude < .0001f) return;
                dragPlane = new Plane(planeNormal.normalized, dragOrigin);
                if (!dragPlane.Raycast(view.ScreenPointToRay(Input.mousePosition), out var distance)) return;
                dragStartHit = view.ScreenPointToRay(Input.mousePosition).GetPoint(distance);
                if (gizmoMode == "rotate" && dragAxis >= 0 && (dragStartHit - dragOrigin).sqrMagnitude < .0001f) return;
                dragging = true;
                HighlightGizmoAxis(dragAxis);
                var selectedPoint = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(point => point.id == selectedId);
                dragGravity = (gizmoMode == "translate" || dragAxis < 0) && selectedPoint?.kind == "loot" && selectedPoint.gravity;
                if (dragGravity)
                {
                    BeginGravityLootDrag(dragOrigin, selectedPoint.snapDistance);
                }
            }
            if (!dragging || !Input.GetMouseButton(0)) return;
            var ray = view.ScreenPointToRay(Input.mousePosition);
            if (!dragPlane.Raycast(ray, out var currentDistance)) return;
            var current = ray.GetPoint(currentDistance);
            if (gizmoMode == "translate" || dragAxis < 0)
            {
                var candidatePosition = dragAxis < 0 ? dragOrigin + (current - dragStartHit) :
                    dragOrigin + dragDirection * Vector3.Dot(current - dragStartHit, dragDirection);
                if (dragGravity) MoveGravityLoot(marker.transform, candidatePosition);
                else marker.transform.position = candidatePosition;
            }
            else if (gizmoMode == "scale")
            {
                var next = dragScale;
                next[dragAxis] = Mathf.Max(.01f, dragScale[dragAxis] + Vector3.Dot(current - dragStartHit, dragDirection));
                markerScales[selectedId] = next;
            }
            else
            {
                var initial = dragStartHit - dragOrigin; var final = current - dragOrigin;
                if (final.sqrMagnitude < .0001f) return;
                marker.transform.rotation = Quaternion.AngleAxis(Vector3.SignedAngle(initial, final, dragDirection), dragDirection) * dragRotation;
            }
            PositionGizmo();
        }

        void BeginGravityLootDrag(Vector3 handlePosition, float searchDistance)
        {
            dragGravity = true;
            dragSnapDistance = Mathf.Clamp(searchDistance > 0 ? searchDistance : 3f, .2f, 20f);
            RefreshGravityColliders(handlePosition);
        }

        void RefreshGravityColliders(Vector3 handlePosition)
        {
            ReleaseDragSurfaceColliders();
            dragColliderOrigin = handlePosition;
            dragSurfaceColliders.AddRange(CollectSurfaceColliders(handlePosition, dragSnapDistance + GravityColliderRefresh, true));
            Physics.SyncTransforms();
        }

        RaycastHit GravitySurface(Vector3 handlePosition)
        {
            // Recast from the floating gizmo every step. The first upward-facing
            // surface below it wins, not the one closest to the previous floor.
            var ray = new Ray(handlePosition + Vector3.up * GravitySnapSkin, Vector3.down);
            var length = dragSnapDistance + GravitySnapSkin;
            var count = Physics.RaycastNonAlloc(ray, gravityRayHits, length, EnvironmentRaycastLayers, QueryTriggerInteraction.Ignore);
            var hits = count == gravityRayHits.Length
                ? Physics.RaycastAll(ray, length, EnvironmentRaycastLayers, QueryTriggerInteraction.Ignore)
                : gravityRayHits;
            if (hits != gravityRayHits) count = hits.Length;
            var best = default(RaycastHit);
            for (var index = 0; index < count; index++)
            {
                var hit = hits[index];
                if (hit.normal.y < .55f || (best.collider != null && hit.distance >= best.distance)) continue;
                best = hit;
            }
            return best;
        }

        void MoveGravityLoot(Transform placement, Vector3 handlePosition)
        {
            gravityHandles[selectedId] = handlePosition;
            if ((handlePosition - dragColliderOrigin).sqrMagnitude > GravityColliderRefresh * GravityColliderRefresh)
                RefreshGravityColliders(handlePosition);
            var support = GravitySurface(handlePosition);
            // Over a gap keep the last valid spawn, rather than saving an airborne placement.
            if (support.collider == null) return;
            lootSupportHeights[selectedId] = support.point.y;
            placement.position = new Vector3(handlePosition.x, placement.position.y, handlePosition.z);
        }

        CancellationTokenSource mapLoadCancellation;
        int? loadingCullingMask;
        int previousLoadVsync, previousLoadFps;
        void RestoreLoadSchedule()
        {
            if (!loadingCullingMask.HasValue) return;
            if (view != null) view.cullingMask = loadingCullingMask.Value;
            QualitySettings.vSyncCount = previousLoadVsync;
            Application.targetFrameRate = previousLoadFps;
            loadingCullingMask = null;
        }
        void StopLoadingSchedule()
        {
            mapLoadCancellation?.Cancel();
            mapLoadCancellation = null;
            RestoreLoadSchedule();
        }
        IEnumerator LoadMap(string path, string vanillaPath, string requestedTier, float freeGB)
        {
            var tier = requestedTier == "low" || requestedTier == "balanced" || requestedTier == "high"
                ? requestedTier : AutomaticQuality() == 0 ? "low" : AutomaticQuality() == 1 ? "balanced" : "high";
            if (freeGB > 0 && freeGB < 5) tier = "low";
            if (tier == "high" && (SystemInfo.systemMemorySize < 24576 || Environment.ProcessorCount < 8)) tier = "balanced";
            state = "loading"; // Reject duplicate load requests before the nested coroutine begins.
            previousLoadVsync = QualitySettings.vSyncCount;
            previousLoadFps = Application.targetFrameRate;
            loadingCullingMask = view.cullingMask;
            view.cullingMask = 0; // Do not repeatedly submit a half-built world behind the loading overlay.
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = tier == "low" ? 60 : 120;
            var c = mapLoadCancellation = new CancellationTokenSource();
            Debug.Log("RaidEditor cached load tier: " + tier);
            try { yield return LoadMapCore(path, vanillaPath, tier, c.Token); }
            finally
            {
                if (mapLoadCancellation == c) { mapLoadCancellation = null; RestoreLoadSchedule(); }
                // A canceled worker may still be unwinding; do not dispose its token source here.
                if (!c.IsCancellationRequested) c.Dispose();
            }
        }
        IEnumerator LoadMapCore(string path, string vanillaPath, string tier, CancellationToken cancel)
        {
            ClearMap(); state = "loading"; issue = ""; progress = 0;
            // ClearMap already schedules resource cleanup. Only block before reloading on constrained hardware.
            if (tier == "low") yield return Resources.UnloadUnusedAssets();
            var sliceMs = tier == "high" ? .022 : tier == "balanced" ? .014 : .008;
            var cpu = Environment.ProcessorCount;
            var workers = Math.Max(1, Math.Min(tier == "high" ? 12 : tier == "balanced" ? 5 : 2, Math.Max(1, cpu / 2)));
            var queueCap = tier == "high" ? 96 : tier == "balanced" ? 40 : 12;
            var sliceDeadline = Time.realtimeSinceStartupAsDouble + sliceMs;
            bool SliceExpired() => Time.realtimeSinceStartupAsDouble >= sliceDeadline;
            void NextSlice() { sliceDeadline = Time.realtimeSinceStartupAsDouble + sliceMs; }
            CacheManifest manifest;
            try { manifest = JsonUtility.FromJson<CacheManifest>(File.ReadAllText(path)); }
            catch (Exception error) { state = "error"; issue = error.Message; yield break; }
            if (manifest == null || string.IsNullOrEmpty(manifest.mapId) || manifest.scenes == null || manifest.scenes.Length == 0)
            { state = "error"; issue = "Unsupported or incomplete map cache"; yield break; }
            currentMapId = manifest.mapId;
            currentMapName = string.IsNullOrEmpty(manifest.displayName) ? manifest.mapId : manifest.displayName;
            currentVariant = manifest.variant ?? "";
            ResetAutoDetail();
            ReadVanillaSpawns(vanillaPath);
            var cameraKey = "raid.camera.map." + currentMapId;
            benchmarkSpawn = V(manifest.cameraPosition, new Vector3(0, 12, -25)); benchmarkYaw = manifest.cameraYaw;
            view.transform.position = PlayerPrefs.HasKey(cameraKey + ".x")
                ? new Vector3(PlayerPrefs.GetFloat(cameraKey + ".x"), PlayerPrefs.GetFloat(cameraKey + ".y"), PlayerPrefs.GetFloat(cameraKey + ".z"))
                : V(manifest.cameraPosition, new Vector3(0, 12, -25));
            yaw = PlayerPrefs.GetFloat(cameraKey + ".yaw", manifest.cameraYaw);
            pitch = PlayerPrefs.GetFloat(cameraKey + ".pitch", 0);
            view.transform.rotation = Quaternion.Euler(pitch, yaw, 0);
            totalScenes = manifest.scenes.Length;
            completedScenes = 0;
            if (!manifest.complete)
            {
                var failures = (manifest.failedScenes ?? Array.Empty<SceneFailure>()).Select(item => item.name + ": " + item.reason);
                issue = "PARTIAL MAP: " + string.Join("; ", failures.Concat(manifest.missingScenePaths ?? Array.Empty<string>()).Take(8));
                AddDiagnostic(issue);
            }
            AddDiagnostic("Scene completeness: " + manifest.scenes.Length + " extracted, " +
                (manifest.sceneReferences?.Length ?? manifest.scenes.Length) + " expected; " +
                (manifest.failedScenes?.Length ?? 0) + " failed, " + (manifest.missingScenePaths?.Length ?? 0) + " missing.");
            foreach (var unshipped in manifest.unshippedScenePaths ?? Array.Empty<string>())
                AddDiagnostic("Not in this game build (preset reference the game cannot load): " + unshipped);
            foreach (var summary in manifest.scenes)
                foreach (var empty in summary.rendererAudit?.emptyMeshExamples ?? Array.Empty<EmptyMeshRecord>())
                    AddDiagnostic("Empty native mesh skipped in " + summary.name + ": " + empty.gameObject + " / " + empty.mesh + " (" + empty.assetFile + " #" + empty.pathId + ")");
            var loadTime = Time.realtimeSinceStartup;
            // JsonUtility is safe off the main thread; read the next scene while this one builds.
            Task<SceneManifest> ReadScene(string file) => Task.Run(() => JsonUtility.FromJson<SceneManifest>(File.ReadAllText(file)));
            var nextScene = ReadScene(manifest.scenes[0].path);
            for (var sceneIndex = 0; sceneIndex < manifest.scenes.Length; sceneIndex++)
            {
                var summary = manifest.scenes[sceneIndex];
                SceneManifest scene;
                loadingScene = currentMapName + " scene " + (sceneIndex + 1) + " / " + manifest.scenes.Length;
                loadingStage = "Loading environment geometry";
                loadingOperation = "Reading cached scene data without blocking the viewport.";
                var read = nextScene;
                while (!read.IsCompleted) yield return null;
                if (sceneIndex + 1 < manifest.scenes.Length) nextScene = ReadScene(manifest.scenes[sceneIndex + 1].path);
                try { scene = read.Result; }
                catch (Exception error) { state = "error"; issue = error.GetBaseException().Message; yield break; }
                if (scene.transforms == null || scene.instances == null) { state = "error"; issue = "Incomplete cached scene: " + summary.index; yield break; }
                var parseSceneAt = Time.realtimeSinceStartupAsDouble;
                var metadataRead = !string.IsNullOrEmpty(summary.metadata) && File.Exists(summary.metadata)
                    ? Task.Run(() => JsonUtility.FromJson<NativeSceneIndex>(File.ReadAllText(summary.metadata)), cancel) : null;
                var root = new GameObject(scene.sceneName); sceneRoots.Add(root);
                var transforms = new Dictionary<string, Transform>();
                var sceneStart = Time.realtimeSinceStartup;
                meshesTotal = scene.instances.Select(item => item.mesh).Distinct().Count();
                meshesDone = 0;
                materialsTotal = scene.materials?.Length ?? 0;
                materialsDone = 0;
                loadingOperation = "Reconstructing native transform hierarchy.";
                NextSlice();
                foreach (var source in scene.transforms)
                {
                    var obj = new GameObject("Native transform " + source.id);
                    transforms[source.id] = obj.transform;
                    if (SliceExpired()) { yield return null; NextSlice(); }
                }
                foreach (var source in scene.transforms)
                {
                    var target = transforms[source.id];
                    target.SetParent(transforms.TryGetValue(source.parent, out var parent) ? parent : root.transform, false);
                    target.localPosition = V(source.position, Vector3.zero);
                    target.localRotation = Q(source.rotation);
                    target.localScale = V(source.scale, Vector3.one);
                    if (SliceExpired()) { yield return null; NextSlice(); }
                }
                if (metadataRead != null)
                {
                    while (!metadataRead.IsCompleted) yield return null;
                    try { LoadNativeSceneIndex(summary, metadataRead.Result, transforms); }
                    catch (Exception error) { AddDiagnostic("Native metadata " + summary.index + ": " + error.Message); }
                }
                var indexedAt = Time.realtimeSinceStartupAsDouble;
                var meshRoot = Path.Combine(Path.GetDirectoryName(summary.path), "meshes");
                var textureRoot = Path.Combine(Path.GetDirectoryName(summary.path), "textures");
                var sceneMaterials = scene.materials ?? Array.Empty<SceneMaterial>();
                var textureFiles = sceneMaterials.Where(m => !materials.ContainsKey(m.id) && !string.IsNullOrEmpty(m.texture))
                    .Select(m => m.texture).Distinct().Where(name => !textures.ContainsKey(name)).ToArray();
                // A bounded rolling window overlaps decoding with hierarchy, meshes, and GPU upload.
                // Low keeps Unity native decoding and skips the extra decoded pixel buffers.
                int textureLanes = tier == "high" ? 5 : tier == "balanced" ? 3 : 0;
                const int textureEdge = 2048;
                var textureJobs = new Dictionary<string, Task<RaidCachePng.Image>>();
                int nextTexture = 0;
                void FillTextureJobs()
                {
                    while (nextTexture < textureFiles.Length && textureJobs.Count < textureLanes)
                    {
                        var name = textureFiles[nextTexture++];
                        var fileName = Path.Combine(textureRoot, name);
                        textureJobs[name] = Task.Run(() => RaidCachePng.TryDecode(fileName, textureEdge, cancel), cancel);
                    }
                }
                FillTextureJobs();

                foreach (var source in scene.terrains ?? Array.Empty<SceneTerrain>())
                {
                    if (!transforms.TryGetValue(source.transform, out var parent)) continue;
                    try
                    {
                        var data = ReadTerrain(Path.Combine(Path.GetDirectoryName(summary.path), "terrains", source.file));
                        try { ApplyTerrainLayers(data, source, Path.Combine(Path.GetDirectoryName(summary.path), "terrains")); }
                        catch (Exception error) { AddDiagnostic("Terrain texture warning: " + error.Message); }
                        terrainData.Add(data);
                        var terrainObject = Terrain.CreateTerrainGameObject(data);
                        terrainObject.name = source.name ?? "Native terrain";
                        terrainObject.transform.SetParent(parent, false);
                        var terrain = terrainObject.GetComponent<Terrain>();
                        if (terrainMaterial != null) terrain.materialTemplate = terrainMaterial;
                        terrain.drawTreesAndFoliage = false;
                        terrain.heightmapPixelError = 5;
                        objectCount++;
                    }
                    catch (Exception error) { state = "error"; issue = "Terrain " + source.name + ": " + error.Message; yield break; }
                    yield return null;
                }
                var terrainAt = Time.realtimeSinceStartupAsDouble;
                loadingOperation = "Reconstructing shared meshes.";
                // Background threads read and decode mesh files; only Mesh creation and GPU
                // upload stay on Unity's main thread, in small time-sliced batches.
                var distinctMeshes = scene.instances.Select(item => item.mesh).Distinct().ToArray();
                var pendingMeshes = distinctMeshes.Where(name => !meshes.ContainsKey(name)).ToArray();
                meshesDone = distinctMeshes.Length - pendingMeshes.Length;
                if (pendingMeshes.Length > 0)
                {
                    var parsedMeshes = new BlockingCollection<ParsedMesh>(queueCap);
                    var parseMeshes = Task.Run(() =>
                    {
                        try
                        {
                            Parallel.ForEach(pendingMeshes, new ParallelOptions { MaxDegreeOfParallelism = workers, CancellationToken = cancel }, meshName =>
                            {
                                ParsedMesh result;
                                try { result = new ParsedMesh { name = meshName, data = ParseMesh(File.ReadAllBytes(Path.Combine(meshRoot, meshName))) }; }
                                catch (Exception error) { result = new ParsedMesh { name = meshName, error = error.Message }; }
                                parsedMeshes.Add(result, cancel);
                            });
                        }
                        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
                        finally { parsedMeshes.CompleteAdding(); }
                    });
                    NextSlice();
                    while (!parsedMeshes.IsCompleted)
                    {
                        if (cancel.IsCancellationRequested) yield break;
                        if (!SliceExpired() && parsedMeshes.TryTake(out var parsed))
                        {
                            if (parsed.error != null) { issue = "Mesh " + parsed.name + ": " + parsed.error; AddDiagnostic(issue); }
                            else
                            {
                                try { meshes[parsed.name] = BuildMesh(parsed.data, true); }
                                catch (Exception error) { issue = "Mesh " + parsed.name + ": " + error.Message; AddDiagnostic(issue); }
                            }
                            meshesDone++;
                        }
                        else { yield return null; NextSlice(); }
                    }
                    while (!parseMeshes.IsCompleted) yield return null;
                    if (parseMeshes.IsFaulted) AddDiagnostic("Mesh reader: " + parseMeshes.Exception?.GetBaseException().Message);
                    parsedMeshes.Dispose();
                }
                var meshesAt = Time.realtimeSinceStartupAsDouble;
                loadingStage = "Loading textures and materials";
                loadingOperation = "Uploading native diffuse textures and creating shared materials.";
                int fastTextures = 0;
                NextSlice();
                foreach (var definition in sceneMaterials)
                {
                    if (!materials.ContainsKey(definition.id))
                    {
                        var displayMaterial = new Material(environmentMaterial) { enableInstancing = renderMode != "compatibility" };
                        if (definition.color != null && definition.color.Length == 3)
                            displayMaterial.color = new Color(definition.color[0], definition.color[1], definition.color[2]);
                        if (definition.textureScale != null && definition.textureScale.Length == 2)
                            displayMaterial.mainTextureScale = new Vector2(definition.textureScale[0], definition.textureScale[1]);
                        if (definition.textureOffset != null && definition.textureOffset.Length == 2)
                            displayMaterial.mainTextureOffset = new Vector2(definition.textureOffset[0], definition.textureOffset[1]);
                        if (!string.IsNullOrEmpty(definition.texture))
                        {
                            if (!textures.TryGetValue(definition.texture, out var texture))
                            {
                                if (textureJobs.TryGetValue(definition.texture, out var decoded))
                                {
                                    while (!decoded.IsCompleted) { if (cancel.IsCancellationRequested) yield break; yield return null; NextSlice(); }
                                    textureJobs.Remove(definition.texture);
                                    FillTextureJobs();
                                    if (decoded.Status == TaskStatus.RanToCompletion && decoded.Result != null)
                                    {
                                        var image = decoded.Result;
                                        try
                                        {
                                            texture = new Texture2D(image.width, image.height, TextureFormat.RGBA32, true, false);
                                            texture.SetPixelData(image.rgba, 0);
                                            texture.Apply(true, true);
                                            fastTextures++;
                                        }
                                        catch (Exception uploadError)
                                        {
                                            if (fastTextures == 0) Debug.LogWarning("Cached texture upload used Unity fallback: " + uploadError.Message);
                                            if (texture != null) Destroy(texture);
                                            texture = null;
                                        }
                                    }
                                }
                                if (texture == null)
                                {
                                    try
                                    {
                                        texture = new Texture2D(2, 2);
                                        if (!texture.LoadImage(File.ReadAllBytes(Path.Combine(textureRoot, definition.texture)), true))
                                            throw new InvalidDataException("Unity could not decode the cached image");
                                    }
                                    catch (Exception error)
                                    {
                                        if (texture != null) Destroy(texture);
                                        texture = null; issue = "Texture " + definition.texture + ": " + error.Message; AddDiagnostic(issue);
                                    }
                                }
                                if (texture != null) textures[definition.texture] = texture;

                            }
                            if (texture != null) displayMaterial.mainTexture = texture;
                        }
                        materials[definition.id] = displayMaterial;
                    }
                    materialsDone++;
                    if (SliceExpired()) { yield return null; NextSlice(); }
                }
                var materialsAt = Time.realtimeSinceStartupAsDouble;
                loadingStage = "Creating scene objects and colliders";
                loadingOperation = "Instantiating native renderers and placement surfaces.";
                var instantiated = 0;
                var missingMeshes = 0;
                NextSlice();
                for (var i = 0; i < scene.instances.Length; i++)
                {
                    var source = scene.instances[i];
                    if (!transforms.TryGetValue(source.transform, out var parent)) { missingMeshes++; continue; }
                    if (!meshes.TryGetValue(source.mesh, out var mesh)) { missingMeshes++; continue; }
                    var obj = new GameObject(source.name);
                    obj.transform.SetParent(parent, false);
                    obj.AddComponent<MeshFilter>().sharedMesh = mesh;
                    var renderer = obj.AddComponent<MeshRenderer>();
                    environmentRenderers.Add(renderer);
                    if (Decorative(source.name)) { decorativeRenderers.Add(renderer); renderer.enabled = qualityPreset != 0; }
                    var keys = source.materials != null && source.materials.Length > 0 ? source.materials : new[] { source.material };
                    var meshDecal = (source.name ?? "").IndexOf("decal", StringComparison.OrdinalIgnoreCase) >= 0;
                    renderer.sharedMaterials = keys.Select(key => !string.IsNullOrEmpty(key) && materials.TryGetValue(key, out var material)
                        ? (meshDecal ? MeshDecalMaterial(material) : material) : environmentMaterial).ToArray();
                    if (meshDecal) { renderer.shadowCastingMode = ShadowCastingMode.Off; renderer.receiveShadows = false; }
                    IndexNativeRenderer(summary.index, source.transform, renderer);
                    obj.layer = DetailLayer(renderer.bounds.size);
                    objectCount++;
                    instantiated++;
                    if (SliceExpired()) { progress = (sceneIndex + (float)i / Math.Max(1, scene.instances.Length)) / manifest.scenes.Length; yield return null; NextSlice(); }
                }
                var instancesAt = Time.realtimeSinceStartupAsDouble;
                yield return LoadProjectedDecals(summary, root.transform, transforms);
                Debug.Log($"RaidEditor phase {summary.index}: hierarchy/index={indexedAt - parseSceneAt:0.000}s terrain={terrainAt - indexedAt:0.000}s mesh={meshesAt - terrainAt:0.000}s textures={materialsAt - meshesAt:0.000}s ({fastTextures} parallel) objects={instancesAt - materialsAt:0.000}s decals={Time.realtimeSinceStartupAsDouble - instancesAt:0.000}s");
                completedScenes++;
                sceneLoadStatuses.Add(new SceneLoadStatus { index = summary.index, name = scene.sceneName,
                    expectedRenderers = scene.instances.Length, instantiatedRenderers = instantiated, missingMeshes = missingMeshes });
                if (missingMeshes > 0) issue = "PARTIAL MAP: " + scene.sceneName + " has " + missingMeshes + " missing renderers.";
                AddDiagnostic(scene.sceneName + ": " + instantiated + "/" + scene.instances.Length + " renderers in " + (Time.realtimeSinceStartup - sceneStart).ToString("0.0") + " s" + (missingMeshes > 0 ? "; " + missingMeshes + " failed" : ""));
                Debug.Log("RaidEditor scene " + summary.index + " loaded in " + (Time.realtimeSinceStartup - sceneStart).ToString("0.0") + " seconds; " + scene.instances.Length + " renderers");
            }
            loadingStage = "Initializing editor environment";
            loadingOperation = "Preparing placement controls and selection.";
            if (Physics.Raycast(view.transform.position + Vector3.up * 500, Vector3.down, out var cameraGround, 1000, EnvironmentRaycastLayers)
                && cameraGround.collider is TerrainCollider && view.transform.position.y <= cameraGround.point.y + .5f)
                view.transform.position = new Vector3(view.transform.position.x, cameraGround.point.y + 2f, view.transform.position.z);
            yield return null;
            ApplyWorldPreviews(true);
            IndexSceneTemplates();
            IndexLootContainers();
            ApplyAddedEnvironment();
            RefreshAuthoredLights();
            progress = 1; state = "loaded";
            loadingStage = string.IsNullOrEmpty(issue) ? "Ready" : "Partial map";
            AddDiagnostic(currentMapName + (string.IsNullOrEmpty(issue) ? " ready" : " partially reconstructed") + " in " + (Time.realtimeSinceStartup - loadTime).ToString("0.0") + " seconds.");
            Debug.Log("RaidEditor " + currentMapId + " ready in " + (Time.realtimeSinceStartup - loadTime).ToString("0.0") + " seconds; " + objectCount + " renderers");
        }

        void ApplyTerrainLayers(TerrainData data, SceneTerrain source, string folder)
        {
            if (source.layers == null || source.layers.Length == 0) return;
            var layers = new List<TerrainLayer>();
            foreach (var definition in source.layers)
            {
                var layer = new TerrainLayer();
                terrainLayers.Add(layer);
                if (!string.IsNullOrEmpty(definition.diffuse))
                {
                    var key = "terrain:" + definition.diffuse;
                    if (!textures.TryGetValue(key, out var texture))
                    {
                        texture = new Texture2D(2, 2);
                        texture.LoadImage(File.ReadAllBytes(Path.Combine(folder, definition.diffuse)), false);
                        texture.wrapMode = TextureWrapMode.Repeat;
                        textures[key] = texture;
                    }
                    layer.diffuseTexture = texture;
                }
                layer.tileSize = definition.tileSize != null && definition.tileSize.Length == 2
                    ? new Vector2(definition.tileSize[0], definition.tileSize[1]) : new Vector2(20, 20);
                layers.Add(layer);
            }
            data.terrainLayers = layers.ToArray();
            if (source.alphamapResolution < 16 || source.alphamaps == null || source.alphamaps.Length == 0) return;
            var resolution = source.alphamapResolution;
            data.alphamapResolution = resolution;
            var alpha = new float[resolution, resolution, layers.Count];
            for (var imageIndex = 0; imageIndex < source.alphamaps.Length; imageIndex++)
            {
                var image = new Texture2D(2, 2);
                try
                {
                    image.LoadImage(File.ReadAllBytes(Path.Combine(folder, source.alphamaps[imageIndex])), false);
                    if (image.width != resolution || image.height != resolution) throw new InvalidDataException("Alphamap dimensions differ from terrain data");
                    var pixels = image.GetPixels();
                    for (var y = 0; y < resolution; y++)
                        for (var x = 0; x < resolution; x++)
                        {
                            var color = pixels[y * resolution + x];
                            var first = imageIndex * 4;
                            if (first < layers.Count) alpha[y, x, first] = color.r;
                            if (first + 1 < layers.Count) alpha[y, x, first + 1] = color.g;
                            if (first + 2 < layers.Count) alpha[y, x, first + 2] = color.b;
                            if (first + 3 < layers.Count) alpha[y, x, first + 3] = color.a;
                        }
                }
                finally { Destroy(image); }
            }
            data.SetAlphamaps(0, 0, alpha);
        }

        static TerrainData ReadTerrain(string path)
        {
            using (var reader = new BinaryReader(File.OpenRead(path)))
            {
                if (new string(reader.ReadChars(4)) != "SPTH") throw new InvalidDataException("Invalid terrain cache header");
                var resolution = reader.ReadInt32();
                var size = new Vector3(reader.ReadSingle(), reader.ReadSingle(), reader.ReadSingle());
                if (resolution < 33 || resolution > 4097 || ((resolution - 1) & (resolution - 2)) != 0 || size.x <= 0 || size.y <= 0 || size.z <= 0)
                    throw new InvalidDataException("Invalid terrain dimensions");
                var heights = new float[resolution, resolution];
                for (var y = 0; y < resolution; y++)
                    // Native SPT terrain samples use the lower 15 bits for the 0..1 height range.
                    // Dividing by 65535 places the terrain roughly half its intended height below scene meshes.
                    for (var x = 0; x < resolution; x++) heights[y, x] = Mathf.Clamp01(reader.ReadUInt16() / 32768f);
                var data = new TerrainData { heightmapResolution = resolution, size = size };
                data.SetHeightsDelayLOD(0, 0, heights);
                data.SyncHeightmap();
                return data;
            }
        }

        static Mesh ReadMesh(string path, bool keepReadable) => ReadMesh(File.ReadAllBytes(path), keepReadable);

        static Mesh ReadMesh(byte[] bytes, bool keepReadable = false) => BuildMesh(ParseMesh(bytes), keepReadable);

        sealed class MeshData
        {
            public bool recalculateNormals;
            public Vector3[] vertices, normals;
            public Vector2[] uv;
            public int[][] submeshes;
        }
        sealed class ParsedMesh { public string name, error; public MeshData data; }

        // Pure parsing with no Unity object access, so it can run on background threads.
        static MeshData ParseMesh(byte[] bytes)
        {
            if (bytes.Length < 12) throw new InvalidDataException("Truncated mesh cache header");
            var header = Encoding.ASCII.GetString(bytes, 0, 4);
            if (header != "SPTM" && header != "SPTI" && header != "SPM2") throw new InvalidDataException("Invalid mesh cache header");
            var count = BitConverter.ToInt32(bytes, 4); var indexCount = BitConverter.ToInt32(bytes, 8);
            if (count <= 0 || count > 250000 || indexCount <= 0 || indexCount > (header == "SPM2" ? 128 : 1500000)) throw new InvalidDataException("Invalid mesh size");
            var cursor = 12 + count * 32;
            if (cursor > bytes.Length) throw new InvalidDataException("Truncated vertices in mesh cache");
            // All viewer targets and serialized caches are little-endian. Read contiguous floats
            // rather than doing eight stream operations per vertex.
            var values = System.Runtime.InteropServices.MemoryMarshal.Cast<byte, float>(bytes.AsSpan(12, count * 32));
            var data = new MeshData { vertices = new Vector3[count], normals = new Vector3[count], uv = new Vector2[count], recalculateNormals = header == "SPTI" };
            for (var i = 0; i < count; i++)
            {
                int start = i * 8;
                data.vertices[i] = new Vector3(values[start], values[start + 1], values[start + 2]);
                data.normals[i] = new Vector3(values[start + 3], values[start + 4], values[start + 5]);
                data.uv[i] = new Vector2(values[start + 6], values[start + 7]);
            }
            var grouped = header == "SPM2";
            data.submeshes = new int[grouped ? indexCount : 1][];
            for (var submesh = 0; submesh < data.submeshes.Length; submesh++)
            {
                int length = indexCount;
                if (grouped)
                {
                    if (cursor > bytes.Length - 4) throw new InvalidDataException("Truncated submesh header");
                    length = BitConverter.ToInt32(bytes, cursor); cursor += 4;
                    if (length < 0 || length > 1500000 || length % 3 != 0) throw new InvalidDataException("Invalid submesh size");
                }
                if (cursor > bytes.Length - length * 4) throw new InvalidDataException("Truncated triangle indices");
                var triangles = new int[length];
                Buffer.BlockCopy(bytes, cursor, triangles, 0, length * 4);
                cursor += length * 4;
                data.submeshes[submesh] = triangles;
            }
            return data;
        }

        static Mesh BuildMesh(MeshData data, bool keepReadable)
        {
            var mesh = new Mesh { indexFormat = data.vertices.Length > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            mesh.vertices = data.vertices; mesh.normals = data.normals; mesh.uv = data.uv;
            mesh.subMeshCount = data.submeshes.Length;
            for (var submesh = 0; submesh < data.submeshes.Length; submesh++) mesh.SetTriangles(data.submeshes[submesh], submesh, false);
            if (data.recalculateNormals) mesh.RecalculateNormals();
            // Placement snapping builds collision only near the selected point. Unity still
            // needs CPU mesh data at that moment; releasing it makes every snap ray miss.
            mesh.RecalculateBounds(); mesh.UploadMeshData(!keepReadable); return mesh;
        }

        void Unload()
        {
            StopLoadingSchedule();
            StopAllCoroutines();
            ClearMap();
            loadBegan = 0;
            loadingStage = "Waiting";
            loadingOperation = "Choose a map in the Generation Tool";
            loadingScene = "";
        }

        void ClearMap()
        {
            ResetAutosave();
            CloseHierarchyContext();
            confirmRestoreAllWorld = false;
            ClearVanillaSpawns();
            ClearAuthoredLights();
            ClearNativeObjects();
            visibleScanIndex = visibleScanCount = visibleRenderers = 0;
            if (!string.IsNullOrEmpty(currentMapId) && view != null)
            {
                var key = "raid.camera.map." + currentMapId;
                var position = view.transform.position;
                PlayerPrefs.SetFloat(key + ".x", position.x); PlayerPrefs.SetFloat(key + ".y", position.y); PlayerPrefs.SetFloat(key + ".z", position.z);
                PlayerPrefs.SetFloat(key + ".yaw", yaw); PlayerPrefs.SetFloat(key + ".pitch", pitch);
                PlayerPrefs.Save();
            }
            foreach (var root in sceneRoots) Destroy(root);
            sceneRoots.Clear();
            sceneLoadStatuses.Clear();
            foreach (var data in terrainData) Destroy(data);
            terrainData.Clear();
            foreach (var layer in terrainLayers) Destroy(layer);
            terrainLayers.Clear();
            decorativeRenderers.Clear();
            environmentRenderers.Clear();
            foreach (var mesh in meshes.Values) Destroy(mesh);
            meshes.Clear(); objectCount = 0; progress = 0; state = "idle";
            foreach (var material in meshDecalMaterials.Values) Destroy(material);
            meshDecalMaterials.Clear();
            ClearProjectedDecals();
            foreach (var material in materials.Values) Destroy(material);
            materials.Clear();
            foreach (var texture in textures.Values) Destroy(texture);
            textures.Clear();
            Select("");
            ClearItemPreviews();
            foreach (var marker in markers.Values) Destroy(marker);
            markers.Clear(); markerScales.Clear(); unsyncedCreates.Clear(); unsyncedDeletes.Clear();
            gravityHandles.Clear(); lootSupportHeights.Clear();
            foreach (var material in lootMarkerMaterials.Values) Destroy(material);
            lootMarkerMaterials.Clear();
            foreach (var material in zoneMaterials.Values) Destroy(material);
            zoneMaterials.Clear();
            foreach (var material in zoneEdgeMaterials.Values) Destroy(material);
            zoneEdgeMaterials.Clear();
            foreach (var material in botMarkerMaterials.Values) Destroy(material);
            botMarkerMaterials.Clear();
            foreach (var route in patrolVisuals.Values) Destroy(route);
            patrolVisuals.Clear(); patrolSignatures.Clear();
            patrolOwners.Clear();
            currentMapId = ""; currentMapName = ""; currentVariant = "";
            Resources.UnloadUnusedAssets();
        }

        void OnDestroy()
        {
            listener?.Stop(); Unload(); DisposePerformance();
            foreach (var mesh in itemMeshCache.Values) Destroy(mesh);
            foreach (var texture in itemTextureCache.Values) Destroy(texture);
            itemMeshCache.Clear(); itemTextureCache.Clear();
            foreach (var texture in catalogIcons.Values) Destroy(texture);
            catalogIcons.Clear();
            if (environmentMaterial != null) Destroy(environmentMaterial);
            if (lootMaterial != null) Destroy(lootMaterial);
            if (botMaterial != null) Destroy(botMaterial);
        }
    }
}
