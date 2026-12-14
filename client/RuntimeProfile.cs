using System;
using System.Diagnostics;

namespace SptGeneration.Client;

// Per-raid cost of this companion's own hooks. One summary line is logged when the raid ends, so
// a vanilla raid and a pack raid can be compared from LogOutput.log without an external profiler.
public partial class Plugin
{
    sealed class ProfileSlot { public long Calls, Ticks, MaxTicks; }
    readonly ProfileSlot profileUpdate = new(), profileGui = new(), profileBots = new(), profileSelector = new();
    long profileStarted = Stopwatch.GetTimestamp();
    EFT.GameWorld? profileWorld;

    internal void ProfiledTick(EFT.BotOwner bot) { var start = ProfileBegin(); Tick(bot); ProfileEnd(profileBots, start); }

    static long ProfileBegin() => Stopwatch.GetTimestamp();

    static void ProfileEnd(ProfileSlot slot, long start)
    {
        var elapsed = Stopwatch.GetTimestamp() - start;
        slot.Calls++; slot.Ticks += elapsed;
        if (elapsed > slot.MaxTicks) slot.MaxTicks = elapsed;
    }

    static string ProfileText(string name, ProfileSlot slot) =>
        $"{name} {slot.Calls} calls, {slot.Ticks * 1000.0 / Stopwatch.Frequency:0.0} ms total, {slot.MaxTicks * 1000.0 / Stopwatch.Frequency:0.00} ms max";

    internal void LogRuntimeProfile(string reason)
    {
        var seconds = (Stopwatch.GetTimestamp() - profileStarted) / (double)Stopwatch.Frequency;
        Logger.LogInfo($"[Profile] {reason} after {seconds:0} s: {ProfileText("Update", profileUpdate)}; {ProfileText("OnGUI", profileGui)}; " +
            $"{ProfileText("Bot tick", profileBots)}; {ProfileText("Pack selector scan", profileSelector)}; " +
            $"GC gen0/1/2 {GC.CollectionCount(0)}/{GC.CollectionCount(1)}/{GC.CollectionCount(2)}.");
        foreach (var slot in new[] { profileUpdate, profileGui, profileBots, profileSelector }) { slot.Calls = slot.Ticks = slot.MaxTicks = 0; }
        profileStarted = Stopwatch.GetTimestamp();
    }
}
