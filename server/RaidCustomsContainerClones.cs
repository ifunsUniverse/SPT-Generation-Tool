using System.Text.Json;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Generators.Loot;
using SPTarkov.Server.Core.Models.Eft.Common;

namespace SptGeneration;

public static class RaidCustomsContainerClones
{
    public const string Prefix = "sptgen-customs-container-";
    public sealed record Clone(string LootId, string EntryId, string DonorId, string Template, string RootName, string SceneName,
        float[] Position, float[] Rotation, float[] Scale, string LockState);
    static readonly HashSet<string> Templates = new(StringComparer.Ordinal) {
        "578f87a3245977356274f2cb", "578f87ad245977356274f2cc", "5d6fe50986f77449d97f7463",
        "5d6fd45b86f774317075ed43", "5d6fd13186f77424ad2a8c69"
    };
    static string Text(JsonElement node,string key) => node.TryGetProperty(key,out var field) && field.ValueKind==JsonValueKind.String ? field.GetString() ?? "" : "";
    static float[] Vector(JsonElement node,string key)
    {
        var values = node.GetProperty(key).EnumerateArray().Select(v=>v.GetSingle()).ToArray();
        if(values.Length!=3||values.Any(v=>!float.IsFinite(v)||Math.Abs(v)>=10000)) throw new InvalidDataException("Invalid container clone pose.");
        return values;
    }
    public static Clone[] Read(JsonElement pack)
    {
        if(!pack.TryGetProperty("customsContainerClones",out var rows))return [];
        if(Text(pack,"mapId")!="bigmap"||Text(pack.GetProperty("environment"),"variantId")!="original"||
            rows.ValueKind!=JsonValueKind.Array||rows.GetArrayLength() is <1 or >64)
            throw new InvalidDataException("Container clones are supported on Original Customs only.");
        var records=pack.GetProperty("addedEnvironment").EnumerateArray().ToDictionary(e=>Text(e,"id"),StringComparer.OrdinalIgnoreCase);
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        return rows.EnumerateArray().Select(row=>{
            var id=Text(row,"entryId"); var donor=Text(row,"donorId"); var template=Text(row,"template");
            var root=Text(row,"rootName"); var scene=Text(row,"sceneName");
            if(!Regex.IsMatch(id,"^[a-f0-9]{32}$",RegexOptions.IgnoreCase)||!seen.Add(id)||
                !records.TryGetValue(id,out var source)||!source.GetProperty("enabled").GetBoolean()||
                !Regex.IsMatch(donor,"^container_[A-Za-z0-9_. -]{1,140}$")||!Templates.Contains(template)||
                !Regex.IsMatch(root,@"^(scontainer_bag_sport|scontainer_Weapon_box_\d+|container_supplyBox_opened)( \(\d+\))?$",RegexOptions.IgnoreCase)||
                !Regex.IsMatch(scene,@"^custom_[A-Za-z0-9_]{1,100}$",RegexOptions.IgnoreCase))
                throw new InvalidDataException("Invalid source for a Customs container clone.");
            var settings=source.GetProperty("container"); var lockState=Text(settings,"lockState");
            var pos=Vector(row,"position"); var rot=Vector(row,"rotation"); var scale=Vector(row,"scale");
            if(Text(settings,"mode")!="vanilla"||Text(settings,"requiredKeyId")!=""||settings.GetProperty("items").GetArrayLength()!=0||
                lockState is not ("unlocked" or "original")|| lockState!=Text(row,"lockState")||scale.Any(n=>n<.25||n>3)||
                !pos.SequenceEqual(Vector(source,"position"))||!rot.SequenceEqual(Vector(source,"rotation"))||!scale.SequenceEqual(Vector(source,"scale")))
                throw new InvalidDataException("Clone settings do not match the published pose and native loot mode.");
            return new Clone(Prefix+id.ToLowerInvariant(),id,donor,template,root,scene,pos,rot,scale,lockState);
        }).ToArray();
    }

    public static SpawnpointTemplate[] Generate(Location? map, LocationLootGenerator generator, Clone[] plan)
    {
        if(plan.Length==0)return [];
        var records=map?.StaticContainers?.Value?.StaticContainers?.Where(e=>e.Template?.Id!=null).ToLookup(e=>e.Template!.Id!) ??
            throw new InvalidDataException("Customs static container table unavailable.");
        return plan.Select(row=>{
            var donor=records[row.DonorId].SingleOrDefault();
            if(donor?.Template?.Items?.FirstOrDefault()?.Template.ToString()!=row.Template)
                throw new InvalidDataException("No matching native loot pool for "+row.DonorId+".");
            return RaidCompanySafeReplacements.GenerateNativeLoot(map!,generator,donor!,row.LootId);
        }).ToArray();
    }
}

