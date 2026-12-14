using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection.Emit;
using EFT;
using EFT.Interactive;
using EFT.InventoryLogic;
using HarmonyLib;
namespace SptGeneration.Client;

// Change only the native key-ID match. Native skill checks, uses, disposal and animations remain intact.
static class UniversalKeyAccess {
    internal static bool Allows(KeyComponent key,WorldInteractiveObject door){
        if(key==null || !(door is Door) || string.IsNullOrEmpty(door.KeyId))return false;
        if(key.Template.MaximumNumberOfUsage>0 && key.NumberOfUsages>=key.Template.MaximumNumberOfUsage)return false;
        var card=door is KeycardDoor;
        if(card ? !(key.Item is Keycard) : !(key.Item is KeyMechanical))return false;
        return Plugin.Instance!=null && Plugin.Instance.UniversalKey(key.Item.TemplateId,card?"keycard":"mechanical");
    }
    public static bool Match(string candidate,string expected,KeyComponent key,WorldInteractiveObject door)=>candidate==expected || Allows(key,door);
    internal static IEnumerable<CodeInstruction> Rewrite(IEnumerable<CodeInstruction> input){
        var equality=AccessTools.Method(typeof(string),"op_Equality",new[]{typeof(string),typeof(string)});
        var replacement=AccessTools.Method(typeof(UniversalKeyAccess),nameof(Match));int count=0;
        foreach(var instruction in input){
            if(instruction.Calls(equality)){
                instruction.opcode=OpCodes.Ldarg_1;instruction.operand=null;
                yield return instruction;yield return new CodeInstruction(OpCodes.Ldarg_0);yield return new CodeInstruction(OpCodes.Call,replacement);count++;
            }else yield return instruction;
        }
        if(count!=1)throw new InvalidOperationException("Unsupported native unlock method: expected one key-ID comparison.");
    }
}
[HarmonyPatch(typeof(WorldInteractiveObject),nameof(WorldInteractiveObject.UnlockOperation))]
class UniversalMechanicalUnlockPatch {static IEnumerable<CodeInstruction> Transpiler(IEnumerable<CodeInstruction> instructions)=>UniversalKeyAccess.Rewrite(instructions);}
[HarmonyPatch(typeof(KeycardDoor),nameof(KeycardDoor.UnlockOperation))]
class UniversalCardUnlockPatch {static IEnumerable<CodeInstruction> Transpiler(IEnumerable<CodeInstruction> instructions)=>UniversalKeyAccess.Rewrite(instructions);}
[HarmonyPatch(typeof(PlayerOwner),nameof(PlayerOwner.GetKey))]
class UniversalKeySelectionPatch {
    static void Postfix(PlayerOwner __instance,WorldInteractiveObject worldInteractiveObject,ref KeyComponent __result){
        if(__result!=null || worldInteractiveObject is KeycardDoor)return;
        __result=__instance.Player.InventoryController.Inventory.Equipment.GetItemComponentsInChildren<KeyComponent>(false).FirstOrDefault(k=>UniversalKeyAccess.Allows(k,worldInteractiveObject));
    }
}
