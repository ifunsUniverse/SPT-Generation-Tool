using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Comfort.Common;
using EFT;
using HarmonyLib;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.AI;

namespace SptGeneration.Client;

public partial class Plugin
{
    sealed class StoryCatalog { public int SchemaVersion {get;set;} public List<StoryEntry> Encounters {get;set;}=new List<StoryEntry>(); }
    sealed class StoryEntry { public string Id {get;set;}=""; public string Name {get;set;}=""; public string Description {get;set;}=""; public string TriggerItemId {get;set;}=""; public string TokenId {get;set;}=""; public int RequiredExtracts {get;set;}=3; public List<StoryStage> Stages {get;set;}=new List<StoryStage>(); }
    sealed class StoryStage {public string BotId {get;set;}="";public int Count {get;set;}=1;public List<JObject> Profiles {get;set;}=new List<JObject>();}
    sealed class StoryProgress {public int SchemaVersion {get;set;}=1;public Dictionary<string,StoryState> Encounters {get;set;}=new Dictionary<string,StoryState>();}
    sealed class StoryState {public bool Active {get;set;} public bool Completed {get;set;} public int Extracts {get;set;} public string TokenInstanceId {get;set;}="";}
    StoryCatalog storyCatalog=new StoryCatalog();
    StoryProgress storyProgress=new StoryProgress();
    GameWorld? storyWorld;
    string storyProfileId="";
    bool storyRaidEnded;
    bool storySpawnStarted;
    float storyRaidStart;
    float nextStoryCheck;
    string storyMessage="";
    float storyMessageUntil;
    readonly Dictionary<BotsGroup,int> storyHunterGroups=new Dictionary<BotsGroup,int>();
    readonly Dictionary<string,float> storyEngageAt=new Dictionary<string,float>();

    string StoryFolder => Path.Combine(Path.GetDirectoryName(runtimeFile)??"", "story-progress");
    string StoryFile(string profileId) => Path.Combine(StoryFolder,profileId+".json");
    void ShowStory(string message){storyMessage=message;storyMessageUntil=Time.realtimeSinceStartup+8;Logger.LogInfo("Story encounter: "+message);}
    void LoadStoryCatalog(){
        try {var file=Path.Combine(Path.GetDirectoryName(runtimeFile)??"","story-runtime.json");
            var loaded=JsonConvert.DeserializeObject<StoryCatalog>(File.ReadAllText(file));
            storyCatalog=loaded?.SchemaVersion==1?loaded:new StoryCatalog();
        }catch(Exception error){storyCatalog=new StoryCatalog();Logger.LogWarning("Story encounters unavailable: "+error.Message);}
    }
    void LoadStoryProgress(string profileId){
        storyProgress=new StoryProgress();
        if(!System.Text.RegularExpressions.Regex.IsMatch(profileId,"^[a-fA-F0-9]{24}$"))return;
        try {if(File.Exists(StoryFile(profileId)))storyProgress=JsonConvert.DeserializeObject<StoryProgress>(File.ReadAllText(StoryFile(profileId)))??new StoryProgress();}
        catch(Exception error){Logger.LogError("Story progress could not be read; no changes will be made: "+error);storyProfileId="";}
    }
    void SaveStoryProgress(){
        if(string.IsNullOrEmpty(storyProfileId))return;
        Directory.CreateDirectory(StoryFolder);
        var file=StoryFile(storyProfileId);var temporary=file+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {File.WriteAllText(temporary,JsonConvert.SerializeObject(storyProgress,Formatting.Indented));if(File.Exists(file))File.Replace(temporary,file,null);else File.Move(temporary,file);}
        finally {if(File.Exists(temporary))File.Delete(temporary);}
    }
    void UpdateStory(){
        if(!storyEncountersEnabled||string.IsNullOrEmpty(runtimeFile))return;
        var current=Singleton<GameWorld>.Instantiated?Singleton<GameWorld>.Instance:null;
        if(current!=storyWorld){
            storyWorld=current;storyProfileId="";storyRaidEnded=false;storySpawnStarted=false;storyHunterGroups.Clear();storyEngageAt.Clear();storyRaidStartState.Clear();storyRaidStart=Time.time;
            if(current!=null)LoadStoryCatalog();
        }
        var player=LocalPlayer;if(current==null||player==null||!player.HealthController.IsAlive||storyCatalog.Encounters.Count==0)return;
        if(storyProfileId!=player.ProfileId){storyProfileId=player.ProfileId;LoadStoryProgress(storyProfileId);storyRaidStartState.Clear();foreach(var pair in storyProgress.Encounters)if(pair.Value.Active&&!pair.Value.Completed)storyRaidStartState.Add(pair.Key);storyRaidStart=Time.time;}
        if(string.IsNullOrEmpty(storyProfileId)||Time.time<nextStoryCheck)return;
        nextStoryCheck=Time.time+.5f;
        foreach(var encounter in storyCatalog.Encounters){
            if(storyProgress.Encounters.TryGetValue(encounter.Id,out var existing)&&existing.Completed)continue;
            if(existing?.Active==true)continue;
            var token=player.InventoryController?.Items.FirstOrDefault(i=>i.StringTemplateId==encounter.TokenId);
            if(token==null)continue;
            storyProgress.Encounters[encounter.Id]=new StoryState{Active=true,TokenInstanceId=token.Id};
            SaveStoryProgress();ShowStory("Something has taken notice of you.");
        }
        if(storySpawnStarted||Time.time-storyRaidStart<20)return;
        var active=storyCatalog.Encounters.FirstOrDefault(e=>storyProgress.Encounters.TryGetValue(e.Id,out var s)&&s.Active&&!s.Completed);
        if(active==null)return;
        // The pickup raid is the discovery. The first squad belongs to the next raid.
        if(!storyRaidStartState.Contains(active.Id))return;
        var state=storyProgress.Encounters[active.Id];
        if(state.Extracts>=active.Stages.Count)return;
        var spawner=current.AllAlivePlayersList.FirstOrDefault(p=>p.IsAI&&p.AIData?.BotOwner?.BotsController?.BotSpawner!=null)?.AIData?.BotOwner?.BotsController?.BotSpawner;
        if(spawner==null)return;
        storySpawnStarted=true;
        ShowStory(state.Extracts switch {0=>"You are being watched.",1=>"The hunt has begun.",_=>"The Collector is here."});
        SpawnStoryHunters(spawner,active.Stages[state.Extracts],state.Extracts,player);
    }
    async void SpawnStoryHunters(BotSpawner spawner,StoryStage stage,int stageIndex,Player player){
        try {for(var index=0;index<stage.Profiles.Count;index++){
            if(storyWorld==null||storyRaidEnded||spawner.GetCancelToken().IsCancellationRequested)return;
            var profile=stage.Profiles[index].ToObject<Profile>();if(profile==null)continue;
            var spawned=false;NavMeshHit hit=default;
            for(var attempt=0;attempt<16;attempt++){
                var angle=UnityEngine.Random.Range(0f,Mathf.PI*2);var distance=UnityEngine.Random.Range(45f,70f);
                var point=player.Position+new Vector3(Mathf.Cos(angle)*distance,0,Mathf.Sin(angle)*distance);
                if(!NavMesh.SamplePosition(point,out hit,10,-1)||Mathf.Abs(hit.position.y-player.Position.y)>12)continue;
                spawned=true;break;
            }
            if(!spawned){Logger.LogWarning("No walkable location for story hunter "+profile.Nickname);continue;}
            var zoneDistance=0f;var zone=spawner.GetClosestZone(hit.position,out zoneDistance);
            if(zone==null){Logger.LogWarning("No bot zone for story hunter "+profile.Nickname);continue;}
            var data=BotCreationData.CreateWithoutProfile(new GetProfileDataParams(profile.Info.Side,profile.Info.Settings.Role,profile.Info.Settings.BotDifficulty,0f,new BotSpawnParams()));
            data._botCreator=spawner._botCreator;data._tokenGetter=spawner;data.AddProfile(profile);
            var note=new PositionNote(hit.position,0,false);var watch=Stopwatch.StartNew();bool activated=false;spawner._inSpawnProcess++;
            try {await spawner._botCreator.ActivateBot(profile,note,zone,false,(bot,botZone)=>{
                var group=spawner.GetGroupAndSetEnemies(bot,botZone);
                storyHunterGroups[group]=stageIndex;
                return group;
            },bot=>{
                activated=true;spawner.ActivateBotCallback(bot,data,created=>{
                    storyHunterGroups[created.BotsGroup]=stageIndex;
                    if(stageIndex>0&&LocalPlayer is { } local)Engage(created,local);
                    Logger.LogInfo("Spawned story hunter "+created.Profile.Nickname);
                },false,watch);
            },spawner.GetCancelToken());}
            catch{if(!activated)spawner._inSpawnProcess--;throw;}
        }}catch(Exception error){Logger.LogError("Story hunter squad could not spawn: "+error);}
    }
    void TickStoryHunter(BotOwner bot,Player player){
        if(!storyHunterGroups.TryGetValue(bot.BotsGroup,out var stage)||stage==0)return;
        if(storyEngageAt.TryGetValue(bot.ProfileId,out var next)&&Time.time<next)return;
        storyEngageAt[bot.ProfileId]=Time.time+2;Engage(bot,player);
    }
    internal void RecordStoryEnd(string profileId,ExitStatus status){
        if(!storyEncountersEnabled||storyRaidEnded||profileId!=storyProfileId||string.IsNullOrEmpty(storyProfileId))return;
        storyRaidEnded=true;
        if(status!=ExitStatus.Survived)return;
        var changed=false;
        foreach(var encounter in storyCatalog.Encounters){
            if(!storyProgress.Encounters.TryGetValue(encounter.Id,out var state)||!state.Active||state.Completed)continue;
            // Discovery is Raid 0. A pickup in the same raid must never count as the first survival.
            if(storyRaidStartState.Contains(encounter.Id)){
                state.Extracts++;if(state.Extracts>=encounter.RequiredExtracts){state.Completed=true;state.Active=false;}
                changed=true;
            }
        }
        if(changed)SaveStoryProgress();
    }
    readonly HashSet<string> storyRaidStartState=new HashSet<string>();
    void DrawStoryMessage(){
        if(!storyEncountersEnabled||string.IsNullOrEmpty(storyMessage)||Time.realtimeSinceStartup>storyMessageUntil||raidEditor)return;
        var rect=new Rect(Mathf.Max(20,Screen.width-440),78,410,58);
        GUI.Box(rect,GUIContent.none);
        GUI.Label(new Rect(rect.x+16,rect.y+14,rect.width-32,30),storyMessage);
    }
}

[HarmonyPatch(typeof(LocalGame),nameof(LocalGame.Stop))]
class StoryRaidEndPatch {static void Prefix(string profileId,ExitStatus exitStatus){Plugin.Instance.Safely(()=>Plugin.Instance.RecordStoryEnd(profileId,exitStatus));Plugin.Instance.Safely(()=>Plugin.Instance.LogRuntimeProfile("Raid ended"));}}
