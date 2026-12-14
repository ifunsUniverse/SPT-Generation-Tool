using System;
using System.Linq;
using Comfort.Common;
using EFT;
using EFT.CameraControl;
using UnityEngine;

namespace SptGeneration.Client;

public partial class Plugin
{
    GameObject? raidGizmoRoot;
    GameObject? raidLootPreview;
    Material? raidGizmoMaterial;
    string raidPreviewSource = "";
    bool gizmoDragging;
    float gizmoLastMouseY;

    // The anchor is authored; gravity only resolves its preview/spawn position.
    // Resolve on edits, never every frame. That keeps stacked shelf hits stable.
    void ResolveRaidSurface(RaidPoint point)
    {
        point.SurfaceX = point.SurfaceY = point.SurfaceZ = null;
        if (point.Kind != "loot" || !point.UseGravity) return;
        var origin = point.Position + Vector3.up * .04f;
        var hits = Physics.RaycastAll(origin, Vector3.down, 3.04f, ~0, QueryTriggerInteraction.Ignore);
        var nearest = hits.Where(hit => hit.collider != null && hit.collider.gameObject.layer != 2 &&
            hit.normal.y >= .55f && hit.point.y <= point.Y + .045f && hit.point.y >= point.Y - 3f)
            .OrderBy(hit => hit.distance).FirstOrDefault();
        if (nearest.collider == null) return;
        point.SurfaceX = nearest.point.x; point.SurfaceY = nearest.point.y; point.SurfaceZ = nearest.point.z;
    }

    Vector3? LootPreviewPosition(RaidPoint point)
    {
        if (point.Kind != "loot") return point.Position;
        if (!point.UseGravity) return point.Position;
        return point.SurfaceY.HasValue ? new Vector3(point.SurfaceX!.Value, point.SurfaceY.Value, point.SurfaceZ!.Value) : null;
    }

    void RefreshRaidGizmo()
    {
        if (!raidEditor || selectedPoint == null) { if (raidGizmoRoot != null) raidGizmoRoot.SetActive(false); if (raidLootPreview != null) raidLootPreview.SetActive(false); return; }
        if (raidGizmoRoot == null)
        {
            var shader = Shader.Find("Sprites/Default") ?? Shader.Find("Hidden/Internal-Colored");
            if (shader == null) { Logger.LogWarning("Raid gizmo shader unavailable."); return; }
            raidGizmoMaterial = new Material(shader) { hideFlags = HideFlags.DontSave };
            raidGizmoRoot = new GameObject("SPT Generation placement gizmo") { hideFlags = HideFlags.DontSave };
            DrawAxis("X / red", new [] { Vector3.left * .36f, Vector3.right * .36f }, new Color(.93f,.31f,.27f));
            DrawAxis("Y / green", new [] { Vector3.zero, Vector3.up * .78f }, new Color(.50f,.88f,.38f));
            DrawAxis("Z / blue", new [] { Vector3.back * .36f, Vector3.forward * .36f }, new Color(.32f,.68f,.95f));
            var circle = Enumerable.Range(0, 33).Select(i => new Vector3(Mathf.Cos(i * Mathf.PI * 2 / 32) * .28f, 0, Mathf.Sin(i * Mathf.PI * 2 / 32) * .28f)).ToArray();
            DrawAxis("Ground ring", circle, new Color(.84f,.81f,.55f));
            DrawAxis("Gravity drop", new [] { Vector3.zero, Vector3.zero }, new Color(.89f,.78f,.42f));
        }
        raidGizmoRoot.SetActive(true);
        raidGizmoRoot.transform.position = selectedPoint.Position;
        raidGizmoRoot.transform.rotation = Quaternion.Euler(0, selectedPoint.Yaw, 0);
        var drop = raidGizmoRoot.transform.Find("Gravity drop")?.GetComponent<LineRenderer>();
        if (drop != null)
        {
            var surface = LootPreviewPosition(selectedPoint);
            drop.enabled = selectedPoint.Kind == "loot" && selectedPoint.UseGravity && surface.HasValue;
            if (drop.enabled) drop.SetPositions(new [] { Vector3.zero, raidGizmoRoot.transform.InverseTransformPoint(surface!.Value) });
        }
        RefreshLootPreview();
    }

    void DrawAxis(string name, Vector3[] points, Color color)
    {
        if (raidGizmoRoot == null || raidGizmoMaterial == null) return;
        var child = new GameObject(name) { hideFlags = HideFlags.DontSave };
        child.transform.SetParent(raidGizmoRoot.transform, false);
        var line = child.AddComponent<LineRenderer>();
        line.material = raidGizmoMaterial; line.useWorldSpace = false; line.positionCount = points.Length;
        line.startWidth = line.endWidth = .018f; line.startColor = line.endColor = color;
        line.SetPositions(points);
    }

    void RefreshLootPreview()
    {
        var point = selectedPoint;
        if (point?.Kind != "loot") { if (raidLootPreview != null) raidLootPreview.SetActive(false); return; }
        var position = LootPreviewPosition(point);
        if (raidPreviewSource != point.SourceId)
        {
            if (raidLootPreview != null) Destroy(raidLootPreview);
            raidLootPreview = null; raidPreviewSource = point.SourceId;
            if (!string.IsNullOrWhiteSpace(point.SourceId))
            {
                try
                {
                    if (Singleton<ItemFactory>.Instantiated && Singleton<ObjectsFactory>.Instantiated)
                    {
                        var item = Singleton<ItemFactory>.Instance.CreateItem(Guid.NewGuid().ToString("N")[..24], point.SourceId, null);
                        raidLootPreview = Singleton<ObjectsFactory>.Instance.CreateLootPrefab(item, ECameraType.Default);
                        raidLootPreview.name = "SPT Generation loot preview (not a pickup)";
                        SetPreviewLayer(raidLootPreview.transform);
                    }
                }
                catch (Exception error) { Logger.LogWarning("Loot model preview unavailable for " + point.SourceId + ": " + error.Message); }
            }
        }
        if (raidLootPreview == null) return;
        raidLootPreview.SetActive(position.HasValue);
        if (position.HasValue)
        {
            raidLootPreview.transform.position = position.Value;
            raidLootPreview.transform.rotation = Quaternion.Euler(0, point.Yaw, 0);
        }
    }

    static void SetPreviewLayer(Transform root)
    {
        root.gameObject.layer = 2; // Ignore Raycast: the preview cannot become its own placement surface.
        foreach (var collider in root.GetComponents<Collider>()) collider.enabled = false;
        foreach (var body in root.GetComponents<Rigidbody>()) { body.isKinematic = true; body.useGravity = false; }
        foreach (Transform child in root) SetPreviewLayer(child);
    }

    bool UpdateGizmoDrag()
    {
        if (Input.GetMouseButtonUp(0)) gizmoDragging = false;
        if (!raidCursorVisible || selectedPoint == null || raidCamera == null) return false;
        var screen = raidCamera.WorldToScreenPoint(selectedPoint.Position + Vector3.up * .78f);
        if (!gizmoDragging && Input.GetMouseButtonDown(0) && screen.z > 0 &&
            Vector2.Distance(new Vector2(screen.x, screen.y), new Vector2(Input.mousePosition.x, Input.mousePosition.y)) < 24f)
        {
            RememberRaidEdit(); gizmoDragging = true; gizmoLastMouseY = Input.mousePosition.y; return true;
        }
        if (!gizmoDragging) return false;
        if (Input.GetMouseButton(0))
        {
            var delta = Input.mousePosition.y - gizmoLastMouseY; gizmoLastMouseY = Input.mousePosition.y;
            if (Math.Abs(delta) > .01f)
            {
                selectedPoint.Y += delta * Mathf.Clamp(Vector3.Distance(raidCamera.transform.position, selectedPoint.Position) / 650f, .004f, .08f);
                ResolveRaidSurface(selectedPoint); SetRaidFields(selectedPoint); UpdateRaidDirty(); RefreshRaidGizmo();
                raidStatus = selectedPoint.Kind == "loot" && selectedPoint.UseGravity && !selectedPoint.SurfaceY.HasValue
                    ? "No placeable surface within 3 m below the gizmo. Raise or move it."
                    : "Gizmo height adjusted. Save placements to keep it.";
            }
        }
        return true;
    }

    void DisposeRaidGizmo()
    {
        gizmoDragging = false; raidPreviewSource = "";
        if (raidLootPreview != null) Destroy(raidLootPreview);
        if (raidGizmoRoot != null) Destroy(raidGizmoRoot);
        if (raidGizmoMaterial != null) Destroy(raidGizmoMaterial);
        raidLootPreview = null; raidGizmoRoot = null; raidGizmoMaterial = null;
    }
}
