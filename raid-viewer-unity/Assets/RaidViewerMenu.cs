using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    [Serializable] public class ResponseEnvelope { public bool ok; public string error, data; }
    [Serializable] public class VariantInfo
    {
        public string id, mapId, name, kind, sourceMod, version, compatibility, cacheId, preview, cacheStatus, lastExtracted, diagnostic, discovery;
        public bool original, loadable;
        public int cacheSizeMB, sceneCount, bundleCount, bundleMB;
    }
    [Serializable] public class LocationInfo { public string id, name, banner; public float x, y; public bool available; public VariantInfo[] variants; }
    [Serializable] public class LocationsReply { public string gameVersion, sptPath, regionMap; public LocationInfo[] locations; }
    [Serializable] public class PackInfo
    {
        public string id, mapId, name, description, author, locationId, locationName, variantId, variantName, createdAt, updatedAt, gameVersion, compatibility, compatibilityNote, banner;
        public bool legacy, published;
        public int points, worldModifications, addedEnvironment, schemaVersion;
    }
    [Serializable] public class PacksReply { public PackInfo[] packs; }
    [Serializable] public class RecentLocation { public string mapId, variantId, at, name, variantName; public bool available; }
    [Serializable] public class RecentReply { public PackInfo[] packs; public RecentLocation[] locations; }
    [Serializable] public class ModeOption { public string id, label; }
    [Serializable] public class SettingsReply { public string mode, sptPath, gameVersion, loadTier; public float reserveGB; public ModeOption[] modes; public int logicalProcessors, variants; public string[] providers; }
    [Serializable] public class CacheReply { public string status, diagnostic, lastExtracted, folder; public int cacheSizeMB, seconds; }
    [Serializable] public class WorkspaceBegin { public string packName, mapId, variantId, banner; public bool isNew; }
    [Serializable] public class SaveIssue
    {
        public string code, objectId, name, type, interactiveId, sourceHash, transform, sourceFile, operation, reason, support;
        public int sceneIndex;
    }
    [Serializable] public class SaveReply
    {
        public string outcome, message, draftPath, serverPath, registry, revision, packId, mapId, packName, mapName, failedStage, code,
            localStatus, validationStatus, publishedStatus, serverStatus, registryStatus, previousRevision, technical;
        public string[] errors;
        public SaveIssue[] issues;
        public bool synced, written;
    }
    [Serializable] public class DiscoveryExtra { public int locations, cached, extract; public string registry, error; public string[] warnings; public bool done; }
    [Serializable] public class RequestArgs { public string name = "", description = "", author = "", mapId = "", variantId = "", id = "", action = "", mode = ""; public float reserveGB; public bool refresh, save; }

    public sealed partial class RaidViewer
    {
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

        // Screens shown while no map is loaded. The editor itself is drawn when state == "loaded".
        string screen = "main";
        float screenEnteredAt;
        int requestSerial;
        readonly Dictionary<string, Action<ResponseEnvelope>> requestCallbacks = new Dictionary<string, Action<ResponseEnvelope>>();
        readonly Dictionary<string, Texture2D> fileTextures = new Dictionary<string, Texture2D>();
        LocationsReply locationsData;
        PacksReply packsData;
        RecentReply recentData;
        SettingsReply settingsData;
        string menuMessage = "", menuBusy = "";
        float menuBusySince;
        bool menuInitialized, quitConfirmed, pendingCreateWindow;
        string lastRequestReply = "";
        bool menuMessageError;
        LocationInfo selectedLocation;
        VariantInfo selectedVariant;
        string hoveredLocation = "";
        string pendingLocationMap = "", pendingLocationVariant = "";
        bool locationCacheOpen;
        string cacheResult = "";
        string draftName = "", draftDescription = "", draftAuthor = "", createError = "";
        bool createSubmitting;
        string packSearch = "";
        PackInfo selectedPack;
        Vector2 packListScroll, packDetailScroll, menuScroll, locationInfoScroll;
        string renameDraft = "";
        bool renaming, packInfoOpen, confirmDelete;
        // Workspace (an active pack bound to an environment) and its loading screen.
        bool workspaceActive;
        string workspaceLocation = "", workspaceVariant = "", workspaceError = "";
        WorkspaceBegin workspaceInfo = new WorkspaceBegin();
        readonly List<string> completedStages = new List<string>();
        float stageStartedAt;
        string unsavedAction = "";
        bool saveAsOpen;
        string saveAsName = "", saveAsError = "";
        SaveReply saveResult;
        Vector2 saveResultScroll;
        bool saveTechnicalOpen;
        string saveLocateMessage = "";
        GUIStyle bigTitleStyle, menuButtonStyle, menuHeaderStyle, menuPanelStyle, menuTextStyle, menuSelectedStyle, menuDangerStyle, menuWarningStyle;
        Texture2D menuShadeTexture, menuPanelTexture, menuAccentTexture, menuHoverTexture, markerTexture;
        static readonly Color Beige = new Color(.72f, .67f, .54f);

        void EnsureMenuStyles()
        {
            if (bigTitleStyle != null) return;
            menuShadeTexture = ColorTexture(new Color(.02f, .035f, .04f, .82f));
            menuPanelTexture = ColorTexture(new Color(.05f, .085f, .095f, .94f));
            menuAccentTexture = ColorTexture(Beige);
            menuHoverTexture = ColorTexture(new Color(.13f, .19f, .2f, .97f));
            markerTexture = new Texture2D(16, 16, TextureFormat.RGBA32, false);
            for (var y = 0; y < 16; y++) for (var x = 0; x < 16; x++)
            {
                var distance = Mathf.Abs(x - 7.5f) + Mathf.Abs(y - 7.5f);
                markerTexture.SetPixel(x, y, distance < 6.5f ? Color.white : distance < 7.5f ? new Color(1, 1, 1, .5f) : Color.clear);
            }
            markerTexture.Apply();
            bigTitleStyle = new GUIStyle(GUI.skin.label) { fontSize = 42, fontStyle = FontStyle.Bold, wordWrap = true };
            bigTitleStyle.normal.textColor = new Color(.85f, .82f, .7f);
            menuHeaderStyle = new GUIStyle(GUI.skin.label) { fontSize = 12, fontStyle = FontStyle.Bold, wordWrap = true };
            menuHeaderStyle.normal.textColor = new Color(.62f, .66f, .62f);
            menuTextStyle = new GUIStyle(GUI.skin.label) { fontSize = 13, wordWrap = true, richText = false };
            menuTextStyle.normal.textColor = new Color(.82f, .83f, .77f);
            menuWarningStyle = new GUIStyle(menuTextStyle); menuWarningStyle.normal.textColor = new Color(.88f, .72f, .42f);
            menuDangerStyle = new GUIStyle(menuTextStyle); menuDangerStyle.normal.textColor = new Color(.92f, .55f, .48f);
            menuButtonStyle = new GUIStyle(GUI.skin.button) { fontSize = 15, fontStyle = FontStyle.Bold, alignment = TextAnchor.MiddleLeft, padding = new RectOffset(18, 12, 10, 10) };
            menuButtonStyle.normal.background = menuHoverTexture; menuButtonStyle.normal.textColor = new Color(.84f, .84f, .76f);
            menuButtonStyle.hover.background = menuAccentTexture; menuButtonStyle.hover.textColor = new Color(.06f, .09f, .1f);
            menuButtonStyle.active.background = menuAccentTexture; menuButtonStyle.active.textColor = Color.black;
            menuSelectedStyle = new GUIStyle(menuButtonStyle) { fontSize = 13 };
            menuSelectedStyle.normal.background = menuAccentTexture; menuSelectedStyle.normal.textColor = new Color(.06f, .09f, .1f);
            menuPanelStyle = new GUIStyle(GUI.skin.box) { padding = new RectOffset(18, 18, 16, 16) };
            menuPanelStyle.normal.background = menuPanelTexture;
        }

        Texture2D FileTexture(string file)
        {
            if (string.IsNullOrEmpty(file)) return null;
            if (fileTextures.TryGetValue(file, out var cached)) return cached;
            Texture2D texture = null;
            try
            {
                if (File.Exists(file))
                {
                    texture = new Texture2D(2, 2, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
                    if (!texture.LoadImage(File.ReadAllBytes(file), true)) { Destroy(texture); texture = null; }
                }
            }
            catch (Exception error) { AddDiagnostic("Menu image unavailable: " + Path.GetFileName(file) + " (" + error.GetType().Name + ")"); texture = null; }
            fileTextures[file] = texture;
            return texture;
        }

        string Request(string operation, RequestArgs args, Action<ResponseEnvelope> done, string busyLabel = "")
        {
            var id = "r" + (++requestSerial) + "-" + operation;
            requestCallbacks[id] = done;
            if (!string.IsNullOrEmpty(busyLabel)) { menuBusy = busyLabel; menuBusySince = Time.realtimeSinceStartup; }
            QueueEvent("request", id, operation, JsonUtility.ToJson(args ?? new RequestArgs()));
            return id;
        }

        void ReceiveResponse(Command command)
        {
            if (!requestCallbacks.TryGetValue(command.id ?? "", out var callback)) return;
            requestCallbacks.Remove(command.id);
            menuBusy = "";
            var envelope = JsonUtility.FromJson<ResponseEnvelope>(string.IsNullOrEmpty(command.payload) ? "{}" : command.payload) ?? new ResponseEnvelope();
            if (!envelope.ok && string.IsNullOrEmpty(envelope.error)) envelope.error = "The Generation Tool did not complete the request.";
            try { callback(envelope); }
            catch (Exception error) { ShowMenuMessage("Editor response could not be read: " + error.Message, true); }
        }

        static T Data<T>(ResponseEnvelope envelope) where T : class => string.IsNullOrEmpty(envelope?.data) ? null : JsonUtility.FromJson<T>(envelope.data);

        void ShowMenuMessage(string message, bool error = false) { menuMessage = message ?? ""; menuMessageError = error; if (!string.IsNullOrEmpty(message)) AddDiagnostic(message); }

        void SetScreen(string next)
        {
            screen = next; screenEnteredAt = Time.realtimeSinceStartup; menuMessage = "";
            if (next == "main") RefreshRecent();
            if (next == "locations") RefreshLocations(false);
            if (next == "packs") { RefreshPacks(); renaming = false; confirmDelete = false; packInfoOpen = false; }
            if (next == "settings") RefreshSettings();
        }

        void RefreshRecent() => Request("recent", null, reply => { if (reply.ok) recentData = Data<RecentReply>(reply); });
        void RefreshPacks() => Request("packs", null, reply =>
        {
            if (!reply.ok) { ShowMenuMessage(reply.error, true); return; }
            packsData = Data<PacksReply>(reply);
            if (selectedPack != null) selectedPack = packsData?.packs?.FirstOrDefault(pack => pack.id == selectedPack.id);
        }, "Reading saved packs");
        void RefreshSettings() => Request("settings", null, reply => { if (reply.ok) settingsData = Data<SettingsReply>(reply); else ShowMenuMessage(reply.error, true); }, "Reading settings");

        // Location discovery screen state. Stage, counts and progress come from the Generation Tool's real
        // discovery; the radar sweep is decoration only and never stands in for progress.
        static readonly string[] DiscoverySteps = { "Locating the configured game installation", "Reading the native location database",
            "Resolving map scene manifests", "Checking existing map caches", "Discovering installed environments", "Validating supported locations" };
        bool discoveryActive, discoveryForced, discoveryRefreshFlag;
        float discoveryRequestedAt = -1, discoveryProgress = -1, discoveryElapsed;
        int discoveryStep;
        string discoveryStage = "", discoveryDetail = "", discoveryCurrent = "", discoveryError = "";
        DiscoveryExtra discoveryExtra = new DiscoveryExtra();
        Texture2D radarTexture, sweepTexture, gridTexture;

        void HandleDiscoveryProgress(Command command)
        {
            if (command.completedScenes > 0) discoveryStep = command.completedScenes;
            discoveryStage = command.kind ?? discoveryStage;
            discoveryDetail = command.name ?? "";
            discoveryCurrent = command.path ?? "";
            discoveryProgress = command.progress;
            discoveryElapsed = command.elapsedSeconds;
            try { discoveryExtra = JsonUtility.FromJson<DiscoveryExtra>(command.payload ?? "{}") ?? discoveryExtra; } catch { /* keep the last counts */ }
            if (!string.IsNullOrEmpty(discoveryExtra.error)) discoveryError = discoveryExtra.error;
        }

        void RefreshLocations(bool refresh)
        {
            discoveryActive = true; discoveryForced = refresh || locationsData == null; discoveryRefreshFlag = refresh;
            discoveryRequestedAt = Time.realtimeSinceStartup; discoveryError = ""; discoveryStep = 0; discoveryStage = "";
            discoveryDetail = ""; discoveryCurrent = ""; discoveryProgress = -1; discoveryExtra = new DiscoveryExtra();
            // Capture the requested preselection now; replies to overlapping requests may arrive in any order.
            var wantMap = pendingLocationMap;
            var wantVariant = string.IsNullOrEmpty(pendingLocationVariant) ? "original" : pendingLocationVariant;
            var wantCreate = pendingCreateWindow;
            pendingLocationMap = pendingLocationVariant = ""; pendingCreateWindow = false;
            Request("locations", new RequestArgs { refresh = refresh }, reply =>
            {
                discoveryActive = false;
                if (!reply.ok) { discoveryError = reply.error; AddDiagnostic("Map discovery failed: " + reply.error); return; }
                discoveryForced = false; discoveryError = "";
                locationsData = Data<LocationsReply>(reply);
                var keepLocation = selectedLocation?.id;
                var keepVariant = selectedVariant != null ? selectedVariant.mapId + "/" + selectedVariant.id : "";
                selectedLocation = null; selectedVariant = null;
                foreach (var location in locationsData?.locations ?? Array.Empty<LocationInfo>())
                {
                    if (!string.IsNullOrEmpty(wantMap))
                    {
                        var match = location.variants.FirstOrDefault(entry => entry.mapId == wantMap && entry.id == wantVariant);
                        if (match != null) { SelectLocation(location); selectedVariant = match; }
                    }
                    else if (location.id == keepLocation)
                    {
                        SelectLocation(location);
                        selectedVariant = location.variants.FirstOrDefault(entry => entry.mapId + "/" + entry.id == keepVariant) ?? selectedVariant;
                    }
                }
                if (wantCreate && selectedVariant != null && selectedVariant.loadable) OpenCreateWindow();
                if (refresh) ShowMenuMessage("Installed map variants refreshed: " + (locationsData?.locations ?? Array.Empty<LocationInfo>()).Sum(location => location.variants.Count(entry => !entry.original)) + " modded environments detected.");
            });
        }

        void SelectLocation(LocationInfo location)
        {
            selectedLocation = location; cacheResult = ""; locationCacheOpen = false; locationInfoScroll = Vector2.zero;
            // With a single compatible environment it is preselected; otherwise the first loadable one is.
            selectedVariant = location?.variants?.FirstOrDefault(entry => entry.loadable) ?? location?.variants?.FirstOrDefault();
        }

        void HandleMenuCommand(Command command)
        {
            if (state == "loaded" || workspaceActive) return;
            BringToFront();
            if (command.kind == "locations" || command.kind == "create") { pendingLocationMap = command.name ?? ""; pendingLocationVariant = command.path ?? ""; pendingCreateWindow = command.kind == "create"; SetScreen("locations"); }
            else if (command.kind == "refresh-locations") { screen = "locations"; screenEnteredAt = Time.realtimeSinceStartup; RefreshLocations(true); }
            else if (command.kind == "packs") SetScreen("packs");
            else if (command.kind == "settings") SetScreen("settings");
            else SetScreen("main");
        }

        void HandleWorkspaceCommand(Command command)
        {
            if (command.kind == "begin")
            {
                workspaceActive = true; workspaceError = ""; unsavedAction = "";
                workspaceLocation = command.name ?? ""; workspaceVariant = command.path ?? "";
                workspaceInfo = JsonUtility.FromJson<WorkspaceBegin>(string.IsNullOrEmpty(command.payload) ? "{}" : command.payload) ?? new WorkspaceBegin();
                completedStages.Clear(); loadBegan = Time.realtimeSinceStartup; stageStartedAt = loadBegan;
                loadingStage = "Opening pack"; loadingOperation = workspaceInfo.packName ?? ""; lastLoadingStage = loadingStage;
                extractionProgress = 0; extractionStats = null; usingCache = false; issue = "";
                createSubmitting = false;
                AddDiagnostic("Opening " + workspaceInfo.packName + " on " + workspaceLocation + " / " + workspaceVariant);
                BringToFront();
            }
            else if (command.kind == "error" && workspaceActive) { workspaceError = command.payload ?? "Map loading failed."; AddDiagnostic("Load failed: " + workspaceError); }
            else if (command.kind == "end")
            {
                // The Generation Tool owns the active pack; when it closes the workspace the editor follows.
                workspaceActive = false; workspaceError = ""; unsavedAction = ""; saveAsOpen = false;
                settingsOpen = false; openToolbarMenu = ""; SetNavigation(false);
                if (state == "error") { state = "idle"; issue = ""; }
                SetScreen("main");
            }
        }

        void RecordStage(string previous)
        {
            if (string.IsNullOrEmpty(previous) || previous == "Waiting" || completedStages.Contains(previous)) return;
            completedStages.Add(previous + "  ·  " + Mathf.Max(0, Time.realtimeSinceStartup - stageStartedAt).ToString("0.0") + " s");
            stageStartedAt = Time.realtimeSinceStartup;
        }

        void BringToFront()
        {
            var window = ViewerWindow();
            if (window == IntPtr.Zero) return;
            if (IsIconic(window)) ShowWindow(window, 9);
            // Windows only lets the foreground process change focus; a synthetic Alt tap lifts that lock.
            keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
            SetForegroundWindow(window); BringWindowToTop(window);
        }

        static bool SignalExistingInstance(int port)
        {
            try
            {
                using (var client = new TcpClient())
                {
                    if (!client.ConnectAsync("127.0.0.1", port).Wait(800)) return false;
                    var bytes = Encoding.UTF8.GetBytes("{\"action\":\"focus-window\"}\n");
                    client.GetStream().Write(bytes, 0, bytes.Length);
                    return true;
                }
            }
            catch { return false; }
        }

        void MenuBack()
        {
            if (screen == "create") { screen = "locations"; createError = ""; }
            else if (screen != "main") SetScreen("main");
        }

        // ---------- Drawing ----------

        void DrawMenuBackdrop(float mapAlpha, float shade = .55f)
        {
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), darkTexture);
            var map = FileTexture(locationsData?.regionMap);
            if (map != null)
            {
                var size = Mathf.Max(Screen.width, Screen.height) * .9f;
                var previous = GUI.color; GUI.color = new Color(.75f, .8f, .78f, mapAlpha);
                GUI.DrawTexture(new Rect(Screen.width - size * .82f, (Screen.height - size) / 2f, size, size), map, ScaleMode.ScaleToFit);
                GUI.color = previous;
            }
            if (shade > 0) GUI.DrawTexture(new Rect(0, 0, Screen.width * shade, Screen.height), menuShadeTexture);
        }

        void DrawMenu()
        {
            if (!menuInitialized) { menuInitialized = true; RefreshLocations(false); RefreshRecent(); }
            var fade = Mathf.Clamp01((Time.realtimeSinceStartup - screenEnteredAt) / .3f);
            var previous = GUI.color; GUI.color = new Color(1, 1, 1, Mathf.Lerp(.35f, 1f, fade));
            switch (screen)
            {
                case "locations": DrawLocationPicker(); break;
                case "create": DrawLocationPicker(); if (!DiscoveryScreenVisible) DrawCreatePack(); break;
                case "packs": DrawPackBrowser(); break;
                case "settings": DrawMenuSettings(); break;
                default: DrawMainMenu(); break;
            }
            GUI.color = previous;
            DrawMenuStatus();
            if (settingsOpen) DrawSettings();
        }

        void DrawMenuStatus()
        {
            // Requests are drained by the Generation Tool; if nothing collects them, say so.
            var waiting = Time.realtimeSinceStartup - menuBusySince > 10f && pendingEvents.Count > 0;
            var text = !string.IsNullOrEmpty(menuBusy) ? menuBusy + "…" + (waiting ? "  Waiting for the SPT Generation Tool. Open the map editor from its Raid Editor page." : "") : menuMessage;
            if (string.IsNullOrEmpty(text)) return;
            var style = !string.IsNullOrEmpty(menuBusy) ? menuHeaderStyle : menuMessageError ? menuDangerStyle : menuTextStyle;
            var width = Mathf.Min(760, Screen.width - 40);
            GUI.Box(new Rect((Screen.width - width) / 2f, Screen.height - 54, width, 38), "", menuPanelStyle);
            GUI.Label(new Rect((Screen.width - width) / 2f + 14, Screen.height - 47, width - 28, 26), text, style);
        }

        void DrawMainMenu()
        {
            DrawMenuBackdrop(.55f);
            var left = Mathf.Max(40, Screen.width * .07f);
            var width = Mathf.Min(440, Screen.width * .4f);
            GUILayout.BeginArea(new Rect(left, Screen.height * .14f, width, Screen.height * .8f));
            GUILayout.Label("SPT GENERATION TOOL", menuHeaderStyle);
            GUILayout.Label("RAID EDITOR", bigTitleStyle);
            GUILayout.Label("Standalone Tarkov map editing workspace", menuTextStyle);
            GUILayout.Space(34);
            if (GUILayout.Button("CREATE NEW RAID PACK", menuButtonStyle, GUILayout.Height(50))) SetScreen("locations");
            GUILayout.Space(6);
            if (GUILayout.Button("OPEN EXISTING RAID PACK", menuButtonStyle, GUILayout.Height(50))) SetScreen("packs");
            GUILayout.Space(6);
            if (GUILayout.Button("SETTINGS", menuButtonStyle, GUILayout.Height(50))) SetScreen("settings");
            GUILayout.Space(6);
            if (GUILayout.Button("EXIT MAP EDITOR", menuButtonStyle, GUILayout.Height(50))) Application.Quit();
            GUILayout.Space(28);
            var recent = recentData?.packs ?? Array.Empty<PackInfo>();
            GUILayout.Label("RECENT PACKS", menuHeaderStyle);
            if (recent.Length == 0) GUILayout.Label("Packs you create or open appear here.", mutedStyle);
            foreach (var pack in recent.Take(5))
            {
                GUI.enabled = pack.compatibility != "blocked";
                if (GUILayout.Button(pack.name + "\n" + pack.locationName + "  |  " + pack.variantName + (string.IsNullOrEmpty(pack.updatedAt) ? "" : "  |  " + ShortDate(pack.updatedAt)), rowStyle, GUILayout.Height(44)))
                    OpenPack(pack);
                GUI.enabled = true;
            }
            GUILayout.EndArea();
        }

        static string ShortDate(string iso) => DateTime.TryParse(iso, null, System.Globalization.DateTimeStyles.RoundtripKind, out var value) ? value.ToLocalTime().ToString("yyyy-MM-dd HH:mm") : iso;

        void OpenPack(PackInfo pack)
        {
            if (pack == null) return;
            if (pack.compatibility == "blocked") { ShowMenuMessage(pack.compatibilityNote, true); return; }
            Request("open-pack", new RequestArgs { id = pack.id, mapId = pack.mapId }, reply => { if (!reply.ok) ShowMenuMessage(reply.error, true); }, "Opening " + pack.name);
        }

        void EnsureDiscoveryTextures()
        {
            if (radarTexture != null) return;
            const int size = 256;
            radarTexture = new Texture2D(size, size, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            sweepTexture = new Texture2D(size, size, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            var green = new Color(.55f, .68f, .45f);
            for (var y = 0; y < size; y++) for (var x = 0; x < size; x++)
            {
                var dx = (x - size / 2f + .5f) / (size / 2f); var dy = (y - size / 2f + .5f) / (size / 2f);
                var r = Mathf.Sqrt(dx * dx + dy * dy);
                var ring = Mathf.Abs(r - .33f) < .008f || Mathf.Abs(r - .66f) < .008f || Mathf.Abs(r - .985f) < .012f;
                var cross = (Mathf.Abs(dx) < .004f || Mathf.Abs(dy) < .004f) && r < 1f;
                var grid = r < 1f && (Mathf.Abs(dx * 8 - Mathf.Round(dx * 8)) < .03f || Mathf.Abs(dy * 8 - Mathf.Round(dy * 8)) < .03f);
                radarTexture.SetPixel(x, y, r > 1f ? Color.clear : ring || cross ? new Color(green.r, green.g, green.b, .55f) :
                    grid ? new Color(green.r, green.g, green.b, .10f) : new Color(.06f, .10f, .09f, .85f));
                // Sweep: a wedge trailing behind the 0-degree edge, fading with angle.
                var angle = Mathf.Repeat(Mathf.Atan2(dy, dx) * Mathf.Rad2Deg, 360f);
                var alpha = r < 1f && angle < 55f ? (1f - angle / 55f) * .45f : 0f;
                sweepTexture.SetPixel(x, y, new Color(green.r, green.g, green.b, alpha));
            }
            radarTexture.Apply(); sweepTexture.Apply();
            gridTexture = new Texture2D(48, 48, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Repeat, filterMode = FilterMode.Point };
            for (var y = 0; y < 48; y++) for (var x = 0; x < 48; x++)
                gridTexture.SetPixel(x, y, x == 0 || y == 0 ? new Color(.55f, .68f, .45f, .06f) : Color.clear);
            gridTexture.Apply();
        }

        bool DiscoveryScreenVisible => locationsData == null || (discoveryActive && discoveryForced) || !string.IsNullOrEmpty(discoveryError);

        void DrawDiscovery()
        {
            EnsureDiscoveryTextures();
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), darkTexture);
            GUI.DrawTextureWithTexCoords(new Rect(0, 0, Screen.width, Screen.height), gridTexture, new Rect(0, 0, Screen.width / 48f, Screen.height / 48f));
            var width = Mathf.Min(960, Screen.width - 48);
            var height = Mathf.Min(600, Screen.height - 48);
            var area = new Rect((Screen.width - width) / 2f, (Screen.height - height) / 2f, width, height);
            GUI.Box(area, "", menuPanelStyle);
            GUI.Label(new Rect(area.x + 28, area.y + 22, width - 56, 20), "SPT GENERATION TOOL  /  RAID EDITOR", menuHeaderStyle);
            GUI.Label(new Rect(area.x + 28, area.y + 40, width - 56, 56), "DISCOVERING ENVIRONMENTS", bigTitleStyle);
            GUI.Label(new Rect(area.x + 28, area.y + 96, width - 56, 22), "Preparing your map selection workspace", menuTextStyle);
            var radarSize = Mathf.Min(230f, height - 300f);
            var radar = new Rect(area.x + 32, area.y + 140, radarSize, radarSize);
            GUI.DrawTexture(radar, radarTexture);
            var matrix = GUI.matrix;
            GUIUtility.RotateAroundPivot(Mathf.Repeat(Time.realtimeSinceStartup * 72f, 360f), radar.center);
            GUI.DrawTexture(radar, sweepTexture);
            GUI.matrix = matrix;
            var previous = GUI.color;
            var blips = new[] { new Vector2(.28f, .3f), new Vector2(.68f, .22f), new Vector2(.32f, .7f), new Vector2(.74f, .66f) };
            for (var i = 0; i < blips.Length; i++)
            {
                GUI.color = new Color(.72f, .82f, .58f, .35f + .35f * Mathf.Sin(Time.realtimeSinceStartup * 2f + i * 1.7f));
                GUI.DrawTexture(new Rect(radar.x + blips[i].x * radar.width - 4, radar.y + blips[i].y * radar.height - 4, 8, 8), markerTexture);
            }
            GUI.color = previous;
            GUILayout.BeginArea(new Rect(radar.xMax + 34, area.y + 136, area.xMax - radar.xMax - 62, radarSize + 20));
            var failed = !string.IsNullOrEmpty(discoveryError);
            for (var i = 0; i < DiscoverySteps.Length; i++)
            {
                var number = i + 1;
                var done = !failed && (discoveryExtra.done || discoveryStep > number);
                var current = !done && discoveryStep == number;
                var style = done ? lootAccentStyle : current ? (failed ? menuDangerStyle : menuTextStyle) : mutedStyle;
                GUILayout.Label((done ? "\u2713  " : current ? "\u203a  " : "\u25cb  ") + DiscoverySteps[i], style);
                if (current && !string.IsNullOrEmpty(discoveryDetail)) GUILayout.Label("     " + discoveryDetail, mutedStyle);
            }
            if (discoveryExtra.done && !failed) GUILayout.Label("\u203a  Preparing the map selection interface", menuTextStyle);
            GUILayout.EndArea();
            GUILayout.BeginArea(new Rect(area.x + 28, area.yMax - 150, width - 56, 136));
            GUILayout.BeginHorizontal();
            GUILayout.Label(failed ? "DISCOVERY FAILED" : (string.IsNullOrEmpty(discoveryStage) ? "WAITING FOR THE GENERATION TOOL" : discoveryStage.ToUpperInvariant()), failed ? menuDangerStyle : menuHeaderStyle);
            GUILayout.FlexibleSpace();
            if (discoveryProgress >= 0 && !failed) GUILayout.Label(Mathf.RoundToInt(Mathf.Clamp01(discoveryProgress) * 100) + "%", menuHeaderStyle);
            GUILayout.EndHorizontal();
            var track = GUILayoutUtility.GetRect(10, 6, GUILayout.ExpandWidth(true));
            GUI.DrawTexture(track, lineTexture);
            if (!failed)
            {
                if (discoveryProgress >= 0) { var fill = track; fill.width *= Mathf.Clamp01(discoveryProgress); GUI.DrawTexture(fill, progressTexture); }
                else
                {
                    // Indeterminate: a moving segment, because this stage reports no measurable fraction.
                    var phase = Mathf.Repeat(Time.realtimeSinceStartup * .6f, 1.35f) - .35f;
                    var segment = new Rect(track.x + Mathf.Max(0, phase) * track.width, track.y, track.width * .35f, track.height);
                    segment.width = Mathf.Min(segment.width, track.xMax - segment.x);
                    if (segment.width > 0) GUI.DrawTexture(segment, progressTexture);
                }
            }
            GUILayout.Space(6);
            var elapsed = discoveryElapsed > 0 ? discoveryElapsed : discoveryRequestedAt >= 0 ? Time.realtimeSinceStartup - discoveryRequestedAt : 0;
            GUILayout.Label(discoveryExtra.locations + " locations discovered   \u00b7   " + discoveryExtra.cached + " cached   \u00b7   " + discoveryExtra.extract +
                " need extraction   \u00b7   " + elapsed.ToString("0.0") + " s" + (string.IsNullOrEmpty(discoveryExtra.registry) ? "" :
                "   \u00b7   registry: " + (discoveryExtra.registry == "scan" ? "full scan" : discoveryExtra.registry == "cached" ? "saved (validated)" : "this session")), mutedStyle);
            if (!string.IsNullOrEmpty(discoveryCurrent) && !failed) GUILayout.Label("Inspecting: " + discoveryCurrent, mutedStyle);
            foreach (var warning in (discoveryExtra.warnings ?? Array.Empty<string>()).Take(2)) GUILayout.Label("Warning: " + warning, menuWarningStyle);
            if (failed)
            {
                GUILayout.Label(discoveryError, menuDangerStyle);
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("RETRY", menuSelectedStyle, GUILayout.Height(36), GUILayout.Width(140))) RefreshLocations(discoveryRefreshFlag);
                if (GUILayout.Button("BACK", menuButtonStyle, GUILayout.Height(36), GUILayout.Width(120))) { discoveryError = ""; SetScreen("main"); }
                GUILayout.EndHorizontal();
            }
            else if (!discoveryActive && discoveryRequestedAt < 0) GUILayout.Label("Waiting for the Generation Tool. Open the map editor from its Raid Editor page.", mutedStyle);
            GUILayout.EndArea();
        }

        void DrawLocationPicker()
        {
            if (DiscoveryScreenVisible) { DrawDiscovery(); return; }
            DrawMenuBackdrop(0f, 0f);
            var panelWidth = Mathf.Clamp(Screen.width * .3f, 360, 480);
            var top = 96f;
            GUI.Label(new Rect(32, 14, 600, 22), "PREPARE YOUR RAID PACK", menuHeaderStyle);
            GUI.Label(new Rect(32, 30, 900, 58), "SELECT LOCATION", bigTitleStyle);
            if (GUI.Button(new Rect(Screen.width - panelWidth - 140, 26, 110, 34), "BACK", menuButtonStyle)) { SetScreen("main"); return; }
            if (GUI.Button(new Rect(Screen.width - panelWidth - 360, 26, 210, 34), "REFRESH LOCATIONS", menuButtonStyle)) { RefreshLocations(true); return; }
            var areaWidth = Screen.width - panelWidth - 64;
            var areaHeight = Screen.height - top - 90;
            var size = Mathf.Min(areaWidth, areaHeight);
            var mapRect = new Rect(32 + (areaWidth - size) / 2f, top + (areaHeight - size) / 2f, size, size);
            var map = FileTexture(locationsData?.regionMap);
            if (map != null) GUI.DrawTexture(mapRect, map, ScaleMode.ScaleToFit);
            else GUI.Label(new Rect(mapRect.x + 20, mapRect.center.y, mapRect.width - 40, 40), locationsData == null ? "Discovering installed locations…" : "The native region map could not be read from the game files; locations are listed below.", menuTextStyle);
            var locations = locationsData?.locations ?? Array.Empty<LocationInfo>();
            var pointer = Event.current.mousePosition;
            hoveredLocation = "";
            foreach (var location in locations.Where(entry => entry.x >= 0 && entry.y >= 0))
            {
                var center = new Vector2(mapRect.x + location.x * mapRect.width, mapRect.y + location.y * mapRect.height);
                var label = location.name.ToUpperInvariant();
                var labelWidth = buttonStyle.CalcSize(new GUIContent(label)).x + 26;
                var hit = new Rect(center.x - 10, center.y - 14, labelWidth + 20, 28);
                var hovered = hit.Contains(pointer);
                if (hovered) hoveredLocation = location.id;
                var selected = selectedLocation?.id == location.id;
                var previous = GUI.color;
                GUI.color = !location.available ? new Color(.45f, .47f, .46f, .9f) : selected ? Beige : hovered ? new Color(.92f, .9f, .8f) : new Color(.8f, .8f, .74f);
                var markerSize = selected || hovered ? 18 : 14;
                GUI.DrawTexture(new Rect(center.x - markerSize / 2f, center.y - markerSize / 2f, markerSize, markerSize), markerTexture);
                GUI.color = previous;
                var style = selected ? selectedStyle : hovered ? rowStyle : buttonStyle;
                var before = GUI.color; if (!location.available) GUI.color = new Color(1, 1, 1, .55f);
                if (GUI.Button(new Rect(center.x + 12, center.y - 13, labelWidth, 26), label, style)) SelectLocation(location);
                GUI.color = before;
            }
            var unplaced = locations.Where(entry => entry.x < 0 || entry.y < 0).ToArray();
            if (unplaced.Length > 0)
            {
                GUILayout.BeginArea(new Rect(32, Screen.height - 84, areaWidth, 34));
                GUILayout.BeginHorizontal();
                GUILayout.Label("OTHER DISCOVERED LOCATIONS", menuHeaderStyle, GUILayout.Width(220));
                foreach (var location in unplaced) { GUI.enabled = true; if (ToolButton(location.name, selectedLocation?.id == location.id, GUILayout.Width(150))) SelectLocation(location); }
                GUILayout.EndHorizontal();
                GUILayout.EndArea();
            }
            DrawLocationPanel(new Rect(Screen.width - panelWidth - 24, top, panelWidth, Screen.height - top - 70));
        }

        void DrawLocationPanel(Rect area)
        {
            GUILayout.BeginArea(area, menuPanelStyle);
            if (selectedLocation == null)
            {
                GUILayout.Label("LOCATION", menuHeaderStyle);
                GUILayout.Label(locationsData == null ? "Discovering installed locations and environments…" : "Select a location on the map to see its environments, cache and compatibility.", menuTextStyle);
                GUILayout.FlexibleSpace();
                if (locationsData != null && ToolButton("Refresh installed maps and variants")) RefreshLocations(true);
                GUILayout.EndArea();
                return;
            }
            var location = selectedLocation;
            var banner = FileTexture(location.banner);
            if (banner != null)
            {
                var rect = GUILayoutUtility.GetRect(area.width - 36, (area.width - 36) * .5f, GUILayout.ExpandWidth(true));
                GUI.DrawTexture(rect, banner, ScaleMode.ScaleAndCrop);
            }
            GUILayout.Label(location.name.ToUpperInvariant(), titleStyle);
            GUILayout.Label(location.available ? "Available for editing" : "Not available: no loadable environment was found in this installation.", location.available ? menuTextStyle : menuWarningStyle);
            locationInfoScroll = GUILayout.BeginScrollView(locationInfoScroll);
            var variants = location.variants ?? Array.Empty<VariantInfo>();
            if (variants.Length > 1)
            {
                GUILayout.Space(6);
                GUILayout.Label("ENVIRONMENT", menuHeaderStyle);
                foreach (var variant in variants)
                {
                    var label = variant.name + "\n" + (variant.original ? "Original native environment" : (string.IsNullOrEmpty(variant.sourceMod) ? "Mod" : variant.sourceMod) +
                        (string.IsNullOrEmpty(variant.version) ? "" : " " + variant.version)) + (variant.loadable ? "" : "  ·  " + CompatibilityLabel(variant));
                    var before = GUI.color; if (!variant.loadable) GUI.color = new Color(1, 1, 1, .6f);
                    if (GUILayout.Button(label, selectedVariant == variant ? selectedStyle : rowStyle, GUILayout.Height(42))) { selectedVariant = variant; cacheResult = ""; }
                    GUI.color = before;
                }
            }
            var chosen = selectedVariant;
            if (chosen != null)
            {
                GUILayout.Space(8);
                GUILayout.Label("SELECTED ENVIRONMENT", menuHeaderStyle);
                var preview = chosen.original ? null : FileTexture(chosen.preview);
                if (preview != null) { var rect = GUILayoutUtility.GetRect(area.width - 60, (area.width - 60) * .42f, GUILayout.ExpandWidth(true)); GUI.DrawTexture(rect, preview, ScaleMode.ScaleAndCrop); }
                GUILayout.Label(chosen.name + (chosen.original ? "  —  Original native environment" : "  —  Modded environment"), menuTextStyle);
                if (!chosen.original) GUILayout.Label("Source: " + chosen.sourceMod + (string.IsNullOrEmpty(chosen.version) ? "" : "  v" + chosen.version) + "   ·   " + KindLabel(chosen.kind), mutedStyle);
                GUILayout.Label("Compatibility: " + CompatibilityLabel(chosen), chosen.loadable ? mutedStyle : menuWarningStyle);
                GUILayout.Label("Cache: " + chosen.cacheStatus + (chosen.cacheSizeMB > 0 ? "  ·  " + chosen.cacheSizeMB.ToString("N0") + " MB" : "") +
                    (string.IsNullOrEmpty(chosen.lastExtracted) ? "" : "  ·  extracted " + ShortDate(chosen.lastExtracted)), mutedStyle);
                if (chosen.loadable)
                    GUILayout.Label(chosen.cacheStatus == "Ready to load" || chosen.cacheStatus == "Experimental support"
                        ? "Extraction: not required; the validated cache is reused."
                        : chosen.original ? "Extraction: the first load extracts " + chosen.sceneCount + " native scenes into this environment's own cache. Later loads reuse it."
                        : "Extraction: the first load reuses the original " + selectedLocation.name + " cache where it is valid, extracts this environment's added scenes into its own cache and applies the mod's rules. The original cache is never changed.", mutedStyle);
                else if (chosen.bundleCount > 0) GUILayout.Label("Assets: " + chosen.bundleCount + " mod bundles (" + chosen.bundleMB.ToString("N0") + " MB)" + (chosen.sceneCount > 0 ? (chosen.kind == "overlay" ? ", additive event layer" : ", " + chosen.sceneCount + " scene replacements") : ""), mutedStyle);
                GUILayout.Label("Cache identity: " + chosen.cacheId, mutedStyle);
                if (!string.IsNullOrEmpty(chosen.diagnostic)) GUILayout.Label(chosen.diagnostic, chosen.loadable ? mutedStyle : menuWarningStyle);
                if (!chosen.original && !string.IsNullOrEmpty(chosen.discovery)) GUILayout.Label("Discovered through: " + chosen.discovery, mutedStyle);
                GUILayout.Space(8);
                if (ToolButton(locationCacheOpen ? "Hide location cache options" : "Location cache options", locationCacheOpen)) locationCacheOpen = !locationCacheOpen;
                if (locationCacheOpen) DrawLocationCacheTools(chosen);
            }
            GUILayout.EndScrollView();
            GUI.enabled = chosen != null && chosen.loadable && string.IsNullOrEmpty(menuBusy);
            if (GUILayout.Button("CONTINUE", menuSelectedStyle, GUILayout.Height(46))) OpenCreateWindow();
            GUI.enabled = true;
            GUILayout.EndArea();
        }

        void OpenCreateWindow()
        {
            draftName = ""; draftDescription = ""; draftAuthor = PlayerPrefs.GetString("raid.pack.author", ""); createError = ""; createSubmitting = false;
            screen = "create"; screenEnteredAt = Time.realtimeSinceStartup;
            RefreshPacks();
        }

        static string KindLabel(string kind) => kind == "scene-replacement" ? "scene replacement" : kind == "scene-preset-swap" ? "scene preset swap" : kind == "overlay" ? "event overlay" : "native";
        static string CompatibilityLabel(VariantInfo variant) => variant.compatibility == "supported" ? "Supported" :
            variant.compatibility == "missing-dependency" ? "Detected, missing a dependency" :
            variant.compatibility == "detected-unsupported" ? "Detected, not loadable yet" : "Unavailable";

        void DrawLocationCacheTools(VariantInfo variant)
        {
            if (!variant.loadable) { GUILayout.Label("Cache tools become available when this environment can be extracted.", mutedStyle); return; }
            GUI.enabled = string.IsNullOrEmpty(menuBusy);
            GUILayout.BeginHorizontal();
            if (ToolButton("Validate")) CacheAction(variant, "validate");
            if (ToolButton("Info")) CacheAction(variant, "info");
            if (ToolButton("Open folder")) CacheAction(variant, "open");
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            if (ToolButton("Rebuild cache")) CacheAction(variant, "rebuild");
            if (ToolButton(confirmDelete ? "Confirm delete" : "Delete cache")) { if (confirmDelete) { confirmDelete = false; CacheAction(variant, "delete"); } else confirmDelete = true; }
            GUILayout.EndHorizontal();
            GUI.enabled = true;
            if (menuBusy.StartsWith("Cache", StringComparison.Ordinal) && extractionProgress > 0) ProgressBar(extractionProgress, loadingStage);
            if (!string.IsNullOrEmpty(cacheResult)) GUILayout.Label(cacheResult, mutedStyle);
        }

        void CacheAction(VariantInfo variant, string action)
        {
            cacheResult = ""; extractionProgress = 0;
            Request("cache", new RequestArgs { mapId = variant.mapId, variantId = variant.id, action = action }, reply =>
            {
                if (!reply.ok) { cacheResult = reply.error; return; }
                var result = Data<CacheReply>(reply) ?? new CacheReply();
                cacheResult = action == "rebuild" ? "Cache rebuilt in " + result.seconds + " s." : action == "delete" ? "Cache deleted. The next load extracts the map again." :
                    action == "open" ? "Opened " + result.folder : result.status + (result.cacheSizeMB > 0 ? "  ·  " + result.cacheSizeMB.ToString("N0") + " MB" : "") +
                    (string.IsNullOrEmpty(result.lastExtracted) ? "" : "  ·  " + ShortDate(result.lastExtracted)) + (string.IsNullOrEmpty(result.diagnostic) ? "" : "  ·  " + result.diagnostic);
                if (action == "rebuild" || action == "delete" || action == "validate") RefreshLocations(false);
            }, "Cache " + action + ": " + variant.mapId);
        }

        string NameProblem(string name)
        {
            var trimmed = (name ?? "").Trim();
            if (trimmed.Length == 0) return "Enter a pack name.";
            if (trimmed.Length > 100) return "Pack names can be at most 100 characters.";
            if (trimmed.IndexOfAny(new[] { '<', '>', ':', '"', '/', '\\', '|', '?', '*' }) >= 0 || trimmed.Any(char.IsControl)) return "Pack names cannot contain < > : \" / \\ | ? * or control characters.";
            if (trimmed.EndsWith(".", StringComparison.Ordinal) || System.Text.RegularExpressions.Regex.IsMatch(trimmed, "^(con|prn|aux|nul|com\\d|lpt\\d)$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return "That name is reserved by Windows.";
            if ((packsData?.packs ?? Array.Empty<PackInfo>()).Any(pack => string.Equals(pack.name.Trim(), trimmed, StringComparison.OrdinalIgnoreCase))) return "A pack with this name already exists.";
            return "";
        }

        void DrawCreatePack()
        {
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
            var width = Mathf.Min(560, Screen.width - 40);
            var height = Mathf.Min(560, Screen.height - 40);
            GUILayout.BeginArea(new Rect((Screen.width - width) / 2f, (Screen.height - height) / 2f, width, height), menuPanelStyle);
            GUILayout.Label("NAME YOUR PACK TO CONTINUE", titleStyle);
            GUILayout.Space(6);
            GUILayout.Label("LOCATION", menuHeaderStyle);
            GUILayout.Label(selectedLocation?.name ?? "", menuTextStyle);
            GUILayout.Label("ENVIRONMENT", menuHeaderStyle);
            GUILayout.Label((selectedVariant?.name ?? "") + (selectedVariant != null && selectedVariant.original ? "  —  native environment" : "  —  " + selectedVariant?.sourceMod), menuTextStyle);
            GUILayout.Space(8);
            GUILayout.Label("PACK NAME *", menuHeaderStyle);
            GUI.SetNextControlName("field-create-name");
            draftName = GUILayout.TextField(draftName, 100, fieldStyle, GUILayout.Height(28));
            GUILayout.Label("DESCRIPTION (OPTIONAL)", menuHeaderStyle);
            GUI.SetNextControlName("field-create-description");
            draftDescription = GUILayout.TextArea(draftDescription, 1000, fieldStyle, GUILayout.Height(84));
            GUILayout.Label("AUTHOR (OPTIONAL)", menuHeaderStyle);
            GUI.SetNextControlName("field-create-author");
            draftAuthor = GUILayout.TextField(draftAuthor, 100, fieldStyle, GUILayout.Height(28));
            var problem = NameProblem(draftName);
            GUILayout.Space(6);
            GUILayout.Label("New workspace: a separate raid pack bound to " + (selectedLocation?.name ?? "") + " / " + (selectedVariant?.name ?? "") +
                ". It is saved once the map has loaded and does not change the original environment.", mutedStyle);
            if (!string.IsNullOrEmpty(createError)) GUILayout.Label(createError, menuDangerStyle);
            else if (draftName.Length > 0 && problem != "") GUILayout.Label(problem, menuWarningStyle);
            GUILayout.FlexibleSpace();
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("BACK", menuButtonStyle, GUILayout.Height(42), GUILayout.Width(110))) { screen = "locations"; createError = ""; }
            if (GUILayout.Button("CANCEL", menuButtonStyle, GUILayout.Height(42), GUILayout.Width(120))) { SetScreen("main"); }
            GUILayout.FlexibleSpace();
            GUI.enabled = problem == "" && !createSubmitting && selectedVariant != null && selectedVariant.loadable;
            if (GUILayout.Button("CREATE & LOAD MAP", menuSelectedStyle, GUILayout.Height(42), GUILayout.Width(220)))
            {
                createSubmitting = true; createError = "";
                SaveViewerString("raid.pack.author", draftAuthor.Trim());
                Request("create-pack", new RequestArgs { name = draftName.Trim(), description = draftDescription.Trim(), author = draftAuthor.Trim(), mapId = selectedVariant.mapId, variantId = selectedVariant.id },
                    reply => { if (!reply.ok) { createSubmitting = false; createError = reply.error; } }, "Creating pack");
            }
            GUI.enabled = true;
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }

        void DrawPackBrowser()
        {
            DrawMenuBackdrop(.18f, 1f);
            GUI.Label(new Rect(32, 14, 600, 22), "RAID PACKS", menuHeaderStyle);
            GUI.Label(new Rect(32, 30, 900, 58), "OPEN EXISTING RAID PACK", bigTitleStyle);
            if (GUI.Button(new Rect(Screen.width - 150, 26, 118, 34), "BACK", menuButtonStyle)) { SetScreen("main"); return; }
            var listWidth = Mathf.Clamp(Screen.width * .42f, 380, 640);
            var top = 92f;
            GUILayout.BeginArea(new Rect(32, top, listWidth, Screen.height - top - 70), menuPanelStyle);
            GUILayout.BeginHorizontal();
            GUILayout.Label("SEARCH", menuHeaderStyle, GUILayout.Width(60));
            GUI.SetNextControlName("field-pack-search");
            packSearch = GUILayout.TextField(packSearch, 80, fieldStyle);
            if (ToolButton("Refresh", false, GUILayout.Width(80))) RefreshPacks();
            GUILayout.EndHorizontal();
            GUILayout.Space(6);
            var query = packSearch.Trim().ToLowerInvariant();
            var packs = (packsData?.packs ?? Array.Empty<PackInfo>()).Where(pack => query == "" ||
                (pack.name + " " + pack.locationName + " " + pack.variantName + " " + pack.description).ToLowerInvariant().Contains(query)).ToArray();
            packListScroll = GUILayout.BeginScrollView(packListScroll);
            if (packsData == null) GUILayout.Label("Reading saved packs…", mutedStyle);
            else if (packs.Length == 0) GUILayout.Label(query == "" ? "No raid packs yet. Create one from the main menu." : "No packs match your search.", mutedStyle);
            foreach (var pack in packs)
            {
                var marker = pack.compatibility == "blocked" ? "  [unavailable]" : pack.compatibility == "warning" ? "  [check]" : pack.published ? "  [published]" : "";
                if (GUILayout.Button(pack.name + marker + "\n" + pack.locationName + "  |  " + pack.variantName + "  |  " + (string.IsNullOrEmpty(pack.updatedAt) ? "never saved" : ShortDate(pack.updatedAt)),
                    selectedPack?.id == pack.id ? selectedStyle : rowStyle, GUILayout.Height(46)))
                { selectedPack = pack; renaming = false; confirmDelete = false; packInfoOpen = false; packDetailScroll = Vector2.zero; }
            }
            GUILayout.EndScrollView();
            GUILayout.EndArea();
            DrawPackDetail(new Rect(48 + listWidth, top, Screen.width - listWidth - 80, Screen.height - top - 70));
        }

        void DrawPackDetail(Rect area)
        {
            GUILayout.BeginArea(area, menuPanelStyle);
            var pack = selectedPack;
            if (pack == null) { GUILayout.Label("Select a pack to see its environment, compatibility and actions.", menuTextStyle); GUILayout.EndArea(); return; }
            packDetailScroll = GUILayout.BeginScrollView(packDetailScroll);
            var banner = FileTexture(pack.banner);
            if (banner != null) { var rect = GUILayoutUtility.GetRect(area.width - 60, Mathf.Min(220, (area.width - 60) * .42f), GUILayout.ExpandWidth(true)); GUI.DrawTexture(rect, banner, ScaleMode.ScaleAndCrop); }
            GUILayout.Label(pack.name, titleStyle);
            GUILayout.Label(pack.locationName + "  |  " + pack.variantName + (pack.legacy ? "  (legacy pack)" : ""), menuTextStyle);
            if (!string.IsNullOrEmpty(pack.description)) GUILayout.Label(pack.description, menuTextStyle);
            GUILayout.Label((string.IsNullOrEmpty(pack.author) ? "" : "By " + pack.author + "   ·   ") + "Last modified " + (string.IsNullOrEmpty(pack.updatedAt) ? "unknown" : ShortDate(pack.updatedAt)), mutedStyle);
            GUILayout.Label(pack.points + " placements   ·   " + pack.worldModifications + " environment changes   ·   " + pack.addedEnvironment + " added objects" + (pack.published ? "   ·   published" : ""), mutedStyle);
            GUILayout.Label("Compatibility: " + (pack.compatibility == "ready" ? "Ready" : pack.compatibility == "warning" ? "Check before editing" : "Unavailable"),
                pack.compatibility == "blocked" ? menuDangerStyle : pack.compatibility == "warning" ? menuWarningStyle : menuTextStyle);
            if (!string.IsNullOrEmpty(pack.compatibilityNote)) GUILayout.Label(pack.compatibilityNote, pack.compatibility == "ready" ? mutedStyle : menuWarningStyle);
            if (packInfoOpen)
            {
                GUILayout.Space(6);
                GUILayout.Label("PACK INFORMATION", menuHeaderStyle);
                GUILayout.Label("Pack ID: " + pack.id + "\nSPT location: " + pack.mapId + "\nEnvironment ID: " + pack.variantId + "\nSchema version: " + pack.schemaVersion +
                    "\nCreated: " + (string.IsNullOrEmpty(pack.createdAt) ? "unknown (legacy)" : ShortDate(pack.createdAt)) + "\nGame version: " + (string.IsNullOrEmpty(pack.gameVersion) ? "not recorded" : pack.gameVersion), mutedStyle);
            }
            if (renaming)
            {
                GUILayout.Space(6);
                GUILayout.Label("NEW NAME", menuHeaderStyle);
                GUI.SetNextControlName("field-pack-rename");
                renameDraft = GUILayout.TextField(renameDraft, 100, fieldStyle, GUILayout.Height(28));
                var problem = string.Equals(renameDraft.Trim(), pack.name.Trim(), StringComparison.OrdinalIgnoreCase) ? "Enter a different name." : NameProblem(renameDraft);
                if (problem != "") GUILayout.Label(problem, menuWarningStyle);
                GUILayout.BeginHorizontal();
                GUI.enabled = problem == "" && string.IsNullOrEmpty(menuBusy);
                if (ToolButton("Apply name")) Request("rename-pack", new RequestArgs { id = pack.id, mapId = pack.mapId, name = renameDraft.Trim() },
                    reply => { if (reply.ok) { renaming = false; ShowMenuMessage("Pack renamed."); RefreshPacks(); } else ShowMenuMessage(reply.error, true); }, "Renaming pack");
                GUI.enabled = true;
                if (ToolButton("Cancel")) renaming = false;
                GUILayout.EndHorizontal();
            }
            if (confirmDelete)
            {
                GUILayout.Space(6);
                GUILayout.Label("Delete " + pack.name + "?" + (pack.published ? " It is published, so it is also removed from the in-game selector after the SPT server restarts." : "") + " This cannot be undone.", menuDangerStyle);
                GUILayout.BeginHorizontal();
                if (ToolButton("Delete permanently")) Request("delete-pack", new RequestArgs { id = pack.id, mapId = pack.mapId },
                    reply => { confirmDelete = false; if (reply.ok) { selectedPack = null; ShowMenuMessage("Pack deleted."); RefreshPacks(); } else ShowMenuMessage(reply.error, true); }, "Deleting pack");
                if (ToolButton("Keep pack")) confirmDelete = false;
                GUILayout.EndHorizontal();
            }
            GUILayout.EndScrollView();
            GUI.enabled = string.IsNullOrEmpty(menuBusy);
            GUILayout.BeginHorizontal();
            if (ToolButton("Rename", renaming)) { renaming = !renaming; renameDraft = pack.name; confirmDelete = false; }
            if (ToolButton("Duplicate")) Request("duplicate-pack", new RequestArgs { id = pack.id, mapId = pack.mapId },
                reply => { if (reply.ok) { ShowMenuMessage("Duplicated as " + Data<PackInfo>(reply)?.name + "."); RefreshPacks(); } else ShowMenuMessage(reply.error, true); }, "Duplicating pack");
            if (ToolButton("Information", packInfoOpen)) packInfoOpen = !packInfoOpen;
            if (ToolButton("Open folder")) Request("pack-folder", new RequestArgs { mapId = pack.mapId }, reply => { if (!reply.ok) ShowMenuMessage(reply.error, true); });
            if (ToolButton("Delete", confirmDelete)) { confirmDelete = !confirmDelete; renaming = false; }
            GUILayout.EndHorizontal();
            GUI.enabled = pack.compatibility != "blocked" && string.IsNullOrEmpty(menuBusy);
            if (GUILayout.Button("OPEN PACK", menuSelectedStyle, GUILayout.Height(44))) OpenPack(pack);
            GUI.enabled = true;
            GUILayout.EndArea();
        }

        void DrawMenuSettings()
        {
            DrawMenuBackdrop(.18f, 1f);
            GUI.Label(new Rect(32, 14, 600, 22), "MAP EDITOR", menuHeaderStyle);
            GUI.Label(new Rect(32, 30, 900, 58), "SETTINGS", bigTitleStyle);
            if (GUI.Button(new Rect(Screen.width - 150, 26, 118, 34), "BACK", menuButtonStyle)) { SetScreen("main"); return; }
            var width = Mathf.Min(760, Screen.width - 64);
            GUILayout.BeginArea(new Rect(32, 92, width, Screen.height - 162), menuPanelStyle);
            menuScroll = GUILayout.BeginScrollView(menuScroll);
            var data = settingsData;
            GUILayout.Label("SPT INSTALLATION", menuHeaderStyle);
            GUILayout.Label(data == null ? "Reading…" : data.sptPath + "   ·   game " + data.gameVersion, menuTextStyle);
            GUILayout.Label("Change the SPT installation from the Generation Tool's setup page; the editor follows it automatically.", mutedStyle);
            GUILayout.Space(12);
            GUILayout.Label("MAP DISCOVERY", menuHeaderStyle);
            GUILayout.Label("Locations come from the installed SPT location registry. Modded environments are detected by: " +
                (data?.providers == null ? "…" : string.Join(", ", data.providers)) + ".", mutedStyle);
            GUI.enabled = string.IsNullOrEmpty(menuBusy);
            if (ToolButton("Refresh installed map variants")) { RefreshLocations(true); RefreshSettings(); }
            GUI.enabled = true;
            GUILayout.Space(12);
            GUILayout.Label("MAP LOADING & EXTRACTION", menuHeaderStyle);
            if (data?.modes != null)
            {
                GUILayout.BeginHorizontal();
                foreach (var mode in data.modes)
                    if (ToolButton(mode.label, data.mode == mode.id)) SetExtraction(mode.id, data.reserveGB);
                GUILayout.EndHorizontal();
                GUILayout.Label("Worker processes extract scenes in parallel. Compatibility runs the original single-process extraction. " + data.logicalProcessors + " logical processors detected.", mutedStyle);
                GUILayout.Label("Estimated cached loading tier: " + (data.loadTier ?? "auto") + ". It can step down when RAM is tight. Viewport quality is separate.", mutedStyle);
                GUILayout.Label("MEMORY RESERVE", menuHeaderStyle);
                GUILayout.BeginHorizontal();
                foreach (var reserve in new[] { 2f, 4f, 6f, 8f, 10f, 12f, 16f })
                    if (ToolButton("Keep " + reserve.ToString("0") + " GB free", Mathf.Approximately(data.reserveGB, reserve))) SetExtraction(data.mode, reserve);
                GUILayout.EndHorizontal();
                GUILayout.Label("Extraction pauses new work whenever available system memory would drop below this reserve.", mutedStyle);
            }
            GUILayout.Space(12);
            GUILayout.Label("NAVIGATION", menuHeaderStyle);
            moveSpeed = SettingSlider("Camera movement speed", "raid.camera.speed", moveSpeed, 1, 80);
            mouseSensitivity = SettingSlider("Mouse sensitivity", "raid.camera.sensitivity", mouseSensitivity, .2f, 8);
            sprintMultiplier = SettingSlider("Sprint multiplier", "raid.camera.sprint", sprintMultiplier, 1, 8);
            GUILayout.Space(12);
            GUILayout.Label("EDITOR PREFERENCES", menuHeaderStyle);
            if (ToolButton("Placement markers: " + (markersVisible ? "shown" : "hidden"))) { markersVisible = !markersVisible; SaveViewerInt("raid.markers", markersVisible ? 1 : 0); }
            if (ToolButton("Activity zones: " + (zonesVisible ? "shown" : "hidden"))) { zonesVisible = !zonesVisible; SaveViewerInt("raid.zones", zonesVisible ? 1 : 0); }
            if (ToolButton("Item previews: " + (previewVisible ? "shown" : "hidden"))) { previewVisible = !previewVisible; SaveViewerInt("raid.previews", previewVisible ? 1 : 0); }
            if (ToolButton("Viewport, window and rendering settings…", settingsOpen)) settingsOpen = !settingsOpen;
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }

        void SetExtraction(string mode, float reserve)
        {
            Request("set-extraction", new RequestArgs { mode = mode, reserveGB = reserve }, reply =>
            {
                if (!reply.ok) { ShowMenuMessage(reply.error, true); return; }
                if (settingsData != null) { settingsData.mode = mode; settingsData.reserveGB = reserve; }
                ShowMenuMessage("Extraction settings saved.");
            }, "Saving extraction settings");
        }

        // ---------- Loading screen ----------

        void DrawLoading()
        {
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), darkTexture);
            var banner = FileTexture(workspaceInfo?.banner);
            if (banner != null)
            {
                var previous = GUI.color; GUI.color = new Color(.55f, .58f, .56f, .45f);
                GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), banner, ScaleMode.ScaleAndCrop);
                GUI.color = previous;
                GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
            }
            var width = Mathf.Min(780, Screen.width - 32);
            var height = Mathf.Min(720, Screen.height - 24);
            GUILayout.BeginArea(new Rect((Screen.width - width) / 2, (Screen.height - height) / 2, width, height), menuPanelStyle);
            GUILayout.Label(workspaceActive ? (workspaceInfo.isNew ? "CREATING RAID PACK" : "OPENING RAID PACK") : "SPT GENERATION TOOL  /  RAID EDITOR", menuHeaderStyle);
            GUILayout.Label(workspaceActive ? workspaceInfo.packName : string.IsNullOrEmpty(currentMapName) ? "MAP EDITOR" : currentMapName, bigTitleStyle);
            if (workspaceActive) GUILayout.Label(workspaceLocation.ToUpperInvariant() + "   |   " + workspaceVariant.ToUpperInvariant(), menuTextStyle);
            GUILayout.Space(10);
            var failed = !string.IsNullOrEmpty(workspaceError) || state == "error";
            if (failed)
            {
                GUILayout.Label("MAP LOADING FAILED", menuHeaderStyle);
                GUILayout.Label(!string.IsNullOrEmpty(workspaceError) ? workspaceError : issue, menuDangerStyle);
                GUILayout.Label(workspaceInfo.isNew ? "No pack was saved. Go back to adjust the location or environment and try again." : "The pack file was not changed.", mutedStyle);
            }
            else
            {
                // Extraction counts as the first half and Unity scene construction as the second, matching reported work.
                var stageValue = state == "loading" ? (usingCache ? Mathf.Clamp01(progress) : .5f + Mathf.Clamp01(progress) * .5f) : (usingCache ? 0f : extractionProgress * .5f);
                ProgressBar(stageValue, loadingStage);
                GUILayout.Space(6);
                GUILayout.Label(loadingOperation, menuTextStyle);
                if (!string.IsNullOrEmpty(loadingScene)) GUILayout.Label("Scene: " + loadingScene, mutedStyle);
                if (totalScenes > 0) GUILayout.Label("Scenes: " + completedScenes + " / " + totalScenes + "     Geometry: " + meshesDone + (meshesTotal > 0 ? " / " + meshesTotal : "") + "     Materials: " + materialsDone + (materialsTotal > 0 ? " / " + materialsTotal : ""), mutedStyle);
            }
            GUILayout.Label("Elapsed: " + (loadBegan <= 0 ? "0" : Mathf.RoundToInt(Time.realtimeSinceStartup - loadBegan).ToString()) + " s" +
                (failed ? "" : "     Cache: " + (usingCache ? "validated cache reused" : loadingStage.StartsWith("Extracting", StringComparison.Ordinal) ? "extracting" : "checking")), mutedStyle);
            GUILayout.Label("Viewer memory: " + (viewerMemoryMB > 0 ? (viewerMemoryMB / 1024f).ToString("0.00") + " GB" : "collecting") +
                "     Available system memory: " + (availableMemoryGB > 0 ? availableMemoryGB.ToString("0.0") + " GB" : "collecting"), mutedStyle);
            if (availableMemoryGB > 0 && availableMemoryGB < 12f)
                GUILayout.Label("Low available memory. Close other apps or use Performance quality before loading a large map.", menuWarningStyle);
            if (extractionStats != null && state != "loading" && state != "loaded") DrawExtractionStats(extractionStats);
            if (completedStages.Count > 0)
            {
                GUILayout.Space(6);
                GUILayout.Label("COMPLETED", menuHeaderStyle);
                foreach (var stage in completedStages.Skip(Mathf.Max(0, completedStages.Count - 7))) GUILayout.Label("•  " + stage, mutedStyle);
            }
            if (!string.IsNullOrEmpty(issue) && !failed) GUILayout.Label("Asset warning: " + issue, mutedStyle);
            GUILayout.FlexibleSpace();
            if (ToolButton(diagnosticsOpen ? "Hide diagnostics" : "Show diagnostics")) diagnosticsOpen = !diagnosticsOpen;
            if (diagnosticsOpen)
            {
                diagnosticScroll = GUILayout.BeginScrollView(diagnosticScroll, GUILayout.Height(140));
                foreach (var line in diagnosticLines) GUILayout.Label(line, mutedStyle);
                GUILayout.EndScrollView();
            }
            GUILayout.BeginHorizontal();
            if (failed)
            {
                if (GUILayout.Button("BACK TO MAIN MENU", menuButtonStyle, GUILayout.Height(42))) ReturnToMenuAfterFailure(false);
                if (GUILayout.Button(workspaceInfo.isNew ? "BACK TO PACK DETAILS" : "BACK TO PACKS", menuButtonStyle, GUILayout.Height(42))) ReturnToMenuAfterFailure(true);
            }
            else if (GUILayout.Button("CANCEL LOADING", menuButtonStyle, GUILayout.Height(42)))
            {
                QueueEvent("cancel");
                AddDiagnostic("Cancel requested. Cleaning up loaded resources.");
                if (state == "loading") Unload();
                workspaceActive = false;
                SetScreen("main");
            }
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }

        void ReturnToMenuAfterFailure(bool retry)
        {
            var info = workspaceInfo;
            Request("main-menu", new RequestArgs { save = false }, reply =>
            {
                workspaceActive = false; workspaceError = "";
                if (state == "error") { state = "idle"; issue = ""; }
                if (!retry) { SetScreen("main"); return; }
                if (info.isNew) { pendingLocationMap = info.mapId; pendingLocationVariant = info.variantId; SetScreen("locations"); return; }
                SetScreen("packs");
            }, "Returning to the main menu");
        }

        // ---------- Editor workspace actions ----------

        string WorkspaceTitle() => (packMirror?.name ?? "Raid pack") + (workspaceActive ? "   —   " + workspaceLocation + "  |  " + workspaceVariant : "");

        void RequestLeave(string action)
        {
            if (packMirror != null && packMirror.dirty) { unsavedAction = action; return; }
            CompleteLeave(action, false);
        }

        void CompleteLeave(string action, bool save)
        {
            unsavedAction = "";
            if (action == "exit")
            {
                Request("exit", new RequestArgs { save = save }, reply =>
                {
                    if (!reply.ok) { pauseOpen = true; pauseMessageError = true; pauseMessage = "Save failed; the editor stays open: " + reply.error; return; }
                    quitConfirmed = true; Application.Quit();
                }, save ? "Saving pack" : "Closing editor");
                return;
            }
            Request("main-menu", new RequestArgs { save = save }, reply =>
            {
                if (!reply.ok)
                {
                    pauseOpen = true; pauseMessageError = true; pauseMessage = (save ? "Save failed; the map stays open: " : "Could not leave the editor: ") + reply.error;
                    return;
                }
                workspaceActive = false; settingsOpen = false; openToolbarMenu = ""; pauseOpen = false; pauseMessage = ""; SetNavigation(false);
                packMirror = new PackMirror { name = "Map placements", points = Array.Empty<PlacementMirror>() };
                // Releasing the previous map's assets before the next one is chosen keeps memory flat across transitions.
                Resources.UnloadUnusedAssets(); GC.Collect();
                SetScreen(action == "picker" ? "locations" : "main");
            }, save ? "Saving pack" : "Unloading environment");
        }

        void DrawEditorModals()
        {
            if (weaponBuilderOpen)
            {
                GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
                GUILayout.BeginArea(new Rect((Screen.width - 420) / 2f, (Screen.height - 96) / 2f, 420, 96), menuPanelStyle);
                GUILayout.Label("WEAPON BUILDER OPEN", titleStyle);
                GUILayout.Label("Finish or cancel the build in the pop-up to return to the map.", mutedStyle);
                GUILayout.EndArea();
                return;
            }
            if (AutosaveModalOpen) { DrawAutosaveDialog(); return; }
            if (saveResult != null) { DrawSaveResult(); return; }
            if (saveAsOpen)
            {
                GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
                var area = new Rect((Screen.width - 460) / 2f, (Screen.height - 230) / 2f, 460, 230);
                GUILayout.BeginArea(area, menuPanelStyle);
                GUILayout.Label("SAVE AS NEW PACK", titleStyle);
                GUILayout.Label("Creates a copy bound to the same environment. The original pack is left unchanged.", mutedStyle);
                GUI.SetNextControlName("field-save-as");
                saveAsName = GUILayout.TextField(saveAsName, 100, fieldStyle, GUILayout.Height(28));
                var problem = NameProblem(saveAsName);
                if (!string.IsNullOrEmpty(saveAsError)) GUILayout.Label(saveAsError, menuDangerStyle); else if (problem != "") GUILayout.Label(problem, menuWarningStyle);
                GUILayout.FlexibleSpace();
                GUILayout.BeginHorizontal();
                if (ToolButton("Cancel")) saveAsOpen = false;
                GUI.enabled = problem == "" && string.IsNullOrEmpty(menuBusy);
                if (ToolButton("Save copy")) Request("save-as", new RequestArgs { name = saveAsName.Trim() }, reply =>
                {
                    if (!reply.ok) { saveAsError = reply.error; return; }
                    saveAsOpen = false; uiNotice = "Saved as " + saveAsName.Trim() + ". You are now editing the copy."; uiNoticeUntil = Time.realtimeSinceStartup + 6f;
                }, "Saving copy");
                GUI.enabled = true;
                GUILayout.EndHorizontal();
                GUILayout.EndArea();
            }
            if (pauseOpen && string.IsNullOrEmpty(unsavedAction) && !saveAsOpen)
            {
                if (settingsOpen)
                {
                    GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
                    DrawSettings(true);
                }
                else DrawPauseMenu();
            }
            if (string.IsNullOrEmpty(unsavedAction)) return;
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
            var box = new Rect((Screen.width - 560) / 2f, (Screen.height - 210) / 2f, 560, 210);
            GUILayout.BeginArea(box, menuPanelStyle);
            GUILayout.Label("UNSAVED CHANGES", titleStyle);
            GUILayout.Label(packMirror.name + " has unsaved modifications. Save before " + (unsavedAction == "exit" ? "closing the editor?" :
                unsavedAction == "picker" ? "returning to the map picker?" : "returning to the main menu?") + " Saving also synchronizes the pack to the SPT server.", menuTextStyle);
            GUILayout.FlexibleSpace();
            GUILayout.BeginHorizontal();
            GUI.enabled = string.IsNullOrEmpty(menuBusy);
            if (GUILayout.Button("SAVE AND EXIT", menuSelectedStyle, GUILayout.Height(40))) CompleteLeave(unsavedAction, true);
            if (GUILayout.Button("DISCARD AND EXIT", menuButtonStyle, GUILayout.Height(40))) CompleteLeave(unsavedAction, false);
            if (GUILayout.Button("CANCEL", menuButtonStyle, GUILayout.Height(40))) unsavedAction = "";
            GUI.enabled = true;
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }

        bool EditorModalOpen => weaponBuilderOpen || AutosaveModalOpen || saveResult != null || saveAsOpen || pauseOpen || !string.IsNullOrEmpty(unsavedAction);
        bool pauseOpen;
        float pauseOpenedAt;
        string pauseMessage = "";
        bool pauseMessageError;

        void HandleModalEscape()
        {
            if (AutosaveModalOpen) { DismissAutosave(); return; }
            if (saveResult != null) saveResult = null;
            else if (saveAsOpen) saveAsOpen = false;
            else if (!string.IsNullOrEmpty(unsavedAction)) unsavedAction = "";
            else if (settingsOpen) settingsOpen = false;
            else if (pauseOpen) ClosePauseMenu();
            else if (state != "loaded" && !workspaceActive) MenuBack();
        }

        void OpenPauseSettings()
        {
            if (!pauseOpen) return;
            settingsScroll = Vector2.zero;
            settingsOpen = true;
        }

        void OpenPauseMenu()
        {
            pauseOpen = true; settingsOpen = false; pauseOpenedAt = Time.realtimeSinceStartup; pauseMessage = "";
            openToolbarMenu = ""; dragging = false;
        }

        void ClosePauseMenu() { pauseOpen = false; settingsOpen = false; pauseMessage = ""; }

        void ShowSaveResult(SaveReply result)
        {
            if (result != null && result.outcome != "failure") autosavedPack = "";
            saveResult = result ?? new SaveReply { outcome = "failure", message = "The save did not return a result.", code = "NO_SAVE_RESULT" };
            saveResultScroll = Vector2.zero; saveTechnicalOpen = false; saveLocateMessage = "";
            ClosePauseMenu(); openToolbarMenu = ""; dragging = false;
            if (cameraControl) SetNavigation(false);
            AddDiagnostic(saveResult.message ?? "Save result unavailable.");
        }

        void PauseSave() => Request("save", null, reply =>
            ShowSaveResult(reply.ok ? Data<SaveReply>(reply) : new SaveReply { outcome = "failure", code = "SAVE_REQUEST_FAILED",
                message = reply.error, errors = new[] { reply.error }, localStatus = "Unknown; check the editor pack", serverStatus = "Not confirmed" }),
            "Saving and synchronizing");

        void DrawSaveResult()
        {
            var result = saveResult;
            GUI.enabled = true;
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
            var width = Mathf.Min(820, Screen.width - 36);
            var height = Mathf.Min(760, Screen.height - 36);
            var area = new Rect((Screen.width - width) / 2f, (Screen.height - height) / 2f, width, height);
            GUILayout.BeginArea(area, menuPanelStyle);
            var success = result.outcome == "success";
            GUILayout.Label(success ? "RAID PACK SAVED" : result.failedStage == "Runtime validation" ? "RUNTIME VALIDATION FAILED" :
                result.outcome == "partial" ? "SERVER SYNCHRONIZATION NEEDS ATTENTION" : "SAVE FAILED",
                success ? menuSelectedStyle : menuDangerStyle);
            GUILayout.Label((result.packName ?? packMirror?.name ?? "Raid pack") + "  /  " + (result.mapName ?? currentMapName), bigTitleStyle);
            GUILayout.Space(8);
            saveResultScroll = GUILayout.BeginScrollView(saveResultScroll, GUILayout.ExpandHeight(true));
            if (!string.IsNullOrEmpty(result.revision)) GUILayout.Label("Revision: " + result.revision.Substring(0, Mathf.Min(12, result.revision.Length)), mutedStyle);
            GUILayout.Label("Local workspace: " + (result.localStatus ?? "Not confirmed"), success ? menuTextStyle : menuWarningStyle);
            GUILayout.Label("Runtime validation: " + (result.validationStatus ?? (success ? "Passed" : result.failedStage == "Runtime validation" ? "Failed" : "Not confirmed")),
                success ? menuTextStyle : menuWarningStyle);
            GUILayout.Label("Published runtime file: " + (result.publishedStatus ?? "Not confirmed"), success ? menuTextStyle : menuWarningStyle);
            GUILayout.Label("Server synchronization: " + (result.serverStatus ?? "Not confirmed"), success ? menuTextStyle : menuWarningStyle);
            GUILayout.Label("Server registry: " + (result.registryStatus ?? "Not checked"), mutedStyle);
            if (!string.IsNullOrEmpty(result.previousRevision)) GUILayout.Label("Previously published revision: " + result.previousRevision.Substring(0, Mathf.Min(12, result.previousRevision.Length)), mutedStyle);
            GUILayout.Space(10);
            GUILayout.Label(result.message ?? "No further information was returned.", success ? menuTextStyle : menuDangerStyle);
            foreach (var error in result.errors ?? Array.Empty<string>())
                if (!string.IsNullOrEmpty(error) && error != result.message) GUILayout.Label("• " + error, menuDangerStyle);
            foreach (var issue in result.issues ?? Array.Empty<SaveIssue>())
            {
                GUILayout.Space(10);
                GUILayout.Label((issue.name ?? "Native object") + "  /  " + (issue.type ?? "object"), menuWarningStyle);
                GUILayout.Label("Operation: " + issue.operation + "\nReason: " + issue.reason + "\nRuntime support: " + issue.support,
                    menuTextStyle);
                GUILayout.Label("Native ID: " + (string.IsNullOrEmpty(issue.interactiveId) ? "not recorded" : issue.interactiveId) +
                    "  /  Scene: " + issue.sourceFile + "  /  Hierarchy transform: " + issue.transform, mutedStyle);
                if (ToolButton("Locate object"))
                {
                    var target = ResolveWorldTarget(new WorldModificationMirror { sourceHash = issue.sourceHash,
                        sceneIndex = issue.sceneIndex, transform = issue.transform, interactiveId = issue.interactiveId });
                    if (target != null)
                    {
                        saveResult = null; SetInteractionMode(true); SelectNative(target); inspectorOpen = true; FocusNativeSelection();
                    }
                    else saveLocateMessage = "This object could not be resolved in the loaded map cache. Its source details are listed above.";
                }
            }
            if (!string.IsNullOrEmpty(saveLocateMessage)) GUILayout.Label(saveLocateMessage, menuWarningStyle);
            GUILayout.Space(12);
            if (ToolButton(saveTechnicalOpen ? "▾ Technical details" : "▸ Technical details")) saveTechnicalOpen = !saveTechnicalOpen;
            if (saveTechnicalOpen) GUILayout.Label(SaveTechnicalDetails(result), menuTextStyle);
            GUILayout.EndScrollView();
            GUILayout.Space(8);
            GUILayout.BeginHorizontal();
            if (ToolButton("Copy error details")) GUIUtility.systemCopyBuffer = SaveTechnicalDetails(result);
            if (!success && ToolButton("Retry save")) { saveResult = null; PauseSave(); }
            if (ToolButton(success ? "OK" : "Return to editor")) saveResult = null;
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }

        string SaveTechnicalDetails(SaveReply result)
        {
            var lines = new List<string> { "Pack: " + (result.packId ?? packMirror?.id ?? ""), "Revision: " + (result.revision ?? ""),
                "Map: " + (result.mapId ?? packMirror?.mapId ?? ""), "Stage: " + (result.failedStage ?? ""), "Code: " + (result.code ?? ""),
                "Local path: " + (result.draftPath ?? ""), "Server path: " + (result.serverPath ?? ""),
                "Message: " + (result.message ?? "") };
            lines.AddRange((result.errors ?? Array.Empty<string>()).Select(error => "Error: " + error));
            lines.AddRange((result.issues ?? Array.Empty<SaveIssue>()).Select(issue => "Object: " + issue.objectId +
                " / " + issue.interactiveId + " / " + issue.sourceHash + ":" + issue.sceneIndex + ":" + issue.transform +
                " / " + issue.operation + " / " + issue.reason));
            if (!string.IsNullOrEmpty(result.technical)) lines.Add("Exception: " + result.technical);
            return string.Join("\n", lines.ToArray());
        }

        // Editor pause menu: the map stays loaded behind a darkened overlay.
        void DrawPauseMenu()
        {
            var fade = Mathf.Clamp01((Time.realtimeSinceStartup - pauseOpenedAt) / .15f);
            var previous = GUI.color;
            GUI.color = new Color(1, 1, 1, fade);
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
            var width = Mathf.Min(440, Screen.width - 40);
            var height = Mathf.Min(520, Screen.height - 40);
            var area = new Rect((Screen.width - width) / 2f, (Screen.height - height) / 2f + (1 - fade) * 12, width, height);
            GUILayout.BeginArea(area, menuPanelStyle);
            GUILayout.Label("SPT GENERATION TOOL", menuHeaderStyle);
            GUILayout.Label("EDITOR PAUSED", bigTitleStyle);
            GUILayout.Label((workspaceActive ? workspaceLocation + "  |  " + workspaceVariant : currentMapName) + "  —  " + (packMirror?.name ?? "Raid pack"), menuTextStyle);
            GUILayout.Space(14);
            GUI.enabled = string.IsNullOrEmpty(menuBusy);
            if (GUILayout.Button("RESUME EDITING", menuSelectedStyle, GUILayout.Height(44))) ClosePauseMenu();
            GUILayout.Space(4);
            if (GUILayout.Button("SETTINGS", menuButtonStyle, GUILayout.Height(44))) OpenPauseSettings();
            GUILayout.Space(4);
            if (GUILayout.Button("SAVE RAID PACK", menuButtonStyle, GUILayout.Height(44))) PauseSave();
            GUILayout.Space(4);
            if (GUILayout.Button("EXIT TO MAP PICKER", menuButtonStyle, GUILayout.Height(44))) RequestLeave("picker");
            GUILayout.Space(4);
            if (GUILayout.Button("CLOSE EDITOR", menuButtonStyle, GUILayout.Height(44))) RequestLeave("exit");
            GUI.enabled = true;
            GUILayout.FlexibleSpace();
            if (!string.IsNullOrEmpty(menuBusy)) GUILayout.Label(menuBusy + "\u2026", menuHeaderStyle);
            else if (!string.IsNullOrEmpty(pauseMessage)) GUILayout.Label(pauseMessage, pauseMessageError ? menuDangerStyle : menuTextStyle);
            GUILayout.Label(packMirror != null && packMirror.dirty ? "Unsaved modifications" : "All changes saved", packMirror != null && packMirror.dirty ? menuWarningStyle : mutedStyle);
            GUILayout.Label("Editor " + Application.version + "  /  Esc to resume", mutedStyle);
            GUILayout.EndArea();
            GUI.color = previous;
        }

        // Closing the window with unsaved pack edits asks first, like Return to Main Menu.
        bool AllowQuit()
        {
            if (autosaveDialog == AutosaveDialog.Saving && !quitConfirmed) { BringToFront(); return false; }
            DismissAutosave();
            if (quitConfirmed || state != "loaded" || packMirror == null || !packMirror.dirty) return true;
            unsavedAction = "exit";
            BringToFront();
            return false;
        }
    }
}
