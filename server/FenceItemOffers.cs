using HarmonyLib;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Services.Commerce;
namespace SptGeneration;

// Fence never reads trader.Assort. Put authored stock in his live service instead.
public static class FenceItemOffers
{
    public const string Id="579dc571d53a0658a154fbec";
    static List<PreparedItemOffer> offers=[];
    static bool patched;
    public static void Configure(List<PreparedItemOffer> prepared,FenceService? service){
        offers=prepared.Where(o=>o.TraderId==Id).ToList();
        if(offers.Count==0)return;
        if(!patched){var harmony=new Harmony("com.sptgeneration.fence-items");
            harmony.Patch(AccessTools.Method(typeof(FenceService),nameof(FenceService.SetFenceAssort)),postfix:new HarmonyMethod(typeof(FenceItemOffers),nameof(InitialStock)));
            harmony.Patch(AccessTools.Method(typeof(FenceService),nameof(FenceService.PerformPartialRefresh)),prefix:new HarmonyMethod(typeof(FenceItemOffers),nameof(BeforePartial)),postfix:new HarmonyMethod(typeof(FenceItemOffers),nameof(AfterPartial)));
            harmony.Patch(AccessTools.Method(typeof(FenceService),nameof(FenceService.GetFenceAssorts)),postfix:new HarmonyMethod(typeof(FenceItemOffers),nameof(ClientPrices)));
            patched=true;
        }
        if(service?.GetMainFenceAssort()!=null)InitialStock(service);
    }
    static List<Item> Copy(IEnumerable<Item> items)=>ContentCompiler.Decode<List<Item>>(ContentCompiler.Node(items));
    public static void Add(TraderAssort assort,PreparedItemOffer offer,IEnumerable<Item>? items=null){
        if(assort.Items.Any(i=>i.Id==offer.Definition.Id))return;
        assort.Items.AddRange(Copy(items??offer.Items));
        assort.BarterScheme[new(offer.Definition.Id)]=[[new(){Template=ContentCompiler.CurrencyIds[offer.Definition.Currency],Count=offer.Definition.Price}]];
        assort.LoyalLevelItems[new(offer.Definition.Id)]=1;
    }
    public static void InitialStock(FenceService __instance){var assort=__instance.GetMainFenceAssort();if(assort!=null)foreach(var offer in offers)Add(assort,offer);}
    public static void BeforePartial(FenceService __instance,out List<Item> __state){
        var assort=__instance.GetMainFenceAssort();var ids=offers.SelectMany(o=>o.Items).Select(i=>i.Id).ToHashSet();
        __state=assort==null?[]:Copy(assort.Items.Where(i=>ids.Contains(i.Id)));
        // Partial random replacement must not refill or remove fixed authored stock.
        assort?.Items.RemoveAll(i=>ids.Contains(i.Id));
    }
    public static void AfterPartial(FenceService __instance,List<Item> __state){
        var assort=__instance.GetMainFenceAssort();if(assort==null)return;
        foreach(var offer in offers)if(__state.Any(i=>i.Id==offer.Definition.Id)){
            var ids=offer.Items.Select(i=>i.Id).ToHashSet();Add(assort,offer,__state.Where(i=>ids.Contains(i.Id)));
        }
    }
    public static void ClientPrices(TraderAssort __result){
        foreach(var offer in offers)if(__result.Items.Any(i=>i.Id==offer.Definition.Id))
            __result.BarterScheme[new(offer.Definition.Id)]=[[new(){Template=ContentCompiler.CurrencyIds[offer.Definition.Currency],Count=offer.Definition.Price}]];
    }
}
