using System.Reflection;
using HarmonyLib;
using SPTarkov.Server.Core.Generators.Bot;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Bots;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Utils.Cloners;

namespace SptGeneration;

// Presets use the game's existing role and waves. They never invent a client-side WildSpawnType.
public static class BotPresetPatch
{
    [ThreadStatic] internal static BotDefinition? Forced;
    static IReadOnlyList<BotDefinition> definitions = [];
    static ICloner cloner = null!;
    static int[] experience = [];
    static IReadOnlyDictionary<string,string> cloneSources = new Dictionary<string,string>();
    static IReadOnlyList<BotTypeInventory> inventories = [];
    static ArmorContentCompiler? armorCompiler;
    static WeaponBuildCompiler? weaponCompiler;
    static InventoryContentCompiler? inventoryCompiler;
    public static void Configure(IReadOnlyList<BotDefinition> presets, ICloner deepCloner, GlobalTable globals, IReadOnlyDictionary<string,string>? sources = null, BotTable? bots = null, TemplateTable? templates = null)
    {
        definitions = presets; cloner = deepCloner;
        armorCompiler=templates==null?null:new ArmorContentCompiler(templates);
        weaponCompiler = templates == null ? null : new WeaponBuildCompiler(templates);
        inventoryCompiler = templates == null ? null : new InventoryContentCompiler(templates);
        cloneSources = sources ?? new Dictionary<string,string>();
        inventories = bots?.Types.Values.Where(b => b?.BotInventory != null).Select(b => b!.BotInventory).ToList() ?? [];
        var table = ContentCompiler.Node(globals.Configuration)["exp"]?["level"]?["exp_table"]?.AsArray();
        var total = 0; experience = table?.Select(n => total += n!["exp"]!.GetValue<int>()).Prepend(0).ToArray() ?? [];
    }
    public static BotDefinition? Select(string role, string? location, bool playerScav, double roll)
    {
        if (playerScav) return null;
        // SPT requests PMC roles as pmcUSEC/pmcBEAR but stores their templates as usec/bear.
        role = role.ToLowerInvariant() switch { "pmcusec" => "usec", "pmcbear" => "bear", var key => key };
        var cumulative = 0d;
        foreach (var d in definitions.Where(d => string.IsNullOrEmpty(d.LeaderId) && d.BaseRole.Equals(role, StringComparison.OrdinalIgnoreCase) && (d.Locations.Count == 0 || d.Locations.Contains((location ?? "").ToLowerInvariant())))) {
            cumulative += d.Chance; if (roll < cumulative) return d;
        }
        return null;
    }
    public static void Prefix(ref BotType botJsonTemplate, BotGenerationDetails botGenerationDetails, out BotDefinition? __state)
    {
        __state = Forced ?? Select(botGenerationDetails.Role, botGenerationDetails.Location, botGenerationDetails.IsPlayerScav, Random.Shared.NextDouble() * 100);
        if (__state is null) return;
        botJsonTemplate = cloner.Clone(botJsonTemplate)!;
        if (__state.Appearance is {} appearance) {
            if (!string.IsNullOrEmpty(appearance.Body)) botJsonTemplate.BotAppearance.Body = new() { [new(appearance.Body)] = 1 };
            if (!string.IsNullOrEmpty(appearance.Feet)) botJsonTemplate.BotAppearance.Feet = new() { [new(appearance.Feet)] = 1 };
            if (!string.IsNullOrEmpty(appearance.Hands)) botJsonTemplate.BotAppearance.Hands = new() { [new(appearance.Hands)] = 1 };
        }
        if(!string.IsNullOrEmpty(__state.Voice))botJsonTemplate.BotAppearance.Voice=new(){[new(__state.Voice)]=1};
        foreach (var (slot, items) in __state.Equipment) {
            if (items.Count == 0) { botJsonTemplate.BotChances.EquipmentChances[slot] = 0; continue; }
            botJsonTemplate.BotInventory.Equipment[Enum.Parse<SPTarkov.Server.Core.Models.Enums.EquipmentSlots>(slot)] = items.ToDictionary(id => new SPTarkov.Server.Core.Models.Common.MongoId(id), _ => 1d);
            botJsonTemplate.BotChances.EquipmentChances[slot] = 100;
            foreach (var itemId in items) {
                var source = cloneSources.GetValueOrDefault(itemId, itemId);
                var sourceInventory = botJsonTemplate.BotInventory.Mods.ContainsKey(source) ? botJsonTemplate.BotInventory : inventories.FirstOrDefault(i => i.Mods.ContainsKey(source));
                if (sourceInventory is null) continue;
                botJsonTemplate.BotInventory.Mods[new(itemId)] = cloner.Clone(sourceInventory.Mods[source])!;
                foreach (var (caliber, ammunition) in sourceInventory.Ammo) if (!botJsonTemplate.BotInventory.Ammo.ContainsKey(caliber)) botJsonTemplate.BotInventory.Ammo[caliber] = cloner.Clone(ammunition)!;
            }
        }
        foreach (var (slot, content) in __state.InventoryContents) {
            botJsonTemplate.BotInventory.Equipment[Enum.Parse<SPTarkov.Server.Core.Models.Enums.EquipmentSlots>(slot)] = new() { [new(content.ContainerId)] = 1d };
            botJsonTemplate.BotChances.EquipmentChances[slot] = 100;
            var source = cloneSources.GetValueOrDefault(content.ContainerId,content.ContainerId);
            var sourceInventory = inventories.FirstOrDefault(i=>i.Mods.ContainsKey(source));
            if(sourceInventory != null)botJsonTemplate.BotInventory.Mods[new(content.ContainerId)] = cloner.Clone(sourceInventory.Mods[source])!;
        }
    }
    public static void Postfix(BotBase __result, BotDefinition? __state)
    {
        if (__state is null || __result?.Info is null) return;
        RemoveEquipmentSlots(__result, __state.Equipment.Where(p => p.Value.Count == 0).Select(p => p.Key));
        if(__state.InventoryContents.Count>0)(inventoryCompiler ?? throw new InvalidOperationException("Inventory compiler is not configured.")).Apply(__result,__state.InventoryContents);
        if (__state.WeaponBuilds.Count > 0) (weaponCompiler ?? throw new InvalidOperationException("Weapon compiler is not configured.")).Apply(__result, __state.WeaponBuilds);
        armorCompiler?.Apply(__result);
        if(string.IsNullOrEmpty(__state.LeaderId)&&__state.Behavior?.Enabled==true)BehaviorRegistry.Record(__result.Id.ToString(),__state.Behavior);
        var name = __state.Names.Count == 0 ? __state.Name : __state.Names[Random.Shared.Next(__state.Names.Count)];
        __result.Info.Nickname = name; __result.Info.LowerNickname = name.ToLowerInvariant();
        if (__state.Appearance is {} appearance && __result.Customization is {} customization) {
            if (!string.IsNullOrEmpty(appearance.Body)) customization.Body = appearance.Body;
            if (!string.IsNullOrEmpty(appearance.Feet)) customization.Feet = appearance.Feet;
            if (!string.IsNullOrEmpty(appearance.Hands)) customization.Hands = appearance.Hands;
        }
        if(!string.IsNullOrEmpty(__state.Voice)&&__result.Customization!=null)__result.Customization.Voice=__state.Voice;
        __result.Info.Level = Random.Shared.Next(__state.LevelMin, __state.LevelMax + 1);
        if (experience.Length > __result.Info.Level) __result.Info.Experience = experience[__result.Info.Level.Value];
        if (__result.Inventory?.Items != null) foreach (var item in __result.Inventory.Items) if (item.Upd?.Dogtag is {} tag) { tag.Nickname = name; tag.Level = __result.Info.Level; }
        if (__result.Health?.BodyParts != null) foreach (var (partName,part) in __result.Health.BodyParts) {
            if (part.Health is not {} health) continue;
            var max = __state.Health.GetValueOrDefault(partName.ToString(),Math.Max(1, Math.Round((health.Maximum ?? 1) * __state.HealthMultiplier)));
            health.Maximum = max; health.Current = max;
        }
    }
    public static void Complete(BotGenerator __instance, BotBase __result,BotDefinition? __state,SPTarkov.Server.Core.Models.Common.MongoId sessionId,BotGenerationDetails botGenerationDetails){
        Postfix(__result,__state);if(__state==null||!string.IsNullOrEmpty(__state.LeaderId))return;
        var followers=definitions.Where(d=>d.LeaderId==__state.Id).ToList();if(followers.Count==0)return;
        var profiles=new List<BotBase>();foreach(var follower in followers){var previous=Forced;try{Forced=follower;var details=cloner.Clone(botGenerationDetails)!;var pmc=follower.BaseRole is "usec" or "bear" or "pmcusec" or "pmcbear";details.Role=pmc?(follower.BaseRole.Contains("usec")?"pmcusec":"pmcbear"):follower.BaseRole;details.RoleLowercase=details.Role;details.Side=pmc?(details.Role=="pmcusec"?"Usec":"Bear"):"Savage";details.IsPmc=pmc;details.EventRole=null;details.IsPlayerScav=false;details.BotCountToGenerate=1;profiles.Add(__instance.PrepareAndGenerateBot(sessionId,details));}finally{Forced=previous;}}
        BehaviorRegistry.Squad(__result.Id.ToString(),profiles,followers.Select(f=>f.Behavior is { Enabled:true, OfferMeds:true }).ToList());
    }
    public static void Enable()
    {
        var method = typeof(BotGenerator).GetMethod("GenerateBot", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic) ?? throw new MissingMethodException("BotGenerator.GenerateBot");
        new Harmony("com.sptgeneration.server").Patch(method, new HarmonyMethod(typeof(BotPresetPatch), nameof(Prefix)), new HarmonyMethod(typeof(BotPresetPatch), nameof(Complete)));
    }
    public static void RemoveEquipmentSlots(BotBase bot, IEnumerable<string> slots)
    {
        if (bot.Inventory?.Items == null || bot.Inventory.Equipment == null) return;
        var equipment = bot.Inventory.Equipment.Value.ToString(); var empty = slots.ToHashSet();
        var remove = bot.Inventory.Items.Where(i => i.ParentId == equipment && i.SlotId != null && empty.Contains(i.SlotId)).Select(i => i.Id.ToString()).ToHashSet();
        bool expanded;
        do { expanded = false; foreach (var i in bot.Inventory.Items) if (i.ParentId != null && remove.Contains(i.ParentId) && remove.Add(i.Id.ToString())) expanded = true; } while (expanded);
        bot.Inventory.Items.RemoveAll(i => remove.Contains(i.Id.ToString()));
    }
}
