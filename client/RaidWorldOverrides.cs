using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Comfort.Common;
using EFT;
using EFT.Interactive;
using Newtonsoft.Json;
using UnityEngine;

namespace SptGeneration.Client;

// Applies the selected raid pack's native overrides once per raid world.
// Uses EFT's own initial-state path (SetInitialSyncState), which sets the door state and
// angle so the door's colliders follow its transform. Unrelated doors are never touched.
public partial class Plugin
{
    sealed class RaidWorldFile
    {
        public int SchemaVersion { get; set; }
        public string MapId { get; set; } = "";
        public string PackId { get; set; } = "";
        public string Revision { get; set; } = "";
        public string SessionId { get; set; } = "";
        public DateTimeOffset GeneratedAt { get; set; }
        public string EnvironmentVariantId { get; set; } = "original";
        public string RuntimeVariantId { get; set; } = "";
        public List<RaidNativeContainerMutations.Mutation> NativeContainerMutations { get; set; } = new List<RaidNativeContainerMutations.Mutation>();
        public List<ContainerCloneGroupPlan> ContainerClonePlan { get; set; } = new List<ContainerCloneGroupPlan>();
        public List<CustomsContainerClone> CustomsContainerClones { get; set; } = new List<CustomsContainerClone>();
        public List<CompanySafeReplacement> CompanySafeReplacements { get; set; } = new List<CompanySafeReplacement>();
        public List<DoorOverride> Doors { get; set; } = new List<DoorOverride>();
        public List<RuntimeLight> Lights { get; set; } = new List<RuntimeLight>();
        public List<StaticOverride> StaticTransforms { get; set; } = new List<StaticOverride>();
    }
    sealed class DoorOverride
    {
        public string InteractiveId { get; set; } = "";
        public string Opening { get; set; } = "";
        public string LockState { get; set; } = "";
        public string RequiredKeyId { get; set; } = "";
        public string Alias { get; set; } = "";
    }
    sealed class ReferenceNode
    {
        public string Name { get; set; } = "";
        public float[] Position { get; set; } = Array.Empty<float>();
        public float[] Rotation { get; set; } = Array.Empty<float>();
        public float[] Scale { get; set; } = Array.Empty<float>();
    }
    sealed class ColliderSibling
    {
        public string Name { get; set; } = "";
        public string[] Components { get; set; } = Array.Empty<string>();
    }
    sealed class NativeReference
    {
        public string SceneName { get; set; } = "";
        public ReferenceNode[] Chain { get; set; } = Array.Empty<ReferenceNode>();
        public ColliderSibling[] Colliders { get; set; } = Array.Empty<ColliderSibling>();
    }
    sealed class StaticOverride
    {
        public string Id { get; set; } = "";
        public string Alias { get; set; } = "";
        public NativeReference Reference { get; set; } = new NativeReference();
        public float[]? Position { get; set; }
        public float[]? Rotation { get; set; }
        public float[]? Scale { get; set; }
    }

    GameWorld? overrideWorld;
    readonly Dictionary<Transform, (Vector3 position, Quaternion rotation, Vector3 scale)> originalStaticPoses = new();

    void RestoreStaticPoses()
    {
        foreach (var (target, original) in originalStaticPoses)
            if (target != null) { target.localPosition = original.position; target.localRotation = original.rotation; target.localScale = original.scale; }
        originalStaticPoses.Clear();
        ClearRaidLights();
        RaidNativeContainerMutations.Restore();
    }

    void UpdateRaidWorldOverrides()
    {
        if (string.IsNullOrEmpty(runtimeFile)) return;
        var current = Singleton<GameWorld>.Instantiated ? Singleton<GameWorld>.Instance : null;
        if (current == null) { RestoreStaticPoses(); overrideWorld = null; return; }
        // Wait for the local player: LocationId can be assigned before the map's
        // native scene objects exist. This check is cheap; the hierarchy scan below
        // still runs at most once for each loaded GameWorld.
        if (current == overrideWorld || current is HideoutGameWorld || string.IsNullOrEmpty(current.LocationId) || current.MainPlayer == null) return;
        RestoreStaticPoses();
        overrideWorld = current;
        try { ApplyRaidWorld(current); }
        catch (Exception error) { Logger.LogError("Raid world overrides were not applied: " + error); }
    }

    static bool Near(float a, float b) => Math.Abs(a - b) < .005f;
    static bool MatchesNode(Transform candidate, ReferenceNode node) =>
        candidate.name == node.Name && node.Position.Length == 3 && node.Rotation.Length == 4 && node.Scale.Length == 3 &&
        Near(candidate.localPosition.x, node.Position[0]) && Near(candidate.localPosition.y, node.Position[1]) && Near(candidate.localPosition.z, node.Position[2]) &&
        Quaternion.Angle(candidate.localRotation, new Quaternion(node.Rotation[0], node.Rotation[1], node.Rotation[2], node.Rotation[3])) < .5f &&
        Near(candidate.localScale.x, node.Scale[0]) && Near(candidate.localScale.y, node.Scale[1]) && Near(candidate.localScale.z, node.Scale[2]);

    static bool MatchesChain(Transform candidate, NativeReference reference)
    {
        var chain = reference.Chain;
        if (chain.Length < 2 || !candidate.gameObject.scene.IsValid() || !candidate.gameObject.scene.isLoaded) return false;
        if (!string.IsNullOrEmpty(reference.SceneName) &&
            !string.Equals(candidate.gameObject.scene.name, reference.SceneName, StringComparison.OrdinalIgnoreCase)) return false;
        for (var index = chain.Length - 1; index >= 0; index--)
        {
            if (candidate == null || !MatchesNode(candidate, chain[index])) return false;
            candidate = candidate.parent;
        }
        return true;
    }

    void Remember(Transform target)
    {
        if (!originalStaticPoses.ContainsKey(target))
            originalStaticPoses.Add(target, (target.localPosition, target.localRotation, target.localScale));
    }

    object ApplyStatic(StaticOverride entry, Transform[] all)
    {
        var matches = all.Where(target => target != null && target.name == entry.Reference.Chain.LastOrDefault()?.Name &&
            MatchesChain(target, entry.Reference)).Take(2).ToArray();
        if (matches.Length != 1) return new { entry.Id, entry.Alias, result = matches.Length == 0 ? "native object not found" : "native object identity ambiguous" };
        var target = matches[0];
        if (target.GetComponent<EFT.Interactive.WorldInteractiveObject>() != null ||
            target.parent?.GetComponent<EFT.Interactive.WorldInteractiveObject>() != null || target.GetComponent<Rigidbody>() != null)
            return new { entry.Id, entry.Alias, result = "interactive or dynamic object cannot be transformed" };
        var siblings = new List<Transform>();
        foreach (var collider in entry.Reference.Colliders)
        {
            var found = target.parent == null ? Array.Empty<Transform>() : target.parent.Cast<Transform>().Where(part =>
                part.name == collider.Name && collider.Components.All(type => part.GetComponents<Collider>().Any(component => component.GetType().Name == type)) &&
                Vector3.Distance(part.localPosition, target.localPosition) < .005f &&
                Quaternion.Angle(part.localRotation, target.localRotation) < .5f).Take(2).ToArray();
            if (found.Length != 1) return new { entry.Id, entry.Alias, result = "associated collider not found or ambiguous" };
            siblings.Add(found[0]);
        }
        var position = entry.Position?.Length == 3 ? new Vector3(entry.Position[0], entry.Position[1], entry.Position[2]) : target.localPosition;
        var rotation = entry.Rotation?.Length == 3 ? Quaternion.Euler(entry.Rotation[0], entry.Rotation[1], entry.Rotation[2]) : target.localRotation;
        var scale = entry.Scale?.Length == 3 ? new Vector3(entry.Scale[0], entry.Scale[1], entry.Scale[2]) : target.localScale;
        foreach (var part in siblings.Prepend(target))
        {
            Remember(part);
            part.localPosition = position; part.localRotation = rotation; part.localScale = scale;
        }
        Physics.SyncTransforms();
        return new { entry.Id, entry.Alias, result = "applied", colliders = siblings.Count };
    }

    void ApplyRaidWorld(GameWorld world)
    {
        var folder = Path.Combine(Path.GetDirectoryName(runtimeFile)!, "raid-world");
        var candidates = new[] { packProfile, world.MainPlayer?.ProfileId ?? "" }.Where(id => System.Text.RegularExpressions.Regex.IsMatch(id ?? "", "^[a-fA-F0-9]{24}$")).Distinct();
        var file = candidates.Select(id => Path.Combine(folder, id + ".json")).FirstOrDefault(File.Exists);
        if (file == null) return;
        var data = JsonConvert.DeserializeObject<RaidWorldFile>(File.ReadAllText(file));
        if (data?.SchemaVersion != 1 || !string.Equals(data.MapId, world.LocationId, StringComparison.OrdinalIgnoreCase)) return;
        // The server rewrites or deletes this file for every raid; an old one means a crashed session.
        if (DateTimeOffset.UtcNow - data.GeneratedAt > TimeSpan.FromHours(3)) { Logger.LogWarning("Ignoring stale raid door overrides from " + data.GeneratedAt); return; }
        var lightsApplied = 0;
        if (data.Lights.Count > 0)
        {
            // Match fixture poses before this pack moves or hides any native objects.
            if (CloneSceneVariantMatches(data) && (DateTimeOffset.UtcNow - data.GeneratedAt).Duration() < TimeSpan.FromMinutes(15))
                lightsApplied = ApplyRaidLights(world, data.Lights);
            else Logger.LogWarning("Authored lights not applied: scene variant or deployment revision does not match.");
        }
        var staticResults = new List<object>();
        if (data.StaticTransforms.Count > 0)
        {
            // One bounded full-map lookup per raid, never a frame-by-frame search.
            var transforms = Resources.FindObjectsOfTypeAll<Transform>();
            foreach (var entry in data.StaticTransforms)
            {
                object result;
                try { result = ApplyStatic(entry, transforms); }
                catch (Exception error) { result = new { entry.Id, entry.Alias, result = "failed: " + error.Message }; }
                staticResults.Add(result);
                var outcome = result.GetType().GetProperty("result")?.GetValue(result) as string;
                if (outcome != "applied") Logger.LogWarning($"Static raid object {entry.Alias} ({entry.Id}, scene {entry.Reference.SceneName}, " +
                    $"native path {string.Join("/", entry.Reference.Chain.Select(node => node.Name))}): {outcome}");
            }
        }
        var doors = new Dictionary<string, WorldInteractiveObject>(StringComparer.Ordinal);
        foreach (var candidate in LocationScene.GetAllObjects<WorldInteractiveObject>(true))
            // The editor authors the native hinged Door and searchable LootableContainer types only; keycard readers and other interactives are excluded.
            if (candidate != null && (candidate.GetType() == typeof(Door) || candidate is LootableContainer) && !doors.ContainsKey(candidate.Id)) doors.Add(candidate.Id, candidate);
        var results = new List<object>();
        foreach (var entry in data.Doors)
        {
            if (!doors.TryGetValue(entry.InteractiveId, out var door)) { results.Add(new { entry.InteractiveId, entry.Alias, result = "interactive object not found in this raid" }); continue; }
            var isContainer = door is LootableContainer;
            var native = door.DoorState & (EDoorState.Locked | EDoorState.Shut | EDoorState.Open);
            var nativeKey = door.KeyId;
            if (entry.LockState == "locked")
            {
                var key = string.IsNullOrEmpty(entry.RequiredKeyId) ? door.KeyId : entry.RequiredKeyId;
                if (string.IsNullOrEmpty(key)) { results.Add(new { entry.InteractiveId, entry.Alias, result = "skipped: locked without a key" }); continue; }
                door.KeyId = key;
            }
            var locked = entry.LockState == "locked" || (entry.LockState == "" && native == EDoorState.Locked);
            // Containers keep their native closed pose; only their lock state and key change.
            var target = locked ? EDoorState.Locked
                : isContainer ? (native == EDoorState.Open ? EDoorState.Open : EDoorState.Shut)
                : entry.Opening == "open" ? EDoorState.Open
                : entry.Opening == "closed" ? EDoorState.Shut
                : native == EDoorState.Locked || native == EDoorState.None ? EDoorState.Shut : native;
            door.SetInitialSyncState(new WorldInteractiveObject.InteractiveObjectStatusInfo(door.Id, target, 0f));
            door.InitialDoorState = door.DoorState;
            results.Add(new { entry.InteractiveId, entry.Alias, result = "applied", kind = isContainer ? "container" : "door", nativeState = native.ToString(), nativeKey,
                state = door.DoorState.ToString(), keyId = door.KeyId, angle = door.CurrentAngle, position = door.transform.position.ToString("F3") });
        }
        int nativeContainerMutationsApplied = 0;
        if (data.NativeContainerMutations.Count > 0) {
            if (CloneSceneVariantMatches(data)) nativeContainerMutationsApplied=RaidNativeContainerMutations.Apply(data.NativeContainerMutations, Remember, warning=>Logger.LogWarning(warning));
            else Logger.LogWarning("Native container moves/visibility not applied: the loaded raid variant differs from the published pack.");
            Logger.LogInfo($"[Native containers] Applied {nativeContainerMutationsApplied}/{data.NativeContainerMutations.Count} move/visibility edits.");
        }
        var applied = results.Count(item => item.GetType().GetProperty("result")?.GetValue(item) as string == "applied");
        var staticApplied = staticResults.Count(item => item.GetType().GetProperty("result")?.GetValue(item) as string == "applied");
        Logger.LogInfo($"Raid pack {data.PackId}: applied {applied}/{data.Doors.Count} door and container lock overrides, {staticApplied}/{data.StaticTransforms.Count} static transforms on {world.LocationId}.");
        File.WriteAllText(Path.ChangeExtension(file, ".applied.json"), JsonConvert.SerializeObject(new { data.PackId, data.Revision, data.SessionId, map = world.LocationId,
            appliedAt = DateTimeOffset.UtcNow, applied, requested = data.Doors.Count, doors = results,
            staticApplied, staticRequested = data.StaticTransforms.Count, staticTransforms = staticResults,
            nativeContainerMutationsApplied, nativeContainerMutationsRequested = data.NativeContainerMutations.Count, lightsApplied, lightsRequested = data.Lights.Count }, Formatting.Indented));
    }
}
