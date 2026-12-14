using System.Text.Json;
using HarmonyLib;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.Profile;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Services.Commerce;
using SPTarkov.Server.Core.Generators.Bot;

namespace SptGeneration;

// The client records raid outcomes atomically. The server reconciles that record
// against the authoritative PMC profile whenever it is next requested.
public static class StoryProfileRecovery
{
    sealed class Progress { public Dictionary<string, State> Encounters { get; set; } = []; }
    sealed class State { public bool Active { get; set; } public bool Completed { get; set; } public int Extracts { get; set; } public string TokenInstanceId { get; set; } = ""; }
    static readonly JsonSerializerOptions Options = new() { PropertyNameCaseInsensitive = true };
    static readonly object Gate = new();
    [ThreadStatic] static bool reconciling;
    static Harmony? harmony;
    static string? directory;
    static GenerationDocument? document;
    static MailSendService? mail;
    static BotGenerator? generator;
    static bool manifestReady;

    public static void Configure(string modDirectory, GenerationDocument content, MailSendService mailService, BotGenerator botGenerator)
    {
        lock (Gate)
        {
            directory = modDirectory; document = content; mail = mailService; generator = botGenerator; manifestReady = false;
            if (harmony != null) return;
            harmony = new Harmony("com.sptgeneration.story-profile");
            harmony.Patch(AccessTools.Method(typeof(SaveServer), nameof(SaveServer.GetProfile)),
                postfix: new HarmonyMethod(typeof(StoryProfileRecovery), nameof(AfterGetProfile)));
        }
    }

    static void AfterGetProfile(MongoId sessionId, SptProfile? __result)
    {
        if (reconciling || __result == null) return;
        try
        {
            reconciling = true;
            lock (Gate) {
                if (!manifestReady && directory != null && document != null && generator != null && document.Encounters.Count > 0) {
                    EncounterRegistry.Write(directory, document, generator, sessionId);
                    manifestReady = true;
                }
                Reconcile(sessionId, __result);
            }
        }
        catch (Exception error) { Console.Error.WriteLine("[SPT Generation] Story profile recovery failed: " + error); }
        finally { reconciling = false; }
    }

    static void Reconcile(MongoId sessionId, SptProfile profile)
    {
        if (directory == null || document == null || mail == null || document.Encounters.Count == 0) return;
        var pmc = profile.CharacterData?.PmcData;
        var inventory = pmc?.Inventory;
        var pmcId = pmc?.Id?.ToString();
        if (inventory?.Items == null || pmcId == null || !MongoId.IsValidMongoId(pmcId)) return;
        var file = System.IO.Path.Combine(directory, "story-progress", pmcId + ".json");
        if (!File.Exists(file)) return;
        var progress = JsonSerializer.Deserialize<Progress>(File.ReadAllText(file), Options);
        if (progress?.Encounters == null) return;
        foreach (var encounter in document.Encounters)
        {
            if (!progress.Encounters.TryGetValue(encounter.Id, out var state)) continue;
            var tokenId = EncounterRegistry.TokenId(encounter);
            var tokens = inventory.Items.Where(i => i.Template.ToString() == tokenId).ToList();
            if (state.Completed)
            {
                // The ledger is stored in the profile, so a sold reward is not mailed again.
                var marker = "sptGenerationStoryReward:" + encounter.Id;
                if (profile.ExtensionData?.ContainsKey(marker) == true) continue;
                var reward = new Item { Id = new MongoId(ContentCompiler.StableId("story-reward:" + pmcId + ":" + encounter.Id)), Template = new MongoId(encounter.TriggerItemId) };
                mail.SendSystemMessageToPlayer(sessionId, encounter.Name + " — the mark has lifted. Your item is yours to keep.", [reward], null, null);
                foreach (var token in tokens) inventory.Items.Remove(token);
                profile.ExtensionData ??= [];
                profile.ExtensionData[marker] = true;
                continue;
            }
            if (!state.Active || tokens.Count > 0 || inventory.QuestStashItems == null) continue;
            var instanceId = MongoId.IsValidMongoId(state.TokenInstanceId) ? state.TokenInstanceId : ContentCompiler.StableId("story-bound:" + pmcId + ":" + encounter.Id);
            inventory.Items.Add(new Item {
                Id = new MongoId(instanceId), Template = new MongoId(tokenId),
                ParentId = inventory.QuestStashItems.Value.ToString(), SlotId = "hideout"
            });
        }
    }
}
