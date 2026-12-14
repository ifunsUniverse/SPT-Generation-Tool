using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using BepInEx;
using Comfort.Common;
using EFT;
using EFT.Ballistics;
using HarmonyLib;
using Newtonsoft.Json;
using SptGeneration.Behavior;
using UnityEngine;

namespace SptGeneration.Client;

#if SPT_FORGE_RELEASE
[BepInPlugin("com.sptgeneration.server", "BlackwoodStudio-SPTGeneration", "1.0.0-rc.2")]
#else
[BepInPlugin("com.sptgeneration.client","SPT Generation Companion","0.21.4")]
#endif
[BepInProcess("EscapeFromTarkov.exe")]
public partial class Plugin : BaseUnityPlugin
{
    internal static Plugin Instance=null!;
    string runtimeFile="";
    bool storyEncountersEnabled=true;
    float nextRead;
    readonly HashSet<string> checkedProfiles=new HashSet<string>();
    DateTime stamp;
    RuntimeDocument document=new RuntimeDocument();
    readonly Dictionary<string,float> nextAi=new Dictionary<string,float>();
    readonly Dictionary<string,BehaviorState> states=new Dictionary<string,BehaviorState>();
    readonly Dictionary<BotsGroup,GroupEntry> groups=new Dictionary<BotsGroup,GroupEntry>();
    GameWorld? world;
    Harmony? patches;
    float nextError;
    internal void Safely(Action action){try{action();}catch(Exception e){if(Time.realtimeSinceStartup>=nextError){nextError=Time.realtimeSinceStartup+10;Logger.LogError("Behavior update failed; native update continues: "+e);}}}
    internal bool SafeProtect(BotOwner bot,IPlayer? player){try{return Protect(bot,player);}catch(Exception e){Safely(()=>throw e);return false;}}
    void Awake(){
        Instance=this;
        BindFriendlyAid();
        try{
            var file=Path.Combine(Path.GetDirectoryName(typeof(Plugin).Assembly.Location)!,"client-settings.json");
            var config=JsonConvert.DeserializeObject<ClientSettings>(File.ReadAllText(file))!;
            runtimeFile=config.RuntimeFile;storyEncountersEnabled=config.StoryEncountersEnabled;
            patches=new Harmony("com.sptgeneration.client");patches.PatchAll(typeof(Plugin).Assembly);
            Logger.LogInfo("Generation behavior companion ready. Only authored NPCs and their guard groups are controlled.");
        }catch(Exception e){Logger.LogError("Behavior companion could not start: "+e);patches?.UnpatchSelf();}
    }
    void OnDestroy(){Safely(StopDuskline);ExitRaidEditor();raidSkin?.Dispose();patches?.UnpatchSelf();}
    internal static Player? LocalPlayer => Singleton<GameWorld>.Instantiated ? Singleton<GameWorld>.Instance.MainPlayer : null;
    void Refresh(bool force=false){
        if(!force&&Time.realtimeSinceStartup<nextRead)return;nextRead=Time.realtimeSinceStartup+.2f;
        var current=Singleton<GameWorld>.Instantiated?Singleton<GameWorld>.Instance:null;
        if(world!=current){world=current;states.Clear();groups.Clear();nextAi.Clear();checkedProfiles.Clear();issuedSquads.Clear();stamp=default;}
        try{var changed=File.GetLastWriteTimeUtc(runtimeFile);if(changed==stamp)return;using var stream=new FileStream(runtimeFile,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);using var reader=new StreamReader(stream);var data=JsonConvert.DeserializeObject<RuntimeDocument>(reader.ReadToEnd());if(data?.SchemaVersion!=1)return;document=data;stamp=changed;}
        catch(IOException){}catch(Exception e){Logger.LogWarning("Behavior data could not be read: "+e.Message);}
    }
    internal bool UniversalKey(string id,string kind){Refresh();return document.UniversalKeys.TryGetValue(id,out var value)&&value==kind;}
    internal BehaviorState? State(BotOwner bot){
        Refresh();if(bot==null||bot.BotsGroup==null)return null;
        if(states.TryGetValue(bot.ProfileId,out var state))return state;
        if(checkedProfiles.Add(bot.ProfileId))Refresh(true);
        document.Entries.TryGetValue(bot.ProfileId,out var record);
        if(!groups.TryGetValue(bot.BotsGroup,out var group)){
            // Register authored members first so a native leader uses the same incident counter.
            if(record?.Policy.Enabled!=true){for(int i=0;i<bot.BotsGroup.MembersCount;i++){var member=bot.BotsGroup.Member(i);if(document.Entries.TryGetValue(member.ProfileId,out var found)&&found.Policy.Enabled){record=found;break;}}}
            if(record?.Policy.Enabled!=true)return null;
            for(int i=0;i<bot.BotsGroup.MembersCount;i++){var member=bot.BotsGroup.Member(i);if(member.Boss?.IamBoss==true&&document.Entries.TryGetValue(member.ProfileId,out var leader)&&leader.Policy.Enabled){record=leader;break;}}
            BehaviorPolicy.Validate(record.Policy);groups[bot.BotsGroup]=group=new GroupEntry(record);
        }
        // One relationship policy and friendliness result for the entire native squad.
        record=group.Default;
        state=new BehaviorState(record.Policy,record.FriendlyRoll,group.State);states[bot.ProfileId]=state;return state;
    }
    internal bool Protect(BotOwner bot,IPlayer? target){
        var local=LocalPlayer;if(local==null||target==null||target.ProfileId!=local.ProfileId)return false;
        if(storyHunterGroups.TryGetValue(bot.BotsGroup,out var storyStage))return storyStage==0;
        var state=State(bot);return state!=null&&state.Evaluate(Vector3.Distance(bot.Position,local.Position))!=PlayerDisposition.Hostile;
    }
    internal bool BlockShoot(BotOwner bot){var target=bot.Memory.GoalEnemy?.Person;return SafeProtect(bot,target??LocalPlayer);}
    static bool Sees(BotOwner bot,Player player){
        if(bot.EnemiesController?.EnemyInfos.TryGetValue(player,out var enemy)==true&&enemy.IsVisible)return true;
        var delta=player.Position-bot.Position;
        if(delta.sqrMagnitude>Math.Pow(bot.LookSensor?.VisibleDist??0,2)||Vector3.Dot(bot.LookDirection,delta.normalized)<.3f)return false;
        return !Physics.Linecast(bot.MyHead.position,player.Position+Vector3.up,LayersMaskController.HighPolyWithTerrainMask,QueryTriggerInteraction.Ignore);
    }
    static void Engage(BotOwner bot,Player player){
        if(bot.Memory==null||bot.EnemiesController.EnemyInfos.ContainsKey(player))return;
        // Per-bot memory avoids changing the group's faction relationships to other AI.
        bot.Memory.AddEnemy(player,new BotGroupEnemyInfo(player,bot.BotsGroup,EBotEnemyCause.byKill),false);
    }
    internal void Tick(BotOwner bot){
        var player=LocalPlayer;if(player==null||!player.HealthController.IsAlive||bot.BotState!=EBotState.Active||bot.IsDead)return;
        TrySpawnFollowers(bot);
        TickStoryHunter(bot,player);
        if(storyHunterGroups.ContainsKey(bot.BotsGroup))return;
        var state=State(bot);if(state==null)return;
        var group=groups[bot.BotsGroup];var now=Time.time;
        if(now>=group.NextTick){
            group.NextTick=now+.2f;bool visible=false;
            for(int i=0;i<bot.BotsGroup.MembersCount;i++){var member=bot.BotsGroup.Member(i);if(!member.IsDead&&member.BotState==EBotState.Active&&Sees(member,player)){visible=true;break;}}
            if(group.State.Tick(now,visible,group.Default.Policy))Logger.LogInfo("Guard group forgave the player; friendly-fire incidents cleared.");
        }
        if(state.Policy.AiRelationships=="hostileOtherGroups"&&(!nextAi.TryGetValue(bot.ProfileId,out var next)||now>=next)){
            nextAi[bot.ProfileId]=now+1;
            foreach(var other in Singleton<GameWorld>.Instance.AllAlivePlayersList){if(!other.IsAI||!other.HealthController.IsAlive||other.AIData.BotOwner?.BotsGroup==bot.BotsGroup)continue;Engage(bot,other);}
        }
        var disposition=state.Evaluate(Vector3.Distance(bot.Position,player.Position));
        if(disposition==PlayerDisposition.Hostile){if(ReferenceEquals(bot.PeaceHardAim?._lookTo,player))bot.PeaceHardAim.EndAim();Engage(bot,player);return;}
        if(bot.Memory.GoalEnemy?.Person?.ProfileId==player.ProfileId || (bot.Memory.GoalEnemy==null&&bot.Memory.LastEnemy?.Person?.ProfileId==player.ProfileId))bot.ShootData.EndShoot();
        if(bot.EnemiesController?.EnemyInfos.ContainsKey(player)==true)bot.Memory.DeleteInfoAboutEnemy(player);
        if(disposition==PlayerDisposition.Warning&&Sees(bot,player)&&bot.Memory.GoalEnemy==null){
            if(state.Policy.AimWarning){bot.WeaponManager.ShootController.SetAim(true);bot.Steering.LookToPoint(player.Position+Vector3.up);bot.StopMove();group.Aiming.Add(bot.ProfileId);}
            if(state.Policy.VoiceWarning&&now>=group.NextVoice){bot.BotTalk.Say(EPhraseTrigger.GetBack,true);group.NextVoice=now+8;}
        }else if(group.Aiming.Remove(bot.ProfileId)&&bot.Memory.GoalEnemy==null)bot.WeaponManager.ShootController.SetAim(false);
    }
    internal void Hit(BotOwner bot,DamageInfo hit){
        var player=LocalPlayer;if(player==null||hit.Player?.iPlayer?.ProfileId!=player.ProfileId||hit.DamageType!=EDamageType.Bullet)return;
        var state=State(bot);if(state==null)return;
        var group=groups[bot.BotsGroup];var key=(hit.Weapon?.Id.ToString()??"unknown")+":"+hit.FireIndex;
        if(!group.State.RegisterShot(key))return;
        if(group.State.Incidents==1){if(state.Policy.VoiceWarning){var speaker=bot;if(bot.IsDead)for(int i=0;i<bot.BotsGroup.MembersCount;i++)if(!bot.BotsGroup.Member(i).IsDead){speaker=bot.BotsGroup.Member(i);break;}speaker.BotTalk.Say(EPhraseTrigger.FriendlyFire,true);}Logger.LogInfo("First friendly-fire shot: group warned the player.");}
        else{for(int i=0;i<bot.BotsGroup.MembersCount;i++)Engage(bot.BotsGroup.Member(i),player);Logger.LogInfo("Second friendly-fire shot: guard group hostile.");}
    }
    class ClientSettings { public string RuntimeFile {get;set;}=""; public bool StoryEncountersEnabled {get;set;}=true; }
    class RuntimeDocument {public Dictionary<string,SptGeneration.Effects.NightVisionSpec> NightVisionItems {get;set;}=new();public Dictionary<string,string> UniversalKeys {get;set;}=new Dictionary<string,string>();public int SchemaVersion {get;set;} public Dictionary<string,SpawnRecord> Entries {get;set;}=new Dictionary<string,SpawnRecord>();public Dictionary<string,List<Newtonsoft.Json.Linq.JObject>> Squads {get;set;}=new Dictionary<string,List<Newtonsoft.Json.Linq.JObject>>();}
    class SpawnRecord {public BehaviorPolicy Policy {get;set;}=new BehaviorPolicy();public bool FriendlyRoll {get;set;}public bool OfferMeds {get;set;}}
    class GroupEntry {public readonly GuardGroupState State=new GuardGroupState();public readonly SpawnRecord Default;public readonly HashSet<string>Aiming=new HashSet<string>();public float NextTick,NextVoice;public GroupEntry(SpawnRecord value){Default=value;}}
}

[HarmonyPatch(typeof(BotOwner),nameof(BotOwner.UpdateManual))]
class UpdatePatch {static void Prefix(BotOwner __instance){Plugin.Instance.Safely(()=>Plugin.Instance.ProfiledTick(__instance));}static void Postfix(BotOwner __instance){Plugin.Instance.Safely(()=>Plugin.Instance.ProfiledTick(__instance));}}
[HarmonyPatch(typeof(BotOwner),nameof(BotOwner.OnGetHit))]
class HitPatch {static void Prefix(BotOwner __instance,DamageInfo damageInfo){Plugin.Instance.Safely(()=>Plugin.Instance.Hit(__instance,damageInfo));}}
[HarmonyPatch(typeof(BotMemory),nameof(BotMemory.AddEnemy))]
class EnemyPatch {static bool Prefix(BotMemory __instance,IPlayer enemy)=>!Plugin.Instance.SafeProtect(__instance._owner,enemy);}
[HarmonyPatch(typeof(BotMemory),"set_GoalEnemy")]
class GoalPatch {static bool Prefix(BotMemory __instance,EnemyInfo? value)=>!Plugin.Instance.SafeProtect(__instance._owner,value?.Person);}
[HarmonyPatch(typeof(ShootData),nameof(ShootData.Shoot))]
class ShootPatch {static bool Prefix(ShootData __instance,ref bool __result){if(!Plugin.Instance.BlockShoot(__instance._owner))return true;__instance.EndShoot();__result=false;return false;}}

[HarmonyPatch(typeof(ShootData),nameof(ShootData.CheckFriendlyFire))]
class FriendlyFirePatch {static void Postfix(ShootData __instance,UnityEngine.Vector3 from,UnityEngine.Vector3 to,ref bool __result){if(__result)return;var hit=__instance.GetHittedPlayer(from,to);if(Plugin.Instance.SafeProtect(__instance._owner,hit))__result=true;}}
