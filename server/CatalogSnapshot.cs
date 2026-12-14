using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Services.Locales;

namespace SptGeneration;
public static class CatalogSnapshot
{
    public static void Write(string directory,TemplateTable templates,BotTable bots,GlobalTable globals,LocaleService locale,TradersTable traders){
        var mods=Path.GetDirectoryName(directory.TrimEnd(Path.DirectorySeparatorChar))!;
        var lines=new List<string>();foreach(var dir in Directory.GetDirectories(mods).Where(d=>Path.GetFileName(d)!="SPT-Generation"))foreach(var file in Directory.EnumerateFiles(dir,"*",SearchOption.AllDirectories).Where(f=>new[]{".dll",".json",".jsonc"}.Contains(Path.GetExtension(f).ToLowerInvariant()))){var info=new FileInfo(file);lines.Add($"{Path.GetRelativePath(mods,file).Replace('\\','/')}\t{info.Length}\t{new DateTimeOffset(info.LastWriteTimeUtc).ToUnixTimeMilliseconds()}\n");}
        lines.Sort(StringComparer.Ordinal);var fingerprint=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Concat(lines)))).ToLowerInvariant();
        var data=new{schemaVersion=1,fingerprint,templates=templates.Items,handbook=templates.Handbook,customization=templates.Customization,bots=bots.Types,itemPresets=globals.ItemPresets,prices=templates.Prices,traders=traders.Values.Select(t=>t.Base),locale=locale.GetLocaleDb("en")};
        var filePath=Path.Combine(directory,"catalog-snapshot.json");File.WriteAllText(filePath+".tmp",ContentCompiler.Node(data).ToJsonString());File.Move(filePath+".tmp",filePath,true);
        var names=ContentCompiler.Node(locale.GetLocaleDb("en")).AsObject();
        var sourceItems=templates.Handbook.Items.Select(row=>row.Id.ToString()).Distinct().Where(id=>templates.Items.TryGetValue(new(id),out var item)&&item.Type=="Item"&&item.Properties?.QuestItem!=true)
            .Select(id=>new{id,name=names[id+" Name"]?.GetValue<string>()??id}).ToArray();
        var sourceBots=bots.Types.Keys.Select(role=>new{id=role,name=role}).ToArray();
        var indexPath=Path.Combine(directory,"raid-source-index.json");
        File.WriteAllText(indexPath+".tmp",ContentCompiler.Node(new{schemaVersion=1,items=sourceItems,bots=sourceBots}).ToJsonString());
        File.Move(indexPath+".tmp",indexPath,true);
    }
}
