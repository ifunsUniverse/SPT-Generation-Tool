using System;

namespace SptGeneration.Effects;
public sealed class NightVisionSpec
{
    public int MinSeconds { get; set; }
    public int MaxSeconds { get; set; }
    public bool IsValid() => MinSeconds >= 1 && MaxSeconds >= MinSeconds && MaxSeconds <= 3600;
}
public sealed class NightVisionWindow
{
    double guaranteedUntil, endsAt=double.NegativeInfinity, fade;
    public bool IsActive(double now) => now < endsAt;
    public bool TryStart(double now, NightVisionSpec spec, Func<int,int,int> roll)
    {
        if(IsActive(now)||!spec.IsValid())return false;
        var duration = spec.MinSeconds==spec.MaxSeconds ? spec.MinSeconds : roll(spec.MinSeconds,spec.MaxSeconds+1);
        if(duration<spec.MinSeconds||duration>spec.MaxSeconds)throw new ArgumentOutOfRangeException(nameof(roll));
        guaranteedUntil=now+spec.MinSeconds;
        endsAt=now+duration;
        fade=Math.Min(10,duration-spec.MinSeconds);
        return true;
    }
    public float Strength(double now) => !IsActive(now)?0f:fade<=0||now<=guaranteedUntil?1f:(float)Math.Min(1,(endsAt-now)/fade);
    public void Clear() => endsAt=double.NegativeInfinity;
}
