using System;
using SptGeneration.Effects;
using Comfort.Common;
using EFT;
using EFT.CameraControl;
using EFT.HealthSystem;
using HarmonyLib;
using UnityEngine;
using NightVision = BSG.CameraEffects.NightVision;

namespace SptGeneration.Client;

public partial class Plugin
{
    private readonly NightVisionWindow timerDuskline = new();
    private GameWorld? duskWorld;
    private Player? duskOwner;
    private NightVision? duskCamera;
    private DusklineVisionProfile originalVision, writtenVision;
    private bool appliedVision;
    private float nextDuskSample;
    private bool prototypeWarning;

    [HarmonyPatch(typeof(ActiveHealthController.MedEffect), nameof(ActiveHealthController.MedEffect.Residue))]
    private static class CompletedDose
    {
        private static void Postfix(ActiveHealthController.MedEffect __instance)
        {
            var mod = Instance;
            if (mod == null || !mod.enabled) return;
            mod.Safely(()=>mod.OnDusklineDose(__instance));
        }
    }

    private static GameWorld? DusklineRaid()
    {
        if (!Singleton<GameWorld>.Instantiated) return null;
        var candidate = Singleton<GameWorld>.Instance;
#pragma warning disable CS0618
        return InGameStatus.InRaid && candidate != null && candidate.IsLocalGame() ? candidate : null;
#pragma warning restore CS0618
    }

    private void OnDusklineDose(ActiveHealthController.MedEffect effect)
    {
        if (effect._interrupted || effect.MedItem is not EFT.InventoryLogic.Stimulator stim) return;
        var raid = DusklineRaid();
        var health = effect.HealthController;
        if (raid == null || health == null || !health.IsAlive || health.Player == null || health.Player != raid.MainPlayer) return;
        Refresh();
        if (document.NightVisionItems == null || !document.NightVisionItems.TryGetValue(stim.StringTemplateId, out var spec) || spec == null) return;
        if (BepInEx.Bootstrap.Chainloader.PluginInfos.ContainsKey("com.blackwood.duskline.prototype"))
        {
            if(!prototypeWarning) { prototypeWarning=true; Logger.LogWarning("Night Vision is disabled while the standalone Duskline prototype is installed. Remove the prototype DLL before using the Item Workshop version."); }
            return;
        }
        if (duskWorld != raid || duskOwner != health.Player) StopDuskline();
        if (timerDuskline.TryStart(Time.time, spec, UnityEngine.Random.Range))
        {
            duskWorld = raid; duskOwner = health.Player; nextDuskSample = 0f;
            Logger.LogInfo("Item Workshop Night Vision dose completed.");
        }
    }

    private void TickDuskline()
    {
        if (duskWorld == null && duskCamera == null) return;
        try
        {
            if (duskWorld != DusklineRaid() || duskOwner == null || duskOwner.HealthController?.IsAlive != true || !timerDuskline.IsActive(Time.time))
            { StopDuskline(); return; }
            var manager = CameraManager.Exist ? CameraManager.Instance : null;
            var current = manager?.NightVision;
            var thermal = manager?.ThermalVision;
            // Do not claim the duskCamera while equipment or other native vision owns it.
            var goggles = duskOwner.NightVisionObserver?.Component;
            var nativeGear = goggles != null || duskOwner.ThermalVisionObserver?.Component != null;
            var thermalInUse = thermal != null && thermal.enabled && (thermal.On || thermal.InProcessSwitching);
            var available = current != null && current.isActiveAndEnabled &&
                current.Shader != null && current.Noise != null && duskOwner.PointOfView == EPointOfView.FirstPerson;
            if (duskCamera != current || nativeGear || thermalInUse || !available) ReleaseDusklineCamera();
            if (nativeGear || thermalInUse || !available || current == null) return;
            if (duskCamera == null)
            {
                if (current.On || current.InProcessSwitching) return;
                duskCamera = current; originalVision = DusklineVisionProfile.From(current); appliedVision = false; nextDuskSample = 0f;
            }
            else if (!current.On || current.InProcessSwitching || (appliedVision && !writtenVision.Matches(current)))
            {
                // Something else changed the client effect; cede it rather than fight each frame.
                StopDuskline(); return;
            }
            if (Time.time < nextDuskSample) return;
            nextDuskSample = Time.time + .15f;
            var strength = timerDuskline.Strength(Time.time);
            var target = new DusklineVisionProfile(Mathf.Lerp(.62f, 1.85f, strength),
                Mathf.Lerp(.135f, .075f, strength), 2f,
                new Color(.58f, .86f, .74f, 1f));
            if (!appliedVision || !target.Matches(current))
            {
                writtenVision = target; appliedVision = true; target.Write(current); current.ApplySettings();
            }
            // No goggles, audio, inventory edits, mask, or native equipment toggle.
            current.On = true;
        }
        catch (Exception error) { try { StopDuskline(); } catch { } Logger.LogWarning("Night Vision ended: "+error.Message); }
    }

    private void ReleaseDusklineCamera()
    {
        var active = duskCamera; duskCamera = null;
        bool restore = appliedVision; appliedVision = false;
        if (active == null || !restore || !writtenVision.Matches(active)) return;
        originalVision.Write(active);
        // If vanilla has already started an animation, it owns the On flag.
        if (!active.InProcessSwitching) active.On = false;
        if (active.isActiveAndEnabled) active.ApplySettings();
    }

    private void StopDuskline()
    {
        timerDuskline.Clear(); duskWorld = null; duskOwner = null;
        ReleaseDusklineCamera();
    }

    private readonly struct DusklineVisionProfile
    {
        private readonly float intensity, noise, scale;
        private readonly Color color;
        internal DusklineVisionProfile(float i, float n, float s, Color c) { intensity=i;noise=n;scale=s;color=c; }
        internal static DusklineVisionProfile From(NightVision x) => new(x.Intensity,x.NoiseIntensity,x.NoiseScale,x.Color);
        internal bool Matches(NightVision x) => x.Intensity==intensity && x.NoiseIntensity==noise && x.NoiseScale==scale && x.Color.Equals(color);
        internal void Write(NightVision x) { x.Intensity=intensity;x.NoiseIntensity=noise;x.NoiseScale=scale;x.Color=color; }
    }
}
