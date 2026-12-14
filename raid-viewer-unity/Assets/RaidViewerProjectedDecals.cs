
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Rendering;

namespace SptGeneration.RaidViewer
{
    [Serializable] public class ProjectedDecalFile
    {
        public SceneTransform[] transforms;
        public ProjectedDecalDefinition[] decals;
        public ProjectedDecalMaterial[] materials;
    }
    [Serializable] public class ProjectedDecalDefinition
    {
        public string transform, material, name;
        public float[] uv, tint;
        public int queue;
        public float normalClip, normalFade, edgeClip, edgeFade;
    }
    [Serializable] public class ProjectedDecalMaterial
    {
        public string id, texture;
        public float[] color, textureScale, textureOffset;
        public float alpha;
    }
    public sealed partial class RaidViewer
    {
        Mesh projectedDecalCube;
        Shader projectedDecalShader;
        readonly Dictionary<string, Material> projectedDecalMaterials = new Dictionary<string, Material>();
        int projectedDecalCount;

        IEnumerator LoadProjectedDecals(SceneSummary summary, Transform root, Dictionary<string, Transform> sceneTransforms)
        {
            string folder = Path.GetDirectoryName(summary.path);
            string sidecar = Path.Combine(folder, $"scene-{summary.index}-projected-decals-v1.json");
            if (!File.Exists(sidecar)) yield break;
            if (projectedDecalShader == null) projectedDecalShader = Resources.Load<Shader>("RaidProjectedDecal");
            if (projectedDecalShader == null || !projectedDecalShader.isSupported) yield break;
            var load = Task.Run(() => JsonUtility.FromJson<ProjectedDecalFile>(File.ReadAllText(sidecar)));
            while (!load.IsCompleted) yield return null;
            if (load.IsFaulted)
            {
                AddDiagnostic("Projected decals skipped: " + load.Exception.GetBaseException().Message);
                yield break;
            }
            var data = load.Result;
            if (data?.decals == null || data.decals.Length == 0 || data.transforms == null || data.materials == null) yield break;
            if (projectedDecalCube == null)
            {
                var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
                projectedDecalCube = cube.GetComponent<MeshFilter>().sharedMesh;
                cube.SetActive(false);
                Destroy(cube);
            }
            var transforms = new Dictionary<string, Transform>(sceneTransforms);
            var additions = new List<SceneTransform>();
            foreach (var entry in data.transforms)
            {
                if (transforms.ContainsKey(entry.id)) continue;
                transforms[entry.id] = new GameObject("Native decal transform " + entry.id).transform;
                additions.Add(entry);
                if (additions.Count % 200 == 0) yield return null;
            }
            for (int index = 0; index < additions.Count; index++)
            {
                var entry = additions[index];
                var child = transforms[entry.id];
                child.SetParent(transforms.TryGetValue(entry.parent, out var parent) ? parent : root, false);
                child.localPosition = V(entry.position, Vector3.zero);
                child.localRotation = Q(entry.rotation);
                child.localScale = V(entry.scale, Vector3.one);
                if (index % 200 == 0) yield return null;
            }
            var materials = new Dictionary<string, ProjectedDecalMaterial>();
            foreach (var material in data.materials)
                if (!string.IsNullOrEmpty(material.id)) materials[material.id] = material;
            var properties = new MaterialPropertyBlock();
            int count = 0;
            foreach (var entry in data.decals)
            {
                if (!transforms.TryGetValue(entry.transform, out var parent) ||
                    !materials.TryGetValue(entry.material, out var definition) ||
                    string.IsNullOrEmpty(definition.texture) || entry.uv?.Length != 4 ||
                    Mathf.Abs(parent.localToWorldMatrix.determinant) < .0000001f) continue;
                if (!textures.TryGetValue(definition.texture, out var texture))
                {
                    try
                    {
                        var loaded = new Texture2D(2, 2, TextureFormat.RGBA32, true);
                        if (!loaded.LoadImage(File.ReadAllBytes(Path.Combine(folder, "textures", definition.texture)), true)) { Destroy(loaded); continue; }
                        loaded.wrapMode = TextureWrapMode.Clamp;
                        texture = loaded;
                        textures[definition.texture] = texture;
                    }
                    catch (Exception) { continue; }
                }
                var key = definition.id + ":" + entry.queue;
                if (!projectedDecalMaterials.TryGetValue(key, out var material))
                {
                    material = new Material(projectedDecalShader) { mainTexture = texture, renderQueue = 2980 + Mathf.Clamp(entry.queue, -8, 8) };
                    if (definition.textureScale?.Length == 2) material.mainTextureScale = new Vector2(definition.textureScale[0], definition.textureScale[1]);
                    if (definition.textureOffset?.Length == 2) material.mainTextureOffset = new Vector2(definition.textureOffset[0], definition.textureOffset[1]);
                    projectedDecalMaterials[key] = material;
                }
                var renderObject = new GameObject(entry.name ?? "Native projected decal");
                renderObject.transform.SetParent(parent, false);
                renderObject.AddComponent<MeshFilter>().sharedMesh = projectedDecalCube;
                var renderer = renderObject.AddComponent<MeshRenderer>();
                renderer.sharedMaterial = material;
                renderer.shadowCastingMode = ShadowCastingMode.Off;
                renderer.receiveShadows = false;
                renderer.lightProbeUsage = LightProbeUsage.Off;
                renderer.reflectionProbeUsage = ReflectionProbeUsage.Off;
                var tint = entry.tint?.Length == 4 ? new Vector4(entry.tint[0],entry.tint[1],entry.tint[2],entry.tint[3]) : Vector4.one;
                var color = definition.color?.Length == 3 ? new Vector4(definition.color[0],definition.color[1],definition.color[2],definition.alpha) : new Vector4(1, 1, 1, definition.alpha);
                properties.Clear();
                properties.SetVector("_AtlasRect", new Vector4(entry.uv[0], entry.uv[1], entry.uv[2], entry.uv[3]));
                properties.SetVector("_DecalTint", Vector4.Scale(tint, color));
                properties.SetVector("_DecalFade", new Vector4(entry.normalClip, entry.normalFade, entry.edgeClip, entry.edgeFade));
                renderer.SetPropertyBlock(properties);
                renderer.enabled = qualityPreset != 0;
                decorativeRenderers.Add(renderer);
                renderObject.layer = ProjectedDecalLayer;
                count++;
                if (count % 80 == 0) yield return null;
            }
            projectedDecalCount += count;
            if (count > 0)
            {
                ApplyProjectedDecalDepth();
                Debug.Log("RaidEditor loaded " + count + " native projected decals in " + summary.name);
            }
        }

        void ApplyProjectedDecalDepth()
        {
            if (view == null) return;
            if (qualityPreset != 0 && projectedDecalCount > 0) view.depthTextureMode |= DepthTextureMode.Depth;
            else view.depthTextureMode &= ~DepthTextureMode.Depth;
        }

        void ClearProjectedDecals()
        {
            foreach (var material in projectedDecalMaterials.Values) Destroy(material);
            projectedDecalMaterials.Clear();
            projectedDecalCount = 0;
            ApplyProjectedDecalDepth();
        }
    }
}

