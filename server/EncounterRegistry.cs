using System.Text.Json;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Generators.Bot;
using SPTarkov.Server.Core.Models.Spt.Bots;
using SPTarkov.Server.Core.Models.Common;

namespace SptGeneration;

public static class EncounterRegistry
{
    public static string TokenId(EncounterDefinition encounter) => ContentCompiler.StableId("story-token:" + encounter.Id);

    public static Dictionary<string,string> RegisterTokens(GenerationDocument document, TemplateTable templates, LocaleTable locales)
    {
        var result = new Dictionary<string,string>();
        foreach (var encounter in document.Encounters)
        {
            var source = document.Items.Single(item => item.Id == encounter.TriggerItemId);
            var tokenId = TokenId(encounter);
            if (templates.Items.ContainsKey(new(tokenId))) throw new InvalidDataException("Story token ID collides with an installed item.");
            var node = ContentCompiler.Node(templates.Items[new(source.Id)]).AsObject();
            node["_id"] = tokenId;
            node["_name"] = encounter.Name + " (bound)";
            var props = node["_props"]!.AsObject();
            props["QuestItem"] = true;
            props["CanSellOnRagfair"] = false;
            props["DiscardingBlock"] = true;
            props["Name"] = encounter.Name;
            props["ShortName"] = source.ShortName;
            props["Description"] = encounter.Description;
            templates.Items[new(tokenId)] = ContentCompiler.Decode<TemplateItem>(node);
            foreach (var locale in locales.Global.Values) locale.AddTransformer(data => {
                if (data == null) throw new InvalidDataException("Story token locale could not be loaded.");
                data[tokenId + " Name"] = encounter.Name;
                data[tokenId + " ShortName"] = source.ShortName;
                data[tokenId + " Description"] = encounter.Description;
                return data;
            });
            if (!result.TryAdd(source.Id,tokenId)) throw new InvalidDataException("A discovery item can start only one story encounter.");
        }
        return result;
    }
    public static void Write(string directory, GenerationDocument document, BotGenerator generator, MongoId sessionId)
    {
        var file = System.IO.Path.Combine(directory, "story-runtime.json");
        var temporary = file + ".tmp";
        var entries = document.Encounters.Select(e => new
        {
            e.Id,
            e.Name,
            e.Description,
            e.TriggerItemId,
            tokenId = TokenId(e),
            e.RequiredExtracts,
            stages = e.Stages.Select(stage => new {
                stage.BotId,
                stage.Count,
                profiles = Enumerable.Range(0,stage.Count).Select(_ => {
                    var bot = document.Bots.Single(b => b.Id == stage.BotId);
                    var pmc = bot.BaseRole is "usec" or "bear" or "pmcusec" or "pmcbear";
                    var role = pmc ? (bot.BaseRole.Contains("usec") ? "pmcusec" : "pmcbear") : bot.BaseRole;
                    var details = new BotGenerationDetails { Role=role,RoleLowercase=role.ToLowerInvariant(),Side=pmc?(role=="pmcusec"?"Usec":"Bear"):"Savage",IsPmc=pmc,
                        BotDifficulty="normal",BotCountToGenerate=1,IsPlayerScav=false,Location="" };
                    var previous=BotPresetPatch.Forced;
                    try { BotPresetPatch.Forced=bot; return ContentCompiler.Node(generator.PrepareAndGenerateBot(sessionId,details)); }
                    finally { BotPresetPatch.Forced=previous; }
                }).ToList()
            }).ToList()
        }).ToList();
        File.WriteAllText(temporary, JsonSerializer.Serialize(new { schemaVersion = 1, encounters = entries },
            new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true }));
        File.Move(temporary, file, true);
    }
}
