using System;
using EFT;
using EFT.HealthSystem;
using EFT.InventoryLogic;
using HarmonyLib;

namespace SptGeneration.Client;

// Use native surgery and its health sync; never clear destroyed flags ourselves.
[HarmonyPatch(typeof(ActiveHealthController.MedEffect), nameof(ActiveHealthController.MedEffect.Residue))]
internal static class LimbRepairOnUse
{
    private static readonly EBodyPart[] Repairable = { EBodyPart.LeftArm, EBodyPart.RightArm, EBodyPart.LeftLeg, EBodyPart.RightLeg, EBodyPart.Stomach };
    private static void Prefix(ActiveHealthController.MedEffect __instance)
    {
        var health = __instance.HealthController;
        if (__instance._interrupted || health == null || !health.IsAlive || health.Player == null || health.Player != Plugin.LocalPlayer ||
            __instance.MedItem is not EFT.InventoryLogic.Stimulator ||
            __instance._healthEffects?.StimulatorBuffs?.StartsWith("BuffsSptGenRepairAll", StringComparison.Ordinal) != true) return;
        foreach (var part in Repairable) health.RestoreBodyPart(part, 1f);
    }
}

// Native timed profiles normally redirect the selected treatment to the head.
// For opted-in repair templates preserve the underlying medicine targeting instead.
[HarmonyPatch(typeof(BaseHealthController<ActiveHealthController.Effect>), nameof(BaseHealthController<ActiveHealthController.Effect>.TryGetBodyPartToApply),
    new[] { typeof(Item), typeof(EBodyPart), typeof(bool), typeof(EBodyPart?) },
    new[] { ArgumentType.Normal, ArgumentType.Normal, ArgumentType.Normal, ArgumentType.Out })]
internal static class LimbRepairTargeting
{
    private static void Postfix(object __instance, Item item, EBodyPart bodyPart, bool fastSearch, ref EBodyPart? damagedBodyPart, ref bool __result)
    {
        if (__instance is not ActiveHealthController health || health.Player == null || health.Player != Plugin.LocalPlayer || !__result || item is not Meds medicine || item is Drugs ||
            medicine.HealthEffectsComponent.StimulatorBuffs?.StartsWith("BuffsSptGenRepairTarget", StringComparison.Ordinal) != true) return;
        var effects = medicine.HealthEffectsComponent;
        var kit = item.GetItemComponent<MedKitComponent>();
        if (kit != null && kit.HpResource <= 0f) { damagedBodyPart = null; __result = false; return; }
        damagedBodyPart = fastSearch ? (health.CanApplyToBodyPart(effects, kit, bodyPart) ? bodyPart : (EBodyPart?)null) : health.GetBodyPartToApply(effects, kit, bodyPart);
        __result = damagedBodyPart.HasValue;
    }
}
