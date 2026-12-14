using System.Text.Json.Nodes;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// Applies generation content at read time.  Location tables are LazyLoad values, so
// changing a Value would be lost on its next deserialize; transformers keep native
// map files untouched and also preserve load order with other server mods.
public static class LootDistribution
{
    static string Key(string value) => value.Replace("_", "", StringComparison.Ordinal).ToLowerInvariant();
    static bool Active(ItemDefinition item) => item.LootDistribution is { Enabled: true } l && (l.Mode == "independent" ? l.DefaultWeight > 0 || l.MapWeights.Values.Any(w => w > 0) || l.ContainerWeights.Values.Any(w => w > 0) || l.MapContainerWeights.Values.Any(w => w > 0) || l.LoosePoolWeights.Values.Any(w => w > 0) : l.ChancePercent > 0);
    static bool Map(ItemDefinition item, string id) => !item.LootDistribution!.DisabledMaps.Any(m => Key(m) == Key(id)) && (item.LootDistribution.Maps.Count == 0 || item.LootDistribution.Maps.Any(m => Key(m) == Key(id)));
    static bool Pool(ItemDefinition item, string id) => !item.LootDistribution!.DisabledContainers.Contains(id) && (item.LootDistribution.Containers.Count == 0 || item.LootDistribution.Containers.Contains(id));
    static double Share(ItemDefinition item) => item.LootDistribution!.ChancePercent / 100d;
    static double Weight(ItemDefinition item, string map, string? container = null, string? loosePool = null) { var settings = item.LootDistribution!; var value = settings.MapWeights.FirstOrDefault(p => Key(p.Key) == Key(map)).Value; if (!settings.MapWeights.Keys.Any(k => Key(k) == Key(map))) value = settings.DefaultWeight; if (container != null && settings.ContainerWeights.TryGetValue(container, out var overrideWeight)) value = overrideWeight; if (container != null && settings.MapContainerWeights.TryGetValue($"{map}|{container}", out var mapContainerWeight)) value = mapContainerWeight; if (loosePool != null && settings.LoosePoolWeights.TryGetValue(loosePool, out var poolWeight)) value = poolWeight; return value; }

    public static void Register(GenerationDocument document, LocationTable locations, IReadOnlyDictionary<string,string>? destinations = null)
    {
        destinations ??= new Dictionary<string,string>();
        var mapIds = locations.GetDictionary().Values.Select(location => location?.Base?.Id).Where(id => id != null).Select(id => Key(id!)).ToHashSet();
        foreach (var item in document.Items.Where(item => item.LootDistribution is { Enabled: true, Mode: "independent" }))
        {
            var settings = item.LootDistribution!;
            var weights = new[] { settings.DefaultWeight }.Concat(settings.MapWeights.Values).Concat(settings.ContainerWeights.Values).Concat(settings.MapContainerWeights.Values).Concat(settings.LoosePoolWeights.Values);
            if (weights.Any(weight => !double.IsFinite(weight) || weight < 0 || weight > 1e9))
                throw new InvalidDataException($"Invalid independent loot weight for {item.Name}.");
            if (settings.Maps.Concat(settings.DisabledMaps).Concat(settings.MapWeights.Keys).Any(map => !mapIds.Contains(Key(map))))
                throw new InvalidDataException($"Unknown loot map selected for {item.Name}.");
            if (settings.PoolMode is not ("source" or "manual") || settings.PoolMode == "manual" && settings.LooseLoot)
                throw new InvalidDataException($"Unsupported loot pool method for {item.Name}.");
        }
        var rules = document.Items.Where(Active).ToList();
        if (rules.Count == 0) return;
        foreach (var pair in locations.GetDictionary())
        {
            var location = pair.Value;
            if (location?.Base?.Id is not { } mapId) continue;
            var forMap = rules.Where(r => Map(r, mapId)).ToList();
            if (forMap.Count == 0) continue;
            if (location.LooseLoot != null && forMap.Any(r => r.LootDistribution!.LooseLoot && (r.LootDistribution.Mode == "source" || r.LootDistribution.Mode == "independent" && r.LootDistribution.PoolMode == "source")))
                location.LooseLoot.AddTransformer(value => value == null ? null : ApplyLoose(value, forMap, mapId, destinations));
            if (location.StaticLoot != null && forMap.Any(r => r.LootDistribution!.ContainerLoot))
                location.StaticLoot.AddTransformer(value => value == null ? null : ApplyStatic(value, forMap, mapId, destinations));
        }
    }

    static LooseLoot ApplyLoose(LooseLoot source, List<ItemDefinition> rules, string mapId, IReadOnlyDictionary<string,string> destinations)
    {
        var node = ContentCompiler.Node(source).AsObject();
        if (node["spawnpoints"] is not JsonArray points) return source;
        foreach (var point in points.OfType<JsonObject>())
        {
            var template = point["template"]?.AsObject(); var items = template?["Items"] as JsonArray; var distribution = point["itemDistribution"] as JsonArray;
            if (items == null || distribution == null) continue;
            foreach (var group in rules.Where(r => r.LootDistribution!.LooseLoot && r.LootDistribution.Mode == "source").GroupBy(r => r.CloneFrom))
            {
                var roots = items.OfType<JsonObject>().Where(i => i["_tpl"]?.GetValue<string>() == group.Key && i["parentId"] == null && i["composedKey"] != null).ToList();
                if (roots.Count == 0) continue;
                var total = group.Sum(Share); if (total > 1.000001) throw new InvalidDataException("Combined source loot shares exceed 100%.");
                foreach (var root in roots)
                {
                    var oldKey = root["composedKey"]!.GetValue<string>();
                    var weights = distribution.OfType<JsonObject>().Where(d => d["composedKey"]?["key"]?.GetValue<string>() == oldKey).ToList();
                    foreach (var weight in weights) weight["relativeProbability"] = (weight["relativeProbability"]?.GetValue<double>() ?? 0) * (1d - total);
                    foreach (var rule in group)
                    {
                        var key = ContentCompiler.StableId($"loot:{rule.Id}:{oldKey}"); var rootOldId = root["_id"]!.GetValue<string>();
                        var descendants = new List<JsonObject> { root }; var known = new HashSet<string> { rootOldId };
                        // Copy the complete item tree, not only direct children (weapons and
                        // nested magazines otherwise lose attachments when they spawn).
                        for (var changed = true; changed;) { changed = false; foreach (var child in items.OfType<JsonObject>()) { var parent = child["parentId"]?.GetValue<string>(); if (parent != null && known.Contains(parent) && known.Add(child["_id"]!.GetValue<string>())) { descendants.Add(child); changed = true; } } }
                        var ids = descendants.ToDictionary(i => i["_id"]!.GetValue<string>(), i => ContentCompiler.StableId($"loot-child:{rule.Id}:{i["_id"]!.GetValue<string>()}"));
                        foreach (var original in descendants) { var copy = original.DeepClone().AsObject(); var oldId = original["_id"]!.GetValue<string>(); copy["_id"] = ids[oldId]; if (oldId == rootOldId) { copy["_tpl"] = destinations.GetValueOrDefault(rule.Id,rule.Id); copy["composedKey"] = key; } if (copy["parentId"] is JsonValue parent && parent.TryGetValue<string>(out var parentId) && ids.TryGetValue(parentId, out var mapped)) copy["parentId"] = mapped; items.Add(copy); }
                        var first = weights.FirstOrDefault(); if (first != null) { var weight = first.DeepClone().AsObject(); weight["composedKey"]!["key"] = key; weight["relativeProbability"] = (first["relativeProbability"]?.GetValue<double>() ?? 0) / Math.Max(0.000001,1d-total) * Share(rule); distribution.Add(weight); }
                    }
                }
            }
            foreach (var rule in rules.Where(r => r.LootDistribution is { Mode: "independent", PoolMode: "source", LooseLoot: true }))
            {
                var roots = items.OfType<JsonObject>().Where(i => i["_tpl"]?.GetValue<string>() == rule.CloneFrom && i["parentId"] == null && i["composedKey"] != null).ToList();
                foreach (var root in roots)
                {
                    var oldKey = root["composedKey"]!.GetValue<string>();
                    var poolKey = $"{mapId}|{template?["Id"]?.GetValue<string>()}|{oldKey}";
                    var authoredWeight = Weight(rule, mapId, loosePool: poolKey); if (authoredWeight <= 0) continue;
                    var original = distribution.OfType<JsonObject>().FirstOrDefault(d => d["composedKey"]?["key"]?.GetValue<string>() == oldKey && (d["relativeProbability"]?.GetValue<double>() ?? 0) > 0);
                    if (original == null) continue;
                    var key = ContentCompiler.StableId($"loot:{rule.Id}:{oldKey}");
                    if (distribution.OfType<JsonObject>().Any(d => d["composedKey"]?["key"]?.GetValue<string>() == key)) continue;
                    var rootId = root["_id"]!.GetValue<string>(); var descendants = new List<JsonObject> { root }; var known = new HashSet<string> { rootId };
                    for (var changed = true; changed;) { changed = false; foreach (var child in items.OfType<JsonObject>()) { var parent = child["parentId"]?.GetValue<string>(); if (parent != null && known.Contains(parent) && known.Add(child["_id"]!.GetValue<string>())) { descendants.Add(child); changed = true; } } }
                    var ids = descendants.ToDictionary(i => i["_id"]!.GetValue<string>(), i => ContentCompiler.StableId($"loot-child:{rule.Id}:{i["_id"]!.GetValue<string>()}"));
                    foreach (var item in descendants) { var copy = item.DeepClone().AsObject(); var prior = item["_id"]!.GetValue<string>(); copy["_id"] = ids[prior]; if (prior == rootId) { copy["_tpl"] = destinations.GetValueOrDefault(rule.Id, rule.Id); copy["composedKey"] = key; } if (copy["parentId"] is JsonValue parent && parent.TryGetValue<string>(out var parentId) && ids.TryGetValue(parentId, out var mapped)) copy["parentId"] = mapped; items.Add(copy); }
                    var entry = original.DeepClone().AsObject(); entry["composedKey"]!["key"] = key; entry["relativeProbability"] = authoredWeight; distribution.Add(entry);
                }
            }
        }
        return ContentCompiler.Decode<LooseLoot>(node);
    }

    static Dictionary<MongoId, StaticLootDetails> ApplyStatic(Dictionary<MongoId, StaticLootDetails> source, List<ItemDefinition> rules, string mapId, IReadOnlyDictionary<string,string> destinations)
    {
        var node = ContentCompiler.Node(source).AsObject();
        foreach (var pair in node.ToList())
        {
            var distribution = pair.Value?["itemDistribution"] as JsonArray; if (distribution == null) continue;
            var poolRules = rules.Where(r => r.LootDistribution!.ContainerLoot && Pool(r, pair.Key)).ToList(); if (poolRules.Count == 0) continue;
            foreach (var group in poolRules.Where(r => r.LootDistribution!.Mode == "source").GroupBy(r => r.CloneFrom))
            {
                var originals = distribution.OfType<JsonObject>().Where(d => d["tpl"]?.GetValue<string>() == group.Key).ToList(); if (originals.Count == 0) continue;
                var total = group.Sum(Share); if (total > 1.000001) throw new InvalidDataException("Combined source container shares exceed 100%.");
                foreach (var original in originals) { var old = original["relativeProbability"]?.GetValue<double>() ?? 0; original["relativeProbability"] = old * (1d-total); foreach (var rule in group) { var add=original.DeepClone().AsObject();add["tpl"]=destinations.GetValueOrDefault(rule.Id,rule.Id);add["relativeProbability"]=old*Share(rule);distribution.Add(add); } }
            }
            foreach (var rule in poolRules.Where(r => r.LootDistribution!.Mode == "independent"))
            {
                var weight = Weight(rule, mapId, pair.Key); if (weight <= 0) continue;
                if (rule.LootDistribution!.PoolMode == "source" && !distribution.OfType<JsonObject>().Any(d => d["tpl"]?.GetValue<string>() == rule.CloneFrom && (d["relativeProbability"]?.GetValue<double>() ?? 0) > 0)) continue;
                var target = destinations.GetValueOrDefault(rule.Id, rule.Id);
                if (distribution.OfType<JsonObject>().Any(d => d["tpl"]?.GetValue<string>() == target)) continue;
                distribution.Add(new JsonObject { ["tpl"] = target, ["relativeProbability"] = weight });
            }
            var whole = poolRules.Where(r => r.LootDistribution!.Mode == "containers").ToList(); var all = whole.Sum(Share); if (all > 1.000001) throw new InvalidDataException("Combined container shares exceed 100%.");
            if (whole.Count > 0) { var weight=distribution.OfType<JsonObject>().Sum(d=>d["relativeProbability"]?.GetValue<double>()??0); foreach(var d in distribution.OfType<JsonObject>().ToList())d["relativeProbability"]=(d["relativeProbability"]?.GetValue<double>()??0)*(1d-all); foreach(var rule in whole){var add=new JsonObject{{"tpl",destinations.GetValueOrDefault(rule.Id,rule.Id)},{"relativeProbability",weight*Share(rule)}};distribution.Add(add);} }
        }
        return ContentCompiler.Decode<Dictionary<MongoId, StaticLootDetails>>(node);
    }
}
