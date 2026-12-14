using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// Authored graphs are validated before registration and installed after vanilla bot generation.
// This preserves exact parts instead of letting the random attachment generator substitute them.
public class WeaponBuildCompiler(TemplateTable templates)
{
    readonly Dictionary<string, JsonNode> properties = [];
    public static readonly string[] Destinations = ["FirstPrimaryWeapon", "SecondPrimaryWeapon", "Holster"];
    public record Node(string Path, string Tpl, string? Parent = null, string? Slot = null);
    JsonNode Props(string id) {
        if (properties.TryGetValue(id, out var cached)) return cached;
        Require(Regex.IsMatch(id ?? "", "^[a-f0-9]{24}$") && templates.Items.ContainsKey(new(id!)), "Unknown weapon item.");
        return properties[id!] = ContentCompiler.Node(templates.Items[new(id!)].Properties!);
    }
    static void Require(bool value, string message) { if (!value) throw new InvalidDataException(message); }
    static string Text(JsonNode? n) => n?.GetValue<string>() ?? "";
    static IEnumerable<JsonNode> Array(JsonNode? n) => n is JsonArray a ? a.Where(v => v != null).Select(v => v!) : [];
    bool Playable(string id) => Regex.IsMatch(id ?? "", "^[a-f0-9]{24}$") && templates.Items.TryGetValue(new(id!), out var item) && item.Type == "Item" && item.Properties?.QuestItem != true && Props(id!)["Unlootable"]?.GetValue<bool>() != true && templates.Handbook.Items.Any(i => i.Id.ToString() == id);
    bool AmmoItem(string id) => Regex.IsMatch(id ?? "", "^[a-f0-9]{24}$") && templates.Items.TryGetValue(new(id!), out var item) && item.Type == "Item" && item.Properties?.QuestItem != true && Props(id!)["Unlootable"]?.GetValue<bool>() != true && !string.IsNullOrEmpty(Text(Props(id!)["ammoType"]));
    bool Inherits(string id, string target) {
        var seen = new HashSet<string>();
        while (!string.IsNullOrEmpty(id) && seen.Add(id)) { if (id == target) return true; if (!templates.Items.TryGetValue(new(id), out var item)) return false; id = item.Parent.ToString(); }
        return false;
    }
    bool Accepts(JsonNode? slot, string id) => Array(slot?["_props"]?["filters"]).Any(f => Array(f["Filter"]).Any(t => Inherits(id, Text(t))) && !Array(f["ExcludedFilter"]).Any(t => Inherits(id, Text(t))));
    bool Conflicts(string a, string b) => Array(Props(a)["ConflictingItems"]).Any(t => Inherits(b, Text(t))) || Array(Props(b)["ConflictingItems"]).Any(t => Inherits(a, Text(t)));
    public List<Node> Nodes(WeaponBuildDefinition build) {
        Require(build != null && build.Parts != null && build.Parts.Count <= 100, "Invalid weapon attachment list.");
        var result = new List<Node> { new("root", build!.BaseId) };
        foreach (var p in build.Parts!) {
            Require(p != null && p.Parent != null && p.Slot != null && p.Parent.Length <= 700 && Regex.IsMatch(p.Parent, "^root(?:/[A-Za-z0-9_]+){0,12}$") && Regex.IsMatch(p.Slot, "^[A-Za-z0-9_]+$"), "Invalid weapon attachment path.");
            result.Add(new(p!.Parent + "/" + p.Slot, p.Tpl, p.Parent, p.Slot));
        }
        return result;
    }
    bool MainWeaponNode(Node n, List<Node> all) => n.Path == "root" || string.IsNullOrEmpty(Text(Props(n.Tpl)["weapClass"])) && !all.Any(other => other.Path != "root" && !string.IsNullOrEmpty(Text(Props(other.Tpl)["weapClass"])) && n.Path.StartsWith(other.Path + "/", StringComparison.Ordinal));
    static bool AmmoSlot(JsonNode slot) => Regex.IsMatch(Text(slot["_name"]), "^(camora_|patron_in_weapon)");
    IEnumerable<JsonNode> AmmoSlots(string tpl) => Array(Props(tpl)["Chambers"]).Concat(Array(Props(tpl)["Cartridges"])).Concat(Array(Props(tpl)["Slots"]).Where(AmmoSlot));
    public void Validate(WeaponBuildDefinition build, string destination) {
        Require(build != null && Destinations.Contains(destination), "Choose one of the three weapon slots.");
        Require(Playable(build!.BaseId) && !string.IsNullOrEmpty(Text(Props(build.BaseId)["weapClass"])), "Choose a playable weapon base.");
        var inventory = Props("55d7217a4bdc2d86028b456d");
        Require(Accepts(Array(inventory["Slots"]).FirstOrDefault(s => Text(s["_name"]) == destination), build.BaseId), "Weapon is incompatible with the destination slot.");
        var all = Nodes(build); var byPath = new Dictionary<string, Node> { ["root"] = all[0] };
        foreach (var n in all.Skip(1).OrderBy(n => n.Path.Count(c => c == '/'))) {
            Require(!byPath.ContainsKey(n.Path) && byPath.ContainsKey(n.Parent!), "Duplicate or orphaned attachment slot.");
            var owner = byPath[n.Parent!];
            var slot = Array(Props(owner.Tpl)["Slots"]).FirstOrDefault(s => !AmmoSlot(s) && Text(s["_name"]) == n.Slot);
            Require(Playable(n.Tpl) && slot != null && Accepts(slot, n.Tpl), $"Incompatible attachment in {n.Slot}.");
            byPath[n.Path] = n;
        }
        foreach (var n in all) foreach (var slot in Array(Props(n.Tpl)["Slots"]))
            if (!AmmoSlot(slot) && slot["_required"]?.GetValue<bool>() == true) Require(byPath.ContainsKey(n.Path + "/" + Text(slot["_name"])), "Required weapon attachment is missing.");
        for (var i = 0; i < all.Count; i++) for (var j = i + 1; j < all.Count; j++) Require(!Conflicts(all[i].Tpl, all[j].Tpl), "Conflicting weapon attachments.");
        Require(AmmoItem(build.AmmoId), "Choose compatible ammunition.");
        var ammoSlots = all.Where(n => MainWeaponNode(n, all)).SelectMany(n => AmmoSlots(n.Tpl)).ToList();
        Require(ammoSlots.Count > 0 ? ammoSlots.All(s => Accepts(s, build.AmmoId)) : Text(Props(build.BaseId)["defAmmo"]) == build.AmmoId, "Ammunition does not fit the weapon or magazine.");
    }
    public List<Item> Create(WeaponBuildDefinition build, string destination, string equipmentId) {
        Validate(build, destination);
        var all = Nodes(build); var seed = Guid.NewGuid().ToString("N");
        var ids = all.ToDictionary(n => n.Path, n => ContentCompiler.StableId(seed + ":" + n.Path));
        var result = new List<Item>();
        foreach (var n in all) {
            var p = Props(n.Tpl); var upd = new JsonObject { ["StackObjectsCount"] = 1, ["SpawnedInSession"] = true };
            if (p["MaxDurability"] != null) upd["Repairable"] = new JsonObject { ["Durability"] = p["MaxDurability"]!.DeepClone(), ["MaxDurability"] = p["MaxDurability"]!.DeepClone() };
            if (p["Foldable"]?.GetValue<bool>() == true) upd["Foldable"] = new JsonObject { ["Folded"] = false };
            if (p["HasHinge"]?.GetValue<bool>() == true) upd["Togglable"] = new JsonObject { ["On"] = true };
            var fireModes = Array(p["weapFireType"]).Select(Text).ToList();
            if (fireModes.Count > 0) upd["FireMode"] = new JsonObject { ["FireMode"] = fireModes.Contains("fullauto") ? "fullauto" : fireModes[0] };
            result.Add(new() { Id = new(ids[n.Path]), Template = new(n.Tpl), ParentId = n.Parent == null ? equipmentId : ids[n.Parent], SlotId = n.Slot ?? destination, Upd = ContentCompiler.Decode<Upd>(upd) });
            foreach (var slot in AmmoSlots(n.Tpl)) {
                var ammo = Accepts(slot, build.AmmoId) ? build.AmmoId : Text(p["defAmmo"]);
                if (!AmmoItem(ammo) || !Accepts(slot, ammo)) ammo = templates.Items.Keys.Select(id => id.ToString()).FirstOrDefault(id => AmmoItem(id) && Accepts(slot, id)) ?? "";
                if (string.IsNullOrEmpty(ammo)) continue;
                var name = Text(slot["_name"]); var capacity = Math.Max(1, (int)(slot["_max_count"]?.GetValue<double>() ?? 1));
                Require(capacity is > 0 and <= 1000, "Invalid magazine capacity.");
                var stackMax = Math.Max(1, (int)(Props(ammo)["StackMaxSize"]?.GetValue<double>() ?? 1)); var index = 0;
                for (var left = capacity; left > 0; index++) {
                    var count = Math.Min(left, stackMax); left -= count;
                    result.Add(new() { Id = new(ContentCompiler.StableId(seed + ":" + n.Path + ":" + name + ":" + index)), Template = new(ammo), ParentId = ids[n.Path], SlotId = name, Location = capacity > stackMax ? index : null, Upd = new() { StackObjectsCount = count, SpawnedInSession = true } });
                }
            }
        }
        return result;
    }
    public void Apply(BotBase bot, Dictionary<string, WeaponBuildDefinition> builds) {
        if (builds.Count == 0) return;
        var inventory = bot.Inventory ?? throw new InvalidDataException("Bot inventory is missing.");
        inventory.Items ??= [];
        var equipment = inventory.Equipment?.ToString() ?? throw new InvalidDataException("Bot equipment root is missing.");
        foreach (var (slot, build) in builds) {
            var graph = Create(build, slot, equipment);
            var remove = inventory.Items.Where(i => i.ParentId == equipment && i.SlotId == slot).Select(i => i.Id.ToString()).ToHashSet();
            bool expanded; do { expanded = false; foreach (var i in inventory.Items) if (i.ParentId != null && remove.Contains(i.ParentId) && remove.Add(i.Id.ToString())) expanded = true; } while (expanded);
            inventory.Items.RemoveAll(i => remove.Contains(i.Id.ToString())); inventory.Items.AddRange(graph);
        }
    }
}
