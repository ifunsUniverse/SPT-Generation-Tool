using System;
using System.IO;

namespace SptGeneration.Client;

internal static class RaidContainerCloneScale
{
    internal static float Axis(float donorWorldScale, float multiplier)
    {
        if (!(multiplier >= .25f && multiplier <= 3f))
            throw new InvalidDataException("Unsupported clone scale multiplier.");

        var scale = donorWorldScale * multiplier;
        if (float.IsNaN(scale) || float.IsInfinity(scale) || Math.Abs(scale) < 1e-6f)
            throw new InvalidDataException("The native container donor has an invalid world scale.");
        return scale;
    }
}
