using System.Text.Json;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

/// Matches the authored editor loadout contract, using the same installed game
/// catalog and validation as Character Workshop. Never substitutes a preset.
public static class RaidWeaponSpawns
{
    static readonly JsonSerializerOptions Options = new() { PropertyNameCaseInsensitive = true };
    static (WeaponBuildDefinition build, string destination, WeaponBuildCompiler compiler)? Read(JsonElement point, TemplateTable templates)
    {
        if (!point.TryGetProperty("weaponBuild", out var payload)) return null;
        var build = payload.Deserialize<WeaponBuildDefinition>(Options) ?? throw new InvalidDataException("Weapon spawn is missing its build.");
        if (point.GetProperty("kind").GetString() != "loot" || build.BaseId != point.GetProperty("sourceId").GetString() ||
            point.GetProperty("minQuantity").GetInt32() != 1 || point.GetProperty("maxQuantity").GetInt32() != 1 ||
            point.TryGetProperty("itemPool", out _) || !payload.TryGetProperty("parts", out _))
            throw new InvalidDataException("A weapon spawn must contain one authored weapon and no random item pool.");
        var compiler = new WeaponBuildCompiler(templates);
        InvalidDataException? problem = null;
        foreach (var slot in WeaponBuildCompiler.Destinations)
        {
            try { compiler.Validate(build, slot); return (build, slot, compiler); }
            catch (InvalidDataException error) { if (!error.Message.Contains("destination slot", StringComparison.Ordinal)) problem ??= error; }
        }
        throw problem ?? new InvalidDataException("Choose a playable standalone weapon for this spawn.");
    }

    public static void Validate(JsonElement point, TemplateTable templates) => Read(point, templates);

    public static SpawnpointTemplate? BuildLoot(RaidPlacement placement, GlobalTable globals, JsonElement point, TemplateTable templates)
        => RaidPlacements.BuildLoot(placement, globals, CreateItems(point, templates)).Template;

    internal static IReadOnlyList<Item>? CreateItems(JsonElement point, TemplateTable templates)
    {
        if (Read(point, templates) is not { } result) return null;
        return result.compiler.Create(result.build, result.destination, "raid-loot-root");
    }
}

