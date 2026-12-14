using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
namespace SptGeneration;
public static class UniversalKeys {
    public static string? Kind(string id,Dictionary<MongoId,TemplateItem> items){
        var seen=new HashSet<string>();
        while(!string.IsNullOrEmpty(id)&&seen.Add(id)){
            if(id=="5c99f98d86f7745c314214b3")return "mechanical";
            if(id=="5c164d2286f774194c5e69fa")return "keycard";
            if(!items.TryGetValue(new(id),out var item))break;id=item.Parent.ToString();
        }return null;
    }
}
