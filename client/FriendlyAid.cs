using System;
using System.Collections.Generic;
using System.Linq;
using BepInEx.Configuration;
using Comfort.Common;
using Diz.Utils;
using Diz.LanguageExtensions;
using EFT.InventoryLogic.Operations;
using EFT;
using EFT.HealthSystem;
using EFT.InventoryLogic;
using SptGeneration.Behavior;
using UnityEngine;

namespace SptGeneration.Client
{
public partial class Plugin
{
    readonly HashSet<string> spentAidOffers = new HashSet<string>();
    static readonly EquipmentSlot[] AidSlots = { EquipmentSlot.Pockets, EquipmentSlot.TacticalVest, EquipmentSlot.Backpack };
    static readonly EBodyPart[] AidParts = { EBodyPart.Head, EBodyPart.Chest, EBodyPart.Stomach, EBodyPart.LeftArm, EBodyPart.RightArm, EBodyPart.LeftLeg, EBodyPart.RightLeg };
    GameWorld? aidWorld;
    ConfigEntry<KeyCode>? aidAsk, aidAccept, aidDecline;
    ConfigEntry<bool>? aidBorrow;
    AidOffer? aidOffer;
    bool aidBusy;
    float aidNextScan, aidNextVoice, aidNoticeUntil;
    string aidNotice = "";

    sealed class AidOffer
    {
        public BotOwner Bot = null!;
        public Player Donor = null!;
        public Meds Med = null!;
        public EBodyPart Part;
        public bool Full;
    }

    void BindFriendlyAid()
    {
        aidAsk = Config.Bind("Friendly aid", "Ask for aid", KeyCode.F7);
        aidAccept = Config.Bind("Friendly aid", "Accept aid", KeyCode.F9);
        aidDecline = Config.Bind("Friendly aid", "Decline aid", KeyCode.F10);
        aidBorrow = Config.Bind("Friendly aid", "Experimental use when full", false,
            "SPT 4.1.6 prototype. Try normal use on the original medicine while it remains in the bot inventory. Off by default until tested in raid.");
    }

    bool AidEligible(BotOwner bot, Player player)
    {
        if (bot == null || bot.IsDead || bot.BotState != EBotState.Active || bot.BotsGroup == null
            || (bot.Position - player.Position).sqrMagnitude > 16f || bot.Memory?.GoalEnemy != null) return false;
        var state = State(bot);
        return state != null && state.FriendlyRoll && state.Evaluate(Vector3.Distance(bot.Position, player.Position)) == PlayerDisposition.Friendly
            && document.Entries.TryGetValue(bot.ProfileId, out var authored) && authored.Policy.Enabled && authored.OfferMeds;
    }

    static bool AidVisible(BotOwner bot, Camera camera, out Vector3 p)
    {
        p = Vector3.zero;
        if (bot.MyHead == null) return false;
        var head = bot.MyHead.position;
        p = camera.WorldToViewportPoint(head + Vector3.up * .31f);
        if (p.z <= 0 || p.x < .03f || p.x > .97f || p.y < .08f || p.y > .96f) return false;
        return !Physics.Linecast(camera.transform.position, head, LayersMaskController.HighPolyWithTerrainMask, QueryTriggerInteraction.Ignore);
    }

    static bool AidMatches(Player player, Meds med, EBodyPart part, EDamageEffectType effect)
    {
        var effects = med.GetItemComponent<HealthEffectsComponent>();
        if (effects == null || !effects.DamageEffects.TryGetValue(effect, out var spec)) return false;
        var resource = med.GetItemComponent<MedKitComponent>();
        if (resource != null && (resource.HpResource <= 0 || resource.HpResource < spec.Cost)) return false;
        return player.HealthController.CanApplyItem(med, part);
    }

    static IEnumerable<(EBodyPart Part, EDamageEffectType Effect)> AidNeeds(Player player)
    {
        foreach (var part in AidParts) if (player.HealthController.FindExistingEffect<IHeavyBleeding>(part) != null)
            yield return (part, EDamageEffectType.HeavyBleeding);
        foreach (var part in AidParts) if (player.HealthController.FindExistingEffect<ILightBleeding>(part) != null)
            yield return (part, EDamageEffectType.LightBleeding);
        foreach (var part in AidParts) if (player.HealthController.FindExistingEffect<IFracture>(part) != null)
            yield return (part, EDamageEffectType.Fracture);
    }

    static IEnumerable<CompoundItem> AidCarryTargets(InventoryController inventory)
    {
        foreach (var slot in AidSlots)
            if (inventory.Inventory.Equipment.GetSlot(slot)?.ContainedItem is CompoundItem container) yield return container;
    }

    static OperationResult<IItemOperationResult> AidMove(Player player, Meds med)
        => ItemManipulator.QuickFindAppropriatePlace(med, player.InventoryController, AidCarryTargets(player.InventoryController),
            ItemManipulator.EMoveItemOrder.PrioritizeTargetsOrder | ItemManipulator.EMoveItemOrder.IgnoreItemParent, simulate: true);

    AidOffer? FindFriendlyAid(GameWorld current, Player player, Camera camera, bool asked)
    {
        var needs = AidNeeds(player).ToArray();
        if (needs.Length == 0 && !asked) return null;
        BotOwner? noAid = null;
        foreach (var donor in current.AllAlivePlayersList.Where(x => x.IsAI && (x.Position - player.Position).sqrMagnitude <= 16f)
                     .OrderBy(x => (x.Position - player.Position).sqrMagnitude))
        {
            var bot = donor.AIData?.BotOwner;
            if (bot == null || !AidEligible(bot, player) || !AidVisible(bot, camera, out _)) continue;
            noAid ??= bot;
            if (spentAidOffers.Contains(bot.ProfileId)) continue;
            var inventory = bot.GetPlayer.InventoryController;
            var meds = new List<Meds>();
            inventory.GetAcceptableItemsNonAlloc(AidSlots, meds, x => x.Parent != null && !x.QuestItem && x.StackObjectsCount == 1
                && !ReferenceEquals(bot.GetPlayer.HandsController?.Item,x) && ReferenceEquals(x.Parent.GetOwner(),inventory));
            foreach (var need in needs)
            foreach (var med in meds)
            {
                if (!AidMatches(player, med, need.Part, need.Effect)) continue;
                var move = AidMove(player, med);
                if (move.Failed && move.Error is not NoFreeSpaceError && move.Error is not Grid.NoFreeSpaceError) continue;
                return new AidOffer { Bot = bot, Donor = bot.GetPlayer, Med = med, Part = need.Part, Full = move.Failed };
            }
        }
        if (asked && noAid != null) AidFailure(noAid, "No suitable aid available.");
        return null;
    }

    void UpdateFriendlyAid(GameWorld? current)
    {
        if (aidWorld != current)
        {
            aidWorld = current; aidOffer = null; aidBusy = false; aidNoticeUntil = 0; aidNextScan = aidNextVoice = 0; spentAidOffers.Clear();
        }
        var player = LocalPlayer;
        var camera = Camera.main;
        if (current == null || player == null || camera == null || !player.HealthController.IsAlive || raidEditor
            || Cursor.lockState != CursorLockMode.Locked || aidAccept == null)
        {
            aidOffer = null; return;
        }
        if (aidBusy) return;
        bool asked = aidAsk != null && Input.GetKeyDown(aidAsk.Value);
        var offer = aidOffer;
        if (offer != null && (!AidEligible(offer.Bot, player) || !AidVisible(offer.Bot, camera, out _))) aidOffer = offer = null;
        if (offer != null && aidDecline != null && Input.GetKeyDown(aidDecline.Value))
        {
            spentAidOffers.Add(offer.Bot.ProfileId); aidOffer = null; return;
        }
        if (offer != null && Input.GetKeyDown(aidAccept.Value))
        {
            aidOffer = null;
            AcceptFriendlyAid(current, player, offer);
            return;
        }
        if (asked || Time.unscaledTime >= aidNextScan)
        {
            aidNextScan = Time.unscaledTime + .33f;
            aidOffer = FindFriendlyAid(current, player, camera, asked);
        }
    }

    async void AcceptFriendlyAid(GameWorld current, Player player, AidOffer offer)
    {
        aidBusy = true;
        try
        {
            var med = offer.Med;
            if (!AidEligible(offer.Bot, player) || med.Parent == null || ReferenceEquals(offer.Donor.HandsController?.Item, med) || !ReferenceEquals(med.Parent.GetOwner(), offer.Donor.InventoryController)
                || !AidNeeds(player).Any(need => need.Part == offer.Part && AidMatches(player, med, need.Part, need.Effect)))
            {
                AidFailure(offer.Bot, "That aid is no longer available."); return;
            }
            var move = AidMove(player, med);
            // Do not silently change the action behind the key the player just pressed.
            if (move.Failed != offer.Full) { AidNotice("Inventory changed. Check the offer again."); return; }
            if (move.Failed)
            {
                if (move.Error is not NoFreeSpaceError && move.Error is not Grid.NoFreeSpaceError) { AidFailure(offer.Bot, "Could not accept aid."); return; }
                if (aidBorrow?.Value != true) { AidNotice("Inventory full. Free a slot to accept the medicine."); return; }
                if (player.ActiveHealthController == null || player.HandsController is Player.MedsController
                    || ReferenceEquals(offer.Donor.HandsController?.Item, med))
                {
                    AidFailure(offer.Bot, "Could not start using the medicine."); return;
                }
                spentAidOffers.Add(offer.Bot.ProfileId);
                // Never clone or detach a borrowed item. The native health effect consumes its resource under its current owner.
                player.SetInHands(med, offer.Part, med.GetRandomAnimationVariant(), result =>
                {
                    if (aidWorld != current) return;
                    if (result.Failed) { spentAidOffers.Remove(offer.Bot.ProfileId); AidFailure(offer.Bot, "Could not start using the medicine."); }
                    else AidNotice("Using " + AidName(med) + ".");
                });
                return;
            }
            var outcome = await player.InventoryController.TryRunNetworkTransaction(move);
            if (aidWorld != current) return;
            if (outcome.Failed || med.Parent == null || !ReferenceEquals(med.Parent.GetOwner(), player.InventoryController))
            {
                AidFailure(offer.Bot, "Could not transfer the medicine."); return;
            }
            spentAidOffers.Add(offer.Bot.ProfileId);
            AidNotice(AidName(med) + " has been added to your inventory.");
            Logger.LogInfo("Friendly aid transfer confirmed in player inventory: " + med.StringTemplateId);
        }
        catch (Exception e)
        {
            Logger.LogWarning("Friendly aid failed without a manual inventory change: " + e.Message);
            if (aidWorld == current) AidFailure(offer.Bot, "Could not accept aid.");
        }
        finally { if (aidWorld == current) aidBusy = false; }
    }

    static string AidName(Item med) => (med.StringTemplateId + " Name").Localized();
    void AidNotice(string text) { aidNotice = text; aidNoticeUntil = Time.unscaledTime + 3.4f; }
    void AidFailure(BotOwner bot, string text)
    {
        AidNotice(text);
        if (bot == null || bot.IsDead || Time.unscaledTime < aidNextVoice) return;
        aidNextVoice = Time.unscaledTime + 5f;
        bot.BotTalk?.Say(EPhraseTrigger.DontKnow, true);
    }

    void DrawFriendlyAid()
    {
        if (Event.current.type != EventType.Repaint || raidEditor || Cursor.lockState != CursorLockMode.Locked || LocalPlayer == null) return;
        if (Time.unscaledTime < aidNoticeUntil) GUI.Box(new Rect((Screen.width - 500) / 2f, Screen.height - 112, 500, 32), aidNotice);
        var offer = aidOffer;
        var cam = Camera.main;
        if (offer == null || offer.Bot == null || offer.Bot.IsDead || cam == null || !AidVisible(offer.Bot, cam, out var p)) return;
        const float w = 420;
        var x = Mathf.Clamp(p.x * Screen.width - w / 2, 8, Mathf.Max(8, Screen.width - w - 8));
        var y = Mathf.Clamp((1 - p.y) * Screen.height - 54, 8, Screen.height - 62);
        GUI.Box(new Rect(x, y, w, 54), offer.Donor.Profile.Nickname + " is offering you " + AidName(offer.Med)
            + "\n" + (offer.Full && aidBorrow?.Value != true ? "Inventory full · Free a slot" :
             "[" + aidAccept?.Value + "] " + (offer.Full ? "Use now · Inventory full" : "Accept"))
            + "    [" + aidDecline?.Value + "] Decline");
    }
}
}



