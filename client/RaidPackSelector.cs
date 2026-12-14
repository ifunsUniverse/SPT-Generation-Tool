using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using EFT.UI.Matchmaker;
using HarmonyLib;
using Newtonsoft.Json;
using UnityEngine;

namespace SptGeneration.Client;

public partial class Plugin
{
    sealed class RaidRegistry { public int SchemaVersion { get; set; } public List<RaidPackEntry> Packs { get; set; } = new List<RaidPackEntry>(); }
    sealed class RaidPackEntry { public string Id { get; set; } = ""; public string MapId { get; set; } = ""; public string Name { get; set; } = ""; public string Revision { get; set; } = ""; }
    MatchMakerSelectionLocationScreen? packScreen;
    RaidRegistry packRegistry = new RaidRegistry();
    string packMap = "", packProfile = "", packChoice = "", packMessage = "";
    DateTime packRegistryStamp;
    float nextPackScreenCheck;
    Vector2 packScroll;

    void RefreshPackSelector()
    {
        if (string.IsNullOrEmpty(runtimeFile) || Time.realtimeSinceStartup < nextPackScreenCheck) return;
        nextPackScreenCheck = Time.realtimeSinceStartup + .5f;
        // The map selection screen cannot exist during a raid. FindObjectOfType scans every loaded
        // object, which caused a hitch every 0.5 s throughout raids on large maps.
        if (Comfort.Common.Singleton<EFT.GameWorld>.Instantiated) { packScreen = null; packMap = ""; return; }
        var scan = ProfileBegin();
        var screen = UnityEngine.Object.FindObjectOfType<MatchMakerSelectionLocationScreen>();
        ProfileEnd(profileSelector, scan);
        if (screen == null || !screen.gameObject.activeInHierarchy || screen.SelectedLocation == null)
        { packScreen = null; packMap = ""; return; }
        var profile = AccessTools.Field(typeof(MatchMakerSelectionLocationScreen), "_profile")?.GetValue(screen);
        var id = profile is EFT.Profile user ? user.Id : "";
        var map = screen.SelectedLocation.Id;
        if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-fA-F0-9]{24}$") || string.IsNullOrWhiteSpace(map)) return;
        var file = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "raid-registry.json");
        var stamp = File.Exists(file) ? File.GetLastWriteTimeUtc(file) : DateTime.MinValue;
        var sameSelection = packScreen == screen && packMap == map && packProfile == id;
        if (sameSelection && stamp == packRegistryStamp) return;
        packScreen = screen; packMap = map; packProfile = id;
        if (!sameSelection) packChoice = "";
        packRegistryStamp = stamp;
        try
        {
            packRegistry = JsonConvert.DeserializeObject<RaidRegistry>(File.ReadAllText(file)) ?? new RaidRegistry();
            if (packRegistry.SchemaVersion != 1) throw new InvalidDataException("Unsupported raid registry.");
            if (!sameSelection || (packChoice.Length > 0 && !packRegistry.Packs.Any(p => p.Id == packChoice && p.MapId.Equals(map, StringComparison.OrdinalIgnoreCase))))
                SelectRaidPack(""); // New map and removed packs default to Vanilla.
            else packMessage = packChoice.Length == 0 ? "Vanilla selected" : "Raid pack selected";
        }
        catch (Exception error) { packRegistry = new RaidRegistry(); SelectRaidPack(""); packMessage = "Raid pack list unavailable: " + error.Message; Logger.LogWarning(packMessage); }
    }

    void SelectRaidPack(string id)
    {
        if (string.IsNullOrEmpty(packMap) || string.IsNullOrEmpty(packProfile)) return;
        if (id.Length > 0 && !packRegistry.Packs.Any(p => p.Id == id && p.MapId.Equals(packMap, StringComparison.OrdinalIgnoreCase))) return;
        var folder = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "raid-selection");
        Directory.CreateDirectory(folder);
        var target = Path.Combine(folder, packProfile + ".json");
        var temporary = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temporary, JsonConvert.SerializeObject(new { schemaVersion = 1, mapId = packMap, packId = id }));
            if (File.Exists(target)) File.Replace(temporary, target, null); else File.Move(temporary, target);
            packChoice = id; packMessage = id.Length == 0 ? "Vanilla selected" : "Raid pack selected";
        }
        catch (Exception error) { packMessage = "Could not save raid choice: " + error.Message; Logger.LogError(packMessage); }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    void DrawRaidPackSelector()
    {
        RefreshPackSelector();
        if (packScreen == null || !packScreen.gameObject.activeInHierarchy || packMap.Length == 0) return;
        var available = packRegistry.Packs.Where(p => p.MapId.Equals(packMap, StringComparison.OrdinalIgnoreCase)).ToArray();
        var height = Mathf.Min(320, 96 + 34 * (available.Length + 1));
        GUILayout.BeginArea(new Rect(Screen.width - 332, 100, 320, height), GUI.skin.box);
        GUILayout.Label("RAID PACK  /  " + packMap.ToUpperInvariant());
        packScroll = GUILayout.BeginScrollView(packScroll, GUILayout.Height(height - 70));
        if (GUILayout.Button((packChoice.Length == 0 ? "● " : "") + "Vanilla", GUILayout.Height(28))) SelectRaidPack("");
        foreach (var entry in available)
            if (GUILayout.Button((packChoice == entry.Id ? "● " : "") + entry.Name, GUILayout.Height(28))) SelectRaidPack(entry.Id);
        GUILayout.EndScrollView();
        GUILayout.Label(packMessage);
        GUILayout.EndArea();
    }
}
