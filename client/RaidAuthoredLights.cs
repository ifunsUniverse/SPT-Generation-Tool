using System;
using System.Collections.Generic;
using System.Linq;
using EFT;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace SptGeneration.Client;

public partial class Plugin
{
    sealed class RuntimeLight
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Type { get; set; } = "";
        public string Color { get; set; } = "";
        public float[] Position { get; set; } = Array.Empty<float>();
        public float[] Rotation { get; set; } = Array.Empty<float>();
        public float Intensity { get; set; }
        public float Range { get; set; }
        public float SpotAngle { get; set; }
        public NativeReference? Reference { get; set; }
    }

    readonly List<GameObject> raidAuthoredLights = new();
    void ClearRaidLights()
    {
        foreach(var obj in raidAuthoredLights) if(obj != null)
        {
            obj.SetActive(false);
            UnityEngine.Object.Destroy(obj);
        }
        raidAuthoredLights.Clear();
    }

    int ApplyRaidLights(GameWorld world,List<RuntimeLight> entries)
    {
        if(entries.Count > 128) return 0;
        var byName = entries.Any(l=>l.Reference!=null)
            ? Resources.FindObjectsOfTypeAll<Transform>().Where(t=>t!=null && t.gameObject.scene.IsValid() && t.gameObject.scene.isLoaded)
                .ToLookup(t=>t.name,StringComparer.Ordinal)
            : null;
        bool Vec(float[] v)=>v.Length==3&&v.All(n=>!float.IsNaN(n)&&!float.IsInfinity(n)&&Math.Abs(n)<10000);
        int count=0;
        foreach(var entry in entries)
        {
            if(!Vec(entry.Position)||!Vec(entry.Rotation)||entry.Type is not ("point" or "spot")||
                !ColorUtility.TryParseHtmlString(entry.Color,out var color)||!(entry.Intensity>=0&&entry.Intensity<=20)||
                !(entry.Range>=.25f&&entry.Range<=100)||!(entry.SpotAngle>=1&&entry.SpotAngle<=179)) continue;
            Transform? parent=null;
            if(entry.Reference is { } reference)
            {
                var leaf=reference.Chain.LastOrDefault()?.Name;
                if(leaf==null || byName==null) continue;
                var matches=byName[leaf].Where(target=>MatchesChain(target,reference)).Take(2).ToArray();
                if(matches.Length!=1)
                {
                    Logger.LogWarning($"[Raid lights] Skipped {entry.Name}: fixture not found or ambiguous in {reference.SceneName}.");
                    continue;
                }
                parent=matches[0];
            }
            var scene=parent!=null?parent.gameObject.scene:world.gameObject.scene;
            if(!scene.IsValid() || !scene.isLoaded) continue;
            var obj=new GameObject("SPT Generation Light: "+entry.Name);
            raidAuthoredLights.Add(obj);
            SceneManager.MoveGameObjectToScene(obj,scene);
            if(parent!=null) obj.transform.SetParent(parent,false);
            obj.transform.localPosition=new Vector3(entry.Position[0],entry.Position[1],entry.Position[2]);
            obj.transform.localRotation=Quaternion.Euler(entry.Rotation[0],entry.Rotation[1],entry.Rotation[2]);
            var light=obj.AddComponent<Light>();
            light.type=entry.Type=="spot"?LightType.Spot:LightType.Point;
            light.color=color;light.intensity=entry.Intensity;light.range=entry.Range;light.spotAngle=entry.SpotAngle;
            light.shadows=LightShadows.None;
            count++;
        }
        Logger.LogInfo($"[Raid lights] Applied {count}/{entries.Count} authored sources.");
        return count;
    }
}
