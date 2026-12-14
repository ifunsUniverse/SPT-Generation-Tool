using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace SptGeneration.Client;

public partial class Plugin
{
    sealed class RaidSkin
    {
        readonly List<Texture2D> textures = new List<Texture2D>();
        Texture2D Solid(Color color)
        {
            var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false) { hideFlags = HideFlags.DontSave };
            texture.SetPixel(0, 0, color); texture.Apply(); textures.Add(texture); return texture;
        }
        GUIStyle Make(GUIStyle basis, int size, Color text, Color background, bool bold = false)
        {
            var style = new GUIStyle(basis) { fontSize = size, wordWrap = true, padding = new RectOffset(10, 10, 7, 7),
                alignment = TextAnchor.MiddleLeft, fontStyle = bold ? FontStyle.Bold : FontStyle.Normal };
            style.normal.textColor = text; style.hover.textColor = text; style.active.textColor = text;
            style.normal.background = Solid(background); style.hover.background = Solid(new Color(background.r + .05f, background.g + .05f, background.b + .05f, background.a));
            style.active.background = style.hover.background;
            return style;
        }
        public readonly GUIStyle Panel, Title, Section, Body, Muted, Row, Selected, Button, Active, Danger, Input, Marker, ChosenMarker, NativeBot, NativeLoot;
        public RaidSkin()
        {
            var clear = new Color(0, 0, 0, 0);
            var pale = new Color(.78f, .79f, .73f, 1);
            var dim = new Color(.55f, .64f, .65f, 1);
            var panel = new Color(.035f, .075f, .087f, .94f);
            Panel = Make(GUI.skin.box, 12, pale, panel);
            Title = Make(GUI.skin.label, 17, pale, clear, true); Title.padding = new RectOffset(0, 0, 0, 0);
            Section = Make(GUI.skin.label, 12, new Color(.72f, .75f, .59f), clear, true); Section.padding = new RectOffset(0, 0, 8, 4);
            Body = Make(GUI.skin.label, 12, pale, clear); Body.padding = new RectOffset(0, 0, 3, 3);
            Muted = Make(GUI.skin.label, 11, dim, clear); Muted.padding = new RectOffset(0, 0, 3, 3);
            Row = Make(GUI.skin.button, 12, pale, new Color(.09f, .15f, .17f, .98f));
            Selected = Make(GUI.skin.button, 12, new Color(.91f, .89f, .72f), new Color(.24f, .29f, .19f, .98f), true);
            Button = Make(GUI.skin.button, 12, pale, new Color(.11f, .17f, .19f, .98f), true); Button.alignment = TextAnchor.MiddleCenter;
            Active = Make(GUI.skin.button, 12, new Color(.12f, .17f, .17f), new Color(.74f, .73f, .62f, 1), true); Active.alignment = TextAnchor.MiddleCenter;
            Danger = Make(GUI.skin.button, 12, new Color(.98f, .73f, .70f), new Color(.28f, .10f, .10f, .98f), true); Danger.alignment = TextAnchor.MiddleCenter;
            Input = Make(GUI.skin.textField, 12, pale, new Color(.025f, .065f, .075f, 1)); Input.alignment = TextAnchor.MiddleLeft;
            Marker = Make(GUI.skin.button, 11, pale, new Color(.08f, .17f, .19f, .88f), true);
            ChosenMarker = Make(GUI.skin.button, 11, new Color(.98f, .92f, .72f), new Color(.27f, .30f, .18f, .95f), true);
            NativeBot = Make(GUI.skin.box, 10, pale, new Color(.62f, .41f, .21f, .80f), true);
            NativeLoot = Make(GUI.skin.box, 10, pale, new Color(.28f, .47f, .53f, .80f), true);
            NativeBot.alignment = NativeLoot.alignment = TextAnchor.MiddleCenter;
            NativeBot.padding = NativeLoot.padding = new RectOffset(0, 0, 0, 0);
        }
        public void Dispose() { foreach (var texture in textures) if (texture != null) Destroy(texture); textures.Clear(); }
    }

    RaidSkin? raidSkin;
    Vector2 hierarchyScroll, inspectorScroll;
    string sourceSearch = "";

    float RaidLeftWidth() => Mathf.Clamp(Screen.width * .19f, 240f, 320f);
    float RaidRightWidth() => Mathf.Clamp(Screen.width * .22f, 300f, 370f);

    void DrawRaidEditor()
    {
        if (!raidEditor) return;
        var skin = raidSkin ??= new RaidSkin();
        var previousDepth = GUI.depth; GUI.depth = -1000;
        try
        {
            DrawWorldMarkers(skin);
            DrawRaidToolbar(skin);
            DrawRaidHierarchy(skin);
            DrawRaidInspector(skin);
            DrawRaidViewportStatus(skin);
        }
        finally { GUI.depth = previousDepth; }
    }

    void DrawRaidToolbar(RaidSkin skin)
    {
        var width = Screen.width - 36f;
        GUI.Box(new Rect(18, 16, width, 88), GUIContent.none, skin.Panel);
        GUI.Label(new Rect(32, 20, Mathf.Max(250, width - 390), 24), "SPT GENERATION  /  RAID EDITOR", skin.Title);
        GUI.Label(new Rect(32, 43, Mathf.Max(250, width - 390), 18), "MAP  " + raidMapId.ToUpperInvariant() + "    •    " + raidPoints.Count + " CUSTOM POINTS" + (raidDirty ? "    •    UNSAVED" : ""), skin.Muted);
        var exit = new Rect(Screen.width - 101, 23, 69, 31);
        var vanilla = new Rect(exit.x - 151, 23, 143, 31);
        var cursor = new Rect(vanilla.x - 144, 23, 137, 31);
        if (GUI.Button(cursor, raidCursorVisible ? "● CURSOR SHOWN" : "○ FREE CAMERA", raidCursorVisible ? skin.Active : skin.Button)) SetRaidCursor(!raidCursorVisible);
        if (GUI.Button(vanilla, showVanillaSpawns ? "VANILLA: VISIBLE" : "VANILLA: HIDDEN", showVanillaSpawns ? skin.Active : skin.Button))
        {
            showVanillaSpawns = !showVanillaSpawns;
            if (showVanillaSpawns) CaptureVanillaSpawns();
            else raidStatus = "Vanilla markers hidden. The custom hierarchy is unchanged.";
        }
        if (GUI.Button(exit, "F8 EXIT", skin.Button)) ExitRaidEditor();
        var x = 32f; var y = 65f;
        ToolButton(ref x, y, 81, "SELECT", RaidTool.Select, skin);
        ToolButton(ref x, y, 82, "+ LOOT", RaidTool.Loot, skin);
        ToolButton(ref x, y, 80, "+ BOT", RaidTool.Bot, skin);
        ToolButton(ref x, y, 78, "MOVE", RaidTool.Move, skin);
        ToolButton(ref x, y, 83, "ROTATE", RaidTool.Rotate, skin);
        var save = new Rect(Screen.width - 118, 65, 86, 31);
        var discard = new Rect(save.x - 101, 65, 94, 31);
        var undo = new Rect(discard.x - 82, 65, 75, 31);
        var enabled = GUI.enabled;
        GUI.enabled = enabled && raidUndo.Count > 0;
        if (GUI.Button(undo, "UNDO", skin.Button)) UndoRaidEdit();
        GUI.enabled = enabled && raidDirty;
        if (GUI.Button(discard, discardArmed ? "CONFIRM" : "DISCARD", discardArmed ? skin.Danger : skin.Button)) DiscardRaidEdits();
        GUI.enabled = enabled && !raidLoadFailed && raidDirty;
        if (GUI.Button(save, "SAVE", skin.Active)) SaveRaidPoints();
        GUI.enabled = enabled;
    }

    void ToolButton(ref float x, float y, float width, string label, RaidTool tool, RaidSkin skin)
    {
        if (GUI.Button(new Rect(x, y, width, 31), label, raidTool == tool ? skin.Active : skin.Button))
        {
            raidTool = tool; deleteArmed = false;
            raidStatus = tool == RaidTool.Rotate ? "Hover in the world and scroll to rotate the selected point." :
                tool == RaidTool.Move ? "Click a surface to move the selected point." :
                tool == RaidTool.Select ? "Select a custom point in the hierarchy or world." :
                "Click a surface in the world to place a custom point.";
        }
        x += width + 5;
    }

    void DrawRaidHierarchy(RaidSkin skin)
    {
        var width = RaidLeftWidth(); var height = Screen.height - 132f;
        GUI.Box(new Rect(18, 116, width, height), GUIContent.none, skin.Panel);
        GUI.Label(new Rect(31, 129, width - 26, 27), "YOUR PLACEMENTS", skin.Title);
        GUI.Label(new Rect(31, 156, width - 26, 32), "Only points made with this editor appear here. Vanilla markers never enter this list.", skin.Muted);
        GUILayout.BeginArea(new Rect(29, 196, width - 22, height - 92));
        hierarchyScroll = GUILayout.BeginScrollView(hierarchyScroll, false, true);
        if (raidPoints.Count == 0)
        {
            GUILayout.Space(12);
            GUILayout.Label("NOTHING PLACED YET", skin.Section);
            GUILayout.Label("Choose + LOOT or + BOT above, then click a surface in the world. Your new point will appear here.", skin.Body);
        }
        else
        {
            DrawPointGroup("LOOSE LOOT", "loot", skin);
            GUILayout.Space(13);
            DrawPointGroup("BOT SPAWNS", "bot", skin);
        }
        GUILayout.EndScrollView(); GUILayout.EndArea();
        GUI.Label(new Rect(30, Screen.height - 36, width - 24, 18), raidDirty ? "● UNSAVED EDITS" : "● SAVED LAYOUT", raidDirty ? skin.Section : skin.Muted);
    }

    void DrawPointGroup(string label, string kind, RaidSkin skin)
    {
        var points = raidPoints.Where(point => point.Kind == kind).ToList();
        GUILayout.Label(label + "  /  " + points.Count, skin.Section);
        if (points.Count == 0) { GUILayout.Label("No custom " + (kind == "bot" ? "bot spawns" : "loot points") + " yet.", skin.Muted); return; }
        foreach (var point in points)
        {
            var text = point.Name + "\n" + (string.IsNullOrWhiteSpace(point.SourceId) ? "SOURCE NEEDED" : point.SourceId) + "  ·  " + Number(point.X) + ", " + Number(point.Z);
            var style = selectedPoint?.Id == point.Id ? skin.Selected : skin.Row;
            var rowHeight = Mathf.Max(57f, style.CalcHeight(new GUIContent(text), RaidLeftWidth() - 53));
            if (GUILayout.Button(text, style, GUILayout.Height(rowHeight))) SelectRaidPoint(point);
            GUILayout.Space(5);
        }
    }

    void DrawRaidInspector(RaidSkin skin)
    {
        var width = RaidRightWidth(); var x = Screen.width - width - 18f; var height = Screen.height - 132f;
        GUI.Box(new Rect(x, 116, width, height), GUIContent.none, skin.Panel);
        GUI.Label(new Rect(x + 13, 129, width - 26, 27), "INSPECTOR", skin.Title);
        GUI.Label(new Rect(x + 13, 158, width - 26, 25), selectedPoint == null ? "NOTHING SELECTED" : selectedPoint.Kind == "bot" ? "CUSTOM BOT SPAWN" : "CUSTOM LOOSE LOOT", skin.Section);
        GUILayout.BeginArea(new Rect(x + 13, 192, width - 26, height - 91));
        inspectorScroll = GUILayout.BeginScrollView(inspectorScroll, false, true);
        if (selectedPoint == null)
        {
            GUILayout.Space(12);
            GUILayout.Label("Select a point from YOUR PLACEMENTS or click its marker in the world.", skin.Body);
            GUILayout.Space(12);
            GUILayout.Label("The inspector edits only your custom points. Native map spawns are view-only.", skin.Muted);
        }
        else
        {
            Field("DISPLAY NAME", ref fieldName, skin);
            GUILayout.Space(7);
            Field(selectedPoint.Kind == "bot" ? "BOT PRESET OR NATIVE ROLE ID" : "ITEM TEMPLATE ID", ref fieldSource, skin);
            DrawSourceChoices(skin);
            GUILayout.Space(10);
            GUILayout.Label("WORLD POSITION  /  METERS", skin.Section);
            GUILayout.BeginHorizontal();
            Coordinate("X", ref fieldX, skin); Coordinate("Y", ref fieldY, skin); Coordinate("Z", ref fieldZ, skin);
            GUILayout.EndHorizontal();
            GUILayout.Space(8);
            Field("FACING  /  DEGREES", ref fieldYaw, skin);
            Field("SPAWN CHANCE  /  0–100%", ref fieldChance, skin);
            if (selectedPoint.Kind == "bot") Field("SPAWN RADIUS  /  METERS", ref fieldRadius, skin);
            else
            {
                GUILayout.Space(8);
                if (GUILayout.Button(fieldGravity ? "GRAVITY  /  ON" : "GRAVITY  /  OFF", fieldGravity ? skin.Active : skin.Button, GUILayout.Height(33)))
                {
                    RememberRaidEdit(); fieldGravity = !fieldGravity; selectedPoint.UseGravity = fieldGravity;
                    ResolveRaidSurface(selectedPoint); UpdateRaidDirty(); RefreshRaidGizmo();
                }
                GUILayout.Label(fieldGravity ? "Preview uses the nearest upward-facing surface within 3 m below the gizmo. Shelves above it are ignored."
                    : "Preview stays at the gizmo height. Drag its green Y handle to raise or lower it.", skin.Muted);
                if (selectedPoint.UseGravity && !selectedPoint.SurfaceY.HasValue) GUILayout.Label("NO SURFACE FOUND  /  Move or raise the gizmo before saving.", skin.Section);
                GUILayout.Space(5);
            }
            GUILayout.Space(12);
            if (GUILayout.Button("APPLY CHANGES", skin.Active, GUILayout.Height(36))) ApplyRaidFields();
            GUILayout.Space(6);
            if (GUILayout.Button(deleteArmed ? "CONFIRM DELETE" : "DELETE THIS POINT", skin.Danger, GUILayout.Height(34))) DeleteRaidPoint();
            GUILayout.Space(10);
            GUILayout.Label("Save to the server companion, then restart SPT before testing this point in a new raid.", skin.Muted);
        }
        GUILayout.EndScrollView(); GUILayout.EndArea();
        GUI.Label(new Rect(x + 13, Screen.height - 36, width - 26, 18), "MAP  /  " + raidMapId.ToUpperInvariant(), skin.Muted);
    }

    static void Field(string label, ref string value, RaidSkin skin)
    {
        GUILayout.Label(label, skin.Section);
        value = GUILayout.TextField(value, skin.Input, GUILayout.Height(31));
    }

    static void Coordinate(string label, ref string value, RaidSkin skin)
    {
        GUILayout.BeginVertical();
        GUILayout.Label(label, skin.Muted);
        value = GUILayout.TextField(value, skin.Input, GUILayout.Height(31), GUILayout.MinWidth(70));
        GUILayout.EndVertical();
    }

    void DrawSourceChoices(RaidSkin skin)
    {
        var choices = selectedPoint?.Kind == "bot" ? raidBots : raidItems;
        if (choices.Count == 0)
        {
            GUILayout.Label("No source index yet. Restart the updated SPT server, or enter a source ID above.", skin.Muted);
            return;
        }
        GUILayout.Label("FIND " + (selectedPoint?.Kind == "bot" ? "BOTS" : "ITEMS"), skin.Section);
        if (selectedPoint?.Kind == "bot") GUILayout.Label("Custom presets use their base role and its configured replacement chance.", skin.Muted);
        sourceSearch = GUILayout.TextField(sourceSearch, skin.Input, GUILayout.Height(28));
        var matching = choices.Where(choice => choice.Name.IndexOf(sourceSearch, StringComparison.OrdinalIgnoreCase) >= 0 || choice.Id.IndexOf(sourceSearch, StringComparison.OrdinalIgnoreCase) >= 0).Take(12).ToList();
        foreach (var choice in matching)
        {
            var label = choice.Name + "\n" + choice.Id;
            var height = Mathf.Max(45f, skin.Row.CalcHeight(new GUIContent(label), RaidRightWidth() - 58));
            if (GUILayout.Button(label, fieldSource == choice.Id ? skin.Selected : skin.Row, GUILayout.Height(height))) fieldSource = choice.Id;
        }
        if (matching.Count == 0) GUILayout.Label("No saved preset matches that search.", skin.Muted);
        else if (choices.Count > matching.Count) GUILayout.Label("Showing up to 12 matches. Search to narrow the list.", skin.Muted);
    }

    void DrawWorldMarkers(RaidSkin skin)
    {
        var camera = raidCamera;
        if (camera == null) return;
        if (showVanillaSpawns)
        {
            foreach (var marker in vanillaBots.Take(500))
                if (marker != null) DrawNativeMarker(camera, marker.transform.position, "B", skin.NativeBot);
            foreach (var marker in vanillaLoot.Take(500))
                if (marker != null) DrawNativeMarker(camera, marker.transform.position, "L", skin.NativeLoot);
        }
        foreach (var point in raidPoints) DrawCustomMarker(camera, point, skin);
        DrawGizmoHandle(camera, skin);
        if (!raidCursorVisible)
        {
            var center = new Rect(Screen.width / 2f - 10, Screen.height / 2f - 10, 20, 20);
            GUI.Label(center, "+", skin.Section);
        }
        else if ((raidTool == RaidTool.Loot || raidTool == RaidTool.Bot || raidTool == RaidTool.Move) && PointerInRaidViewport())
        {
            if (Physics.Raycast(camera.ScreenPointToRay(Input.mousePosition), out var hit, 3000f, ~0, QueryTriggerInteraction.Ignore))
                DrawNativeMarker(camera, hit.point, "+", skin.ChosenMarker);
        }
    }

    void DrawNativeMarker(Camera camera, Vector3 world, string text, GUIStyle style)
    {
        if ((world - camera.transform.position).sqrMagnitude > 400f * 400f) return;
        var screen = camera.WorldToScreenPoint(world);
        if (screen.z <= 0 || screen.x < RaidLeftWidth() + 36 || screen.x > Screen.width - RaidRightWidth() - 36 || screen.y < 42 || screen.y > Screen.height - 118) return;
        GUI.Box(new Rect(screen.x - 9, Screen.height - screen.y - 9, 18, 18), text, style);
    }

    void DrawCustomMarker(Camera camera, RaidPoint point, RaidSkin skin)
    {
        var screen = camera.WorldToScreenPoint(point.Position);
        if (screen.z <= 0 || screen.x < RaidLeftWidth() + 35 || screen.x > Screen.width - RaidRightWidth() - 35 || screen.y < 45 || screen.y > Screen.height - 118) return;
        var text = (point.Kind == "bot" ? "BOT  " : "LOOT  ") + point.Name;
        var style = selectedPoint?.Id == point.Id ? skin.ChosenMarker : skin.Marker;
        var height = Mathf.Max(35f, style.CalcHeight(new GUIContent(text), 142f));
        var rect = new Rect(screen.x - 75, Screen.height - screen.y - height - 10, 150, height);
        if (raidCursorVisible && raidTool == RaidTool.Select)
        {
            if (GUI.Button(rect, text, style)) SelectRaidPoint(point);
        }
        else GUI.Box(rect, text, style);
    }

    void DrawGizmoHandle(Camera camera, RaidSkin skin)
    {
        if (selectedPoint == null) return;
        var screen = camera.WorldToScreenPoint(selectedPoint.Position + Vector3.up * .78f);
        if (screen.z <= 0 || screen.x < RaidLeftWidth() + 35 || screen.x > Screen.width - RaidRightWidth() - 35) return;
        GUI.Box(new Rect(screen.x - 14, Screen.height - screen.y - 14, 28, 28), "Y", skin.ChosenMarker);
        if (selectedPoint.Kind == "loot" && selectedPoint.UseGravity && !selectedPoint.SurfaceY.HasValue)
            GUI.Label(new Rect(screen.x + 20, Screen.height - screen.y - 10, 170, 42), "NO SURFACE BELOW", skin.Section);
    }

    void DrawRaidViewportStatus(RaidSkin skin)
    {
        var left = RaidLeftWidth() + 38f;
        var right = RaidRightWidth() + 38f;
        var width = Screen.width - left - right;
        if (width < 220) return;
        GUI.Box(new Rect(left, Screen.height - 81, width, 59), GUIContent.none, skin.Panel);
        GUI.Label(new Rect(left + 13, Screen.height - 76, width - 26, 19), raidCursorVisible ? "CURSOR MODE  •  CAMERA LOCKED" : "FREE CAMERA  •  MIDDLE MOUSE FOR CURSOR", skin.Section);
        GUI.Label(new Rect(left + 13, Screen.height - 57, width - 26, 33), raidStatus, skin.Body);
        if (showVanillaSpawns) GUI.Label(new Rect(left + 13, 119, width - 26, 21), "VANILLA MARKERS  /  " + vanillaBots.Length + " BOT · " + vanillaLoot.Length + " LOOT   •   VIEW ONLY", skin.Muted);
    }
}
