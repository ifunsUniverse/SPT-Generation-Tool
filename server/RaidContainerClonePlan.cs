using System.Text.Json;
using System.Text.RegularExpressions;
using SPTarkov.Server.Core.Generators.Loot;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// V2 general container deployment. V1 Customs records remain loadable.
public static class RaidContainerClonePlan
{
    public const string Prefix = "sptgen-container-";
    public sealed record Child(string LootId, string DonorId, string Template, string[] Path, string LootTemplate = "");
    public sealed record Clone(string EntryId, string SceneName, string RootName, Child[] Children, float[] Position,
        float[] Rotation, float[] Scale, string LockState, string RequiredKeyId, string Mode, double ActivationChance,
        int MinSelections, int MaxSelections, RaidWorldOverrides.ContainerItem[] Items);

    static string Text(JsonElement node, string key) => node.TryGetProperty(key,out var value) &&
        value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
    static bool BoundedName(string value) => value.Length is >0 and <=160 && !value.Any(char.IsControl);
    static float[] Vector(JsonElement node,string key)
    {
        var values = node.GetProperty(key).EnumerateArray().Select(v=>v.GetSingle()).ToArray();
        if(values.Length!=3||values.Any(v=>!float.IsFinite(v)||Math.Abs(v)>=10000)) throw new InvalidDataException("Invalid container placement vector.");
        return values;
    }

    public static Clone[] Read(JsonElement pack, TemplateTable templates)
    {
        if(!pack.TryGetProperty("containerClonePlan",out var rows))return [];
        var variant=Text(pack.GetProperty("environment"),"variantId");
        if(!Regex.IsMatch(Text(pack,"mapId"),"^[a-z0-9_]{2,40}$")||!Regex.IsMatch(variant,"^[a-z0-9-]{1,64}$")||
            rows.ValueKind!=JsonValueKind.Array||rows.GetArrayLength() is <1 or >96)
            throw new InvalidDataException("Invalid map or clone deployment plan.");
        var records=pack.GetProperty("addedEnvironment").EnumerateArray().ToDictionary(e=>Text(e,"id"),StringComparer.OrdinalIgnoreCase);
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result=rows.EnumerateArray().Select(row=>{
            var id=Text(row,"entryId");var root=Text(row,"rootName");var scene=Text(row,"sceneName");
            if(!Regex.IsMatch(id,"^[a-f0-9]{32}$",RegexOptions.IgnoreCase)||!seen.Add(id)||!BoundedName(root)||!BoundedName(scene)||
                !records.TryGetValue(id,out var source)||!source.GetProperty("enabled").GetBoolean())
                throw new InvalidDataException("Invalid source for a container clone.");
            var settings=source.GetProperty("container");var lockState=Text(settings,"lockState");var mode=Text(settings,"mode");
            var key=Text(settings,"requiredKeyId");var pos=Vector(row,"position");var rot=Vector(row,"rotation");var scale=Vector(row,"scale");
            if(mode is not ("vanilla" or "hybrid" or "custom")||lockState is not ("unlocked" or "original" or "locked")||
                lockState!=Text(row,"lockState")||
                (key.Length>0&&(lockState!="locked"||UniversalKeys.Kind(key,templates.Items)!="mechanical"))||
                scale.Any(n=>n<.25f||n>3)||
                !pos.SequenceEqual(Vector(source,"position"))||!rot.SequenceEqual(Vector(source,"rotation"))||!scale.SequenceEqual(Vector(source,"scale")))
                throw new InvalidDataException("Clone settings do not match the published placement, lock or loot mode.");
            var chance=settings.GetProperty("activationChance").GetDouble();
            var min=settings.GetProperty("minSelections").GetInt32();
            var max=settings.GetProperty("maxSelections").GetInt32();
            var authoredItems=settings.GetProperty("items");
            if(!double.IsFinite(chance)||chance<0||chance>100||min<0||max<min||max>20||authoredItems.GetArrayLength()>100)
                throw new InvalidDataException("Invalid cloned container loot rolls.");
            var items=authoredItems.EnumerateArray().Select(item=>{
                var sid=Text(item,"sourceId");var weight=item.GetProperty("weight").GetDouble();
                var low=item.GetProperty("minQuantity").GetInt32();var high=item.GetProperty("maxQuantity").GetInt32();
                var enabled=item.GetProperty("enabled").GetBoolean();
                if(!Regex.IsMatch(sid,"^[a-f0-9]{24}$",RegexOptions.IgnoreCase)||!double.IsFinite(weight)||weight<0||weight>1e6||
                    low<1||high<low||high>10000||(enabled&&!templates.Items.ContainsKey(new(sid))))
                    throw new InvalidDataException("Invalid or unavailable cloned container loot item: "+sid);
                return new RaidWorldOverrides.ContainerItem(sid,weight,low,high,enabled);
            }).ToArray();
            var crateType=Text(settings,"crateType");
            var lootTemplate=RaidSupplyCrateType.TemplateFor(crateType);
            var childRows=row.GetProperty("children");
            if(crateType.Length>0 && (lootTemplate.Length==0 || childRows.GetArrayLength()!=1 || !templates.Items.ContainsKey(new(lootTemplate))))
                throw new InvalidDataException("Invalid supply crate type for "+root);
            if(childRows.GetArrayLength() is <1 or >12)throw new InvalidDataException("Invalid searchable child count for "+root);
            var donors=new HashSet<string>(StringComparer.Ordinal);
            var children=childRows.EnumerateArray().OrderBy(c=>Text(c,"donorId"),StringComparer.Ordinal).Select((child,i)=>{
                var donor=Text(child,"donorId"); var template=Text(child,"template");
                if(!BoundedName(donor)||!donors.Add(donor)||!Regex.IsMatch(template,"^[a-f0-9]{24}$",RegexOptions.IgnoreCase))
                    throw new InvalidDataException("Invalid or duplicate native donor.");
                var childPath=child.TryGetProperty("path",out var parts)?parts.EnumerateArray().Select(p=>p.GetString()??"").ToArray():Array.Empty<string>();
                if(childPath.Length>12||childPath.Any(n=>!BoundedName(n)))throw new InvalidDataException("Invalid searchable child path.");
                if(Text(child,"lootTemplate")!=lootTemplate || (lootTemplate.Length>0 && !RaidSupplyCrateType.IsSupplyCrate(root,template)))
                    throw new InvalidDataException("Supply crate type does not match the verified donor.");
                return new Child(Prefix+id.ToLowerInvariant()+"-"+i.ToString("D2"),donor,template,childPath,lootTemplate);
            }).ToArray();
            return new Clone(id,scene,root,children,pos,rot,scale,lockState,key,mode,chance,min,max,items);
        }).ToArray();
        if(result.Sum(e=>e.Children.Length)>128)throw new InvalidDataException("Pack contains more than 128 cloned inventories.");
        return result;
    }

    public static SpawnpointTemplate[] Generate(Location? map, string mapId, LocationLootGenerator generator, Clone[] plan,
        TemplateTable templates, GlobalTable globals, GenerationDocument generations, Random random, Location? supplyFallback = null)
    {
        if(plan.Length==0)return [];
        var records=map?.StaticContainers?.Value?.StaticContainers?.Where(e=>e.Template?.Id!=null).ToLookup(e=>e.Template!.Id!) ??
            throw new InvalidDataException("The map's static container table is unavailable.");
        var output=new List<SpawnpointTemplate>();
        var lootOverrides=new List<RaidWorldOverrides.Container>();
        foreach(var row in plan) foreach(var child in row.Children) {
            var donor=records[child.DonorId].SingleOrDefault();
            if(donor?.Template?.Items?.FirstOrDefault()?.Template.ToString()!=child.Template)
                throw new InvalidDataException("No matching native static loot pool for "+child.DonorId+".");
            var lootMap=map!; var lootMapId=mapId; var lootDonor=donor!;
            if(child.LootTemplate.Length>0) {
                var selected=new MongoId(child.LootTemplate);
                // Some maps have no native spawn of this crate type. Use the native Customs
                // distribution only in that case; never substitute a different item type.
                if(lootMap.StaticLoot?.Value?.ContainsKey(selected)!=true) {
                    lootMap=supplyFallback ?? throw new InvalidDataException("Native supply loot tables are unavailable.");
                    lootMapId="bigmap";
                }
                if(lootMap.StaticLoot?.Value?.ContainsKey(selected)!=true)
                    throw new InvalidDataException("Native supply pool was not found for "+child.LootTemplate);
                if(child.LootTemplate!=child.Template) {
                    var nativeRoot=lootDonor.Template!.Items!.First();
                    lootDonor=lootDonor with { Template=lootDonor.Template with { Items=[nativeRoot with { Template=selected }] } };
                }
            }
            output.Add(RaidCompanySafeReplacements.GenerateNativeLoot(lootMap,generator,lootDonor,child.LootId,lootMapId));
            if(row.Mode!="vanilla") {
                lootOverrides.Add(new RaidWorldOverrides.Container(row.EntryId,row.RootName,child.LootId,row.Mode,row.LockState,
                    row.RequiredKeyId,row.ActivationChance,row.MinSelections,row.MaxSelections,row.Items));
            }
        }
        // Use the same native inventory placement/weight/stack logic as existing container edits, on a scratch loot list.
        var scratch=new LocationBase {Id=mapId,Loot=output.ToArray()};
        var result=RaidNativeContainerLoot.Apply(scratch,lootOverrides,templates,globals,generations,random);
        if(result.errors.Length>0||result.updated!=lootOverrides.Count)
            throw new InvalidDataException("Clone loot generation failed: "+string.Join("; ",result.errors));
        return (scratch.Loot??[]).ToArray();
    }
}

