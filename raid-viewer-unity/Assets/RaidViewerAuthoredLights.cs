using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    [Serializable] public sealed class AuthoredLightParent
    {
        public string sourceHash, sourceFile, transform;
        public int sceneIndex;
    }

    [Serializable] public sealed class AuthoredLightMirror
    {
        public string id, name, type, color;
        public bool enabled;
        public float[] position, rotation;
        public float intensity, range, spotAngle;
        public AuthoredLightParent parent;
    }

    public sealed partial class RaidViewer
    {
        const int MaxAuthoredLights = 128;
        readonly Dictionary<string, Light> authoredLightInstances = new Dictionary<string, Light>();
        readonly Dictionary<string, AuthoredLightMirror> pendingAuthoredLights = new Dictionary<string, AuthoredLightMirror>();
        readonly HashSet<string> deletedAuthoredLights = new HashSet<string>();
        readonly string[] lightDraft = new string[11];
        string selectedAuthoredLightId = "", placingAuthoredLightId = "", lightDraftError = "";
        string lightDraftSignature = "";
        Vector2 authoredLightInspectorScroll;
        bool authoredLightBranchOpen = true;

        AuthoredLightMirror[] AuthoredLights => packMirror.authoredLights ?? Array.Empty<AuthoredLightMirror>();
        AuthoredLightMirror SelectedAuthoredLight => AuthoredLights.FirstOrDefault(item => item.id == selectedAuthoredLightId);

        static bool AuthoredLightNumber(float f) => !float.IsNaN(f) && !float.IsInfinity(f);
        static bool AuthoredLightVector(float[] a, float limit) => a != null && a.Length == 3 && a.All(f => AuthoredLightNumber(f) && Mathf.Abs(f) <= limit);
        static bool HasLightParent(AuthoredLightMirror data) => data.parent != null && !string.IsNullOrEmpty(data.parent.transform);
        static bool AuthoredLightColor(string value) => value != null && value.Length == 7 && value[0] == '#' && ColorUtility.TryParseHtmlString(value, out _);
        static bool IsAuthoredLightValid(AuthoredLightMirror data) =>
            data != null && Guid.TryParseExact(data.id, "N", out _) && !string.IsNullOrWhiteSpace(data.name) && data.name.Length <= 80 &&
            (data.type == "point" || data.type == "spot") && AuthoredLightColor(data.color) &&
            AuthoredLightVector(data.position, 100000f) && AuthoredLightVector(data.rotation, 36000f) &&
            AuthoredLightNumber(data.intensity) && data.intensity >= 0f && data.intensity <= 20f &&
            AuthoredLightNumber(data.range) && data.range >= .25f && data.range <= 100f &&
            AuthoredLightNumber(data.spotAngle) && data.spotAngle >= 1f && data.spotAngle <= 179f &&
            (!HasLightParent(data) || (data.parent.sceneIndex >= 0 && !string.IsNullOrEmpty(data.parent.sourceHash) && !string.IsNullOrEmpty(data.parent.sourceFile)));

        NativeObjectRuntime ResolveAuthoredLightParent(AuthoredLightMirror data)
        {
            if (!HasLightParent(data)) return null;
            var parent = data.parent;
            var key = parent.sceneIndex + ":" + parent.transform;
            if (!nativeObjects.TryGetValue(key, out var source) || source.transform == null ||
                !string.Equals(source.sourceHash, parent.sourceHash, StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(source.sourceFile, parent.sourceFile, StringComparison.OrdinalIgnoreCase)) return null;
            return source;
        }

        void MergeAuthoredLights(PackMirror incoming, bool packChanged)
        {
            if (packChanged)
            {
                pendingAuthoredLights.Clear();
                deletedAuthoredLights.Clear();
                DeselectAuthoredLight();
            }
            var values = (incoming.authoredLights ?? Array.Empty<AuthoredLightMirror>()).Where(IsAuthoredLightValid)
                .GroupBy(data => data.id).Select(group => group.First()).Take(MaxAuthoredLights).ToList();
            foreach (var pair in pendingAuthoredLights.ToArray())
            {
                var index = values.FindIndex(data => data.id == pair.Key);
                if (index < 0) values.Add(pair.Value);
                else if (JsonUtility.ToJson(values[index]) == JsonUtility.ToJson(pair.Value)) pendingAuthoredLights.Remove(pair.Key);
                else values[index] = pair.Value;
            }
            foreach (var id in deletedAuthoredLights.ToArray())
                if (values.RemoveAll(data => data.id == id) == 0) deletedAuthoredLights.Remove(id);
            incoming.authoredLights = values.Take(MaxAuthoredLights).ToArray();
            if (pendingAuthoredLights.Count > 0 || deletedAuthoredLights.Count > 0) incoming.dirty = true;
            if (!values.Any(data => data.id == selectedAuthoredLightId)) DeselectAuthoredLight();
        }

        void AddPendingAuthoredLightEvents(List<ViewerEvent> events)
        {
            foreach (var data in pendingAuthoredLights.Values)
                if (!events.Any(e => e.action == "light-upsert" && e.id == data.id))
                    events.Add(new ViewerEvent { action = "light-upsert", id = data.id, key = "", value = JsonUtility.ToJson(data) });
            foreach (var id in deletedAuthoredLights)
                if (!events.Any(e => e.action == "light-delete" && e.id == id))
                    events.Add(new ViewerEvent { action = "light-delete", id = id, key = "", value = "" });
        }

        void ClearAuthoredLights()
        {
            foreach (var instance in authoredLightInstances.Values)
                if (instance != null) { instance.enabled = false; Destroy(instance.gameObject); }
            authoredLightInstances.Clear();
            pendingAuthoredLights.Clear();
            deletedAuthoredLights.Clear();
            packMirror.authoredLights = Array.Empty<AuthoredLightMirror>();
            DeselectAuthoredLight();
        }

        void RefreshAuthoredLights()
        {
            var data = AuthoredLights;
            foreach (var id in authoredLightInstances.Keys.ToArray())
            {
                if (data.Any(item => item.id == id)) continue;
                RemoveAuthoredLightInstance(id);
            }
            foreach (var item in data) RefreshAuthoredLight(item);
        }

        void RemoveAuthoredLightInstance(string id)
        {
            if (!authoredLightInstances.TryGetValue(id, out var instance)) return;
            authoredLightInstances.Remove(id);
            if (instance == null) return;
            instance.enabled = false;
            Destroy(instance.gameObject);
        }

        void RefreshAuthoredLight(AuthoredLightMirror data)
        {
            var parent = ResolveAuthoredLightParent(data);
            if (HasLightParent(data) && parent == null)
            {
                RemoveAuthoredLightInstance(data.id);
                return;
            }
            if (!authoredLightInstances.TryGetValue(data.id, out var instance) || instance == null)
            {
                instance = new GameObject(data.name).AddComponent<Light>();
                authoredLightInstances[data.id] = instance;
                instance.shadows = LightShadows.None;
                instance.renderMode = LightRenderMode.Auto;
                instance.cullingMask = ~(1 << GizmoLayer);
            }
            var target = instance.transform;
            if (target.parent != parent?.transform) target.SetParent(parent?.transform, false);
            if (activeLightGizmoId != data.id)
            {
                target.localPosition = V(data.position, Vector3.zero);
                target.localRotation = Quaternion.Euler(V(data.rotation, Vector3.zero));
            }
            target.localScale = Vector3.one;
            instance.name = data.name;
            instance.type = data.type == "spot" ? LightType.Spot : LightType.Point;
            ColorUtility.TryParseHtmlString(data.color, out var color);
            instance.color = color;
            instance.intensity = data.intensity;
            if (activeLightShapeId != data.id)
            {
                instance.range = data.range;
                instance.spotAngle = data.spotAngle;
            }
            instance.enabled = data.enabled;
        }

        void DeselectAuthoredLight()
        {
            bool hadSelection = !string.IsNullOrEmpty(selectedAuthoredLightId);
            EndLightShape(false);
            EndLightGizmo(false);
            selectedAuthoredLightId = placingAuthoredLightId = lightDraftSignature = lightDraftError = "";
            if (hadSelection) RebuildGizmo();
        }

        bool SelectAuthoredLight(string id)
        {
            if (!AuthoredLights.Any(item => item.id == id)) return false;
            if (selectedAuthoredLightId == id) { inspectorOpen = true; return true; }
            authoredLightInspectorScroll = Vector2.zero;
            DeselectAuthoredLight();
            if (!string.IsNullOrEmpty(selectedId) || !string.IsNullOrEmpty(packMirror.selectedId))
            { packMirror.selectedId = ""; QueueEvent("select", ""); }
            Select("");
            ClearNativeSelection();
            selectedAddedId = "";
            vanillaSelected = null;
            selectedAuthoredLightId = id;
            gizmoMode = ValidLightGizmoMode(gizmoMode);
            inspectorOpen = true;
            RebuildGizmo();
            return true;
        }

        void UpsertAuthoredLight(AuthoredLightMirror data, bool select = false)
        {
            if (!IsAuthoredLightValid(data)) throw new ArgumentException("Invalid light settings.");
            var list = AuthoredLights.ToList();
            var index = list.FindIndex(item => item.id == data.id);
            if (index < 0 && list.Count >= MaxAuthoredLights) throw new InvalidOperationException("This pack already has 128 light sources.");
            data.name = data.name.Trim();
            data.color = data.color.ToUpperInvariant();
            if (!HasLightParent(data)) data.parent = null;
            if (index < 0) list.Add(data); else list[index] = data;
            packMirror.authoredLights = list.ToArray();
            deletedAuthoredLights.Remove(data.id);
            pendingAuthoredLights[data.id] = data;
            packMirror.dirty = true;
            RefreshAuthoredLight(data);
            QueueEvent("light-upsert", data.id, "", JsonUtility.ToJson(data));
            if (select) SelectAuthoredLight(data.id);
            if (selectedAuthoredLightId == data.id && gizmoMode != ValidLightGizmoMode(gizmoMode))
            { gizmoMode = ValidLightGizmoMode(gizmoMode); RebuildGizmo(); }
        }

        void DeleteAuthoredLight(string id)
        {
            if (!AuthoredLights.Any(data => data.id == id)) return;
            packMirror.authoredLights = AuthoredLights.Where(item => item.id != id).ToArray();
            pendingAuthoredLights.Remove(id);
            deletedAuthoredLights.Add(id);
            if (selectedAuthoredLightId == id) DeselectAuthoredLight();
            RemoveAuthoredLightInstance(id);
            packMirror.dirty = true;
            QueueEvent("light-delete", id);
        }

        void CreateAuthoredLight(string type, NativeObjectRuntime parent = null)
        {
            if (state != "loaded" || view == null || AuthoredLights.Length >= MaxAuthoredLights) return;
            var spot = type == "spot";
            var source = parent?.transform;
            var position = view.transform.position + view.transform.forward * 3f;
            var rotation = view.transform.rotation;
            if (source != null)
            {
                var bounds = selectedNative == parent ? NativeSelectionBounds() : null;
                var center = bounds?.center ?? source.position;
                var towardCamera = (view.transform.position - center).normalized;
                var offset = bounds.HasValue ? Vector3.Dot(AbsScale(towardCamera), bounds.Value.extents) + .08f : .15f;
                position = source.InverseTransformPoint(center + towardCamera * offset);
                rotation = Quaternion.Inverse(source.rotation) * Quaternion.LookRotation(towardCamera == Vector3.zero ? Vector3.down : towardCamera);
            }
            var data = new AuthoredLightMirror
            {
                id = Guid.NewGuid().ToString("N"),
                name = (source == null ? "" : (parent.info.name ?? "Fixture") + " / ") + (spot ? "Spot light" : "Point light"),
                type = spot ? "spot" : "point", enabled = true, color = "#FFF5DE", intensity = 3f, range = 10f, spotAngle = 65f,
                position = Vector(position), rotation = Vector(rotation.eulerAngles),
                parent = source == null ? null : new AuthoredLightParent
                {
                    sourceFile = parent.sourceFile, sourceHash = parent.sourceHash, sceneIndex = parent.sceneIndex, transform = parent.info.transform
                }
            };
            if (data.name.Length > 80) data.name = data.name.Substring(0, 80);
            UpsertAuthoredLight(data, true);
        }

        void ApplyAuthoredLightCommand(Command cmd)
        {
            if (state != "loaded") throw new InvalidOperationException("Load a map first.");
            switch (cmd.action)
            {
                case "light-create":
                    NativeObjectRuntime fixture = null;
                    if (!string.IsNullOrEmpty(cmd.id) && !nativeObjects.TryGetValue(cmd.id, out fixture)) throw new ArgumentException("Unknown light fixture.");
                    CreateAuthoredLight(cmd.kind, fixture); break;
                case "light-select": if (!SelectAuthoredLight(cmd.id)) throw new ArgumentException("Unknown light."); break;
                case "light-upsert": UpsertAuthoredLight(JsonUtility.FromJson<AuthoredLightMirror>(cmd.payload), true); break;
                case "light-delete": DeleteAuthoredLight(cmd.id); break;
            }
        }

        bool AuthoredLightViewportPoint(Light instance, out Vector2 screen)
        {
            screen = Vector2.zero;
            if (instance == null || !instance.gameObject.activeInHierarchy || view == null) return false;
            var projected = view.WorldToScreenPoint(instance.transform.position);
            if (projected.z < .1f || projected.z > 70f) return false;
            screen = new Vector2(projected.x, Screen.height - projected.y);
            return screen.x > (hierarchyOpen ? hierarchyRect.xMax : 36f) && screen.x < (inspectorOpen ? inspectorRect.xMin : Screen.width - 36f)
                && screen.y > sceneHeaderRect.yMax && screen.y < editorFooterRect.yMin;
        }

        bool UpdateAuthoredLightPicking()
        {
            if (cameraControl || view == null || dragging) return false;
            if (!string.IsNullOrEmpty(placingAuthoredLightId) && Input.GetKeyDown(KeyCode.Escape))
            {
                placingAuthoredLightId = "";
                return true;
            }
            if (Input.GetKeyDown(KeyCode.F) && !EventSystemHasTextFocus() && SelectedAuthoredLight != null)
            { FocusAuthoredLight(selectedAuthoredLightId); return true; }
            if (IsOverUi() || !Input.GetMouseButtonDown(0)) return false;
            var ray = view.ScreenPointToRay(Input.mousePosition);
            if (!string.IsNullOrEmpty(placingAuthoredLightId))
            {
                var data = SelectedAuthoredLight;
                if (data == null) { placingAuthoredLightId = ""; return true; }
                var parent = ResolveAuthoredLightParent(data);
                if (HasLightParent(data) && parent == null) { placingAuthoredLightId = ""; return true; }
                var distance = float.PositiveInfinity;
                if (Physics.Raycast(ray, out var hit, 100f, EnvironmentRaycastLayers)) distance = hit.distance;
                if (PickNativeRenderer(ray, out var nativeDistance) != null && nativeDistance > 0 && nativeDistance < 100f)
                    distance = Mathf.Min(distance, nativeDistance);
                var position = ray.GetPoint(float.IsPositiveInfinity(distance) ? 3f : Mathf.Max(.2f, distance - .1f));
                var next = JsonUtility.FromJson<AuthoredLightMirror>(JsonUtility.ToJson(data));
                next.position = Vector(parent == null ? position : parent.transform.InverseTransformPoint(position));
                placingAuthoredLightId = "";
                UpsertAuthoredLight(next);
                return true;
            }
            var pointer = new Vector2(Input.mousePosition.x, Screen.height - Input.mousePosition.y);
            var best = 14f * 14f;
            string found = null;
            foreach (var item in authoredLightInstances)
            {
                if (!AuthoredLightViewportPoint(item.Value, out var screen)) continue;
                var distance = (screen - pointer).sqrMagnitude;
                if (distance < best) { best = distance; found = item.Key; }
            }
            if (found != null) return SelectAuthoredLight(found);
            DeselectAuthoredLight();
            return false;
        }

        bool FocusAuthoredLight(string id)
        {
            if (view == null || !authoredLightInstances.TryGetValue(id, out var instance) || instance == null) return false;
            view.transform.position = instance.transform.position - view.transform.forward * 3f;
            return true;
        }

        void DrawAuthoredLightMarkers()
        {
            if (cameraControl || Event.current.type != EventType.Repaint || EditorModalOpen) return;
            if (!string.IsNullOrEmpty(placingAuthoredLightId))
                GUI.Label(new Rect((Screen.width - 410) * .5f, sceneHeaderRect.yMax + 6, 410, 28), "Click in the viewport to position light. Esc cancels.", selectedStyle);
            foreach (var item in authoredLightInstances)
            {
                if (!AuthoredLightViewportPoint(item.Value, out var at)) continue;
                var selected = item.Key == selectedAuthoredLightId;
                var rect = new Rect(at.x - 12, at.y - 12, 24, 24);
                var before = GUI.color;
                GUI.color = item.Value.enabled ? new Color(1f, .80f, .30f) : new Color(.58f, .63f, .62f);
                GUI.Label(rect, selected ? "\u25C6" : "\u25C7", selected ? selectedStyle : editorLabelStyle);
                GUI.color = before;
                if (selected) GUI.Label(new Rect(rect.xMax - 5, rect.y, 185, rect.height), item.Value.name, selectedStyle);
            }
        }

        void DrawAuthoredLightAttachmentControls(NativeObjectRuntime source)
        {
            if (source?.transform == null || string.IsNullOrEmpty(source.sourceHash) || string.IsNullOrEmpty(source.sourceFile)) return;
            BeginInspectorCard("Attached light sources");
            if (ToolButton("+ Attach point light") && AuthoredLights.Length < MaxAuthoredLights) CreateAuthoredLight("point", source);
            if (ToolButton("+ Attach spot light") && AuthoredLights.Length < MaxAuthoredLights) CreateAuthoredLight("spot", source);
            foreach (var attached in AuthoredLights)
                if (HasLightParent(attached) && attached.parent.sceneIndex == source.sceneIndex && attached.parent.transform == source.info.transform &&
                    string.Equals(attached.parent.sourceHash, source.sourceHash, StringComparison.OrdinalIgnoreCase) &&
                    ToolButton("\u2514 " + attached.name)) SelectAuthoredLight(attached.id);
            if (AuthoredLights.Length >= MaxAuthoredLights) GUILayout.Label("128-light limit reached.", mutedStyle);
            EndHierarchyCard();
        }

        void DrawAuthoredLightHierarchy()
        {
            GUILayout.BeginVertical(hierarchyCardStyle);
            if (HierarchyHeader("Light sources", AuthoredLights.Length.ToString(), authoredLightBranchOpen)) authoredLightBranchOpen = !authoredLightBranchOpen;
            if (authoredLightBranchOpen || hierarchySearch.Length > 0)
            {
                if (ToolButton("+ Point light") && AuthoredLights.Length < MaxAuthoredLights) CreateAuthoredLight("point");
                foreach (var data in AuthoredLights)
                {
                    if (!HierarchyMatches(data.name)) continue;
                    var label = (HasLightParent(data) ? "\u2514 " : "") + (data.enabled ? "\u25C6 " : "\u25C7 ") + data.name;
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button(new GUIContent(label, data.name), data.id == selectedAuthoredLightId ? hierarchySelectedStyle : hierarchyRowStyle, GUILayout.Height(27))) SelectAuthoredLight(data.id);
                    if (ToolButton("Go", false, GUILayout.Width(36))) { SelectAuthoredLight(data.id); FocusAuthoredLight(data.id); }
                    GUILayout.EndHorizontal();
                }
            }
            EndHierarchyCard();
        }

        static string LightFormat(float value) => value.ToString("0.###", CultureInfo.InvariantCulture);
        bool ReadLightNumber(int offset, out float result) =>
            float.TryParse(lightDraft[offset], NumberStyles.Float, CultureInfo.InvariantCulture, out result) && AuthoredLightNumber(result);

        void DrawLightField(int index, string label, int maxLength = 24)
        {
            GUILayout.Label(label, mutedStyle);
            GUI.SetNextControlName("field-light-" + index);
            lightDraft[index] = GUILayout.TextField(lightDraft[index], maxLength, fieldStyle, GUILayout.Height(25));
        }

        void DrawLightVector(int index, string label)
        {
            GUILayout.Label(label + " (X / Y / Z)", mutedStyle);
            GUILayout.BeginHorizontal();
            for (int field = index; field < index + 3; field++)
            {
                GUI.SetNextControlName("field-light-" + field);
                lightDraft[field] = GUILayout.TextField(lightDraft[field], 24, fieldStyle, GUILayout.Height(25), GUILayout.ExpandWidth(true));
            }
            GUILayout.EndHorizontal();
        }

        void DrawAuthoredLightInspector(AuthoredLightMirror data)
        {
            var signature = JsonUtility.ToJson(data);
            if (lightDraftSignature != signature)
            {
                lightDraftSignature = signature;
                lightDraftError = "";
                lightDraft[0] = data.name;
                lightDraft[1] = data.color;
                lightDraft[2] = LightFormat(data.intensity);
                lightDraft[3] = LightFormat(data.range);
                lightDraft[4] = LightFormat(data.spotAngle);
                for (int axis = 0; axis < 3; axis++)
                { lightDraft[5 + axis] = LightFormat(data.position[axis]); lightDraft[8 + axis] = LightFormat(data.rotation[axis]); }
            }
            DrawInspectorSelection("LIGHT SOURCE", data.name, data.type == "spot" ? "1 Move  /  2 Rotate  /  F Focus" : "1 Move  /  F Focus");
            authoredLightInspectorScroll = BeginInspectorScroll(authoredLightInspectorScroll);
            BeginInspectorCard("Light type");
            var parent = ResolveAuthoredLightParent(data);
            GUILayout.Label(!HasLightParent(data) ? "Standalone light" : parent != null ? "Attached to " + parent.info.name : "Fixture not found in this map cache. Light is inactive.", mutedStyle);
            if (InspectorChoiceButton("Point", data.type == "point")) UpdateLightFlag(data, "point", data.enabled);
            if (InspectorChoiceButton("Spot", data.type == "spot")) UpdateLightFlag(data, "spot", data.enabled);
            var enabled = InspectorToggle("Light enabled", data.enabled);
            if (enabled != data.enabled) UpdateLightFlag(data, data.type, enabled);
            EndHierarchyCard();
            BeginInspectorCard("Light settings");
            DrawLightField(0, "Name", 80);
            DrawLightField(1, "Color (#RRGGBB)", 7);
            DrawLightField(2, "Intensity (0–20)");
            DrawLightField(3, "Range in meters (0.25–100)");
            if (data.type == "spot") DrawLightField(4, "Spot angle (1–179°)");
            EndHierarchyCard();
            BeginInspectorCard("Transform");
            DrawLightVector(5, HasLightParent(data) ? "Local position" : "World position");
            DrawLightVector(8, HasLightParent(data) ? "Local rotation" : "World rotation");
            EndHierarchyCard();
            BeginInspectorCard("Light actions");
            if (InspectorAction("Apply light settings"))
            {
                var next = JsonUtility.FromJson<AuthoredLightMirror>(signature);
                next.name = lightDraft[0].Trim();
                next.color = lightDraft[1].Trim();
                var valid = ReadLightNumber(2, out next.intensity) & ReadLightNumber(3, out next.range) & ReadLightNumber(4, out next.spotAngle);
                for (int axis = 0; axis < 3; axis++)
                    valid &= ReadLightNumber(axis + 5, out next.position[axis]) & ReadLightNumber(axis + 8, out next.rotation[axis]);
                if (valid && IsAuthoredLightValid(next)) { UpsertAuthoredLight(next); lightDraftError = ""; GUI.FocusControl(null); }
                else lightDraftError = "Enter a name, hex color and numbers within the displayed ranges.";
            }
            if (lightDraftError.Length != 0) GUILayout.Label(lightDraftError, menuWarningStyle);
            if (parent != null || !HasLightParent(data))
            {
                if (ToolButton(placingAuthoredLightId == data.id ? "Cancel viewport placement" : "Move in viewport"))
                { placingAuthoredLightId = placingAuthoredLightId == data.id ? "" : data.id; GUI.FocusControl(null); }
                if (ToolButton("Focus in viewport [F]")) FocusAuthoredLight(data.id);
            }
            if (parent != null && ToolButton("Select parent fixture"))
            { DeselectAuthoredLight(); SetInteractionMode(true); SelectNative(parent); }
            if (InspectorAction("Remove light")) DeleteAuthoredLight(data.id);
            EndHierarchyCard();
            GUILayout.EndScrollView();
        }

        void UpdateLightFlag(AuthoredLightMirror data, string type, bool enabled)
        {
            var next = JsonUtility.FromJson<AuthoredLightMirror>(JsonUtility.ToJson(data));
            next.type = type;
            next.enabled = enabled;
            UpsertAuthoredLight(next);
        }
    }
}

