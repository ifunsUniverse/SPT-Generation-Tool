using System.Text.Json;
using SptGeneration.Behavior;

namespace SptGeneration;

public static class BehaviorRegistry
{
    static readonly object Gate=new();
    sealed record Entry(BehaviorPolicy Policy, bool FriendlyRoll, bool OfferMeds);
    static readonly Dictionary<string,Entry> Entries=[];
    static readonly Dictionary<string,List<System.Text.Json.Nodes.JsonNode>> Squads=[];
    static Dictionary<string,string> UniversalKeys=[];
    static Dictionary<string,SptGeneration.Effects.NightVisionSpec> NightVisionItems=[];
    static string? file;
    static readonly JsonSerializerOptions Json=new(){PropertyNamingPolicy=JsonNamingPolicy.CamelCase};
    public static void Configure(string directory,Dictionary<string,string>? universalKeys=null,Dictionary<string,SptGeneration.Effects.NightVisionSpec>? nightVisionItems=null){lock(Gate){file=Path.Combine(directory,"behavior-runtime.json");Entries.Clear();Squads.Clear();UniversalKeys=universalKeys??[];NightVisionItems=nightVisionItems??[];Write();}}
    public static void Record(string? profileId,BehaviorPolicy? policy){
        if(policy?.Enabled!=true||string.IsNullOrWhiteSpace(profileId))return;
        lock(Gate){if(file==null)return;if(!Entries.ContainsKey(profileId))Entries[profileId]=new(policy,Random.Shared.NextDouble()*100<policy.FriendlyChance,policy.OfferMeds);while(Entries.Count>2048)Entries.Remove(Entries.Keys.First());Write();}
    }
    public static void Squad(string? leader,List<SPTarkov.Server.Core.Models.Eft.Common.Tables.BotBase> followers,IReadOnlyList<bool>? followerAid=null){if(string.IsNullOrEmpty(leader))return;lock(Gate){// Reuse the leader record, including its single friendliness roll, for every follower.
        for(var index=0;index<followers.Count;index++){var id=followers[index].Id.ToString();if(Entries.TryGetValue(leader,out var record))Entries[id]=record with { OfferMeds=followerAid!=null&&index<followerAid.Count&&followerAid[index] };else Entries.Remove(id);}
        Squads[leader]=followers.Select(p=>ContentCompiler.Node(p)).ToList();while(Squads.Count>128)Squads.Remove(Squads.Keys.First());Write();}}
    static void Write(){if(file==null)return;var temp=file+".tmp";File.WriteAllText(temp,JsonSerializer.Serialize(new{schemaVersion=1,entries=Entries,squads=Squads,universalKeys=UniversalKeys,nightVisionItems=NightVisionItems},Json));File.Move(temp,file,true);}
}
