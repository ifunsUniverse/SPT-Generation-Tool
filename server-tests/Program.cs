using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Nodes;
using SptGeneration;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Utils;
using SPTarkov.Server.Core.Utils.Cloners;
using Path = System.IO.Path;

var runtime = @"E:\SPT 4.1.X\SPT_Runtime";
AssemblyLoadContext.Default.Resolving += (_, name) => { var file = Path.Combine(runtime, name.Name + ".dll"); return File.Exists(file) ? AssemblyLoadContext.Default.LoadFromAssemblyPath(file) : null; };
return Checks.Run(runtime);

static class Checks
{
    static void Assert(bool condition, string message) { if (!condition) throw new Exception(message); }
    static T Read<T>(string file) => JsonSerializer.Deserialize<T>(File.ReadAllText(file), JsonUtil.JsonSerializerOptionsNoIndent)!;
    static void Reject(Action action, string description) { try { action(); } catch (InvalidDataException) { Console.WriteLine("PASS rejection: " + description); return; } throw new Exception("Expected rejection: " + description); }
    public static int Run(string runtime)
    {
        _ = new JsonUtil([new SPTarkov.Server.Core.Utils.Json.SptJsonConverterRegistrator()]);
        var db = Path.Combine(runtime, "SPT_Data", "database");
        var templates = new TemplateTable {
            Items = Read<Dictionary<MongoId, TemplateItem>>(Path.Combine(db, "templates", "items.json")),
            Handbook = Read<HandbookBase>(Path.Combine(db, "templates", "handbook.json")),
            Quests = Read<Dictionary<MongoId, Quest>>(Path.Combine(db, "templates", "quests.json")),
            Character = [], CustomisationStorage = [], Prestige = null!, RepeatableQuests = null!, Customization = Read<Dictionary<MongoId, CustomizationItem>>(Path.Combine(db, "templates", "customization.json")), Dialogue = null!, Profiles = [], Prices = [], DefaultEquipmentPresets = [], Achievements = [], CustomAchievements = [], LocationServices = null!
        };
        var globals = Read<GlobalTable>(Path.Combine(db, "globals.json"));
        var bots = new BotTable { Base = null!, Core = null!, Types = Directory.GetFiles(Path.Combine(db, "bots", "types"), "*.json").ToDictionary(f => Path.GetFileNameWithoutExtension(f), Read<BotType>) };
        var traders = new TradersTable();
        foreach (var folder in Directory.GetDirectories(Path.Combine(db, "traders"))) if (File.Exists(Path.Combine(folder,"base.json"))) {
            var baseTrader = Read<TraderBase>(Path.Combine(folder,"base.json"));
            traders[baseTrader.Id] = new Trader { Base = baseTrader, Assort = new() { Items = [], BarterScheme = [], LoyalLevelItems = [] }, QuestAssort = [], Dialogue = [] };
        }
        var locales = new LocaleTable { Global = [], Menu = [], Languages = [] };
        var cloner = new JsonCloner();
        var compiler = new ContentCompiler(templates, traders, bots, globals, locales, cloner);
        Assert(UniversalKeys.Kind("5448ba0b4bdc2d02308b456c",templates.Items)=="mechanical","Native key classification");
        Assert(UniversalKeys.Kind("5c94bbff86f7747ee735c08f",templates.Items)=="keycard","Native card classification");
        Assert(UniversalKeys.Kind("544fb25a4bdc2dfb738b4567",templates.Items)==null,"Bandage is not a key");
        foreach(var source in new[]{"5448ba0b4bdc2d02308b456c","5c94bbff86f7747ee735c08f"}){
            var keyDoc=new GenerationDocument{SchemaVersion=1,Items=[new(){Id=ContentCompiler.StableId("universal-key-test"),Revision=1,CloneFrom=source,Name="Universal test",ShortName="Test",Description="",Price=1,CanUnlockAllDoors=true}]};
            compiler.Prepare(keyDoc);keyDoc.Items[0].CloneFrom="544fb25a4bdc2dfb738b4567";
            Reject(()=>compiler.Prepare(keyDoc),"Non-key cannot unlock all doors");
        }
        var keyBridge=Path.GetFullPath(".test-output/key-runtime");Directory.CreateDirectory(keyBridge);
        BehaviorRegistry.Configure(keyBridge,new(){["test-key"]="mechanical",["test-card"]="keycard"});
        var keyRuntime=JsonNode.Parse(File.ReadAllText(Path.Combine(keyBridge,"behavior-runtime.json")))!;
        Assert(keyRuntime["universalKeys"]!["test-card"]!.GetValue<string>()=="keycard","Universal card runtime export");
        BehaviorRegistry.Record("test-profile",new(){Enabled=true,FriendlyChance=100});
        Assert(JsonNode.Parse(File.ReadAllText(Path.Combine(keyBridge,"behavior-runtime.json")))!["universalKeys"]!["test-key"]!.GetValue<string>()=="mechanical","Keys survive NPC runtime writes");
        Console.WriteLine("PASS: native key/card classification, compatible cloning and client runtime export.");

        var ids = Enumerable.Range(1, 8).Select(i => ContentCompiler.StableId("generation-integration-" + i)).ToArray();
        var itemId = ids[0]; var traderId = ids[1]; var questId = ids[2];
        var doc = new GenerationDocument {
            SchemaVersion = 1, Revision = 4,
            Items = [new() { Id = itemId, Revision = 1, CloneFrom = "544fb25a4bdc2dfb738b4567", Name = "Integration bandage", ShortName = "Test", Description = "Test only", Price = 1200, Overrides = new() { ["Weight"] = JsonSerializer.SerializeToElement(.2) } }],
            Bots = [new() { Id = ids[3], Revision = 1, Name = "Integration scav", Description = "Test only", BaseRole = "assault", Chance = 100, LevelMin = 15, LevelMax = 15, HealthMultiplier = 2, Names = ["Integration NPC"], Equipment = [] }],
            Traders = [new() { Id = traderId, Revision = 1, Name = "Integration trader", Nickname = "Test", Description = "Test only", CloneFrom = "54cb50c76803fa8b248b4571", Location = "Tarkov", Currency = "RUB", RefreshSeconds = 3600, Offers = [new() { Id = ids[4], ItemId = itemId, Price = 1000, Stock = 25, LoyaltyLevel = 1, QuestId = questId }, new() { Id = ids[7], ItemId = "5644bd2b4bdc2d3b4c8b4572", Price = 45000, Stock = 5, LoyaltyLevel = 1 }] }],
            Quests = [new() { Id = questId, Revision = 1, Name = "Integration task", Description = "Test only", TraderId = traderId, MinLevel = 1,
                Objectives = [new() { Id = ids[5], Type = "handover", ItemId = itemId, Count = 2 }, new() { Id = ContentCompiler.StableId("kill-objective"), Type = "kill", Target = "Savage", Location = "Woods", Count = 3 }, new() { Id = ContentCompiler.StableId("survive-objective"), Type = "survive", Count = 1 }],
                RewardXp = 1000, RewardRoubles = 10000, RewardStanding = .01, RewardItems = [new() { Id = ids[6], ItemId = itemId, Count = 1 }] }]
        };
        const string eTg="5c0e534186f7747fa1419867";
        var buffTable=globals.Configuration.Health.Effects.Stimulator.Buffs;
        var originalBuffKey=ContentCompiler.Node(templates.Items[eTg])["_props"]!["StimulatorBuffs"]!.GetValue<string>();
        var originalBuff=ContentCompiler.Node(buffTable[originalBuffKey]).ToJsonString();
        var editedEffects=JsonNode.Parse(originalBuff)!;
        editedEffects[0]!["Delay"]=180;
        editedEffects[0]!["Duration"]=510;
        editedEffects[0]!["Value"]=-420.5;
        var stim=new ItemDefinition {Id=ContentCompiler.StableId("inspect-stim-smoke"),Name="Inspect timeline eTG",ShortName="IE-eTG",Description="Isolated test",Price=42000,
            Revision=1,CloneFrom=eTg,StimEffects=JsonSerializer.SerializeToElement(editedEffects)};
        var checkStim=new GenerationDocument {SchemaVersion=1,Items=[stim]};
        var compiledStim=compiler.Prepare(checkStim);
        var personalized=ContentCompiler.Node(compiledStim.Items.Single().NewItem)["_props"]!["StimulatorBuffs"]!.GetValue<string>();
        Assert(personalized!=originalBuffKey&&!buffTable.ContainsKey(personalized),"Injector preflight does not change the registry");
        compiledStim.RegisterStimProfiles.Single()();
        var applied=ContentCompiler.Node(buffTable[personalized])[0]!;
        Assert(applied["Delay"]!.GetValue<double>()==180&&applied["Duration"]!.GetValue<double>()==510&&applied["Value"]!.GetValue<double>()==-420.5,"Clone effect precision");
        Assert(ContentCompiler.Node(buffTable[originalBuffKey]).ToJsonString()==originalBuff,"Original eTG effects changed");
        buffTable.Remove(personalized);
        Directory.CreateDirectory(".test-output");

        File.WriteAllText(".test-output/stim-effect-fixture.json",JsonSerializer.Serialize(stim,new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase}));
        stim.CloneFrom="59faff1d86f7746c51718c9c";
        Reject(()=>compiler.Prepare(checkStim),"Non-medical item without a native effect profile is rejected");
        Console.WriteLine("PASS: cloned injector has private native effect profile with exact delay, duration and strength.");
        var medicalSources=new[] {
            ("Medkit","544fb45d4bdc2dee738b4568"),("Painkillers","544fb37f4bdc2dee738b4567"),("Splint","544fb3364bdc2d34748b456a"),
            ("Surgical kit","5d02778e86f774203e7dedbe"),("Bandage","544fb25a4bdc2dfb738b4567"),("Tourniquet","5e831507ea0a7c419c2f9bd9")
        };
        var medicine=new GenerationDocument{SchemaVersion=1,
            Items=medicalSources.Select(entry=>new ItemDefinition{
                Id=ContentCompiler.StableId("medical-effect:"+entry.Item2),CloneFrom=entry.Item2,Name=entry.Item1+" timed effect test",ShortName=entry.Item1,
                Description="Disposable test fixture",Revision=1,Price=1000,StimEffects=JsonSerializer.SerializeToElement(editedEffects)
            }).ToList()};
        var compiledMedical=compiler.Prepare(medicine);
        Assert(compiledMedical.RegisterStimProfiles.Count==medicalSources.Length,"Every supported medicine gets a clone-only effect profile");
        foreach(var (candidate,index) in compiledMedical.Items.Select((x,i)=>(x,i))){
            var originalProps=ContentCompiler.Node(templates.Items[medicalSources[index].Item2])["_props"]!;
            var newProps=ContentCompiler.Node(candidate.NewItem)["_props"]!;
            foreach(var field in new[]{"effects_damage","effects_health","medUseTime","MaxHpResource","hpResourceRate","uses"})

                Assert(JsonNode.DeepEquals(originalProps[field],newProps[field]),"Medical treatment changed: "+field);
            var profileKey=newProps["StimulatorBuffs"]!.GetValue<string>();
            Assert(profileKey!=originalProps["StimulatorBuffs"]?.GetValue<string>()&&!buffTable.ContainsKey(profileKey),"Clone profile must not overwrite native or live data during preflight");
        }
        File.WriteAllText(".test-output/medical-effect-fixture.json",JsonSerializer.Serialize(medicine.Items,new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase}));
        Console.WriteLine("PASS: six medical classes preserve their treatment/resource data and get distinct, native timed effects.");
        var nativeId=ContentCompiler.StableId("native-advanced-task");
        var equipment="544fb25a4bdc2dfb738b4567";
        var zone=new SptGeneration.QuestCompatibility.QuestZoneDefinition {ZoneId="AdvSmokeVisit",ZoneName="Story test visit",ZoneLocation="factory4_day",ZoneType="visit",Scale=new(){X="3",Y="3",Z="3"}};
        var plant=new SptGeneration.QuestCompatibility.QuestZoneDefinition {ZoneId="AdvSmokePlant",ZoneName="Story test plant",ZoneLocation="factory4_day",ZoneType="placeitem",Scale=new(){X="3",Y="3",Z="3"}};
        var story=new JsonObject{
            ["id"]=nativeId,["traderId"]=traderId,["name"]="Advanced story integration",["description"]="Story test",["location"]="factory4_day",
            ["startedMessage"]="Story accepted",["successMessage"]="Story complete",
            ["requirements"]=new JsonObject{["playerLevel"]=1,["previousQuest"]=questId,["previousQuestDelaySeconds"]=180},
            ["objectives"]=new JsonArray(
                new JsonObject{["id"]="visit",["type"]="zone_visit",["location"]="factory4_day",["zoneId"]=zone.ZoneId,["description"]="Find the zone"},
                new JsonObject{["id"]="find",["type"]="find_item",["itemTpl"]=equipment,["handoverAfterFind"]=true,["visibilityPrerequisites"]=new JsonArray("visit")},
                new JsonObject{["id"]="leave",["type"]="leave_item_at_location",["zoneId"]=plant.ZoneId,["itemTpl"]=equipment,["location"]="factory4_day",["plantTime"]=12},
                new JsonObject{["id"]="mark",["type"]="zone_place_item",["zoneId"]=plant.ZoneId,["plantItemTpl"]=equipment,["location"]="factory4_day"},

                new JsonObject{["type"]="kill_enemy",["target"]="Any",["oneSessionOnly"]=true,["count"]=2,["location"]="factory4_day"},
                new JsonObject{["type"]="extract_location",["location"]="factory4_day"}),
            ["rewards"]=new JsonObject{["xp"]=120,["stashRows"]=2,["money"]=new JsonObject{["currency"]="RUB",["amount"]=500,["hidden"]=true},
                ["initialEquipment"]=new JsonArray(new JsonObject{["itemTpl"]=equipment,["count"]=1}),
                ["skills"]=new JsonArray(new JsonObject{["name"]="Strength",["points"]=100})}
        };
        var advanced=new QuestDefinition{Id=nativeId,TraderId=traderId,Name="Advanced story integration",Description="Story test",Revision=1,MinLevel=1,
            PreviousQuestId=questId,TraderGenStory=JsonSerializer.SerializeToElement(story),TraderGenZones=[zone,plant]};
        doc.Quests.Add(advanced);
        var advancedResult=compiler.Prepare(doc).Quests.Last();
        var jsonQuest=ContentCompiler.Node(advancedResult.NewQuest);
        var start=jsonQuest["conditions"]!["AvailableForStart"]!.AsArray();
        Assert(start[1]!["availableAfter"]!.GetValue<double>()==180,"Delayed unlock retained");
        var finish=jsonQuest["conditions"]!["AvailableForFinish"]!.AsArray();
        Assert(finish.Count==7,"Find plus paired hand-in retained");
        var raw=finish.ToJsonString();
        foreach(var marker in new[]{"CompleteCondition","VisitPlace","HandoverItem","FindItem","LeaveItemAtLocation","PlaceBeacon","oneSessionOnly","AdvSmokeVisit","AdvSmokePlant"})
            Assert(raw.Contains(marker),"Missing advanced condition "+marker);
        var rewardData=jsonQuest["rewards"]!;
        Assert(rewardData["Started"]!.AsArray().Count==1,"Starter reward was not retained");
        Assert(rewardData["Success"]!.ToJsonString().Contains("StashRows")&&rewardData["Success"]!.ToJsonString().Contains("Skill"),"Advanced rewards missing");
        Assert(advancedResult.Locales["en"][nativeId+" startedMessageText"]=="Story accepted","Custom dialogue retained");
        Assert(ContentCompiler.Node(compiler.Prepare(doc).Quests.Last().NewQuest).ToJsonString()==jsonQuest.ToJsonString(),"Quest reward IDs are not stable");
        Directory.CreateDirectory(".test-output");
        File.WriteAllText(".test-output/advanced-story-quest.json",JsonSerializer.Serialize(advanced,new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase}));

        story["objectives"]![1]!["itemTpl"]="111111111111111111111111";advanced.TraderGenStory=JsonSerializer.SerializeToElement(story);
        Reject(()=>compiler.Prepare(doc),"Advanced quest with missing item template");
        doc.Quests.Remove(advanced);
        Console.WriteLine("PASS: advanced native quest conditions, delayed unlock, objective visibility, starter rewards, skills, stash and dialogue.");
        var originalItem = ContentCompiler.Node(templates.Items[doc.Items[0].CloneFrom]).ToJsonString();
        doc.Bots[0].Appearance = new() { Body = "5cde95d97d6c8b647a3769b0", Feet = "5cde95c37d6c8b0474535da7", Hands = "5cde95fa7d6c8b04737c2d13" };
        doc.Bots[0].Appearance.Feet = templates.Customization.Values.First(c => c.Properties?.BodyPart == "Feet" && c.Properties.Side?.Contains("Bear") == true).Id.ToString();
        var originalBot = ContentCompiler.Node(bots.Types["assault"]).ToJsonString();
        var originalTrader = ContentCompiler.Node(traders[doc.Traders[0].CloneFrom]).ToJsonString();
        var inherited = compiler.Prepare(doc);
        var baseTiers = ContentCompiler.Node(traders[doc.Traders[0].CloneFrom].Base.LoyaltyLevels);
        Assert(System.Text.Json.Nodes.JsonNode.DeepEquals(baseTiers, ContentCompiler.Node(inherited.Traders[0].Trader.Base.LoyaltyLevels)), "Unedited loyalty tiers must carry over unchanged.");
        doc.Traders[0].LoyaltyOverrides[2] = new() { MinLevel = 16, MinSalesSum = 654321, MinStanding = .27, BuyPriceCoef = 31, InsurancePriceCoef = 12 };
        doc.Traders[0].LoyaltyOverrides[5] = doc.Traders[0].LoyaltyOverrides[2];
        Reject(() => compiler.Prepare(doc), "unsupported loyalty tier");
        doc.Traders[0].LoyaltyOverrides.Remove(5);
        var prepared = compiler.Prepare(doc);
        var effectiveTiers = ContentCompiler.Node(prepared.Traders[0].Trader.Base.LoyaltyLevels);
        var second = effectiveTiers[1]!;
        Assert(second["minLevel"]!.GetValue<int>() == 16 && second["minSalesSum"]!.GetValue<long>() == 654321 && Math.Abs(second["minStanding"]!.GetValue<double>() - .27) < .0001 && second["buy_price_coef"]!.GetValue<int>() == 31 && second["insurance_price_coef"]!.GetValue<int>() == 12, "All five loyalty fields must reach the native trader.");
        Assert(System.Text.Json.Nodes.JsonNode.DeepEquals(baseTiers[0], effectiveTiers[0]) && System.Text.Json.Nodes.JsonNode.DeepEquals(baseTiers[2], effectiveTiers[2]), "Unchanged tiers must remain inherited.");
        Console.WriteLine("PASS: editable tier compiles into native SPT, untouched tiers inherit, unsupported tier rejected.");
        Assert(prepared.Items.Count == 1 && prepared.Traders.Count == 1 && prepared.Quests.Count == 1, "All native candidates must compile.");
        Assert(prepared.Items[0].AddToHandbook && prepared.Items[0].NewItem.Id == itemId, "Item must have its own handbook ID.");
        var therapistId="54cb57776803fa99248b456e";
        var sellDoc=new GenerationDocument{Items=[new(){Id=itemId,Economy=new(){ReferencePrice=1200,PlayerSellTraderIds=[therapistId]}}]};
        var sellTraders=new TradersTable {
            [new(therapistId)]=cloner.Clone(traders[new MongoId(therapistId)])!,
            [new(doc.Traders[0].CloneFrom)]=cloner.Clone(traders[new MongoId(doc.Traders[0].CloneFrom)])!
        };
        ItemEconomy.ApplyPlayerSellRules(sellDoc,sellTraders);
        Assert(sellTraders[new MongoId(therapistId)].Base.ItemsBuy.IdList.Contains(new(itemId)),"Selected trader must explicitly buy the custom item.");
        Assert(!sellTraders[new MongoId(therapistId)].Base.ItemsBuyProhibited.IdList.Contains(new(itemId)),"Selected trader must not prohibit the custom item.");
        Assert(sellTraders[new MongoId(doc.Traders[0].CloneFrom)].Base.ItemsBuyProhibited.IdList.Contains(new(itemId)),"Other traders must refuse the custom item even if they buy its category.");
        Assert(!traders[new MongoId(therapistId)].Base.ItemsBuy.IdList.Contains(new(itemId)),"Original trader tables must remain untouched during preflight.");
        doc.Items[0].Economy=new(){ReferencePrice=1200,PlayerSellTraderIds=[therapistId]};compiler.Prepare(doc);
        doc.Items[0].Economy.PlayerSellTraderIds=["000000000000000000000000"];
        Reject(()=>compiler.Prepare(doc),"Unknown player sell trader");doc.Items[0].Economy=null;
        Console.WriteLine("PASS: selected trader buys the custom clone; others prohibit it; original item and trader tables are unchanged.");
        doc.Items[0].Asset=new(){Sha256=new string('a',64),BundleKey="sptgen/test.bundle",Prefab="assets/test.prefab",UnityVersion="2022.3.43f1"};
        var withAsset=compiler.Prepare(doc);Assert(withAsset.Items[0].NewItem.Properties!.Prefab!.Path=="sptgen/test.bundle","Custom model path must compile into the cloned item.");
        Assert(ContentCompiler.Node(templates.Items[doc.Items[0].CloneFrom]).ToJsonString()==originalItem,"Custom model must not replace the original item.");
        doc.Items[0].Asset.Dependencies=[new(){Sha256=new string('b',64),BundleKey="sptgen/colors.bundle",DependencyKeys=["shaders","cubemaps"]}];compiler.Prepare(doc);doc.Items[0].Asset.Dependencies[0].BundleKey="../outside.bundle";Reject(()=>compiler.Prepare(doc),"recolor dependency traversal");doc.Items[0].Asset.Dependencies=null;
        doc.Items[0].Asset.BundleKey="../outside.bundle";Reject(()=>compiler.Prepare(doc),"custom bundle path traversal");doc.Items[0].Asset=null;
        var backpackSource="5df8a4d786f77412672a1e3b";var originalClone=doc.Items[0].CloneFrom;doc.Items[0].CloneFrom=backpackSource;doc.Items[0].Asset=new(){Sha256=new string('a',64),BundleKey="sptgen/backpack.bundle",Prefab="assets/backpack.prefab",UnityVersion="2022.3.43f1",Dependencies=[]};
        Reject(()=>compiler.Prepare(doc),"unverified backpack model replacement");doc.Items[0].Asset.Kind="recolor";doc.Items[0].Asset.SourceId=backpackSource;doc.Items[0].Asset.SourceBundle=templates.Items[backpackSource].Properties!.Prefab!.Path;
        var backpackCandidate=compiler.Prepare(doc).Items[0].NewItem;Assert(ContentCompiler.Node(backpackCandidate.Properties!.Grids).ToJsonString()==ContentCompiler.Node(templates.Items[backpackSource].Properties!.Grids).ToJsonString(),"Backpack recolor must preserve storage grids.");Assert(backpackCandidate.Parent==templates.Items[backpackSource].Parent,"Backpack recolor must retain its equipment category.");doc.Items[0].Asset=null;doc.Items[0].CloneFrom=originalClone;
        var assort = prepared.Traders[0].Trader.Assort;
        Assert(assort.Items.Count > 3, "Weapon offers must include default attachments.");
        Assert(assort.Items.Select(i => i.Id).Distinct().Count() == assort.Items.Count, "Attachment IDs must be unique.");
        Assert(prepared.Traders[0].Trader.QuestAssort["success"][new(ids[4])] == questId, "Quest unlock must point to its own assort.");
        Assert(prepared.Quests[0].NewQuest.Conditions.AvailableForFinish.Count == 3, "All objective types must compile into native conditions.");
        var visitId = "sptgen_0123456789abcdef0123456789abcdef";
        var visit = new ObjectiveDefinition { Id = ContentCompiler.StableId("visit-objective"), Type = "visit", Count = 1, ZoneId = visitId, ZoneName = "Workshop entrance" };
        doc.Quests[0].Objectives.Add(visit);
        var visitQuest = compiler.Prepare(doc).Quests[0];
        var visitCondition = ContentCompiler.Node(visitQuest.NewQuest.Conditions.AvailableForFinish)[3]!;
        var visitCounter = visitCondition["counter"]!["conditions"]![0]!;
        Assert(visitCondition["type"]!.GetValue<string>() == "Exploration" && visitCounter["conditionType"]!.GetValue<string>() == "VisitPlace" &&
            visitCounter["target"]!.GetValue<string>() == visitId, "The native VisitPlace counter must use the exact WTT trigger ID.");
        Assert(visitQuest.Locales.Values.First()[visit.Id] == "Visit Workshop entrance", "The objective should use the user’s zone name.");
        visit.Count = 2;
        Reject(() => compiler.Prepare(doc), "invalid repeatable visit objective");
        doc.Quests[0].Objectives.Remove(visit);
        Assert(prepared.Quests[0].NewQuest.Rewards["Success"].Count == 4, "XP, standing, item, and money rewards must compile.");
        Assert(ContentCompiler.Node(templates.Items[doc.Items[0].CloneFrom]).ToJsonString() == originalItem && ContentCompiler.Node(traders[doc.Traders[0].CloneFrom]).ToJsonString() == originalTrader, "Preflight must not mutate stock data.");
        Console.WriteLine("PASS: actual SPT 4.1.6 models, item clone, independent trader, assembled weapon, quest unlock, all objectives and rewards, read-only preflight.");
        var gearTemplate = bots.Types["assault"]!;
        var gearKey = gearTemplate.BotInventory.Mods.Keys.First(key => gearTemplate.BotInventory.Mods[key].Count > 0);
        var customGear = ContentCompiler.StableId("custom-gear-clone");
        var sourcePool = ContentCompiler.Node(gearTemplate.BotInventory.Mods[gearKey]).ToJsonString();
        doc.Bots[0].Equipment["FirstPrimaryWeapon"] = [customGear];
        BotPresetPatch.Configure(doc.Bots, cloner, globals, new Dictionary<string,string> { [customGear] = gearKey.ToString() }, bots);
        Assert(BotPresetPatch.Select("assault", "woods", true, 0) is null, "Player scavs must be excluded.");
        Assert(BotPresetPatch.Select("bear", "woods", false, 0) is null, "Unrelated roles must be unchanged.");
        var aliasDefinition = new BotDefinition { BaseRole = "usec", Chance = 100 };
        BotPresetPatch.Configure([aliasDefinition], cloner, globals);
        Assert(ReferenceEquals(BotPresetPatch.Select("pmcUSEC", "woods", false, 0), aliasDefinition), "PMC requests must resolve to the usec template.");
        aliasDefinition.BaseRole = "bear";
        Assert(ReferenceEquals(BotPresetPatch.Select("pmcBEAR", "woods", false, 0), aliasDefinition), "PMC requests must resolve to the bear template.");
        BotPresetPatch.Configure(doc.Bots, cloner, globals, new Dictionary<string,string> { [customGear] = gearKey.ToString() }, bots);
        var botTemplate = bots.Types["assault"];
        BotPresetPatch.Prefix(ref botTemplate, new() { Role = "assault", Location = "woods" }, out var selected);
        Assert(selected != null && !ReferenceEquals(botTemplate, bots.Types["assault"]), "Bot template must be cloned.");
        Assert(botTemplate.BotAppearance.Body.ContainsKey(new(doc.Bots[0].Appearance!.Body!)) && botTemplate.BotAppearance.Feet.ContainsKey(new(doc.Bots[0].Appearance.Feet!)), "Scav presets must accept clothing from other factions.");
        Assert(botTemplate.BotInventory.Mods.ContainsKey(customGear), "Custom equipment must inherit a source attachment pool.");
        Assert(ContentCompiler.Node(gearTemplate.BotInventory.Mods[gearKey]).ToJsonString() == sourcePool, "Source attachment pools must remain unchanged.");
        var generated = new BotBase { Info = new() { Nickname = "stock", Level = 1 }, Health = new() { BodyParts = new() { ["Head"] = new() { Health = new() { Maximum = 35, Current = 35 } } } } };
        generated.Customization = new();
        BotPresetPatch.Postfix(generated, selected);
        Assert(generated.Customization.Body == doc.Bots[0].Appearance!.Body && generated.Customization.Feet == doc.Bots[0].Appearance.Feet && generated.Customization.Hands == doc.Bots[0].Appearance.Hands, "Saved clothing must reach the generated game profile.");
        Assert(generated.Info.Nickname == "Integration NPC" && generated.Info.Level == 15 && generated.Health.BodyParts["Head"].Health.Maximum == 70, "Bot customization failed.");
        Assert(ContentCompiler.Node(bots.Types["assault"]).ToJsonString() == originalBot, "Stock bots must be unchanged.");
        BotPresetPatch.Enable();
        Console.WriteLine("PASS: bot selection, player-scav exclusion, independent clone, name/level/health customization, Harmony target patch.");
        doc.Bots[0].Equipment.Clear();
        doc.Bots[0].Equipment["Headwear"] = [];
        compiler.Prepare(doc);
        var emptyTemplate=bots.Types["assault"];
        BotPresetPatch.Configure(doc.Bots,cloner,globals,null,bots,templates);
        BotPresetPatch.Prefix(ref emptyTemplate,new(){Role="assault",Location="woods"},out _);
        Assert(emptyTemplate.BotChances.EquipmentChances["Headwear"]==0,"Cleared slots must disable native equipment chance.");
        string emptyRoot=ContentCompiler.StableId("empty-root"),helmetId=ContentCompiler.StableId("removed-helmet"),visorId=ContentCompiler.StableId("removed-visor"),keepId=ContentCompiler.StableId("retained-gear");
        var clearedBot=new BotBase{Inventory=new(){Equipment=new(emptyRoot),Items=[new(){Id=new(helmetId),Template=new("5645bc214bdc2d363b8b4571"),ParentId=emptyRoot,SlotId="Headwear"},new(){Id=new(visorId),Template=new("5645bc214bdc2d363b8b4571"),ParentId=helmetId,SlotId="mod_equipment"},new(){Id=new(keepId),Template=new("5645bc214bdc2d363b8b4571"),ParentId=emptyRoot,SlotId="Backpack"}]}};
        BotPresetPatch.RemoveEquipmentSlots(clearedBot,["Headwear"]);
        Assert(clearedBot.Inventory.Items.Count==1&&clearedBot.Inventory.Items[0].Id==keepId,"Clearing gear must remove its attachment subtree while retaining other equipment.");
        Console.WriteLine("PASS: empty slots compile, disable native chances, and remove generated gear and descendants without refilling or changing stock pools.");
        doc.Bots[0].Equipment.Clear();
        var gunFixtures = JsonSerializer.Deserialize<WeaponFixtures>(File.ReadAllText(Path.GetFullPath(".test-output/weapon-build-fixtures.json")), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        var weaponCompiler = new WeaponBuildCompiler(templates);
        var looseBuild = gunFixtures.Glock;
        JsonElement WeaponPoint(WeaponBuildDefinition build) => JsonSerializer.SerializeToElement(new {
            id = "factory-placement", kind = "loot", sourceId = build.BaseId, minQuantity = 1, maxQuantity = 1, weaponBuild = build
        }, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        var testPlacement = new RaidPlacement { Id = "factory-loose-glock", Kind = "loot", SourceId = looseBuild.BaseId,
            X = 5, Y = 6, Z = 7, Yaw = 90, UseGravity = false };
        var weaponPoint = WeaponPoint(looseBuild);
        RaidWeaponSpawns.Validate(weaponPoint, templates);
        var looseGun = RaidWeaponSpawns.BuildLoot(testPlacement, globals, weaponPoint, templates)!;
        var looseItems = looseGun.Items!.ToArray();
        var looseRoot = looseItems.Single(i => i.ParentId == null);
        Assert(looseGun.Root == looseRoot.Id.ToString() && looseRoot.Template == looseBuild.BaseId && looseRoot.SlotId == null,
            "The assembled weapon must be a native loose item root, not an equipped item.");
        var looseByPath = new Dictionary<string, string>() { ["root"] = looseRoot.Id.ToString() };
        foreach (var part in looseBuild.Parts.OrderBy(part => part.Parent.Count(c => c == '/'))) {
            var decodedPart = looseItems.Single(item => item.ParentId == looseByPath[part.Parent] && item.SlotId == part.Slot);
            Assert(decodedPart.Template == part.Tpl, "A loose gun attachment was replaced by a factory part.");
            looseByPath[part.Parent + "/" + part.Slot] = decodedPart.Id.ToString();
        }
        Assert(looseItems.Any(i => i.Template == looseBuild.AmmoId && i.SlotId == "cartridges" && i.Upd?.StackObjectsCount > 0),
            "Native spawn graph must retain the authored loaded ammunition.");
        var mutated = JsonSerializer.Deserialize<WeaponBuildDefinition>(JsonSerializer.Serialize(looseBuild))!;
        mutated.Parts.First(p => p.Slot == "mod_barrel").Tpl = gunFixtures.WrongBarrel;
        Reject(() => RaidWeaponSpawns.BuildLoot(testPlacement, globals, WeaponPoint(mutated), templates), "invalid loose weapon must not fall back to a factory preset");
        weaponCompiler.Validate(gunFixtures.Axmc, "FirstPrimaryWeapon");
        RaidWeaponSpawns.Validate(WeaponPoint(gunFixtures.Axmc), templates);
        Reject(() => weaponCompiler.Validate(gunFixtures.InvalidRail, "FirstPrimaryWeapon"), "non-rail item in nested rail slot");
        Reject(() => RaidWeaponSpawns.Validate(WeaponPoint(gunFixtures.InvalidRail), templates), "invalid nested rail item in a raid pack");
        Reject(() => RaidWeaponSpawns.BuildLoot(testPlacement, globals, WeaponPoint(gunFixtures.InvalidRail), templates), "invalid nested rail loot must not spawn");
        Console.WriteLine("PASS: authored weapon resolves as one loose-loot root with exact attachments and ammo; an incompatible nested rail item is rejected in both workflows.");

        foreach (var entry in gunFixtures.All) {
            // This harness loads the stock database; mod snapshot builds are covered by the catalog checks.
            if(!templates.Items.ContainsKey(new(entry.Build.BaseId)))continue;
            weaponCompiler.Validate(entry.Build, entry.Slot);
            var graph = weaponCompiler.Create(entry.Build, entry.Slot, ContentCompiler.StableId("test-equipment"));
            Assert(graph.Count >= entry.Build.Parts.Count + 1 && graph.Select(i => i.Id).Distinct().Count() == graph.Count, "Weapon graph IDs must be unique.");
            Assert(graph.Count(i => i.Template == entry.Build.BaseId && i.SlotId == entry.Slot) == 1, "Each graph must have exactly one equipped base.");
            foreach (var item in graph) {
                var slots = ContentCompiler.Node(templates.Items[item.Template].Properties!)["Slots"] as JsonArray;
                if (slots == null) continue;
                foreach (var chamber in slots.Where(s => s?["_name"]?.GetValue<string>().StartsWith("camora_") == true))
                    Assert(graph.Any(i => i.ParentId == item.Id.ToString() && i.SlotId == chamber!["_name"]!.GetValue<string>() && i.Upd?.StackObjectsCount == 1), "Revolver and cylinder chambers must be loaded.");
            }
        }
        doc.Bots[0].WeaponBuilds = new() { ["FirstPrimaryWeapon"] = gunFixtures.M4, ["Holster"] = gunFixtures.Glock };
        compiler.Prepare(doc);
        var equipmentRoot = ContentCompiler.StableId("test-equipment-root"); var oldGun = ContentCompiler.StableId("old-gun");
        generated.Inventory = new() { Equipment = new(equipmentRoot), Items = [new() { Id = new(equipmentRoot), Template = new("55d7217a4bdc2d86028b456d") }, new() { Id = new(oldGun), Template = new("5644bd2b4bdc2d3b4c8b4572"), ParentId = equipmentRoot, SlotId = "FirstPrimaryWeapon" }, new() { Id = new(ContentCompiler.StableId("old-attachment")), Template = new(gunFixtures.WrongBarrel), ParentId = oldGun, SlotId = "mod_barrel" }] };
        BotPresetPatch.Configure(doc.Bots, cloner, globals, null, bots, templates);
        BotPresetPatch.Postfix(generated, doc.Bots[0]);
        Assert(!generated.Inventory.Items.Any(i => i.Id == oldGun || i.ParentId == oldGun), "Old weapon descendants must be removed.");
        Assert(generated.Inventory.Items.Any(i => i.Template == gunFixtures.M4.BaseId && i.SlotId == "FirstPrimaryWeapon") && generated.Inventory.Items.Any(i => i.Template == gunFixtures.Glock.BaseId && i.SlotId == "Holster"), "Authored guns must reach both equipment slots.");
        Assert(generated.Inventory.Items.Any(i => i.Template == gunFixtures.M4.AmmoId && i.SlotId == "cartridges" && i.Upd?.StackObjectsCount > 0), "The authored weapon must contain loaded compatible ammunition.");
        var roots = generated.Inventory.Items.Where(i => i.ParentId == equipmentRoot).ToDictionary(i => i.SlotId!);
        var m4Root = roots["FirstPrimaryWeapon"];
        Assert(m4Root.Upd?.Repairable?.Durability > 0 && m4Root.Upd.FireMode != null, "Weapon durability and fire mode must be initialized.");
        var packed = new InventoryContentDefinition {ContainerId="5df8a4d786f77412672a1e3b",Items=[new(){Id=ContentCompiler.StableId("packed-bandage"),Tpl="544fb25a4bdc2dfb738b4567",Grid="main",X=0,Y=0,Count=1},new(){Id=ContentCompiler.StableId("packed-ammo"),Tpl=gunFixtures.M4.AmmoId,Grid="main",X=1,Y=0,Count=20},new(){Id=ContentCompiler.StableId("packed-custom-item"),Tpl=itemId,Grid="main",X=2,Y=0,Count=1}]};
        doc.Bots[0].InventoryContents["Backpack"]=packed;compiler.Prepare(doc);
        var contentsCompiler=new InventoryContentCompiler(templates,doc.Items);contentsCompiler.Apply(generated,doc.Bots[0].InventoryContents);
        var bag=generated.Inventory.Items.Single(i=>i.ParentId==equipmentRoot&&i.SlotId=="Backpack");
        Assert(bag.Template==packed.ContainerId,"Authored contents must pin the chosen container.");
        var packedItems=generated.Inventory.Items.Where(i=>i.ParentId==bag.Id.ToString()&&i.SlotId=="main").ToList();
        Assert(packedItems.Count==3&&packedItems.Any(i=>i.Template==itemId)&&packedItems.Single(i=>i.Template==gunFixtures.M4.AmmoId).Upd!.StackObjectsCount==20,"Exact stacks and custom items must be packed into the chosen grid.");
        Assert(ContentCompiler.Node(packedItems.Single(i=>i.Template==itemId).Location!)["x"]!.GetValue<int>()==2,"Grid coordinates must reach the generated profile.");
        Assert(generated.Inventory.Items.Any(i=>i.Id==m4Root.Id),"Packing a backpack must retain equipped weapons.");
        var badContents=new InventoryContentDefinition{ContainerId=packed.ContainerId,Items=[packed.Items[0],new(){Id=ContentCompiler.StableId("overlap-item"),Tpl=packed.Items[0].Tpl,Grid="main",X=0,Y=0,Count=1}]};Reject(()=>contentsCompiler.Validate("Backpack",badContents),"overlapping grid items");
        badContents.Items[1].X=6;Reject(()=>contentsCompiler.Validate("Backpack",badContents),"out-of-bounds grid items");
        badContents.Items[1].X=3;badContents.Items[1].Count=2;Reject(()=>contentsCompiler.Validate("Backpack",badContents),"invalid grid stack size");
        packed.Items=[];contentsCompiler.Apply(generated,doc.Bots[0].InventoryContents);Assert(!generated.Inventory.Items.Any(i=>i.ParentId==bag.Id.ToString()&&i.SlotId=="main"),"An authored empty container must not retain generated loot.");
        packed.Items=[new(){Id=ContentCompiler.StableId("live-server-bandage"),Tpl="544fb25a4bdc2dfb738b4567",Grid="main",X=0,Y=0,Count=1}];
        doc.Bots[0].InventoryContents["Pockets"]=new(){ContainerId="627a4e6b255f7527fb05a0f6",Items=[new(){Id=ContentCompiler.StableId("special-marker"),Tpl="666b11055a706400b717cfa5",Grid="SpecialSlot1",Count=1}]};
        compiler.Prepare(doc);contentsCompiler.Apply(generated,doc.Bots[0].InventoryContents);
        Assert(generated.Inventory.Items.Any(i=>i.Template=="666b11055a706400b717cfa5"&&i.SlotId=="SpecialSlot1"&&i.Location==null),"Special-slot items must use native slot addresses without grid coordinates.");
        var protection=new ArmorContentCompiler(templates);
        var gearIds=bots.Types.Values.SelectMany(b=>b.BotInventory.Equipment).Where(p=>new[]{"ArmorVest","Headwear","TacticalVest"}.Contains(p.Key.ToString())).SelectMany(p=>p.Value.Keys).Distinct().ToList();
        int filled=0;
        foreach(var gearId in gearIds){
            var gearBot=new BotBase{Inventory=new(){Equipment=new(equipmentRoot),Items=[new(){Id=new(ContentCompiler.StableId("armor-check:"+gearId)),Template=gearId,ParentId=equipmentRoot,SlotId="ArmorVest"}]}};
            protection.Apply(gearBot);var first=gearBot.Inventory.Items.Select(i=>i.Id.ToString()).ToList();protection.Apply(gearBot);
            Assert(first.SequenceEqual(gearBot.Inventory.Items.Select(i=>i.Id.ToString())),"Armor population must be stable without duplicate inserts.");
            foreach(var insert in gearBot.Inventory.Items.Skip(1)){Assert(templates.Items[insert.Template].Properties!=null && insert.Upd?.Repairable?.Durability>0,"Inserted protection must have native durability.");filled++;}
        }
        Assert(filled>100,"Native armor and helmets must receive protection components.");
        doc.Bots[0].Health["Head"]=123;generated.Health.BodyParts["Head"].Health.Maximum=35;BotPresetPatch.Postfix(generated,doc.Bots[0]);Assert(generated.Health.BodyParts["Head"].Health.Maximum==123,"Explicit head HP must override the legacy multiplier.");doc.Bots[0].Health.Clear();
        var storageNode=ContentCompiler.Node(templates.Items["5df8a4d786f77412672a1e3b"].Properties!);ContentCompiler.ApplyGridSizes(storageNode,new(){GridSizes=new(){["main"]=new(){Width=8,Height=10}}});Assert(storageNode["Grids"]![0]!["_props"]!["cellsH"]!.GetValue<int>()==8,"Storage cells must change independently of the footprint.");
        Console.WriteLine($"PASS: {gearIds.Count} native armor/helmet/rig templates, {filled} populated protection components, idempotent inserts, per-limb HP and container dimensions.");
        Console.WriteLine("PASS: pinned native backpack grids, exact coordinates/stacks, custom items, retained weapons and explicit empty contents.");
        Console.WriteLine($"PASS: {gunFixtures.All.Count} real factory builds compile to equipped item graphs; exact M4/Glock parts, loaded ammo, durability, fire mode and old-weapon subtree replacement.");
        var bridgeDir=Path.GetFullPath(".test-output/behavior-bridge-check");Directory.CreateDirectory(bridgeDir);BehaviorRegistry.Configure(bridgeDir);
        BehaviorRegistry.Record("friendly-profile",new(){Enabled=true,FriendlyChance=100});BehaviorRegistry.Record("hostile-profile",new(){Enabled=true,FriendlyChance=0});BehaviorRegistry.Record("friendly-profile",new(){Enabled=true,FriendlyChance=0});
        var bridge=JsonNode.Parse(File.ReadAllText(Path.Combine(bridgeDir,"behavior-runtime.json")))!;Assert(bridge["schemaVersion"]!.GetValue<int>()==1&&bridge["entries"]!["friendly-profile"]!["friendlyRoll"]!.GetValue<bool>()&&!bridge["entries"]!["hostile-profile"]!["friendlyRoll"]!.GetValue<bool>(),"Friendly rolls must honor 0/100 and remain fixed per profile.");
        doc.Bots[0].Behavior=new(){Enabled=true,FriendlyChance=100,ForgivenessSeconds=90};compiler.Prepare(doc);doc.Bots[0].Behavior=null;
        Console.WriteLine("PASS: generated-profile behavior registry, stable friendliness rolls, 0/100 endpoints and native policy preflight.");
        var follower=new BotDefinition { Id=ContentCompiler.StableId("test-follower"),Revision=1,Name="Follower",BaseRole="bear",LeaderId=doc.Bots[0].Id,Chance=100,LevelMin=1,LevelMax=2,HealthMultiplier=1 };
        doc.Bots.Add(follower);compiler.Prepare(doc);
        BotPresetPatch.Configure(doc.Bots,cloner,globals,null,bots,templates);
        Assert(BotPresetPatch.Select("pmcBEAR","woods",false,0)==null,"Followers must not replace independently generated bots.");
        follower.BaseRole=doc.Bots[0].BaseRole;Reject(()=>compiler.Prepare(doc),"leader base cannot be a follower");follower.BaseRole="bear";
        follower.LeaderId=follower.Id;Reject(()=>compiler.Prepare(doc),"self or nested follower leader");follower.LeaderId=doc.Bots[0].Id;
        var voice=templates.Customization.Values.First(v=>v.Parent.ToString()=="5fc100cf95572123ae738483").Id.ToString();
        follower.Voice=voice;compiler.Prepare(doc);var followerProfile=new BotBase { Info=new(){Nickname="Original",Level=1},Customization=new() };
        BotPresetPatch.Postfix(followerProfile,follower);Assert(followerProfile.Customization.Voice==voice,"Voice override must reach the native follower profile.");
        BehaviorRegistry.Squad("leader-serialization-test",[followerProfile]);
        var squadBridge=JsonNode.Parse(File.ReadAllText(Path.Combine(bridgeDir,"behavior-runtime.json")))!;
        Assert(squadBridge["squads"]!["leader-serialization-test"]![0]!["Customization"]!["Voice"]!.GetValue<string>()==voice,"Squad bridge must preserve native profile and voice serialization.");
        var relationshipLeader=ContentCompiler.StableId("relationship-leader");followerProfile.Id=new(ContentCompiler.StableId("relationship-follower"));
        BehaviorRegistry.Record(relationshipLeader,new(){Enabled=true,FriendlyChance=50,ForgivenessSeconds=123});
        BehaviorRegistry.Record(followerProfile.Id.ToString(),new(){Enabled=true,FriendlyChance=0,ForgivenessSeconds=1});
        BehaviorRegistry.Squad(relationshipLeader,[followerProfile]);
        var inheritedBridge=JsonNode.Parse(File.ReadAllText(Path.Combine(bridgeDir,"behavior-runtime.json")))!;
        Assert(inheritedBridge["entries"]![relationshipLeader]!.ToJsonString()==inheritedBridge["entries"]![followerProfile.Id.ToString()]!.ToJsonString(),"Follower policy and friendliness result must be identical to the leader, replacing stale independent rules.");
        Assert(!inheritedBridge["entries"]![relationshipLeader]!["offerMeds"]!.GetValue<bool>(), "Existing bot policies must not opt into aid by default.");
        var medicLeader=ContentCompiler.StableId("aid-leader");
        BehaviorRegistry.Record(medicLeader,new(){Enabled=true,FriendlyChance=100,OfferMeds=true});
        BehaviorRegistry.Squad(medicLeader,[followerProfile],[false]);
        var aidBridge=JsonNode.Parse(File.ReadAllText(Path.Combine(bridgeDir,"behavior-runtime.json")))!["entries"]!;
        Assert(aidBridge[medicLeader]!["offerMeds"]!.GetValue<bool>() && !aidBridge[followerProfile.Id.ToString()]!["offerMeds"]!.GetValue<bool>(), "Aid must not spread from a leader to an opted-out follower.");
        BehaviorRegistry.Squad(medicLeader,[followerProfile],[true]);
        aidBridge=JsonNode.Parse(File.ReadAllText(Path.Combine(bridgeDir,"behavior-runtime.json")))!["entries"]!;
        Assert(aidBridge[followerProfile.Id.ToString()]!["offerMeds"]!.GetValue<bool>() && aidBridge[followerProfile.Id.ToString()]!["friendlyRoll"]!.GetValue<bool>(), "An opted-in follower keeps its own aid setting but shares the leader roll.");
        Console.WriteLine("PASS: server bridge preserves the per-bot aid opt-in, including separate follower opt-ins.");
        BehaviorRegistry.Squad("leader-without-custom-behavior",[followerProfile]);
        inheritedBridge=JsonNode.Parse(File.ReadAllText(Path.Combine(bridgeDir,"behavior-runtime.json")))!;
        Assert(inheritedBridge["entries"]![followerProfile.Id.ToString()]==null,"A follower must not retain custom behavior when its leader uses native behavior.");
        Console.WriteLine("PASS: squad shares one leader policy and friendliness roll; disabled leader behavior clears stale follower overrides.");
        doc.Bots.Remove(follower);BotPresetPatch.Configure(doc.Bots,cloner,globals,null,bots,templates);
        Console.WriteLine("PASS: follower validation, independent-spawn exclusion, voice overrides and native squad profile serialization.");
        var valid = JsonSerializer.Serialize(doc);
        GenerationDocument Copy() => JsonSerializer.Deserialize<GenerationDocument>(valid)!;
        var bad = Copy(); bad.Items[0].CloneFrom = "55d7217a4bdc2d86028b456d"; Reject(() => compiler.Prepare(bad), "non-handbook equipment root");
        bad = Copy(); bad.Bots[0].WeaponBuilds["Holster"].Parts.First(p => p.Slot == "mod_barrel").Tpl = gunFixtures.WrongBarrel; Reject(() => compiler.Prepare(bad), "M4 barrel on Glock");
        bad = Copy(); bad.Bots[0].WeaponBuilds["Holster"].Parts.First(p => p.Slot == "mod_magazine").Tpl = gunFixtures.WrongMagazine; Reject(() => compiler.Prepare(bad), "M4 drum magazine on Glock");
        bad = Copy(); bad.Bots[0].WeaponBuilds["FirstPrimaryWeapon"].AmmoId = gunFixtures.Glock.AmmoId; Reject(() => compiler.Prepare(bad), "wrong caliber ammunition");
        bad = Copy(); bad.Bots[0].WeaponBuilds["Holster"].Parts.RemoveAll(p => p.Slot == "mod_barrel"); Reject(() => compiler.Prepare(bad), "missing required barrel");
        bad = Copy(); bad.Bots[0].Appearance!.Body = bad.Bots[0].Appearance.Feet; Reject(() => compiler.Prepare(bad), "clothing in the wrong body slot");
        bad = Copy(); bad.Items[0].Id = bad.Items[0].CloneFrom; Reject(() => compiler.Prepare(bad), "stock ID collision");
        bad = Copy(); bad.Quests[0].PreviousQuestId = questId; Reject(() => compiler.Prepare(bad), "quest cycle");
        bad = Copy(); bad.Bots.Add(new() { Id = ContentCompiler.StableId("another-bot"), Revision = 1, Name = "Overlap", BaseRole = "assault", Chance = 1, LevelMin = 1, LevelMax = 2, HealthMultiplier = 1 }); Reject(() => compiler.Prepare(bad), "overlapping bot chance");
        bad = Copy(); bad.Traders[0].Offers[0].ItemId = "000000000000000000000000"; Reject(() => compiler.Prepare(bad), "missing offer item");
        bad = Copy(); bad.Items[0].Overrides["QuestItem"] = JsonSerializer.SerializeToElement(true); Reject(() => compiler.Prepare(bad), "quest-only item property");
        var economyDoc=Copy();economyDoc.Items[0].Economy=new(){FleaAllowed=false,ReferencePrice=54321,TraderEnabled=true,Offers=[
            new(){Id=ContentCompiler.StableId("economy-vanilla"),TraderId="54cb50c76803fa8b248b4571",Currency="USD",Price=99,LoyaltyLevel=2,Stock=30,BuyLimit=3},
            new(){Id=ContentCompiler.StableId("economy-custom"),TraderId=traderId,Currency="EUR",Price=25,LoyaltyLevel=1,Stock=50,BuyLimit=0},
            new(){Id=ContentCompiler.StableId("economy-fence"),TraderId=FenceItemOffers.Id,Currency="RUB",Price=1234,LoyaltyLevel=1,Stock=30,BuyLimit=0}]};
        var economyBefore=ContentCompiler.Node(traders["54cb50c76803fa8b248b4571"]).ToJsonString();
        var ep=compiler.Prepare(economyDoc);Assert(ep.Items[0].FleaPriceRoubles==54321&&ep.Items[0].HandbookPriceRoubles==1200,"Flea reference must be separate from handbook price");
        Assert(ep.Items[0].NewItem.Properties!.CanSellOnRagfair==false,"Clone flea eligibility");Assert(ep.ItemOffers.Count==3,"Multiple item offers compile");
        Assert(ContentCompiler.Node(traders["54cb50c76803fa8b248b4571"]).ToJsonString()==economyBefore,"Economy preflight cannot mutate native trader");
        var registerTraders=new TradersTable();foreach(var pair in traders)registerTraders[pair.Key]=cloner.Clone(pair.Value)!;foreach(var pair in ep.Traders)registerTraders.Add(new(pair.Definition.Id),pair.Trader);
        var ragfair=Read<SPTarkov.Server.Core.Models.Spt.Config.RagfairConfig>(Path.Combine(runtime,"SPT_Data","configs","ragfair.json"));
        var fence=new SPTarkov.Server.Core.Services.Commerce.FenceService(null!,globals,registerTraders,null!,null!,null!,null!,null!,null!,null!,cloner);
        fence.SetFenceAssort(new(){Items=[],BarterScheme=[],LoyalLevelItems=[]});fence.SetFenceDiscountAssort(new(){Items=[],BarterScheme=[],LoyalLevelItems=[]});
        ItemEconomy.Register(economyDoc,templates,registerTraders,ragfair,ep.ItemOffers,fence);
        var fenceOffer=ep.ItemOffers.Single(o=>o.TraderId==FenceItemOffers.Id);var fenceId=new MongoId(fenceOffer.Definition.Id);
        Assert(fence.GetRawFenceAssorts().Items.Any(i=>i.Id==fenceId),"Fence fixed offers must use the native live service");
        fence.GetMainFenceAssort()!.Items.Single(i=>i.Id==fenceId).Upd!.StackObjectsCount=7;
        FenceItemOffers.BeforePartial(fence,out var partialStock);FenceItemOffers.AfterPartial(fence,partialStock);
        Assert(fence.GetMainFenceAssort()!.Items.Single(i=>i.Id==fenceId).Upd!.StackObjectsCount==7,"Partial Fence refresh cannot refill fixed stock");
        fence.AmendOrRemoveFenceOffer(fenceId,7);FenceItemOffers.BeforePartial(fence,out partialStock);FenceItemOffers.AfterPartial(fence,partialStock);
        Assert(!fence.GetRawFenceAssorts().Items.Any(i=>i.Id==fenceId),"Sold-out fixed Fence offers stay sold out until full restock");
        fence.SetFenceAssort(new(){Items=[],BarterScheme=[],LoyalLevelItems=[]});Assert(fence.GetRawFenceAssorts().Items.Single(i=>i.Id==fenceId).Upd!.StackObjectsCount==30,"Native full Fence restock restores authored stock");
        var fenceClient=fence.GetRawFenceAssorts();fenceClient.BarterScheme[fenceId][0][0].Count=1;FenceItemOffers.ClientPrices(fenceClient);Assert(fenceClient.BarterScheme[fenceId][0][0].Count==1234,"Authored Fence price remains exact");
        economyDoc.Items[0].Economy.Offers[2].BuyLimit=1;Reject(()=>compiler.Prepare(economyDoc),"Fence cannot promise unsupported per-player limits");economyDoc.Items[0].Economy.Offers[2].BuyLimit=0;
        Console.WriteLine("PASS: live Fence stock, purchase depletion, partial/full restocks, exact prices and explicit native limit restrictions.");
        foreach(var offer in economyDoc.Items[0].Economy.Offers){var nativeAssort=registerTraders[offer.TraderId].Assort;var root=nativeAssort.Items.Single(i=>i.Id==offer.Id);Assert(root.Template==itemId&&root.Upd!.StackObjectsCount==offer.Stock,"Offer stock and cloned template");Assert(root.Upd.BuyRestrictionMax==(offer.BuyLimit>0?offer.BuyLimit:null),"Native per-restock purchase limit");Assert(nativeAssort.BarterScheme[new(offer.Id)][0][0].Template==ContentCompiler.CurrencyIds[offer.Currency],"Per-offer currency");Assert(nativeAssort.BarterScheme[new(offer.Id)][0][0].Count==offer.Price&&nativeAssort.LoyalLevelItems[new(offer.Id)]==offer.LoyaltyLevel,"Offer price and loyalty");}
        Assert(templates.Prices[new(itemId)]==54321&&ragfair.Dynamic.Blacklist.Custom.Contains(new(itemId)),"Flea reference and native dynamic blacklist registered");
        templates.Prices[new(itemId)]=1;ItemEconomy.ApplyReferencePrices();Assert(templates.Prices[new(itemId)]==54321,"Reference survives handbook price regeneration");
        economyDoc.Items[0].Economy.TraderEnabled=false;Assert(compiler.Prepare(economyDoc).ItemOffers.Count==0,"Disabled distribution adds no offers");economyDoc.Items[0].Economy.TraderEnabled=true;
        var savedCurrency=economyDoc.Items[0].Economy.Offers[0].Currency;economyDoc.Items[0].Economy.Offers[0].Currency="BTC";Reject(()=>compiler.Prepare(economyDoc),"Invalid economy currency");economyDoc.Items[0].Economy.Offers[0].Currency=savedCurrency;
        Console.WriteLine("PASS: separate flea reference, clone eligibility, native/custom trader offers, currencies, loyalty, stock, limits, disabled distribution and native data preservation.");
        doc=economyDoc;
        var output = Path.GetFullPath(Path.Combine(".test-output", "server-fixture.json"));
        Directory.CreateDirectory(Path.GetDirectoryName(output)!); File.WriteAllText(output, JsonSerializer.Serialize(doc, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true }));
        Console.WriteLine("Native integration fixture: " + output);
        CheckDoorOverrides(templates);
        CheckNativeContainerLoot(templates, globals, runtime);
        CheckIndependentLoot(runtime);
        return 0;
    }

    static void CheckIndependentLoot(string runtime)
    {
        const string bitcoin = "59faff1d86f7746c51718c9c";
        var map = Path.Combine(runtime, "SPT_Data", "database", "locations", "bigmap");
        var originalLoose = Read<SPTarkov.Server.Core.Models.Eft.Common.LooseLoot>(Path.Combine(map, "looseLoot.json"));
        var originalStatic = Read<Dictionary<MongoId, SPTarkov.Server.Core.Models.Eft.Common.StaticLootDetails>>(Path.Combine(map, "staticLoot.json"));
        var first = new ItemDefinition { Id = ContentCompiler.StableId("silver-dollar-test"), CloneFrom = bitcoin, Name = "Silver Dollar", LootDistribution = new() { Enabled = true, Mode = "independent", DefaultWeight = 245, LooseLoot = true, ContainerLoot = true } };
        var second = new ItemDefinition { Id = ContentCompiler.StableId("copper-coin-test"), CloneFrom = bitcoin, Name = "Copper Coin", LootDistribution = new() { Enabled = true, Mode = "independent", DefaultWeight = 500, MapWeights = new() { ["bigmap"] = 75 }, LooseLoot = true, ContainerLoot = true } };
        var method = typeof(LootDistribution).GetMethod("ApplyStatic", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        var output = (Dictionary<MongoId, SPTarkov.Server.Core.Models.Eft.Common.StaticLootDetails>)method.Invoke(null, [originalStatic, new List<ItemDefinition> { first, second }, "bigmap", new Dictionary<string,string>()])!;
        var native = ContentCompiler.Node(originalStatic).AsObject(); var updated = ContentCompiler.Node(output).AsObject();
        var pool = native.First(p => (p.Value?["itemDistribution"] as JsonArray)?.Any(i => i?["tpl"]?.GetValue<string>() == bitcoin) == true).Key;
        var originalEntries = (native[pool]!["itemDistribution"] as JsonArray)!.OfType<JsonObject>().Where(i => i["tpl"]?.GetValue<string>() == bitcoin).Select(i => i["relativeProbability"]!.GetValue<double>()).ToArray();
        var rows = (updated[pool]!["itemDistribution"] as JsonArray)!.OfType<JsonObject>();
        Assert(rows.Where(i => i["tpl"]?.GetValue<string>() == bitcoin).Select(i => i["relativeProbability"]!.GetValue<double>()).SequenceEqual(originalEntries), "Independent registration preserves native Bitcoin weights.");
        Assert(rows.Single(i => i["tpl"]?.GetValue<string>() == first.Id)["relativeProbability"]!.GetValue<double>() == 245, "First variant has authored independent weight.");
        Assert(rows.Single(i => i["tpl"]?.GetValue<string>() == second.Id)["relativeProbability"]!.GetValue<double>() == 75, "Map override wins over second variant default.");
        second.LootDistribution!.ContainerWeights[pool] = 33;
        second.LootDistribution.MapContainerWeights[$"bigmap|{pool}"] = 12;
        var mapSpecific = (Dictionary<MongoId, SPTarkov.Server.Core.Models.Eft.Common.StaticLootDetails>)method.Invoke(null, [originalStatic, new List<ItemDefinition> { first, second }, "bigmap", new Dictionary<string,string>()])!;
        Assert(ContentCompiler.Node(mapSpecific).AsObject()[pool]!["itemDistribution"]!.AsArray().Single(i => i?["tpl"]?.GetValue<string>() == second.Id)!["relativeProbability"]!.GetValue<double>() == 12, "Map and container override has highest container precedence.");
        second.LootDistribution.ContainerWeights.Clear();second.LootDistribution.MapContainerWeights.Clear();
        var again = (Dictionary<MongoId, SPTarkov.Server.Core.Models.Eft.Common.StaticLootDetails>)method.Invoke(null, [output, new List<ItemDefinition> { first, second }, "bigmap", new Dictionary<string,string>()])!;
        Assert(ContentCompiler.Node(again).ToJsonString() == updated.ToJsonString(), "Repeated registration does not duplicate custom entries.");
        var looseMethod = typeof(LootDistribution).GetMethod("ApplyLoose", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        var looseOutput = (SPTarkov.Server.Core.Models.Eft.Common.LooseLoot)looseMethod.Invoke(null, [originalLoose, new List<ItemDefinition> { first, second }, "bigmap", new Dictionary<string,string>()])!;
        var beforePoints = ContentCompiler.Node(originalLoose).AsObject()["spawnpoints"]!.AsArray();
        var afterPoints = ContentCompiler.Node(looseOutput).AsObject()["spawnpoints"]!.AsArray();
        var pointIndex = Enumerable.Range(0, beforePoints.Count).First(i => beforePoints[i]?["template"]?["Items"]?.AsArray().Any(item => item?["_tpl"]?.GetValue<string>() == bitcoin && item?["parentId"] == null) == true);
        var beforePoint = beforePoints[pointIndex]!.AsObject(); var afterPoint = afterPoints[pointIndex]!.AsObject();
        var sourceKey = beforePoint["template"]!["Items"]!.AsArray().First(item => item?["_tpl"]?.GetValue<string>() == bitcoin && item?["parentId"] == null)!["composedKey"]!.GetValue<string>();
        var nativeWeight = beforePoint["itemDistribution"]!.AsArray().First(item => item?["composedKey"]?["key"]?.GetValue<string>() == sourceKey)!["relativeProbability"]!.GetValue<double>();
        Assert(afterPoint["itemDistribution"]!.AsArray().First(item => item?["composedKey"]?["key"]?.GetValue<string>() == sourceKey)!["relativeProbability"]!.GetValue<double>() == nativeWeight, "Independent loose loot preserves native source weight.");
        foreach (var (rule, expected) in new[] { (first, 245d), (second, 75d) }) {
            var clone = afterPoint["template"]!["Items"]!.AsArray().First(item => item?["_tpl"]?.GetValue<string>() == rule.Id);
            var cloneKey = clone!["composedKey"]!.GetValue<string>();
            Assert(afterPoint["itemDistribution"]!.AsArray().Single(item => item?["composedKey"]?["key"]?.GetValue<string>() == cloneKey)!["relativeProbability"]!.GetValue<double>() == expected, "Independent loose loot uses each variant's effective weight.");
        }
        first.LootDistribution!.LoosePoolWeights[$"bigmap|{beforePoint["template"]!["Id"]!.GetValue<string>()}|{sourceKey}"] = 19;
        var poolSpecific = (SPTarkov.Server.Core.Models.Eft.Common.LooseLoot)looseMethod.Invoke(null, [originalLoose, new List<ItemDefinition> { first }, "bigmap", new Dictionary<string,string>()])!;
        var changedPoint = ContentCompiler.Node(poolSpecific).AsObject()["spawnpoints"]!.AsArray()[pointIndex]!;
        var changedClone = changedPoint["template"]!["Items"]!.AsArray().First(item => item?["_tpl"]?.GetValue<string>() == first.Id)!;
        Assert(changedPoint["itemDistribution"]!.AsArray().Single(item => item?["composedKey"]?["key"]?.GetValue<string>() == changedClone["composedKey"]!.GetValue<string>())!["relativeProbability"]!.GetValue<double>() == 19, "Individual loose pool override has highest precedence.");
        Console.WriteLine("PASS: native Bitcoin loose and container weights preserved; two variants, map override and repeated container registration.");
    }

    static void CheckNativeContainerLoot(TemplateTable templates, GlobalTable globals, string runtime)
    {
        var file = Path.Combine(runtime, "SPT_Data", "database", "locations", "bigmap", "staticContainers.json");
        var source = JsonNode.Parse(File.ReadAllText(file))!["staticContainers"]!.AsArray()
            .Select(node => node?["template"])
            .First(node => node != null && templates.Items[node["Items"]![0]!["_tpl"]!.GetValue<string>()].Properties?.Grids?.Any() == true)!;
        var template = ContentCompiler.Decode<SPTarkov.Server.Core.Models.Eft.Common.SpawnpointTemplate>(source);
        var original = new SPTarkov.Server.Core.Models.Eft.Common.LocationBase { Id = "bigmap", Loot = [template] };
        var empty = new RaidWorldOverrides.Container("edit", "Native container", template.Id!, "custom", "original", "", 100, 0, 0, []);
        var result = RaidNativeContainerLoot.Apply(original, [empty], templates, globals,
            new GenerationDocument { SchemaVersion = 1 }, new Random(3));
        Assert(result.updated == 1 && result.errors.Length == 0 && original.Loot!.Single().Items!.Count() == 1,
            "Custom empty mode changes only this native container's generated inventory");
        var bandage = new RaidWorldOverrides.ContainerItem("544fb25a4bdc2dfb738b4567", 1, 1, 1, true);
        var hybrid = empty with { Mode = "hybrid", MinSelections = 1, MaxSelections = 1, Items = [bandage] };
        var filled = RaidNativeContainerLoot.Apply(original, [hybrid], templates, globals,
            new GenerationDocument { SchemaVersion = 1 }, new Random(3));
        Assert(filled.updated == 1 && filled.errors.Length == 0 && original.Loot!.Single().Items!.Count() == 2,
            "Hybrid mode adds one fitting filtered item to the selected native container");
        Console.WriteLine("PASS: native container custom empty inventory is created on one raid-specific instance.");
    }

    static void CheckDoorOverrides(TemplateTable templates)
    {
        JsonElement Pack(string changes, string added = "[]") => JsonDocument.Parse($"{{\"worldModifications\":{changes},\"addedEnvironment\":{added}}}").RootElement;
        const string key = "5780cf7f2459777de4559322", card = "5c1d0efb86f7744baf2e7b7b";
        string Door(string opening, string lockState, string requiredKey = "", string id = "door_Factory_Rework_Admin_Office_00002", string extra = "") =>
            $"{{\"enabled\":true,\"interactiveId\":\"{id}\",\"opening\":\"{opening}\",\"lockState\":\"{lockState}\",\"requiredKeyId\":\"{requiredKey}\",\"alias\":\"Office\"{extra}}}";
        Assert(UniversalKeys.Kind(key, templates.Items) == "mechanical" && UniversalKeys.Kind(card, templates.Items) == "keycard", "Test keys must be native key types");
        var doors = RaidWorldOverrides.Doors(Pack($"[{Door("closed", "locked", key)},{Door("open", "unlocked", id: "door_2")},{Door("", "", id: "door_3").Replace("true", "false")}]"), templates);
        Assert(doors.Count == 2 && doors[0].RequiredKeyId == key && doors[1].Opening == "open", "Enabled door overrides are deployed; disabled ones are skipped");
        Assert(RaidWorldOverrides.Doors(Pack($"[{Door("open", "unlocked", id: "door_legacy", extra: ",\"objectState\":\"original\"")}]"), templates).Single().Opening == "open",
            "Legacy original-state marker does not block a native door opening override");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("open", "locked", key)}]"), templates), "Locked door that starts open");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("closed", "locked", card)}]"), templates), "Keycard on a mechanical door");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("closed", "unlocked", key)}]"), templates), "Key on an unlocked door");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("closed", "")},{Door("open", "")}]"), templates), "Duplicate door identity");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("closed", "", extra: ",\"position\":[1,2,3]")}]"), templates), "Moved native object");
        Reject(() => RaidWorldOverrides.Doors(Pack("[{\"enabled\":true,\"interactiveId\":\"\",\"objectState\":\"removed\"}]"), templates), "Removed static object");
        Reject(() => RaidWorldOverrides.Doors(Pack("[]", "[{\"enabled\":true}]"), templates), "Added environment object");
        string Loot(string mode) => $",\"container\":{{\"componentPathId\":\"42\",\"mode\":\"{mode}\",\"lockState\":\"original\",\"requiredKeyId\":\"\"}}";
        var safes = RaidWorldOverrides.Doors(Pack($"[{Door("", "locked", key, "container_custom_DesignStuff_00140", Loot("vanilla"))},{Door("", "unlocked", id: "Lootable_00004")}," +
            "{\"enabled\":true,\"interactiveId\":\"\",\"opening\":\"\",\"lockState\":\"\"" + Loot("vanilla") + "}]"), templates);
        Assert(safes.Count == 2 && safes[0].InteractiveId == "container_custom_DesignStuff_00140" && safes[0].RequiredKeyId == key,
            "Native container lock overrides deploy beside vanilla loot settings; untouched loot settings are skipped");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("", "locked", key, "container_x", Loot("custom"))}]"), templates), "Custom container loot");
        Reject(() => RaidWorldOverrides.Doors(Pack($"[{Door("", "locked", card, "container_x")}]"), templates), "Keycard on a container");
        const string staticChange = "{\"enabled\":true,\"id\":\"static-1\",\"alias\":\"Decorative door\",\"sourceHash\":\"1234567890abcdef\",\"sceneIndex\":1,\"transform\":\"2\",\"rotation\":[0,90,0],\"nativeReference\":{\"sceneName\":\"Factory\",\"sourceHash\":\"1234567890abcdef\",\"sceneIndex\":1,\"transform\":\"2\",\"chain\":[{\"name\":\"Room\",\"position\":[0,0,0],\"rotation\":[0,0,0,1],\"scale\":[1,1,1]},{\"name\":\"Door\",\"position\":[0,0,0],\"rotation\":[0,0,0,1],\"scale\":[1,1,1]}],\"colliders\":[],\"ownColliders\":[]}}";
        Assert(RaidWorldOverrides.Read(Pack("[" + staticChange + "]"), templates).StaticTransforms.Single().Rotation![1] == 90,
            "Static decorative door keeps its authored local rotation and native identity");
        const string nativeContainer = "{\"enabled\":true,\"id\":\"safe-1\",\"alias\":\"Safe\",\"interactiveId\":\"container_safe_1\",\"container\":{\"componentPathId\":\"42\",\"mode\":\"custom\",\"lockState\":\"unlocked\",\"requiredKeyId\":\"\",\"activationChance\":100,\"minSelections\":0,\"maxSelections\":0,\"items\":[]},\"nativeContainer\":{\"id\":\"container_safe_1\",\"nativeKeyId\":\"\"}}";
        var safeOverride = RaidWorldOverrides.Read(Pack("[" + nativeContainer + "]"), templates);
        Assert(safeOverride.Containers.Single().Mode == "custom" && safeOverride.Doors.Single().LockState == "unlocked",
            "A native safe without a key can be unlocked while using custom loot");
        Console.WriteLine("PASS: door overrides validate state, lock, mechanical key and identity; unsupported world edits stay blocked.");

        var initialPacks = new PublishedRaidRegistry.Snapshot(
            [new("a", "factory4_day", "A", "rev1", 1, 0, 0, 0), new("b", "bigmap", "B", "rev1", 1, 0, 0, 0)], []);
        var changedPacks = new PublishedRaidRegistry.Snapshot(
            [new("a", "factory4_day", "A", "rev2", 1, 0, 0, 0), new("c", "factory4_day", "C", "rev1", 1, 0, 0, 0)],
            [new("bad.json", "Invalid pack identity or map.")]);
        var delta = PublishedRaidRegistry.Compare(initialPacks, changedPacks);
        Assert(delta.Added == 1 && delta.Updated == 1 && delta.Removed == 1, "Registry refresh detects added, updated and removed packs");
        Assert(delta.MapChanges.Contains("bigmap: 1 -> 0 packs") && delta.MapChanges.Contains("factory4_day: 1 -> 2 packs"),
            "Registry refresh reports map count changes including maps that reach zero");
        Assert(delta.NewErrors.Count == 1 && delta.NewErrors[0].File == "bad.json", "Registry refresh reports newly rejected packs");
        Assert(!PublishedRaidRegistry.Compare(changedPacks, changedPacks).HasChanges, "Unchanged registry produces no refresh log");
        Console.WriteLine("PASS: registry logging reports only real pack or validation changes.");

        var watchRoot = Path.Combine(Path.GetTempPath(), "sptgen-watch-" + Guid.NewGuid().ToString("N"));
        var refreshes = 0;
        try
        {
            using (PublishedRaidRegistry.Watch(watchRoot, () => { Interlocked.Increment(ref refreshes);
                return new PublishedRaidRegistry.Snapshot([new("watched-pack", "factory4_day", "Watched", "rev", 1, 0, 0, 0)], []); }, _ => { }, 300))
            {
                var folder = Path.Combine(watchRoot, "content", "raid-published", "factory4_day");
                Directory.CreateDirectory(folder);
                var temporary = Path.Combine(folder, "watched-pack.json.tmp");
                File.WriteAllText(temporary, "{}");
                File.Move(temporary, Path.Combine(folder, "watched-pack.json"), true);
                File.WriteAllText(Path.Combine(folder, "second.json"), "{}");
                var registry = Path.Combine(watchRoot, "raid-registry.json");
                for (var i = 0; i < 50 && !File.Exists(registry); i++) Thread.Sleep(100);
                Thread.Sleep(800);
                Assert(File.Exists(registry) && File.ReadAllText(registry).Contains("watched-pack"), "Publishing while the server runs rewrites raid-registry.json");
                Assert(refreshes == 1, $"One burst of writes triggers one registry refresh (got {refreshes})");
            }
        }
        finally { Directory.Delete(watchRoot, true); }
        Console.WriteLine("PASS: a pack published while the server runs refreshes the selector registry once (debounced).");
    }
}
class JsonCloner : ICloner
{
    public T? Clone<T>(T? value) => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(value, JsonUtil.JsonSerializerOptionsNoIndent), JsonUtil.JsonSerializerOptionsNoIndent);
}
class WeaponFixtures
{
    public WeaponBuildDefinition M4 { get; set; } = new();
    public WeaponBuildDefinition Axmc { get; set; } = new();
    public WeaponBuildDefinition InvalidRail { get; set; } = new();
    public WeaponBuildDefinition Glock { get; set; } = new();
    public string WrongBarrel { get; set; } = "";
    public string WrongMagazine { get; set; } = "";
    public List<WeaponFixtureEntry> All { get; set; } = [];
}
class WeaponFixtureEntry
{
    public string Slot { get; set; } = "";
    public WeaponBuildDefinition Build { get; set; } = new();
}
