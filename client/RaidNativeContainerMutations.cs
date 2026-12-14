using System;
using System.Collections.Generic;
using System.Linq;
using EFT;
using EFT.Interactive;
using UnityEngine;

namespace SptGeneration.Client;

public static class RaidNativeContainerMutations
{
    public sealed class Proof
    {
        public string SceneName {get;set;} = "";
        public string RootName {get;set;} = "";
        public string[] Chain {get;set;} = Array.Empty<string>();
        public float[] OriginalPosition {get;set;} = Array.Empty<float>();
        public float[] OriginalRotation {get;set;} = Array.Empty<float>();
        public float[] OriginalScale {get;set;} = Array.Empty<float>();
        public string[] MemberIds {get;set;} = Array.Empty<string>();
    }
    public sealed class Mutation
    {
        public string Id {get;set;} = "";
        public string Alias {get;set;} = "";
        public string ObjectState {get;set;} = "";
        public float[]? Position {get;set;}
        public float[]? Rotation {get;set;}
        public float[]? Scale {get;set;}
        public Proof Reference {get;set;} = new Proof();
    }
    static readonly Dictionary<GameObject,bool> Visibility = new Dictionary<GameObject,bool>();
    static Vector3 V(float[] p) => new Vector3(p[0],p[1],p[2]);
    static bool Valid(float[]? vector,int size) => vector?.Length == size && vector.All(x=>!float.IsNaN(x) && !float.IsInfinity(x));
    static bool Matches(Transform root, Proof proof)
    {
        var scene = root.gameObject.scene;
        if (!scene.IsValid() || !scene.isLoaded || !string.Equals(scene.name,proof.SceneName,StringComparison.OrdinalIgnoreCase)
            || root.name != proof.RootName || !Valid(proof.OriginalPosition,3) || !Valid(proof.OriginalRotation,4) || !Valid(proof.OriginalScale,3)
            || proof.Chain == null || proof.Chain.Length == 0) return false;
        var q = proof.OriginalRotation;
        if (Vector3.Distance(root.localPosition,V(proof.OriginalPosition)) > .005f ||
            Vector3.Distance(root.localScale,V(proof.OriginalScale)) > .005f ||
            Quaternion.Angle(root.localRotation,new Quaternion(q[0],q[1],q[2],q[3])) > .5f) return false;
        var current = root;
        foreach (var name in proof.Chain)
        {
            if (current == null || current.name != name) return false;
            current = current.parent;
        }
        return current == null;
    }
    public static int Apply(IEnumerable<Mutation> mutations, Action<Transform> remember, Action<string> warn)
    {
        var entries = mutations.ToArray();
        if (entries.Length == 0) return 0;
        var live = LocationScene.GetAllObjects<WorldInteractiveObject>(true).OfType<LootableContainer>()
            .Where(c => c != null && !string.IsNullOrWhiteSpace(c.Id)).Distinct()
            .GroupBy(c => c.Id,StringComparer.Ordinal).ToDictionary(g=>g.Key,g=>g.ToArray(),StringComparer.Ordinal);
        var applied = 0;
        foreach (var entry in entries)
        {
            try
            {
                var proof = entry.Reference;
                if (proof?.MemberIds == null || proof.MemberIds.Length is < 1 or > 8 ||
                    proof.MemberIds.Distinct(StringComparer.Ordinal).Count() != proof.MemberIds.Length ||
                    proof.MemberIds.Any(id=>!live.TryGetValue(id,out var matches) || matches.Length!=1))
                    throw new InvalidOperationException("native member missing or ambiguous");
                var rootCandidates = new List<Transform>();
                for (var t = live[proof.MemberIds[0]][0].transform; t != null; t = t.parent)
                    if (Matches(t,proof)) rootCandidates.Add(t);
                if (rootCandidates.Count != 1) throw new InvalidOperationException("native root missing or ambiguous");
                var root = rootCandidates[0];
                var contents = root.GetComponentsInChildren<WorldInteractiveObject>(true);
                if (contents.Length != proof.MemberIds.Length || contents.Any(c=>c == null || !(c is LootableContainer) ||
                    !proof.MemberIds.Contains(c.Id,StringComparer.Ordinal) || live[c.Id][0] != c) ||
                    root.GetComponentsInChildren<Rigidbody>(true).Length > 0)
                    throw new InvalidOperationException("native root has changed or includes unrelated objects");
                if (entry.Position != null && !Valid(entry.Position,3) || entry.Rotation != null && !Valid(entry.Rotation,3) ||
                    entry.Scale != null && (!Valid(entry.Scale,3) || entry.Scale.Any(x=>x<.25f||x>3f)) ||
                    entry.ObjectState != "" && entry.ObjectState != "original" && entry.ObjectState != "disabled" && entry.ObjectState != "removed")
                    throw new InvalidOperationException("invalid operation");
                remember(root);
                if (entry.Position != null) root.localPosition = V(entry.Position);
                if (entry.Rotation != null) root.localRotation = Quaternion.Euler(V(entry.Rotation));
                if (entry.Scale != null) root.localScale = V(entry.Scale);
                if (entry.ObjectState == "disabled" || entry.ObjectState == "removed")
                {
                    var go = root.gameObject;
                    if (!Visibility.ContainsKey(go)) Visibility.Add(go,go.activeSelf);
                    go.SetActive(false);
                }
                applied++;
            }
            catch (Exception error) { warn($"Native container {entry.Alias} ({entry.Id}): {error.Message}"); }
        }
        if (applied > 0) Physics.SyncTransforms();
        return applied;
    }
    public static void Restore()
    {
        foreach (var pair in Visibility)
            if (pair.Key != null && pair.Key.scene.IsValid() && pair.Key.scene.isLoaded) pair.Key.SetActive(pair.Value);
        if (Visibility.Count > 0) Physics.SyncTransforms();
        Visibility.Clear();
    }
}
