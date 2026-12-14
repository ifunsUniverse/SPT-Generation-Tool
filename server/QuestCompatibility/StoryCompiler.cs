// Adapted from TraderGen (ShaneeexD, MIT). See TraderGen-LICENSE.txt in this directory.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Globalization;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Models.Spt.Mod;

namespace SptGeneration.QuestCompatibility;

internal static class StoryCompiler
{

    private static string DeriveStableId(string seed) => ContentCompiler.StableId(seed);
    private static string GenerateId() => throw new InvalidDataException("An advanced quest reward needs a stable ID.");

    public static NewQuestDetails Compile(QuestDefinition wrapper, TemplateTable templates, LocaleTable locales, Func<string,bool> itemExists)
    {
        var quest=wrapper.TraderGenStory!.Value.Deserialize<StoryQuestDefinition>() ?? throw new InvalidDataException("Missing story quest.");
        if (quest.Id!=wrapper.Id || quest.TraderId!=wrapper.TraderId || quest.Requirements.PlayerLevel!=wrapper.MinLevel ||
            (quest.Requirements.PreviousQuest??"")!=(wrapper.PreviousQuestId??""))throw new InvalidDataException("Advanced quest identity or prerequisite mismatch.");
        if(quest.Objectives.Count is <1 or >50 || quest.ObjectivePaths.Count!=0 || quest.CompletionLogic!="all" ||
           quest.TimedQuest is {Enabled:true} || quest.QuestConflicts.Count!=0 || quest.Requirements.PreviousQuestDelaySeconds<0 ||
           quest.Rewards.RandomItemPools.Count!=0 || quest.Rewards.Recipes.Count!=0 || quest.Rewards.UnlockAssortItems.Count!=0 ||
           !string.IsNullOrEmpty(quest.Rewards.Pockets))throw new InvalidDataException("Unsupported advanced story rules.");
        var zoneIds=wrapper.TraderGenZones.Select(z=>z.ZoneId).ToHashSet(StringComparer.Ordinal);
        foreach(var o in quest.Objectives){
           var maximum=o.Type.StartsWith("handover",StringComparison.Ordinal)&&o.ItemTpl!=null&&ContentCompiler.CurrencyIds.ContainsValue(o.ItemTpl)?100000000:1000000;
           if(o.Count<1 || o.Count>maximum || (o.Type is not ("handover_item" or "handover_fir_item" or "find_item" or "leave_item_at_location" or "kill_enemy" or "survive_location" or "extract_location" or "zone_visit" or "zone_place_item")))throw new InvalidDataException("Unsupported advanced quest objective.");
           if(o.Type is "find_item" or "handover_item" or "handover_fir_item" or "leave_item_at_location")CheckItem(o.ItemTpl);
           if(o.Type=="zone_place_item")CheckItem(o.PlantItemTpl);
           if(o.Type is "zone_visit" or "zone_place_item" or "leave_item_at_location"){
              if(o.ZoneId==null||!zoneIds.Contains(o.ZoneId))throw new InvalidDataException("Advanced quest zone is missing: "+o.ZoneId);
           }
        }
        foreach(var reward in quest.Rewards.Items.Concat(quest.Rewards.InitialEquipment)){
            CheckItem(reward.ItemTpl);
            if(reward.Count<1||reward.Children is { Count:>0 })throw new InvalidDataException("Unsupported advanced item reward.");
        }

        void CheckItem(string? id){if(id==null||!itemExists(id))throw new InvalidDataException("Advanced quest requires missing item template "+id+".");}
        quest.Name=wrapper.Name;
        quest.Description=wrapper.Description;
        var translations=new JsonObject();
        var native=BuildStoryQuest(quest,translations,templates.Quests.Values.First().Image??"/files/quest/icon/default.png",templates,locales,[]);
        SplitMoneyStacks(native,templates);
        foreach(var key in new[]{"note","declinePlayerMessage","changeQuestMessageText"})translations[quest.Id+" "+key]="";
        var dict=translations.ToDictionary(kv=>kv.Key,kv=>kv.Value?.GetValue<string>()??"");
        return new(){NewQuest=ContentCompiler.Decode<Quest>(native),Locales=locales.Global.Keys.DefaultIfEmpty("en").ToDictionary(lang=>lang,_=>new Dictionary<string,string>(dict))};
    }

    private static void SplitMoneyStacks(JsonObject quest, TemplateTable templates)
    {
        foreach(var phase in new[]{"Started","Success"}){
            var rewards=quest["rewards"]![phase]!.AsArray();
            for(var i=0;i<rewards.Count;i++){
                var reward=rewards[i]!;
                if(reward["items"] is not JsonArray {Count:1} items || items[0] is not JsonObject root)continue;
                var tpl=root["_tpl"]?.GetValue<string>();
                if(tpl==null||!ContentCompiler.CurrencyIds.ContainsValue(tpl))continue;
                var limit=ContentCompiler.Node(templates.Items[tpl].Properties!)["StackMaxSize"]?.GetValue<int>()??500000;
                var amount=root["upd"]!["StackObjectsCount"]!.GetValue<int>();
                if(limit<=0||amount>100000000)throw new InvalidDataException("Invalid story currency reward.");
                if(amount<=limit)continue;
                var startId=reward["id"]!.GetValue<string>();
                rewards.RemoveAt(i);
                int part=0;
                while(amount>0){
                    var count=Math.Min(amount,limit);amount-=count;
                    var row=reward.DeepClone();var item=row["items"]![0]!;
                    var rootId=DeriveStableId(startId+":stack-item:"+part);
                    row["target"]=rootId;row["id"]=DeriveStableId(startId+":stack-reward:"+part++);
                    item["_id"]=rootId;item["upd"]!["StackObjectsCount"]=count;
                    row["value"]=count.ToString(CultureInfo.InvariantCulture);
                    rewards.Insert(i++,row);
                }
                i--;
            }
            for(var i=0;i<rewards.Count;i++)rewards[i]!["index"]=i;
        }
    }

    private static JsonObject BuildStoryQuest(
        StoryQuestDefinition quest,
        JsonObject locales,
        string fallbackImage,
        TemplateTable templateTable,
        LocaleTable localeTable,
        Dictionary<string, ProductionSchemeDefinition> schemes)
    {
        var questId = quest.Id;

        // Build AvailableForStart conditions
        var startConditions = new JsonArray();

        // Player level requirement
        startConditions.Add(new JsonObject
        {
            ["compareMethod"] = ">=",
            ["conditionType"] = "Level",
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = DeriveStableId($"{questId}:start:level"),
            ["index"] = 0,
            ["parentId"] = "",
            ["value"] = quest.Requirements.PlayerLevel,
            ["visibilityConditions"] = new JsonArray(),
        });

        // Previous quest requirement
        if (!string.IsNullOrWhiteSpace(quest.Requirements.PreviousQuest))
        {
            startConditions.Add(new JsonObject
            {
                ["availableAfter"] = quest.Requirements.PreviousQuestDelaySeconds ?? 0,
                ["conditionType"] = "Quest",
                ["dispersion"] = 0,
                ["dynamicLocale"] = false,
                ["globalQuestCounterId"] = "",
                ["id"] = DeriveStableId($"{questId}:start:quest"),
                ["index"] = 1,
                ["parentId"] = "",
                ["status"] = new JsonArray { 4 }, // 4 = Success
                ["target"] = quest.Requirements.PreviousQuest,
                ["visibilityConditions"] = new JsonArray(),
            });
        }

        // Build AvailableForFinish conditions (objectives)
        var finishConditions = BuildAvailableForFinishConditions(quest, locales, questId, templateTable, localeTable);

        // Build rewards
        var successRewards = BuildRewards(quest.Rewards, quest.TraderId, schemes, questId + ":success");

        // Determine quest type based on objectives
        var questType = DetermineQuestType(quest.Objectives);

        // Build locales
        locales[$"{questId} name"] = quest.Name;
        locales[$"{questId} description"] = quest.Description;
        locales[$"{questId} successMessageText"] = quest.SuccessMessage;
        locales[$"{questId} startedMessageText"] = quest.StartedMessage;
        locales[$"{questId} failMessageText"] = string.IsNullOrWhiteSpace(quest.FailureMessage)
            ? $"You have failed {quest.Name}."
            : quest.FailureMessage;
        locales[$"{questId} acceptPlayerMessage"] = quest.StartedMessage;
        locales[$"{questId} completePlayerMessage"] = quest.SuccessMessage;

        // Build BSG quest object
        var objectivePaths = quest.ObjectivePaths.Count > 0
            ? new JsonArray(quest.ObjectivePaths.Select(path => new JsonObject
            {
                ["id"] = path.Id,
                ["name"] = path.Name ?? path.Id,
                ["mode"] = string.IsNullOrWhiteSpace(path.Mode) ? "all" : path.Mode,
                ["objectives"] = new JsonArray(path.Objectives.Select(o => new JsonObject
                {
                    ["type"] = o.Type,
                    ["count"] = o.Count,
                    ["itemTpl"] = o.ItemTpl ?? string.Empty,
                    ["location"] = o.Location ?? string.Empty,
                    ["zoneId"] = o.ZoneId ?? string.Empty,
                    ["target"] = o.Target ?? string.Empty,
                }).ToArray()),
            }).ToArray())
            : new JsonArray();

        var timedQuest = quest.TimedQuest is { Enabled: true } ? new JsonObject
        {
            ["enabled"] = true,
            ["durationSeconds"] = quest.TimedQuest.DurationSeconds,
            ["penaltyType"] = quest.TimedQuest.PenaltyType,
            ["penaltyValue"] = quest.TimedQuest.PenaltyValue,
        } : new JsonObject
        {
            ["enabled"] = false,
            ["durationSeconds"] = 0,
            ["penaltyType"] = "reputation",
            ["penaltyValue"] = 0,
        };

        return new JsonObject
        {
            ["QuestName"] = quest.Name,
            ["_id"] = questId,
            ["traderId"] = quest.TraderId,
            ["type"] = questType,
            ["location"] = LocationHelper.ToQuestLocationId(quest.Location),
            ["image"] = fallbackImage,
            ["instantComplete"] = false,
            ["isKey"] = false,
            ["secretQuest"] = false,
            ["side"] = "Pmc",
            ["sideExclusive"] = "Pmc",
            ["description"] = $"{questId} description",
            ["startedMessageText"] = $"{questId} startedMessageText",
            ["successMessageText"] = $"{questId} successMessageText",
            ["failMessageText"] = $"{questId} failMessageText",
            ["acceptPlayerMessage"] = $"{questId} acceptPlayerMessage",
            ["declinePlayerMessage"] = $"{questId} declinePlayerMessage",
            ["completePlayerMessage"] = $"{questId} completePlayerMessage",
            ["changeQuestMessageText"] = $"{questId} changeQuestMessageText",
            ["name"] = $"{questId} name",
            ["note"] = $"{questId} note",
            ["restartable"] = false,
            ["canShowNotificationsInGame"] = true,
            ["completionLogic"] = string.IsNullOrWhiteSpace(quest.CompletionLogic) ? "all" : quest.CompletionLogic,
            ["objectivePaths"] = objectivePaths,
            ["timedQuest"] = timedQuest,
            ["conditions"] = new JsonObject
            {
                ["AvailableForStart"] = startConditions,
                ["AvailableForFinish"] = finishConditions,
                ["Fail"] = BuildConflictFailConditions(quest),
            },
            ["rewards"] = new JsonObject
            {
                ["Started"] = BuildInitialEquipmentRewards(quest.Rewards.InitialEquipment, questId + ":started"),
                ["Success"] = successRewards,
                ["Fail"] = BuildFailureRewards(quest, questId + ":failed"),
            },
        };
    }

    private static JsonArray BuildConflictFailConditions(StoryQuestDefinition quest)
    {
        var result = new JsonArray();
        for (var i = 0; i < quest.QuestConflicts.Count; i++)
        {
            var conflict = quest.QuestConflicts[i];
            result.Add(new JsonObject
            {
                ["availableAfter"] = 0,
                ["conditionType"] = "Quest",
                ["dispersion"] = 0,
                ["dynamicLocale"] = false,
                ["globalQuestCounterId"] = "",
                ["id"] = DeriveStableId($"{quest.Id}:conflict:{conflict.Id}"),
                ["index"] = i,
                ["parentId"] = "",
                ["status"] = new JsonArray { 4 },
                ["target"] = conflict.TriggerQuestId,
                ["visibilityConditions"] = new JsonArray(),
            });
        }
        return result;
    }

    private static JsonArray BuildFailureRewards(StoryQuestDefinition quest, string idSeed)
    {
        int stableIndex = 0;
        string GenerateId() => DeriveStableId(idSeed + ":" + stableIndex++);
        if (quest.FailureTraderStandingPenalty <= 0) return [];
        return new JsonArray(new JsonObject
        {
            ["availableInGameEditions"] = new JsonArray(),
            ["id"] = DeriveStableId($"{quest.Id}:conflict:standing-penalty"),
            ["index"] = 0,
            ["target"] = quest.TraderId,
            ["type"] = "TraderStanding",
            ["value"] = (-quest.FailureTraderStandingPenalty).ToString("F2", CultureInfo.InvariantCulture),
            ["unknown"] = false,
        });
    }

    private static JsonArray BuildAvailableForFinishConditions(
        StoryQuestDefinition quest,
        JsonObject locales,
        string questId,
        TemplateTable templateTable,
        LocaleTable localeTable)
    {
        var conditionIndex = 0;
        var finishConditions = new JsonArray();

        var pathGroups = quest.ObjectivePaths.Count > 0
            ? quest.ObjectivePaths.Where(path => path.Objectives.Count > 0).ToList()
            : [new QuestObjectivePath { Id = $"{questId}:legacy", Objectives = quest.Objectives }];

        foreach (var path in pathGroups)
        {
            var pathConditions = new JsonArray();
            var objectiveConditions = new Dictionary<string, List<JsonNode>>();
            var objectivesById = new Dictionary<string, QuestObjective>();
            for (var i = 0; i < path.Objectives.Count; i++)
            {
                var obj = path.Objectives[i];
                var objectiveId = obj.Id ?? i.ToString(CultureInfo.InvariantCulture);
                var conditions = BuildObjectiveCondition(obj, objectiveId, conditionIndex, locales, questId, templateTable, localeTable).ToList();
                objectiveConditions.Add(objectiveId, conditions);
                objectivesById.Add(objectiveId, obj);
                foreach (var c in conditions)
                    pathConditions.Add(c);
                conditionIndex += conditions.Count;
            }

            for (var i = 0; i < path.Objectives.Count; i++)
            {
                var obj = path.Objectives[i];
                var objectiveId = obj.Id ?? i.ToString(CultureInfo.InvariantCulture);
                var prerequisiteIds = new List<string>();
                var seenPrerequisites = new HashSet<string>();
                void AddPrerequisite(string id)
                {
                    if (!seenPrerequisites.Add(id)) return;
                    prerequisiteIds.Add(id);
                    foreach (var ancestorId in objectivesById[id].VisibilityPrerequisites)
                        AddPrerequisite(ancestorId);
                }
                // Include ancestors so pre-existing inventory/progress cannot reveal a later stage early.
                foreach (var id in obj.VisibilityPrerequisites)
                    AddPrerequisite(id);
                foreach (var condition in objectiveConditions[objectiveId])
                {
                    var visibility = condition["visibilityConditions"]!.AsArray();
                    foreach (var prerequisiteId in prerequisiteIds)
                    {
                        // A find-and-handover objective is complete only after both native conditions.
                        foreach (var prerequisite in objectiveConditions[prerequisiteId])
                        {
                            var targetId = prerequisite["id"]!.GetValue<string>();
                            visibility.Add(new JsonObject
                            {
                                ["conditionType"] = "CompleteCondition",
                                ["id"] = DeriveStableId($"{condition["id"]!.GetValue<string>()}:visibility:{targetId}"),
                                ["target"] = targetId,
                            });
                        }
                    }
                }
            }

            if (pathGroups.Count == 1 && quest.ObjectivePaths.Count == 0)
            {
                finishConditions = pathConditions;
                continue;
            }

            var pathGroupId = DeriveStableId($"{questId}:path:{path.Id}");
            var groupCondition = new JsonObject
            {
                ["conditionType"] = "CounterCreator",
                ["counter"] = new JsonObject
                {
                    ["conditions"] = pathConditions,
                    ["id"] = DeriveStableId($"{questId}:path:{path.Id}:counter"),
                },
                ["doNotResetIfCounterCompleted"] = false,
                ["dynamicLocale"] = false,
                ["globalQuestCounterId"] = "",
                ["id"] = pathGroupId,
                ["index"] = finishConditions.Count,
                ["isNecessary"] = string.Equals(quest.CompletionLogic, "all", StringComparison.OrdinalIgnoreCase) || pathGroups.Count == 1,
                ["oneSessionOnly"] = false,
                ["parentId"] = "",
                ["type"] = "ObjectivePath",
                ["value"] = 1,
                ["visibilityConditions"] = new JsonArray(),
            };
            finishConditions.Add(groupCondition);
        }

        return finishConditions;
    }

    // Objective builders

    private static IEnumerable<JsonNode> BuildObjectiveCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId, TemplateTable templateTable, LocaleTable localeTable)
    {
        switch (obj.Type.ToLowerInvariant())
        {
            case "handover_item":
                yield return BuildHandoverCondition(obj, objectiveIndex, conditionIndex, false, locales, questId, templateTable, localeTable);
                break;
            case "handover_fir_item":
                yield return BuildHandoverCondition(obj, objectiveIndex, conditionIndex, true, locales, questId, templateTable, localeTable);
                break;
            case "find_item":
                foreach (var c in BuildFindItemCondition(obj, objectiveIndex, conditionIndex, locales, questId, templateTable, localeTable))
                {
                    yield return c;
                }
                break;
            case "leave_item_at_location":
                yield return BuildLeaveItemAtLocationCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            case "kill_enemy":
                yield return BuildKillCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            case "survive_location":
                yield return BuildSurviveCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            case "extract_location":
                yield return BuildExtractCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            case "zone_visit":
                yield return BuildZoneVisitCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            case "zone_kill":
                yield return BuildZoneKillCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            case "zone_place_item":
                yield return BuildZonePlaceItemCondition(obj, objectiveIndex, conditionIndex, locales, questId);
                break;
            default:
                throw new InvalidOperationException($"Unknown objective type: {obj.Type}");
        }
    }

    private static JsonObject BuildHandoverCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, bool foundInRaid, JsonObject locales, string questId, TemplateTable templateTable, LocaleTable localeTable)
    {
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");

        // Build locale for this objective
        var firText = foundInRaid ? "found in raid " : "";
        var itemName = GetItemName(templateTable, localeTable, obj.ItemTpl);
        var desc = obj.Description ?? $"Hand over {obj.Count} {firText}{itemName}";
        locales[condId] = desc;


        return new JsonObject
        {
            ["conditionType"] = "HandoverItem",
            ["dogtagLevel"] = 0,
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["isEncoded"] = false,
            ["maxDurability"] = 100,
            ["minDurability"] = 0,
            ["onlyFoundInRaid"] = foundInRaid,
            ["parentId"] = "",
            ["target"] = new JsonArray { obj.ItemTpl! },
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
        };
    }

    private static IEnumerable<JsonNode> BuildFindItemCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId, TemplateTable templateTable, LocaleTable localeTable)
    {
        var findCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:find");
        var handoverCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:handover");
        var visCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:vis");

        var itemName = GetItemName(templateTable, localeTable, obj.ItemTpl);
        var desc = obj.Description ?? $"Find {obj.Count} {itemName}";
        locales[findCondId] = desc;


        var findCondition = new JsonObject
        {
            ["conditionType"] = "FindItem",
            ["id"] = findCondId,
            ["index"] = conditionIndex,
            ["target"] = new JsonArray { obj.ItemTpl! },
            ["value"] = obj.Count,
            ["onlyFoundInRaid"] = false,
            ["countInRaid"] = obj.CountInRaid,
            ["minDurability"] = 0,
            ["maxDurability"] = 100,
            ["dogtagLevel"] = 0,
            ["dynamicLocale"] = false,
            ["isEncoded"] = false,
            ["parentId"] = "",
            ["visibilityConditions"] = new JsonArray(),
        };

        yield return findCondition;

        if (!obj.HandoverAfterFind)
        {
            yield break;
        }

        var handoverDesc = $"Hand over {obj.Count} {itemName}";
        locales[handoverCondId] = handoverDesc;


        yield return new JsonObject
        {
            ["conditionType"] = "HandoverItem",
            ["id"] = handoverCondId,
            ["index"] = conditionIndex + 1,
            ["target"] = new JsonArray { obj.ItemTpl! },
            ["value"] = obj.Count,
            ["onlyFoundInRaid"] = false,
            ["dogtagLevel"] = 0,
            ["dynamicLocale"] = false,
            ["isEncoded"] = false,
            ["minDurability"] = 0,
            ["maxDurability"] = 100,
            ["parentId"] = "",
            ["visibilityConditions"] = new JsonArray
            {
                new JsonObject
                {
                    ["conditionType"] = "CompleteCondition",
                    ["id"] = visCondId,
                    ["target"] = findCondId,
                },
            },
        };
    }

    private static string GetItemName(TemplateTable templateTable, LocaleTable localeTable, string? itemTpl)
    {
        if (string.IsNullOrWhiteSpace(itemTpl)) return "item";

        try
        {
            var globalLocales = localeTable.Global;
            if (globalLocales.TryGetValue("en", out var enLocale))
            {
                var data = enLocale.Value;
                if (data != null)
                {
                    if (data.TryGetValue($"{itemTpl} Name", out var name) && !string.IsNullOrWhiteSpace(name))
                    {
                        return name;
                    }

                    if (data.TryGetValue($"{itemTpl} ShortName", out var shortName) && !string.IsNullOrWhiteSpace(shortName))
                    {
                        return shortName;
                    }
                }
            }
        }
        catch
        {
            // Fallback to template name/id below
        }

        try
        {
            var items = templateTable.Items;
            if (items.TryGetValue(itemTpl, out var itemTemplate) && !string.IsNullOrWhiteSpace(itemTemplate.Name))
            {
                return itemTemplate.Name;
            }
        }
        catch
        {
            // Fallback to template id on error
        }

        return itemTpl;
    }

    private static JsonObject BuildKillCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");
        var killCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:kill");
        var counterId = DeriveStableId($"{questId}:obj{objectiveIndex}:counter");

        // Determine target and savageRole
        var target = obj.Target ?? "Savage";
        var savageRole = new JsonArray();

        // Certain targets map to savageRole rather than the "target" field
        var bsgTarget = target switch
        {
            "exUsec" or "pmcBot" or "sectantPriest" or "sectantWarrior"
                or "bossKnight" or "bossBully" or "bossKilla" or "bossKojaniy"
                or "bossSanitar" or "bossTagilla" or "bossGluhar" or "bossZryachiy"
                or "bossBoar" or "bossPartisan" or "bossKolontay"
                => "Savage",
            _ => target,
        };

        if (bsgTarget == "Savage" && target != "Savage" && target != "Any")
        {
            savageRole.Add(target);
        }

        // Build the kill sub-condition with advanced fields applied on top of the BSG defaults.
        var killCond = new JsonObject
        {
            ["bodyPart"] = obj.BodyPart?.Count > 0
                ? new JsonArray(obj.BodyPart.Select(bp => (JsonNode)bp).ToArray())
                : new JsonArray(),
            ["compareMethod"] = ">=",
            ["conditionType"] = "Kills",
            ["daytime"] = (obj.TimeFrom.HasValue || obj.TimeTo.HasValue)
                ? new JsonObject { ["from"] = obj.TimeFrom ?? 0, ["to"] = obj.TimeTo ?? 0 }
                : new JsonObject { ["from"] = 0, ["to"] = 0 },
            ["distance"] = (obj.MinDistance.HasValue, obj.MaxDistance.HasValue) switch
            {
                (true, _) => new JsonObject { ["compareMethod"] = ">=", ["value"] = obj.MinDistance.Value },
                (false, true) => new JsonObject { ["compareMethod"] = "<=", ["value"] = obj.MaxDistance.Value },
                _ => new JsonObject { ["compareMethod"] = ">=", ["value"] = 0 },
            },
            ["dynamicLocale"] = false,
            ["enemyEquipmentExclusive"] = new JsonArray(),
            ["enemyEquipmentInclusive"] = new JsonArray(),
            ["enemyHealthEffects"] = new JsonArray(),
            ["id"] = killCondId,
            ["resetOnSessionEnd"] = false,
            ["savageRole"] = savageRole,
            ["target"] = bsgTarget,
            ["value"] = 1,
            ["weapon"] = obj.WeaponTpls?.Count > 0
                ? new JsonArray(obj.WeaponTpls.Select(w => (JsonNode)w).ToArray())
                : new JsonArray(),
            ["weaponCaliber"] = new JsonArray(),
            ["weaponModsInclusive"] = new JsonArray(),
            ["weaponModsExclusive"] = new JsonArray(),
        };

        var counterConditions = new JsonArray { killCond };

        // Add Equipment condition for player-worn item restrictions.
        // In BSG format, equipmentInclusive/equipmentExclusive live on a separate
        // "Equipment" counter condition, NOT on "Kills". Each inner array is an OR group.
        if (obj.Wearing?.Count > 0 || obj.NotWearing?.Count > 0)
        {
            var equipCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:equip");
            var equipCond = new JsonObject
            {
                ["conditionType"] = "Equipment",
                ["dynamicLocale"] = false,
                ["id"] = equipCondId,
                ["IncludeNotEquippedItems"] = false,
            };
            if (obj.Wearing?.Count > 0)
            {
                equipCond["equipmentInclusive"] = new JsonArray(
                    obj.Wearing.Select(id => new JsonArray((JsonNode)id)).ToArray());
            }
            if (obj.NotWearing?.Count > 0)
            {
                equipCond["equipmentExclusive"] = new JsonArray(
                    obj.NotWearing.Select(id => new JsonArray((JsonNode)id)).ToArray());
            }
            counterConditions.Add(equipCond);
        }

        // Add location condition
        if (!string.IsNullOrWhiteSpace(obj.Location))
        {
            var locCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:loc");
            counterConditions.Add(new JsonObject
            {
                ["conditionType"] = "Location",
                ["dynamicLocale"] = false,
                ["id"] = locCondId,
                ["target"] = BuildLocationTargets(obj.Location),
            });
        }

        // Build locale for this objective with advanced condition hints.
        var locationDisplay = !string.IsNullOrWhiteSpace(obj.Location) ? LocationHelper.ToDisplayName(obj.Location) : null;
        var locationText = locationDisplay != null ? $" on {locationDisplay}" : "";
        var targetDisplay = GetTargetDisplayName(target);

        var distanceHint = obj.MinDistance.HasValue
            ? $" from {obj.MinDistance.Value}m+"
            : obj.MaxDistance.HasValue
                ? $" within {obj.MaxDistance.Value}m"
                : "";

        var timeHint = (obj.TimeFrom.HasValue || obj.TimeTo.HasValue)
            ? $" at night"
            : "";

        var bodyPartHint = obj.BodyPart?.Count > 0
            ? $" ({string.Join(", ", obj.BodyPart)})"
            : "";

        var desc = obj.Description ?? $"Eliminate {obj.Count} {targetDisplay}{locationText}{distanceHint}{timeHint}{bodyPartHint}";
        locales[condId] = desc;

        return new JsonObject
        {
            ["completeInSeconds"] = 0,
            ["conditionType"] = "CounterCreator",
            ["counter"] = new JsonObject
            {
                ["conditions"] = counterConditions,
                ["id"] = counterId,
            },
            ["doNotResetIfCounterCompleted"] = false,
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["oneSessionOnly"] = obj.OneSessionOnly,
            ["parentId"] = "",
            ["type"] = "Elimination",
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
        };
    }

    private static JsonObject BuildSurviveCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");
        var counterId = DeriveStableId($"{questId}:obj{objectiveIndex}:counter");
        var exitCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:exit");
        var locCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:loc");

        var counterConditions = new JsonArray
        {
            new JsonObject
            {
                ["conditionType"] = "ExitStatus",
                ["dynamicLocale"] = false,
                ["id"] = exitCondId,
                ["status"] = new JsonArray { "Survived", "Runner" },
            },
            new JsonObject
            {
                ["conditionType"] = "Location",
                ["dynamicLocale"] = false,
                ["id"] = locCondId,
                ["target"] = BuildLocationTargets(obj.Location!),
            },
        };

        if (!string.IsNullOrWhiteSpace(obj.RequiredExtract))
        {
            var exitNameCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:exitname");
            counterConditions.Add(new JsonObject
            {
                ["conditionType"] = "ExitName",
                ["dynamicLocale"] = false,
                ["id"] = exitNameCondId,
                ["exitName"] = obj.RequiredExtract,
            });
        }

        var locationDisplayName = LocationHelper.ToDisplayName(obj.Location!);
        var extractSuffix = !string.IsNullOrWhiteSpace(obj.RequiredExtract) ? $" via {obj.RequiredExtract}" : "";
        var desc = obj.Description ?? $"Survive and extract from {locationDisplayName}{extractSuffix} {obj.Count} time(s)";
        locales[condId] = desc;

        return new JsonObject
        {
            ["completeInSeconds"] = 0,
            ["conditionType"] = "CounterCreator",
            ["counter"] = new JsonObject
            {
                ["conditions"] = counterConditions,
                ["id"] = counterId,
            },
            ["doNotResetIfCounterCompleted"] = false,
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["oneSessionOnly"] = obj.OneSessionOnly,
            ["parentId"] = "",
            ["type"] = "Exploration",
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
        };
    }

    private static JsonObject BuildExtractCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        // extract_location is structurally the same as survive_location in BSG format
        return BuildSurviveCondition(obj, objectiveIndex, conditionIndex, locales, questId);
    }

    private static JsonObject BuildZoneVisitCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");
        var counterId = DeriveStableId($"{questId}:obj{objectiveIndex}:counter");
        var visitCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:visit");

        var desc = obj.Description ?? "Visit the designated zone";
        locales[condId] = desc;

        var counterConditions = new JsonArray
        {
            new JsonObject
            {
                ["conditionType"] = "VisitPlace",
                ["dynamicLocale"] = false,
                ["id"] = visitCondId,
                ["target"] = obj.ZoneId!,
                ["value"] = 1,
            },
        };

        return new JsonObject
        {
            ["completeInSeconds"] = obj.PlantTime ?? 0,
            ["conditionType"] = "CounterCreator",
            ["counter"] = new JsonObject
            {
                ["conditions"] = counterConditions,
                ["id"] = counterId,
            },
            ["doNotResetIfCounterCompleted"] = false,
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["oneSessionOnly"] = obj.OneSessionOnly,
            ["parentId"] = "",
            ["type"] = "Exploration",
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
        };
    }

    private static JsonObject BuildZoneKillCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        // Build a standard kill condition then inject an InZone sub-condition
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");
        var killCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:kill");
        var counterId = DeriveStableId($"{questId}:obj{objectiveIndex}:counter");
        var zoneCondId = DeriveStableId($"{questId}:obj{objectiveIndex}:zone");

        var target = obj.Target ?? "Savage";
        var savageRole = new JsonArray();
        var bsgTarget = target switch
        {
            "exUsec" or "pmcBot" or "sectantPriest" or "sectantWarrior"
                or "bossKnight" or "bossBully" or "bossKilla" or "bossKojaniy"
                or "bossSanitar" or "bossTagilla" or "bossGluhar" or "bossZryachiy"
                or "bossBoar" or "bossPartisan" or "bossKolontay"
                => "Savage",
            _ => target,
        };
        if (bsgTarget == "Savage" && target != "Savage" && target != "Any")
            savageRole.Add(target);

        var desc = obj.Description ?? $"Eliminate {obj.Count} enemies in the designated zone";
        locales[condId] = desc;

        var killCond = new JsonObject
        {
            ["bodyPart"] = new JsonArray(),
            ["compareMethod"] = ">=",
            ["conditionType"] = "Kills",
            ["daytime"] = new JsonObject { ["from"] = 0, ["to"] = 0 },
            ["distance"] = new JsonObject { ["compareMethod"] = ">=", ["value"] = 0 },
            ["dynamicLocale"] = false,
            ["enemyEquipmentExclusive"] = new JsonArray(),
            ["enemyEquipmentInclusive"] = new JsonArray(),
            ["enemyHealthEffects"] = new JsonArray(),
            ["id"] = killCondId,
            ["resetOnSessionEnd"] = obj.OneSessionOnly,
            ["savageRole"] = savageRole,
            ["target"] = bsgTarget,
            ["value"] = 1,
            ["weapon"] = new JsonArray(),
            ["weaponCaliber"] = new JsonArray(),
            ["weaponModsInclusive"] = new JsonArray(),
            ["weaponModsExclusive"] = new JsonArray(),
        };

        var counterConditions = new JsonArray
        {
            killCond,
            new JsonObject
            {
                ["conditionType"] = "InZone",
                ["dynamicLocale"] = false,
                ["id"] = zoneCondId,
                ["zoneIds"] = new JsonArray { obj.ZoneId! },
            },
        };

        return new JsonObject
        {
            ["completeInSeconds"] = 0,
            ["conditionType"] = "CounterCreator",
            ["counter"] = new JsonObject
            {
                ["conditions"] = counterConditions,
                ["id"] = counterId,
            },
            ["doNotResetIfCounterCompleted"] = false,
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["oneSessionOnly"] = obj.OneSessionOnly,
            ["parentId"] = "",
            ["type"] = "Elimination",
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
        };
    }

    private static JsonObject BuildZonePlaceItemCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");

        var desc = obj.Description ?? $"Place the required item at the designated location";
        locales[condId] = desc;

        return new JsonObject
        {
            ["conditionType"] = "PlaceBeacon",
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["parentId"] = "",
            ["plantTime"] = obj.PlantTime ?? 3,
            ["target"] = new JsonArray { obj.PlantItemTpl ?? "" },
            ["zoneId"] = obj.ZoneId ?? "",
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
        };
    }

    private static JsonObject BuildLeaveItemAtLocationCondition(QuestObjective obj, string objectiveIndex, int conditionIndex, JsonObject locales, string questId)
    {
        var condId = DeriveStableId($"{questId}:obj{objectiveIndex}:cond");

        var itemName = obj.ItemTpl ?? "item";
        var desc = obj.Description ?? $"Leave {itemName} at the designated location";
        locales[condId] = desc;


        return new JsonObject
        {
            ["conditionType"] = "LeaveItemAtLocation",
            ["countInRaid"] = false,
            ["dogtagLevel"] = 0,
            ["dynamicLocale"] = false,
            ["globalQuestCounterId"] = "",
            ["id"] = condId,
            ["index"] = conditionIndex,
            ["isEncoded"] = false,
            ["maxDurability"] = 100,
            ["minDurability"] = 0,
            ["onlyFoundInRaid"] = false,
            ["parentId"] = "",
            ["plantTime"] = obj.PlantTime ?? 20,
            ["target"] = new JsonArray { obj.ItemTpl ?? "" },
            ["value"] = obj.Count,
            ["visibilityConditions"] = new JsonArray(),
            ["zoneId"] = obj.ZoneId ?? "",
        };
    }

    // Returns a JsonArray of location target strings for counter conditions.
    // Ground Zero has two variants (Sandbox / sandbox_high) so both are included
    // to ensure objectives track regardless of player level.
    private static JsonArray BuildLocationTargets(string location)
    {
        if (string.Equals(location, "Sandbox", StringComparison.OrdinalIgnoreCase))
            return new JsonArray { "Sandbox", "Sandbox_high" };
        if (string.Equals(location, "Sandbox_high", StringComparison.OrdinalIgnoreCase))
            return new JsonArray { "Sandbox_high", "Sandbox" };
        if (string.Equals(location, "factory4", StringComparison.OrdinalIgnoreCase))
            return new JsonArray { "factory4_day", "factory4_night" };
        return new JsonArray { LocationHelper.ToBsgLocationTarget(location) };
    }

    // Reward builder

    private static JsonArray BuildInitialEquipmentRewards(List<ItemReward> items, string idSeed)
    {
        int stableIndex = 0;
        string GenerateId() => DeriveStableId(idSeed + ":" + stableIndex++);
        var result = new JsonArray();
        var index = 0;

        foreach (var item in items)
        {
            if (string.IsNullOrWhiteSpace(item.ItemTpl))
                continue;

            var itemId = GenerateId();
            var rewardItems = new JsonArray
            {
                new JsonObject
                {
                    ["_id"] = itemId,
                    ["_tpl"] = item.ItemTpl,
                    ["upd"] = new JsonObject
                    {
                        ["StackObjectsCount"] = item.Count,
                    },
                },
            };

            if (item.Children is { Count: > 0 })
                FlattenRewardChildren(item.Children, itemId, rewardItems);

            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["findInRaid"] = false,
                ["id"] = GenerateId(),
                ["index"] = index++,
                ["items"] = rewardItems,
                ["target"] = itemId,
                ["type"] = "Item",
                ["value"] = item.Count.ToString(),
                ["unknown"] = false,
            });
        }

        return result;
    }

    private static JsonArray BuildRewards(QuestRewards rewards, string traderId, Dictionary<string, ProductionSchemeDefinition> schemes, string idSeed)
    {
        int stableIndex = 0;
        string GenerateId() => DeriveStableId(idSeed + ":" + stableIndex++);
        var result = new JsonArray();
        var idx = 0;

        // XP reward
        if (rewards.Xp > 0)
        {
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["type"] = "Experience",
                ["value"] = rewards.Xp.ToString(),
                ["unknown"] = rewards.XpHidden ?? false,
            });
        }

        // Money reward
        if (rewards.Money is { Amount: > 0 })
        {
            var moneyTpl = ContentCompiler.CurrencyIds[rewards.Money.Currency];
            var moneyItemId = GenerateId();
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["findInRaid"] = true,
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["items"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["_id"] = moneyItemId,
                        ["_tpl"] = moneyTpl,
                        ["upd"] = new JsonObject
                        {
                            ["StackObjectsCount"] = rewards.Money.Amount,
                        },
                    },
                },
                ["target"] = moneyItemId,
                ["type"] = "Item",
                ["value"] = rewards.Money.Amount.ToString(),
                ["unknown"] = rewards.Money.Hidden ?? false,
            });
        }

        // Item rewards
        foreach (var item in rewards.Items)
        {
            var itemRewardId = GenerateId();
            var rewardItems = new JsonArray
            {
                new JsonObject
                {
                    ["_id"] = itemRewardId,
                    ["_tpl"] = item.ItemTpl,
                    ["upd"] = new JsonObject
                    {
                        ["StackObjectsCount"] = item.Count,
                    },
                },
            };

            // Flatten child attachments into the reward item list
            if (item.Children is { Count: > 0 })
            {
                FlattenRewardChildren(item.Children, itemRewardId, rewardItems);
            }

            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["findInRaid"] = true,
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["items"] = rewardItems,
                ["target"] = itemRewardId,
                ["type"] = "Item",
                ["value"] = item.Count.ToString(),
                ["unknown"] = item.Hidden ?? false,
            });
        }

        // Random item pool rewards
        if (rewards.TraderStanding > 0)
        {
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["target"] = traderId,
                ["type"] = "TraderStanding",
                ["value"] = rewards.TraderStanding.ToString("F2", CultureInfo.InvariantCulture),
                ["unknown"] = rewards.TraderStandingHidden ?? false,
            });
        }

        // Assortment unlock rewards
        for (var assortIdx = 0; assortIdx < rewards.UnlockAssortItems.Count; assortIdx++)
        {
            var assortItemId = rewards.UnlockAssortItems[assortIdx];
            var assortHidden = rewards.HiddenAssortItems != null && assortIdx < rewards.HiddenAssortItems.Count
                ? rewards.HiddenAssortItems[assortIdx]
                : false;
            var targetItemId = GenerateId();
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["gameMode"] = new JsonArray { "regular", "pve" },
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["isHidden"] = false,
                ["items"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["_id"] = targetItemId,
                        ["_tpl"] = assortItemId,
                    },
                },
                ["loyaltyLevel"] = 1,
                ["target"] = targetItemId,
                ["traderId"] = traderId,
                ["type"] = "AssortmentUnlock",
                ["unknown"] = assortHidden,
            });
        }

        // Recipe unlock rewards
        for (var recipeIdx = 0; recipeIdx < rewards.Recipes.Count; recipeIdx++)
        {
            var recipe = rewards.Recipes[recipeIdx];
            if (string.IsNullOrWhiteSpace(recipe)) continue;
            var recipeHidden = rewards.HiddenRecipes != null && recipeIdx < rewards.HiddenRecipes.Count
                ? rewards.HiddenRecipes[recipeIdx]
                : false;
            var targetItemId = GenerateId();
            var scheme = schemes.GetValueOrDefault(recipe);
            var recipeItems = new JsonArray
            {
                new JsonObject
                {
                    ["_id"] = targetItemId,
                    ["_tpl"] = scheme?.EndProduct ?? recipe,
                    ["upd"] = new JsonObject
                    {
                        ["StackObjectsCount"] = scheme?.Count ?? 1,
                    },
                },
            };

            var areaReq = scheme?.Requirements.FirstOrDefault(r =>
                r.Type.Equals("Area", StringComparison.OrdinalIgnoreCase));
            var loyaltyLevel = areaReq?.RequiredLevel ?? 1;

            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["gameMode"] = new JsonArray { "regular", "pve" },
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["isHidden"] = false,
                ["items"] = recipeItems,
                ["loyaltyLevel"] = loyaltyLevel,
                ["target"] = targetItemId,
                ["traderId"] = scheme?.AreaType ?? 0,
                ["type"] = "ProductionScheme",
                ["unknown"] = recipeHidden,
            });
        }

        // Stash row expansion reward
        if (rewards.StashRows > 0)
        {
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["type"] = "StashRows",
                ["value"] = rewards.StashRows.ToString(),
                ["unknown"] = rewards.StashRowsHidden ?? false,
            });
        }

        // Skill point rewards
        foreach (var skill in rewards.Skills)
        {
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["target"] = skill.Name,
                ["type"] = "Skill",
                ["value"] = skill.Points.ToString(),
                ["unknown"] = skill.Hidden ?? false,
            });
        }

        // Pocket upgrade reward
        if (!string.IsNullOrWhiteSpace(rewards.Pockets))
        {
            result.Add(new JsonObject
            {
                ["availableInGameEditions"] = new JsonArray(),
                ["id"] = GenerateId(),
                ["index"] = idx++,
                ["target"] = rewards.Pockets,
                ["type"] = "Pockets",
                ["unknown"] = rewards.PocketsHidden ?? false,
            });
        }

        return result;
    }

    private static string DetermineQuestType(List<QuestObjective> objectives)
    {
        if (objectives.Count == 0) return "PickUp";

        var firstType = objectives[0].Type.ToLowerInvariant();
        return firstType switch
        {
            "kill_enemy" => "Elimination",
            "survive_location" or "extract_location" => "Exploration",
            "handover_item" or "handover_fir_item" or "find_item" => "PickUp",
            _ => "PickUp",
        };
    }

    private static string GetTargetDisplayName(string target)
    {
        return target switch
        {
            "Savage" => "Scavs",
            "AnyPmc" => "PMCs",
            "Any" => "enemies",
            "exUsec" => "Rogues",
            "pmcBot" => "Raiders",
            "sectantPriest" => "Cultist Priests",
            "sectantWarrior" => "Cultist Warriors",
            "bossKnight" => "Knight",
            "bossBully" => "Reshala",
            "bossKilla" => "Killa",
            "bossKojaniy" => "Shturman",
            "bossSanitar" => "Sanitar",
            "bossTagilla" => "Tagilla",
            "bossGluhar" => "Gluhar",
            "bossZryachiy" => "Zryachiy",
            "bossBoar" => "Kaban",
            "bossPartisan" => "Partisan",
            "bossKolontay" => "Kolontay",
            _ => target,
        };
    }

    // Generate minimal transparent PNG placeholder.
    private static void FlattenRewardChildren(List<AssortChildItem> children, string parentId, JsonArray output)
    {
        foreach (var child in children)
        {
            var childId = child.ItemId ?? DeriveStableId(parentId + ":" + child.SlotId + ":" + output.Count);
            output.Add(new JsonObject
            {
                ["_id"] = childId,
                ["_tpl"] = child.ItemTpl,
                ["parentId"] = parentId,
                ["slotId"] = child.SlotId,
            });

            if (child.Children is { Count: > 0 })
            {
                FlattenRewardChildren(child.Children, childId, output);
            }
        }
    }

    // Generate 24-char hex ID.

}
