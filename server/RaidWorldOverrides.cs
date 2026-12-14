using System.Text.Json;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// Native door overrides that can be deployed to a raid. They are matched in-raid by the door's
// native interactive ID (WorldInteractiveObject.Id), which is stable for a map across sessions.
public static class RaidWorldOverrides
{
    public sealed record Door(string InteractiveId, string Opening, string LockState, string RequiredKeyId, string Alias);
    public sealed record ReferenceNode(string Name, float[] Position, float[] Rotation, float[] Scale);
    public sealed record ColliderSibling(string Name, string PathId, string[] Components);
    public sealed record NativeReference(string SceneName, string SourceHash, int SceneIndex, string Transform,
        ReferenceNode[] Chain, ColliderSibling[] Colliders, string[] OwnColliders);
    public sealed record StaticTransform(string Id, string Alias, NativeReference Reference, float[]? Position,
        float[]? Rotation, float[]? Scale);
    public sealed record ContainerItem(string SourceId, double Weight, int MinQuantity, int MaxQuantity, bool Enabled);
    public sealed record Container(string Id, string Alias, string InteractiveId, string Mode, string LockState,
        string RequiredKeyId, double ActivationChance, int MinSelections, int MaxSelections, ContainerItem[] Items);
    public sealed record LightSource(string Id,string Name,string Type,float[] Position,float[] Rotation,string Color,
        float Intensity,float Range,float SpotAngle,NativeReference? Reference);
    public sealed record Result(IReadOnlyList<Door> Doors, IReadOnlyList<StaticTransform> StaticTransforms,
        IReadOnlyList<Container> Containers, RaidCompanySafeReplacements.Replacement[] SafeReplacements, RaidCustomsContainerClones.Clone[] ContainerClones, RaidContainerClonePlan.Clone[] ClonePlan, string EnvironmentVariantId, string RuntimeVariantId, RaidNativeContainerMutations.Mutation[] NativeContainerMutations,LightSource[] RuntimeLights);
    static readonly Regex InteractiveId = new("^[A-Za-z0-9_.\\- ]{1,160}$", RegexOptions.Compiled);
    static readonly string[] TransformKeys = ["position", "rotation", "scale"];

    static string Text(JsonElement value, string key) =>
        value.TryGetProperty(key, out var item) && item.ValueKind == JsonValueKind.String ? item.GetString() ?? "" : "";

    static float[]? Values(JsonElement value, string key, int length, bool optional = false)
    {
        if (!value.TryGetProperty(key, out var field)) return optional ? null : throw new InvalidDataException($"Missing {key}.");
        if (field.ValueKind != JsonValueKind.Array || field.GetArrayLength() != length)
            throw new InvalidDataException($"Invalid {key} vector.");
        var result = field.EnumerateArray().Select(item => item.GetSingle()).ToArray();
        if (result.Any(number => !float.IsFinite(number) || Math.Abs(number) >= 10000))
            throw new InvalidDataException($"Invalid {key} vector value.");
        return result;
    }

    static LightSource[] ReadLights(JsonElement pack)
    {
        if (!pack.TryGetProperty("runtimeLights",out var array) || array.ValueKind == JsonValueKind.Null) return [];
        if (array.ValueKind != JsonValueKind.Array || array.GetArrayLength() > 128) throw new InvalidDataException("Invalid raid light list.");
        var ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        float Bounded(JsonElement light,string key,float min,float max)
        {
            var n=light.GetProperty(key).GetSingle();
            return float.IsFinite(n)&&n>=min&&n<=max?n:throw new InvalidDataException("Invalid raid light "+key+".");
        }
        float[] Vec(JsonElement obj,string key,int size)
        {
            var v=obj.GetProperty(key).EnumerateArray().Select(n=>n.GetSingle()).ToArray();
            return v.Length==size&&v.All(n=>float.IsFinite(n)&&Math.Abs(n)<10000)?v:
                throw new InvalidDataException("Invalid raid light vector.");
        }
        return array.EnumerateArray().Select(light=>{
            var id=Text(light,"id");var name=Text(light,"name");var type=Text(light,"type");var color=Text(light,"color");
            if (!Guid.TryParse(id,out _) || !ids.Add(id) || name.Length is <1 or >100 || type is not ("point" or "spot") ||
                !Regex.IsMatch(color,@"^#[a-fA-F0-9]{6}$")) throw new InvalidDataException("Invalid raid light.");
            NativeReference? reference=null;
            if(light.TryGetProperty("reference",out var r)&&r.ValueKind!=JsonValueKind.Null)
            {
                var scene=Text(r,"sceneName");var hash=Text(r,"sourceHash");var transform=Text(r,"transform");
                var sceneIndex=r.GetProperty("sceneIndex").GetInt32();
                var chain=r.GetProperty("chain").EnumerateArray()
                    .Select(n=>new ReferenceNode(Text(n,"name"),Vec(n,"position",3),Vec(n,"rotation",4),Vec(n,"scale",3))).ToArray();
                if(scene.Length is <1 or >180 || !Regex.IsMatch(hash,@"^[a-fA-F0-9]{16}$") || sceneIndex is <0 or >10000 ||
                    !Regex.IsMatch(transform,@"^\d+$") || chain.Length is <2 or >32 || chain.Any(n=>n.Name.Length is <1 or >250))
                    throw new InvalidDataException("Invalid raid light fixture reference.");
                reference=new NativeReference(scene,hash,sceneIndex,transform,chain,[],[]);
            }
            return new LightSource(id,name,type,Vec(light,"position",3),Vec(light,"rotation",3),color,
                Bounded(light,"intensity",0,20),Bounded(light,"range",.25f,100),Bounded(light,"spotAngle",1,179),reference);
        }).ToArray();
    }

    static NativeReference Reference(JsonElement change)
    {
        var identity = change.GetProperty("nativeReference");
        if (identity.ValueKind != JsonValueKind.Object || Text(identity, "sourceHash") != Text(change, "sourceHash") ||
            Text(identity, "transform") != Text(change, "transform") ||
            identity.GetProperty("sceneIndex").GetInt32() != change.GetProperty("sceneIndex").GetInt32())
            throw new InvalidDataException("Native source identity does not match the authored object.");
        var chain = identity.GetProperty("chain").EnumerateArray().Select(node =>
            new ReferenceNode(Text(node, "name"), Values(node, "position", 3)!, Values(node, "rotation", 4)!, Values(node, "scale", 3)!)).ToArray();
        if (chain.Length is < 2 or > 32 || chain.Any(node => string.IsNullOrEmpty(node.Name)))
            throw new InvalidDataException("Native object hierarchy is incomplete.");
        var colliders = identity.GetProperty("colliders").EnumerateArray().Select(item => new ColliderSibling(
            Text(item, "name"), Text(item, "pathId"), item.GetProperty("components").EnumerateArray().Select(value => value.GetString() ?? "").ToArray())).ToArray();
        if (colliders.Length > 16 || colliders.Any(item => item.Name.Length == 0 || item.Components.Length == 0 || item.Components.Any(type => !type.EndsWith("Collider", StringComparison.Ordinal))))
            throw new InvalidDataException("Associated collider identity is incomplete.");
        var own = identity.GetProperty("ownColliders").EnumerateArray().Select(item => item.GetString() ?? "").ToArray();
        return new NativeReference(Text(identity, "sceneName"), Text(identity, "sourceHash"),
            identity.GetProperty("sceneIndex").GetInt32(), Text(identity, "transform"), chain, colliders, own);
    }

    static int ReadSpawnChance(JsonElement entry)
    {
        if (!entry.TryGetProperty("spawnChance", out var value)) return 100;
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var chance) || chance is < 0 or > 100)
            throw new InvalidDataException("Added container spawn chance must be a whole percentage from 0 to 100.");
        return chance;
    }

    // Select each physical object once. Every drawer on a cabinet shares the same result;
    // only the retained plans go to both the loot generator and the client scene loader.
    public static Result ResolveAddedSpawns(Result world, JsonElement pack, Random random)
    {
        if (!pack.TryGetProperty("addedEnvironment", out var added) || added.ValueKind != JsonValueKind.Array) return world;
        var chances = added.EnumerateArray().ToDictionary(entry => Text(entry, "id"), ReadSpawnChance, StringComparer.OrdinalIgnoreCase);
        bool Spawns(string id) => !chances.TryGetValue(id, out var chance) || chance == 100 ||
            (chance > 0 && random.Next(100) < chance);
        return world with {
            SafeReplacements = world.SafeReplacements.Where(row => Spawns(row.EntryId)).ToArray(),
            ContainerClones = world.ContainerClones.Where(row => Spawns(row.EntryId)).ToArray(),
            ClonePlan = world.ClonePlan.Where(row => Spawns(row.EntryId)).ToArray()
        };
    }

    // The same parser is used by registry discovery and raid initialization.
    public static Result Read(JsonElement pack, TemplateTable templates)
    {
        if (pack.TryGetProperty("addedEnvironment", out var spawnEntries) && spawnEntries.ValueKind == JsonValueKind.Array)
            foreach (var entry in spawnEntries.EnumerateArray()) _ = ReadSpawnChance(entry);
        var safeReplacements = RaidCompanySafeReplacements.Read(pack);
        var nativeClones = RaidCustomsContainerClones.Read(pack);
        var clonePlan = RaidContainerClonePlan.Read(pack, templates);
        var variantId = pack.TryGetProperty("environment",out var environment) ? Text(environment,"variantId") : "original";
        var runtimeVariantId=Text(pack,"containerRuntimeVariantId");
        var nativeMutations = RaidNativeContainerMutations.Read(pack);
        var runtimeLights = ReadLights(pack);
        var mutatedIds=nativeMutations.Select(m=>m.Id).ToHashSet(StringComparer.Ordinal);
        if(clonePlan.Length>0 && variantId!="original" && runtimeVariantId!="backport") throw new InvalidDataException("Unverified raid variant for container clones.");
        var replacementIds = safeReplacements.Select(row => row.EntryId).Concat(nativeClones.Select(row=>row.EntryId)).Concat(clonePlan.Select(row=>row.EntryId)).ToHashSet();
        var replacedIds = safeReplacements.Select(row => row.OriginalEditId).ToHashSet();
        var doors = new List<Door>();
        var staticTransforms = new List<StaticTransform>();
        var containers = new List<Container>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        if (pack.TryGetProperty("addedEnvironment", out var added) && added.ValueKind == JsonValueKind.Array &&
            added.EnumerateArray().Any(entry => entry.TryGetProperty("enabled", out var on) && on.ValueKind == JsonValueKind.True && !replacementIds.Contains(Text(entry,"id"))))
            throw new InvalidDataException("Added environment objects and cloned containers are not yet supported in raids.");
        if (!pack.TryGetProperty("worldModifications", out var changes) || changes.ValueKind != JsonValueKind.Array)
            return new Result(doors, staticTransforms, containers, safeReplacements, nativeClones, clonePlan, variantId, runtimeVariantId, nativeMutations, runtimeLights);
        foreach (var change in changes.EnumerateArray())
        {
            if (!change.TryGetProperty("enabled", out var enabled) || enabled.ValueKind != JsonValueKind.True) continue;
            if (replacedIds.Contains(Text(change,"id")) || mutatedIds.Contains(Text(change,"id"))) continue;
            var id = Text(change, "interactiveId");
            var opening = Text(change, "opening");
            var lockState = Text(change, "lockState");
            var key = Text(change, "requiredKeyId");
            // Container loot settings left at vanilla loot and original lock are no-ops in a raid.
            var hasContainer = change.TryGetProperty("container", out var container) && container.ValueKind == JsonValueKind.Object && Text(container, "componentPathId").Length > 0;
            var neutralContainer = !hasContainer || (Text(container, "mode") == "vanilla" && Text(container, "lockState") is "" or "original" && Text(container, "requiredKeyId").Length == 0);
            // Older editor packs can carry an explicit "original" marker alongside a native
            // door state. It is a no-op, so keep the authored door state without changing its mesh.
            var objectState = Text(change, "objectState");
            var hasTransform = TransformKeys.Any(name => change.TryGetProperty(name, out _));
            var unsupported = objectState is not ("" or "original") ||
                (change.TryGetProperty("colliderOverrides", out var colliders) && colliders.ValueKind == JsonValueKind.Array && colliders.GetArrayLength() > 0) ||
                !neutralContainer;
            if (hasContainer && change.TryGetProperty("nativeContainer", out var nativeContainer) &&
                nativeContainer.ValueKind == JsonValueKind.Object && !hasTransform && objectState is "" or "original" &&
                !(change.TryGetProperty("colliderOverrides", out var edits) && edits.ValueKind == JsonValueKind.Array && edits.GetArrayLength() > 0))
            {
                var nativeId = Text(nativeContainer, "id");
                if (nativeId.Length == 0 || (id.Length > 0 && id != nativeId) || !seen.Add(nativeId))
                    throw new InvalidDataException($"Invalid or duplicate native container {nativeId}.");
                var mode = Text(container, "mode");
                var state = lockState.Length > 0 ? lockState : Text(container, "lockState");
                var authoredKey = key.Length > 0 ? key : Text(container, "requiredKeyId");
                if (mode is not ("vanilla" or "hybrid" or "custom") || state is not ("original" or "locked" or "unlocked") ||
                    state == "locked" && string.IsNullOrEmpty(authoredKey + Text(nativeContainer, "nativeKeyId")))
                    throw new InvalidDataException($"Invalid security or loot mode for container {nativeId}.");
                if (authoredKey.Length > 0 && UniversalKeys.Kind(authoredKey, templates.Items) != "mechanical")
                    throw new InvalidDataException($"Container {nativeId} needs a registered mechanical key.");
                var loot = container.GetProperty("items").EnumerateArray().Select(item => new ContainerItem(
                    Text(item, "sourceId"), item.GetProperty("weight").GetDouble(),
                    item.GetProperty("minQuantity").GetInt32(), item.GetProperty("maxQuantity").GetInt32(),
                    item.GetProperty("enabled").GetBoolean())).ToArray();
                if (loot.Any(item => !templates.Items.ContainsKey(new(item.SourceId))))
                    throw new InvalidDataException($"Container {nativeId} has an unavailable loot item.");
                containers.Add(new Container(Text(change, "id"), Text(change, "alias"), nativeId, mode, state,
                    authoredKey, container.GetProperty("activationChance").GetDouble(),
                    container.GetProperty("minSelections").GetInt32(), container.GetProperty("maxSelections").GetInt32(), loot));
                if (state is "locked" or "unlocked")
                    doors.Add(new Door(nativeId, "", state, authoredKey, Text(change, "alias")));
                continue;
            }
            if (!unsupported && !hasTransform && opening.Length + lockState.Length == 0 && (hasContainer || objectState == "original")) continue;
            if (!unsupported && hasTransform && id.Length == 0 && opening.Length + lockState.Length == 0)
            {
                try
                {
                    var reference = Reference(change);
                    var position = Values(change, "position", 3, true);
                    var rotation = Values(change, "rotation", 3, true);
                    var scale = Values(change, "scale", 3, true);
                    if (scale?.Any(value => Math.Abs(value) < .0001f) == true) throw new InvalidDataException("Scale contains zero.");
                    staticTransforms.Add(new StaticTransform(Text(change, "id"), Text(change, "alias"), reference, position, rotation, scale));
                    continue;
                }
                catch (Exception error) when (error is KeyNotFoundException or InvalidDataException or FormatException or InvalidOperationException)
                { throw new InvalidDataException($"{Text(change, "alias")} ({Text(change, "sourceFile")}/{Text(change, "transform")}): {error.Message}", error); }
            }
            if (id.Length == 0 || unsupported || hasTransform)
                throw new InvalidDataException($"{Text(change, "alias")} ({Text(change, "sourceFile")}/{Text(change, "transform")}): only native door and container state, lock and key overrides are supported in raids.");
            if (!InteractiveId.IsMatch(id) || !seen.Add(id)) throw new InvalidDataException($"Invalid or duplicate door {id}.");
            if (opening is not ("" or "open" or "closed") || lockState is not ("" or "locked" or "unlocked") || opening.Length + lockState.Length == 0)
                throw new InvalidDataException($"Invalid door override for {id}.");
            if (lockState == "locked" && opening == "open") throw new InvalidDataException($"Door {id} cannot start locked and open.");
            if (key.Length > 0 && (lockState != "locked" || UniversalKeys.Kind(key, templates.Items) != "mechanical"))
                throw new InvalidDataException($"Door {id} requires a registered mechanical key.");
            doors.Add(new Door(id, opening, lockState, key, Text(change, "alias")));
        }
        return new Result(doors, staticTransforms, containers, safeReplacements, nativeClones, clonePlan, variantId, runtimeVariantId, nativeMutations, runtimeLights);
    }

    public static IReadOnlyList<Door> Doors(JsonElement pack, TemplateTable templates) => Read(pack, templates).Doors;
}
