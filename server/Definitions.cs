using System.Text.Json;

namespace SptGeneration;

public class GenerationDocument
{
    public int SchemaVersion { get; set; }
    public long Revision { get; set; }
    public string? UpdatedAt { get; set; }
    public List<ItemDefinition> Items { get; set; } = [];
    public List<BotDefinition> Bots { get; set; } = [];
    public List<TraderDefinition> Traders { get; set; } = [];
    public List<QuestDefinition> Quests { get; set; } = [];
    public List<EncounterDefinition> Encounters { get; set; } = [];
}
public class Definition
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public int Revision { get; set; }
    public string? CreatedAt { get; set; }
    public string? UpdatedAt { get; set; }
}
public class ItemAssetDependency
{
    public string BundleKey { get; set; } = "";
    public string Sha256 { get; set; } = "";
    public List<string> DependencyKeys { get; set; } = [];
}
public class ItemAssetDefinition
{
    public string Sha256 { get; set; } = "";
    public string BundleKey { get; set; } = "";
    public string Prefab { get; set; } = "";
    public string UnityVersion { get; set; } = "";
    public List<ItemAssetDependency>? Dependencies { get; set; }
    public List<string>? DependencyKeys { get; set; }
    public string? ProjectId { get; set; }
    public string? Kind { get; set; }
    public string? SourceId { get; set; }
    public string? SourceBundle { get; set; }
}
public class ItemDefinition : Definition
{
    public LootDistributionDefinition? LootDistribution { get; set; }
    public ItemEconomyDefinition? Economy { get; set; }
    public bool CanUnlockAllDoors { get; set; }
    public string CloneFrom { get; set; } = "";
    public string ShortName { get; set; } = "";
    public ItemAssetDefinition? Asset { get; set; }
    public Dictionary<string, GridSizeDefinition> GridSizes { get; set; } = [];
    public double Price { get; set; }
    public Dictionary<string, JsonElement> Overrides { get; set; } = [];
    public JsonElement? StimEffects { get; set; }
    public string? LimbRepair { get; set; }
    public SptGeneration.Effects.NightVisionSpec? NightVision { get; set; }
}
public class LootDistributionDefinition
{
    public bool Enabled { get; set; }
    public string Mode { get; set; } = "source";
    public double ChancePercent { get; set; }
    // Mode "independent" adds a new weighted entry without reducing native weights.
    // Older "source" and "containers" documents retain percentage-share semantics.
    public string PoolMode { get; set; } = "source";
    public double DefaultWeight { get; set; }
    public Dictionary<string, double> MapWeights { get; set; } = [];
    public Dictionary<string, double> ContainerWeights { get; set; } = [];
    public Dictionary<string, double> MapContainerWeights { get; set; } = [];
    public Dictionary<string, double> LoosePoolWeights { get; set; } = [];
    public List<string> DisabledMaps { get; set; } = [];
    public List<string> DisabledContainers { get; set; } = [];
    public bool LooseLoot { get; set; } = true;
    public bool ContainerLoot { get; set; } = true;
    public List<string> Maps { get; set; } = [];
    public List<string> Containers { get; set; } = [];
}
public class ItemEconomyDefinition
{
    public bool FleaAllowed { get; set; }
    public double ReferencePrice { get; set; }
    public bool TraderEnabled { get; set; }
    public List<ItemTraderOfferDefinition> Offers { get; set; } = [];
    // Null keeps the game's default trader buying rules for the clone.
    public List<string>? PlayerSellTraderIds { get; set; }
}
public class ItemTraderOfferDefinition
{
    public string Id { get; set; } = "";
    public string TraderId { get; set; } = "";
    public string Currency { get; set; } = "RUB";
    public double Price { get; set; }
    public int LoyaltyLevel { get; set; } = 1;
    public int Stock { get; set; } = 100;
    public int BuyLimit { get; set; }
}
public class GridSizeDefinition { public int Width { get; set; } public int Height { get; set; } }
public class BotDefinition : Definition
{
    public SptGeneration.Behavior.BehaviorPolicy? Behavior { get; set; }
    public string? LeaderId { get; set; }
    public string? Voice { get; set; }
    public BotAppearanceDefinition? Appearance { get; set; }
    public string BaseRole { get; set; } = "";
    public double Chance { get; set; }
    public int LevelMin { get; set; }
    public int LevelMax { get; set; }
    public double HealthMultiplier { get; set; }
    public Dictionary<string,double> Health { get; set; } = [];
    public List<string> Names { get; set; } = [];
    public List<string> Locations { get; set; } = [];
    public Dictionary<string, List<string>> Equipment { get; set; } = [];
    public Dictionary<string, WeaponBuildDefinition> WeaponBuilds { get; set; } = [];
    public Dictionary<string, InventoryContentDefinition> InventoryContents { get; set; } = [];
}
public class InventoryContentDefinition
{
    public string ContainerId { get; set; } = "";
    public List<InventoryEntryDefinition> Items { get; set; } = [];
}
public class InventoryEntryDefinition
{
    public string Id { get; set; } = "";
    public string Tpl { get; set; } = "";
    public string Grid { get; set; } = "";
    public int X { get; set; }
    public int Y { get; set; }
    public bool Rotated { get; set; }
    public int Count { get; set; } = 1;
}
public class WeaponBuildDefinition
{
    public string BaseId { get; set; } = "";
    public List<WeaponPartDefinition> Parts { get; set; } = [];
    public string AmmoId { get; set; } = "";
}
public class WeaponPartDefinition
{
    public string Parent { get; set; } = "root";
    public string Slot { get; set; } = "";
    public string Tpl { get; set; } = "";
}
public class BotAppearanceDefinition
{
    public string? Body { get; set; }
    public string? Feet { get; set; }
    public string? Hands { get; set; }
}
public class TraderDefinition : Definition
{
    public string CloneFrom { get; set; } = "";
    public bool Enabled { get; set; } = true;
    public string Nickname { get; set; } = "";
    public string Location { get; set; } = "";
    public string Currency { get; set; } = "RUB";
    public int RefreshSeconds { get; set; }
    public List<OfferDefinition> Offers { get; set; } = [];
    public Dictionary<int, TraderLoyaltyOverride> LoyaltyOverrides { get; set; } = [];
}
public class TraderLoyaltyOverride
{
    public int MinLevel { get; set; }
    public long MinSalesSum { get; set; }
    public double MinStanding { get; set; }
    public int BuyPriceCoef { get; set; }
    public int InsurancePriceCoef { get; set; }
}
public class OfferDefinition
{
    public string Id { get; set; } = "";
    public string ItemId { get; set; } = "";
    public Dictionary<string, GridSizeDefinition> GridSizes { get; set; } = [];
    public double Price { get; set; }
    public int Stock { get; set; }
    public int LoyaltyLevel { get; set; }
    public string? QuestId { get; set; }
}
public class QuestDefinition : Definition
{
    public System.Text.Json.JsonElement? TraderGenStory { get; set; }
    public List<QuestCompatibility.QuestZoneDefinition> TraderGenZones { get; set; } = [];
    public string TraderId { get; set; } = "";
    public int MinLevel { get; set; }
    public string? PreviousQuestId { get; set; }
    public List<ObjectiveDefinition> Objectives { get; set; } = [];
    public int RewardXp { get; set; }
    public int RewardRoubles { get; set; }
    public double RewardStanding { get; set; }
    public List<RewardItemDefinition> RewardItems { get; set; } = [];
}
public class ObjectiveDefinition
{
    public string Id { get; set; } = "";
    public string Type { get; set; } = "";
    public string ItemId { get; set; } = "";
    public int Count { get; set; }
    public bool FoundInRaid { get; set; }
    public string Target { get; set; } = "";
    public string Location { get; set; } = "";
    public string ZoneId { get; set; } = "";
    public string ZoneName { get; set; } = "";
}
public class RewardItemDefinition
{
    public string Id { get; set; } = "";
    public string ItemId { get; set; } = "";
    public int Count { get; set; }
}
public class EncounterDefinition : Definition
{
    public string TriggerItemId { get; set; } = "";
    public int RequiredExtracts { get; set; } = 3;
    public List<EncounterStageDefinition> Stages { get; set; } = [];
}
public class EncounterStageDefinition
{
    public string BotId { get; set; } = "";
    public int Count { get; set; } = 1;
}
