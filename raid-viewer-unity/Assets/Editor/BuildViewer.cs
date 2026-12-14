using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine.SceneManagement;
using UnityEngine.Rendering;
using System.IO;

public static class BuildViewer
{
    public static void Build()
    {
        Directory.CreateDirectory("Assets/Resources");
        var materialPath = "Assets/Resources/RaidEnvironment.mat";
        if (AssetDatabase.LoadAssetAtPath<UnityEngine.Material>(materialPath) == null)
        {
            var material = new UnityEngine.Material(UnityEngine.Shader.Find("Standard"));
            AssetDatabase.CreateAsset(material, materialPath);
            AssetDatabase.SaveAssets();
        }
        // Keeps the Standard shader's GPU instancing variants in the player; the viewer's
        // rendering mode decides at runtime whether materials actually use them.
        var environmentAsset = AssetDatabase.LoadAssetAtPath<UnityEngine.Material>(materialPath);
        if (!environmentAsset.enableInstancing) { environmentAsset.enableInstancing = true; EditorUtility.SetDirty(environmentAsset); AssetDatabase.SaveAssets(); }
        var zonePath = "Assets/Resources/RaidZone.mat";
        var zoneMaterial = AssetDatabase.LoadAssetAtPath<UnityEngine.Material>(zonePath);
        if (zoneMaterial == null)
        {
            zoneMaterial = new UnityEngine.Material(UnityEngine.Shader.Find("Standard"));
            AssetDatabase.CreateAsset(zoneMaterial, zonePath);
        }
        zoneMaterial.SetFloat("_Mode", 2f);
        zoneMaterial.SetInt("_SrcBlend", (int)BlendMode.SrcAlpha);
        zoneMaterial.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
        zoneMaterial.SetInt("_ZWrite", 0);
        zoneMaterial.DisableKeyword("_ALPHATEST_ON");
        zoneMaterial.DisableKeyword("_ALPHAPREMULTIPLY_ON");
        zoneMaterial.EnableKeyword("_ALPHABLEND_ON");
        zoneMaterial.renderQueue = (int)RenderQueue.Transparent;
        zoneMaterial.color = new UnityEngine.Color(.16f, .72f, .88f, .1f);
        EditorUtility.SetDirty(zoneMaterial);
        AssetDatabase.SaveAssets();
        var terrainPath = "Assets/Resources/RaidTerrain.mat";
        if (AssetDatabase.LoadAssetAtPath<UnityEngine.Material>(terrainPath) == null)
        {
            var terrainShader = UnityEngine.Shader.Find("Nature/Terrain/Standard");
            if (terrainShader == null) throw new System.Exception("Built-in terrain shader is unavailable");
            AssetDatabase.CreateAsset(new UnityEngine.Material(terrainShader), terrainPath);
            AssetDatabase.SaveAssets();
        }
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var viewer = new UnityEngine.GameObject("Raid Viewer");
        viewer.AddComponent<SptGeneration.RaidViewer.RaidViewer>();
        var scenePath = "Assets/RaidViewer.unity";
        EditorSceneManager.SaveScene(scene, scenePath);
        PlayerSettings.companyName = "SPT Generation Tool";
        PlayerSettings.productName = "SPT Raid Viewer";
        PlayerSettings.defaultScreenWidth = 1920;
        PlayerSettings.defaultScreenHeight = 1080;
        PlayerSettings.runInBackground = true;
        // GPU frame time for the viewer performance overlay and benchmark.
        PlayerSettings.enableFrameTimingStats = true;
        // Native graphics jobs spread render submission across worker threads; turning them off
        // cost about a third of Customs' frame rate. SPTGEN_GRAPHICS_JOBS=off is for benchmarks only.
        var graphicsJobs = System.Environment.GetEnvironmentVariable("SPTGEN_GRAPHICS_JOBS");
        PlayerSettings.graphicsJobs = graphicsJobs != "off";
        if (PlayerSettings.graphicsJobs) PlayerSettings.graphicsJobMode = graphicsJobs == "legacy" ? GraphicsJobMode.Legacy : GraphicsJobMode.Native;
        var output = System.Environment.GetEnvironmentVariable("SPTGEN_VIEWER_OUTPUT");
        if (string.IsNullOrEmpty(output)) output = "Build/SPT-Raid-Viewer.exe";
        var result = BuildPipeline.BuildPlayer(new[] { scenePath }, output, BuildTarget.StandaloneWindows64, BuildOptions.None);
        if (result.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded)
            throw new System.Exception("Raid Viewer build failed: " + result.summary.result);
    }
}
