using HarmonyLib;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Spt.Config;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Services.Ragfair;

namespace SptGeneration;
public record PreparedItemOffer(string TraderId,ItemTraderOfferDefinition Definition,List<Item> Items);
public static class ItemEconomy
{
    static TemplateTable? table;
    static Dictionary<string,double> references=[];
    static bool patched;
    // Run after CustomItemService registration. Only generated IDs are touched.
    public static void Register(GenerationDocument document,TemplateTable templates,TradersTable traders,RagfairConfig ragfair,List<PreparedItemOffer> offers,SPTarkov.Server.Core.Services.Commerce.FenceService? fence=null){
        foreach(var offer in offers){
            var assort=traders[offer.TraderId].Assort;var d=offer.Definition;
            if(assort.Items.Any(i=>i.Id==d.Id))throw new InvalidDataException("Item trader offer ID already exists.");
            assort.Items.AddRange(offer.Items);
            assort.BarterScheme[new(d.Id)]=[[new(){Template=ContentCompiler.CurrencyIds[d.Currency],Count=d.Price}]];
            assort.LoyalLevelItems[new(d.Id)]=d.LoyaltyLevel;
        }
        FenceItemOffers.Configure(offers,fence);
        ApplyPlayerSellRules(document,traders);
        table=templates;references=document.Items.Where(i=>i.Economy!=null).ToDictionary(i=>i.Id,i=>i.Economy!.ReferencePrice);
        foreach(var item in document.Items.Where(i=>i.Economy!=null)){
            if(item.Economy!.FleaAllowed)ragfair.Dynamic.Blacklist.Custom.Remove(new(item.Id));else ragfair.Dynamic.Blacklist.Custom.Add(new(item.Id));
        }
        ApplyReferencePrices();
        if(references.Count>0&&!patched){
            // SPT can rebuild prices.json from handbook values during startup. Restore only our explicit references afterwards.
            new Harmony("com.sptgeneration.item-economy").Patch(AccessTools.Method(typeof(RagfairPriceService),nameof(RagfairPriceService.ReplaceFleaBasePrices)),postfix:new HarmonyMethod(typeof(ItemEconomy),nameof(ApplyReferencePrices)));
            patched=true;
        }
    }
    public static void ApplyPlayerSellRules(GenerationDocument document,TradersTable traders){
        foreach(var item in document.Items.Where(i=>i.Economy?.PlayerSellTraderIds!=null)){
            var allowed=item.Economy!.PlayerSellTraderIds!.ToHashSet();
            var itemId=new MongoId(item.Id);
            foreach(var (traderId,trader) in traders){
                trader.Base.ItemsBuy ??= new ItemBuyData { Category = [], IdList = [] };
                trader.Base.ItemsBuyProhibited ??= new ItemBuyData { Category = [], IdList = [] };
                trader.Base.ItemsBuy.IdList ??= [];
                trader.Base.ItemsBuyProhibited.IdList ??= [];
                if(allowed.Contains(traderId.ToString())){
                    trader.Base.ItemsBuy.IdList.Add(itemId);
                    trader.Base.ItemsBuyProhibited.IdList.Remove(itemId);
                }else{
                    trader.Base.ItemsBuy.IdList.Remove(itemId);
                    trader.Base.ItemsBuyProhibited.IdList.Add(itemId);
                }
            }
        }
    }
    public static void ApplyReferencePrices(){if(table!=null)foreach(var (id,value) in references)table.Prices[new(id)]=value;}
}
