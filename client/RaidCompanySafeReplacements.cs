using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using EFT;
using EFT.Interactive;
using HarmonyLib;
using JsonType;
using Newtonsoft.Json;
using UnityEngine;

namespace SptGeneration.Client;

public partial class Plugin
{
    const string CompanySafePrefix = "sptgen-company-safe-";
    const string CompanySafeDonor = "container_custom_DesignStuff_00135";
    const string CompanySafeTemplate = "578f8782245977354405a1e3";

    sealed class CompanySafeReplacement
    {
        public string LootId { get; set; } = "";
        public string TrunkId { get; set; } = "";
        public string DonorId { get; set; } = "";
        public float[] Position { get; set; } = Array.Empty<float>();
        public float[] Rotation { get; set; } = Array.Empty<float>();
    }

    [HarmonyPatch(typeof(GameWorld), nameof(GameWorld.SpawnLoot), typeof(LootData), typeof(bool))]
    static class CompanySafeBeforeLoot
    {
        static void Prefix(GameWorld __instance, LootData __0, bool __1, out LootableContainer[]? __state)
        {
            __state = null;
            if (!__1 || __0 == null || !__0.Any(row => row?.Id?.StartsWith(CompanySafePrefix, StringComparison.Ordinal) == true)) return;
            var instance = Instance;
            if (instance == null) return;
            try { __state = instance.InsertCompanySafes(__instance, __0); }
            catch (Exception error)
            {
                __0.RemoveAll(row => row?.Id?.StartsWith(CompanySafePrefix, StringComparison.Ordinal) == true);
                instance.Logger.LogError("[Company Room safes] Originals left unchanged: " + error);
            }
        }
        static void Postfix(LootableContainer[]? __state)
        {
            if (__state == null || Instance == null) return;
            var searchable = __state.Count(c => c != null && c.IsInitialized && c.ItemOwner != null);
            if (searchable != __state.Length) Instance.Logger.LogError("[Company Room safes] Only " + searchable + "/" + __state.Length + " search inventories initialized.");
            else Instance.Logger.LogInfo("[Company Room safes] " + searchable + "/" + __state.Length + " native search inventories initialized.");
        }
    }

    LootableContainer[] InsertCompanySafes(GameWorld world, LootData loot)
    {
        var rows = loot.Where(row => row?.Id?.StartsWith(CompanySafePrefix, StringComparison.Ordinal) == true).ToArray();
        if (rows.Length < 1 || rows.Length > 2 || world is HideoutGameWorld || string.IsNullOrEmpty(runtimeFile))
            throw new InvalidDataException("Replacement safe payload incomplete.");
        // The exact IDs in this raid's loot data must match the same profile's fresh deployment file.
        var folder = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "raid-world");
        var profiles = new[] { packProfile, world.MainPlayer?.ProfileId ?? "" }.Distinct();
        RaidWorldFile? data = null;
        foreach (var id in profiles)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(id ?? "", "^[a-fA-F0-9]{24}$")) continue;
            var file = Path.Combine(folder,id + ".json");
            if (!File.Exists(file)) continue;
            var candidate = JsonConvert.DeserializeObject<RaidWorldFile>(File.ReadAllText(file));
            if (candidate?.SchemaVersion == 1 && candidate.MapId == "bigmap" && candidate.CompanySafeReplacements.Count == rows.Length && rows.Select(r => r.Id).Distinct().Count() == rows.Length &&
                (DateTimeOffset.UtcNow - candidate.GeneratedAt).Duration() < TimeSpan.FromMinutes(15) &&
                rows.All(r => r.IsContainer && candidate.CompanySafeReplacements.Count(p => p.LootId == r.Id) == 1))
            { data = candidate; break; }
        }
        if (data == null) throw new InvalidDataException("No matching, current safe deployment for this raid.");
        if (!string.IsNullOrEmpty(world.LocationId) && !world.LocationId.Equals("bigmap", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("This is not a Customs raid.");

        var mapApi = AccessTools.TypeByName("MapVariants.Client.Api.Maps");
        if (mapApi != null && Equals(AccessTools.Property(mapApi,"CurrentLocationId")?.GetValue(null), "bigmap") &&
            Equals(AccessTools.Property(mapApi,"IsBackport")?.GetValue(null), true))
            throw new InvalidDataException("The active Customs variant is the backport.");

        var donor = LocationScene.GetAllObjects<LootableContainer>(true).Single(c => c.Id == CompanySafeDonor);
        var donorRoot = donor.transform.parent;
        if (donor.Template != CompanySafeTemplate || donorRoot == null || donorRoot.name != "safe_01_A" || donor.IsInitialized)
            throw new InvalidDataException("The native searchable safe is unavailable before loot initialization.");
        var donorScene = donorRoot.gameObject.scene;
        var scene = LocationScene.LoadedScenes.Single(l => l != null && l.GetObjects<LootableContainer>().Contains(donor));
        var registry = AccessTools.Field(typeof(LocationScene), "_typeToContainer")?.GetValue(scene) as Dictionary<Type, Array>
            ?? throw new InvalidDataException("The game scene registry could not be accessed.");
        var containers = scene.GetObjects<LootableContainer>();
        var interactives = scene.GetObjects<WorldInteractiveObject>();
        var nativeTrunks = UnityEngine.Resources.FindObjectsOfTypeAll<Trunk>().Where(t => t != null &&
            t.gameObject.scene.IsValid() && t.gameObject.scene.isLoaded && t.gameObject.scene == donorScene).ToArray();
        var originals = new List<GameObject>();
        var staging = new List<GameObject>();
        var clones = new List<LootableContainer>();

        try
        {
            foreach (var entry in data.CompanySafeReplacements)
            {
                var name = entry.TrunkId == "trunk_custom_DesignStuff_00000" ? "safe_01_B" :
                    entry.TrunkId == "trunk_custom_Scripts_00000" ? "safe_01_B (1)" : "";
                var anchor = name == "safe_01_B" ? new Vector3(94.599f,8.600f,-57.213f) : new Vector3(89.426f,7.650f,-53.529f);
                if (name.Length == 0 || entry.DonorId != CompanySafeDonor || entry.Position.Length != 3 || entry.Rotation.Length != 3 ||
                    entry.Position.Concat(entry.Rotation).Any(v => float.IsNaN(v) || float.IsInfinity(v)))
                    throw new InvalidDataException("Invalid replacement target.");
                var trunk = nativeTrunks.Single(t => t.Id == entry.TrunkId);
                var original = trunk.transform.parent;
                var pos = new Vector3(entry.Position[0],entry.Position[1],entry.Position[2]);
                if (original == null || original.name != name || original.parent?.name != "office_ind1" ||
                    original.gameObject.scene != donorScene || !original.gameObject.activeSelf ||
                    originals.Contains(original.gameObject) || Vector3.Distance(trunk.transform.position, anchor) > .15f ||
                    Vector3.Distance(pos,anchor) >= 1.5f)
                    throw new InvalidDataException("The exact original map safe was not found. No replacement was made.");

                var copy = UnityEngine.Object.Instantiate(donorRoot.gameObject, original.parent);
                staging.Add(copy);
                copy.name = "SPT Generation " + name;
                copy.transform.SetPositionAndRotation(pos,Quaternion.Euler(entry.Rotation[0],entry.Rotation[1],entry.Rotation[2]));
                var container = copy.GetComponentsInChildren<LootableContainer>(true).Single();
                if (container.Template != CompanySafeTemplate || container.GetComponent<Collider>() == null)
                    throw new InvalidDataException("The cloned safe has no usable search component.");
                container.Id = entry.LootId;
                container.NetId = 0;
                container.KeyId = "";
                container.GameObjectsToDestroy = new List<GameObject>();
                container.SetInitialSyncState(new WorldInteractiveObject.InteractiveObjectStatusInfo(container.Id, EDoorState.Shut, 0f));
                container.InitialDoorState = container.DoorState;
                if ((container.DoorState & EDoorState.Locked) != 0) throw new InvalidDataException("The replacement safe did not unlock.");
                originals.Add(original.gameObject); clones.Add(container);
            }

            // GameWorld.SpawnLoot uses these native tables and initializes/registers the
            // search inventories through LootItem.CreateLootContainer, just like its own safes.
            registry[typeof(LootableContainer)] = containers.Concat(clones).ToArray();
            registry[typeof(WorldInteractiveObject)] = interactives.Where(i => i == null ||
                !originals.Any(o => i.transform.IsChildOf(o.transform))).Concat(clones).ToArray();
            foreach (var original in originals) original.SetActive(false);
        }
        catch
        {
            registry[typeof(LootableContainer)] = containers;
            registry[typeof(WorldInteractiveObject)] = interactives;
            foreach (var copy in staging) { copy.SetActive(false); UnityEngine.Object.Destroy(copy); }
            foreach (var original in originals) if (original != null) original.SetActive(true);
            throw;
        }
        Logger.LogInfo("[Company Room safes] Registered " + clones.Count + " unlocked replacements for native loot initialization.");
        return clones.ToArray();
    }
}

