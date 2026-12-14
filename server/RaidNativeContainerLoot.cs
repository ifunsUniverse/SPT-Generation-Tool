using System.Text.Json.Nodes;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// Runs on the raid-specific generated LocationBase, after SPT has filled native
// containers. Never changes static loot distributions or shared item templates.
public static class RaidNativeContainerLoot
{
    static int Number(JsonNode? node, int fallback = 0) => node == null ? fallback : (int)node.GetValue<double>();
    static JsonNode? FirstGrid(JsonNode props) => (props["Grids"] as JsonArray)?.FirstOrDefault();
    static int[] Size(InventoryContentCompiler compiler, string id, bool rotated = false)
    {
        var props = compiler.RuntimeProps(id);
        return rotated ? [Number(props["Height"], 1), Number(props["Width"], 1)] :
            [Number(props["Width"], 1), Number(props["Height"], 1)];
    }
    static bool Place(bool[,] cells, int width, int height, out int x, out int y, out bool rotated)
    {
        for (var turn = 0; turn < 2; turn++)
        {
            var w = turn == 0 ? width : height; var h = turn == 0 ? height : width;
            for (var row = 0; row <= cells.GetLength(0) - h; row++)
                for (var col = 0; col <= cells.GetLength(1) - w; col++)
                {
                    var fits = true;
                    for (var dy = 0; dy < h && fits; dy++) for (var dx = 0; dx < w; dx++) if (cells[row + dy, col + dx]) { fits = false; break; }
                    if (!fits) continue;
                    for (var dy = 0; dy < h; dy++) for (var dx = 0; dx < w; dx++) cells[row + dy, col + dx] = true;
                    x = col; y = row; rotated = turn == 1; return true;
                }
        }
        x = y = 0; rotated = false; return false;
    }
    static void Fill(bool[,] cells, int x, int y, int width, int height)
    {
        if (x < 0 || y < 0 || x + width > cells.GetLength(1) || y + height > cells.GetLength(0))
            throw new InvalidDataException("Native container item lies outside its grid.");
        for (var row = y; row < y + height; row++) for (var col = x; col < x + width; col++)
        {
            if (cells[row, col]) throw new InvalidDataException("Native container items overlap.");
            cells[row, col] = true;
        }
    }
    static RaidWorldOverrides.ContainerItem? Pick(RaidWorldOverrides.ContainerItem[] pool, Random random)
    {
        var total = pool.Where(item => item.Enabled && item.Weight > 0).Sum(item => item.Weight);
        if (total <= 0) return null;
        var roll = random.NextDouble() * total;
        foreach (var item in pool.Where(item => item.Enabled && item.Weight > 0)) { roll -= item.Weight; if (roll < 0) return item; }
        return pool.Last(item => item.Enabled && item.Weight > 0);
    }
    public static (int updated, string[] errors) Apply(LocationBase location, IReadOnlyList<RaidWorldOverrides.Container> settings,
        TemplateTable templates, GlobalTable globals, GenerationDocument generations, Random random)
    {
        if (settings.Count == 0) return (0, []);
        var compiler = new InventoryContentCompiler(templates, generations.Items);
        var entries = (location.Loot ?? []).ToArray();
        var errors = new List<string>(); var updated = 0;
        foreach (var setting in settings.Where(value => value.Mode != "vanilla"))
        {
            var matching = entries.Select((entry, index) => (entry, index))
                .Where(pair => pair.entry?.Id == setting.InteractiveId && pair.entry.IsContainer == true).ToArray();
            if (matching.Length != 1) { errors.Add($"{setting.Alias}: native container ID matched {matching.Length} generated instances."); continue; }
            try
            {
                var (entry, index) = matching[0];
                var native = entry;
                var nativeItems = native.Items?.ToArray() ?? [];
                var root = nativeItems.FirstOrDefault(item => item.Id.ToString() == native.Root) ??
                    throw new InvalidDataException("Container root item is absent.");
                var grid = FirstGrid(compiler.RuntimeProps(root.Template.ToString())) ??
                    throw new InvalidDataException("Container has no storage grid.");
                var width = Number(grid["_props"]?["cellsH"]); var height = Number(grid["_props"]?["cellsV"]);
                if (width is < 1 or > 100 || height is < 1 or > 100) throw new InvalidDataException("Invalid native grid dimensions.");
                var cells = new bool[height, width];
                var output = setting.Mode == "custom" ? new List<SptLootItem> { root } : nativeItems.ToList();
                if (setting.Mode == "hybrid") foreach (var child in nativeItems.Where(item => item.ParentId == root.Id.ToString()))
                {
                    var position = ContentCompiler.Node(child.Location);
                    var x = Number(position?["x"]); var y = Number(position?["y"]);
                    var rotated = position?["r"]?.ToString() is "Vertical" or "1";
                    var size = Size(compiler, child.Template.ToString(), rotated);
                    Fill(cells, x, y, size[0], size[1]);
                }
                if (random.NextDouble() * 100 < setting.ActivationChance)
                {
                    var rolls = random.Next(setting.MinSelections, setting.MaxSelections + 1);
                    for (var roll = 0; roll < rolls; roll++)
                    {
                        var selected = Pick(setting.Items, random); if (selected == null) break;
                        if (!compiler.RuntimeAccepts(grid, selected.SourceId)) continue;
                        var itemProps = compiler.RuntimeProps(selected.SourceId);
                        var stackMax = Math.Max(1, Number(itemProps["StackMaxSize"], 1));
                        var quantity = random.Next(selected.MinQuantity, selected.MaxQuantity + 1);
                        while (quantity > 0)
                        {
                            var size = Size(compiler, selected.SourceId);
                            if (!Place(cells, size[0], size[1], out var x, out var y, out var rotated)) break;
                            var count = Math.Min(quantity, stackMax); quantity -= count;
                            var placement = new RaidPlacement { Id = Guid.NewGuid().ToString("N"), Kind = "loot",
                                SourceId = selected.SourceId, Chance = 100, X = 0, Y = 0, Z = 0, UseGravity = false };
                            var assembly = RaidPlacements.BuildLoot(placement, globals).Template?.Items?.ToArray() ?? [];
                            var itemRoot = assembly.FirstOrDefault(item => item.ParentId == null) ??
                                throw new InvalidDataException($"Item {selected.SourceId} did not produce a root.");
                            itemRoot.ParentId = root.Id.ToString(); itemRoot.SlotId = "main";
                            itemRoot.Location = new ItemLocation { X = x, Y = y,
                                R = rotated ? ItemRotation.Vertical : ItemRotation.Horizontal };
                            if (count > 1) { itemRoot.Upd ??= new Upd(); itemRoot.Upd.StackObjectsCount = count; }
                            output.AddRange(assembly);
                        }
                    }
                }
                entries[index] = entry with { Items = output };
                updated++;
            }
            catch (Exception error) { errors.Add($"{setting.Alias}: {error.Message}"); }
        }
        location.Loot = entries;
        return (updated, errors.ToArray());
    }
}
