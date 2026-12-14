using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Mod;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Utils;
using SPTarkov.Server.Core.Utils.Cloners;

namespace SptGeneration;

public record PreparedContent(GenerationDocument Document, List<NewItemDetails> Items, List<(TraderDefinition Definition, Trader Trader)> Traders,
    List<NewQuestDetails> Quests, Dictionary<string, string> CloneSources, List<PreparedItemOffer> ItemOffers, List<Action> RegisterStimProfiles);

// Preflight builds every native object before any database mutation takes place.
public class ContentCompiler(TemplateTable templates, TradersTable traders, BotTable bots, GlobalTable globals, LocaleTable locales, ICloner cloner, LocationTable? locations = null)
{
    public static readonly Dictionary<string, string> CurrencyIds = new() { ["RUB"] = "5449016a4bdc2d6f028b456f", ["USD"] = "5696686a4bdc2da3298b456a", ["EUR"] = "569668774bdc2da2298b4568" };
    public static void ApplyGridSizes(JsonNode props,ItemDefinition d) {
        foreach(var (name,size) in d.GridSizes){
            var grid=(props["Grids"] as JsonArray)?.FirstOrDefault(g=>g?["_name"]?.GetValue<string>()==name);
            Require(grid!=null && size!=null && size.Width>=1 && size.Width<=64 && size.Height>=1 && size.Height<=64,"Invalid container cell dimensions.");
            grid!["_props"]!["cellsH"]=size!.Width;grid["_props"]!["cellsV"]=size.Height;
        }
    }
    public static string StableId(string seed) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(seed)))[..24].ToLowerInvariant();
    public static JsonNode Node<T>(T value) => JsonSerializer.SerializeToNode(value, JsonUtil.JsonSerializerOptionsNoIndent)!;
    public static T Decode<T>(JsonNode node) => node.Deserialize<T>(JsonUtil.JsonSerializerOptionsNoIndent) ?? throw new InvalidDataException($"Cannot decode {typeof(T).Name}.");
    static T DecodeAs<T>(JsonNode node, T _) => Decode<T>(node);
    static void Require([System.Diagnostics.CodeAnalysis.DoesNotReturnIf(false)] bool condition, string message) { if (!condition) throw new InvalidDataException(message); }
    static bool Id(string? value) => value != null && Regex.IsMatch(value, "^[0-9a-f]{24}$");
    static void Text(string value, string label, int max = 200, bool required = true) => Require(value != null && value.Length <= max && (!required || !string.IsNullOrWhiteSpace(value)), $"Invalid {label}.");
    static void Number(double value, double min, double max, string label) => Require(double.IsFinite(value) && value >= min && value <= max, $"{label} must be between {min} and {max}.");

    public PreparedContent Prepare(GenerationDocument doc)
    {
        Require(doc.SchemaVersion == 1 && doc.Revision >= 0, "Unsupported generation schema or revision.");
        Require(doc.Items != null && doc.Bots != null && doc.Traders != null && doc.Quests != null && doc.Encounters != null, "All generation collections are required.");
        var all = doc.Items!.Cast<Definition>().Concat(doc.Bots!).Concat(doc.Traders!).Concat(doc.Quests!).Concat(doc.Encounters!).ToList();
        Require(new[] { doc.Items.Count, doc.Bots!.Count, doc.Traders!.Count, doc.Quests!.Count }.All(n => n <= 5000) && doc.Encounters!.Count <= 8, "Too many definitions (maximum eight story encounters).");
        var ids = new HashSet<string>();
        foreach (var d in all)
        {
            Require(d != null && Id(d.Id) && ids.Add(d.Id), "Generation IDs must be unique lower-case Mongo IDs.");
            Require(!templates.Items.ContainsKey(d!.Id) && !traders.ContainsKey(d.Id) && !templates.Quests.ContainsKey(d.Id), $"ID {d.Id} belongs to existing content.");
            Text(d.Name, "name"); Text(d.Description, "description", 20000, false); Require(d.Revision >= 1, "Invalid definition revision.");
        }
        var clones = doc.Items.ToDictionary(d => d.Id, d => d.CloneFrom);
        var knownLocations = locations?.GetDictionary().Where(p => p.Value?.Base?.Id != null).ToDictionary(p => p.Key.ToLowerInvariant(), p => p.Value.Base.Id);
        bool Playable(string id) => Id(id) && templates.Items.TryGetValue(id, out var t) && t.Type == "Item" && t.Properties?.QuestItem != true
            && Node(t.Properties!)["Unlootable"]?.GetValue<bool>() != true && templates.Handbook.Items.Any(h => h.Id == id);
        bool ItemExists(string id) => Playable(id) || clones.ContainsKey(id);
        var discoveryItems = new HashSet<string>();
        foreach (var encounter in doc.Encounters)
        {
            Require(discoveryItems.Add(encounter.TriggerItemId), "A custom item may start only one story encounter.");
            var item = doc.Items.FirstOrDefault(i => i.Id == encounter.TriggerItemId);
            Require(item?.LootDistribution is { Enabled: true } distribution && (distribution.Mode == "independent" ? distribution.DefaultWeight > 0 : distribution.ChancePercent > 0), $"Encounter '{encounter.Name}' needs a custom item with active random loot distribution.");
            Require(encounter.RequiredExtracts == 3 && encounter.Stages?.Count == 3, "Story encounters currently require three extraction stages.");
            foreach (var stage in encounter.Stages!)
            {
                Require(doc.Bots.Any(b => b.Id == stage.BotId && string.IsNullOrEmpty(b.LeaderId)), "Encounter stage needs a saved squad leader NPC preset.");
                Require(stage.Count is >= 1 and <= 8, "Encounter stage squad count must be 1–8.");
            }
        }
        string Source(string id) => clones.GetValueOrDefault(id, id);
        void RowId(string id) => Require(Id(id) && ids.Add(id) && !templates.Items.ContainsKey(id) && !traders.ContainsKey(id) && !templates.Quests.ContainsKey(id), "Offer, objective, and reward IDs must be unique.");
        var preparedItems = new List<NewItemDetails>();
        var registerStimProfiles = new List<Action>();
        foreach (var d in doc.Items)
        {
            Require(Playable(d.CloneFrom), $"Item '{d.Name}' must clone a playable handbook item.");
            Text(d.ShortName, "short name", 100); Number(d.Price, 1, 1e10, "Price");
            var original = templates.Items[d.CloneFrom];
            Require(!d.CanUnlockAllDoors || UniversalKeys.Kind(d.CloneFrom,templates.Items)!=null,"Only mechanical keys and keycards can unlock all doors.");
            var node = Node(original); var props = node["_props"]!.AsObject();
            Require(d.Overrides != null, "Item overrides are required.");
            foreach (var (key, value) in d.Overrides!)
            {
                Require(!new[] { "Name", "ShortName", "Description", "QuestItem", "Unlootable", "StimulatorBuffs", "__proto__", "constructor", "prototype" }.Contains(key)
                    && props[key] is JsonValue, $"Property '{key}' cannot be overridden.");
                var current = JsonSerializer.SerializeToElement(props[key]);
                var currentKind = current.ValueKind is JsonValueKind.True or JsonValueKind.False ? JsonValueKind.True : current.ValueKind;
                var nextKind = value.ValueKind is JsonValueKind.True or JsonValueKind.False ? JsonValueKind.True : value.ValueKind;
                Require(currentKind == nextKind && nextKind is JsonValueKind.String or JsonValueKind.True or JsonValueKind.Number, $"Property '{key}' has an invalid type.");
                if (nextKind == JsonValueKind.Number) Number(value.GetDouble(), -1e10, 1e10, key);
                if (nextKind == JsonValueKind.String) Text(value.GetString()!, key, 20000, false);
                if(key=="armorClass"&&value.GetRawText()!=current.GetRawText())Require(int.TryParse(value.ToString(),out var armorClass)&&armorClass is >=1 and <=6,"Armor class must be 1 through 6.");
                if (new[] { "Width", "Height", "StackMaxSize" }.Contains(key)) { Number(value.GetDouble(), 1, key == "StackMaxSize" ? 1e9 : 64, key); Require(value.TryGetInt64(out _), $"{key} must be an integer."); }
                if (new[] { "Weight", "Durability", "MaxDurability" }.Contains(key)) Number(value.GetDouble(), 0, 1e6, key);
                props[key] = JsonNode.Parse(value.GetRawText());
            }
            if(d.Economy!=null)props["CanSellOnRagfair"]=d.Economy.FleaAllowed;
            ApplyGridSizes(props,d);
            if(d.StimEffects!=null||d.LimbRepair!=null||d.NightVision!=null){
                var registry=globals.Configuration.Health.Effects.Stimulator.Buffs;
                var originalKey=props["StimulatorBuffs"]?.GetValue<string>();
                var isMedical=false;
                var injector=false;
                var medicalTypes=new HashSet<string>{"5448f39d4bdc2d0a728b4568","5448f3a14bdc2d27728b4569","5448f3a64bdc2d60728b456a","5448f3ac4bdc2dce718b4569"};
                var seenMedTypes=new HashSet<string>();
                for(var currentType=original;currentType!=null&&seenMedTypes.Add(currentType.Id.ToString());currentType=templates.Items.GetValueOrDefault(currentType.Parent))
                    if(medicalTypes.Contains(currentType.Id.ToString())){isMedical=true;injector=currentType.Id.ToString()=="5448f3a64bdc2d60728b456a";break;}
                Require(d.NightVision==null||injector&&d.NightVision.IsValid(),"Night Vision requires an injector and whole seconds from 1 through 3600, with maximum at least minimum.");
                Require(d.LimbRepair==null||isMedical&&d.LimbRepair==(injector?"all":"targeted"),"Unsupported limb repair mode for the source item.");
                if(d.LimbRepair=="targeted"){
                    var damage=(props["effects_damage"] as JsonObject)??new JsonObject();
                    if(props["effects_damage"]==null)props["effects_damage"]=damage;
                    // SPT 4.1.6 serializes EDamageEffectType dictionary keys as numeric strings.
                    var destroyedPartKey="8";
                    if(damage[destroyedPartKey]==null&&damage["DestroyedPart"]==null)damage[destroyedPartKey]=new JsonObject {["cost"]=(props["hpResourceRate"]?.GetValue<double>()??0)>0?1:0,["delay"]=0,["duration"]=0,["fadeOut"]=0,["healthPenaltyMin"]=100,["healthPenaltyMax"]=100};
                }
                if(d.StimEffects!=null||d.LimbRepair=="all"||d.LimbRepair=="targeted"&&!string.IsNullOrEmpty(originalKey)){

                var existing=string.IsNullOrEmpty(originalKey)?null:registry.GetValueOrDefault(originalKey);
                Require(existing!=null||isMedical&&string.IsNullOrEmpty(originalKey),"Timed effects require compatible medicine or an existing native effect profile.");
                var witness=existing??registry.Values.FirstOrDefault();
                Require(witness!=null,"Native timed effect catalog is unavailable.");
                var clonedKey="BuffsSptGen"+(d.LimbRepair switch {"all"=>"RepairAll", "targeted"=>"RepairTarget",_=>""})+d.Id;
                Require(!registry.ContainsKey(clonedKey),"Custom stimulator profile already exists.");
                var rows=d.StimEffects is {} stim?JsonNode.Parse(stim.GetRawText()) as JsonArray : existing!=null?Node(existing) as JsonArray:new JsonArray();
                Require(rows is {Count:<=64},"Invalid injector effect list.");
                var nativeRows=Node(registry).AsObject().SelectMany(pair=>pair.Value as JsonArray??new JsonArray()).Where(row=>row!=null).ToList();
                var types=nativeRows.Select(row=>row!["BuffType"]?.GetValue<string>()).ToHashSet();
                var skills=nativeRows.Select(row=>row!["SkillName"]?.GetValue<string>()).ToHashSet();

                var areas=nativeRows.SelectMany(row=>row!["AppliesTo"] as JsonArray??new JsonArray()).Select(value=>value?.GetValue<string>()).ToHashSet();
                foreach(var raw in rows!){
                   Require(raw is JsonObject,"Invalid injector effect.");
                   var row=raw!.AsObject();
                   Require(row.All(pair=>new[]{"BuffType","AbsoluteValue","Chance","Delay","Duration","SkillName","Value","AppliesTo"}.Contains(pair.Key)),"Unknown injector effect field.");
                   var effect=row["BuffType"]?.GetValue<string>();var skill=row["SkillName"]?.GetValue<string>();
                   Require(effect!=null&&types.Contains(effect)&&skill!=null&&(effect=="SkillRate"?skill!=""&&skills.Contains(skill):skill==""||skills.Contains(skill)),"Unknown injector effect type or skill.");
                   Require(row["AbsoluteValue"]?.GetValue<bool>()!=null,"Choose how the effect value applies.");
                   Number(row["Chance"]?.GetValue<double>()??double.NaN,0,1,"Effect chance");
                   Number(row["Delay"]?.GetValue<double>()??double.NaN,0,1e8,"Effect delay");
                   Number(row["Duration"]?.GetValue<double>()??double.NaN,0,1e8,"Effect duration");
                   Number(row["Value"]?.GetValue<double>()??double.NaN,-1e8,1e8,"Effect strength");
                   Require(row["AppliesTo"]==null||row["AppliesTo"] is JsonArray {Count:<=16} selected && selected.All(p=>p!=null&&areas.Contains(p.GetValue<string>())),"Invalid effect body areas.");
                }
                var compiled=DecodeAs(rows!,witness!);
                props["StimulatorBuffs"]=clonedKey;
                registerStimProfiles.Add(()=>registry.Add(clonedKey,compiled));
                }
            }
            if(d.Asset is {} asset) {
                if(asset.DependencyKeys!=null)Require(asset.DependencyKeys.Count<=64&&asset.DependencyKeys.All(k=>k.Length<=240&&Regex.IsMatch(k,@"^[a-z0-9][a-z0-9_./-]*$")&&!k.Split('/').Any(p=>p is "" or "." or "..")),"Invalid appearance dependency keys.");
                if(asset.Dependencies!=null){Require(asset.Dependencies.Count<=48,"Too many appearance dependencies.");var bundleKeys=new HashSet<string>{asset.BundleKey};foreach(var dependency in asset.Dependencies){Require(Regex.IsMatch(dependency.Sha256,"^[a-f0-9]{64}$")&&dependency.BundleKey.Length<=240&&Regex.IsMatch(dependency.BundleKey,@"^[a-z0-9][a-z0-9_./-]*\.bundle$")&&!dependency.BundleKey.Split('/').Any(p=>p is "" or "." or "..")&&bundleKeys.Add(dependency.BundleKey),"Invalid appearance dependency.");Require(dependency.DependencyKeys.Count<=64&&dependency.DependencyKeys.All(k=>Regex.IsMatch(k,@"^[a-z0-9][a-z0-9_./-]*$")&&!k.Split('/').Any(p=>p is "" or "." or "..")),"Invalid appearance dependency keys.");}}
                bool verifiedBackpackRecolor=asset.Kind=="recolor"&&asset.SourceId==d.CloneFrom&&asset.SourceBundle==original.Properties?.Prefab?.Path&&asset.Dependencies!=null;
                var sourceType=original;var seenTypes=new HashSet<string>();
                while(sourceType!=null && seenTypes.Add(sourceType.Id.ToString())) {Require(!new[]{"Weapon","Mod","Knife","ThrowWeap","Equipment","Backpack","ChestRig","TacticalVest","Pockets"}.Contains(sourceType.Name)|| (verifiedBackpackRecolor && sourceType.Name=="Backpack"),"Only verified recolors may change a backpack appearance; other wearable model replacements are unsupported.");sourceType=templates.Items.GetValueOrDefault(sourceType.Parent);}
                Require(Regex.IsMatch(asset.Sha256,"^[a-f0-9]{64}$") && asset.BundleKey.Length<=240 && Regex.IsMatch(asset.BundleKey,@"^[a-z0-9][a-z0-9_./-]*\.bundle$") && !asset.BundleKey.Split('/').Any(p=>p is "" or "." or "..") && asset.Prefab.Length<=500 && asset.Prefab.EndsWith(".prefab",StringComparison.OrdinalIgnoreCase) && !asset.Prefab.Contains("..") && !asset.Prefab.Contains('\\'),"Invalid custom item asset.");
                Require(!templates.Items.Values.Any(t=>t.Properties?.Prefab?.Path==asset.BundleKey),"Custom bundles must have unique names.");
                props["Prefab"]=new JsonObject { ["path"]=asset.BundleKey, ["rcid"]="" };
            }
            node["_id"] = d.Id; node["_name"] = d.Name;
            props["Name"] = d.Name; props["ShortName"] = d.ShortName; props["Description"] = d.Description;
            var handbook = templates.Handbook.Items.Single(h => h.Id == d.CloneFrom);
            preparedItems.Add(new NewItemDetails {
                NewItem = Decode<TemplateItem>(node), HandbookParentId = handbook.ParentId.ToString(), HandbookPriceRoubles = d.Price, FleaPriceRoubles = d.Economy?.ReferencePrice ?? d.Price,
                AddToHandbook = true, AddToFleaPriceDb = true, AddToWeaponShelf = false,
                Locales = locales.Global.Keys.DefaultIfEmpty("en").ToDictionary(lang => lang, _ => new LocaleDetails { Name = d.Name, ShortName = d.ShortName, Description = d.Description })
            });
        }
        var weaponCompiler = new WeaponBuildCompiler(templates);
        var inventoryCompiler = new InventoryContentCompiler(templates,doc.Items);
        foreach (var d in doc.Bots)
        {
            if(!string.IsNullOrEmpty(d.LeaderId)){var leader=doc.Bots.FirstOrDefault(b=>b.Id==d.LeaderId);Require(leader!=null&&string.IsNullOrEmpty(leader.LeaderId)&&leader.Id!=d.Id,"Followers need an existing leader.");Require(leader!.BaseRole!=d.BaseRole,"A leader cannot clone its own base as a follower.");Require(doc.Bots.Count(b=>b.LeaderId==leader.Id)<=8,"A squad may have up to eight followers.");}
            Require(d.WeaponBuilds != null && d.WeaponBuilds.Count <= 3 && d.Equipment != null, "Invalid weapon builds.");
            foreach (var (slot, build) in d.WeaponBuilds!) { Require(!d.Equipment.ContainsKey(slot), "Use either a weapon pool or a gun build for each slot."); weaponCompiler.Validate(build, slot); }
            Require(d.InventoryContents != null && d.InventoryContents.Count <= 4, "Invalid inventory contents.");
            foreach (var (slot, content) in d.InventoryContents!) { inventoryCompiler.Validate(slot,content); Require(!d.Equipment.TryGetValue(slot,out var pool) || pool.Count==1 && pool[0]==content.ContainerId,"Contents require a fixed matching container."); }
            if(!string.IsNullOrEmpty(d.Voice))Require(templates.Customization.TryGetValue(new(d.Voice),out var voice)&&voice.Parent.ToString()=="5fc100cf95572123ae738483","Choose a supported NPC voice.");
            if (d.Appearance is {} look)
                foreach (var (part, id) in new[] { ("Body", look.Body), ("Feet", look.Feet), ("Hands", look.Hands) })
                    if (!string.IsNullOrEmpty(id)) Require(Id(id) && templates.Customization.TryGetValue(new(id), out var clothing) && clothing.Type == "Item" && !clothing.Name.Contains("mannequin", StringComparison.OrdinalIgnoreCase) && clothing.Properties?.BodyPart == part && !string.IsNullOrWhiteSpace(Node(clothing.Properties.Prefab)?["path"]?.GetValue<string>()), $"Invalid {part} clothing customization.");
            if(string.IsNullOrEmpty(d.LeaderId)&&d.Behavior!=null)SptGeneration.Behavior.BehaviorPolicy.Validate(d.Behavior);
            foreach(var (part,value) in d.Health){Require(new[]{"Head","Chest","Stomach","LeftArm","RightArm","LeftLeg","RightLeg"}.Contains(part),"Unknown health body part.");Number(value,1,10000,"Body-part health");Require(value==Math.Round(value),"Health must be whole HP.");}
            Require(bots.Types.ContainsKey(d.BaseRole), $"Unknown bot role {d.BaseRole}.");
            Number(d.Chance, 0, 100, "Bot chance"); Number(d.LevelMin, 1, 79, "Minimum level"); Number(d.LevelMax, d.LevelMin, 79, "Maximum level"); Number(d.HealthMultiplier, .1, 20, "Health multiplier");
            Require(d.Names != null && d.Names.Count <= 100 && d.Locations != null && d.Equipment != null, "Invalid bot names, locations, or equipment.");
            foreach (var name in d.Names!) Text(name, "nickname", 50);
            if (knownLocations != null) foreach (var location in d.Locations!) Require(knownLocations.ContainsKey(location), "Unknown bot location.");
            foreach (var (slot, pool) in d.Equipment!)
            {
                Require(pool != null && pool.Count <= 100, $"Invalid {slot} equipment pool.");
                Require(Enum.TryParse<SPTarkov.Server.Core.Models.Enums.EquipmentSlots>(slot, out var equipmentSlot), "Unknown equipment slot.");
                var valid = new HashSet<string>();
                foreach (var bot in bots.Types.Values) if (bot?.BotInventory?.Equipment != null && bot.BotInventory.Equipment.TryGetValue(equipmentSlot, out var values)) foreach (var key in values.Keys) valid.Add(key.ToString());
                foreach (var id in pool!) Require(ItemExists(id) && (valid.Contains(Source(id))||inventoryCompiler.EquipmentAccepts(slot,id)), $"Item {id} is not valid equipment for {slot}.");
            }
        }
        foreach (var group in doc.Bots.Where(b=>string.IsNullOrEmpty(b.LeaderId)).GroupBy(b => b.BaseRole))
            foreach (var map in group.SelectMany(b => b.Locations).Append("").Distinct())
                Require(group.Where(b => b.Locations.Count == 0 || b.Locations.Contains(map)).Sum(b => b.Chance) <= 100.0000001, $"Chances for {group.Key} exceed 100%.");
        var preparedTraders = new List<(TraderDefinition, Trader)>();
        foreach (var d in doc.Traders)
        {
            Require(traders.ContainsKey(d.CloneFrom), $"Unknown base trader {d.CloneFrom}.");
            Text(d.Nickname, "trader nickname", 100); Text(d.Location, "trader location"); Number(d.RefreshSeconds, 60, 86400, "Restock interval");
            Require(CurrencyIds.ContainsKey(d.Currency), "Unsupported trader currency.");
            Require(d.Offers != null && d.Offers.Count <= 1000, "Too many trader offers.");
            var native = cloner.Clone(traders[d.CloneFrom])! with { QuestAssort = new() { ["started"] = [], ["success"] = [], ["fail"] = [] }, Dialogue = [], Suits = [], Services = [] };
            native.Base.Id = new(d.Id); native.Base.Name = d.Name; native.Base.Surname = ""; native.Base.Nickname = d.Nickname; native.Base.Location = d.Location;
            native.Base.UnlockedByDefault = d.Enabled; native.Base.NextResupply = 0; native.Base.Currency = Enum.Parse<SPTarkov.Server.Core.Models.Enums.CurrencyType>(d.Currency);
            native.Base.Medic = false; native.Base.CustomizationSeller = false; native.Base.MainDialogue = "";
            Require(d.LoyaltyOverrides != null && d.LoyaltyOverrides.Count <= 4, "Invalid trader loyalty overrides.");
            foreach (var (level, tier) in d.LoyaltyOverrides)
            {
                Require(native.Base.LoyaltyLevels != null && level >= 1 && level <= Math.Min(4, native.Base.LoyaltyLevels.Count) && tier != null, "Loyalty override targets an unsupported level.");
                Number(tier.MinLevel, 0, 79, "Minimum player level");
                Number(tier.MinSalesSum, 0, 1e10, "Required trade volume");
                Number(tier.MinStanding, -100, 100, "Minimum trader standing");
                Number(tier.BuyPriceCoef, 0, 100, "Buyback discount");
                Number(tier.InsurancePriceCoef, 0, 100, "Insurance coefficient");
                var row = Node(native.Base.LoyaltyLevels[level - 1]);
                row["minLevel"] = tier.MinLevel;
                row["minSalesSum"] = tier.MinSalesSum;
                row["minStanding"] = tier.MinStanding;
                row["buy_price_coef"] = tier.BuyPriceCoef;
                row["insurance_price_coef"] = tier.InsurancePriceCoef;
                native.Base.LoyaltyLevels[level - 1] = DecodeAs(row, native.Base.LoyaltyLevels[level - 1]);
            }
            native.Assort = new() { Items = [], BarterScheme = [], LoyalLevelItems = [], NextResupply = 0 };
            foreach (var offer in d.Offers!)
            {
                RowId(offer.Id); Require(ItemExists(offer.ItemId), "Trader offers require playable items.");
                Number(offer.Price, 1, 1e10, "Offer price"); Number(offer.Stock, 1, 1e6, "Stock"); Number(offer.LoyaltyLevel, 1, Math.Min(4, native.Base.LoyaltyLevels?.Count ?? 1), "Loyalty level");
                var graph = BuildItemGraph(offer.ItemId, offer.Stock, offer.Id, clones);
                graph[0].ParentId = "hideout"; graph[0].SlotId = "hideout";
                graph[0].Upd ??= new(); graph[0].Upd!.StackObjectsCount = offer.Stock; graph[0].Upd!.UnlimitedCount = false;
                native.Assort.Items.AddRange(graph);
                native.Assort.BarterScheme[graph[0].Id] = [[new() { Template = CurrencyIds[d.Currency], Count = offer.Price }]];
                native.Assort.LoyalLevelItems[graph[0].Id] = offer.LoyaltyLevel;
                if (!string.IsNullOrEmpty(offer.QuestId))
                {
                    Require(doc.Quests.Any(q => q.Id == offer.QuestId && q.TraderId == d.Id), "Quest-locked offers must belong to this generated trader.");
                    native.QuestAssort["success"][graph[0].Id] = new(offer.QuestId);
                }
            }
            preparedTraders.Add((d, native));
        }
        var itemOffers=new List<PreparedItemOffer>();
        foreach(var item in doc.Items.Where(i=>i.Economy!=null)){
            var economy=item.Economy!;Number(economy.ReferencePrice,1,1e10,"Reference flea value");
            if(economy.PlayerSellTraderIds!=null){
                Require(economy.PlayerSellTraderIds.Count is > 0 and <= 100 && economy.PlayerSellTraderIds.Distinct().Count()==economy.PlayerSellTraderIds.Count,"Choose at least one unique trader who buys this item.");
                foreach(var buyer in economy.PlayerSellTraderIds)Require(Id(buyer)&&(traders.ContainsKey(new(buyer))||doc.Traders.Any(t=>t.Id==buyer)),"Item buyer trader is unavailable.");
            }
            Require(economy.Offers!=null&&economy.Offers.Count<=100,"Too many item trader offers.");
            foreach(var offer in economy.Offers!){
                RowId(offer.Id);Require(CurrencyIds.ContainsKey(offer.Currency),"Unsupported item offer currency.");
                Require(Id(offer.TraderId),"Invalid item offer trader ID.");
                var target=traders.GetValueOrDefault(new(offer.TraderId))??preparedTraders.FirstOrDefault(t=>t.Item1.Id==offer.TraderId).Item2;
                Require(target!=null,"Item offer trader is unavailable.");
                Require(target.Assort!=null&&!target.Assort.Items.Any(i=>i.Id==offer.Id),"Item offer ID collides with an existing assort.");
                Require(offer.TraderId!=FenceItemOffers.Id||offer.BuyLimit==0&&offer.LoyaltyLevel==1,"Fence supports LL1 offers without per-player purchase limits.");
                Number(offer.Price,1,1e10,"Item offer price");Number(offer.Stock,1,1e6,"Item offer stock");Number(offer.BuyLimit,0,1e6,"Purchase limit");Number(offer.LoyaltyLevel,1,Math.Min(4,target.Base.LoyaltyLevels?.Count??1),"Item offer loyalty");
                var graph=BuildItemGraph(item.Id,offer.Stock,offer.Id,clones);var root=graph[0];root.ParentId="hideout";root.SlotId="hideout";root.Upd??=new();root.Upd.StackObjectsCount=offer.Stock;root.Upd.UnlimitedCount=false;
                root.Upd.BuyRestrictionMax=offer.BuyLimit>0?offer.BuyLimit:null;root.Upd.BuyRestrictionCurrent=offer.BuyLimit>0?0:null;
                if(economy.TraderEnabled)itemOffers.Add(new(offer.TraderId,offer,graph));
            }
        }
        var preparedQuests = new List<NewQuestDetails>();
        foreach (var d in doc.Quests)
        {
            Require(traders.ContainsKey(d.TraderId) || doc.Traders.Any(t => t.Id == d.TraderId), "Quest trader is unavailable.");
            Number(d.MinLevel, 1, 79, "Quest level");
            if (!string.IsNullOrEmpty(d.PreviousQuestId)) Require(Id(d.PreviousQuestId) && (templates.Quests.ContainsKey(d.PreviousQuestId) || doc.Quests.Any(q => q.Id == d.PreviousQuestId)), "Previous quest is unavailable.");
            var seen = new HashSet<string> { d.Id }; var current = d;
            while (!string.IsNullOrEmpty(current?.PreviousQuestId)) { Require(seen.Add(current.PreviousQuestId), "Quest prerequisite cycle."); current = doc.Quests.FirstOrDefault(q => q.Id == current.PreviousQuestId); }
            if(d.TraderGenStory!=null){
                preparedQuests.Add(QuestCompatibility.StoryCompiler.Compile(d,templates,locales,id=>Id(id)&&(templates.Items.ContainsKey(id)||clones.ContainsKey(id))));
                continue;
            }
            Require(d.Objectives != null && d.Objectives.Count is > 0 and <= 50 && d.RewardItems != null && d.RewardItems.Count <= 50, "Invalid quest objectives or rewards.");
            foreach (var o in d.Objectives!) { RowId(o.Id); Number(o.Count, 1, 10000, "Objective count"); Require(new[] { "handover", "kill", "survive", "visit" }.Contains(o.Type), "Unknown objective type."); if (o.Type == "handover") Require(ItemExists(o.ItemId), "Handover item is unavailable."); if (o.Type == "kill") Require(new[] { "Savage", "AnyPmc", "Any" }.Contains(o.Target), "Invalid kill target."); if (o.Type == "visit") Require(o.Count == 1 && System.Text.RegularExpressions.Regex.IsMatch(o.ZoneId ?? "", "^sptgen_[a-f0-9]{32}$") && !string.IsNullOrWhiteSpace(o.ZoneName) && o.ZoneName.Length <= 100 && string.IsNullOrEmpty(o.Location), "Invalid WTT quest zone."); if (!string.IsNullOrEmpty(o.Location) && knownLocations != null) Require(knownLocations.Values.Contains(o.Location), "Unknown quest location."); }
            Number(d.RewardXp, 0, 1e7, "XP reward"); Number(d.RewardRoubles, 0, 1e9, "Money reward"); Number(d.RewardStanding, 0, 10, "Standing reward");
            foreach (var r in d.RewardItems!) { RowId(r.Id); Require(ItemExists(r.ItemId), "Reward item is unavailable."); var properties = Node(preparedItems.FirstOrDefault(i => i.NewItem.Id == r.ItemId)?.NewItem.Properties ?? templates.Items[Source(r.ItemId)].Properties!); Number(r.Count, 1, Math.Min(1e6, properties["StackMaxSize"]?.GetValue<double>() ?? 1), "Reward count"); }
            preparedQuests.Add(BuildQuest(d, clones));
        }
        return new(doc, preparedItems, preparedTraders, preparedQuests, clones, itemOffers, registerStimProfiles);
    }

    public List<Item> BuildItemGraph(string itemId, int count, string rootId, Dictionary<string, string> clones)
    {
        var source = clones.GetValueOrDefault(itemId, itemId);
        var preset = globals.ItemPresets.Values.FirstOrDefault(p => p.Encyclopedia?.ToString() == source);
        var original = preset == null ? null : Node(preset.Items).AsArray();
        if (original is null || original.Count == 0)
        {
            var props = Node(templates.Items[source].Properties!);
            Require(props["Slots"] is not JsonArray slots || !slots.Any(s => s?["_required"]?.GetValue<bool>() == true), $"{itemId} has required attachments but no default preset. Choose an item with a default assembled preset.");
            return [new() { Id = new(rootId), Template = new(itemId), Upd = new() { StackObjectsCount = count } }];
        }
        var nodes = original.Select(n => n!.DeepClone()).ToList();
        var root = nodes.Single(n => n["_tpl"]!.GetValue<string>() == source && n["parentId"] == null);
        var map = nodes.ToDictionary(n => n["_id"]!.GetValue<string>(), n => ReferenceEquals(n, root) ? rootId : StableId(rootId + ":" + n["_id"]!.GetValue<string>()));
        foreach (var n in nodes) {
            n["_id"] = map[n["_id"]!.GetValue<string>()];
            if (n["parentId"] != null) n["parentId"] = map[n["parentId"]!.GetValue<string>()];
        }
        root["_tpl"] = itemId; root["upd"] ??= new JsonObject(); root["upd"]!["StackObjectsCount"] = count;
        return new[] { root }.Concat(nodes.Where(n => !ReferenceEquals(n, root))).Select(Decode<Item>).ToList();
    }

    public NewQuestDetails BuildQuest(QuestDefinition d, Dictionary<string, string> clones)
    {
        var locale = new Dictionary<string, string>();
        var start = new JsonArray(new JsonObject { ["id"] = StableId(d.Id + ":level"), ["conditionType"] = "Level", ["compareMethod"] = ">=", ["value"] = d.MinLevel, ["index"] = 0, ["parentId"] = "", ["visibilityConditions"] = new JsonArray(), ["dynamicLocale"] = false });
        if (!string.IsNullOrEmpty(d.PreviousQuestId)) start.Add(new JsonObject { ["id"] = StableId(d.Id + ":previous"), ["conditionType"] = "Quest", ["target"] = d.PreviousQuestId, ["status"] = new JsonArray(4), ["availableAfter"] = 0, ["dispersion"] = 0, ["index"] = 1, ["parentId"] = "", ["visibilityConditions"] = new JsonArray(), ["dynamicLocale"] = false });
        var finish = new JsonArray();
        foreach (var o in d.Objectives)
        {
            JsonObject condition = new() { ["id"] = o.Id, ["index"] = finish.Count, ["parentId"] = "", ["value"] = o.Count, ["dynamicLocale"] = false, ["globalQuestCounterId"] = "", ["visibilityConditions"] = new JsonArray() };
            if (o.Type == "handover") {
                condition["conditionType"] = "HandoverItem"; condition["target"] = new JsonArray(o.ItemId); condition["onlyFoundInRaid"] = o.FoundInRaid;
                condition["dogtagLevel"] = 0; condition["minDurability"] = 0; condition["maxDurability"] = 100; condition["isEncoded"] = false;
                locale[o.Id] = $"Hand over {o.Count} {(o.FoundInRaid ? "found-in-raid " : "")}item(s)";
            } else {
                var counter = new JsonArray();
                if (o.Type == "kill") counter.Add(new JsonObject { ["id"] = StableId(o.Id + ":kill"), ["conditionType"] = "Kills", ["target"] = o.Target, ["value"] = 1, ["compareMethod"] = ">=", ["savageRole"] = new JsonArray(), ["bodyPart"] = new JsonArray(), ["weapon"] = new JsonArray(), ["weaponCaliber"] = new JsonArray(), ["weaponModsInclusive"] = new JsonArray(), ["weaponModsExclusive"] = new JsonArray(), ["enemyEquipmentInclusive"] = new JsonArray(), ["enemyEquipmentExclusive"] = new JsonArray(), ["enemyHealthEffects"] = new JsonArray(), ["daytime"] = new JsonObject { ["from"] = 0, ["to"] = 0 }, ["distance"] = new JsonObject { ["compareMethod"] = ">=", ["value"] = 0 }, ["resetOnSessionEnd"] = false });
                else if (o.Type == "visit") counter.Add(new JsonObject { ["id"] = StableId(o.Id + ":visit"), ["conditionType"] = "VisitPlace", ["target"] = o.ZoneId, ["value"] = 1, ["dynamicLocale"] = false });
                else counter.Add(new JsonObject { ["id"] = StableId(o.Id + ":exit"), ["conditionType"] = "ExitStatus", ["status"] = new JsonArray("Survived") });
                if (!string.IsNullOrEmpty(o.Location)) counter.Add(new JsonObject { ["id"] = StableId(o.Id + ":map"), ["conditionType"] = "Location", ["target"] = new JsonArray(o.Location) });
                condition["conditionType"] = "CounterCreator"; condition["type"] = o.Type == "kill" ? "Elimination" : o.Type == "visit" ? "Exploration" : "Completion";
                condition["counter"] = new JsonObject { ["id"] = StableId(o.Id + ":counter"), ["conditions"] = counter };
                condition["oneSessionOnly"] = false; condition["doNotResetIfCounterCompleted"] = false; condition["isResetOnConditionFailed"] = false; condition["completeInSeconds"] = 0;
                locale[o.Id] = o.Type == "visit" ? $"Visit {o.ZoneName}" : o.Type == "kill" ? $"Eliminate {o.Count} {o.Target} enemies{(o.Location == "" ? "" : " on " + o.Location)}" : $"Survive and extract {o.Count} time(s){(o.Location == "" ? "" : " on " + o.Location)}";
            }
            finish.Add(condition);
        }
        var rewards = new JsonArray();
        JsonObject Reward(string key, string type, string value) => new() { ["id"] = StableId(d.Id + ":reward:" + key), ["type"] = type, ["value"] = value, ["index"] = rewards.Count, ["unknown"] = false, ["availableInGameEditions"] = new JsonArray() };
        if (d.RewardXp > 0) rewards.Add(Reward("xp", "Experience", d.RewardXp.ToString(System.Globalization.CultureInfo.InvariantCulture)));
        if (d.RewardStanding > 0) { var r = Reward("standing", "TraderStanding", d.RewardStanding.ToString(System.Globalization.CultureInfo.InvariantCulture)); r["target"] = d.TraderId; rewards.Add(r); }
        var rewardItems = d.RewardItems.ToList();
        if (d.RewardRoubles > 0) {
            var remaining = d.RewardRoubles; var index = 0;
            var maxStack = (int)(Node(templates.Items[CurrencyIds["RUB"]].Properties!)["StackMaxSize"]?.GetValue<double>() ?? 500000);
            while (remaining > 0) { var count = Math.Min(remaining, maxStack); rewardItems.Add(new() { Id = StableId(d.Id + ":money:" + index++), ItemId = CurrencyIds["RUB"], Count = count }); remaining -= count; }
        }
        foreach (var item in rewardItems) {
            var rootId = StableId(item.Id + ":root"); var graph = BuildItemGraph(item.ItemId, item.Count, rootId, clones);
            var r = Reward(item.Id, "Item", item.Count.ToString(System.Globalization.CultureInfo.InvariantCulture)); r["items"] = Node(graph); r["target"] = rootId; r["findInRaid"] = true; rewards.Add(r);
        }
        foreach (var (key, value) in new Dictionary<string,string> { ["name"] = d.Name, ["description"] = d.Description, ["note"] = "", ["startedMessageText"] = d.Description, ["successMessageText"] = "Good work. Your reward is ready.", ["failMessageText"] = "Task failed.", ["acceptPlayerMessage"] = "I will take care of it.", ["declinePlayerMessage"] = "Not right now.", ["completePlayerMessage"] = "Task complete.", ["changeQuestMessageText"] = "Task updated." }) locale[$"{d.Id} {key}"] = value;
        var quest = new JsonObject { ["_id"] = d.Id, ["QuestName"] = d.Name, ["traderId"] = d.TraderId, ["type"] = d.Objectives[0].Type == "handover" ? "PickUp" : d.Objectives[0].Type == "kill" ? "Elimination" : d.Objectives[0].Type == "visit" ? "Exploration" : "Completion", ["location"] = "any", ["image"] = templates.Quests.Values.First().Image,
            ["instantComplete"] = false, ["isKey"] = false, ["secretQuest"] = false, ["side"] = "Pmc", ["restartable"] = false, ["canShowNotificationsInGame"] = true,
            ["conditions"] = new JsonObject { ["AvailableForStart"] = start, ["AvailableForFinish"] = finish, ["Fail"] = new JsonArray() }, ["rewards"] = new JsonObject { ["Started"] = new JsonArray(), ["Success"] = rewards, ["Fail"] = new JsonArray() } };
        foreach (var key in new[] { "name", "description", "note", "startedMessageText", "successMessageText", "failMessageText", "acceptPlayerMessage", "declinePlayerMessage", "completePlayerMessage", "changeQuestMessageText" }) quest[key] = $"{d.Id} {key}";
        return new() { NewQuest = Decode<Quest>(quest), Locales = locales.Global.Keys.DefaultIfEmpty("en").ToDictionary(lang => lang, _ => new Dictionary<string,string>(locale)) };
    }
}
