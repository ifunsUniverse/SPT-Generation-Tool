using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    [Serializable] public class WeaponSpawnPartMirror { public string parent, slot, tpl; }
    [Serializable] public class WeaponSpawnBuildMirror { public string baseId, ammoId; public WeaponSpawnPartMirror[] parts; }
    [Serializable] public class PlacementMirror
    {
        public string id, kind, name, sourceId, difficulty, zoneId, notes, patrolMode, placementGroupId, questZoneType;
        public float[] position, rotation, scale, dimensions;
        public float probability;
        public int minQuantity, maxQuantity;
        public bool enabled, gravity;
        public float snapDistance;
        public float placementWeight;
        public ItemPoolMirror[] itemPool;
        public WeaponSpawnBuildMirror weaponBuild;
        public ZoneBehavior behavior;
        public PatrolPointMirror[] patrolPoints;
    }
    [Serializable] public class ZoneBehavior
    {
        public string preset, speed;
        public float idleMin, idleMax, maxExcursion;
        public bool returnToZone, leaveForCombat, resumeAfterCombat;
    }
    [Serializable] public class PatrolPointMirror
    {
        public string id;
        public float[] position, rotation;
        public float waitSeconds;
    }
    [Serializable] public class ItemPoolMirror { public string sourceId; public float weight; public bool enabled; }
    [Serializable] public class GroupMirror { public string id, name, mapId, type, notes; public bool enabled; public float probability; }
    [Serializable] public class AddedEnvironmentMirror
    {
        public string id, name, sourceHash, sourceFile, transform, visualTransform;
        public int sceneIndex;
        public float[] position, rotation, scale;
        public bool enabled;
        public int spawnChance = 100;
        public ContainerSettingsMirror container;
    }
    [Serializable] public class ContainerLootEntryMirror
    {
        public string sourceId;
        public float weight;
        public int minQuantity, maxQuantity;
        public bool enabled;
    }
    [Serializable] public class ContainerSettingsMirror
    {
        public string componentPathId, mode, lockState, requiredKeyId, crateType;
        public float activationChance;
        public int minSelections, maxSelections;
        public ContainerLootEntryMirror[] items;
    }
    [Serializable] public class PackMirror { public string id, name, mapId, selectedId; public bool dirty; public PlacementMirror[] points; public GroupMirror[] groups; public WorldModificationMirror[] worldModifications; public AddedEnvironmentMirror[] addedEnvironment; public AuthoredLightMirror[] authoredLights; }
    [Serializable] public class CatalogEntry { public string id, name, category, keyType; public bool internalTemplate; }
    [Serializable] public class CatalogCategory { public string id, name; }
    [Serializable] public class ViewerCatalog { public CatalogEntry[] items, bots; public CatalogCategory[] categories; }
    [Serializable] public class CatalogIcon { public string id, dataUrl; }
    [Serializable] public class CatalogIcons { public CatalogIcon[] icons; }

    public sealed partial class RaidViewer
    {
        readonly Queue<ViewerEvent> pendingEvents = new Queue<ViewerEvent>();
        readonly Dictionary<string, PlacementMirror> unsyncedCreates = new Dictionary<string, PlacementMirror>();
        readonly Queue<string> diagnosticLines = new Queue<string>();
        readonly Dictionary<string, string> fieldDrafts = new Dictionary<string, string>();
        PackMirror packMirror = new PackMirror { name = "Map placements", points = Array.Empty<PlacementMirror>() };
        ViewerCatalog viewerCatalog = new ViewerCatalog { items = Array.Empty<CatalogEntry>(), bots = Array.Empty<CatalogEntry>() };
        GUIStyle panelStyle, buttonStyle, titleStyle, mutedStyle, rowStyle, selectedStyle, fieldStyle, lootSectionStyle, lootAccentStyle;
        Texture2D darkTexture, lineTexture, activeTexture, progressTexture, trashIcon;
        Rect toolbarRect, hierarchyRect, inspectorRect, sceneHeaderRect, editorFooterRect;
        GUIStyle editorDockStyle, editorBrandStyle, editorLabelStyle, editorSaveStyle, editorSectionStyle, editorButtonStyle, editorRowStyle, editorSelectedStyle;
        Texture2D editorDockTexture, editorRuleTexture, editorSaveTexture, editorFieldTexture, editorDirtyTexture;
        static readonly Color EditorInk = new Color32(229, 232, 220, 255);
        static readonly Color EditorMuted = new Color32(158, 170, 161, 255);
        static readonly Color EditorGreen = new Color32(180, 205, 168, 255);
        static readonly Color EditorGold = new Color32(213, 186, 117, 255);
        Vector2 hierarchyScroll, inspectorScroll, diagnosticScroll, settingsScroll;
        bool hierarchyOpen = true, inspectorOpen = true, diagnosticsOpen, settingsOpen;
        bool lootOpen = true, botOpen = true, zoneOpen = true, questZoneOpen = true, showPerformance = true, showInternalTemplates;
        string hierarchySearch = "", sourceSearch = "", loadingStage = "Waiting", loadingOperation = "Choose a map in the Generation Tool", loadingScene = "";
        string lastLoadingStage = "";
        float loadBegan, extractionProgress, availableMemoryGB, viewerMemoryMB, mouseSensitivity = 2.5f, sprintMultiplier = 3f;
        int completedScenes, totalScenes, meshesDone, meshesTotal, materialsDone, materialsTotal;
        bool usingCache;
        Command extractionStats;
        string lastSchedulerNote = "";
        string uiNotice = "";
        float uiNoticeUntil;
        readonly HashSet<string> unsyncedDeletes = new HashSet<string>();
        string contextDeleteId = "";
        string contextRestoreWorldKey = "";
        bool HierarchyContextOpen => contextDeleteId.Length > 0 || contextRestoreWorldKey.Length > 0;

        void CloseHierarchyContext()
        {
            contextDeleteId = "";
            contextRestoreWorldKey = "";
        }

        void OpenHierarchyContext(string placementId = "", string worldKey = "")
        {
            contextDeleteId = placementId;
            contextRestoreWorldKey = worldKey;
            contextX = Input.mousePosition.x;
            contextY = Screen.height - Input.mousePosition.y;
            GUI.FocusControl(null);
            Event.current.Use();
        }
        float contextX = 38, contextY = 106;
        int hierarchyScope;
        bool vanillaBranchOpen, packBranchOpen = true, worldChangesOpen = true;
        GUIStyle hierarchyCardStyle, hierarchyHeaderStyle, hierarchyRowStyle, hierarchySelectedStyle, hierarchyBadgeStyle, hierarchySearchStyle, hierarchyDeleteStyle;
        Texture2D hierarchyActiveTexture, hierarchyHeaderTexture;
        readonly Dictionary<string, string> hierarchyItemNames = new Dictionary<string, string>(StringComparer.Ordinal);
        float hierarchyWidth = 260, inspectorWidth = 400;
        int lootInspectorTab;
        readonly Dictionary<string, CatalogEntry> lootCatalogById = new Dictionary<string, CatalogEntry>(StringComparer.Ordinal);
        bool itemBrowserOpen, itemBrowserMulti;
        string itemBrowserPointId = "", itemBrowserSearch = "", itemBrowserCategory = "";
        int itemBrowserPage;
        Vector2 itemBrowserCategoryScroll, itemBrowserGridScroll;
        readonly HashSet<string> itemBrowserSelection = new HashSet<string>();
        readonly HashSet<string> requestedCatalogIcons = new HashSet<string>();
        readonly HashSet<string> unavailableCatalogIcons = new HashSet<string>();
        readonly Dictionary<string, Texture2D> catalogIcons = new Dictionary<string, Texture2D>();
        readonly Queue<string> catalogIconOrder = new Queue<string>();
        CatalogEntry[] itemBrowserMatches = Array.Empty<CatalogEntry>();
        bool lootTransformOpen = true, lootSpawnOpen = true;
        int resizingPanel;
        string openToolbarMenu = "";
        Rect toolbarMenuRect;

        bool weaponBuilderOpen;

        void OpenWeaponSpawnBuilder(string id = "")
        {
            if (state != "loaded" || EditorModalOpen || weaponBuilderOpen) return;
            weaponBuilderOpen = true;
            Request("weapon-builder", new RequestArgs { id = id }, reply =>
            {
                weaponBuilderOpen = false;
                if (!reply.ok)
                {
                    uiNotice = "Weapon builder: " + reply.error;
                    uiNoticeUntil = Time.realtimeSinceStartup + 8f;
                }
            });
        }

        void CreateLocalPoint(string kind, WeaponSpawnBuildMirror weaponBuild = null, string weaponName = null)
        {
            if (state != "loaded") return;
            if (weaponBuild != null) SetInteractionMode(false);
            var started = Time.realtimeSinceStartup;
            var count = (packMirror.points ?? Array.Empty<PlacementMirror>()).Count(p => p.kind == kind) + 1;
            var point = new PlacementMirror { id = Guid.NewGuid().ToString("N"), kind = kind,
                name = (kind == "loot" ? "Loot point " : kind == "bot" ? "Bot spawn " : kind == "quest-zone" ? "Quest zone " : "Activity zone ") + count,
                sourceId = weaponBuild?.baseId ?? "", weaponBuild = weaponBuild,
                position = Vector(view.transform.position + view.transform.forward * 4f),
                rotation = new[] { 0f, 0f, 0f }, scale = new[] { 1f, 1f, 1f },
                probability = 100f, minQuantity = 1, maxQuantity = 1, difficulty = "normal", enabled = true,
                gravity = false, snapDistance = 3f,
                questZoneType = kind == "quest-zone" ? "exploration" : null,
                dimensions = IsVolumeKind(kind) ? new[] { PlayerPrefs.GetFloat("raid.zone.width", 10f), PlayerPrefs.GetFloat("raid.zone.height", 3f), PlayerPrefs.GetFloat("raid.zone.depth", 10f) } : null,
                behavior = kind == "zone" ? new ZoneBehavior { preset = "hold", speed = "walk", idleMin = 2, idleMax = 5, maxExcursion = 10, returnToZone = true, leaveForCombat = true, resumeAfterCombat = true } : null,
                patrolPoints = kind == "zone" ? Array.Empty<PatrolPointMirror>() : null, patrolMode = "loop", notes = "" };
            if (weaponBuild != null) point.name = string.IsNullOrWhiteSpace(weaponName) ? "Weapon spawn " + count : weaponName.Trim();
            var points = (packMirror.points ?? Array.Empty<PlacementMirror>()).ToList();
            points.Add(point); packMirror.points = points.ToArray(); packMirror.selectedId = point.id; packMirror.dirty = true;
            unsyncedCreates[point.id] = point;
            SetMarker(new Command { id = point.id, kind = point.kind, name = point.name,
                position = point.position, rotation = point.rotation, scale = point.dimensions ?? point.scale });
            Select(point.id); gizmoMode = "translate"; RebuildGizmo();
            lastMarkerCreationMs = (Time.realtimeSinceStartup - started) * 1000f;
            QueueEvent("create", point.id, "", JsonUtility.ToJson(point));
            AddDiagnostic("Placed " + point.name + " in " + lastMarkerCreationMs.ToString("0.0") + " ms; synchronizing editor pack.");
        }

        void DeleteLocalPoint(string id)
        {
            if (patrolOwners.ContainsKey(id)) { QueueEvent("patrol-delete", id); return; }
            if (string.IsNullOrEmpty(id) || !(packMirror.points ?? Array.Empty<PlacementMirror>()).Any(point => point.id == id)) return;
            packMirror.points = packMirror.points.Where(point => point.id != id).ToArray();
            packMirror.dirty = true;
            unsyncedDeletes.Add(id);
            CloseHierarchyContext();
            RemoveMarker(id);
            if (packMirror.selectedId == id) packMirror.selectedId = "";
            fieldDrafts.Clear();
            QueueEvent("delete", id);
            AddDiagnostic("Deleted custom placement " + id + "; synchronizing editor pack.");
        }

        void InitializeUi()
        {
            moveSpeed = PlayerPrefs.GetFloat("raid.camera.speed", 8f);
            mouseSensitivity = PlayerPrefs.GetFloat("raid.camera.sensitivity", 2.5f);
            sprintMultiplier = PlayerPrefs.GetFloat("raid.camera.sprint", 3f);
            hierarchyOpen = PlayerPrefs.GetInt("raid.panel.hierarchy", 1) != 0;
            inspectorOpen = PlayerPrefs.GetInt("raid.panel.inspector", 1) != 0;
            hierarchyWidth = PlayerPrefs.GetFloat("raid.panel.hierarchy.width", 260);
            inspectorWidth = PlayerPrefs.GetFloat("raid.panel.inspector.width", 400);
            showPerformance = PlayerPrefs.GetInt("raid.performance", 1) != 0;
            showInternalTemplates = PlayerPrefs.GetInt("raid.catalog.internal", 0) != 0;
            markersVisible = PlayerPrefs.GetInt("raid.markers", 1) != 0;
            zonesVisible = PlayerPrefs.GetInt("raid.zones", 1) != 0;
            zoneOpacity = Mathf.Clamp(PlayerPrefs.GetFloat("raid.zone.opacity", .10f), .02f, .4f);
            previewVisible = PlayerPrefs.GetInt("raid.previews", 1) != 0;
            trashIcon = new Texture2D(16, 16, TextureFormat.ARGB32, false) { filterMode = FilterMode.Point };
            for (var y = 0; y < 16; y++) for (var x = 0; x < 16; x++)
            {
                var rim = y == 11 && x >= 3 && x <= 12;
                var handle = y == 13 && x >= 6 && x <= 9;
                var lid = y == 12 && x >= 2 && x <= 13;
                var body = y >= 3 && y <= 10 && (x == 4 || x == 11 || y == 3);
                var slat = y >= 5 && y <= 9 && (x == 7 || x == 9);
                trashIcon.SetPixel(x, y, rim || handle || lid || body || slat ? new Color(.87f, .46f, .40f) : Color.clear);
            }
            trashIcon.Apply();
            AddDiagnostic("Viewer launched. Waiting for map assets.");
        }

        void UpdateLoading(Command command)
        {
            if (loadBegan <= 0) loadBegan = Time.realtimeSinceStartup;
            loadingStage = string.IsNullOrEmpty(command.kind) ? loadingStage : command.kind;
            loadingOperation = string.IsNullOrEmpty(command.name) ? loadingOperation : command.name;
            loadingScene = command.path ?? "";
            extractionProgress = Mathf.Clamp01(command.progress);
            availableMemoryGB = command.availableMemoryGB;
            completedScenes = command.completedScenes;
            totalScenes = command.totalScenes;
            meshesDone = command.meshesDone;
            meshesTotal = command.meshesTotal;
            materialsDone = command.materialsDone;
            materialsTotal = command.materialsTotal;
            usingCache = command.payload == "cache";
            extractionStats = command.scheduler ? command : null;
            if (extractionStats != null && !string.IsNullOrEmpty(command.schedulerNote) && command.schedulerNote != lastSchedulerNote)
            {
                AddDiagnostic("Scheduler: " + command.schedulerNote);
                lastSchedulerNote = command.schedulerNote;
            }
            if (loadingStage != lastLoadingStage)
            {
                RecordStage(lastLoadingStage);
                AddDiagnostic(loadingStage + ": " + loadingOperation);
                lastLoadingStage = loadingStage;
            }
        }

        void AddDiagnostic(string line)
        {
            diagnosticLines.Enqueue(DateTime.Now.ToString("HH:mm:ss") + "  " + line);
            while (diagnosticLines.Count > 30) diagnosticLines.Dequeue();
        }

        void ApplySnapshot(string payload)
        {
            if (string.IsNullOrEmpty(payload)) return;
            var incoming = JsonUtility.FromJson<PackMirror>(payload);
            if (incoming == null || incoming.points == null) return;
            if (incoming.id != packMirror.id)
            {
                CloseHierarchyContext();
                confirmRestoreAllWorld = false;
            }
            if (incoming.groups == null) incoming.groups = Array.Empty<GroupMirror>();
            MergeAuthoredLights(incoming, incoming.id != packMirror.id);
            if (!string.IsNullOrEmpty(incoming.selectedId)) DeselectAuthoredLight();
            foreach (var id in unsyncedCreates.Keys.ToArray())
                if (incoming.points.Any(point => point.id == id)) unsyncedCreates.Remove(id);
            foreach (var id in unsyncedDeletes.ToArray())
                if (!incoming.points.Any(point => point.id == id)) unsyncedDeletes.Remove(id);
            if (unsyncedDeletes.Count > 0)
            {
                incoming.points = incoming.points.Where(point => !unsyncedDeletes.Contains(point.id)).ToArray();
                if (unsyncedDeletes.Contains(incoming.selectedId)) incoming.selectedId = "";
                incoming.dirty = true;
            }
            if (unsyncedCreates.Count > 0)
            {
                incoming.points = incoming.points.Concat(unsyncedCreates.Values.Where(point => !incoming.points.Any(saved => saved.id == point.id))).ToArray();
                incoming.selectedId = selectedId;
                incoming.dirty = true;
            }
            var world = (incoming.worldModifications ?? Array.Empty<WorldModificationMirror>()).ToList();
            foreach (var pending in pendingWorldChanges.ToArray())
            {
                var index = world.FindIndex(change => change.sourceHash + ":" + change.sceneIndex + ":" + change.transform == pending.Key);
                if (index >= 0 && JsonUtility.ToJson(world[index]) == JsonUtility.ToJson(pending.Value)) pendingWorldChanges.Remove(pending.Key);
                else if (index < 0) world.Add(pending.Value);
                else world[index] = pending.Value;
            }
            foreach (var key in pendingWorldRemovals.ToArray())
            {
                if (!world.Any(change => change.sourceHash + ":" + change.sceneIndex + ":" + change.transform == key)) pendingWorldRemovals.Remove(key);
                else world.RemoveAll(change => change.sourceHash + ":" + change.sceneIndex + ":" + change.transform == key);
            }
            incoming.worldModifications = world.ToArray();
            var added = (incoming.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>()).ToList();
            foreach (var pending in pendingAddedChanges.ToArray())
            {
                var index = added.FindIndex(entry => entry.id == pending.Key);
                if (index >= 0 && JsonUtility.ToJson(added[index]) == JsonUtility.ToJson(pending.Value)) pendingAddedChanges.Remove(pending.Key);
                else if (index < 0) added.Add(pending.Value);
                else added[index] = pending.Value;
            }
            foreach (var id in pendingAddedRemovals.ToArray())
            {
                if (!added.Any(entry => entry.id == id)) pendingAddedRemovals.Remove(id);
                else added.RemoveAll(entry => entry.id == id);
            }
            incoming.addedEnvironment = added.ToArray();
            if (environmentMode) incoming.selectedId = "";
            var prior = selectedId;
            foreach (var point in incoming.points)
            {
                if (point.kind != "loot" || point.gravity) continue;
                gravityHandles.Remove(point.id);
                lootSupportHeights.Remove(point.id);
            }
            packMirror = incoming;
            if (!dragging && prior == incoming.selectedId) PositionGizmo();
            ApplyWorldPreviews();
            if (state == "loaded") { ApplyAddedEnvironment(); RefreshAuthoredLights(); }
            RefreshZones();
            RefreshAssignments();
            RefreshPatrolVisuals();
            if (prior != incoming.selectedId)
            {
                fieldDrafts.Clear();
                sourceSearch = "";
                lootInspectorTab = 0;
                inspectorScroll = Vector2.zero;
                weightDragKey = "";
                itemBrowserOpen = false;
                Select(incoming.selectedId);
            }
        }

        void ApplyCatalog(string payload)
        {
            if (string.IsNullOrEmpty(payload)) return;
            var incoming = JsonUtility.FromJson<ViewerCatalog>(payload);
            if (incoming == null) return;
            viewerCatalog = incoming;
            hierarchyItemNames.Clear();
            lootCatalogById.Clear();
            foreach (var item in incoming.items ?? Array.Empty<CatalogEntry>())
                if (item != null && !string.IsNullOrEmpty(item.id))
                {
                    hierarchyItemNames[item.id] = item.name;
                    lootCatalogById[item.id] = item;
                }
            if (viewerCatalog.items == null) viewerCatalog.items = Array.Empty<CatalogEntry>();
            if (viewerCatalog.bots == null) viewerCatalog.bots = Array.Empty<CatalogEntry>();
            if (viewerCatalog.categories == null) viewerCatalog.categories = Array.Empty<CatalogCategory>();
            AddDiagnostic("Catalog ready: " + viewerCatalog.items.Length + " items, " + viewerCatalog.bots.Length + " NPCs.");
        }

        void ApplyCatalogIcons(string payload)
        {
            var result = JsonUtility.FromJson<CatalogIcons>(payload ?? "{}");
            foreach (var icon in result?.icons ?? Array.Empty<CatalogIcon>())
            {
                if (string.IsNullOrEmpty(icon.id) || catalogIcons.ContainsKey(icon.id)) continue;
                if (string.IsNullOrEmpty(icon.dataUrl)) { unavailableCatalogIcons.Add(icon.id); continue; }
                try
                {
                    var comma = icon.dataUrl.IndexOf(',');
                    if (comma < 0 || !icon.dataUrl.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase)) continue;
                    var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                    if (!texture.LoadImage(Convert.FromBase64String(icon.dataUrl.Substring(comma + 1)), true)) { Destroy(texture); continue; }
                    catalogIcons[icon.id] = texture;
                    catalogIconOrder.Enqueue(icon.id);
                    while (catalogIconOrder.Count > 160)
                    {
                        var oldest = catalogIconOrder.Dequeue();
                        if (catalogIcons.TryGetValue(oldest, out var previous)) Destroy(previous);
                        catalogIcons.Remove(oldest); requestedCatalogIcons.Remove(oldest);
                    }
                }
                catch (Exception error) { AddDiagnostic("Item icon unavailable: " + icon.id + " (" + error.GetType().Name + ")"); }
            }
        }

        void QueueEvent(string action, string id = "", string key = "", string value = "")
        {
            if (pendingEvents.Count >= 128) { AddDiagnostic("Action queue full; retry the edit."); return; }
            pendingEvents.Enqueue(new ViewerEvent { action = action, id = id ?? "", key = key ?? "", value = value ?? "" });
        }

        ViewerEvent[] DrainEvents()
        {
            var result = pendingEvents.ToList();
            foreach (var point in unsyncedCreates.Values)
                if (!result.Any(entry => entry.action == "create" && entry.id == point.id))
                    result.Add(new ViewerEvent { action = "create", id = point.id, key = "", value = JsonUtility.ToJson(point) });
            foreach (var id in unsyncedDeletes)
                if (!result.Any(entry => entry.action == "delete" && entry.id == id))
                    result.Add(new ViewerEvent { action = "delete", id = id, key = "", value = "" });
            AddPendingAuthoredLightEvents(result);
            pendingEvents.Clear();
            return result.ToArray();
        }

        bool EventSystemHasTextFocus()
        {
            var focus = GUI.GetNameOfFocusedControl();
            return focus != null && focus.StartsWith("field-", StringComparison.Ordinal);
        }

        bool IsOverUi()
        {
            if (state != "loaded") return true;
            if (itemBrowserOpen || EditorModalOpen) return true;
            var pointer = new Vector2(Input.mousePosition.x, Screen.height - Input.mousePosition.y);
            return settingsOpen || sceneBrowserOpen || interactableBrowserOpen || openToolbarMenu != "" || toolbarRect.Contains(pointer) || sceneHeaderRect.Contains(pointer) || editorFooterRect.Contains(pointer) || (hierarchyOpen && hierarchyRect.Contains(pointer)) || (inspectorOpen && inspectorRect.Contains(pointer));
        }

        Texture2D ColorTexture(Color color)
        {
            var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            texture.SetPixel(0, 0, color);
            texture.Apply();
            return texture;
        }

        void EnsureStyles()
        {
            if (panelStyle != null) return;
            darkTexture = ColorTexture(new Color(.045f, .075f, .08f, .95f));
            lineTexture = ColorTexture(new Color(.10f, .16f, .17f, .98f));
            activeTexture = ColorTexture(new Color(.68f, .69f, .58f, .98f));
            progressTexture = ColorTexture(new Color(.62f, .69f, .48f, 1f));
            panelStyle = new GUIStyle(GUI.skin.box) { padding = new RectOffset(12, 12, 10, 10) };
            panelStyle.normal.background = darkTexture;
            panelStyle.normal.textColor = new Color(.82f, .82f, .72f);
            buttonStyle = new GUIStyle(GUI.skin.button) { fontSize = 12, alignment = TextAnchor.MiddleCenter, padding = new RectOffset(7, 7, 6, 6) };
            buttonStyle.normal.background = lineTexture; buttonStyle.normal.textColor = new Color(.85f, .86f, .77f);
            buttonStyle.hover.background = activeTexture; buttonStyle.hover.textColor = Color.black;
            titleStyle = new GUIStyle(GUI.skin.label) { fontSize = 20, fontStyle = FontStyle.Bold, wordWrap = true };
            titleStyle.normal.textColor = new Color(.86f, .86f, .75f);
            mutedStyle = new GUIStyle(GUI.skin.label) { fontSize = 11, wordWrap = true };
            mutedStyle.normal.textColor = new Color(.61f, .68f, .65f);
            rowStyle = new GUIStyle(buttonStyle) { alignment = TextAnchor.MiddleLeft, wordWrap = true };
            selectedStyle = new GUIStyle(rowStyle); selectedStyle.normal.background = activeTexture; selectedStyle.normal.textColor = Color.black;
            fieldStyle = new GUIStyle(GUI.skin.textField) { fontSize = 12 };
            fieldStyle.normal.textColor = new Color(.93f, .93f, .84f);
            lootSectionStyle = new GUIStyle(rowStyle) { fontSize = 12, fontStyle = FontStyle.Bold, fixedHeight = 30 };
            lootAccentStyle = new GUIStyle(mutedStyle) { fontSize = 12, fontStyle = FontStyle.Bold };
            lootAccentStyle.normal.textColor = new Color(.43f, .82f, .88f);
            editorDockTexture = ColorTexture(new Color32(29, 37, 33, 255));
            editorRuleTexture = ColorTexture(new Color32(55, 66, 58, 255));
            editorSaveTexture = ColorTexture(EditorGreen);
            editorFieldTexture = ColorTexture(new Color32(21, 28, 24, 255));
            editorDockStyle = new GUIStyle(panelStyle)
            {
                border = new RectOffset(), margin = new RectOffset(),
                padding = new RectOffset(15, 15, 10, 10)
            };
            editorDockStyle.normal.background = editorDockTexture;
            editorBrandStyle = new GUIStyle(GUI.skin.label) { fontSize = 15, fontStyle = FontStyle.Bold, clipping = TextClipping.Clip };
            editorBrandStyle.normal.textColor = EditorInk;
            editorLabelStyle = new GUIStyle(GUI.skin.label) { fontSize = 12, clipping = TextClipping.Clip };
            editorLabelStyle.normal.textColor = EditorMuted;
            editorSectionStyle = new GUIStyle(editorLabelStyle) { fontSize = 11, fontStyle = FontStyle.Bold };
            editorSaveStyle = new GUIStyle(buttonStyle) { fontStyle = FontStyle.Bold, border = new RectOffset() };
            editorSaveStyle.normal.background = editorSaveTexture;
            editorSaveStyle.normal.textColor = new Color32(26, 39, 28, 255);
            editorSaveStyle.hover.background = ColorTexture(new Color32(204, 223, 195, 255));
            editorSaveStyle.hover.textColor = editorSaveStyle.normal.textColor;
            editorSaveStyle.active.background = editorSaveTexture;
            editorDirtyTexture = ColorTexture(EditorGold);
            editorButtonStyle = new GUIStyle(buttonStyle) { border = new RectOffset() };
            editorButtonStyle.normal.background = ColorTexture(new Color32(39, 51, 43, 255));
            editorButtonStyle.normal.textColor = EditorInk;
            editorButtonStyle.hover.background = ColorTexture(new Color32(58, 71, 60, 255));
            editorButtonStyle.hover.textColor = EditorInk;
            editorButtonStyle.active.background = editorButtonStyle.hover.background;
            editorButtonStyle.active.textColor = EditorInk;
            editorRowStyle = new GUIStyle(editorButtonStyle) { alignment = TextAnchor.MiddleLeft, wordWrap = true };
            editorSelectedStyle = new GUIStyle(editorRowStyle);
            editorSelectedStyle.normal.background = ColorTexture(new Color32(61, 77, 56, 255));
            editorSelectedStyle.normal.textColor = EditorGreen;
            editorSelectedStyle.hover.background = editorSelectedStyle.normal.background;
            editorSelectedStyle.hover.textColor = EditorGreen;
            hierarchyCardStyle = new GUIStyle(editorDockStyle) {
                padding = new RectOffset(6, 6, 3, 3), margin = new RectOffset(0, 0, 0, 6)
            };
            hierarchyCardStyle.normal.background = ColorTexture(new Color32(37, 50, 41, 255));
            hierarchyActiveTexture = ColorTexture(new Color32(59, 78, 54, 255));
            hierarchyHeaderTexture = ColorTexture(new Color32(42, 56, 46, 255));
            hierarchyHeaderStyle = new GUIStyle(editorRowStyle) {
                clipping = TextClipping.Clip, wordWrap = false, fontStyle = FontStyle.Bold, padding = new RectOffset(4, 2, 0, 0)
            };
            hierarchyHeaderStyle.normal.background = null;
            hierarchyRowStyle = new GUIStyle(hierarchyHeaderStyle) { fontStyle = FontStyle.Normal };
            hierarchySelectedStyle = new GUIStyle(hierarchyHeaderStyle);
            hierarchySelectedStyle.normal.textColor = EditorGreen;
            hierarchyBadgeStyle = new GUIStyle(editorLabelStyle) { alignment = TextAnchor.MiddleCenter, fontSize = 10 };
            hierarchySearchStyle = new GUIStyle(fieldStyle) {
                border = new RectOffset(), padding = new RectOffset(8, 8, 4, 4)
            };
            hierarchySearchStyle.normal.background = editorFieldTexture;
            hierarchySearchStyle.focused.background = editorFieldTexture;
            hierarchyDeleteStyle = new GUIStyle(editorButtonStyle);
            hierarchyDeleteStyle.normal.background = ColorTexture(new Color32(62, 41, 37, 255));
            hierarchyDeleteStyle.normal.textColor = new Color32(236, 190, 176, 255);
        }

        bool ToolButton(string text, bool active = false, params GUILayoutOption[] options)
        {
            var previous = GUI.backgroundColor;
            if (active) GUI.backgroundColor = new Color(.75f, .8f, .61f);
            var clicked = GUILayout.Button(text, active ? selectedStyle : buttonStyle, options);
            GUI.backgroundColor = previous;
            return clicked;
        }

        void ProgressBar(float amount, string label)
        {
            GUILayout.Label(label + "  " + Mathf.RoundToInt(Mathf.Clamp01(amount) * 100) + "%", mutedStyle);
            var track = GUILayoutUtility.GetRect(10, 8, GUILayout.ExpandWidth(true));
            GUI.DrawTexture(track, lineTexture);
            var fill = track; fill.width *= Mathf.Clamp01(amount);
            if (fill.width > 0) GUI.DrawTexture(fill, progressTexture);
        }

        void OnGUI()
        {
            guiWatch.Restart();
            OnGUICore();
            guiMs += guiWatch.Elapsed.TotalMilliseconds;
        }

        void OnGUICore()
        {
            EnsureStyles();
            EnsureMenuStyles();
            if (state == "loaded") { if (itemBrowserOpen) DrawItemBrowser(); else DrawThemedEditor(); DrawEditorModals(); }
            else if (workspaceActive || state == "loading" || state == "error") DrawLoading();
            else DrawMenu();
        }

        static string Duration(float seconds)
        {
            var total = Mathf.Max(0, Mathf.RoundToInt(seconds));
            return total >= 3600 ? (total / 3600) + " h " + (total % 3600 / 60).ToString("00") + " m" : total >= 60 ? (total / 60) + " m " + (total % 60).ToString("00") + " s" : total + " s";
        }

        void DrawExtractionStats(Command stats)
        {
            GUILayout.Space(6);
            GUILayout.Label("PARALLEL EXTRACTION  /  " + (stats.performanceMode ?? "").ToUpperInvariant(), mutedStyle);
            GUILayout.Label("CPU " + Mathf.RoundToInt(stats.cpuPercent) + "%     Workers " + stats.activeWorkers + " active / " + stats.targetWorkers + " target / " + stats.maxWorkers + " max" +
                "     Jobs " + stats.completedJobs + " done · " + stats.pendingJobs + " pending · " + stats.totalJobs + " total", mutedStyle);
            GUILayout.Label("Throughput " + stats.throughputPerMinute.ToString("0.0") + " scenes/min     Worker memory " + (stats.extractionMemoryMB / 1024f).ToString("0.00") + " GB" +
                "     Cache " + stats.cacheHits + " hits / " + stats.cacheMisses + " misses", mutedStyle);
            GUILayout.Label("Elapsed " + Duration(stats.elapsedSeconds) + "     Remaining " + (stats.etaSeconds >= 0 ? "about " + Duration(stats.etaSeconds) : "estimating…"), mutedStyle);
            if (!string.IsNullOrEmpty(stats.schedulerNote)) GUILayout.Label(stats.schedulerNote, GUI.skin.label);
        }

        void EditorRule()
        {
            var rect = GUILayoutUtility.GetRect(1, 1, GUILayout.ExpandWidth(true));
            GUI.DrawTexture(rect, editorRuleTexture);
        }

        string EditorMapLabel => workspaceActive && !string.IsNullOrEmpty(workspaceLocation)
            ? workspaceLocation : (string.IsNullOrEmpty(currentMapName) ? "Map" : currentMapName);

        void DrawEditorPanelHeader(string label, bool left)
        {
            GUILayout.BeginHorizontal();
            GUILayout.Label(label, editorBrandStyle, GUILayout.ExpandWidth(true), GUILayout.Height(27));
            if (ToolButton(left ? "<" : ">", false, GUILayout.Width(28), GUILayout.Height(25)))
            {
                if (left) { hierarchyOpen = false; SaveViewerInt("raid.panel.hierarchy", 0); }
                else { inspectorOpen = false; SaveViewerInt("raid.panel.inspector", 0); }
            }
            GUILayout.EndHorizontal();
            GUILayout.Space(5); EditorRule(); GUILayout.Space(8);
        }

        void DrawThemedEditor()
        {
            var originalButton = buttonStyle;
            var originalRow = rowStyle;
            var originalSelection = selectedStyle;
            buttonStyle = editorButtonStyle;
            rowStyle = editorRowStyle;
            selectedStyle = editorSelectedStyle;
            try { DrawEditor(); }
            finally
            {
                buttonStyle = originalButton;
                rowStyle = originalRow;
                selectedStyle = originalSelection;
            }
        }

        void DrawEditor()
        {
            var available = Mathf.Max(520, Screen.width - 360);
            hierarchyWidth = Mathf.Clamp(hierarchyWidth, 205, Mathf.Min(440, available * .48f));
            var inspectorMax = Mathf.Min(480, available * .48f);
            var selectedLoot = (packMirror.points ?? Array.Empty<PlacementMirror>()).Any(point => point.id == selectedId && point.kind == "loot");
            inspectorWidth = Mathf.Clamp(inspectorWidth, Mathf.Min(selectedLoot ? 380 : 260, inspectorMax), inspectorMax);
            const float dockTop = 105, footerHeight = 34;
            toolbarRect = new Rect(0, 0, Screen.width, dockTop);
            var bodyHeight = Mathf.Max(1, Screen.height - dockTop - footerHeight);
            hierarchyRect = new Rect(0, dockTop, hierarchyWidth, bodyHeight);
            inspectorRect = new Rect(Screen.width - inspectorWidth, dockTop, inspectorWidth, bodyHeight);
            var sceneLeft = hierarchyOpen ? hierarchyRect.xMax : 38;
            var sceneRight = inspectorOpen ? inspectorRect.xMin : Screen.width - 38;
            sceneHeaderRect = new Rect(sceneLeft, dockTop, Mathf.Max(1, sceneRight - sceneLeft), 35);
            editorFooterRect = new Rect(0, Screen.height - footerHeight, Screen.width, footerHeight);
            var popupWasOpen = openToolbarMenu != "";
            var popupEvent = Event.current;
            var popupInput = popupEvent.isMouse || popupEvent.isKey ||
                popupEvent.type == EventType.ScrollWheel || popupEvent.type == EventType.ContextClick;
            GUI.enabled = !cameraControl && !EditorModalOpen;
            GUI.DrawTexture(toolbarRect, editorDockTexture);
            GUI.DrawTexture(new Rect(0, 54, Screen.width, 1), editorRuleTexture);
            GUI.DrawTexture(new Rect(0, dockTop - 1, Screen.width, 1), editorRuleTexture);
            GUILayout.BeginArea(new Rect(15, 9, Screen.width - 30, 40));
            GUILayout.BeginHorizontal();
            GUILayout.BeginVertical(GUILayout.Width(139));
            GUILayout.Label("RAID EDITOR", editorBrandStyle, GUILayout.Height(21));
            GUILayout.Label("BLACKWOOD STUDIO", editorSectionStyle, GUILayout.Height(16));
            GUILayout.EndVertical();
            GUILayout.Label(EditorMapLabel + "   /", editorLabelStyle, GUILayout.MaxWidth(180), GUILayout.Height(29));
            var packName = fieldDrafts.TryGetValue("pack-name", out var draftedName) ? draftedName : packMirror.name ?? "Map placements";
            GUI.SetNextControlName("field-pack-name");
            var nextName = GUILayout.TextField(packName, fieldStyle, GUILayout.Width(Screen.width < 960 ? 142 : 200), GUILayout.Height(27));
            if (nextName != packName) { fieldDrafts["pack-name"] = nextName; QueueEvent("pack-name", "", "", nextName); }
            GUILayout.FlexibleSpace();
            var mark = GUILayoutUtility.GetRect(6, 27, GUILayout.Width(6), GUILayout.Height(27));
            GUI.DrawTexture(new Rect(mark.x, mark.y + 12, 5, 5), packMirror.dirty ? editorDirtyTexture : editorSaveTexture);
            GUILayout.Label(packMirror.dirty ? "Unsaved changes" : autosavedPack == packMirror.id && autosavedPack.Length != 0 ? "Draft autosaved" : "No pending changes", editorLabelStyle, GUILayout.Height(27));
            if (GUILayout.Button("Save Pack", editorSaveStyle, GUILayout.Width(96), GUILayout.Height(29))) QueueEvent("save");
            GUILayout.EndHorizontal();
            GUILayout.EndArea();

            var compact = Screen.width < 1120;
            GUILayout.BeginArea(new Rect(15, 63, Screen.width - 30, 34));
            GUILayout.BeginHorizontal();
            ToolbarMenuButton("File", 50);
            ToolbarMenuButton("Add", 96, "Add Spawn");
            ToolbarMenuButton("Environment", compact ? 66 : 108, compact ? "World" : "Environment");
            ToolbarMenuButton("View", 57);
            ToolbarMenuButton("Tools", 57);
            GUILayout.Space(6);
            ToolbarMenuButton("Mode", compact ? 100 : 128,
                compact ? (environmentMode ? "Environment" : "Placement") : (environmentMode ? "Mode: Environment" : "Mode: Placement"));
            GUILayout.Space(6);
            if (ToolButton(sceneScanActive ? "End scan [" + EndSceneScanKey + "]" : "Scan Scene [" + StartSceneScanKey + "]", sceneScanActive, GUILayout.Width(compact ? 101 : 117)))
            { if (sceneScanActive) StopSceneScan(); else if (!StartSceneScan()) NotifySceneScanUnavailable(); }
            GUILayout.Space(6);
            if (ToolButton("1 Move", gizmoMode == "translate", GUILayout.Width(54))) SetMode("translate");
            if (ToolButton("2 Rotate", gizmoMode == "rotate", GUILayout.Width(60))) SetMode("rotate");
            if (ToolButton("3 Scale", gizmoMode == "scale", GUILayout.Width(54))) SetMode("scale");
            if (ToolButton(localAxes ? "Local" : "World", localAxes, GUILayout.Width(53))) { localAxes = !localAxes; RebuildGizmo(); QueueEvent("axes", "", "", localAxes ? "local" : "world"); }
            GUILayout.Space(6);
            if (ToolButton("Undo", false, GUILayout.Width(48))) QueueEvent("undo");
            if (ToolButton("Redo", false, GUILayout.Width(48))) QueueEvent("redo");
            GUILayout.FlexibleSpace();
            GUILayout.EndHorizontal();
            GUILayout.EndArea();

            GUI.DrawTexture(sceneHeaderRect, editorDockTexture);
            GUI.DrawTexture(new Rect(sceneHeaderRect.x, sceneHeaderRect.yMax - 1, sceneHeaderRect.width, 1), editorRuleTexture);
            GUI.Label(new Rect(sceneHeaderRect.x + 15, sceneHeaderRect.y + 7, 105, 22), "Scene View", editorBrandStyle);
            if (sceneHeaderRect.width >= 235)
                GUI.Label(new Rect(sceneHeaderRect.xMax - 97, sceneHeaderRect.y + 8, 92, 22), "Perspective", editorLabelStyle);
            if (sceneScanActive && sceneHeaderRect.width >= 390)
                GUI.Label(new Rect(sceneHeaderRect.x + 123, sceneHeaderRect.y + 8, sceneHeaderRect.width - 225, 22),
                    "Scan active  /  " + sceneScanOutlineCount + " nearby outlines  /  Click to inspect", editorLabelStyle);

            if (popupInput && (popupWasOpen || openToolbarMenu != ""))
            {
                // The body must never see this event, including its raw type.
                // Dismiss on release so the click cannot split across layers.
                if (openToolbarMenu != "" && popupEvent.type != EventType.Used)
                {
                    if (toolbarMenuRect.Contains(popupEvent.mousePosition))
                        DrawToolbarMenu();
                    else if (!toolbarRect.Contains(popupEvent.mousePosition) && popupEvent.type == EventType.MouseUp)
                    {
                        openToolbarMenu = "";
                        GUIUtility.hotControl = 0;
                    }
                }
                if (popupEvent.type != EventType.Used) popupEvent.Use();
                GUI.enabled = true;
                return;
            }

            var browserOwnsInput = interactableBrowserOpen && popupInput;
            if (browserOwnsInput) GUI.enabled = false;
            if (!browserOwnsInput && HierarchyContextOpen && Event.current.type == EventType.MouseDown &&
                Event.current.button == 0 && !HierarchyContextRect().Contains(Event.current.mousePosition))
            {
                CloseHierarchyContext();
                Event.current.Use();
            }
            if (hierarchyOpen)
            {
                // The popup draws last; prevent its mouse clicks activating rows underneath.
                var contextOwnsClick = HierarchyContextOpen && Event.current.isMouse &&
                    Event.current.button == 0 && HierarchyContextRect().Contains(Event.current.mousePosition);
                if (contextOwnsClick || browserOwnsInput) GUI.enabled = false;
                DrawHierarchy();
                GUI.enabled = !cameraControl && !EditorModalOpen && !browserOwnsInput;
            }

            else if (GUI.Button(new Rect(2, 106, 34, 34), ">", buttonStyle)) { hierarchyOpen = true; SaveViewerInt("raid.panel.hierarchy", 1); }
            if (inspectorOpen) DrawInspector();
            else if (GUI.Button(new Rect(Screen.width - 36, 106, 34, 34), "<", buttonStyle)) { inspectorOpen = true; SaveViewerInt("raid.panel.inspector", 1); }
            if (!browserOwnsInput) ResizePanels();
            if (sceneBrowserOpen) DrawSceneBrowser();
            GUI.enabled = !cameraControl && !EditorModalOpen;
            DrawInteractableBrowser();
            GUI.enabled = !cameraControl && !EditorModalOpen;
            if (openToolbarMenu != "") DrawToolbarMenu();
            GUI.enabled = true;
            DrawZoneLabels();
            DrawLightShapeGizmo();
            DrawAuthoredLightMarkers();
            GUI.DrawTexture(editorFooterRect, editorDockTexture);
            GUI.DrawTexture(new Rect(0, editorFooterRect.y, Screen.width, 1), editorRuleTexture);
            GUI.DrawTexture(new Rect(16, editorFooterRect.y + 15, 5, 5), editorSaveTexture);
            GUI.Label(new Rect(30, editorFooterRect.y + 7, 210, 20), cameraControl ? "Navigation   /   Esc to release" : "Editor ready", editorLabelStyle);
            GUI.Label(new Rect(240, editorFooterRect.y + 7, 270, 20), "Middle click to fly  /  F5 Placement or Environment", editorLabelStyle);
            if (Screen.width > 1060)
                GUI.Label(new Rect(Screen.width - 557, editorFooterRect.y + 7, 542, 20), "Verified lights and world edits deploy after Save Pack", editorLabelStyle);
            else
                GUI.Label(new Rect(Screen.width - 251, editorFooterRect.y + 7, 236, 20),
                    new GUIContent("Verified edits deploy on save", "Lights, supported containers and doors deploy when the pack passes validation."), editorLabelStyle);
            if (Time.realtimeSinceStartup < uiNoticeUntil)
                GUI.Box(new Rect(Screen.width / 2f - 270, Screen.height - 85, 540, 32), uiNotice, panelStyle);
            if (showPerformance) DrawPerformanceOverlay();
            GUI.enabled = !cameraControl && !EditorModalOpen;
            DrawHierarchyContext();
            GUI.enabled = true;
        }

        void NotifySceneScanUnavailable()
        {
            uiNotice = "No indexed scene objects are available to scan.";
            uiNoticeUntil = Time.realtimeSinceStartup + 4f;
        }

        void ToolbarMenuButton(string label, float width, string display = null)
        {
            var active = openToolbarMenu == label;
            var row = GUILayoutUtility.GetRect(width, 27, GUILayout.Width(width), GUILayout.Height(27));
            if (GUI.Button(row, (display ?? label) + " v", active ? selectedStyle : buttonStyle))
            {
                openToolbarMenu = active ? "" : label;
                CloseHierarchyContext();
                GUI.FocusControl(null);
            }
            if (openToolbarMenu == label && Event.current.type != EventType.Layout)
                toolbarMenuRect = new Rect(Mathf.Clamp(15 + row.x, 0, Mathf.Max(0, Screen.width - 245)), toolbarRect.yMax, 245,
                    ToolbarMenuHeight(label));
        }

        int toolbarMenuRow;
        void MenuAction(string label, bool available, Action action, bool selected = false)
        {
            var menuEnabled = GUI.enabled;
            GUI.enabled = available && menuEnabled;
            var row = new Rect(toolbarMenuRect.x + 8, toolbarMenuRect.y + 8 + toolbarMenuRow++ * 31,
                toolbarMenuRect.width - 16, 29);
            if (GUI.Button(row, label, selected ? selectedStyle : buttonStyle)) { openToolbarMenu = ""; action(); }
            GUI.enabled = menuEnabled;
        }

        bool DrawViewSwitch(Rect row, string label, bool enabled)
        {
            // One hit target includes the label and the switch, with explicit state text.
            var clicked = GUI.Button(row, GUIContent.none, buttonStyle);
            GUI.Label(new Rect(row.x + 8f, row.y, row.width - 64f, row.height), label);
            var track = new Rect(row.xMax - 49f, row.y + 3f, 43f, row.height - 6f);
            GUI.Label(track, enabled ? "On" : "Off", enabled ? selectedStyle : buttonStyle);
            return clicked;
        }

        void MenuSwitch(string label, bool enabled, Action action)
        {
            var row = new Rect(toolbarMenuRect.x + 8, toolbarMenuRect.y + 8 + toolbarMenuRow++ * 31,
                toolbarMenuRect.width - 16, 29);
            if (DrawViewSwitch(row, label, enabled)) action();
        }

        static float ToolbarMenuHeight(string menu)
        {
            var rows = menu == "File" ? 5 : menu == "Add" ? 8 : menu == "Environment" ? 9 : menu == "View" ? 6 : menu == "Mode" ? 2 : 4;
            return rows * 31 + 16;
        }

        void DrawToolbarMenu()
        {
            GUI.DrawTexture(toolbarMenuRect, editorRuleTexture);
            GUI.DrawTexture(new Rect(toolbarMenuRect.x + 1, toolbarMenuRect.y + 1, toolbarMenuRect.width - 2, toolbarMenuRect.height - 2), editorDockTexture);
            toolbarMenuRow = 0;
            switch (openToolbarMenu)
            {
                case "Mode":
                    MenuAction("Placement", true, () => SetInteractionMode(false), !environmentMode);
                    MenuAction("Environment", true, () => SetInteractionMode(true), environmentMode);
                    break;
                case "File":
                    MenuAction("Save pack", true, () => QueueEvent("save"));
                    MenuAction("Save as new pack…", true, () => { saveAsOpen = true; saveAsError = ""; saveAsName = (packMirror.name ?? "Raid pack") + " copy"; if (packsData == null) RefreshPacks(); });
                    MenuAction("Exit to map picker", true, () => RequestLeave("picker"));
                    MenuAction("Return to main menu", true, () => RequestLeave("menu"));
                    MenuAction("Exit editor", true, () => RequestLeave("exit")); break;
                case "Add":
                    MenuAction("Weapon spawn", true, () => OpenWeaponSpawnBuilder());
                    MenuAction("Loot point", !environmentMode, () => CreateLocalPoint("loot"));
                    MenuAction("Bot point", !environmentMode, () => CreateLocalPoint("bot"));
                    MenuAction("Activity zone", !environmentMode, () => CreateLocalPoint("zone"));
                    MenuAction("Quest zone", !environmentMode, () => CreateLocalPoint("quest-zone"));
                    MenuAction("Point light", AuthoredLights.Length < MaxAuthoredLights, () => CreateAuthoredLight("point"));
                    MenuAction("Spot light", AuthoredLights.Length < MaxAuthoredLights, () => CreateAuthoredLight("spot"));
                    MenuAction("Reconstructed scene object", sceneTemplates.Count > 0, () => { sceneBrowserOpen = true; sceneBrowserPreview = null; });
                    MenuAction("Interactable object (" + interactableTypes.Count + " types)", interactableTypes.Count > 0, OpenInteractableBrowser); break;
                case "Environment":
                    MenuAction("Select native object", true, () => { DeselectAuthoredLight(); SetInteractionMode(true); });
                    MenuAction("Interactable object browser", interactableTypes.Count > 0, OpenInteractableBrowser);
                    MenuAction("Scan for blockers", true, StartNearbyBlockerScan);
                    MenuAction("Show blocker results", blockerHits.Count > 0, () => { blockerScanOpen = true; hierarchyOpen = true; });
                    MenuAction("Remove selected object", selectedNative != null && selectedNative.door == null && selectedNative.renderers.Count > 0, () => ChangeStaticWorldState("removed"));
                    MenuAction("Disable selected object", selectedNative != null && selectedNative.door == null && selectedNative.renderers.Count > 0, () => ChangeStaticWorldState("disabled"));
                    MenuAction("Enable selected object", selectedNative != null && selectedNative.door == null && selectedNative.renderers.Count > 0, () => ChangeStaticWorldState("enabled"));
                    MenuAction("Duplicate selected object", CanTransformNative(selectedNative), () => AddSceneObject(selectedNative));
                    MenuAction("Restore original state", selectedNative != null, () => { if (selectedNative.door != null) ChangeWorldState(restore: true); else ChangeStaticWorldState("original"); }); break;
                case "View":
                    MenuSwitch("Markers", markersVisible, ToggleMarkers);
                    MenuSwitch("Zones", zonesVisible, ToggleZones);
                    MenuSwitch("Item previews", previewVisible, TogglePreview);
                    MenuSwitch("Blocker outlines", showBlockerVisuals, () => SetBlockerOutlines(!showBlockerVisuals));
                    MenuSwitch("Hierarchy", hierarchyOpen, () => { hierarchyOpen = !hierarchyOpen; SaveViewerInt("raid.panel.hierarchy", hierarchyOpen ? 1 : 0); });
                    MenuSwitch("Inspector", inspectorOpen, () => { inspectorOpen = !inspectorOpen; SaveViewerInt("raid.panel.inspector", inspectorOpen ? 1 : 0); }); break;
                case "Tools":
                    MenuAction("Snap to surface", !environmentMode && !string.IsNullOrEmpty(selectedId), () => QueueEvent("snap", selectedId));
                    MenuAction("Focus selected (F)", SelectedAuthoredLight != null || (environmentMode ? selectedNative != null : !string.IsNullOrEmpty(selectedId)), () => { if (SelectedAuthoredLight != null) FocusAuthoredLight(selectedAuthoredLightId); else if (environmentMode) FocusNativeSelection(); else QueueEvent("focus", selectedId); });
                    MenuAction("Clear blocker results", true, ClearBlockerScan);
                    MenuAction("Diagnostics", true, () => diagnosticsOpen = !diagnosticsOpen); break;
            }
        }

        void DrawZoneLabels()
        {
            if (!zonesVisible || view == null) return;
            foreach (var zone in packMirror.points ?? Array.Empty<PlacementMirror>())
            {
                if (!IsVolumeKind(zone.kind) || !markers.TryGetValue(zone.id, out var volume)) continue;
                var screen = view.WorldToScreenPoint(volume.transform.position + Vector3.up * (zone.dimensions != null && zone.dimensions.Length == 3 ? zone.dimensions[1] * .5f + .5f : 2f));
                if (screen.z <= 0 || screen.x < hierarchyWidth || screen.x > Screen.width - inspectorWidth) continue;
                GUI.Label(new Rect(screen.x - 85, Screen.height - screen.y - 12, 170, 24), zone.name, zone.id == selectedId ? selectedStyle : mutedStyle);
            }
        }

        void ResizePanels()
        {
            if (cameraControl || Event.current == null) return;
            var pointer = Event.current.mousePosition;
            if (Event.current.type == EventType.MouseDown && Event.current.button == 0)
            {
                if (hierarchyOpen && Mathf.Abs(pointer.x - hierarchyRect.xMax) < 6 && pointer.y > 106) resizingPanel = 1;
                else if (inspectorOpen && Mathf.Abs(pointer.x - inspectorRect.xMin) < 6 && pointer.y > 106) resizingPanel = 2;
            }
            if (Event.current.type == EventType.MouseDrag && resizingPanel != 0)
            {
                if (resizingPanel == 1) { hierarchyWidth = Mathf.Clamp(pointer.x, 205, 440); SaveViewerFloat("raid.panel.hierarchy.width", hierarchyWidth); }
                else { inspectorWidth = Mathf.Clamp(Screen.width - pointer.x, 260, 480); SaveViewerFloat("raid.panel.inspector.width", inspectorWidth); }
                Event.current.Use();
            }
            if (Event.current.type == EventType.MouseUp) resizingPanel = 0;
            if (hierarchyOpen) GUI.Box(new Rect(hierarchyRect.xMax - 3, 136, 6, 42), "", panelStyle);
            if (inspectorOpen) GUI.Box(new Rect(inspectorRect.xMin - 3, 136, 6, 42), "", panelStyle);
        }

        void SetMode(string next)
        {
            if (next != ValidLightGizmoMode(next)) return;
            gizmoMode = next; RebuildGizmo(); QueueEvent("mode", "", "", next);
        }
        void ToggleMarkers() { markersVisible = !markersVisible; SaveViewerInt("raid.markers", markersVisible ? 1 : 0); foreach (var entry in markers) if (!zoneMaterials.ContainsKey(entry.Key)) foreach (var renderer in entry.Value.GetComponentsInChildren<Renderer>()) renderer.enabled = markersVisible; RefreshMarkerOpacity(); QueueEvent("markers", "", "", markersVisible ? "show" : "hide"); }
        void ToggleZones() { zonesVisible = !zonesVisible; SaveViewerInt("raid.zones", zonesVisible ? 1 : 0); foreach (var id in zoneMaterials.Keys) if (markers.TryGetValue(id, out var volume)) foreach (var renderer in volume.GetComponentsInChildren<Renderer>()) renderer.enabled = zonesVisible; foreach (var route in patrolVisuals.Values) route.SetActive(zonesVisible); RefreshZones(); QueueEvent("zones", "", "", zonesVisible ? "show" : "hide"); }
        void TogglePreview() { previewVisible = !previewVisible; SaveViewerInt("raid.previews", previewVisible ? 1 : 0); ApplyLootPreviewVisibility(); QueueEvent("preview", "", "", previewVisible ? "show" : "hide"); }

        bool HierarchyMatches(string value) => hierarchySearch.Length == 0 ||
            (value ?? "").IndexOf(hierarchySearch, StringComparison.OrdinalIgnoreCase) >= 0;

        string HierarchyPointName(PlacementMirror point)
        {
            var name = point.name ?? point.id;
            if (point.kind != "loot" || string.IsNullOrEmpty(point.sourceId) ||
                !hierarchyItemNames.TryGetValue(point.sourceId, out var itemName) || string.IsNullOrWhiteSpace(itemName) ||
                string.Equals(itemName, name, StringComparison.OrdinalIgnoreCase)) return name;
            return name.StartsWith("Loot point ", StringComparison.OrdinalIgnoreCase) ? itemName : name + " / " + itemName;
        }

        bool HierarchyHeader(string title, string badge, bool expanded, bool active = false)
        {
            var bounds = GUILayoutUtility.GetRect(1, 30, GUILayout.ExpandWidth(true));
            if (Event.current.type == EventType.Repaint) GUI.DrawTexture(bounds, hierarchyHeaderTexture);
            var badgeWidth = badge.Length >= 6 ? 65f : 27f;
            var labelRect = new Rect(bounds.x + 4, bounds.y, Mathf.Max(1, bounds.width - badgeWidth - 12), bounds.height);
            var clicked = GUI.Button(labelRect, new GUIContent((expanded ? "\u25BE  " : "\u25B8  ") + title, title), hierarchyHeaderStyle);
            var badgeRect = new Rect(bounds.xMax - badgeWidth - 4, bounds.y + 5, badgeWidth, 20);
            if (Event.current.type == EventType.Repaint) GUI.DrawTexture(badgeRect, active ? hierarchyActiveTexture : editorFieldTexture);
            GUI.Label(badgeRect, badge, hierarchyBadgeStyle);
            return clicked;
        }

        void EndHierarchyCard()
        {
            GUILayout.EndVertical();
            if (Event.current.type != EventType.Repaint) return;
            var card = GUILayoutUtility.GetLastRect();
            GUI.DrawTexture(new Rect(card.x, card.y, card.width, 1), editorRuleTexture);
            GUI.DrawTexture(new Rect(card.x, card.yMax - 1, card.width, 1), editorRuleTexture);
            GUI.DrawTexture(new Rect(card.x, card.y, 1, card.height), editorRuleTexture);
            GUI.DrawTexture(new Rect(card.xMax - 1, card.y, 1, card.height), editorRuleTexture);
        }

        void SelectHierarchyPoint(PlacementMirror point)
        {
            SetInteractionMode(false);
            Select(point.id);
            fieldDrafts.Clear();
            sourceSearch = "";
            QueueEvent("select", point.id);
        }

        bool GoToHierarchyLoot(string id)
        {
            if (state != "loaded" || view == null || string.IsNullOrEmpty(id)) return false;
            var point = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(p => p.id == id && p.kind == "loot");
            if (point == null || !markers.TryGetValue(id, out var marker) || marker == null) return false;
            SelectHierarchyPoint(point);
            if (cameraControl) SetNavigation(false);
            pitch = 90f;
            view.transform.SetPositionAndRotation(marker.transform.position + Vector3.up * 5f, Quaternion.Euler(pitch, yaw, 0f));
            return true;
        }

        Rect HierarchyContextRect()
        {
            var w = Mathf.Min(216f, hierarchyRect.width - 12);
            return new Rect(Mathf.Clamp(contextX, 6, hierarchyRect.xMax - w - 6),
                Mathf.Clamp(contextY, hierarchyRect.y + 6, Mathf.Max(hierarchyRect.y + 6, hierarchyRect.yMax - 67)), w, 61);
        }

        void DrawHierarchyContext()
        {
            if (!HierarchyContextOpen) return;
            var point = contextDeleteId.Length == 0 ? null :
                (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(p => p.id == contextDeleteId);
            var change = contextRestoreWorldKey.Length == 0 ? null :
                (packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>()).FirstOrDefault(item => WorldModificationKey(item) == contextRestoreWorldKey);
            if ((point == null && change == null) || !hierarchyOpen || cameraControl || settingsOpen ||
                EditorModalOpen || interactableBrowserOpen || openToolbarMenu.Length > 0)
            { CloseHierarchyContext(); return; }
            var rect = HierarchyContextRect();
            if (Event.current.type == EventType.Repaint)
            {
                GUI.DrawTexture(rect, editorRuleTexture);
                GUI.DrawTexture(new Rect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2), editorFieldTexture);
            }
            var name = change != null ? WorldModificationLabel(change) : HierarchyPointName(point);
            GUI.Label(new Rect(rect.x + 8, rect.y + 3, rect.width - 16, 22), new GUIContent(name, name), editorLabelStyle);
            var action = new Rect(rect.x + 7, rect.y + 26, rect.width - 14, 28);
            if (change != null)
            {
                if (GUI.Button(action, new GUIContent("Restore original state", "Restore only this object; keep the rest of the pack intact."), buttonStyle))
                {
                    CloseHierarchyContext();
                    RestoreWorldModification(change);
                }
            }
            else if (GUI.Button(action, "Delete placement", hierarchyDeleteStyle))
                DeleteLocalPoint(point.id);
        }

        void DrawHierarchy()
        {
            GUILayout.BeginArea(hierarchyRect, editorDockStyle);
            DrawEditorPanelHeader("Hierarchy", true);
            GUI.SetNextControlName("field-hierarchy-search");
            hierarchySearch = GUILayout.TextField(hierarchySearch, hierarchySearchStyle, GUILayout.Height(28));
            var searchBounds = GUILayoutUtility.GetLastRect();
            if (Event.current.type == EventType.Repaint && hierarchySearch.Length == 0 && GUI.GetNameOfFocusedControl() != "field-hierarchy-search")
                GUI.Label(new Rect(searchBounds.x + 8, searchBounds.y + 3, searchBounds.width - 16, 23), "Find in hierarchy...", editorLabelStyle);
            GUILayout.Space(5);
            GUILayout.BeginHorizontal();
            if (ToolButton("All objects", hierarchyScope == 0, GUILayout.ExpandWidth(true))) ChangeHierarchyScope(0);
            if (ToolButton("Pack edits", hierarchyScope == 1, GUILayout.ExpandWidth(true))) ChangeHierarchyScope(1);
            if (ToolButton("Vanilla", hierarchyScope == 2, GUILayout.ExpandWidth(true))) ChangeHierarchyScope(2);
            GUILayout.EndHorizontal();
            GUILayout.Space(7); EditorRule(); GUILayout.Space(5);
            hierarchyScroll = GUILayout.BeginScrollView(hierarchyScroll, false, false, GUIStyle.none, GUI.skin.verticalScrollbar, GUILayout.ExpandHeight(true));
            GUILayout.Label("SCENE  /  " + EditorMapLabel, editorSectionStyle);
            if (hierarchyScope != 1)
            {
                GUILayout.BeginVertical(hierarchyCardStyle);
                if (HierarchyHeader("Vanilla map", "Read-only", vanillaBranchOpen || hierarchyScope == 2)) vanillaBranchOpen = !vanillaBranchOpen;
                if (vanillaBranchOpen || hierarchyScope == 2)
                {
                    GUILayout.Label("Base map assets are not modified.", mutedStyle);
                    DrawVanillaLayers();
                    if (ToolButton("Pick native object in Scene View")) { DeselectAuthoredLight(); SetInteractionMode(true); }
                }
                EndHierarchyCard();
            }
            if (hierarchyScope != 2)
            {
                GUILayout.Space(4);
                GUILayout.BeginVertical(hierarchyCardStyle);
                if (HierarchyHeader(packMirror.name ?? "Map placements", "ACTIVE", packBranchOpen, true)) packBranchOpen = !packBranchOpen;
                EndHierarchyCard();
                if (packBranchOpen || hierarchySearch.Length > 0) { DrawPackHierarchyCards(); DrawAuthoredLightHierarchy(); }
            }
            if (environmentMode && hierarchyScope != 1) DrawBlockerScanPanel();
            GUILayout.EndScrollView();
            GUILayout.Space(4); EditorRule(); GUILayout.Space(5);
            var canEdit = GUI.enabled && !environmentMode && hierarchyScope != 2;
            GUI.enabled = canEdit;
            GUILayout.BeginHorizontal();
            GUI.enabled = canEdit && !string.IsNullOrEmpty(selectedId);
            if (ToolButton("Duplicate")) QueueEvent("duplicate", selectedId);
            if (ToolButton("Focus")) QueueEvent("focus", selectedId);
            GUILayout.EndHorizontal();
            GUI.enabled = !cameraControl && !EditorModalOpen;
            GUILayout.EndArea();
        }

        void ChangeHierarchyScope(int scope)
        {
            if (hierarchyScope == scope) return;
            hierarchyScope = scope;
            hierarchyScroll = Vector2.zero;
            CloseHierarchyContext();
        }

        void DrawPackHierarchyCards()
        {
            var points = packMirror.points ?? Array.Empty<PlacementMirror>();
            DrawHierarchyGroup(points, "loot", "Loose loot", ref lootOpen);
            DrawHierarchyGroup(points, "bot", "Bot spawns", ref botOpen);
            DrawHierarchyGroup(points, "zone", "Activity zones", ref zoneOpen);
            DrawHierarchyGroup(points, "quest-zone", "Quest zones", ref questZoneOpen);

            GUILayout.BeginVertical(hierarchyCardStyle);
            var worldChanges = packMirror.worldModifications ?? Array.Empty<WorldModificationMirror>();
            if (HierarchyHeader("World modifications", worldChanges.Length.ToString(), worldChangesOpen)) worldChangesOpen = !worldChangesOpen;
            if (worldChangesOpen || hierarchySearch.Length > 0)
            {
                foreach (var change in worldChanges)
                {
                    var label = WorldModificationLabel(change);
                    if (!HierarchyMatches(label)) continue;
                    var row = GUILayoutUtility.GetRect(1, 27, GUILayout.ExpandWidth(true));
                    var key = WorldModificationKey(change);
                    if (Event.current.type == EventType.MouseDown && Event.current.button == 1 &&
                        row.Contains(Event.current.mousePosition) && GUI.enabled)
                        OpenHierarchyContext(worldKey: key);
                    if (GUI.Button(new Rect(row.x, row.y, 23, row.height),
                        new GUIContent(change.enabled ? "\u2022" : "\u25CB", change.enabled ? "Disable modification" : "Enable modification"), buttonStyle))
                        SetWorldModificationEnabled(change, !change.enabled);
                    var selected = selectedNative != null && NativeSourceKey(selectedNative) == key;
                    if (GUI.Button(new Rect(row.x + 27, row.y, Mathf.Max(1, row.width - 27), row.height),
                        new GUIContent(label, label + "\nRight-click to restore only this object"), selected ? hierarchySelectedStyle : hierarchyRowStyle))
                    { var target = ResolveWorldTarget(change); if (target != null) { DeselectAuthoredLight(); SetInteractionMode(true); SelectNative(target); } else AddDiagnostic("Cannot find world object " + change.interactiveId + " in this map cache."); }
                }
                if (worldChanges.Length > 0 && ToolButton(confirmRestoreAllWorld ? "Confirm restore all" : "Restore all world modifications"))
                { if (confirmRestoreAllWorld) RestoreAllWorldStates(); else confirmRestoreAllWorld = true; }
            }
            EndHierarchyCard();

            GUILayout.BeginVertical(hierarchyCardStyle);
            var addedObjects = packMirror.addedEnvironment ?? Array.Empty<AddedEnvironmentMirror>();
            if (HierarchyHeader("Added objects", addedObjects.Length.ToString(), addedObjectsOpen)) addedObjectsOpen = !addedObjectsOpen;
            if (addedObjectsOpen || hierarchySearch.Length > 0)
                foreach (var added in addedObjects)
                {
                    if (!HierarchyMatches(added.name)) continue;
                    GUILayout.BeginHorizontal();
                    if (ToolButton(added.enabled ? "\u2022" : "\u25CB", false, GUILayout.Width(23))) { added.enabled = !added.enabled; UpdateAddedEnvironment(added); }
                    if (GUILayout.Button(new GUIContent(added.name, added.name), selectedAddedId == added.id ? hierarchySelectedStyle : hierarchyRowStyle, GUILayout.Height(27))) { DeselectAuthoredLight(); SelectAdded(added.id); }
                    if (GUILayout.Button(new GUIContent(trashIcon, "Delete added object"), buttonStyle, GUILayout.Width(27), GUILayout.Height(27))) DeleteAddedEnvironment(added.id);
                    GUILayout.EndHorizontal();
                }
            EndHierarchyCard();
        }

        void DrawHierarchyGroup(PlacementMirror[] points, string kind, string title, ref bool opened)
        {
            GUILayout.BeginVertical(hierarchyCardStyle);
            var count = points.Count(p => p.kind == kind);
            if (HierarchyHeader(title, count.ToString(), opened)) opened = !opened;
            if (opened || hierarchySearch.Length > 0)
                foreach (var point in points)
                {
                    if (point.kind != kind) continue;
                    var name = HierarchyPointName(point);
                    if (!HierarchyMatches(name) && !HierarchyMatches(point.name)) continue;
                    var row = GUILayoutUtility.GetRect(1, 30, GUILayout.ExpandWidth(true));
                    var selected = selectedId == point.id;
                    if (Event.current.type == EventType.Repaint && selected)
                    {
                        GUI.DrawTexture(row, hierarchyActiveTexture);
                        GUI.DrawTexture(new Rect(row.x, row.y + 2, 2, row.height - 4), editorSaveTexture);
                    }
                    if (Event.current.type == EventType.MouseDown && Event.current.button == 1 && row.Contains(Event.current.mousePosition) && GUI.enabled)
                        OpenHierarchyContext(placementId: point.id);
                    if (GUI.Button(new Rect(row.x + 4, row.y + 3, 23, 24),
                        new GUIContent(point.enabled ? "\u2022" : "\u25CB", point.enabled ? "Disable placement" : "Enable placement"), buttonStyle))
                        QueueEvent("set", point.id, "enabled", point.enabled ? "false" : "true");
                    var hasGo = kind == "loot";
                    var label = new Rect(row.x + 32, row.y, Mathf.Max(1, row.width - (hasGo ? 84 : 35)), row.height);
                    if (GUI.Button(label, new GUIContent(name, name), selected ? hierarchySelectedStyle : hierarchyRowStyle)) SelectHierarchyPoint(point);
                    if (hasGo && GUI.Button(new Rect(row.xMax - 44, row.y + 3, 40, 24),
                        new GUIContent("Go", "Move the camera 5 m directly above this loot point"), editorSaveStyle))
                    { GUI.FocusControl(null); GoToHierarchyLoot(point.id); }
                    if (kind == "zone" && point.patrolPoints != null)
                        for (var index = 0; index < point.patrolPoints.Length; index++)
                        {
                            var waypoint = point.patrolPoints[index];
                            if (ToolButton("    Patrol " + (index + 1), selectedId == waypoint.id))
                            { Select(waypoint.id); QueueEvent("select-patrol", waypoint.id); }
                        }
                }
            EndHierarchyCard();
        }


        void DrawInspector()
        {
            GUILayout.BeginArea(inspectorRect, editorDockStyle);
            DrawEditorPanelHeader("Inspector", false);
            if (SelectedAuthoredLight is AuthoredLightMirror authoredLight)
            {
                DrawAuthoredLightInspector(authoredLight);
                GUILayout.EndArea();
                return;
            }
            if (vanillaSelected != null)
            {
                DrawVanillaMarkerInspector();
                GUILayout.EndArea();
                return;
            }
            if (environmentMode)
            {
                DrawNativeInspector(); GUILayout.EndArea(); return;
            }
            var point = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == selectedId);

            if (point == null)
            {
                if (patrolOwners.TryGetValue(selectedId, out var owner))
                {
                    var zone = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == owner);
                    var waypoint = zone?.patrolPoints?.FirstOrDefault(item => item.id == selectedId);
                    if (waypoint != null)
                    {
                        DrawInspectorSelection("PATROL WAYPOINT", zone.name);
                        inspectorScroll = BeginInspectorScroll(inspectorScroll);
                        BeginInspectorCard("Waypoint settings");
                        DrawVector(new PlacementMirror { id = waypoint.id }, "Position", "patrol-position", waypoint.position);
                        DrawVector(new PlacementMirror { id = waypoint.id }, "Facing rotation", "patrol-rotation", waypoint.rotation);
                        EditField(new PlacementMirror { id = waypoint.id }, "Wait (seconds)", "patrol-wait", waypoint.waitSeconds.ToString(CultureInfo.InvariantCulture));
                        if (ToolButton("Move earlier")) QueueEvent("patrol-reorder", waypoint.id, "", "up");
                        if (ToolButton("Move later")) QueueEvent("patrol-reorder", waypoint.id, "", "down");
                        if (ToolButton("Delete waypoint")) DeleteLocalPoint(waypoint.id);
                        EndHierarchyCard();
                        GUILayout.EndScrollView(); GUILayout.EndArea(); return;
                    }
                }
                BeginInspectorCard("Nothing selected");
                GUILayout.Label("Select a placement to edit it.", mutedStyle);
                EndHierarchyCard();
                GUILayout.EndArea(); return;
            }
            if (point.kind == "loot") { DrawLootInspector(point); GUILayout.EndArea(); return; }
            var isZone = IsVolumeKind(point.kind);
            var isQuestZone = point.kind == "quest-zone";
            DrawInspectorSelection(isQuestZone ? "QUEST ZONE" : isZone ? "ACTIVITY ZONE" : "BOT SPAWN", point.name);
            inspectorScroll = BeginInspectorScroll(inspectorScroll);
            BeginInspectorCard("Identity");
            EditField(point, "Name", "name", point.name);
            var enabled = InspectorToggle(isZone ? "Zone enabled" : "Spawn enabled", point.enabled);
            if (enabled != point.enabled) QueueEvent("set", point.id, "enabled", enabled ? "true" : "false");
            EndHierarchyCard();

            if (isQuestZone)
            {
                BeginInspectorCard("Quest objective");
                GUILayout.Label("Visit area", editorSectionStyle);
                GUILayout.Label("Save this pack to make the zone available in WTT Zone System and Trader Gen.", mutedStyle);
                EndHierarchyCard();
            }
            else if (isZone) DrawZoneSettings(point);
            else DrawBotSpawnSettings(point);
            BeginInspectorCard("Transform");
            DrawVector(point, "Position", "position", point.position);
            DrawVector(point, "Rotation", "rotation", point.rotation);
            if (isZone)
            {
                DrawVector(point, "Dimensions (metres)", "dimensions", point.dimensions);
                if (InspectorAction("Grow uniformly 10%")) QueueEvent("zone-uniform", point.id, "", "1.1");
                if (InspectorAction("Shrink uniformly 10%")) QueueEvent("zone-uniform", point.id, "", "0.9");
            }
            EndHierarchyCard();

            BeginInspectorCard("Placement actions");
            if (InspectorAction("Delete selected placement")) DeleteLocalPoint(point.id);
            EndHierarchyCard();
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }

        void DrawBotSpawnSettings(PlacementMirror point)
        {
            var role = (viewerCatalog.bots ?? Array.Empty<CatalogEntry>()).FirstOrDefault(item => item.id == point.sourceId);
            BeginInspectorCard("NPC role");
            GUILayout.Label(role != null ? "Current: " + role.name : "Template ID: " + (string.IsNullOrEmpty(point.sourceId) ? "None" : point.sourceId), mutedStyle);
            DrawSourceSelector(point);
            EndHierarchyCard();
            BeginInspectorCard("Spawn settings");
            EditField(point, "Spawn chance %", "probability", point.probability.ToString(CultureInfo.InvariantCulture));
            GUILayout.Label("DIFFICULTY", editorSectionStyle);
            foreach (var level in new[] { "easy", "normal", "hard", "impossible" })
                if (InspectorChoiceButton(CultureInfo.InvariantCulture.TextInfo.ToTitleCase(level), point.difficulty == level))
                    QueueEvent("set", point.id, "difficulty", level);
            EndHierarchyCard();
            BeginInspectorCard("Activity zone");
            if (InspectorChoiceButton("No activity zone", string.IsNullOrEmpty(point.zoneId))) QueueEvent("set", point.id, "zoneId", "");
            foreach (var zone in (packMirror.points ?? Array.Empty<PlacementMirror>()).Where(item => item.kind == "zone"))
                if (InspectorChoiceButton(zone.name, point.zoneId == zone.id)) QueueEvent("set", point.id, "zoneId", zone.id);
            if (!string.IsNullOrEmpty(point.zoneId) && markers.TryGetValue(point.zoneId, out var assignedVolume))
            {
                var local = assignedVolume.transform.InverseTransformPoint(V(point.position, Vector3.zero));
                if (Mathf.Abs(local.x) > .5f || Mathf.Abs(local.y) > .5f || Mathf.Abs(local.z) > .5f)
                    GUILayout.Label("Spawn lies outside its activity zone; this may be intentional.", mutedStyle);
            }
            EndHierarchyCard();
        }

        void DrawZoneSettings(PlacementMirror point)
        {
            var behavior = point.behavior;
            BeginInspectorCard("Behavior");
            GUILayout.Label("Editor configuration; runtime bot behavior arrives in 0.4.0.", mutedStyle);
            var presets = new[] { "hold", "roam", "patrol", "guard" };
            var titles = new[] { "Hold position", "Roam within zone", "Patrol", "Guard area" };
            for (var i = 0; i < presets.Length; i++)
                if (InspectorChoiceButton(titles[i], behavior?.preset == presets[i])) QueueEvent("set", point.id, "behavior.preset", presets[i]);
            if (behavior != null)
            {
                GUILayout.Label("MOVEMENT", editorSectionStyle);
                if (InspectorChoiceButton("Walk", behavior.speed == "walk")) QueueEvent("set", point.id, "behavior.speed", "walk");
                if (InspectorChoiceButton("Run", behavior.speed == "run")) QueueEvent("set", point.id, "behavior.speed", "run");
                EditField(point, "Minimum idle (s)", "behavior.idleMin", behavior.idleMin.ToString(CultureInfo.InvariantCulture));
                EditField(point, "Maximum idle (s)", "behavior.idleMax", behavior.idleMax.ToString(CultureInfo.InvariantCulture));
                EditField(point, "Max excursion (m)", "behavior.maxExcursion", behavior.maxExcursion.ToString(CultureInfo.InvariantCulture));
                void Flag(string label, string key, bool value)
                {
                    var next = InspectorToggle(label, value);
                    if (next != value) QueueEvent("set", point.id, key, next ? "true" : "false");
                }
                Flag("Return to zone", "behavior.returnToZone", behavior.returnToZone);
                Flag("Leave during combat", "behavior.leaveForCombat", behavior.leaveForCombat);
                Flag("Resume after combat", "behavior.resumeAfterCombat", behavior.resumeAfterCombat);
            }
            EndHierarchyCard();

            BeginInspectorCard("Assigned bots");
            var points = packMirror.points ?? Array.Empty<PlacementMirror>();
            var assigned = points.Where(bot => bot.kind == "bot" && bot.zoneId == point.id).ToArray();
            GUILayout.Label(assigned.Length + (assigned.Length == 1 ? " bot assigned" : " bots assigned"), mutedStyle);
            if (markers.TryGetValue(point.id, out var volume))
                foreach (var bot in assigned)
                {
                    var local = volume.transform.InverseTransformPoint(V(bot.position, Vector3.zero));
                    GUILayout.Label(bot.name + (Mathf.Abs(local.x) > .5f || Mathf.Abs(local.y) > .5f || Mathf.Abs(local.z) > .5f ? " / Outside zone" : " / Inside zone"), mutedStyle);
                    if (InspectorAction("Remove " + bot.name)) QueueEvent("set", bot.id, "zoneId", "");
                }
            foreach (var bot in points.Where(item => item.kind == "bot" && string.IsNullOrEmpty(item.zoneId)).Take(15))
                if (InspectorAction("+ Assign " + bot.name)) QueueEvent("set", bot.id, "zoneId", point.id);
            EndHierarchyCard();

            if (behavior?.preset == "patrol" || (point.patrolPoints?.Length ?? 0) != 0)
            {
                BeginInspectorCard("Patrol route");
                if (behavior?.preset == "patrol")
                {
                    if (InspectorChoiceButton("Loop to first waypoint", point.patrolMode != "reverse")) QueueEvent("set", point.id, "patrolMode", "loop");
                    if (InspectorChoiceButton("Reverse at ends", point.patrolMode == "reverse")) QueueEvent("set", point.id, "patrolMode", "reverse");
                    if (InspectorAction("+ Patrol waypoint")) QueueEvent("patrol-add", point.id);
                }
                foreach (var waypoint in point.patrolPoints ?? Array.Empty<PatrolPointMirror>())
                    GUILayout.Label("Waypoint " + waypoint.id.Substring(0, 6) + "  " + string.Join(", ", waypoint.position.Select(value => value.ToString("0.0"))), mutedStyle);
                EndHierarchyCard();
            }
            BeginInspectorCard("Notes");
            var notesKey = point.id + ":notes";
            var notes = fieldDrafts.TryGetValue(notesKey, out var notesDraft) ? notesDraft : point.notes ?? "";
            GUI.SetNextControlName("field-" + notesKey);
            var nextNotes = GUILayout.TextArea(notes, fieldStyle, GUILayout.MinHeight(48));
            if (nextNotes != notes) { fieldDrafts[notesKey] = nextNotes; QueueEvent("set", point.id, "notes", nextNotes); }
            EndHierarchyCard();
        }

        void DrawLootInspector(PlacementMirror point)
        {
            var builtWeapon = point.weaponBuild != null && !string.IsNullOrEmpty(point.weaponBuild.baseId);
            DrawInspectorSelection(builtWeapon ? "WEAPON SPAWN" : "LOOSE LOOT", point.name ?? "New loot point", action: "Go to spawn", onAction: () => GoToHierarchyLoot(point.id));
            GUILayout.BeginHorizontal();
            DrawLootInspectorTab("Placement", 0);
            DrawLootInspectorTab(builtWeapon ? "Weapon Build" : "Loot Pool", 1);
            GUILayout.EndHorizontal();
            GUILayout.Space(7);
            inspectorScroll = BeginInspectorScroll(inspectorScroll);
            if (lootInspectorTab == 0)
            {
                BeginInspectorCard("Identity");
                EditField(point, "Spawn name", "name", point.name);
                EndHierarchyCard();

                BeginInspectorCard();
                if (GUILayout.Button((lootSpawnOpen ? "\u25BE  " : "\u25B8  ") + "Spawn Settings", lootSectionStyle)) lootSpawnOpen = !lootSpawnOpen;
                if (lootSpawnOpen)
                {
                    var enabled = InspectorToggle("Spawn enabled", point.enabled);
                    if (enabled != point.enabled) QueueEvent("set", point.id, "enabled", enabled ? "true" : "false");
                    if (string.IsNullOrEmpty(point.placementGroupId))
                    {
                        GUILayout.BeginHorizontal(); GUILayout.Label("Spawn probability", mutedStyle); GUILayout.FlexibleSpace(); GUILayout.Label(point.probability.ToString("0") + "%", lootAccentStyle); GUILayout.EndHorizontal();
                        var chance = Mathf.Round(GUILayout.HorizontalSlider(point.probability, 0, 100));
                        if (!Mathf.Approximately(chance, point.probability)) QueueEvent("set", point.id, "probability", chance.ToString(CultureInfo.InvariantCulture));
                    }
                    else GUILayout.Label("Spawn chance comes from the assigned placement group.", mutedStyle);
                    if (!builtWeapon)
                    {
                        GUILayout.Label("SPAWN BEHAVIOR", editorSectionStyle);
                        var weighted = (point.itemPool?.Length ?? 0) > 0;
                        if (InspectorChoiceButton("Single item", !weighted)) QueueEvent("pool-toggle", point.id);
                        if (InspectorChoiceButton("Weighted random item", weighted)) QueueEvent("pool-toggle", point.id);
                    }
                    else GUILayout.Label("Spawns one copy of the saved weapon build.", mutedStyle);
                    DrawLootGroupSwitch(point);
                }
                EndHierarchyCard();
                if (lootSpawnOpen) DrawLootGroupCard(point);
                BeginInspectorCard();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button((lootTransformOpen ? "\u25BE  " : "\u25B8  ") + "Transform", lootSectionStyle, GUILayout.ExpandWidth(true))) lootTransformOpen = !lootTransformOpen;
                GUILayout.Label(localAxes ? "Local axes" : "World axes", editorLabelStyle);
                GUILayout.EndHorizontal();
                if (lootTransformOpen)
                {
                    DrawVector(point, "Position (metres)", "position", point.position);
                    DrawVector(point, "Rotation (degrees)", "rotation", point.rotation);
                    DrawVector(point, "Scale", "scale", point.scale);
                }
                EndHierarchyCard();
                BeginInspectorCard("Surface placement");
                var gravity = InspectorToggle("Use gravity", point.gravity);
                if (gravity != point.gravity) QueueEvent("set", point.id, "gravity", gravity ? "true" : "false");
                if (point.gravity)
                {
                    EditField(point, "Search distance (m)", "snapDistance", (point.snapDistance > 0 ? point.snapDistance : 3).ToString(CultureInfo.InvariantCulture));
                    if (ToolButton("Snap to surface now")) QueueEvent("snap", point.id);
                }
                EndHierarchyCard();
            }
            else if (builtWeapon)
            {
                BeginInspectorCard("Saved build");
                GUILayout.Label((point.weaponBuild.parts?.Length ?? 0) + " installed attachments", mutedStyle);
                if (ToolButton("Edit weapon build")) OpenWeaponSpawnBuilder(point.id);
                EndHierarchyCard();
            }
            else DrawLootPoolInspector(point);
            GUILayout.EndScrollView();
            GUILayout.Space(7);
            if (ToolButton("Focus in viewport [F]")) QueueEvent("focus", point.id);
            GUILayout.Label("Changes stay in this editor until you save the raid pack.", mutedStyle);
            GUILayout.BeginHorizontal();
            if (ToolButton("Back to map", false, GUILayout.ExpandWidth(true))) { Select(""); QueueEvent("select", ""); }
            if (ToolButton("Save pack", false, GUILayout.ExpandWidth(true))) QueueEvent("save");
            GUILayout.EndHorizontal();
        }

        void DrawLootInspectorTab(string title, int tab)
        {
            if (InspectorTabButton(title, lootInspectorTab == tab))
            {
                lootInspectorTab = tab;
                inspectorScroll = Vector2.zero;
                weightDragKey = "";
            }
        }

        bool InspectorTabButton(string title, bool active)
        {
            EnsureInspectorTheme();
            var style = active ? inspectorTabActiveStyle : inspectorTabStyle;
            var bounds = GUILayoutUtility.GetRect(new GUIContent(title), style, GUILayout.ExpandWidth(true), GUILayout.Height(29));
            if (Event.current.type == EventType.Repaint)
            {
                GUI.DrawTexture(bounds, active ? hierarchyActiveTexture : editorFieldTexture);
            }
            var clicked = GUI.Button(bounds, title, style);
            if (active && Event.current.type == EventType.Repaint)
                GUI.DrawTexture(new Rect(bounds.x, bounds.yMax - 2, bounds.width, 2), editorSaveTexture);
            return clicked;
        }

        readonly List<string> lootPoolIconRequests = new List<string>();
        void DrawLootPoolInspector(PlacementMirror point)
        {
            if (Event.current.type == EventType.Repaint) lootPoolIconRequests.Clear();
            var pool = point.itemPool ?? Array.Empty<ItemPoolMirror>();
            var count = pool.Length > 0 ? pool.Length : string.IsNullOrEmpty(point.sourceId) ? 0 : 1;
            BeginInspectorCard("Loot pool");
            GUILayout.Label(count == 1 ? "1 item in this spawn" : count + " items in this spawn", editorLabelStyle);
            GUILayout.Space(5);
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("+ Add Single", editorSaveStyle, GUILayout.ExpandWidth(true))) OpenItemBrowser(point.id, false);
            if (ToolButton("+ Add Multiple", false, GUILayout.ExpandWidth(true))) OpenItemBrowser(point.id, true);
            GUILayout.EndHorizontal();
            EndHierarchyCard();

            if (pool.Length > 0)
            {
                var total = pool.Where(item => item.enabled && item.weight > 0).Sum(item => (double)item.weight);
                for (var index = 0; index < pool.Length; index++)
                {
                    var item = pool[index];
                    GUILayout.BeginVertical(hierarchyCardStyle);
                    DrawLootPoolItemHeader(point, item.sourceId, index);
                    GUILayout.Label("WEIGHT", editorSectionStyle);
                    DrawLootPoolWeight(point, item, index);
                    var eligible = InspectorToggle("Eligible to spawn", item.enabled);
                    if (eligible != item.enabled) QueueEvent("pool-enabled", point.id, index.ToString(), eligible ? "true" : "false");
                    GUILayout.Label((total > 0 && item.enabled ? item.weight / total * 100d : 0d).ToString("0.#") + "% of pool", editorLabelStyle);
                    EndHierarchyCard();
                }
                GUILayout.Label("Drag or type an exact weight. Weights are relative.", mutedStyle);
            }
            else if (!string.IsNullOrEmpty(point.sourceId))
            {
                GUILayout.BeginVertical(hierarchyCardStyle);
                DrawLootPoolItemHeader(point, point.sourceId, 0);
                GUILayout.Label("Single item. Add another to compare weights.", mutedStyle);
                EndHierarchyCard();
            }
            else GUILayout.Label("No items yet. Add one or choose several.", mutedStyle);
            if (Event.current.type == EventType.Repaint && lootPoolIconRequests.Count > 0) RequestItemIconIds(lootPoolIconRequests);

            BeginInspectorCard("Spawn quantity");
            GUILayout.BeginHorizontal();
            GUILayout.BeginVertical(); EditField(point, "Minimum", "minQuantity", point.minQuantity.ToString()); GUILayout.EndVertical();
            GUILayout.BeginVertical(); EditField(point, "Maximum", "maxQuantity", point.maxQuantity.ToString()); GUILayout.EndVertical();
            GUILayout.EndHorizontal();
            EndHierarchyCard();
            if (InspectorAction("Delete loot point")) DeleteLocalPoint(point.id);
        }

        void DrawLootPoolItemHeader(PlacementMirror point, string sourceId, int index)
        {
            lootCatalogById.TryGetValue(sourceId ?? "", out var catalogItem);
            var category = viewerCatalog.categories.FirstOrDefault(candidate => candidate.id == catalogItem?.category)?.name;
            GUILayout.BeginHorizontal();
            var rect = GUILayoutUtility.GetRect(40, 40, GUILayout.Width(40), GUILayout.Height(40));
            if (Event.current.type == EventType.Repaint)
            {
                // Only ask for thumbnails close to the visible list. The catalog and pool share one cache.
                if (rect.yMax >= inspectorScroll.y - 48 && rect.y <= inspectorScroll.y + inspectorRect.height + 48) lootPoolIconRequests.Add(sourceId);
                GUI.DrawTexture(rect, editorFieldTexture);
                if (!string.IsNullOrEmpty(sourceId) && catalogIcons.TryGetValue(sourceId, out var texture))
                    GUI.DrawTexture(new Rect(rect.x + 3, rect.y + 3, 34, 34), texture, ScaleMode.ScaleToFit, true);
                else
                {
                    var iconLabel = string.IsNullOrEmpty(sourceId) || unavailableCatalogIcons.Contains(sourceId) ? "No icon" : "...";
                    GUI.Label(rect, iconLabel, hierarchyBadgeStyle);
                }
            }
            GUILayout.BeginVertical(GUILayout.ExpandWidth(true));
            GUILayout.Label(new GUIContent(catalogItem?.name ?? (string.IsNullOrEmpty(sourceId) ? "Unassigned item" : sourceId), catalogItem?.name ?? sourceId), editorBrandStyle);
            GUILayout.Label(category ?? "Loot item", editorLabelStyle);
            GUILayout.EndVertical();
            if (GUILayout.Button(new GUIContent("x", "Remove item from this spawn"), hierarchyDeleteStyle, GUILayout.Width(27), GUILayout.Height(27)))
                QueueEvent("pool-remove", point.id, "", index.ToString(CultureInfo.InvariantCulture));
            GUILayout.EndHorizontal();
        }

        string weightDragKey = "";
        float weightDragValue, weightDragMax;
        void DrawLootPoolWeight(PlacementMirror point, ItemPoolMirror item, int index)
        {
            var key = "pool-weight." + index;
            var draftKey = point.id + ":" + key + ":" + item.sourceId;
            var control = "field-" + draftKey;
            var e = Event.current;
            var editable = GUI.enabled;
            var active = weightDragKey == draftKey;
            var current = active ? weightDragValue : item.weight;
            var max = active ? weightDragMax : Mathf.Max(50f, item.weight);
            var mouseRelease = e.rawType == EventType.MouseUp && e.button == 0;

            GUILayout.BeginHorizontal();
            var nextWeight = GUILayout.HorizontalSlider(current, 0, max, GUILayout.ExpandWidth(true), GUILayout.Height(25));
            if (editable && !Mathf.Approximately(nextWeight, current))
            {
                if (!active) { weightDragKey = draftKey; weightDragMax = max; active = true; }
                weightDragValue = max > 1000 ? Mathf.Round(nextWeight) : Mathf.Round(nextWeight * 100f) / 100f;
                current = weightDragValue;
                fieldDrafts.Remove(draftKey);
            }
            if (active && mouseRelease)
            {
                if (editable && !Mathf.Approximately(current, item.weight))
                {
                    item.weight = current;
                    QueueEvent("set", point.id, key, current.ToString("R", CultureInfo.InvariantCulture));
                }
                weightDragKey = "";
            }

            var previousText = fieldDrafts.TryGetValue(draftKey, out var draft) ? draft : current.ToString("R", CultureInfo.InvariantCulture);
            var focused = GUI.GetNameOfFocusedControl() == control;
            var enterKey = editable && focused && e.type == EventType.KeyDown &&
                (e.keyCode == KeyCode.Return || e.keyCode == KeyCode.KeypadEnter);
            if (enterKey) e.Use();
            GUI.SetNextControlName(control);
            var changedText = GUILayout.TextField(previousText, 20, fieldStyle, GUILayout.Width(68), GUILayout.Height(25));
            if (editable && changedText != previousText) fieldDrafts[draftKey] = changedText;
            if (editable && (enterKey || (!focused && fieldDrafts.ContainsKey(draftKey))))
            {
                if (float.TryParse(changedText, NumberStyles.Float, CultureInfo.InvariantCulture, out var weight) &&
                    !float.IsInfinity(weight) && !float.IsNaN(weight) && weight >= 0 && weight != item.weight)
                {
                    item.weight = weight;
                    QueueEvent("set", point.id, key, weight.ToString("R", CultureInfo.InvariantCulture));
                }
                fieldDrafts.Remove(draftKey);
                if (enterKey) GUI.FocusControl(null);
            }
            GUILayout.EndHorizontal();
        }

        void OpenItemBrowser(string pointId, bool multiple)
        {
            itemBrowserPointId = pointId;
            itemBrowserContainerId = "";
            lootInspectorTab = 1;
            StartItemBrowser(multiple);
        }

        void OpenContainerItemBrowser(string id, bool added, bool multiple)
        {
            itemBrowserPointId = "";
            itemBrowserContainerId = id;
            itemBrowserAddedContainer = added;
            StartItemBrowser(multiple);
        }

        void StartItemBrowser(bool multiple)
        {
            itemBrowserMulti = multiple;
            itemBrowserOpen = true;
            itemBrowserSearch = "";
            itemBrowserCategory = "";
            itemBrowserPage = 0;
            itemBrowserGridScroll = Vector2.zero;
            itemBrowserSelection.Clear();
            RefreshItemBrowserMatches();
            if (cameraControl) SetNavigation(false);
        }

        void RefreshItemBrowserMatches()
        {
            var point = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(entry => entry.id == itemBrowserPointId);
            var existing = new HashSet<string>((point?.itemPool ?? Array.Empty<ItemPoolMirror>()).Select(item => item.sourceId));
            if (!string.IsNullOrEmpty(point?.sourceId)) existing.Add(point.sourceId);
            if (!string.IsNullOrEmpty(itemBrowserContainerId))
            {
                var settings = FindContainerPool(itemBrowserContainerId, itemBrowserAddedContainer, out _);
                foreach (var item in settings?.items ?? Array.Empty<ContainerLootEntryMirror>()) existing.Add(item.sourceId);
            }
            itemBrowserMatches = (viewerCatalog.items ?? Array.Empty<CatalogEntry>())
                .Where(item => !item.internalTemplate && !existing.Contains(item.id) &&
                    (string.IsNullOrEmpty(itemBrowserCategory) || item.category == itemBrowserCategory) &&
                    (string.IsNullOrWhiteSpace(itemBrowserSearch) ||
                     (item.name ?? "").IndexOf(itemBrowserSearch, StringComparison.OrdinalIgnoreCase) >= 0 ||
                     (item.id ?? "").IndexOf(itemBrowserSearch, StringComparison.OrdinalIgnoreCase) >= 0))
                .ToArray();
            itemBrowserPage = 0;
            itemBrowserGridScroll = Vector2.zero;
        }

        void RequestVisibleItemIcons(CatalogEntry[] pageItems)
        {
            RequestItemIconIds(pageItems.Select(item => item.id));
        }

        void RequestItemIconIds(IEnumerable<string> ids)
        {
            var missing = ids
                .Where(id => !string.IsNullOrEmpty(id) && !catalogIcons.ContainsKey(id) && !unavailableCatalogIcons.Contains(id) && requestedCatalogIcons.Add(id))
                .ToArray();
            for (var offset = 0; offset < missing.Length; offset += 8)
                QueueEvent("catalog-icons", "", "", string.Join(",", missing.Skip(offset).Take(8)));
        }

        void ConfirmItemBrowserSelection(IEnumerable<string> ids)
        {
            if (!string.IsNullOrEmpty(itemBrowserContainerId))
                AddContainerPoolItems(itemBrowserContainerId, itemBrowserAddedContainer, ids);
            else QueueEvent("pool-add-many", itemBrowserPointId, "", string.Join(",", ids));
            itemBrowserOpen = false;
        }

        void DrawItemBrowser()
        {
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), darkTexture);
            var width = Mathf.Min(1100, Screen.width - 40);
            var height = Mathf.Min(760, Screen.height - 32);
            var area = new Rect((Screen.width - width) * .5f, (Screen.height - height) * .5f, width, height);
            GUILayout.BeginArea(area, panelStyle);
            GUILayout.BeginHorizontal();
            GUILayout.Label(itemBrowserMulti ? "ADD MULTIPLE ITEMS" : "ADD ITEM", titleStyle);
            GUILayout.FlexibleSpace();
            if (ToolButton("Close", false, GUILayout.Width(72))) itemBrowserOpen = false;
            GUILayout.EndHorizontal();
            GUILayout.Label("Installed SPT items  /  choose from the image catalog", mutedStyle);
            GUILayout.Space(8);
            GUI.SetNextControlName("field-item-browser-search");
            var search = GUILayout.TextField(itemBrowserSearch, fieldStyle, GUILayout.Height(30));
            if (search != itemBrowserSearch) { itemBrowserSearch = search; RefreshItemBrowserMatches(); }
            GUILayout.Label("Search by item name or template ID", mutedStyle);
            itemBrowserCategoryScroll = GUILayout.BeginScrollView(itemBrowserCategoryScroll, true, false, GUILayout.Height(48));
            GUILayout.BeginHorizontal();
            if (ToolButton("All", string.IsNullOrEmpty(itemBrowserCategory), GUILayout.Width(60))) { itemBrowserCategory = ""; RefreshItemBrowserMatches(); }
            foreach (var category in viewerCatalog.categories ?? Array.Empty<CatalogCategory>())
            {
                if (ToolButton(category.name, category.id == itemBrowserCategory, GUILayout.MinWidth(86)))
                { itemBrowserCategory = category.id; RefreshItemBrowserMatches(); }
            }
            GUILayout.EndHorizontal();
            GUILayout.EndScrollView();
            GUILayout.Label(itemBrowserMatches.Length.ToString("N0") + " items" + (itemBrowserMulti ? "  /  " + itemBrowserSelection.Count + " selected" : ""), lootAccentStyle);
            var pages = Mathf.Max(1, (itemBrowserMatches.Length + 23) / 24);
            itemBrowserPage = Mathf.Clamp(itemBrowserPage, 0, pages - 1);
            var pageItems = itemBrowserMatches.Skip(itemBrowserPage * 24).Take(24).ToArray();
            RequestVisibleItemIcons(pageItems);
            var tileWidth = Mathf.Max(110, (width - 45) / 6f);
            var tileHeight = 138f;
            var tileStyle = new GUIStyle(mutedStyle) { wordWrap = true, alignment = TextAnchor.UpperLeft };
            var listHeight = Mathf.Max(120, height - 275);
            itemBrowserGridScroll = GUILayout.BeginScrollView(itemBrowserGridScroll, GUILayout.Height(listHeight));
            for (var row = 0; row < (pageItems.Length + 5) / 6; row++)
            {
                GUILayout.BeginHorizontal();
                for (var column = 0; column < 6; column++)
                {
                    var index = row * 6 + column;
                    if (index >= pageItems.Length) { GUILayout.Space(tileWidth); continue; }
                    var item = pageItems[index];
                    var rect = GUILayoutUtility.GetRect(tileWidth, tileHeight, GUILayout.Width(tileWidth), GUILayout.Height(tileHeight));
                    var chosen = itemBrowserSelection.Contains(item.id);
                    if (GUI.Button(rect, new GUIContent("", item.name + "\n" + item.id), chosen ? selectedStyle : rowStyle))
                    {
                        if (itemBrowserMulti)
                        { if (!itemBrowserSelection.Add(item.id)) itemBrowserSelection.Remove(item.id); }
                        else
                        {
                            ConfirmItemBrowserSelection(new[] { item.id });
                        }
                    }
                    var iconRect = new Rect(rect.x + 8, rect.y + 5, rect.width - 16, 93);
                    if (catalogIcons.TryGetValue(item.id, out var texture)) GUI.DrawTexture(iconRect, texture, ScaleMode.ScaleToFit, true);
                    else GUI.Label(iconRect, unavailableCatalogIcons.Contains(item.id) ? "Icon unavailable" : "Loading icon...", mutedStyle);
                    GUI.Label(new Rect(rect.x + 6, rect.y + 101, rect.width - 12, 35), item.name, tileStyle);
                }
                GUILayout.EndHorizontal();
            }
            if (pageItems.Length == 0) GUILayout.Label("No matching items. Try a different search or category.", mutedStyle);
            GUILayout.EndScrollView();
            GUILayout.BeginHorizontal();
            GUI.enabled = itemBrowserPage > 0;
            if (ToolButton("Previous", false, GUILayout.Width(95))) itemBrowserPage--;
            GUI.enabled = true;
            GUILayout.Label("Page " + (itemBrowserPage + 1) + " of " + pages, mutedStyle);
            GUI.enabled = itemBrowserPage < pages - 1;
            if (ToolButton("Next", false, GUILayout.Width(95))) itemBrowserPage++;
            GUI.enabled = true;
            GUILayout.FlexibleSpace();
            if (itemBrowserMulti)
            {
                GUI.enabled = itemBrowserSelection.Count > 0;
                if (ToolButton("Add " + itemBrowserSelection.Count + " selected", true, GUILayout.Width(160)))
                    ConfirmItemBrowserSelection(itemBrowserSelection);
                GUI.enabled = true;
            }
            GUILayout.EndHorizontal();
            GUILayout.Label(GUI.tooltip ?? "", mutedStyle);
            GUILayout.EndArea();
        }

        void EditField(PlacementMirror point, string label, string key, string display)
        {
            GUILayout.Label(label.ToUpperInvariant(), mutedStyle);
            var draftKey = point.id + ":" + key;
            var value = fieldDrafts.TryGetValue(draftKey, out var draft) ? draft : display ?? "";
            GUI.SetNextControlName("field-" + draftKey);
            var next = GUILayout.TextField(value, fieldStyle);
            if (next == value) return;
            fieldDrafts[draftKey] = next;
            if (key == "name" || (key != "name" && float.TryParse(next, NumberStyles.Float, CultureInfo.InvariantCulture, out _)))
                QueueEvent("set", point.id, key, next);
        }

        void DrawVector(PlacementMirror point, string title, string key, float[] values)
        {
            GUILayout.Space(6); GUILayout.Label(title.ToUpperInvariant() + "  /  X  Y  Z", mutedStyle);
            if (values == null || values.Length != 3) return;
            GUILayout.BeginHorizontal();
            for (var i = 0; i < 3; i++)
            {
                GUILayout.BeginVertical();
                EditField(point, "XYZ"[i].ToString(), key + "." + i, values[i].ToString("0.###", CultureInfo.InvariantCulture));
                GUILayout.EndVertical();
            }
            GUILayout.EndHorizontal();
        }

        void DrawSourceSelector(PlacementMirror point)
        {
            GUILayout.Label("NPC CATALOG", editorSectionStyle);
            GUI.SetNextControlName("field-source-search");
            sourceSearch = GUILayout.TextField(sourceSearch, fieldStyle);
            var candidates = viewerCatalog.bots;
            var count = 0;
            foreach (var item in candidates ?? Array.Empty<CatalogEntry>())
            {
                if (!string.IsNullOrEmpty(sourceSearch) && (item.name + " " + item.id).IndexOf(sourceSearch, StringComparison.OrdinalIgnoreCase) < 0) continue;
                if (InspectorChoiceButton(item.name, item.id == point.sourceId)) { QueueEvent("set", point.id, "sourceId", item.id); sourceSearch = item.name; }
                if (++count >= 8) break;
            }
        }

        void DrawSettings(bool fromPause = false)
        {
            var width = Mathf.Min(440, Screen.width - 40);
            var height = Mathf.Min(660, Screen.height - 40);
            var area = fromPause
                ? new Rect((Screen.width - width) / 2f, (Screen.height - height) / 2f, width, height)
                : new Rect(Mathf.Max(8, Screen.width - 360), 58, 350, Mathf.Min(660, Screen.height - 66));
            GUILayout.BeginArea(area, fromPause ? menuPanelStyle : panelStyle);
            GUILayout.BeginHorizontal();
            GUILayout.Label(fromPause ? "SETTINGS" : "VIEWPORT SETTINGS", titleStyle);
            if (ToolButton(fromPause ? "Back [Esc]" : "x", false, GUILayout.Width(fromPause ? 100 : 28))) settingsOpen = false;
            GUILayout.EndHorizontal();
            settingsScroll = GUILayout.BeginScrollView(settingsScroll);
            if (fromPause) DrawAutosaveSettings();
            moveSpeed = SettingSlider("Camera speed", "raid.camera.speed", moveSpeed, 1, 80);
            mouseSensitivity = SettingSlider("Mouse sensitivity", "raid.camera.sensitivity", mouseSensitivity, .2f, 8);
            sprintMultiplier = SettingSlider("Sprint multiplier", "raid.camera.sprint", sprintMultiplier, 1, 8);
            if (ToolButton("Environment: " + (qualityPreset == 0 ? "Performance" : qualityPreset == 1 ? "Balanced" : "High"))) SetEnvironmentPreference((qualityPreset + 1) % 3);
            if (ToolButton("Window: " + windowMode)) { windowMode = windowMode == "borderless" ? "maximized" : windowMode == "maximized" ? "windowed" : "borderless"; ApplyWindowMode(); }
            if (ToolButton("Resolution: " + (windowMode == "borderless" ? "desktop" : requestedWidth + " x " + requestedHeight)))
            {
                if (windowMode == "borderless") windowMode = "windowed";
                else if (requestedWidth >= 1920) { requestedWidth = 1280; requestedHeight = 720; }
                else if (requestedWidth >= 1600) { requestedWidth = 1920; requestedHeight = 1080; }
                else { requestedWidth = 1600; requestedHeight = 900; }
                ApplyWindowMode();
            }
            GUILayout.Label("Terrain elevation and placement coordinates stay native. Vegetation is simplified.", mutedStyle);
            GUILayout.Label("Render distance  " + view.farClipPlane.ToString("0.0"), mutedStyle);
            var nextRenderDistance = GUILayout.HorizontalSlider(view.farClipPlane, 100f, 2500f);
            if (Mathf.Abs(nextRenderDistance - view.farClipPlane) > .001f) SetRenderDistance(nextRenderDistance);
            view.fieldOfView = SettingSlider("Field of view", "raid.render.fov", view.fieldOfView, 40, 100);
            var bright = PlayerPrefs.GetInt("raid.lighting.bright", 1) != 0;
            if (ToolButton(bright ? "Lighting: clear" : "Lighting: neutral"))
            {
                bright = !bright; SaveViewerInt("raid.lighting.bright", bright ? 1 : 0);
                RenderSettings.ambientLight = bright ? new Color(.68f, .72f, .72f) : new Color(.38f, .42f, .43f);
            }
            var antiAliasing = QualitySettings.antiAliasing;
            if (ToolButton("Quality: " + (antiAliasing == 0 ? "fast" : antiAliasing == 2 ? "balanced" : "sharp")))
            {
                SetAntiAliasingPreference(antiAliasing == 0 ? 2 : antiAliasing == 2 ? 4 : 0);
            }
            if (ToolButton("FPS limit: " + FrameRatePreferenceLabel())) CycleFrameRatePreference();
            GUILayout.Label(QualitySettings.vSyncCount > 0
                ? "VSync is controlling the limit. Turn it off to use the cap above."
                : "Auto caps Performance at 45, Balanced at 90, and High at 144 FPS. Actual FPS varies by map and PC.", mutedStyle);
            if (ToolButton("VSync: " + (QualitySettings.vSyncCount > 0 ? "on" : "off"))) { QualitySettings.vSyncCount = QualitySettings.vSyncCount > 0 ? 0 : 1; SaveViewerInt("raid.render.vsync", QualitySettings.vSyncCount); }
            if (ToolButton("Rendering: " + RenderModeLabel())) SetRenderMode(renderMode == "compatibility" ? "optimized" : "compatibility");
            if (ToolButton("Small props and decals: " + DetailBudgetLabel())) CycleDetailBudget();
            GUILayout.Label("Auto adjusts distant detail while flying. Full detail disables this limit.", mutedStyle);
            if (ToolButton("Markers: " + (markersVisible ? "shown" : "hidden"))) ToggleMarkers();
            if (ToolButton("Previews: " + (previewVisible ? "shown" : "hidden"))) TogglePreview();
            SettingSlider("New zone width (m)", "raid.zone.width", PlayerPrefs.GetFloat("raid.zone.width", 10f), 1, 100);
            SettingSlider("New zone height (m)", "raid.zone.height", PlayerPrefs.GetFloat("raid.zone.height", 3f), 1, 30);
            SettingSlider("New zone depth (m)", "raid.zone.depth", PlayerPrefs.GetFloat("raid.zone.depth", 10f), 1, 100);
            GUILayout.Label("Activity zone opacity  " + (zoneOpacity * 100f).ToString("0") + "%", mutedStyle);
            var nextZoneOpacity = GUILayout.HorizontalSlider(zoneOpacity, .02f, .4f);
            if (Mathf.Abs(nextZoneOpacity - zoneOpacity) > .001f) { zoneOpacity = nextZoneOpacity; SaveViewerFloat("raid.zone.opacity", zoneOpacity); RefreshZones(); }
            GUILayout.Label("A loaded item model replaces its placement sphere. The sphere returns if the preview is hidden or unavailable.", mutedStyle);
            if (ToolButton("Internal item templates: " + (showInternalTemplates ? "shown" : "hidden")))
            { showInternalTemplates = !showInternalTemplates; SaveViewerInt("raid.catalog.internal", showInternalTemplates ? 1 : 0); }
            if (ToolButton("Performance overlay: " + (showPerformance ? "shown" : "hidden"))) { showPerformance = !showPerformance; SaveViewerInt("raid.performance", showPerformance ? 1 : 0); }
            GUILayout.Label("F8 copies the current view and performance numbers for troubleshooting.", mutedStyle);
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }

        float SettingSlider(string label, string key, float current, float minimum, float maximum)
        {
            GUILayout.Label(label + "  " + current.ToString("0.0"), mutedStyle);
            var next = GUILayout.HorizontalSlider(current, minimum, maximum);
            if (Mathf.Abs(next - current) > .001f) SaveViewerFloat(key, next);
            return next;
        }

        void OnApplicationQuit()
        {
            SaveWindow();
            foreach (var texture in new[] { darkTexture, lineTexture, activeTexture, progressTexture, trashIcon }) if (texture != null) Destroy(texture);
        }
    }
}
