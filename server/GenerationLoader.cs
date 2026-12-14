using System.Reflection;
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.DI;
using SPTarkov.Server.Core.Helpers.Server;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Spt.Config;
using SPTarkov.Server.Core.Models.Spt.Mod;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Services.Modding.Custom;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Utils.Cloners;

namespace SptGeneration;

public record ModMetadata : IModMetadata
{
#if SPT_FORGE_RELEASE
    public const string BuildVersion = "1.0.0-rc.2";
    const string SupportedSpt = ">=4.1.6 <4.1.7";
#else
    public const string BuildVersion = "0.18.8";
    const string SupportedSpt = ">=4.1.6 <4.2.0";
#endif
    public string ModGuid { get; init; } = "com.sptgeneration.server";
    public string Name { get; init; } = "SPTGenerationCompanion";
    public string Author { get; init; } = "BlackwoodStudio";
    public List<string>? Contributors { get; init; }
    public SemanticVersioning.Version Version { get; init; } = new(BuildVersion);
    public SemanticVersioning.Range SptVersion { get; init; } = new(SupportedSpt);
    public bool HasPrepatcher { get; init; } = false;
    public List<string>? Incompatibilities { get; init; }
    public Dictionary<string, SemanticVersioning.Range>? ModDependencies { get; init; }
    public string? Url { get; init; }
    public string License { get; init; } = "MIT";
}

[Injectable(TypePriority = OnLoadOrder.Preload + 100)]
public class GenerationLoader(ISptLogger<GenerationLoader> logger, ModHelper modHelper, TemplateTable templates, TradersTable traders,
    BotTable bots, GlobalTable globals, LocaleTable locales, LocationTable locations, TraderConfig traderConfig, RagfairConfig ragfairConfig,
    ICloner cloner, LocaleService localeService, CustomItemService customItems, CustomQuestService customQuests, SPTarkov.Server.Core.Services.Commerce.FenceService fenceService,
    SPTarkov.Server.Core.Generators.Bot.BotGenerator botGenerator, SPTarkov.Server.Core.Services.Commerce.MailSendService mailSendService,
    SPTarkov.Server.Core.Servers.SaveServer saveServer, SPTarkov.Server.Core.Generators.Loot.LocationLootGenerator locationLootGenerator, IServiceProvider services) : IOnLoad
{
    public async Task OnLoadAsync(CancellationToken cancellationToken)
    {
        var directory = modHelper.GetAbsolutePathToModFolder(Assembly.GetExecutingAssembly());
        try { CatalogSnapshot.Write(directory,templates,bots,globals,localeService,traders); }
        catch(Exception error) { logger.Error($"[SPT Generation] Catalog export failed: {error.Message}"); }
        long revision = -1;
        string? documentHash = null;
        void Status(bool success, object counts, string? error = null) {
            var target = Path.Combine(directory, "runtime-status.json"); var temporary = target + ".tmp";
            File.WriteAllText(temporary, JsonSerializer.Serialize(new { schemaVersion = 1, loaderVersion = ModMetadata.BuildVersion, documentRevision = revision, documentHash, loadedAt = DateTimeOffset.UtcNow, success, counts, error }, new JsonSerializerOptions { WriteIndented = true }));
            File.Move(temporary, target, true);
        }
        try {
            var file = Path.Combine(directory, "content", "generations.json");
            if (File.Exists(file)) documentHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
            var document = File.Exists(file) ? JsonSerializer.Deserialize<GenerationDocument>(File.ReadAllText(file), new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? throw new InvalidDataException("Empty generation file.") : new GenerationDocument { SchemaVersion = 1 };
            revision = document.Revision;
            cancellationToken.ThrowIfCancellationRequested();
            var prepared = new ContentCompiler(templates, traders, bots, globals, locales, cloner, locations).Prepare(document);
            await QuestCompatibility.StoryZones.Register(document,directory,services,cancellationToken);
            foreach(var definition in document.Items.Where(i=>i.Asset!=null)) {
                var asset=definition.Asset!;
                if(asset.Kind=="recolor"&&asset.SourceId==definition.CloneFrom&&asset.SourceBundle==templates.Items[definition.CloneFrom].Properties?.Prefab?.Path) {
                    var proofFile=Path.Combine(directory,"content","appearance-proofs",asset.Sha256+".json");
                    if(!File.Exists(proofFile))throw new InvalidDataException($"Recolor verification record missing for {definition.Name}.");
                    using var proof=JsonDocument.Parse(File.ReadAllText(proofFile));
                    if(proof.RootElement.GetProperty("sha256").GetString()!=asset.Sha256||proof.RootElement.GetProperty("sourceId").GetString()!=asset.SourceId||proof.RootElement.GetProperty("sourceBundle").GetString()!=asset.SourceBundle||!System.Text.RegularExpressions.Regex.IsMatch(proof.RootElement.GetProperty("structureHash").GetString()??"","^[a-f0-9]{64}$"))throw new InvalidDataException($"Invalid recolor verification record for {definition.Name}.");
                }
                using var manifest=JsonDocument.Parse(File.ReadAllText(Path.Combine(directory,"bundles.json")));
                var bundles=(asset.Dependencies??[]).Select(d=>(d.BundleKey,d.Sha256)).Append((asset.BundleKey,asset.Sha256));
                foreach(var (key,sha) in bundles){var bundleFile=Path.Combine(directory,"bundles",key.Replace('/',Path.DirectorySeparatorChar));if(!File.Exists(bundleFile)||!Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(bundleFile))).Equals(sha,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException($"Appearance bundle missing or changed for {definition.Name}. Import and save it again.");if(!manifest.RootElement.GetProperty("manifest").EnumerateArray().Any(entry=>entry.GetProperty("key").GetString()==key))throw new InvalidDataException($"Appearance manifest entry missing for {definition.Name}.");}
            }
            foreach(var register in prepared.RegisterStimProfiles)register();
            foreach (var item in prepared.Items) {
                var result = customItems.CreateItem(item, Assembly.GetExecutingAssembly());
                if (!result.Success) throw new InvalidDataException(string.Join("; ", result.Errors));
                logger.Success($"[SPT Generation] Item registered: {item.NewItem.Id}");
            }
            // Static-loot generation asks the native PresetHelper for assembled weapons
            // and armour. Give each clone its own graph so the original preset stays
            // untouched while spawned items retain their required attachments/inserts.
            foreach (var definition in document.Items) AddClonePreset(definition, prepared.CloneSources, globals, cloner);
            ExpandItemCompatibility(prepared.CloneSources, templates);
            var storyEnabled = true;
            var marker=Path.Combine(directory,"loader-manifest.json");
            if(File.Exists(marker)){
                using var install=JsonDocument.Parse(File.ReadAllText(marker));
                storyEnabled=!install.RootElement.TryGetProperty("storyEncountersEnabled",out var storyFlag)||storyFlag.ValueKind!=JsonValueKind.False;
            }
            // Keep previously bound item IDs valid for upgrades; public builds never put new story tokens into loot.
            var storyTokens = EncounterRegistry.RegisterTokens(document, templates, locales);
            LootDistribution.Register(document, locations, storyEnabled?storyTokens:new Dictionary<string,string>());
            // Draft placements and legacy raid-points are not globally applied.
            // Published packs remain inactive until an explicit raid selection.
            logger.Warning("[SPT Generation] Searching for raid packs...");
            var discoveryTimer = Stopwatch.StartNew();
            PublishedRaidRegistry.Snapshot publishedRaids;
            try { publishedRaids = PublishedRaidRegistry.Discover(directory, locations, templates, bots, document); }
            catch (Exception error) { logger.Error($"[SPT Generation] Raid pack discovery failed: {error.Message}"); throw; }
            discoveryTimer.Stop();
            RaidDeployment.Configure(directory, locations, templates, bots, globals, document, saveServer, locationLootGenerator, services);
            logger.Success("[SPT Generation] Raid packs found!");
            var packCounts = publishedRaids.Packs.GroupBy(pack => pack.MapId, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.Count(), StringComparer.OrdinalIgnoreCase);
            foreach (var mapId in PublishedRaidRegistry.SupportedMaps(locations))
                logger.Success($"[SPT Generation] {mapId}: {packCounts.GetValueOrDefault(mapId)}");
            foreach (var error in publishedRaids.Errors)
                logger.Error($"[SPT Generation] Raid pack rejected: {error.File}: {error.Error}");
            logger.Success($"[SPT Generation] Total raid packs registered: {publishedRaids.Packs.Count}");
            logger.Success($"[SPT Generation] Raid pack discovery completed in {discoveryTimer.ElapsedMilliseconds} ms.");
            PublishedRaidRegistry.WriteRegistry(directory, publishedRaids);
            RaidDeployment.WatchPublished(publishedRaids,
                message => logger.Success("[SPT Generation] " + message),
                message => logger.Error("[SPT Generation] " + message));
            logger.Success("[SPT Generation] Raid pack registry ready.");
            foreach (var (definition, trader) in prepared.Traders) {
                traders.Add(trader.Base.Id, trader);
                traderConfig.UpdateTime.Add(new() { Name = definition.Nickname, TraderId = trader.Base.Id, Seconds = new MinMax<int>(definition.RefreshSeconds, definition.RefreshSeconds) });
                ragfairConfig.Traders.Add(trader.Base.Id, definition.Enabled);
                foreach (var locale in locales.Global.Values) locale.AddTransformer(data => {
                    if (data is null) throw new InvalidDataException("A trader locale could not be loaded.");
                    data[$"{definition.Id} FullName"] = definition.Name; data[$"{definition.Id} FirstName"] = definition.Name; data[$"{definition.Id} Nickname"] = definition.Nickname;
                    data[$"{definition.Id} Location"] = definition.Location; data[$"{definition.Id} Description"] = definition.Description; return data;
                });
                logger.Success($"[SPT Generation] Trader registered: {definition.Name} ({definition.Offers.Count} offers)");
            }
            ItemEconomy.Register(document,templates,traders,ragfairConfig,prepared.ItemOffers,fenceService);
            foreach (var quest in prepared.Quests) {
                var result = customQuests.CreateQuest(quest);
                if (!result.Success) throw new InvalidDataException($"Quest registration failed: {quest.NewQuest.Id}");
                logger.Success($"[SPT Generation] Quest registered: {quest.NewQuest.QuestName}");
            }
            BehaviorRegistry.Configure(directory,document.Items.Where(i=>i.CanUnlockAllDoors).ToDictionary(i=>i.Id,i=>UniversalKeys.Kind(i.CloneFrom,templates.Items)!),
                document.Items.Where(i=>i.NightVision!=null).ToDictionary(i=>i.Id,i=>i.NightVision!));
            BotPresetPatch.Configure(document.Bots, cloner, globals, prepared.CloneSources, bots, templates);
            if (document.Bots.Count > 0) BotPresetPatch.Enable();
            if(storyEnabled)StoryProfileRecovery.Configure(directory, document, mailSendService, botGenerator);
            else logger.Info("[SPT Generation] Story Encounters are unavailable in this release; saved case records are preserved.");
            var counts = new { items = document.Items.Count, bots = document.Bots.Count, traders = document.Traders.Count, quests = document.Quests.Count, encounters = storyEnabled?document.Encounters.Count:0,
                publishedRaidPacks = publishedRaids.Packs.Count, invalidRaidPacks = publishedRaids.Errors.Count,
                raidLootPoints = 0, raidBotPoints = 0 };
            Status(true, counts);
            logger.Success($"[SPT Generation] Revision {revision} loaded: {counts.items} items, {counts.bots} bot presets, {counts.traders} traders, {counts.quests} quests.");
        } catch (Exception error) {
            logger.Error($"[SPT Generation] Content was not fully loaded: {error.Message}", error);
            try { Status(false, new { }, error.Message); } catch (Exception statusError) { logger.Error($"[SPT Generation] Could not write status: {statusError.Message}"); }
            throw;
        }
        return;
    }

    public static void ExpandItemCompatibility(Dictionary<string,string> clones, TemplateTable templates)
    {
        if (clones.Count == 0) return;
        foreach (var (id, template) in templates.Items.ToList()) {
            var node = ContentCompiler.Node(template); var changed = false;
            void Visit(JsonNode? n) {
                if (n is JsonObject obj) foreach (var property in obj.ToList()) {
                    if (property.Key is "Filter" or "ExcludedFilter" && property.Value is JsonArray array) {
                        var values = array.Select(v => v?.GetValue<string>()).ToHashSet();
                        foreach (var (custom, source) in clones) if (values.Contains(source) && !values.Contains(custom)) { array.Add(custom); changed = true; }
                    } else Visit(property.Value);
                } else if (n is JsonArray array) foreach (var child in array) Visit(child);
            }
            Visit(node["_props"]);
            if (changed) templates.Items[id] = ContentCompiler.Decode<SPTarkov.Server.Core.Models.Eft.Common.Tables.TemplateItem>(node);
        }
    }

    static void AddClonePreset(ItemDefinition definition, Dictionary<string,string> clones, GlobalTable globals, ICloner cloner)
    {
        var source = clones.GetValueOrDefault(definition.Id, definition.CloneFrom);
        var native = globals.ItemPresets.Values.FirstOrDefault(p => p.Encyclopedia?.ToString() == source);
        if (native == null || native.Items == null || native.Items.Count == 0) return;
        var copy = cloner.Clone(native)!;
        var root = copy.Items?.FirstOrDefault(i => i.Template.ToString() == source && i.ParentId == null);
        if (root == null) return;
        root.Template = new(definition.Id);
        var presetId = ContentCompiler.StableId("loot-preset:" + definition.Id);
        copy.Id = new(presetId); copy.Encyclopedia = new(definition.Id);
        globals.ItemPresets[new(presetId)] = copy;
    }
}
