#!/usr/bin/env dotnet
#:include ../client/RaidContainerCloneScale.cs
using System;
using System.IO;
using SptGeneration.Client;

static void Near(float expected, float actual)
{
    if (Math.Abs(expected - actual) > 0.000001f)
        throw new Exception($"Expected {expected}, got {actual}.");
}
static void Reject(float native, float multiplier)
{
    try { RaidContainerCloneScale.Axis(native, multiplier); }
    catch (InvalidDataException) { return; }
    throw new Exception("Invalid scale was accepted.");
}

// Actual Customs sport duffel donor and saved placement multiplier.
const float saved = 0.49568650126457214f;
Near(1.1544536f, RaidContainerCloneScale.Axis(2.3289995193481445f, saved));
Near(1.1544537f, RaidContainerCloneScale.Axis(2.3289997577667236f, saved));
Near(1.1544536f, RaidContainerCloneScale.Axis(2.3289995193481445f, saved));
// Actual Customs supply crate and barrel are unit scale; legacy XYZ factors
// are still independently applied and native negative axes stay mirrored.
Near(1f, RaidContainerCloneScale.Axis(1f, 1f));
Near(-2.5f, RaidContainerCloneScale.Axis(-2f, 1.25f));
Near(.25f, RaidContainerCloneScale.Axis(1f, .25f));
Near(3f, RaidContainerCloneScale.Axis(1f, 3f));
Reject(1f, .24f);
Reject(1f, 3.01f);
Reject(1f, float.NaN);
Reject(0f, 1f);
Reject(float.PositiveInfinity, 1f);
Console.WriteLine("PASS: Customs duffel, unit-scale props, mirrored axes and clone-scale validation.");
