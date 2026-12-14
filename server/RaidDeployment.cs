using System.Security.Cryptography;
using System.Text.Json;
using HarmonyLib;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Services.InRaid;
using Path = System.IO.Path;

namespace SptGeneration;

// SPT 4.1.6 generates a cloned LocationBase for each local raid. Append only
// selected pack loot to that clone, after native loot generation has completed.
public static class RaidDeployment
{
    static readonly object Gate = new();
    static string directory = "";
    static LocationTable? locations;
    static TemplateTable? templates;
    static BotTable? bots;
    static GlobalTable? globals;
    static GenerationDocument? generations;
    static SaveServer? saves;
    static SPTarkov.Server.Core.Generators.Loot.LocationLootGenerator? nativeLootGenerator;
    static IServiceProvider? runtimeServices;
    static bool patched;
    static readonly Dictionary<string, string> Contexts = new();

    public static void Configure(string root, LocationTable mapTable, TemplateTable itemTable, BotTable botTable,
        GlobalTable globalTable, GenerationDocument document, SaveServer saveServer, SPTarkov.Server.Core.Generators.Loot.LocationLootGenerator lootGenerator, IServiceProvider services)
    {
        directory = root; locations = mapTable; templates = itemTable; bots = botTable;
        globals = globalTable; generations = document; saves = saveServer; nativeLootGenerator = lootGenerator; runtimeServices=services;
        if (patched) return;
        var harmony = new Harmony("com.sptgeneration.raid-deployment");
        harmony.Patch(AccessTools.Method(typeof(LocationLifecycleService), "GenerateLocationAndLoot"),
            postfix: new HarmonyMethod(typeof(RaidDeployment), nameof(AfterGenerateLocation)));
        harmony.Patch(AccessTools.Method(typeof(LocationLifecycleService), "EndLocalRaidAsync"),
            prefix: new HarmonyMethod(typeof(RaidDeployment), nameof(BeforeEndRaid)));
        patched = true;
    }

    static IDisposable? publishedWatcher;

    // Same validation as startup. A raid already in progress keeps the pack it resolved in AfterGenerateLocation.
    public static void WatchPublished(PublishedRaidRegistry.Snapshot initial, Action<string> log, Action<string> reportError)
    {
        if (publishedWatcher != null || string.IsNullOrEmpty(directory)) return;
        try
        {
            publishedWatcher = PublishedRaidRegistry.Watch(directory, () =>
            {
                lock (Gate) return PublishedRaidRegistry.Discover(directory, locations!, templates!, bots!, generations!);
            }, log, initial: initial, reportError: reportError);
        }
        catch (Exception error) { reportError("Raid pack watcher unavailable; restart the server after publishing: " + error.Message); }
    }

    static void Report(string sessionId, object payload)
    {
        try
        {
            var folder = Path.Combine(directory, "raid-reports"); Directory.CreateDirectory(folder);
            File.AppendAllText(Path.Combine(folder, sessionId + ".jsonl"), JsonSerializer.Serialize(payload) + "\n");
        }
        catch (Exception error) { Console.Error.WriteLine("[SPT Generation] Raid report: " + error.Message); }
    }

    static string WorldFile(string profileId) => Path.Combine(directory, "raid-world", profileId + ".json");

    static void ClearWorld(string? profileId)
    {
        if (string.IsNullOrEmpty(profileId)) return;
        try { File.Delete(WorldFile(profileId)); } catch (DirectoryNotFoundException) { /* No raid-world directory on fresh installs. */ } catch (Exception error) { Console.Error.WriteLine("[SPT Generation] Raid world cleanup: " + error.Message); }
    }

    // The client applies these when the raid world loads; one file per profile and raid.
    static void WriteWorld(string profileId, string session, string map, string packId, string revision,
        RaidWorldOverrides.Result world)
    {
        var file = WorldFile(profileId);
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(new { schemaVersion = 1, sessionId = session, mapId = map, packId, revision,
            generatedAt = DateTimeOffset.UtcNow, companySafeReplacements = world.SafeReplacements, customsContainerClones = world.ContainerClones, containerClonePlan = world.ClonePlan,
            environmentVariantId = world.EnvironmentVariantId, runtimeVariantId = world.RuntimeVariantId,
            nativeContainerMutations = world.NativeContainerMutations, lights = world.RuntimeLights,
            doors = world.Doors.Select(door => new { door.InteractiveId, door.Opening, door.LockState, door.RequiredKeyId, door.Alias }),
            staticTransforms = world.StaticTransforms.Select(change => new { change.Id, change.Alias,
                reference = change.Reference, change.Position, change.Rotation, change.Scale }) },
            new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase }));
        File.Move(temporary, file, true);
    }

    static void BeforeEndRaid(MongoId sessionId)
    {
        lock (Gate) Contexts.Remove(sessionId.ToString());
        try { ClearWorld(saves?.GetProfile(sessionId).CharacterData?.PmcData?.Id?.ToString()); } catch { /* profile unavailable */ }
        Report(sessionId.ToString(), new { eventType = "cleanup", at = DateTimeOffset.UtcNow });
    }

    static bool VerifyInstalledVariant(MongoId sessionId,string map,string expected)
    {
        var registryType=AccessTools.TypeByName("MapVariants.Server.Variants.VariantRegistry");
        if(registryType==null) return expected=="original";
        var registry=runtimeServices?.GetService(registryType);
        var installed=AccessTools.Method(registryType,"InstalledVariant");
        if(registry==null||installed==null) return false;
        if(!string.Equals(installed.Invoke(registry,[map]) as string,expected,StringComparison.OrdinalIgnoreCase))return false;
        var choiceType=AccessTools.TypeByName("MapVariants.Server.Variants.VariantChoiceStore");
        var choices=choiceType==null?null:runtimeServices?.GetService(choiceType);
        var method=choiceType==null?null:AccessTools.Method(choiceType,"ChoiceFor");
        var selected=choices==null||method==null?"":method.Invoke(choices,[sessionId,map]) as string ?? "";
        return expected=="original" ? selected.Length==0||selected.Equals(expected,StringComparison.OrdinalIgnoreCase) : selected.Equals(expected,StringComparison.OrdinalIgnoreCase);
    }

    static void AfterGenerateLocation(MongoId sessionId, string name, bool generateLoot, ref LocationBase __result)
    {
        if (__result == null) return;
        // Some SPT location instances can be reused between local raids. Remove only this
        // editor's earlier loot before resolving the current raid's explicit selection.
        static bool IsPriorEditorLoot(SpawnpointTemplate? entry) =>
            entry?.Id?.StartsWith(RaidPlacements.LootPrefix, StringComparison.Ordinal) == true ||
            entry?.Id?.StartsWith(RaidCompanySafeReplacements.Prefix, StringComparison.Ordinal) == true ||
            entry?.Id?.StartsWith(RaidCustomsContainerClones.Prefix, StringComparison.Ordinal) == true ||
            entry?.Id?.StartsWith(RaidContainerClonePlan.Prefix, StringComparison.Ordinal) == true;
        var previousLoot = (__result.Loot ?? []).Count(IsPriorEditorLoot);
        if (previousLoot > 0)
            __result.Loot = (__result.Loot ?? []).Where(entry => !IsPriorEditorLoot(entry)).ToArray();
        if (!generateLoot || templates == null || locations == null || bots == null || globals == null || generations == null || saves == null) return;
        var session = sessionId.ToString();
        try
        {
            var profileId = saves.GetProfile(sessionId).CharacterData?.PmcData?.Id?.ToString();
            if (string.IsNullOrEmpty(profileId) || !System.Text.RegularExpressions.Regex.IsMatch(profileId, "^[a-fA-F0-9]{24}$")) return;
            // A raid without a pack selection must never inherit door overrides from an earlier raid.
            ClearWorld(profileId);
            var selectionFile = Path.Combine(directory, "raid-selection", profileId + ".json");
            if (!File.Exists(selectionFile))
            { Report(session, new { eventType = "vanilla", map = name, reason = "no pack selected", removedPriorPackLoot = previousLoot }); return; }
            string requestedMap, requestedPack;
            using (var selection = JsonDocument.Parse(File.ReadAllText(selectionFile)))
            {
                requestedMap = selection.RootElement.GetProperty("mapId").GetString() ?? "";
                requestedPack = selection.RootElement.GetProperty("packId").GetString() ?? "";
            }
            // A selection belongs to one raid. A second raid defaults to Vanilla.
            File.Delete(selectionFile);
            if (!string.Equals(requestedMap, name, StringComparison.OrdinalIgnoreCase))
            { Report(session, new { eventType = "selection-rejected", map = name, requestedMap, reason = "map mismatch" }); return; }
            if (requestedPack.Length == 0)
            { Report(session, new { eventType = "vanilla", map = name, removedPriorPackLoot = previousLoot }); return; }
            var registry = PublishedRaidRegistry.Discover(directory, locations, templates, bots, generations);
            var registered = registry.Packs.SingleOrDefault(p => p.Id == requestedPack && p.MapId.Equals(name, StringComparison.OrdinalIgnoreCase));
            if (registered == null)
            { Report(session, new { eventType = "selection-rejected", map = name, requestedPack, reason = "pack unavailable or invalid" }); return; }
            var packFile = Path.Combine(directory, "content", "raid-published", name, requestedPack + ".json");
            using var document = JsonDocument.Parse(File.ReadAllText(packFile));
            if (document.RootElement.GetProperty("revision").GetString() != registered.Revision)
            { Report(session, new { eventType = "selection-rejected", map = name, requestedPack, reason = "revision changed" }); return; }

            var seed = RandomNumberGenerator.GetInt32(int.MaxValue);
            var random = new Random(seed);
            var pack = document.RootElement.GetProperty("pack");
            var points = pack.GetProperty("points").EnumerateArray().ToArray();
            var selected = ResolveLoot(points, pack.TryGetProperty("groups", out var groups) ? groups : default, random).ToArray();
            var world = RaidWorldOverrides.Read(pack, templates);
            if(world.ClonePlan.Length+world.NativeContainerMutations.Length+world.RuntimeLights.Length>0){
                var expected=world.EnvironmentVariantId=="original"?"original":world.RuntimeVariantId;
                if(!VerifyInstalledVariant(sessionId,name,expected)){
                    Report(session,new {eventType="selection-rejected",map=name,requestedPack,reason="the installed or selected raid variant does not match the authored world edits"});
                    return;
                }
            }
            lock (Gate) Contexts[session] = requestedPack;
            var placedInteractables = world.SafeReplacements.Length + world.ContainerClones.Length + world.ClonePlan.Length;
            world = RaidWorldOverrides.ResolveAddedSpawns(world, pack, random);
            var spawnedInteractables = world.SafeReplacements.Length + world.ContainerClones.Length + world.ClonePlan.Length;
            var containerLoot = RaidNativeContainerLoot.Apply(__result, world.Containers, templates, globals, generations, random);
            foreach (var error in containerLoot.errors)
                Report(session, new { eventType = "native-container-loot-failed", map = name, packId = requestedPack, reason = error });
            var generatedSafes = world.SafeReplacements.Length == 0 ? Array.Empty<SpawnpointTemplate>() :
                RaidCompanySafeReplacements.Generate(locations.GetLocation(name), nativeLootGenerator!, world.SafeReplacements);
            var generatedClones = world.ContainerClones.Length == 0 ? Array.Empty<SpawnpointTemplate>() :
                RaidCustomsContainerClones.Generate(locations.GetLocation(name), nativeLootGenerator!, world.ContainerClones);
            var generatedPlan = world.ClonePlan.Length == 0 ? Array.Empty<SpawnpointTemplate>() :
                RaidContainerClonePlan.Generate(locations.GetLocation(name),name,nativeLootGenerator!,world.ClonePlan,templates,globals,generations,random,locations.GetLocation("bigmap"));
            if (world.Doors.Count + world.StaticTransforms.Count + generatedSafes.Length + generatedClones.Length + generatedPlan.Length + world.NativeContainerMutations.Length + world.RuntimeLights.Length > 0)
            {
                WriteWorld(profileId, session, name, requestedPack, registered.Revision, world);
                Report(session, new { eventType = "world-prepared", map = name, packId = requestedPack, revision = registered.Revision,
                    doors = world.Doors.Select(door => new { door.InteractiveId, door.Opening, door.LockState, door.RequiredKeyId }),
                    staticTransforms = world.StaticTransforms.Select(change => new { change.Id, change.Alias, change.Reference.Transform }) });
            }
            var added = new List<SpawnpointTemplate>();
            foreach (var (point, sourceId) in selected)
            {
                var pointId = point.GetProperty("id").GetString()!;
                try
                {
                    var position = point.GetProperty("position").EnumerateArray().Select(n => (float)n.GetDouble()).ToArray();
                    var rotation = point.GetProperty("rotation").EnumerateArray().Select(n => (float)n.GetDouble()).ToArray();
                    var quantity = random.Next(point.GetProperty("minQuantity").GetInt32(), point.GetProperty("maxQuantity").GetInt32() + 1);
                    var placement = new RaidPlacement { Id = pointId, Kind = "loot", SourceId = sourceId,
                        X = position[0], Y = position[1], Z = position[2], Pitch = rotation[0], Yaw = rotation[1], Roll = rotation[2],
                        Chance = 100, UseGravity = false };
                    var loot = RaidWeaponSpawns.BuildLoot(placement, globals, point, templates)
                        ?? throw new InvalidDataException($"Loot template was not created for {pointId}.");
                    loot.UseGravity = point.TryGetProperty("gravity", out var gravity) && gravity.ValueKind == JsonValueKind.True;
                    var root = loot.Items?.FirstOrDefault();
                    if (root != null && quantity > 1) { root.Upd ??= new Upd(); root.Upd.StackObjectsCount = quantity; }
                    added.Add(loot);
                    Report(session, new { eventType = "loot-prepared", map = name, packId = requestedPack, revision = registered.Revision,
                        pointId, sourceId, quantity, expected = position, rotation, gravity = loot.UseGravity });
                }
                catch (Exception error) { Report(session, new { eventType = "loot-failed", map = name, packId = requestedPack, pointId, reason = error.Message }); }
            }
            __result.Loot = (__result.Loot ?? []).Concat(added).Concat(generatedSafes).Concat(generatedClones).Concat(generatedPlan).ToArray();
            Report(session, new { eventType = "pack-resolved", map = name, packId = requestedPack, revision = registered.Revision,
                seed, placedInteractables, spawnedInteractables, lootPrepared = added.Count, safeReplacementsPrepared = generatedSafes.Length, nativeClonesPrepared = generatedClones.Length + generatedPlan.Length, doorsPrepared = world.Doors.Count, staticTransformsPrepared = world.StaticTransforms.Count, nativeContainerMutationsPrepared=world.NativeContainerMutations.Length, lightsPrepared=world.RuntimeLights.Length,
                nativeContainersUpdated = containerLoot.updated, nativeContainerErrors = containerLoot.errors.Length,
                removedPriorPackLoot = previousLoot, botPoints = registered.Bots, zonePoints = registered.Zones,
                note = "Server prepared loot; client world coordinates and NPC deployment still require verification." });
        }
        catch (Exception error) { Report(session, new { eventType = "deployment-error", map = name, reason = error.ToString() }); }
    }

    static IEnumerable<(JsonElement point, string sourceId)> ResolveLoot(JsonElement[] points, JsonElement groups, Random random)
    {
        static bool Active(JsonElement p) => p.GetProperty("enabled").GetBoolean();
        static double Weight(JsonElement p, string key, double fallback) => p.TryGetProperty(key, out var value) ? value.GetDouble() : fallback;
        static JsonElement? Pick(IEnumerable<JsonElement> choices, Func<JsonElement, double> weight, Random rng)
        {
            var entries = choices.Select(p => (point: p, weight: weight(p))).Where(p => p.weight > 0 && double.IsFinite(p.weight)).ToArray();
            var total = entries.Sum(p => p.weight);
            if (total <= 0) return null;
            var roll = rng.NextDouble() * total;
            foreach (var entry in entries) { roll -= entry.weight; if (roll < 0) return entry.point; }
            return entries[^1].point;
        }
        static string? Item(JsonElement point, Random rng)
        {
            if (!point.TryGetProperty("itemPool", out var pool)) return point.GetProperty("sourceId").GetString();
            return Pick(pool.EnumerateArray().Where(Active), p => p.GetProperty("weight").GetDouble(), rng)?.GetProperty("sourceId").GetString();
        }
        var loot = points.Where(p => p.GetProperty("kind").GetString() == "loot").ToArray();
        foreach (var point in loot.Where(p => !p.TryGetProperty("placementGroupId", out var id) || string.IsNullOrEmpty(id.GetString())))
        {
            if (!Active(point) || random.NextDouble() * 100 >= point.GetProperty("probability").GetDouble()) continue;
            var item = Item(point, random); if (item != null) yield return (point, item);
        }
        if (groups.ValueKind != JsonValueKind.Array) yield break;
        foreach (var group in groups.EnumerateArray())
        {
            if (!Active(group) || random.NextDouble() * 100 >= group.GetProperty("probability").GetDouble()) continue;
            var id = group.GetProperty("id").GetString();
            var selected = Pick(loot.Where(p => Active(p) && p.TryGetProperty("placementGroupId", out var link) && link.GetString() == id),
                p => Weight(p, "placementWeight", 1), random);
            if (selected is not { } point) continue;
            var item = Item(point, random); if (item != null) yield return (point, item);
        }
    }
}
