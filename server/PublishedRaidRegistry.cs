using System.Text.Json;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// Published packs are discovered independently of editor drafts. Discovery does not
// mutate location templates or activate a pack.
public static class PublishedRaidRegistry
{
    public sealed record Entry(string Id, string MapId, string Name, string Revision, int Loot, int Bots, int Zones, int Doors);
    public sealed record Diagnostic(string File, string Error);
    public sealed record Snapshot(IReadOnlyList<Entry> Packs, IReadOnlyList<Diagnostic> Errors);
    public sealed record RefreshDelta(int Added, int Updated, int Removed, IReadOnlyList<string> MapChanges,
        IReadOnlyList<Diagnostic> NewErrors, bool ErrorsChanged)
    {
        public bool HasChanges => Added != 0 || Updated != 0 || Removed != 0 || ErrorsChanged;
    }
    static readonly Regex PackId = new("^(?:[a-fA-F0-9]{32}|[a-fA-F0-9-]{36})$", RegexOptions.Compiled);
    static readonly Regex ItemId = new("^[a-fA-F0-9]{24}$", RegexOptions.Compiled);
    static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };
    static double Number(JsonElement value, string label, double min, double max)
    {
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetDouble(out var number) ||
            !double.IsFinite(number) || number < min || number > max)
            throw new InvalidDataException($"Invalid {label}.");
        return number;
    }

    // The in-game pack selector reads this file; it is rebuilt at startup and whenever a published pack changes.
    public static void WriteRegistry(string modDirectory, Snapshot snapshot)
    {
        var file = Path.Combine(modDirectory, "raid-registry.json");
        var temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(new { schemaVersion = 1, loadedAt = DateTimeOffset.UtcNow,
            packs = snapshot.Packs, errors = snapshot.Errors }, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true }));
        File.Move(temporary, file, true);
    }

    // Editor saves publish into content/raid-published while the server runs. Rebuilds the selector
    // registry, debounced so one save (temp file + rename) triggers one refresh.
    public static IReadOnlyList<string> SupportedMaps(LocationTable locations) => locations.GetDictionary().Values
        .Where(location => !string.IsNullOrWhiteSpace(location?.Base?.Id))
        .Select(location => location!.Base!.Id!)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .OrderBy(id => id, StringComparer.OrdinalIgnoreCase).ToArray();

    public static RefreshDelta Compare(Snapshot previous, Snapshot current)
    {
        var before = previous.Packs.ToDictionary(pack => pack.Id, StringComparer.OrdinalIgnoreCase);
        var after = current.Packs.ToDictionary(pack => pack.Id, StringComparer.OrdinalIgnoreCase);
        var added = after.Keys.Count(id => !before.ContainsKey(id));
        var removed = before.Keys.Count(id => !after.ContainsKey(id));
        var updated = after.Values.Count(pack => before.TryGetValue(pack.Id, out var old) && old != pack);
        var oldCounts = previous.Packs.GroupBy(pack => pack.MapId, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.OrdinalIgnoreCase);
        var newCounts = current.Packs.GroupBy(pack => pack.MapId, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.OrdinalIgnoreCase);
        var mapChanges = oldCounts.Keys.Concat(newCounts.Keys).Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(id => id, StringComparer.OrdinalIgnoreCase)
            .Where(id => oldCounts.GetValueOrDefault(id) != newCounts.GetValueOrDefault(id))
            .Select(id => $"{id}: {oldCounts.GetValueOrDefault(id)} -> {newCounts.GetValueOrDefault(id)} packs").ToArray();
        var oldErrors = previous.Errors.ToHashSet();
        var newErrors = current.Errors.Where(error => !oldErrors.Contains(error)).ToArray();
        var errorsChanged = newErrors.Length > 0 || previous.Errors.Except(current.Errors).Any();
        return new RefreshDelta(added, updated, removed, mapChanges, newErrors, errorsChanged);
    }

    public static IDisposable Watch(string modDirectory, Func<Snapshot> discover, Action<string> log, int debounceMs = 750,
        Snapshot? initial = null, Action<string>? reportError = null)
    {
        var root = Path.Combine(modDirectory, "content", "raid-published");
        Directory.CreateDirectory(root);
        var previous = initial ?? new Snapshot([], []);
        var gate = new object();
        var timer = new Timer(_ =>
        {
            lock (gate)
            {
                try
                {
                    var snapshot = discover();
                    var delta = Compare(previous, snapshot);
                    if (!delta.HasChanges) return;
                    WriteRegistry(modDirectory, snapshot);
                    previous = snapshot;
                    log("Raid pack registry refreshed.");
                    foreach (var change in delta.MapChanges) log(change);
                    log($"Added: {delta.Added} | Updated: {delta.Updated} | Removed: {delta.Removed}");
                    foreach (var error in delta.NewErrors)
                        (reportError ?? log)($"Raid pack rejected: {error.File}: {error.Error}");
                }
                catch (Exception error) { (reportError ?? log)("Raid pack registry refresh failed: " + error.Message); }
            }
        }, null, Timeout.Infinite, Timeout.Infinite);
        var watcher = new FileSystemWatcher(root, "*.json") { IncludeSubdirectories = true,
            NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.DirectoryName };
        void Changed(object? sender, FileSystemEventArgs e) => timer.Change(debounceMs, Timeout.Infinite);
        watcher.Created += Changed; watcher.Changed += Changed; watcher.Deleted += Changed; watcher.Renamed += Changed;
        watcher.EnableRaisingEvents = true;
        return new Watcher(watcher, timer);
    }

    sealed class Watcher(FileSystemWatcher watcher, Timer timer) : IDisposable
    {
        public void Dispose() { watcher.Dispose(); timer.Dispose(); }
    }

    public static Snapshot Discover(string modDirectory, LocationTable locations, TemplateTable templates, BotTable bots, GenerationDocument generations)
    {
        var root = Path.Combine(modDirectory, "content", "raid-published");
        var valid = new List<Entry>();
        var errors = new List<Diagnostic>();
        if (!Directory.Exists(root)) return new Snapshot(valid, errors);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var maps = SupportedMaps(locations).Select(id => id.Replace("_", "", StringComparison.Ordinal).ToLowerInvariant()).ToHashSet();
        foreach (var file in Directory.EnumerateFiles(root, "*.json", SearchOption.AllDirectories).OrderBy(p => p))
        {
            var packName = "";
            var packId = "";
            try
            {
                using var json = JsonDocument.Parse(File.ReadAllText(file));
                var record = json.RootElement;
                if (record.GetProperty("schemaVersion").GetInt32() != 1) throw new InvalidDataException("Unsupported published schema.");
                var revision = record.GetProperty("revision").GetString() ?? "";
                if (!Regex.IsMatch(revision, "^[a-f0-9]{64}$")) throw new InvalidDataException("Missing pack revision.");
                var pack = record.GetProperty("pack");
                if (pack.GetProperty("schemaVersion").GetInt32() != 1) throw new InvalidDataException("Unsupported pack schema.");
                var id = pack.GetProperty("id").GetString() ?? "";
                var mapId = pack.GetProperty("mapId").GetString() ?? "";
                var name = pack.GetProperty("name").GetString() ?? "";
                packId = id; packName = name;
                if (!PackId.IsMatch(id) || !string.Equals(Path.GetFileNameWithoutExtension(file), id, StringComparison.OrdinalIgnoreCase) ||
                    !string.Equals(Directory.GetParent(file)?.Name, mapId, StringComparison.OrdinalIgnoreCase) ||
                    !Regex.IsMatch(mapId, "^[a-z0-9_]{2,40}$") || !maps.Contains(mapId.Replace("_", "", StringComparison.Ordinal).ToLowerInvariant()) ||
                    string.IsNullOrWhiteSpace(name) || name.Length > 100) throw new InvalidDataException("Invalid pack identity or map.");
                if (seen.Contains(id)) throw new InvalidDataException($"Duplicate pack identifier {id}.");
                var points = pack.GetProperty("points");
                if (points.ValueKind != JsonValueKind.Array || points.GetArrayLength() > 1000) throw new InvalidDataException("Invalid point list.");
                var pointIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var zoneIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var botZones = new List<string>();
                var groupedLoot = new List<(string GroupId, bool Enabled, double Weight)>();
                var loot = 0; var bot = 0; var zone = 0;
                foreach (var point in points.EnumerateArray())
                {
                    var pointId = point.GetProperty("id").GetString() ?? "";
                    var kind = point.GetProperty("kind").GetString() ?? "";
                    if (!PackId.IsMatch(pointId) || !pointIds.Add(pointId)) throw new InvalidDataException("Duplicate or invalid placement ID.");
                    foreach (var key in new[] { "position", "rotation", "scale" })
                    {
                        var vector = point.GetProperty(key);
                        if (vector.ValueKind != JsonValueKind.Array || vector.GetArrayLength() != 3 ||
                            vector.EnumerateArray().Any(n => n.ValueKind != JsonValueKind.Number || !double.IsFinite(n.GetDouble()) || Math.Abs(n.GetDouble()) >= 10000))
                            throw new InvalidDataException($"Invalid {key} at placement {pointId}.");
                    }
                    if (!point.TryGetProperty("enabled", out var enabled) || enabled.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                        throw new InvalidDataException($"Invalid enabled state at {pointId}.");
                    Number(point.GetProperty("probability"), $"probability at {pointId}", 0, 100);
                    if (kind != "loot" && point.TryGetProperty("weaponBuild", out _))
                        throw new InvalidDataException($"Placement {pointId} is not a weapon spawn.");
                    if (kind == "loot")
                    {
                        loot++;
                        var minQuantity = Number(point.GetProperty("minQuantity"), $"minimum quantity at {pointId}", 1, 10000);
                        var maxQuantity = Number(point.GetProperty("maxQuantity"), $"maximum quantity at {pointId}", minQuantity, 10000);
                        if (minQuantity % 1 != 0 || maxQuantity % 1 != 0) throw new InvalidDataException($"Invalid quantity at {pointId}.");
                        RaidWeaponSpawns.Validate(point, templates);
                        if (point.TryGetProperty("placementGroupId", out var groupLink) && !string.IsNullOrEmpty(groupLink.GetString()))
                        {
                            var weight = point.TryGetProperty("placementWeight", out var placementWeight)
                                ? Number(placementWeight, $"placement weight at {pointId}", 0, 1000000) : 1;
                            groupedLoot.Add((groupLink.GetString()!, enabled.GetBoolean(), weight));
                        }
                        if (point.TryGetProperty("itemPool", out var pool))
                        {
                            if (pool.ValueKind != JsonValueKind.Array || pool.GetArrayLength() is < 1 or > 100)
                                throw new InvalidDataException($"Invalid item pool at {pointId}.");
                            var eligible = 0;
                            foreach (var item in pool.EnumerateArray())
                            {
                                var itemWeight = Number(item.GetProperty("weight"), $"item weight at {pointId}", 0, 1000000);
                                if (item.GetProperty("enabled").GetBoolean() && itemWeight > 0) eligible++;
                            }
                            if (eligible == 0) throw new InvalidDataException($"Item pool at {pointId} has no eligible items.");
                        }
                        if (!enabled.GetBoolean()) continue;
                        var sources = new List<string>();
                        if (point.TryGetProperty("itemPool", out pool))
                        { foreach (var item in pool.EnumerateArray()) if (item.GetProperty("enabled").GetBoolean() && item.GetProperty("weight").GetDouble() > 0) sources.Add(item.GetProperty("sourceId").GetString() ?? ""); }
                        else sources.Add(point.GetProperty("sourceId").GetString() ?? "");
                        foreach (var source in sources) if (!ItemId.IsMatch(source) || !templates.Items.ContainsKey(new(source)))
                            throw new InvalidDataException($"Unavailable item {source} at {pointId}.");
                    }
                    else if (kind == "bot")
                    {
                        if (!enabled.GetBoolean()) continue;
                        bot++;
                        var source = point.GetProperty("sourceId").GetString() ?? "";
                        if (!bots.Types.ContainsKey(source.ToLowerInvariant()) && !generations.Bots.Any(b => b.Id == source && string.IsNullOrEmpty(b.LeaderId)))
                            throw new InvalidDataException($"Unavailable NPC {source} at {pointId}.");
                        if (point.TryGetProperty("zoneId", out var link) && !string.IsNullOrEmpty(link.GetString())) botZones.Add(link.GetString()!);
                    }
                    else if (kind == "zone") { if (enabled.GetBoolean()) zone++; zoneIds.Add(pointId); }
                    else throw new InvalidDataException($"Unknown placement type {kind}.");
                }
                var groupIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (pack.TryGetProperty("groups", out var groups))
                {
                    if (groups.ValueKind != JsonValueKind.Array || groups.GetArrayLength() > 200)
                        throw new InvalidDataException("Invalid weighted placement groups.");
                    foreach (var group in groups.EnumerateArray())
                    {
                        var groupId = group.GetProperty("id").GetString() ?? "";
                        if (!PackId.IsMatch(groupId) || !groupIds.Add(groupId) || group.GetProperty("mapId").GetString() != mapId ||
                            group.GetProperty("type").GetString() != "placement") throw new InvalidDataException("Invalid weighted placement group.");
                        Number(group.GetProperty("probability"), $"group probability at {groupId}", 0, 100);
                        if (!groupedLoot.Any(member => member.GroupId == groupId && member.Enabled && member.Weight > 0))
                            throw new InvalidDataException($"Weighted group {groupId} has no eligible placements.");
                    }
                }
                if (groupedLoot.Any(member => !groupIds.Contains(member.GroupId)))
                    throw new InvalidDataException("Loot placement refers to a missing weighted group.");
                if (botZones.Any(id => !zoneIds.Contains(id))) throw new InvalidDataException("A bot refers to a missing activity zone.");
                if (bot > 0 || zone > 0) throw new InvalidDataException("Bot placements and activity zones are not yet supported by the runtime deployment path.");
                var doors = RaidWorldOverrides.Doors(pack, templates).Count;
                seen.Add(id);
                valid.Add(new Entry(id, mapId, name, revision, loot, bot, zone, doors));
            }
            catch (Exception error) { errors.Add(new Diagnostic(Path.GetRelativePath(root, file),
                $"name={JsonSerializer.Serialize(packName)} id={JsonSerializer.Serialize(packId)}: {error.Message}")); }
        }
        return new Snapshot(valid, errors);
    }
}
