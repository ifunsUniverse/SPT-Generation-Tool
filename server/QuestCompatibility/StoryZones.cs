using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace SptGeneration.QuestCompatibility;

internal static class StoryZones
{
    public static async Task Register(GenerationDocument doc,string directory,IServiceProvider services,CancellationToken token)
    {
        var rows=doc.Quests.Where(q=>q.TraderGenStory!=null).SelectMany(q=>q.TraderGenZones).ToList();
        var relative=Path.Combine("db","CustomQuestZones","SPT-Generation-Story");
        var folder=Path.Combine(directory,relative);
        var target=Path.Combine(folder,"story-zones.json");
        if(rows.Count==0){if(File.Exists(target))File.Delete(target);return;}
        if(rows.Count>3000)throw new InvalidDataException("Too many migrated story zones.");
        var type=AppDomain.CurrentDomain.GetAssemblies().Where(a=>a.GetName().Name=="WTT-ServerCommonLib")
            .Select(a=>a.GetType("WTTServerCommonLib.Services.WTTCustomQuestZoneService",false)).FirstOrDefault(t=>t!=null)
            ?? throw new InvalidDataException("Migrated story zones require WTT ServerCommonLib and ClientCommonLib.");
        var registry=services.GetService(type)??throw new InvalidDataException("WTT quest zone service is unavailable.");
        string F(string value,bool positive=false){
            if(!double.TryParse(value,NumberStyles.Float,CultureInfo.InvariantCulture,out var n)||!double.IsFinite(n)||Math.Abs(n)>100000||positive&&n<=0)
                throw new InvalidDataException("Invalid imported quest-zone transform.");
            return value;
        }
        var output=rows.SelectMany(z=>{
            if(!Regex.IsMatch(z.ZoneId,@"^[A-Za-z0-9_. -]{1,120}$")||!Regex.IsMatch(z.ZoneLocation,@"^[A-Za-z0-9_]{2,40}$")||
                z.ZoneName.Length>120||z.ZoneType is not ("visit" or "placeitem"))

                throw new InvalidDataException("Invalid imported story zone.");
            var maps=z.ZoneLocation.ToLowerInvariant() switch { "factory4"=>new[]{"factory4_day","factory4_night"}, "sandbox"=>new[]{"sandbox","sandbox_high"}, _=>new[]{z.ZoneLocation.ToLowerInvariant()} };
            return maps.Select(map=>new{z.ZoneId,ZoneName=string.IsNullOrWhiteSpace(z.ZoneName)?z.ZoneId:z.ZoneName,ZoneLocation=map,z.ZoneType,FlareType="",
                Position=new{X=F(z.Position.X),Y=F(z.Position.Y),Z=F(z.Position.Z),W="0"},
                Rotation=new{X=F(z.Rotation.X),Y=F(z.Rotation.Y),Z=F(z.Rotation.Z),W=F(z.Rotation.W)},
                Scale=new{X=F(z.Scale.X,true),Y=F(z.Scale.Y,true),Z=F(z.Scale.Z,true),W="0"}});
        }).ToList();
        var unique=output.GroupBy(z=>(z.ZoneId,z.ZoneLocation)).Select(g=>{
            if(g.Distinct().Count()!=1)throw new InvalidDataException("Conflicting story zone: "+g.Key.ZoneId);
            return g.First();
        }).ToList();
        Directory.CreateDirectory(folder);
        var tmp=target+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{await File.WriteAllTextAsync(tmp,JsonSerializer.Serialize(unique),token);File.Move(tmp,target,true);}
        finally{if(File.Exists(tmp))File.Delete(tmp);}
        var load=type.GetMethod("CreateCustomQuestZones",[typeof(Assembly),typeof(string)]);
        if(load?.Invoke(registry,[Assembly.GetExecutingAssembly(),relative]) is not Task task)throw new InvalidDataException("Installed WTT does not support story quest zones.");
        await task;
        var read=type.GetMethod("GetZones",BindingFlags.Instance|BindingFlags.NonPublic);
        if(read?.Invoke(registry,null) is not System.Collections.IEnumerable active)throw new InvalidDataException("WTT could not confirm imported story zones.");
        var keys=active.Cast<object>().Select(z=>(z.GetType().GetProperty("ZoneId")?.GetValue(z) as string,(z.GetType().GetProperty("ZoneLocation")?.GetValue(z) as string)?.ToLowerInvariant())).ToHashSet();
        if(unique.Any(z=>!keys.Contains((z.ZoneId,z.ZoneLocation))))throw new InvalidDataException("WTT did not register all migrated quest zones.");
    }
}
