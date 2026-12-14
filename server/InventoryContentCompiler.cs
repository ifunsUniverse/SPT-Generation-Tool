using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

public class InventoryContentCompiler(TemplateTable templates, IReadOnlyList<ItemDefinition>? custom = null)
{
    public static readonly string[] Slots = ["TacticalVest", "Backpack", "SecuredContainer", "Pockets"];
    readonly Dictionary<string, JsonNode> props = [];
    readonly Dictionary<string, ItemDefinition> clones = (custom ?? []).ToDictionary(i => i.Id);
    static void Require(bool condition, string message) { if (!condition) throw new InvalidDataException(message); }
    static string Text(JsonNode? n) => n?.GetValue<string>() ?? "";
    static IEnumerable<JsonNode> Array(JsonNode? n) => n is JsonArray a ? a.Where(v => v != null).Select(v => v!) : [];
    string Source(string id) => clones.TryGetValue(id, out var clone) ? clone.CloneFrom : id;
    JsonNode Props(string id) {
        if (props.TryGetValue(id, out var value)) return value;
        Require(Regex.IsMatch(id ?? "", "^[a-f0-9]{24}$") && templates.Items.ContainsKey(new(Source(id!))), "Unknown inventory item.");
        var p = ContentCompiler.Node(templates.Items[Source(id!)].Properties!);
        if (clones.TryGetValue(id!, out var clone)) foreach (var (key, change) in clone.Overrides) p[key] = JsonNode.Parse(change.GetRawText());
        if(clones.TryGetValue(id!,out var sized))ContentCompiler.ApplyGridSizes(p,sized);
        return props[id!] = p;
    }
    bool Inherits(string id, string target) {
        var seen = new HashSet<string>();
        while (!string.IsNullOrEmpty(id) && seen.Add(id)) { if (id == target) return true; if (clones.TryGetValue(id, out var clone)) { id = clone.CloneFrom; continue; } if (!templates.Items.TryGetValue(new(id), out var t)) return false; id = t.Parent.ToString(); }
        return false;
    }
    bool Accepts(JsonNode grid, string id) {
        var filters = Array(grid["_props"]?["filters"]).ToList();
        return filters.Count == 0 || filters.Any(f => Array(f["Filter"]).Any(n => Inherits(id, Text(n))) && !Array(f["ExcludedFilter"]).Any(n => Inherits(id, Text(n))));
    }
    internal JsonNode RuntimeProps(string id) => Props(id);
    internal bool RuntimeAccepts(JsonNode grid, string id) => Accepts(grid, id);
    int Number(JsonNode? n, int fallback = 1) => (int)(n?.GetValue<double>() ?? fallback);
    IEnumerable<JsonNode> Grids(string id)=>Array(Props(id)["Grids"]).Concat(Array(Props(id)["Slots"]).Where(s=>Regex.IsMatch(Text(s["_name"]),"^SpecialSlot\\d+$")));
    public bool EquipmentAccepts(string slot,string id){var destination=Array(Props("55d7217a4bdc2d86028b456d")["Slots"]).FirstOrDefault(s=>Text(s["_name"])==slot);return destination!=null&&Accepts(destination,id);}
    public void Validate(string slot, InventoryContentDefinition content) {
        Require(Slots.Contains(slot) && content != null && content.Items != null && content.Items.Count <= 500, "Invalid container contents.");
        var p = Props(content!.ContainerId); var grids = Grids(content.ContainerId).ToDictionary(g => Text(g["_name"]));
        Require(grids.Count > 0, "This item has no storage grid.");
        var destination = Array(Props("55d7217a4bdc2d86028b456d")["Slots"]).FirstOrDefault(s => Text(s["_name"]) == slot);
        Require(destination != null && Accepts(destination, content.ContainerId), "Container does not fit the equipment slot.");
        var ids = new HashSet<string>(); var occupied = new HashSet<string>();
        foreach (var entry in content.Items!) {
            Require(entry != null && Regex.IsMatch(entry.Id ?? "", "^[a-f0-9]{24}$") && ids.Add(entry.Id!), "Inventory entry IDs must be unique.");
            Require(Regex.IsMatch(entry!.Tpl ?? "", "^[a-f0-9]{24}$") && templates.Items.ContainsKey(new(Source(entry.Tpl!))) && (clones.ContainsKey(entry.Tpl!) || templates.Handbook.Items.Any(i => i.Id.ToString() == entry.Tpl)), "Choose a playable inventory item.");
            var item = templates.Items[Source(entry.Tpl!)]; var itemProps = Props(entry.Tpl!);
            Require(item.Type == "Item" && item.Properties?.QuestItem != true && itemProps["Unlootable"]?.GetValue<bool>() != true, "Invalid inventory item.");
            Require(grids.TryGetValue(entry.Grid, out var grid) && Accepts(grid, entry.Tpl!), "Item is rejected by the container filter.");
            int width = Number(itemProps[entry.Rotated ? "Height" : "Width"]), height = Number(itemProps[entry.Rotated ? "Width" : "Height"]);
            if(Regex.IsMatch(entry.Grid,"^SpecialSlot\\d+$")){width=1;height=1;}
            Require(entry.Count > 0 && entry.Count <= Number(itemProps["StackMaxSize"]), "Invalid inventory stack size.");
            Require(entry.X >= 0 && entry.Y >= 0 && entry.X + width <= Number(grid!["_props"]?["cellsH"]) && entry.Y + height <= Number(grid["_props"]?["cellsV"]), "Item does not fit in the container grid.");
            for (var y = entry.Y; y < entry.Y + height; y++) for (var x = entry.X; x < entry.X + width; x++) Require(occupied.Add($"{entry.Grid}:{x}:{y}"), "Inventory items overlap.");
        }
    }
    public Item CreateItem(string tpl, string id, string parent, string slot) {
        var p = Props(tpl); var upd = new JsonObject { ["StackObjectsCount"] = 1, ["SpawnedInSession"] = true };
        if (p["MaxDurability"] != null) upd["Repairable"] = new JsonObject { ["Durability"] = p["MaxDurability"]!.DeepClone(), ["MaxDurability"] = p["MaxDurability"]!.DeepClone() };
        if (p["MaxHpResource"] != null) upd["MedKit"] = new JsonObject { ["HpResource"] = p["MaxHpResource"]!.DeepClone() };
        if (p["MaxResource"] != null && p["foodUseTime"] != null) upd["FoodDrink"] = new JsonObject { ["HpPercent"] = p["MaxResource"]!.DeepClone() };
        else if (p["MaxResource"] != null) upd["Resource"] = new JsonObject { ["Value"] = p["MaxResource"]!.DeepClone(), ["UnitsConsumed"] = 0 };
        if (p["MaxRepairResource"] != null) upd["RepairKit"] = new JsonObject { ["Resource"] = p["MaxRepairResource"]!.DeepClone() };
        if (p["MaximumNumberOfUsage"] != null) upd["Key"] = new JsonObject { ["NumberOfUsages"] = 0 };
        if (p["Foldable"]?.GetValue<bool>() == true) upd["Foldable"] = new JsonObject { ["Folded"] = false };
        return new() { Id = new(id), Template = new(tpl), ParentId = parent, SlotId = slot, Upd = ContentCompiler.Decode<Upd>(upd) };
    }
    public void Apply(BotBase bot, Dictionary<string, InventoryContentDefinition> contents) {
        if (contents.Count == 0) return;
        var inventory = bot.Inventory ?? throw new InvalidDataException("Bot inventory is missing."); inventory.Items ??= [];
        var equipment = inventory.Equipment?.ToString() ?? throw new InvalidDataException("Bot equipment root is missing.");
        foreach (var (slot, content) in contents) {
            Validate(slot, content); var seed = Guid.NewGuid().ToString("N");
            var root = inventory.Items.FirstOrDefault(i => i.ParentId == equipment && i.SlotId == slot);
            if (root != null && root.Template.ToString() != content.ContainerId) { BotPresetPatch.RemoveEquipmentSlots(bot, [slot]); root = null; }
            if (root == null) { root = CreateItem(content.ContainerId, ContentCompiler.StableId(seed + ":root"), equipment, slot); inventory.Items.Add(root); }
            var grids = Grids(content.ContainerId).Select(g => Text(g["_name"])).ToHashSet();
            var remove = inventory.Items.Where(i => i.ParentId == root.Id.ToString() && grids.Contains(i.SlotId ?? "")).Select(i => i.Id.ToString()).ToHashSet();
            bool expanded; do { expanded = false; foreach (var i in inventory.Items) if (i.ParentId != null && remove.Contains(i.ParentId) && remove.Add(i.Id.ToString())) expanded = true; } while (expanded);
            inventory.Items.RemoveAll(i => remove.Contains(i.Id.ToString()));
            foreach (var entry in content.Items) {
                var item = CreateItem(entry.Tpl, ContentCompiler.StableId(seed + ":" + entry.Id), root.Id.ToString(), entry.Grid);
                if(!Regex.IsMatch(entry.Grid,"^SpecialSlot\\d+$"))item.Location = new JsonObject { ["x"] = entry.X, ["y"] = entry.Y, ["r"] = entry.Rotated ? 1 : 0, ["isSearched"] = true };
                item.Upd!.StackObjectsCount = entry.Count; inventory.Items.Add(item);
            }
        }
    }
}
