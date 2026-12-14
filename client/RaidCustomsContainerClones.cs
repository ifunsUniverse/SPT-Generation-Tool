using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using EFT;
using EFT.Interactive;
using HarmonyLib;
using JsonType;
using Newtonsoft.Json;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace SptGeneration.Client;

public partial class Plugin
{
    const string CustomsClonePrefix = "sptgen-customs-container-";
    sealed class CustomsContainerClone
    {
        public string LootId { get; set; } = "";
        public string DonorId { get; set; } = "";
        public string Template { get; set; } = "";
        public string RootName { get; set; } = "";
        public string SceneName { get; set; } = "";
        public float[] Position { get; set; } = Array.Empty<float>();
        public float[] Rotation { get; set; } = Array.Empty<float>();
        public float[] Scale { get; set; } = Array.Empty<float>();
        public string LockState { get; set; } = "";
    }

    [HarmonyPatch(typeof(GameWorld), nameof(GameWorld.SpawnLoot), typeof(LootData), typeof(bool))]
    static class CustomsClonesBeforeLoot
    {
        static bool IsClone(JsonLootItem row) => row?.Id?.StartsWith(CustomsClonePrefix,StringComparison.Ordinal)==true;
        static void Prefix(GameWorld __instance,LootData __0,bool __1,out LootableContainer[]? __state)
        {
            __state=null;
            if(!__1||__0==null||!__0.Any(IsClone)||Instance==null)return;
            try{__state=Instance.RegisterCustomsClones(__instance,__0.Where(IsClone).ToArray());}
            catch(Exception e){
                __0.RemoveAll(IsClone);
                Instance.Logger.LogError("[Customs containers] Skipped clones; originals left unchanged. "+ e);
            }
        }
        static void Postfix(LootableContainer[]? __state)
        {
            if(__state==null||Instance==null)return;
            var n=__state.Count(c=>c!=null&&c.IsInitialized&&c.ItemOwner!=null);
            var message=$"[Customs containers] {n}/{__state.Length} native search inventories initialized.";
            if(n==__state.Length) Instance.Logger.LogInfo(message); else Instance.Logger.LogError(message);
        }
    }
    static Vector3 CloneVector(float[] values)
    {
        if(values.Length != 3||values.Any(v=>float.IsNaN(v)||float.IsInfinity(v)||Math.Abs(v)>=10000))
            throw new InvalidDataException("Invalid Customs clone pose.");
        return new Vector3(values[0],values[1],values[2]);
    }
    static Vector3 ResolveContainerCloneScale(Transform donor, float[] authoredScale)
    {
        var multiplier = CloneVector(authoredScale);
        // Clones are detached scene roots. Match the editor by applying
        // the authored factor to the donor's world size, including mirror signs.
        var native = donor.lossyScale;
        return new Vector3(RaidContainerCloneScale.Axis(native.x, multiplier.x),
            RaidContainerCloneScale.Axis(native.y, multiplier.y),
            RaidContainerCloneScale.Axis(native.z, multiplier.z));
    }

    LootableContainer[] RegisterCustomsClones(GameWorld world,JsonLootItem[] loot)
    {
        if(world is HideoutGameWorld||string.IsNullOrEmpty(runtimeFile)||loot.Length is <1 or >64||
            (!string.IsNullOrEmpty(world.LocationId)&&!world.LocationId.Equals("bigmap",StringComparison.OrdinalIgnoreCase)))
            throw new InvalidDataException("Wrong map or invalid clone count.");
        var api=AccessTools.TypeByName("MapVariants.Client.Api.Maps");
        if(api!=null&&Equals(AccessTools.Property(api,"CurrentLocationId")?.GetValue(null),"bigmap")&&
            Equals(AccessTools.Property(api,"IsBackport")?.GetValue(null),true))
            throw new InvalidDataException("The active Customs variant is the backport.");
        var folder=Path.Combine(Path.GetDirectoryName(runtimeFile)!,"raid-world");
        var plan=new[]{packProfile,world.MainPlayer?.ProfileId??""}.Distinct()
            .Where(id=>System.Text.RegularExpressions.Regex.IsMatch(id??"","^[a-fA-F0-9]{24}$"))
            .Select(id=>Path.Combine(folder,id+".json")).Where(File.Exists)
            .Select(file=>JsonConvert.DeserializeObject<RaidWorldFile>(File.ReadAllText(file)))
            .FirstOrDefault(data=>data?.SchemaVersion==1&&data.MapId=="bigmap"&&
                (DateTimeOffset.UtcNow-data.GeneratedAt).Duration()<TimeSpan.FromMinutes(15)&&
                data.CustomsContainerClones.Count==loot.Length&&loot.All(e=>e.IsContainer&&data.CustomsContainerClones.Count(r=>r.LootId==e.Id)==1))
            ?.CustomsContainerClones ?? throw new InvalidDataException("No matching deployment file for this raid.");
        var donors=LocationScene.GetAllObjects<LootableContainer>(true).Where(c=>c!=null).ToLookup(c=>c.Id,StringComparer.Ordinal);
        var field=AccessTools.Field(typeof(LocationScene),"_typeToContainer");
        var states=new Dictionary<LocationScene,(Dictionary<Type,Array> table,LootableContainer[] original,WorldInteractiveObject[] interactive,List<LootableContainer> copies)>();
        var staging=new List<GameObject>();
        try {
            foreach(var row in plan) {
                var native=donors[row.DonorId].Single();
                var visual=native.transform.parent;
                if(native.IsInitialized||visual==null||native.Template!=row.Template||visual.name!=row.RootName||
                    !string.Equals(visual.gameObject.scene.name,row.SceneName,StringComparison.OrdinalIgnoreCase)||
                    visual.GetComponentsInChildren<WorldInteractiveObject>(true).Length!=1||row.LockState is not ("original" or "unlocked"))
                    throw new InvalidDataException("Native clone source changed: "+row.DonorId);
                var holder=LocationScene.LoadedScenes.Single(s=>s!=null&&s.GetObjects<LootableContainer>().Contains(native));
                if(!states.TryGetValue(holder,out var state)){
                    var table=field?.GetValue(holder) as Dictionary<Type,Array> ?? throw new InvalidDataException("Missing scene registry.");
                    state=(table,holder.GetObjects<LootableContainer>(),holder.GetObjects<WorldInteractiveObject>(),new List<LootableContainer>());
                    states.Add(holder,state);
                }
                var pos=CloneVector(row.Position); var rot=CloneVector(row.Rotation);
                var scale=ResolveContainerCloneScale(visual,row.Scale);
                var copy=UnityEngine.Object.Instantiate(visual.gameObject,pos,Quaternion.Euler(rot));
                staging.Add(copy);
                SceneManager.MoveGameObjectToScene(copy,visual.gameObject.scene);
                copy.transform.localScale=scale;
                copy.name="SPT Generation "+row.RootName;
                copy.SetActive(true);
                var added=copy.GetComponentsInChildren<LootableContainer>(true).Single();
                if(added.Template!=row.Template||added.GetComponent<Collider>()==null||!added.isActiveAndEnabled)
                    throw new InvalidDataException("The cloned object has no usable search component.");
                added.Id=row.LootId; added.NetId=0;
                added.GameObjectsToDestroy=new List<GameObject>();
                var pose=native.DoorState&(EDoorState.Locked|EDoorState.Shut|EDoorState.Open);
                if(pose is not (EDoorState.Locked or EDoorState.Shut or EDoorState.Open))pose=EDoorState.Shut;
                if(row.LockState=="unlocked") {added.KeyId=""; if(pose==EDoorState.Locked)pose=EDoorState.Shut;}
                added.SetInitialSyncState(new WorldInteractiveObject.InteractiveObjectStatusInfo(added.Id,pose,0f));
                added.InitialDoorState=added.DoorState;
                state.copies.Add(added);
            }
            foreach(var state in states.Values){
                state.table[typeof(LootableContainer)]=state.original.Concat(state.copies).ToArray();
                state.table[typeof(WorldInteractiveObject)]=state.interactive.Concat(state.copies).ToArray();
            }
            return states.Values.SelectMany(s=>s.copies).ToArray();
        }catch{
            foreach(var state in states.Values){
                state.table[typeof(LootableContainer)]=state.original;
                state.table[typeof(WorldInteractiveObject)]=state.interactive;
            }
            foreach(var copy in staging){if(copy==null)continue;copy.SetActive(false);UnityEngine.Object.Destroy(copy);}
            throw;
        }
    }
}

