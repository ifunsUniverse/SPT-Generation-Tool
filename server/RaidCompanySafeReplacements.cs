using System.Text.Json;
using System.Text.RegularExpressions;
using HarmonyLib;
using SPTarkov.Server.Core.Generators.Loot;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

public static class RaidCompanySafeReplacements
{
    public const string Prefix = "sptgen-company-safe-";
    public const string Donor = "container_custom_DesignStuff_00135";
    const string SafeTemplate = "578f8782245977354405a1e3";
    static readonly (string Path, string Trunk, float[] Anchor)[] Targets = [
        ("61870", "trunk_custom_DesignStuff_00000", [94.599f, 8.600f, -57.213f]),
        ("61869", "trunk_custom_Scripts_00000", [89.426f, 7.650f, -53.529f])
    ];
    public sealed record Replacement(string LootId, string OriginalEditId, string EntryId, string TrunkId, string DonorId,
        float[] Position, float[] Rotation);

    static string Txt(JsonElement node, string key) => node.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.String ? field.GetString() ?? "" : "";
    static bool Enabled(JsonElement node) => node.TryGetProperty("enabled", out var field) && field.ValueKind == JsonValueKind.True;
    static bool Verified(JsonElement node) => Txt(node, "sourceHash") == "64ffb1044c5afcbc" && Txt(node,"sourceFile") == "level8" &&
        node.GetProperty("sceneIndex").GetInt32() == 8;
    static bool Present(JsonElement node,string key) => node.TryGetProperty(key,out var field) && field.ValueKind != JsonValueKind.Null;
    static float[] Vec(JsonElement node,string key)
    {
        var values = node.GetProperty(key).EnumerateArray().Select(n => n.GetSingle()).ToArray();
        if (values.Length != 3 || values.Any(n => !float.IsFinite(n) || Math.Abs(n) >= 10000)) throw new InvalidDataException("Invalid safe pose.");
        return values;
    }

    public static Replacement[] Read(JsonElement pack)
    {
        if (!pack.TryGetProperty("companySafeReplacements", out var plan)) return [];
        if (Txt(pack,"mapId") != "bigmap" || Txt(pack.GetProperty("environment"),"variantId") != "original" ||
            plan.ValueKind != JsonValueKind.Array || plan.GetArrayLength() != Targets.Length)
            throw new InvalidDataException("Company Room replacements need both exact targets on Original Customs.");
        var replacements = new List<Replacement>();
        foreach (var target in Targets)
        {
            var row = plan.EnumerateArray().Single(r => Txt(r,"trunkId") == target.Trunk);
            var editId = Txt(row,"originalEditId"); var entryId = Txt(row,"entryId");
            if (Txt(row,"donorId") != Donor || !Regex.IsMatch(entryId,"^[a-f0-9]{32}$", RegexOptions.IgnoreCase) ||
                !Regex.IsMatch(editId,"^[a-f0-9]{32}$", RegexOptions.IgnoreCase))
                throw new InvalidDataException("Invalid Company Room safe identity.");
            var edit = pack.GetProperty("worldModifications").EnumerateArray().Single(o => Txt(o,"id") == editId);
            var clone = pack.GetProperty("addedEnvironment").EnumerateArray().Single(o => Txt(o,"id") == entryId);
            var settings = clone.GetProperty("container");
            var position = Vec(clone,"position"); var rotation = Vec(clone,"rotation");
            if (!Enabled(edit) || !Verified(edit) || Txt(edit,"transform") != target.Path || Txt(edit,"objectState") != "disabled" ||
                Txt(edit,"scope") != "children" || Txt(edit,"interactiveId") != "" || Txt(edit,"opening") != "" || Txt(edit,"lockState") != "" ||
                Txt(edit,"requiredKeyId") != "" || Present(edit,"position") || Present(edit,"rotation") || Present(edit,"scale") ||
                Present(edit,"container") || (Present(edit,"colliderOverrides") && edit.GetProperty("colliderOverrides").GetArrayLength() != 0) ||
                !Enabled(clone) || !Verified(clone) || Txt(clone,"transform") != "61621" || Txt(clone,"visualTransform") != "67350" ||
                Txt(settings,"componentPathId") != "180453" || Txt(settings,"mode") != "vanilla" || Txt(settings,"lockState") != "unlocked" ||
                Txt(settings,"requiredKeyId") != "" || settings.GetProperty("items").GetArrayLength() != 0 || Vec(clone,"scale").Any(n => n != 1) ||
                position.Zip(target.Anchor).Sum(p => Math.Pow(p.First - p.Second,2)) >= 2.25 ||
                !position.SequenceEqual(Vec(row,"position")) || !rotation.SequenceEqual(Vec(row,"rotation")))
                throw new InvalidDataException("Company Room safe edits do not match their verified source and placement.");
            replacements.Add(new Replacement(Prefix + entryId.ToLowerInvariant(), editId, entryId, target.Trunk, Donor, position, rotation));
        }
        if (replacements.Select(r => r.EntryId).Distinct(StringComparer.OrdinalIgnoreCase).Count() != 2)
            throw new InvalidDataException("Both safe replacements need distinct instances.");
        return replacements.ToArray();
    }

    public static SpawnpointTemplate[] Generate(Location? table, LocationLootGenerator generator, Replacement[] plan)
    {
        if (plan.Length == 0) return [];
        var donor = table?.StaticContainers?.Value?.StaticContainers?.SingleOrDefault(e => e.Template?.Id == Donor);
        if (donor?.Template?.Items?.FirstOrDefault()?.Template.ToString() != SafeTemplate ||
            table?.StaticLoot?.Value == null || table.StaticAmmo == null)
            throw new InvalidDataException("Native Customs safe loot source is unavailable.");
        return plan.Select(row => GenerateNativeLoot(table, generator, donor!, row.LootId)).ToArray();
    }

    internal static SpawnpointTemplate GenerateNativeLoot(Location table, LocationLootGenerator generator, StaticContainerData donor, string lootId,string mapId = "bigmap")
    {
        var method = AccessTools.Method(typeof(LocationLootGenerator),"AddLootToContainer") ??
            throw new MissingMethodException("SPT native container loot generator is unavailable.");
        if (table.StaticLoot?.Value == null || table.StaticAmmo == null || donor.Template == null)
            throw new InvalidDataException("Native container loot source is unavailable.");
        var seed = donor with { Template = donor.Template with { Id = lootId }, Probability = 1f };
        // Separate normal loot rolls and root IDs. Map-specific forced quest items stay on their native sources.
        var filled = method.Invoke(generator, [seed, Array.Empty<StaticForced>(), table.StaticLoot.Value, table.StaticAmmo, mapId.ToLowerInvariant()]) as StaticContainerData;
        return filled?.Template ?? throw new InvalidDataException("SPT returned no native container loot.");
    }
}