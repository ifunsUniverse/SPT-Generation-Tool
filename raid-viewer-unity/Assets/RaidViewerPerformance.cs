using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using Unity.Profiling;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    [Serializable] public class PerformanceReport
    {
        public string map, renderMode, graphicsDevice, graphicsApi;
        public bool offscreen;
        public int distinctPixels;
        public int frames, environmentRenderers, visibleRenderers, qualityPreset, screenWidth, screenHeight, picks, pickHits;
        public float averageFps, onePercentLowFps, medianFrameMs, p99FrameMs, maxFrameMs, frameStdDevMs, spikesOver33Ms;
        public float cpuFrameMs, cpuMainThreadMs, cpuRenderThreadMs, gpuFrameMs, updateScriptMs, guiScriptMs, gcAllocKBPerFrame;
        public float drawCalls, batches, setPassCalls, trianglesMillions;
        public float idleFps, orbitFps, spinFps, systemUsedMB, gfxUsedMB, pickAverageMs, pickMaxMs;
        public string pickSignature;
        public float detailDistance, minimumDetailDistance, maximumDetailDistance;
        public bool autoDetail;
    }

    public sealed partial class RaidViewer
    {
        readonly Stopwatch scriptWatch = new Stopwatch(), guiWatch = new Stopwatch();
        double updateMs, guiMs;
        ProfilerRecorder drawCallsRecorder, batchesRecorder, setPassRecorder, trianglesRecorder, gcAllocRecorder, systemMemoryRecorder, gfxMemoryRecorder;
        readonly FrameTiming[] frameTimings = new FrameTiming[1];
        // Rolling overlay values, smoothed and refreshed four times a second.
        float overlayFps, overlayCpuMs, overlayMainMs, overlayRenderMs, overlayGpuMs, overlayScriptMs;
        long overlayDrawCalls, overlayBatches, overlayTriangles;
        int overlayFrames; double overlayFrameMsTotal, overlayCpuTotal, overlayMainTotal, overlayRenderTotal, overlayGpuTotal, overlayScriptTotal;
        int overlayGpuSamples; float overlayNextRefresh; string overlayText = "";
        int visibleScanIndex, visibleScanCount, visibleRenderers;
        float gpuPercent = -1, vramUsedMB = -1, vramTotalMB = -1;
        Vector3 benchmarkSpawn; float benchmarkYaw;
        bool benchmarkRunning; string performanceReport = "";
        string renderMode = "optimized";
        bool frameTimingAvailable;

        static ProfilerRecorder Recorder(ProfilerCategory category, string name)
        {
            try { return ProfilerRecorder.StartNew(category, name); } catch { return default; }
        }

        void InitializePerformance()
        {
            drawCallsRecorder = Recorder(ProfilerCategory.Render, "Draw Calls Count");
            batchesRecorder = Recorder(ProfilerCategory.Render, "Batches Count");
            setPassRecorder = Recorder(ProfilerCategory.Render, "SetPass Calls Count");
            trianglesRecorder = Recorder(ProfilerCategory.Render, "Triangles Count");
            gcAllocRecorder = Recorder(ProfilerCategory.Memory, "GC Allocated In Frame");
            systemMemoryRecorder = Recorder(ProfilerCategory.Memory, "System Used Memory");
            gfxMemoryRecorder = Recorder(ProfilerCategory.Memory, "Gfx Used Memory");
            renderMode = PlayerPrefs.GetString(RenderPrefKey("raid.render.mode"), "optimized") == "compatibility" ? "compatibility" : "optimized";
            var userDistance = PlayerPrefs.GetFloat(RenderPrefKey("raid.render.detailDistance"), -1f);
            automaticDetail = userDistance < 0;
            detailDistance = automaticDetail ? StartingDetail(qualityPreset) : userDistance;
            ApplyDetailDistance();
            fpsPreference = PlayerPrefs.GetInt(RenderPrefKey("raid.render.fps"), 0);
            if (Array.IndexOf(frameRateChoices, fpsPreference) < 0) fpsPreference = 0;
            ApplyFrameRatePreference();
        }

        static long Last(ProfilerRecorder recorder) => recorder.Valid ? recorder.LastValue : -1;

        void UpdatePerformance()
        {
            UpdateAutoDetail();
            if (!benchmarkRunning && ((!showPerformance && !capturingView) || state != "loaded")) { updateMs = guiMs = 0; return; }
            FrameTimingManager.CaptureFrameTimings();
            var timing = FrameTimingManager.GetLatestTimings(1, frameTimings) > 0 ? frameTimings[0] : default;
            frameTimingAvailable |= timing.cpuFrameTime > 0;
            var frameMs = Time.unscaledDeltaTime * 1000f;
            var scriptMs = updateMs + guiMs;
            if (benchmarkRunning && !offscreenTiming) RecordBenchmarkFrame(frameMs, timing, scriptMs);
            updateMs = 0; guiMs = 0;
            if ((!showPerformance && !capturingView) || state != "loaded") return;
            ScanVisibleRenderers(4000);
            overlayFrames++; overlayFrameMsTotal += frameMs; overlayScriptTotal += scriptMs;
            if (timing.cpuFrameTime > 0) { overlayCpuTotal += timing.cpuFrameTime; overlayMainTotal += timing.cpuMainThreadFrameTime; overlayRenderTotal += timing.cpuRenderThreadFrameTime; }
            if (timing.gpuFrameTime > 0) { overlayGpuTotal += timing.gpuFrameTime; overlayGpuSamples++; }
            if (Time.realtimeSinceStartup < overlayNextRefresh || overlayFrames == 0) return;
            overlayNextRefresh = Time.realtimeSinceStartup + .25f;
            overlayFps = (float)(1000.0 * overlayFrames / Math.Max(.001, overlayFrameMsTotal));
            overlayCpuMs = (float)(overlayCpuTotal / overlayFrames); overlayMainMs = (float)(overlayMainTotal / overlayFrames);
            overlayRenderMs = (float)(overlayRenderTotal / overlayFrames); overlayScriptMs = (float)(overlayScriptTotal / overlayFrames);
            overlayGpuMs = overlayGpuSamples > 0 ? (float)(overlayGpuTotal / overlayGpuSamples) : -1;
            overlayDrawCalls = Last(drawCallsRecorder); overlayBatches = Last(batchesRecorder); overlayTriangles = Last(trianglesRecorder);
            overlayFrames = 0; overlayFrameMsTotal = overlayCpuTotal = overlayMainTotal = overlayRenderTotal = overlayGpuTotal = overlayScriptTotal = 0; overlayGpuSamples = 0;
            overlayText = BuildOverlayText();
        }

        // Visibility is counted a slice at a time so a 170,000-renderer map never causes a counting spike.
        void ScanVisibleRenderers(int slice)
        {
            var total = environmentRenderers.Count;
            if (total == 0) { visibleRenderers = 0; return; }
            var end = Math.Min(total, visibleScanIndex + slice);
            for (var i = visibleScanIndex; i < end; i++) { var renderer = environmentRenderers[i]; if (renderer != null && renderer.isVisible) visibleScanCount++; }
            visibleScanIndex = end;
            if (visibleScanIndex >= total) { visibleRenderers = visibleScanCount; visibleScanIndex = 0; visibleScanCount = 0; }
        }

        static string Ms(float value) => value > 0 ? value.ToString("0.0", CultureInfo.InvariantCulture) + " ms" : "n/a";
        static string Count(long value) => value < 0 ? "n/a" : value >= 1000000 ? (value / 1000000f).ToString("0.0") + "M" : value >= 1000 ? (value / 1000f).ToString("0.0") + "k" : value.ToString();

        string BuildOverlayText()
        {
            var builder = new StringBuilder(512);
            builder.Append(overlayFps.ToString("0")).Append(" FPS   CPU ").Append(Ms(overlayCpuMs)).Append(" (main ").Append(Ms(overlayMainMs)).Append(", render ").Append(Ms(overlayRenderMs))
                .Append(", scripts ").Append(Ms(overlayScriptMs)).Append(")   GPU ").Append(Ms(overlayGpuMs));
            builder.Append("\nGPU use ").Append(gpuPercent >= 0 ? gpuPercent.ToString("0") + "%" : "n/a")
                .Append("   VRAM ").Append(vramUsedMB >= 0 ? (vramUsedMB / 1024f).ToString("0.0") + " / " + (vramTotalMB / 1024f).ToString("0.0") + " GB (system)" : "n/a")
                .Append("   RAM viewer ").Append(viewerMemoryMB > 0 ? (viewerMemoryMB / 1024f).ToString("0.0") + " GB" : "n/a")
                .Append(", free ").Append(availableMemoryGB > 0 ? availableMemoryGB.ToString("0.0") + " GB" : "n/a");
            builder.Append("\nDraw calls ").Append(Count(overlayDrawCalls)).Append("   Batches ").Append(Count(overlayBatches)).Append("   Triangles ").Append(Count(overlayTriangles))
                .Append("   Visible ").Append(Count(visibleRenderers)).Append(" / ").Append(Count(environmentRenderers.Count)).Append(" objects   Mode ").Append(RenderModeLabel()).Append(detailDistance > 0 ? ", details " + detailDistance.ToString("0") + " m" : "");
            return builder.ToString();
        }

        bool capturingView;
        void StartViewCapture()
        {
            if (!capturingView && !benchmarkInProgress && state == "loaded") StartCoroutine(CaptureView());
        }
        IEnumerator CaptureView()
        {
            capturingView = true;
            var capturedMap = currentMapId;
            var origin = view.transform.position;
            var direction = view.transform.rotation;
            uiNotice = "Measuring this view. Hold still for one second.";
            uiNoticeUntil = Time.realtimeSinceStartup + 1.1f;
            yield return new WaitForSecondsRealtime(1f);
            capturingView = false;
            if (state != "loaded" || currentMapId != capturedMap || benchmarkInProgress) yield break;
            if ((view.transform.position - origin).sqrMagnitude > 1f || Quaternion.Angle(direction, view.transform.rotation) > 3f)
            {
                uiNotice = "View moved during capture. Hold still and press F8 again.";
                uiNoticeUntil = Time.realtimeSinceStartup + 4f;
                yield break;
            }
            var hit = PickNativeRenderer(new Ray(view.transform.position, view.transform.forward), out _);
            NativeObjectRuntime centered = null;
            if (hit != null) nativeByRenderer.TryGetValue(hit, out centered);
            var report = "Raid Editor view: " + capturedMap + " | " + Screen.width + "x" + Screen.height
                + " | preset " + new[] { "Performance", "Balanced", "High" }[qualityPreset] + " | cap " + FrameRatePreferenceLabel()
                + " | VSync " + QualitySettings.vSyncCount + " | AA " + QualitySettings.antiAliasing + " | details " + DetailBudgetLabel()
                + "\nCamera XYZ " + view.transform.position.ToString("F3") + " | angles " + view.transform.rotation.eulerAngles.ToString("F2")
                + "\nCentered object (not necessarily the cause): " + (centered == null ? "none" : centered.transform.name + " | " + centered.sceneName + " | " + centered.key)
                + "\n" + BuildOverlayText();
            GUIUtility.systemCopyBuffer = report;
            uiNotice = "Performance report copied. Paste it into chat.";
            uiNoticeUntil = Time.realtimeSinceStartup + 5f;
            AddDiagnostic("Captured a local performance report.");
        }

        string RenderModeLabel() => renderMode == "compatibility" ? "Compatibility" : "Optimized (GPU instancing)";

        void DrawPerformanceOverlay()
        {
            if (string.IsNullOrEmpty(overlayText)) overlayText = "Collecting performance data…";
            var width = Mathf.Min(760, Screen.width - hierarchyWidth - inspectorWidth - 40);
            if (width < 360) width = Mathf.Min(760, Screen.width - 24);
            GUI.Box(new Rect(hierarchyWidth + 20, Screen.height - 140, width, 54), "", panelStyle);
            GUI.Label(new Rect(hierarchyWidth + 28, Screen.height - 138, width - 12, 52), overlayText, mutedStyle);
        }

        // A cap limits work; the adaptive goal is a separate tuning threshold.
        static readonly int[] frameRateChoices = { 0, 30, 45, 60, 90, 100, 120, 144, 150, -1 };
        static readonly int[] tierFrameCaps = { 45, 90, 144 }, tierAdaptiveGoals = { 42, 75, 110 };
        int fpsPreference;
        int AdaptiveFpsGoal() => tierAdaptiveGoals[qualityPreset];
        void ApplyFrameRatePreference() => Application.targetFrameRate = fpsPreference == 0 ? tierFrameCaps[qualityPreset] : fpsPreference;
        void SetFrameRatePreference(int value)
        {
            if (Array.IndexOf(frameRateChoices, value) < 0) throw new ArgumentOutOfRangeException(nameof(value));
            fpsPreference = value;
            ApplyFrameRatePreference();
            ResetViewportSamples();
            SaveViewerInt(RenderPrefKey("raid.render.fps"), value);
        }
        string FrameRatePreferenceLabel() => fpsPreference == 0 ? "Auto (" + tierFrameCaps[qualityPreset] + ")"
            : fpsPreference < 0 ? "unlimited" : fpsPreference.ToString();
        void CycleFrameRatePreference() => SetFrameRatePreference(frameRateChoices[(Array.IndexOf(frameRateChoices, fpsPreference) + 1) % frameRateChoices.Length]);

        // ---------- rendering modes ----------

        void SetRenderMode(string mode)
        {
            renderMode = mode == "compatibility" ? "compatibility" : "optimized";
            SaveViewerString(RenderPrefKey("raid.render.mode"), renderMode);
            ApplyRenderMode();
            AddDiagnostic("Rendering mode: " + RenderModeLabel() + ".");
        }

        // GPU instancing draws renderers that share a mesh and material together. Every
        // native object keeps its own GameObject, transform and selection identity.
        void ApplyRenderMode()
        {
            var instancing = renderMode != "compatibility";
            foreach (var material in materials.Values) if (material != null) material.enableInstancing = instancing;
            if (environmentMaterial != null) environmentMaterial.enableInstancing = instancing;
        }

        // Viewer-only distance limits for small props. Size classes use their own layers so
        // Unity's per-layer culling skips them; 0 disables it and every object renders.
        const int TinyLayer = 20, SmallLayer = 21, MediumLayer = 22, ProjectedDecalLayer = 23;
        bool automaticDetail;
        bool benchmarkInProgress, measuringAdaptiveBudget, offscreenTiming;
        float viewportWindowSeconds;
        int viewportWindowFrames, viewportSlowWindows, viewportFastWindows;
        float nextDetailChange;
        static readonly float[][] detailTiers = {
            new[] { 120f, 150f, 180f, 240f },
            new[] { 150f, 225f, 300f, 420f, 600f },
            new[] { 260f, 380f, 520f, 700f, 950f }
        };
        static float StartingDetail(int preset) => preset == 0 ? 180f : preset == 1 ? 300f : 700f;
        void ResetViewportSamples()
        {
            viewportWindowSeconds = 0;
            viewportWindowFrames = viewportSlowWindows = viewportFastWindows = 0;
        }
        void ResetAutoDetail()
        {
            if (!automaticDetail) return;
            detailDistance = StartingDetail(qualityPreset);
            nextDetailChange = Time.unscaledTime + 2f;
            ResetViewportSamples();
            ApplyDetailDistance();
        }
        void UpdateAutoDetail()
        {
            if (!automaticDetail || state != "loaded" || dragging || pauseOpen || settingsOpen ||
                (!cameraControl && !measuringAdaptiveBudget) || (benchmarkInProgress && !measuringAdaptiveBudget))
            {
                ResetViewportSamples();
                return;
            }
            var dt = Time.unscaledDeltaTime;
            if (dt <= 0f || dt >= 1.5f) return; // Ignore app suspension, but still adjust for sustained severe slowdown.
            viewportWindowSeconds += Mathf.Min(dt, .25f);
            viewportWindowFrames++;
            if (viewportWindowSeconds < 1.25f || viewportWindowFrames < 12) return;
            var average = 1000f * viewportWindowSeconds / viewportWindowFrames;
            viewportWindowSeconds = 0f; viewportWindowFrames = 0;
            var goal = (float)AdaptiveFpsGoal();
            if (QualitySettings.vSyncCount > 0 && Screen.currentResolution.refreshRateRatio.value > 0)
                goal = Mathf.Min(goal, .90f * (float)Screen.currentResolution.refreshRateRatio.value / QualitySettings.vSyncCount);
            else if (Application.targetFrameRate > 0) goal = Mathf.Min(goal, Application.targetFrameRate * .90f);
            var targetMs = 1000f / Mathf.Max(15f, goal);
            viewportSlowWindows = average > targetMs * 1.13f ? viewportSlowWindows + 1 : 0;
            viewportFastWindows = average < targetMs * .96f ? viewportFastWindows + 1 : 0;
            if (Time.unscaledTime < nextDetailChange) return;
            var stops = detailTiers[qualityPreset];
            var index = Array.IndexOf(stops, detailDistance);
            if (index < 0) index = Array.IndexOf(stops, StartingDetail(qualityPreset));
            var next = viewportSlowWindows >= 2 ? Math.Max(0, index - 1)
                : viewportFastWindows >= 5 ? Math.Min(stops.Length - 1, index + 1) : index;
            if (next == index) return;
            detailDistance = stops[next];
            ApplyDetailDistance();
            nextDetailChange = Time.unscaledTime + 2.5f;
            ResetViewportSamples();
        }
        string DetailBudgetLabel() => automaticDetail ? "Auto (" + detailDistance.ToString("0") + " m)"
            : detailDistance > 0 ? detailDistance.ToString("0") + " m" : "Full detail";
        void CycleDetailBudget()
        {
            if (automaticDetail) SetDetailDistance(0);
            else if (detailDistance <= 0) SetDetailDistance(600);
            else if (detailDistance > 400) SetDetailDistance(300);
            else if (detailDistance > 200) SetDetailDistance(150);
            else SetDetailDistance(-1);
        }

        float detailDistance;

        static int DetailLayer(Vector3 size)
        {
            var largest = Mathf.Max(size.x, Mathf.Max(size.y, size.z));
            return largest < .5f ? TinyLayer : largest < 2f ? SmallLayer : largest < 6f ? MediumLayer : 0;
        }

        void SetDetailDistance(float distance)
        {
            automaticDetail = distance < 0f;
            detailDistance = automaticDetail ? StartingDetail(qualityPreset) : (distance >= 25f ? Mathf.Min(distance, 2500f) : 0f);
            SaveViewerFloat(RenderPrefKey("raid.render.detailDistance"), automaticDetail ? -1f : detailDistance);
            ResetViewportSamples();
            nextDetailChange = Time.unscaledTime + 2f;
            ApplyDetailDistance();
            AddDiagnostic(detailDistance > 0 ? "Small object draw distance: " + detailDistance.ToString("0") + " m." : "Small object draw distance: unlimited.");
        }

        void ApplyDetailDistance()
        {
            if (view == null) return;
            var distances = new float[32];
            if (detailDistance > 0) { distances[TinyLayer] = detailDistance * .25f; distances[SmallLayer] = detailDistance * .5f; distances[MediumLayer] = detailDistance; }
            // Projected decals do not change selection or collision. Limit their depth-sampling pass with the same visual budget.
            if (detailDistance > 0) distances[ProjectedDecalLayer] = Mathf.Clamp(detailDistance * .42f, 60f, 400f);
            view.layerCullDistances = distances;
            view.layerCullSpherical = detailDistance > 0;
        }

        bool CulledByDistance(MeshRenderer renderer, float distance)
        {
            if (detailDistance <= 0 || view == null) return false;
            var layer = renderer.gameObject.layer;
            var limit = layer == TinyLayer ? detailDistance * .25f : layer == SmallLayer ? detailDistance * .5f : layer == MediumLayer ? detailDistance : 0f;
            return limit > 0 && Vector3.Distance(view.transform.position, renderer.bounds.center) > limit;
        }

        // ---------- benchmark ----------

        readonly List<float> benchFrameMs = new List<float>(4096);
        readonly List<float> benchPhaseFps = new List<float>();
        double benchCpu, benchMain, benchRender, benchGpu, benchUpdate, benchGui, benchGc, benchDraw, benchBatch, benchSetPass, benchTris;
        int benchTimingSamples, benchGpuSamples, benchCounterSamples;
        float benchMinDetail, benchMaxDetail;

        void RecordBenchmarkFrame(float frameMs, FrameTiming timing, double scriptMs)
        {
            benchFrameMs.Add(frameMs);
            benchMinDetail = Mathf.Min(benchMinDetail, detailDistance); benchMaxDetail = Mathf.Max(benchMaxDetail, detailDistance);
            benchUpdate += updateMs; benchGui += guiMs;
            if (timing.cpuFrameTime > 0) { benchCpu += timing.cpuFrameTime; benchMain += timing.cpuMainThreadFrameTime; benchRender += timing.cpuRenderThreadFrameTime; benchTimingSamples++; }
            if (timing.gpuFrameTime > 0) { benchGpu += timing.gpuFrameTime; benchGpuSamples++; }
            var draw = Last(drawCallsRecorder);
            if (draw >= 0) { benchDraw += draw; benchBatch += Last(batchesRecorder); benchSetPass += Last(setPassRecorder); benchTris += Last(trianglesRecorder); benchCounterSamples++; }
            var gc = Last(gcAllocRecorder); if (gc >= 0) benchGc += gc;
        }

        Bounds ContentBounds()
        {
            var points = environmentRenderers.Where(renderer => renderer != null && renderer.bounds.size.magnitude < 500f).Select(renderer => renderer.bounds.center).ToList();
            if (points.Count == 0) return new Bounds(benchmarkSpawn, Vector3.one * 100);
            // Median-based extents ignore distant outliers that would otherwise inflate the path.
            float Percentile(IEnumerable<float> values, float p) { var sorted = values.OrderBy(v => v).ToArray(); return sorted[Mathf.Clamp((int)(p * (sorted.Length - 1)), 0, sorted.Length - 1)]; }
            var min = new Vector3(Percentile(points.Select(p => p.x), .05f), Percentile(points.Select(p => p.y), .05f), Percentile(points.Select(p => p.z), .05f));
            var max = new Vector3(Percentile(points.Select(p => p.x), .95f), Percentile(points.Select(p => p.y), .95f), Percentile(points.Select(p => p.z), .95f));
            var bounds = new Bounds(); bounds.SetMinMax(min, max); return bounds;
        }

        IEnumerator RunBenchmark(string label, int quality, string detailTest = "")
        {
            benchmarkInProgress = true; benchmarkRunning = false; performanceReport = "";
            var offscreen = detailTest != null && detailTest.StartsWith("offscreen/", StringComparison.Ordinal);
            if (offscreen) detailTest = detailTest.Substring("offscreen/".Length);
            offscreenTiming = offscreen;
            var priorTarget = view.targetTexture;
            var priorView = view.enabled; var priorGizmo = gizmoCamera.enabled;
            RenderTexture target = null; Texture2D pixel = null;
            var seenPixels = new HashSet<Color32>();
            var renderWatch = new Stopwatch();
            if (offscreen)
            {
                target = new RenderTexture(960, 640, 24, RenderTextureFormat.ARGB32) { name = "Fixed flythrough benchmark" };
                target.Create();
                pixel = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                view.targetTexture = target; view.enabled = false; gizmoCamera.enabled = false;
            }
            void MeasureRender(bool record)
            {
                renderWatch.Restart();
                var active = RenderTexture.active;
                try
                {
                    view.Render();
                    RenderTexture.active = target;
                    // Read one pixel synchronously to include completed GPU work rather than only CPU submission.
                    pixel.ReadPixels(new Rect(480, 320, 1, 1), 0, 0, false);
                }
                finally { RenderTexture.active = active; }
                renderWatch.Stop();
                if (!record) return;
                seenPixels.Add(pixel.GetPixel(0, 0));
                RecordBenchmarkFrame((float)renderWatch.Elapsed.TotalMilliseconds, default, 0);
            }

            var priorAuto = automaticDetail; var priorDetail = detailDistance;
            var priorQuality = qualityPreset; var priorVsync = QualitySettings.vSyncCount; var priorFps = Application.targetFrameRate;
            var priorPosition = view.transform.position; var priorRotation = view.transform.rotation;
            var priorOverlay = showPerformance;
            var priorDistance = view.farClipPlane;
            var priorAA = QualitySettings.antiAliasing;
            ApplyQuality(quality, useSavedOverrides: false); QualitySettings.vSyncCount = 0; Application.targetFrameRate = -1;
            if (detailTest == "full") { automaticDetail = false; detailDistance = 0; }
            else if (detailTest == "tier") { automaticDetail = false; detailDistance = StartingDetail(quality); }
            else if (detailTest == "adaptive") { automaticDetail = true; detailDistance = StartingDetail(quality); measuringAdaptiveBudget = true; }
            ResetViewportSamples();
            ApplyDetailDistance();
            showPerformance = false;
            var content = ContentBounds();
            var orbitCenter = new Vector3(content.center.x, benchmarkSpawn.y, content.center.z);
            var radius = Mathf.Clamp(.35f * Mathf.Min(content.size.x, content.size.z), 25f, 250f);
            // Warm up shaders and caches so the first measured frames are not compilation spikes.
            var warmup = offscreen ? 45 : 90;
            for (var i = 0; i < warmup; i++) { PoseOrbit(orbitCenter, radius, i / (float)warmup); if (offscreen) MeasureRender(false); yield return null; }
            benchFrameMs.Clear(); benchPhaseFps.Clear();
            benchMinDetail = benchMaxDetail = detailDistance;
            ResetViewportSamples();
            benchCpu = benchMain = benchRender = benchGpu = benchUpdate = benchGui = benchGc = benchDraw = benchBatch = benchSetPass = benchTris = 0;
            benchTimingSamples = benchGpuSamples = benchCounterSamples = 0;
            int idleFrames = offscreen ? 100 : 300, orbitFrames = offscreen ? 360 : 1200, spinFrames = offscreen ? 180 : 600;
            benchmarkRunning = true;
            for (var i = 0; i < idleFrames; i++) { PoseSpawn(0); if (offscreen) MeasureRender(true); yield return null; }
            benchPhaseFps.Add(PhaseFps(0, idleFrames));
            for (var i = 0; i < orbitFrames; i++) { PoseOrbit(orbitCenter, radius, i / (float)orbitFrames); if (offscreen) MeasureRender(true); yield return null; }
            benchPhaseFps.Add(PhaseFps(idleFrames, orbitFrames));
            for (var i = 0; i < spinFrames; i++) { PoseSpawn(360f * i / spinFrames); if (offscreen) MeasureRender(true); yield return null; }
            benchPhaseFps.Add(PhaseFps(idleFrames + orbitFrames, spinFrames));
            benchmarkRunning = false;
            if (offscreen)
            {
                view.targetTexture = priorTarget; view.enabled = priorView; gizmoCamera.enabled = priorGizmo;
                target.Release(); Destroy(target); Destroy(pixel); offscreenTiming = false;
            }
            // Visible renderers at the spawn view, counted after the frame that rendered it.
            PoseSpawn(0); yield return null; yield return null;
            visibleScanIndex = visibleScanCount = 0; ScanVisibleRenderers(int.MaxValue);
            var report = BuildReport(label);
            if (offscreen) { report.offscreen = true; report.screenWidth = 960; report.screenHeight = 640; report.distinctPixels = seenPixels.Count; }
            MeasurePicking(report);
            performanceReport = JsonUtility.ToJson(report);
            AddDiagnostic("Benchmark " + label + ": " + report.averageFps.ToString("0") + " FPS average, " + report.onePercentLowFps.ToString("0") + " FPS 1% low.");
            ApplyQuality(priorQuality); QualitySettings.vSyncCount = priorVsync; Application.targetFrameRate = priorFps;
            view.farClipPlane = priorDistance; QualitySettings.antiAliasing = priorAA;
            view.transform.SetPositionAndRotation(priorPosition, priorRotation);
            showPerformance = priorOverlay;
            automaticDetail = priorAuto; detailDistance = priorDetail; measuringAdaptiveBudget = false; benchmarkInProgress = false;
            ResetViewportSamples(); ApplyDetailDistance();
        }

        void PoseSpawn(float yawOffset) => view.transform.SetPositionAndRotation(benchmarkSpawn, Quaternion.Euler(5f, benchmarkYaw + yawOffset, 0));

        void PoseOrbit(Vector3 center, float radius, float t)
        {
            var angle = t * Mathf.PI * 2f;
            var position = center + new Vector3(Mathf.Cos(angle) * radius, 20f, Mathf.Sin(angle) * radius);
            view.transform.SetPositionAndRotation(position, Quaternion.LookRotation((center - position).normalized, Vector3.up));
        }

        float PhaseFps(int start, int count)
        {
            var total = 0f; for (var i = start; i < start + count && i < benchFrameMs.Count; i++) total += benchFrameMs[i];
            return total > 0 ? 1000f * count / total : 0;
        }

        PerformanceReport BuildReport(string label)
        {
            var frames = benchFrameMs.ToArray();
            var sorted = frames.OrderBy(v => v).ToArray();
            var mean = frames.Average();
            var slowest = sorted.Skip((int)(sorted.Length * .99f)).ToArray();
            var report = new PerformanceReport
            {
                map = string.IsNullOrEmpty(label) ? currentMapId : label, renderMode = renderMode, detailDistance = detailDistance, autoDetail = automaticDetail, minimumDetailDistance = benchMinDetail, maximumDetailDistance = benchMaxDetail,
                graphicsDevice = SystemInfo.graphicsDeviceName, graphicsApi = SystemInfo.graphicsDeviceType.ToString(),
                frames = frames.Length, environmentRenderers = environmentRenderers.Count, visibleRenderers = visibleRenderers,
                qualityPreset = qualityPreset, screenWidth = Screen.width, screenHeight = Screen.height,
                averageFps = 1000f / mean, onePercentLowFps = slowest.Length > 0 ? 1000f / slowest.Average() : 0,
                medianFrameMs = sorted[sorted.Length / 2], p99FrameMs = sorted[(int)((sorted.Length - 1) * .99f)], maxFrameMs = sorted[sorted.Length - 1],
                frameStdDevMs = Mathf.Sqrt(frames.Select(v => (v - mean) * (v - mean)).Average()), spikesOver33Ms = frames.Count(v => v > 33.3f),
                cpuFrameMs = benchTimingSamples > 0 ? (float)(benchCpu / benchTimingSamples) : -1,
                cpuMainThreadMs = benchTimingSamples > 0 ? (float)(benchMain / benchTimingSamples) : -1,
                cpuRenderThreadMs = benchTimingSamples > 0 ? (float)(benchRender / benchTimingSamples) : -1,
                gpuFrameMs = benchGpuSamples > 0 ? (float)(benchGpu / benchGpuSamples) : -1,
                updateScriptMs = (float)(benchUpdate / frames.Length), guiScriptMs = (float)(benchGui / frames.Length),
                gcAllocKBPerFrame = (float)(benchGc / frames.Length / 1024.0),
                drawCalls = benchCounterSamples > 0 ? (float)(benchDraw / benchCounterSamples) : -1,
                batches = benchCounterSamples > 0 ? (float)(benchBatch / benchCounterSamples) : -1,
                setPassCalls = benchCounterSamples > 0 ? (float)(benchSetPass / benchCounterSamples) : -1,
                trianglesMillions = benchCounterSamples > 0 ? (float)(benchTris / benchCounterSamples / 1e6) : -1,
                idleFps = benchPhaseFps.ElementAtOrDefault(0), orbitFps = benchPhaseFps.ElementAtOrDefault(1), spinFps = benchPhaseFps.ElementAtOrDefault(2),
                systemUsedMB = Last(systemMemoryRecorder) / 1048576f, gfxUsedMB = Last(gfxMemoryRecorder) > 0 ? Last(gfxMemoryRecorder) / 1048576f : -1
            };
            return report;
        }

        // Times native picking over a fixed screen grid and records which native identities were hit,
        // so rendering modes can be checked for identical selection results.
        void MeasurePicking(PerformanceReport report)
        {
            PoseSpawn(0);
            var keys = new StringBuilder();
            var watch = new Stopwatch(); double total = 0, worst = 0; var hits = 0; var count = 0;
            for (var y = 1; y <= 6; y++)
                for (var x = 1; x <= 10; x++)
                {
                    var ray = view.ScreenPointToRay(new Vector3(Screen.width * x / 11f, Screen.height * y / 7f, 0));
                    watch.Restart();
                    var renderer = PickNativeRenderer(ray, out _);
                    var elapsed = watch.Elapsed.TotalMilliseconds;
                    total += elapsed; worst = Math.Max(worst, elapsed); count++;
                    if (renderer != null && nativeByRenderer.TryGetValue(renderer, out var source)) { hits++; keys.Append(source.key).Append(';'); }
                    else keys.Append("-;");
                }
            report.picks = count; report.pickHits = hits;
            report.pickAverageMs = (float)(total / count); report.pickMaxMs = (float)worst;
            report.pickSignature = keys.ToString();
        }

        void DisposePerformance()
        {
            foreach (var recorder in new[] { drawCallsRecorder, batchesRecorder, setPassRecorder, trianglesRecorder, gcAllocRecorder, systemMemoryRecorder, gfxMemoryRecorder })
                if (recorder.Valid) recorder.Dispose();
        }
    }
}
