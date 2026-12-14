using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading.Tasks;
using EFT;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.AI;

namespace SptGeneration.Client;

public partial class Plugin
{
    readonly HashSet<string> issuedSquads=new HashSet<string>();
    void TrySpawnFollowers(BotOwner leader){
        Refresh();if(issuedSquads.Contains(leader.ProfileId)||!document.Squads.TryGetValue(leader.ProfileId,out var profiles)||profiles.Count==0)return;
        issuedSquads.Add(leader.ProfileId);SpawnFollowers(leader,profiles);
    }
    async void SpawnFollowers(BotOwner leader,List<JObject> profiles){
        try{
            var spawner=leader.BotsController.BotSpawner;
            leader.BotFollower?.Dispose();leader.Boss.SetBoss(profiles.Count+leader.Boss.Followers.Count);
            for(int i=0;i<profiles.Count;i++){
                if(leader.IsDead||spawner.GetCancelToken().IsCancellationRequested)return;
                var profile=profiles[i].ToObject<Profile>();if(profile==null)throw new InvalidOperationException("Follower profile could not be read.");
                var angle=i*Math.PI*2/Math.Max(1,profiles.Count);var offset=new Vector3((float)Math.Cos(angle)*3,0,(float)Math.Sin(angle)*3);
                if(!NavMesh.SamplePosition(leader.Position+offset,out var hit,6,-1)||Math.Abs(hit.position.y-leader.Position.y)>2.5f){Logger.LogWarning("No nearby walkable position for "+profile.Nickname);continue;}
                var data=BotCreationData.CreateWithoutProfile(new GetProfileDataParams(profile.Info.Side,profile.Info.Settings.Role,profile.Info.Settings.BotDifficulty,0f,new BotSpawnParams()));
                data._botCreator=spawner._botCreator;data._tokenGetter=spawner;data.AddProfile(profile);
                var note=new PositionNote(hit.position,leader.StartCorePoint?.Id??0,false);var watch=Stopwatch.StartNew();bool activated=false;spawner._inSpawnProcess++;
                try{
                    await spawner._botCreator.ActivateBot(profile,note,leader.BotsGroup.BotZone,false,(bot,zone)=>leader.BotsGroup,bot=>{
                        activated=true;spawner.ActivateBotCallback(bot,data,created=>{
                            if(leader.IsDead)return;
                            created.Boss.IamBoss=false;created.BotFollower?.Dispose();
                            if(!leader.Boss.Followers.Contains(created))leader.Boss._followers.AddFollower(created);
                            created.BotFollower!.SetToFollow(leader.Boss,leader.Boss.Followers.IndexOf(created),true);
                            Logger.LogInfo("Spawned follower "+created.Profile.Nickname+" for "+leader.Profile.Nickname);
                        },false,watch);
                    },spawner.GetCancelToken());
                }catch{if(!activated)spawner._inSpawnProcess--;throw;}
            }
        }catch(Exception e){Logger.LogError("Follower squad could not spawn: "+e);}
    }
}
