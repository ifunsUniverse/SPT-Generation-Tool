using System.Text.Json.Nodes;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace SptGeneration;

// Fill protection components after native generation, including gear fixed by the editor.
public class ArmorContentCompiler(TemplateTable templates)
{
    readonly Dictionary<string,JsonNode> properties = [];
    readonly Dictionary<string,List<string>> candidatesBySlot = [];
    JsonNode Props(string id) => properties.TryGetValue(id,out var p) ? p : properties[id]=ContentCompiler.Node(templates.Items[new(id)].Properties!);
    static IEnumerable<JsonNode> Array(JsonNode? n) => n is JsonArray a ? a.OfType<JsonNode>() : [];
    static string Text(JsonNode? n) => n?.GetValue<string>() ?? "";
    bool Inherits(string id,string ancestor) { var seen=new HashSet<string>();while(seen.Add(id)){if(id==ancestor)return true;if(!templates.Items.TryGetValue(new(id),out var t))return false;id=t.Parent.ToString();}return false; }
    bool Accepts(JsonNode slot,string id) => Array(slot["_props"]?["filters"]).Any(f=>Array(f["Filter"]).Any(n=>Inherits(id,Text(n)))&&!Array(f["ExcludedFilter"]).Any(n=>Inherits(id,Text(n))));
    double Class(string id) => Props(id)["armorClass"]?.GetValue<double>() ?? 0;
    public void Apply(BotBase bot) {
        if(bot.Inventory?.Items is not {} items || bot.Inventory.Equipment is not {} equipment)return;
        var queue=new Queue<Item>(items.Where(i=>i.ParentId==equipment.ToString()&&new[]{"ArmorVest","TacticalVest","Headwear"}.Contains(i.SlotId)).ToList());
        var seen=new HashSet<string>();
        while(queue.TryDequeue(out var parent)){
            if(!seen.Add(parent.Id.ToString())||seen.Count>100)continue;
            foreach(var slot in Array(Props(parent.Template.ToString())["Slots"])){
                var name=Text(slot["_name"]);
                var cacheKey=parent.Template+":"+name;
                if(!candidatesBySlot.TryGetValue(cacheKey,out var cached))candidatesBySlot[cacheKey]=cached=templates.Items.Values.Where(t=>t.Type=="Item"&&t.Properties!=null&&Class(t.Id.ToString())>0&&Class(t.Id.ToString())<=6&&Accepts(slot,t.Id.ToString())).Select(t=>t.Id.ToString()).ToList();
                var candidates=cached.Where(id=>!items.Any(i=>i.Id!=parent.Id&&i.ParentId!=parent.Id.ToString()&&Array(Props(id)["ConflictingItems"]).Any(n=>Text(n)==i.Template.ToString()))).ToList();
                if(candidates.Count==0)continue;
                var preferred=candidates.Where(id=>Class(id)>=4).ToList();if(preferred.Count>0)candidates=preferred;
                var existing=items.FirstOrDefault(i=>i.ParentId==parent.Id.ToString()&&i.SlotId==name);
                if(existing!=null&&!candidates.Contains(existing.Template.ToString())){
                    var remove=new HashSet<string>{existing.Id.ToString()};bool expanded;do{expanded=false;foreach(var child in items)if(child.ParentId!=null&&remove.Contains(child.ParentId)&&remove.Add(child.Id.ToString()))expanded=true;}while(expanded);items.RemoveAll(i=>remove.Contains(i.Id.ToString()));existing=null;
                }
                if(existing==null){
                    var id=candidates.OrderByDescending(Class).ThenBy(id=>id).First();var p=Props(id);var durability=p["MaxDurability"]?.GetValue<double>()??p["Durability"]?.GetValue<double>()??1;
                    existing=new Item{Id=new(ContentCompiler.StableId(parent.Id+":"+name)),Template=new(id),ParentId=parent.Id.ToString(),SlotId=name,Upd=ContentCompiler.Decode<Upd>(new JsonObject{["Repairable"]=new JsonObject{["Durability"]=durability,["MaxDurability"]=durability},["StackObjectsCount"]=1})};items.Add(existing);
                }
                queue.Enqueue(existing);
            }
        }
    }
}
