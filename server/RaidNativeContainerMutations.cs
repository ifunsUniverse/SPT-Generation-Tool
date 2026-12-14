using System.Text.Json;
using System.Text.RegularExpressions;

namespace SptGeneration;

public static class RaidNativeContainerMutations
{
    public sealed record Proof(string SceneName, string RootName, string[] Chain, float[] OriginalPosition,
        float[] OriginalRotation, float[] OriginalScale, string[] MemberIds);
    public sealed record Mutation(string Id, string Alias, string ObjectState, float[]? Position, float[]? Rotation, float[]? Scale, Proof Reference);
    static string Text(JsonElement e, string name) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var p)
        && p.ValueKind == JsonValueKind.String ? p.GetString() ?? "" : "";
    static JsonElement Field(JsonElement e, string name) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var p) ? p : default;
    static InvalidDataException Invalid(string message) => new("Invalid native container mutation: " + message);
    static float[]? Vec(JsonElement e, string name, int length, bool required = false)
    {
        var field = Field(e, name);
        if (!required && field.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return null;
        if (field.ValueKind != JsonValueKind.Array || field.GetArrayLength() != length) throw Invalid(name);
        return field.EnumerateArray().Select(v => v.TryGetSingle(out var n) && float.IsFinite(n) && Math.Abs(n) < 10000
            ? n : throw Invalid(name)).ToArray();
    }
    static string[] Strings(JsonElement e, string name, int max)
    {
        var field = Field(e, name);
        if (field.ValueKind != JsonValueKind.Array || field.GetArrayLength() < 1 || field.GetArrayLength() > max) throw Invalid(name);
        return field.EnumerateArray().Select(v => v.ValueKind == JsonValueKind.String && v.GetString() is {Length: >0 and <=200} s
            ? s : throw Invalid(name)).ToArray();
    }
    public static Mutation[] Read(JsonElement pack)
    {
        var source = Field(pack, "worldModifications");
        if (source.ValueKind != JsonValueKind.Array) return [];
        var changes = source.EnumerateArray().Where(e => Field(e, "nativeContainerMutation").ValueKind is not JsonValueKind.Undefined
            && Field(e, "enabled").ValueKind == JsonValueKind.True).ToArray();
        if (changes.Length == 0) return [];
        if (changes.Length > 256 || (Text(Field(pack, "environment"), "variantId") != "original" && Text(pack,"containerRuntimeVariantId") != "backport")) throw Invalid("map variant or mutation count");
        var usedIds = new HashSet<string>(StringComparer.Ordinal);
        return changes.Select(change =>
        {
            var reference = Field(change, "nativeContainerMutation");
            var scene = Text(reference, "sceneName"); var root = Text(reference, "rootName");
            var chain = Strings(reference, "chain", 32); var ids = Strings(reference, "memberIds", 8);
            var cabinet = Regex.IsMatch(root, @"^card_file(?:_?\d+)?(?: \(\d+\))?$", RegexOptions.IgnoreCase);
            var rootSupported = cabinet || Regex.IsMatch(root, @"^(?:s?container_[\w.-]+|safe(?:_\d+(?:_[A-Z])?)?|loot_container[\w.-]*|plastic_suitcase_[\w]+_open|jacket_\d+|cushbox_\d+|pc_(?:systemunitaegis|block)_\d+)(?: \(\d+\))?$", RegexOptions.IgnoreCase);
            var id = Text(change, "id"); var iid = Text(change,"interactiveId");
            if (scene.Length is < 1 or > 200 || !rootSupported || chain[0] != root ||
                !Guid.TryParse(id, out _) || (cabinet ? ids.Length != 4 : ids.Length != 1) ||
                ids.Any(x => !Regex.IsMatch(x, @"\A(?:container_[A-Za-z0-9_. -]{1,140}|Lootable_\d{1,12})\z") || !usedIds.Add(x)) ||
                (iid.Length > 0 && !ids.Contains(iid, StringComparer.Ordinal))) throw Invalid("scene hierarchy or container identity");
            var state = Text(change, "objectState");
            var p = Vec(change,"position",3); var r = Vec(change,"rotation",3); var s = Vec(change,"scale",3);
            var authoredContainer = Field(change, "container");
            if (state is not ("" or "original" or "disabled" or "removed") ||
                (state is "" or "original") && p == null && r == null && s == null ||
                s?.Any(n => n < .25f || n > 3f) == true ||
                Text(change, "opening") != "" || Text(change, "lockState") != "" || Text(change, "requiredKeyId") != "" ||
                Field(change, "colliderOverrides") is { ValueKind: JsonValueKind.Array } colliders && colliders.GetArrayLength() > 0 ||
                Text(authoredContainer, "lockState") is not ("" or "original") || Text(authoredContainer, "mode") is not ("" or "vanilla") ||
                Text(authoredContainer,"requiredKeyId") != "" ||
                Field(authoredContainer,"items") is {ValueKind: JsonValueKind.Array} items && items.GetArrayLength() > 0) throw Invalid("unsupported operation");
            var rotation = Vec(reference,"originalRotation",4,true)!;
            var magnitudeSquared = rotation.Sum(x => x * x);
            if (magnitudeSquared is < .99f or > 1.01f) throw Invalid("native rotation");
            return new Mutation(id, Text(change, "alias"), state, p, r, s, new Proof(scene, root, chain,
                Vec(reference,"originalPosition",3,true)!,rotation,Vec(reference,"originalScale",3,true)!,ids));
        }).ToArray();
    }
}

