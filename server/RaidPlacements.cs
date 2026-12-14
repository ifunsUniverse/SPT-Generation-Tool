using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using HarmonyLib;
using SPTarkov.Server.Core.Generators.Loot;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using Item = SPTarkov.Server.Core.Models.Eft.Common.Tables.Item;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

public sealed class RaidPlacementDocument
{
    public int SchemaVersion { get; set; }
    public string MapId { get; set; } = "";
    public List<RaidPlacement> Points { get; set; } = [];
}

public sealed class RaidPlacement
{
    public string Id { get; set; } = "";
    public string Kind { get; set; } = "";
    public string SourceId { get; set; } = "";
    public float X { get; set; }
    public float Y { get; set; }
    public float Z { get; set; }
    public float Yaw { get; set; }
    public float Pitch { get; set; }
    public float Roll { get; set; }
    public float Chance { get; set; } = 100;
    public float Radius { get; set; }
    public bool UseGravity { get; set; } = true;
    public float? SurfaceX { get; set; }
    public float? SurfaceY { get; set; }
    public float? SurfaceZ { get; set; }
}

// Map edits are composed in memory. Native location JSON is never rewritten.
public static class RaidPlacements
{
    public const string LootPrefix = "spt-generation-loot:";
    static bool patched;
    static string Key(string value) => value.Replace("_", "", StringComparison.Ordinal).ToLowerInvariant();
    static bool Finite(float value) => float.IsFinite(value) && Math.Abs(value) < 10000;
    static bool Valid(RaidPlacement p) => p.Id.Length is > 0 and <= 80 && p.SourceId.Length is > 0 and <= 128 &&
        p.Kind is "bot" or "loot" && Finite(p.X) && Finite(p.Y) && Finite(p.Z) && Finite(p.Yaw) &&
        float.IsFinite(p.Chance) && p.Chance is >= 0 and <= 100 && float.IsFinite(p.Radius) && p.Radius is >= 0 and <= 100;
    static bool ValidSurface(RaidPlacement p) => !p.UseGravity ||
        p.SurfaceX.HasValue && p.SurfaceY.HasValue && p.SurfaceZ.HasValue &&
        Finite(p.SurfaceX.Value) && Finite(p.SurfaceY.Value) && Finite(p.SurfaceZ.Value) &&
        Math.Abs(p.SurfaceX.Value - p.X) <= .5f && Math.Abs(p.SurfaceZ.Value - p.Z) <= .5f &&
        p.SurfaceY.Value <= p.Y + .05f && p.SurfaceY.Value >= p.Y - 3f;

    public static (int loot, int bots) Register(string directory, LocationTable locations, TemplateTable templates, BotTable botTable,
        GlobalTable globals, GenerationDocument generations, Action<string> warn)
    {
        var folder = Path.Combine(directory, "content", "raid-points");
        if (!Directory.Exists(folder)) return (0, 0);
        var lootCount = 0; var botCount = 0;
        foreach (var file in Directory.EnumerateFiles(folder, "*.json"))
        {
            RaidPlacementDocument? document;
            try { document = JsonSerializer.Deserialize<RaidPlacementDocument>(File.ReadAllText(file), new JsonSerializerOptions { PropertyNameCaseInsensitive = true }); }
            catch (Exception e) { warn($"Cannot read {Path.GetFileName(file)}: {e.Message}"); continue; }
            if (document == null || document.SchemaVersion != 1 || document.Points == null || document.Points.Count > 1000 ||
                !string.Equals(Path.GetFileNameWithoutExtension(file), document.MapId, StringComparison.OrdinalIgnoreCase))
            { warn($"Invalid raid placement file {Path.GetFileName(file)}."); continue; }
            var location = locations.GetDictionary().Values.FirstOrDefault(l => l?.Base?.Id != null && Key(l.Base.Id) == Key(document.MapId));
            if (location?.Base == null) { warn($"Unknown raid map {document.MapId}."); continue; }
            var loot = new List<Spawnpoint>();
            foreach (var point in document.Points)
            {
                if (point == null || !Valid(point) || point.Chance <= 0) { warn($"Skipped invalid or disabled point in {document.MapId}."); continue; }
                if (point.Kind == "loot")
                {
                    if (!Regex.IsMatch(point.SourceId, "^[a-f0-9]{24}$") ||
                        !templates.Items.TryGetValue(new MongoId(point.SourceId), out var item) || item.Type != "Item" ||
                        item.Properties?.QuestItem == true || !ValidSurface(point))
                    { warn($"Loot point {point.Id} has an unavailable item or no resolved surface."); continue; }
                    loot.Add(BuildLoot(point, globals)); lootCount++;
                }
                else
                {
                    var preset = generations.Bots.FirstOrDefault(bot => bot.Id == point.SourceId);
                    if (preset != null && !string.IsNullOrWhiteSpace(preset.LeaderId))
                    { warn($"Bot point {point.Id} references a follower. Place its leader instead."); continue; }
                    var role = preset?.BaseRole ?? point.SourceId;
                    var gameRole = role.ToLowerInvariant() switch { "usec" => "pmcUSEC", "bear" => "pmcBEAR", _ => role };
                    if (!botTable.Types.ContainsKey(role.ToLowerInvariant()) && preset == null)
                    { warn($"Bot point {point.Id} has an unavailable role or preset."); continue; }
                    AddBot(location.Base, point, gameRole); botCount++;
                    if (preset != null) warn($"Bot point {point.Id} requests {preset.Name}; this SPT build generates its base role, then applies the role's configured preset chance.");
                }
            }
            if (loot.Count > 0 && location.LooseLoot != null)
            {
                location.LooseLoot.AddTransformer(value => value == null ? null : value with
                {
                    SpawnpointsForced = (value.SpawnpointsForced ?? []).Concat(loot).ToArray()
                });
            }
        }
        if (lootCount > 0) EnableChancePatch();
        return (lootCount, botCount);
    }

    internal static Spawnpoint BuildLoot(RaidPlacement point, GlobalTable globals, IReadOnlyList<Item>? exactBuild = null)
    {
        var rootId = ContentCompiler.StableId("raid-root:" + point.Id);
        var composed = "sptgen:" + point.Id;
        List<SptLootItem> items;
        if (exactBuild is not null)
        {
            if (exactBuild.Count == 0) throw new InvalidDataException("The authored weapon graph was empty.");
            rootId = exactBuild[0].Id.ToString();
            items = exactBuild.Select((item, index) =>
            {
                var node = ContentCompiler.Node(item).AsObject();
                if (index == 0) { node.Remove("parentId"); node.Remove("slotId"); }
                node["composedKey"] = composed;
                return ContentCompiler.Decode<SptLootItem>(node);
            }).ToList();
        }
        else
        {
            var preset = globals.ItemPresets.Values.FirstOrDefault(p => p.Encyclopedia?.ToString() == point.SourceId && p.Items?.Count > 0);
            var nodes = preset?.Items?.Select(item => ContentCompiler.Node(item).AsObject()).ToList() ?? [];
            if (nodes.Count == 0) items = [new SptLootItem { Id = new(rootId), Template = new(point.SourceId), ComposedKey = composed }];
            else
            {
                var ids = nodes.ToDictionary(node => node["_id"]!.GetValue<string>(), node => ContentCompiler.StableId("raid-child:" + point.Id + ":" + node["_id"]!.GetValue<string>()));
                items = [];
                foreach (var node in nodes)
                {
                    var oldId = node["_id"]!.GetValue<string>(); node["_id"] = ids[oldId];
                    if (node["parentId"] is JsonValue parent && parent.TryGetValue<string>(out var parentId) && ids.TryGetValue(parentId, out var replacement)) node["parentId"] = replacement;
                    node["composedKey"] = composed; items.Add(ContentCompiler.Decode<SptLootItem>(node));
                }
                rootId = items.First(item => item.ParentId == null).Id.ToString();
            }
        }
        var x = point.UseGravity ? point.SurfaceX!.Value : point.X;
        var y = point.UseGravity ? point.SurfaceY!.Value + .08f : point.Y;
        var z = point.UseGravity ? point.SurfaceZ!.Value : point.Z;
        return new Spawnpoint
        {
            LocationId = $"sptgen:{point.Id}", Probability = point.Chance / 100d,
            Template = new SpawnpointTemplate
            {
                Id = LootPrefix + point.Id, IsContainer = false, UseGravity = point.UseGravity, RandomRotation = false,
                Position = new Vector3(x, y, z), Rotation = new Vector3(point.Pitch, point.Yaw, point.Roll),
                IsAlwaysSpawn = false, IsGroupPosition = false, GroupPositions = [], Root = rootId, Items = items
            },
            ItemDistribution = [new LooseLootItemDistribution { ComposedKey = new ComposedKey { Key = composed }, RelativeProbability = 1 }]
        };
    }

    static void AddBot(LocationBase location, RaidPlacement point, string role)
    {
        var zone = "ZoneSptGen" + ContentCompiler.StableId(point.Id)[..12];
        var side = role.StartsWith("pmc", StringComparison.OrdinalIgnoreCase) ? "Pmc" : "Savage";
        var spawn = new SpawnPointParam
        {
            Id = "sptgen-" + point.Id, BotZoneName = zone, Categories = ["Bot"], Sides = [side],
            Position = new Vector3(point.X, point.Y, point.Z), Rotation = point.Yaw,
            ColliderParams = new ColliderParams { Parent = "SpawnSphereParams", Properties = new ColliderProperties
            { Center = new Vector3(0, 0, 0), Radius = Math.Max(1, point.Radius) } }
        };
        location.SpawnPointParams = (location.SpawnPointParams ?? []).Append(spawn).ToArray();
        location.BossLocationSpawn.Add(new BossLocationSpawn
        {
            SptId = "sptgen-" + point.Id, BossName = role, BossZone = zone, BossChance = point.Chance,
            BossDifficulty = "normal", BossEscortAmount = "0", BossEscortDifficulty = "normal", BossEscortType = "",
            Time = -1, Delay = 0, ForceSpawn = false, IgnoreMaxBots = true, IsBossPlayer = false,
            IsRandomTimeSpawn = false, ShowOnTarkovMap = false, ShowOnTarkovMapPvE = false,
            TriggerId = "", TriggerName = "", DependKarma = false, DependKarmaPVE = false,
            Supports = [], SpawnMode = ["regular", "pve"]
        });
    }

    // Native forced points ignore their probability when an ID has one location.
    // Filter only our authored IDs here, once per loot generation request.
    public static IEnumerable<Spawnpoint> RollCustomLoot(IEnumerable<Spawnpoint> points, Func<double> roll) =>
        points.Where(point => point.Template?.Id?.StartsWith(LootPrefix, StringComparison.Ordinal) != true ||
            roll() < Math.Clamp(point.Probability ?? 1d, 0d, 1d));

    public static void ChancePrefix(ref IEnumerable<Spawnpoint> forcedSpawnPoints) => forcedSpawnPoints = RollCustomLoot(forcedSpawnPoints, Random.Shared.NextDouble).ToArray();

    static void EnableChancePatch()
    {
        if (patched) return;
        var method = typeof(LocationLootGenerator).GetMethod("ChooseForcedPositions", BindingFlags.Public | BindingFlags.Instance)
            ?? throw new MissingMethodException("LocationLootGenerator.ChooseForcedPositions");
        new Harmony("com.sptgeneration.server").Patch(method, new HarmonyMethod(typeof(RaidPlacements), nameof(ChancePrefix)));
        patched = true;
    }
}
