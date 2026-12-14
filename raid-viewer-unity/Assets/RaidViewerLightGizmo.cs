using System;
using System.Linq;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        static readonly Vector3[] lightGizmoAxes = { Vector3.right, Vector3.up, Vector3.forward };
        string activeLightGizmoId = "";
        Vector2 lightPointerStart, lightScreenTangent;
        bool lightScreenRotate, lightTestInput;
        Vector3 lightOriginalLocalPosition;
        Quaternion lightOriginalLocalRotation;

        string ValidLightGizmoMode(string candidate)
        {
            var light = SelectedAuthoredLight;
            return light != null && (candidate == "scale" || candidate == "rotate" && light.type != "spot") ? "translate" : candidate;
        }

        bool TryLightGizmoTarget(out Transform target)
        {
            target = null;
            if (string.IsNullOrEmpty(selectedAuthoredLightId) ||
                !authoredLightInstances.TryGetValue(selectedAuthoredLightId, out var light) || light == null ||
                !light.gameObject.activeInHierarchy) return false;
            target = light.transform;
            return true;
        }

        bool PositionLightGizmo()
        {
            if (!TryLightGizmoTarget(out var light)) return false;
            if (gizmoRoot != null)
            {
                gizmoRoot.transform.position = light.position;
                if (string.IsNullOrEmpty(activeLightGizmoId))
                    gizmoRoot.transform.rotation = localAxes ? light.rotation : Quaternion.identity;
            }
            return true;
        }

        bool StartLightGizmo(Vector2 pointer)
        {
            if (!TryLightGizmoTarget(out var target) || view == null || cameraControl || sceneBrowserOpen ||
                gizmoRoot == null || !gizmoRoot.activeInHierarchy || !string.IsNullOrEmpty(placingAuthoredLightId) ||
                (gizmoMode != "translate" && (gizmoMode != "rotate" || SelectedAuthoredLight.type != "spot"))) return false;
            Physics.SyncTransforms();
            var ray = view.ScreenPointToRay(pointer);
            var hits = Physics.RaycastAll(ray, GizmoMaxDistance + 2f, 1 << GizmoLayer)
                .Where(item => handles.ContainsKey(item.collider)).OrderBy(item => item.distance).ToArray();
            var hit = hits.FirstOrDefault();
            var pivotScreen = view.WorldToScreenPoint(target.position);
            if (gizmoMode == "translate" && pivotScreen.z > 0 && ((Vector2)pivotScreen - pointer).sqrMagnitude <= 12f * 12f)
            {
                // The end-on depth arrow may overlap the center on screen. Prefer
                // the visible center handle there so free move works face-on.
                dragAxis = -1;
            }
            else if (hit.collider == null || !handles.TryGetValue(hit.collider, out dragAxis)) return false;
            dragOrigin = target.position;
            dragRotation = target.rotation;
            lightOriginalLocalPosition = target.localPosition;
            lightOriginalLocalRotation = target.localRotation;
            dragDirection = dragAxis < 0 ? Vector3.zero : gizmoRoot.transform.rotation * lightGizmoAxes[dragAxis];
            var rotating = gizmoMode == "rotate";
            var normal = dragAxis < 0 ? view.transform.forward :
                rotating ? dragDirection : Vector3.ProjectOnPlane(view.transform.forward, dragDirection);
            if (normal.sqrMagnitude < .0001f && dragAxis >= 0)
                normal = Vector3.ProjectOnPlane(view.transform.up, dragDirection);
            if (normal.sqrMagnitude < .0001f) return false;
            dragPlane = new Plane(normal.normalized, dragOrigin);
            lightPointerStart = pointer;
            lightScreenRotate = false;
            var planeHit = dragPlane.Raycast(ray, out var distance);
            if (planeHit) dragStartHit = ray.GetPoint(distance);
            if (rotating && (Mathf.Abs(Vector3.Dot(ray.direction, dragDirection)) < .18f ||
                !planeHit || (dragStartHit - dragOrigin).sqrMagnitude < .0001f))
            {
                var radius = Vector3.ProjectOnPlane(hit.point - dragOrigin, dragDirection).normalized;
                var tangent = Vector3.Cross(dragDirection, radius).normalized;
                var screenA = view.WorldToScreenPoint(hit.point);
                var screenB = view.WorldToScreenPoint(hit.point + tangent * .2f);
                lightScreenTangent = (Vector2)(screenB - screenA);
                if (lightScreenTangent.sqrMagnitude < 2f) lightScreenTangent = Vector2.right;
                else lightScreenTangent.Normalize();
                lightScreenRotate = true;
            }
            else if (!planeHit) return false;
            activeLightGizmoId = selectedAuthoredLightId;
            dragging = true;
            HighlightGizmoAxis(dragAxis);
            return true;
        }

        bool DragLightGizmo(Vector2 pointer)
        {
            if (string.IsNullOrEmpty(activeLightGizmoId) || !TryLightGizmoTarget(out var target)) return false;
            if (gizmoMode == "rotate" && lightScreenRotate)
            {
                var angle = Vector2.Dot(pointer - lightPointerStart, lightScreenTangent) * .5f;
                target.rotation = Quaternion.AngleAxis(angle, dragDirection) * dragRotation;
            }
            else
            {
                var ray = view.ScreenPointToRay(pointer);
                if (!dragPlane.Raycast(ray, out var distance) || distance > 1000f) return true;
                var p = ray.GetPoint(distance);
                if (gizmoMode == "translate")
                {
                    var delta = p - dragStartHit;
                    var candidate = dragOrigin + (dragAxis < 0 ? delta : dragDirection * Vector3.Dot(delta, dragDirection));
                    if ((candidate - dragOrigin).sqrMagnitude > 1000000f) return true;
                    target.position = candidate;
                }
                else
                {
                    var from = dragStartHit - dragOrigin;
                    var to = p - dragOrigin;
                    if (to.sqrMagnitude < .0001f) return true;
                    target.rotation = Quaternion.AngleAxis(Vector3.SignedAngle(from, to, dragDirection), dragDirection) * dragRotation;
                }
            }
            PositionLightGizmo();
            return true;
        }

        bool EndLightGizmo(bool commit)
        {
            if (string.IsNullOrEmpty(activeLightGizmoId)) return false;
            var id = activeLightGizmoId;
            activeLightGizmoId = "";
            lightTestInput = false;
            dragging = false;
            HighlightGizmoAxis(-2);
            if (authoredLightInstances.TryGetValue(id, out var light) && light != null)
            {
                var target = light.transform;
                bool changed = (target.localPosition - lightOriginalLocalPosition).sqrMagnitude > .000001f ||
                    Quaternion.Angle(target.localRotation, lightOriginalLocalRotation) > .02f;
                if (commit && changed && SelectedAuthoredLight is AuthoredLightMirror data && data.id == id)
                {
                    var next = JsonUtility.FromJson<AuthoredLightMirror>(JsonUtility.ToJson(data));
                    next.position = Vector(target.localPosition);
                    next.rotation = Vector(target.localRotation.eulerAngles);
                    if (IsAuthoredLightValid(next)) UpsertAuthoredLight(next);
                    else commit = false;
                }
                if (!commit) { target.localPosition = lightOriginalLocalPosition; target.localRotation = lightOriginalLocalRotation; }
            }
            PositionLightGizmo();
            return true;
        }

        bool UpdateAuthoredLightGizmo()
        {
            if (!string.IsNullOrEmpty(activeLightGizmoId))
            {
                if (lightTestInput) return true;
                if (Input.GetKeyDown(KeyCode.Escape)) return EndLightGizmo(false);
                if (Input.GetMouseButtonUp(0) || !Input.GetMouseButton(0)) return EndLightGizmo(true);
                DragLightGizmo(Input.mousePosition);
                return true;
            }
            return Input.GetMouseButtonDown(0) && !IsOverUi() && StartLightGizmo(Input.mousePosition);
        }

        void ApplyLightGizmoTestPointer(Command command)
        {
            if (command.position == null || command.position.Length < 2) throw new InvalidOperationException("Pointer position is required.");
            var p = new Vector2(command.position[0] * Screen.width, command.position[1] * Screen.height);
            if (command.kind.StartsWith("shape-", StringComparison.Ordinal))
            { ApplyLightShapeTestPointer(command.kind.Substring(6),p); return; }
            if (command.kind == "begin")
            {
                if (!StartLightGizmo(p)) throw new InvalidOperationException("No light handle at this pointer.");
                lightTestInput = true;
            }
            else if (command.kind == "drag") DragLightGizmo(p);
            else if (command.kind == "commit" || command.kind == "cancel") EndLightGizmo(command.kind == "commit");
            else throw new InvalidOperationException("Unknown pointer phase.");
        }

    }
}
