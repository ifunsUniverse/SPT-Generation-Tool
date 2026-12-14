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
    const string ContainerClonePlanPrefix="sptgen-container-";
    sealed class ContainerCloneChildPlan
    {
        public string LootId {get;set;}="";
        public string DonorId {get;set;}="";
        public string Template {get;set;}="";
        public string LootTemplate {get;set;}="";
        public string[] Path {get;set;}=Array.Empty<string>();
    }
    sealed class ContainerCloneGroupPlan
    {
        public string EntryId {get;set;}="";
        public string RootName {get;set;}="";
        public string SceneName {get;set;}="";
        public ContainerCloneChildPlan[] Children {get;set;}=Array.Empty<ContainerCloneChildPlan>();
        public float[] Position {get;set;}=Array.Empty<float>();
        public float[] Rotation {get;set;}=Array.Empty<float>();
        public float[] Scale {get;set;}=Array.Empty<float>();
        public string LockState {get;set;}="";
        public string RequiredKeyId {get;set;}="";
    }

    [HarmonyPatch(typeof(GameWorld),nameof(GameWorld.SpawnLoot),typeof(LootData),typeof(bool))]
    static class ContainerClonePlanBeforeLoot
    {
        static bool Ours(JsonLootItem item)=>item?.Id?.StartsWith(ContainerClonePlanPrefix,StringComparison.Ordinal)==true;
        static void Prefix(GameWorld __instance,LootData __0,bool __1,out LootableContainer[]? __state)
        {
            __state=null;
            if(!__1||__0==null||!__0.Any(Ours)||Instance==null)return;
            try{__state=Instance.RegisterContainerClonePlan(__instance,__0.Where(Ours).ToArray());}
            catch(Exception e){
                __0.RemoveAll(Ours);
                Instance.Logger.LogError("[Container clones] Skipped unverified deployment; originals unchanged: "+e);
            }
        }
        static void Postfix(LootableContainer[]? __state)
        {
            if(__state==null||Instance==null)return;
            var count=__state.Count(c=>c!=null&&c.IsInitialized&&c.ItemOwner!=null);
            var message=$"[Container clones] {count}/{__state.Length} search inventories initialized.";
            if(count==__state.Length)Instance.Logger.LogInfo(message);else Instance.Logger.LogError(message);
        }
    }

    static bool CloneSceneVariantMatches(RaidWorldFile file)
    {
        var variant=string.IsNullOrEmpty(file.EnvironmentVariantId)?"original":file.EnvironmentVariantId;
        var api=AccessTools.TypeByName("MapVariants.Client.Api.Maps");
        if(api==null)return variant=="original";
        var map=AccessTools.Property(api,"CurrentLocationId")?.GetValue(null) as string;
        var choice=AccessTools.Property(api,"CurrentVariant")?.GetValue(null) as string;
        var isBackport=Equals(AccessTools.Property(api,"IsBackport")?.GetValue(null),true);
        if(!string.Equals(map,file.MapId,StringComparison.OrdinalIgnoreCase))return variant=="original";
        if(variant=="original")return !isBackport&&(string.IsNullOrEmpty(choice)||choice=="original");
        // For separately indexed replacement packs, also verify loaded scene name and the whole donor group below.
        return isBackport&&string.Equals(choice,file.RuntimeVariantId,StringComparison.OrdinalIgnoreCase);
    }

    static string[] CloneRelativeNames(Transform root, Transform at)
    {
        var result=new List<string>();
        while(at!=root&&at!=null&&result.Count<16){result.Add(at.name);at=at.parent;}
        if(at!=root)throw new InvalidDataException("Search object is not inside its proven parent.");
        result.Reverse();return result.ToArray();
    }

    LootableContainer[] RegisterContainerClonePlan(GameWorld world, JsonLootItem[] data)
    {
        if(world is HideoutGameWorld||string.IsNullOrEmpty(runtimeFile)||data.Length is <1 or >128||
            data.Select(r=>r.Id).Distinct(StringComparer.Ordinal).Count()!=data.Length)
            throw new InvalidDataException("Invalid native container deployment.");
        var folder=Path.Combine(Path.GetDirectoryName(runtimeFile)!,"raid-world");
        var file=new[]{packProfile,world.MainPlayer?.ProfileId??""}.Distinct()
            .Where(id=>System.Text.RegularExpressions.Regex.IsMatch(id??"","^[a-fA-F0-9]{24}$"))
            .Select(id=>Path.Combine(folder,id+".json")).Where(File.Exists)
            .Select(path=>JsonConvert.DeserializeObject<RaidWorldFile>(File.ReadAllText(path)))
            .FirstOrDefault(f=>f?.SchemaVersion==1&&(string.IsNullOrEmpty(world.LocationId)||string.Equals(f.MapId,world.LocationId,StringComparison.OrdinalIgnoreCase))&&
                (DateTimeOffset.UtcNow-f.GeneratedAt).Duration()<TimeSpan.FromMinutes(15)&&
                f.ContainerClonePlan.Sum(g=>g.Children.Length)==data.Length&&
                data.All(e=>e.IsContainer&&f.ContainerClonePlan.SelectMany(g=>g.Children).Count(r=>r.LootId==e.Id)==1))
            ?? throw new InvalidDataException("No current deployment matches the container loot response.");
        if(!CloneSceneVariantMatches(file))throw new InvalidDataException("Raid variant differs from the published clone plan.");
        var existing=LocationScene.GetAllObjects<LootableContainer>(true).Where(c=>c!=null).ToLookup(c=>c.Id,StringComparer.Ordinal);
        var field=AccessTools.Field(typeof(LocationScene),"_typeToContainer");
        var states=new Dictionary<LocationScene,(Dictionary<Type,Array> table,LootableContainer[] containers,WorldInteractiveObject[] interactives,List<LootableContainer> add)>();
        var staging=new List<GameObject>();
        try{
            foreach(var group in file.ContainerClonePlan){
                var members=group.Children.Select(row=>(plan:row,donor:existing[row.DonorId].Single())).ToArray();
                if(members.Length is <1 or >12||members.Any(s=>s.donor.IsInitialized||s.donor.Template!=s.plan.Template||
                    !s.donor.gameObject.scene.IsValid()||!s.donor.gameObject.scene.isLoaded))
                    throw new InvalidDataException("Native searchable sources have changed.");
                var first=members[0].donor.transform;
                var root=Enumerable.Range(0,12).Select(_=>{var candidate=first;first=first?.parent;return candidate;})
                    .Where(root=>root!=null&&root.name==group.RootName&&
                        string.Equals(root.gameObject.scene.name,group.SceneName,StringComparison.OrdinalIgnoreCase)&&
                        root.GetComponentsInChildren<Rigidbody>(true).Length==0&&
                        members.All(s=>s.donor.transform==root||s.donor.transform.IsChildOf(root)))
                    .SingleOrDefault();
                if(root==null)throw new InvalidDataException("Native source assembly could not be identified: "+group.RootName);
                var raw=root.GetComponentsInChildren<WorldInteractiveObject>(true);
                if(raw.Length!=members.Length||raw.Any(i=>!members.Any(s=>s.donor==i))||
                    members.Any(s=>s.plan.Path.Length>0&&!CloneRelativeNames(root,s.donor.transform).SequenceEqual(s.plan.Path)))
                    throw new InvalidDataException("Searchable children or their paths changed: "+group.RootName);
                var holder=LocationScene.LoadedScenes.Single(x=>x!=null&&members.All(s=>x.GetObjects<LootableContainer>().Contains(s.donor)));
                if(!states.TryGetValue(holder,out var state)){
                    var table=field?.GetValue(holder) as Dictionary<Type,Array> ?? throw new InvalidDataException("Missing scene registry.");
                    state=(table,holder.GetObjects<LootableContainer>(),holder.GetObjects<WorldInteractiveObject>(),new List<LootableContainer>());
                    states.Add(holder,state);
                }
                var pos=CloneVector(group.Position);var rot=CloneVector(group.Rotation);
                var scale=ResolveContainerCloneScale(root,group.Scale);
                var copy=UnityEngine.Object.Instantiate(root.gameObject,pos,Quaternion.Euler(rot));
                staging.Add(copy);
                SceneManager.MoveGameObjectToScene(copy,root.gameObject.scene);
                copy.transform.localScale=scale;
                copy.name="SPT Generation "+group.RootName;copy.SetActive(true);
                var children=copy.GetComponentsInChildren<LootableContainer>(true).ToLookup(c=>c.Id,StringComparer.Ordinal);
                foreach(var (row,donor) in members){
                    var native=children[row.DonorId].Single();
                    if(!native.isActiveAndEnabled||native.Template!=row.Template||native.GetComponent<Collider>()==null)
                        throw new InvalidDataException("Clone has no usable search trigger.");
                    if(!string.IsNullOrEmpty(row.LootTemplate)){
                        if(members.Length!=1 || !RaidSupplyCrateType.IsSupplyCrate(group.RootName,row.Template) ||
                            !RaidSupplyCrateType.IsSupplyCrate(group.RootName,row.LootTemplate))
                            throw new InvalidDataException("Invalid native supply crate override.");
                        native.Template=row.LootTemplate; // Keep the model, set the actual inventory type and label.
                    }
                    native.Id=row.LootId; native.NetId=0; native.GameObjectsToDestroy=new List<GameObject>();
                    var pose=donor.DoorState&(EDoorState.Locked|EDoorState.Shut|EDoorState.Open);
                    if(pose is not (EDoorState.Locked or EDoorState.Shut or EDoorState.Open))pose=EDoorState.Shut;
                    if(group.LockState=="unlocked"){native.KeyId="";if(pose==EDoorState.Locked)pose=EDoorState.Shut;}
                    else if(group.LockState=="locked"){
                        if(!string.IsNullOrEmpty(group.RequiredKeyId))native.KeyId=group.RequiredKeyId;
                        if(string.IsNullOrEmpty(native.KeyId))throw new InvalidDataException("A locked container requires a mechanical key.");
                        pose=EDoorState.Locked;
                    }else if(group.LockState!="original")throw new InvalidDataException("Invalid clone initial lock state.");
                    native.SetInitialSyncState(new WorldInteractiveObject.InteractiveObjectStatusInfo(native.Id,pose,0f));
                    native.InitialDoorState=native.DoorState;
                    state.add.Add(native);
                }
            }
            foreach(var state in states.Values){
                state.table[typeof(LootableContainer)]=state.containers.Concat(state.add).ToArray();
                state.table[typeof(WorldInteractiveObject)]=state.interactives.Concat(state.add).ToArray();
            }
            return states.Values.SelectMany(s=>s.add).ToArray();
        }catch{
            foreach(var state in states.Values){
                state.table[typeof(LootableContainer)]=state.containers;
                state.table[typeof(WorldInteractiveObject)]=state.interactives;
            }
            foreach(var copy in staging){if(copy==null)continue;copy.SetActive(false);UnityEngine.Object.Destroy(copy);}
            throw;
        }
    }
}

