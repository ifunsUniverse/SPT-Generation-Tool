using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Comfort.Common;
using EFT;
using EFT.Game.Spawning;
using EFT.Interactive;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace SptGeneration.Client;

public partial class Plugin
{
    enum RaidTool { Select, Loot, Bot, Move, Rotate }

    sealed class RaidPoint
    {
        public string Id { get; set; } = Guid.NewGuid().ToString("N");
        public string Kind { get; set; } = "loot";
        public string Name { get; set; } = "New loot point";
        public string SourceId { get; set; } = "";
        public float X { get; set; }
        public float Y { get; set; }
        public float Z { get; set; }
        public float Yaw { get; set; }
        public float Chance { get; set; } = 100f;
        public float Radius { get; set; }
        public bool UseGravity { get; set; } = true;
        public float? SurfaceX { get; set; }
        public float? SurfaceY { get; set; }
        public float? SurfaceZ { get; set; }
        [JsonIgnore] public Vector3 Position { get => new Vector3(X, Y, Z); set { X = value.x; Y = value.y; Z = value.z; } }
    }

    sealed class RaidPointDocument
    {
        public int SchemaVersion { get; set; } = 1;
        public string MapId { get; set; } = "";
        public DateTime UpdatedAt { get; set; }
        public List<RaidPoint> Points { get; set; } = new List<RaidPoint>();
    }

    sealed class RaidSource
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
    }

    bool raidCursorVisible, showVanillaSpawns, raidDirty, raidLoadFailed;
    bool discardArmed, deleteArmed;
    bool fieldGravity = true;
    GameWorld? raidWorld;
    CursorLockMode savedCursorLock;
    bool savedCursorVisible;
    string raidMapId = "", raidFile = "", raidStatus = "", savedPoints = "[]";
    string fieldName = "", fieldSource = "", fieldX = "", fieldY = "", fieldZ = "", fieldYaw = "", fieldChance = "", fieldRadius = "";
    RaidTool raidTool = RaidTool.Select;
    RaidPoint? selectedPoint;
    readonly List<RaidPoint> raidPoints = new List<RaidPoint>();
    readonly Stack<string> raidUndo = new Stack<string>();
    readonly List<RaidSource> raidItems = new List<RaidSource>();
    readonly List<RaidSource> raidBots = new List<RaidSource>();
    SpawnPointMarker[] vanillaBots = Array.Empty<SpawnPointMarker>();
    LootPoint[] vanillaLoot = Array.Empty<LootPoint>();

    void BeginRaidPoints(GameWorld world)
    {
        var resume = raidDirty && raidMapId == world.LocationId;
        raidWorld = world; raidMapId = world.LocationId;
        savedCursorLock = Cursor.lockState; savedCursorVisible = Cursor.visible;
        showVanillaSpawns = false; raidTool = RaidTool.Select; discardArmed = false; deleteArmed = false;
        SetRaidCursor(true);
        if (resume) raidStatus = "Your unsaved points are still here. Save or discard them when ready.";
        else LoadRaidPoints();
        LoadRaidSources();
        RefreshRaidGizmo();
    }

    void SetRaidCursor(bool visible)
    {
        if (raidCamera != null)
        {
            if (visible) { lockedCameraPosition = editorCameraPosition; lockedCameraRotation = Quaternion.Euler(pitch, yaw, 0); }
            else { editorCameraPosition = lockedCameraPosition; yaw = lockedCameraRotation.eulerAngles.y; pitch = lockedCameraRotation.eulerAngles.x; }
        }
        raidCursorVisible = visible;
        Cursor.visible = visible;
        Cursor.lockState = visible ? CursorLockMode.None : CursorLockMode.Locked;
        raidStatus = visible ? "Cursor shown. Camera locked; select and place points." : "Cursor hidden. Fly with WASD / Q / E; Shift moves faster.";
    }

    void UpdateRaidPlacement()
    {
        if (!Singleton<GameWorld>.Instantiated || Singleton<GameWorld>.Instance != raidWorld || raidWorld.LocationId != raidMapId)
        {
            ExitRaidEditor(); return;
        }
        if (Input.GetMouseButtonDown(2)) SetRaidCursor(!raidCursorVisible);
        if (UpdateGizmoDrag()) return;
        if (!raidCursorVisible || !PointerInRaidViewport()) return;
        if (Input.GetMouseButtonDown(0) && TryGround(out var position))
        {
            if (raidTool == RaidTool.Loot || raidTool == RaidTool.Bot) AddRaidPoint(position);
            else if (raidTool == RaidTool.Move && selectedPoint != null)
            {
                RememberRaidEdit(); selectedPoint.Position = position; ResolveRaidSurface(selectedPoint); UpdateRaidDirty(); SetRaidFields(selectedPoint); RefreshRaidGizmo();
                raidStatus = "Point moved. Save placements to keep it.";
            }
        }
        if (raidTool == RaidTool.Rotate && selectedPoint != null)
        {
            var wheel = Input.GetAxis("Mouse ScrollWheel");
            if (Math.Abs(wheel) > .001f)
            {
                RememberRaidEdit(); selectedPoint.Yaw = Mathf.Repeat(selectedPoint.Yaw + Mathf.Sign(wheel) * 5f, 360f);
                UpdateRaidDirty(); SetRaidFields(selectedPoint); RefreshRaidGizmo();
                raidStatus = "Rotation updated. Save placements to keep it.";
            }
        }
    }

    bool PointerInRaidViewport()
    {
        var x = Input.mousePosition.x; var y = Screen.height - Input.mousePosition.y;
        return x > RaidLeftWidth() + 34 && x < Screen.width - RaidRightWidth() - 34 && y > 112 && y < Screen.height - 22;
    }

    bool TryGround(out Vector3 position)
    {
        position = Vector3.zero;
        if (raidCamera == null) return false;
        if (!Physics.Raycast(raidCamera.ScreenPointToRay(Input.mousePosition), out var hit, 3000f, ~0, QueryTriggerInteraction.Ignore))
        {
            raidStatus = "Aim at a surface to place or move a point."; return false;
        }
        position = hit.point; return true;
    }

    void AddRaidPoint(Vector3 position)
    {
        if (raidPoints.Count >= 1000) { raidStatus = "This map has reached the 1,000 point editor limit."; return; }
        RememberRaidEdit();
        var kind = raidTool == RaidTool.Bot ? "bot" : "loot";
        var count = raidPoints.Count(point => point.Kind == kind) + 1;
        var point = new RaidPoint { Kind = kind, Name = (kind == "bot" ? "Bot spawn " : "Loose loot ") + count, Position = position };
        ResolveRaidSurface(point); raidPoints.Add(point); SelectRaidPoint(point); UpdateRaidDirty();
        raidStatus = "Custom " + (kind == "bot" ? "bot spawn" : "loot point") + " placed. Choose its source in the inspector.";
    }

    void SelectRaidPoint(RaidPoint? point)
    {
        selectedPoint = point; deleteArmed = false;
        if (point != null) SetRaidFields(point);
        RefreshRaidGizmo();
    }

    void SetRaidFields(RaidPoint point)
    {
        fieldName = point.Name; fieldSource = point.SourceId;
        fieldX = Number(point.X); fieldY = Number(point.Y); fieldZ = Number(point.Z);
        fieldYaw = Number(point.Yaw); fieldChance = Number(point.Chance); fieldRadius = Number(point.Radius);
        fieldGravity = point.UseGravity;
    }

    static string Number(float value) => value.ToString("0.###", CultureInfo.InvariantCulture);
    static bool Parse(string value, out float result) => float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out result) && !float.IsNaN(result) && !float.IsInfinity(result);

    void ApplyRaidFields()
    {
        var point = selectedPoint;
        if (point == null) return;
        if (string.IsNullOrWhiteSpace(fieldName) || fieldName.Trim().Length > 100 || fieldSource.Trim().Length > 128 ||
            !Parse(fieldX, out var x) || !Parse(fieldY, out var y) || !Parse(fieldZ, out var z) ||
            !Parse(fieldYaw, out var angle) || !Parse(fieldChance, out var chance) || !Parse(fieldRadius, out var radius) ||
            chance < 0 || chance > 100 || radius < 0 || radius > 100)
        {
            raidStatus = "Check name, coordinates, chance (0–100) and radius (0–100 m)."; return;
        }
        RememberRaidEdit();
        point.Name = fieldName.Trim(); point.SourceId = fieldSource.Trim(); point.X = x; point.Y = y; point.Z = z;
        point.Yaw = Mathf.Repeat(angle, 360f); point.Chance = chance; point.Radius = radius; point.UseGravity = fieldGravity;
        ResolveRaidSurface(point); SetRaidFields(point); UpdateRaidDirty(); RefreshRaidGizmo(); raidStatus = "Point updated. Save placements to keep it.";
    }

    void DeleteRaidPoint()
    {
        if (selectedPoint == null) return;
        if (!deleteArmed) { deleteArmed = true; raidStatus = "Click Delete again to remove the selected custom point."; return; }
        RememberRaidEdit(); raidPoints.Remove(selectedPoint); SelectRaidPoint(null); UpdateRaidDirty();
        raidStatus = "Point removed. Undo is available until you save.";
    }

    void RememberRaidEdit()
    {
        if (raidUndo.Count >= 50) raidUndo.Clear();
        raidUndo.Push(JsonConvert.SerializeObject(raidPoints)); discardArmed = false;
    }

    void UndoRaidEdit()
    {
        if (raidUndo.Count == 0) return;
        var id = selectedPoint?.Id;
        var restored = JsonConvert.DeserializeObject<List<RaidPoint>>(raidUndo.Pop()) ?? new List<RaidPoint>();
        raidPoints.Clear(); raidPoints.AddRange(restored);
        SelectRaidPoint(raidPoints.FirstOrDefault(point => point.Id == id));
        UpdateRaidDirty(); raidStatus = "Last placement edit undone.";
    }

    void UpdateRaidDirty() => raidDirty = JsonConvert.SerializeObject(raidPoints) != savedPoints;

    void LoadRaidPoints()
    {
        raidPoints.Clear(); raidUndo.Clear(); SelectRaidPoint(null); raidDirty = false; raidLoadFailed = false;
        var safeMap = new string(raidMapId.Where(c => char.IsLetterOrDigit(c) || c == '-' || c == '_').ToArray());
        if (safeMap.Length == 0 || safeMap.Length > 80) { raidLoadFailed = true; raidStatus = "This map has an invalid placement filename."; return; }
        raidFile = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "content", "raid-points", safeMap + ".json");
        try
        {
            if (File.Exists(raidFile))
            {
                var document = JsonConvert.DeserializeObject<RaidPointDocument>(File.ReadAllText(raidFile));
                if (document == null || document.SchemaVersion != 1 || document.MapId != raidMapId || document.Points == null || document.Points.Count > 1000)
                    throw new InvalidDataException("The saved map placement file has an unsupported format.");
                raidPoints.AddRange(document.Points.Where(point => point != null && (point.Kind == "bot" || point.Kind == "loot")));
            }
            savedPoints = JsonConvert.SerializeObject(raidPoints);
            foreach (var point in raidPoints.Where(point => point.Kind == "loot" && point.UseGravity && !point.SurfaceY.HasValue)) ResolveRaidSurface(point);
            UpdateRaidDirty();
            RefreshRaidGizmo();
            raidStatus = raidPoints.Count == 0 ? "No custom points on this map. Select + Loot or + Bot to begin." :
                raidPoints.Count + " custom point(s) loaded for " + raidMapId + (raidDirty ? ". Review updated gravity surfaces and save." : ".");
        }
        catch (Exception error)
        {
            raidLoadFailed = true; raidStatus = "Saved points could not be read; saving is disabled: " + error.Message;
            Logger.LogError("Raid point load failed: " + error);
        }
    }

    void SaveRaidPoints()
    {
        if (raidLoadFailed) { raidStatus = "Resolve the map file load error before saving."; return; }
        foreach (var point in raidPoints.Where(point => point.Kind == "loot" && point.UseGravity && !point.SurfaceY.HasValue)) ResolveRaidSurface(point);
        var unresolved = raidPoints.Count(point => string.IsNullOrWhiteSpace(point.SourceId) ||
            point.Kind == "loot" && point.UseGravity && !point.SurfaceY.HasValue);
        var document = new RaidPointDocument { MapId = raidMapId, UpdatedAt = DateTime.UtcNow, Points = raidPoints };
        var temporary = raidFile + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(raidFile)!);
            File.WriteAllText(temporary, JsonConvert.SerializeObject(document, Formatting.Indented));
            if (File.Exists(raidFile)) File.Replace(temporary, raidFile, raidFile + ".bak");
            else File.Move(temporary, raidFile);
            savedPoints = JsonConvert.SerializeObject(raidPoints); raidUndo.Clear(); raidDirty = false;
            raidStatus = "Placements saved for " + raidMapId + ". " +
                (unresolved == 0 ? "Restart SPT to use them in the next raid." : unresolved + " point(s) need a source or a gravity surface before they can spawn.");
        }
        catch (Exception error)
        {
            raidStatus = "Could not save map placements: " + error.Message;
            Logger.LogError("Raid point save failed: " + error);
        }
        finally { try { if (File.Exists(temporary)) File.Delete(temporary); } catch { } }
    }

    void DiscardRaidEdits()
    {
        if (!discardArmed) { discardArmed = true; raidStatus = "Click Discard again to reload this map's last saved placements."; return; }
        LoadRaidPoints(); raidStatus = "Unsaved placement changes discarded.";
    }

    void LoadRaidSources()
    {
        raidItems.Clear(); raidBots.Clear();
        try
        {
            var indexFile = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "raid-source-index.json");
            if (File.Exists(indexFile))
            {
                var index = JObject.Parse(File.ReadAllText(indexFile));
                foreach (var entry in index["items"] as JArray ?? new JArray()) AddSource(raidItems, entry);
                foreach (var entry in index["bots"] as JArray ?? new JArray()) AddSource(raidBots, entry);
            }
            var file = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "content", "generations.json");
            var document = JObject.Parse(File.ReadAllText(file));
            foreach (var entry in document["items"] as JArray ?? new JArray()) AddSource(raidItems, entry, true);
            foreach (var entry in document["bots"] as JArray ?? new JArray())
                if (string.IsNullOrWhiteSpace(entry.Value<string>("leaderId"))) AddSource(raidBots, entry, true);
        }
        catch (Exception error) { Logger.LogWarning("Raid Editor could not list saved presets: " + error.Message); }
    }

    static void AddSource(List<RaidSource> list, JToken entry, bool custom = false)
    {
        var id = entry.Value<string>("id"); var name = entry.Value<string>("name");
        if (!string.IsNullOrWhiteSpace(id) && !string.IsNullOrWhiteSpace(name) && !list.Any(source => source.Id == id))
            list.Add(new RaidSource { Id = id, Name = (custom ? "CUSTOM  /  " : "") + name });
    }

    void CaptureVanillaSpawns()
    {
        try
        {
            vanillaBots = FindObjectsOfType<SpawnPointMarker>();
            vanillaLoot = FindObjectsOfType<LootPoint>();
            raidStatus = "Vanilla markers shown in the world only; your hierarchy remains custom-only.";
        }
        catch (Exception error)
        {
            vanillaBots = Array.Empty<SpawnPointMarker>(); vanillaLoot = Array.Empty<LootPoint>();
            raidStatus = "Vanilla markers could not be read: " + error.Message;
        }
    }
}
