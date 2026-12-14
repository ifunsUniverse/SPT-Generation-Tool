using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using Stopwatch = System.Diagnostics.Stopwatch;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        [Serializable] sealed class HotspotSample { public string mode; public int excluded, frameCount, distinctPixels; public float medianMs, p90Ms, draws, triangles; }
        [Serializable] sealed class HotspotReport { public string map; public HotspotSample[] samples; }
        IEnumerator TestHotspot(Vector3 position, Vector3 euler, string sceneIndex)
        {
            benchmarkInProgress = true; benchmarkRunning = true; offscreenTiming = true; performanceReport = "";
            var positionBefore = view.transform.position; var rotationBefore = view.transform.rotation;
            var viewBefore = view.enabled; var gizmoBefore = gizmoCamera.enabled; var targetBefore = view.targetTexture;
            var globalBefore = RenderTexture.active; var detailBefore = detailDistance; var autoBefore = automaticDetail;
            var fpsBefore = Application.targetFrameRate; var syncBefore = QualitySettings.vSyncCount;
            var target = new RenderTexture(960, 640, 24, RenderTextureFormat.ARGB32);
            var pixel = new Texture2D(3, 1, TextureFormat.RGBA32, false);
            var changed = new List<MeshRenderer>();
            try
            {
                var scene = nativeByRenderer.Where(pair => pair.Key != null && pair.Value.sceneIndex.ToString() == sceneIndex && pair.Key.enabled && !pair.Key.forceRenderingOff)
                    .Select(pair => pair.Key).ToArray();
                var stacks = scene.Where(r => r.name.IndexOf("power_smoke_tube", StringComparison.OrdinalIgnoreCase) >= 0
                    || (nativeByRenderer.TryGetValue(r, out var entry) && (entry.info?.name ?? "").IndexOf("power_smoke_tube", StringComparison.OrdinalIgnoreCase) >= 0)).ToArray();
                var samples = new List<HotspotSample>();
                view.transform.SetPositionAndRotation(position, Quaternion.Euler(euler));
                view.enabled = gizmoCamera.enabled = false;
                view.targetTexture = target;
                QualitySettings.vSyncCount = 0; Application.targetFrameRate = -1;
                var clock = new Stopwatch();
                foreach (var mode in new[] { "full", "no-stacks", "no-plant", "full-repeat", "detail-150" })
                {
                    foreach (var renderer in changed) renderer.forceRenderingOff = false;
                    changed.Clear();
                    automaticDetail = false; detailDistance = mode == "detail-150" ? 150 : 0; ApplyDetailDistance();
                    changed.AddRange(mode == "no-stacks" ? stacks : mode == "no-plant" ? scene : Array.Empty<MeshRenderer>());
                    foreach (var renderer in changed) renderer.forceRenderingOff = true;
                    var elapsed = new List<float>(); var colors = new HashSet<Color32>(); double draws = 0, tris = 0; int counters = 0;
                    for (int i = 0; i < 42; i++)
                    {
                        clock.Restart();
                        view.Render(); RenderTexture.active = target;
                        pixel.ReadPixels(new Rect(478, 320, 3, 1), 0, 0, false);
                        RenderTexture.active = globalBefore;
                        clock.Stop();
                        if (i >= 10) elapsed.Add((float)clock.Elapsed.TotalMilliseconds);
                        if (i == 41)
                        {
                            RenderTexture.active = target;
                            foreach (var y in new[] { 125, 280, 420 }) foreach (var x in new[] { 120, 480, 800 })
                            { pixel.ReadPixels(new Rect(x, y, 3, 1), 0, 0, false); colors.Add((Color32)pixel.GetPixel(1, 0)); }
                            RenderTexture.active = globalBefore;
                        }
                        yield return null;
                        var calls = Last(drawCallsRecorder);
                        if (i >= 10 && calls >= 0) { draws += calls; tris += Last(trianglesRecorder); counters++; }
                    }
                    elapsed.Sort();
                    samples.Add(new HotspotSample { mode = mode, excluded = changed.Count, frameCount = elapsed.Count, distinctPixels = colors.Count,
                        medianMs = elapsed[elapsed.Count / 2], p90Ms = elapsed[(int)(elapsed.Count * .9f)], draws = counters > 0 ? (float)(draws / counters) : -1,
                        triangles = counters > 0 ? (float)(tris / counters) : -1 });
                }
                performanceReport = JsonUtility.ToJson(new HotspotReport { map = currentMapId, samples = samples.ToArray() });
            }
            finally
            {
                foreach (var renderer in changed) if (renderer != null) renderer.forceRenderingOff = false;
                RenderTexture.active = globalBefore; view.targetTexture = targetBefore; target.Release(); Destroy(target); Destroy(pixel);
                view.transform.SetPositionAndRotation(positionBefore, rotationBefore);
                view.enabled = viewBefore; gizmoCamera.enabled = gizmoBefore;
                automaticDetail = autoBefore; detailDistance = detailBefore; ResetViewportSamples(); ApplyDetailDistance();
                QualitySettings.vSyncCount = syncBefore; Application.targetFrameRate = fpsBefore;
                benchmarkInProgress = benchmarkRunning = offscreenTiming = false;
            }
        }
    }
}
