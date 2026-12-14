using System;
using System.Globalization;
using System.Linq;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        bool lootGroupRequested, lootGroupChoices, lootGroupSettings, lootGroupConfirmDelete;
        string lootGroupName = "";

        void ResetLootGroupControls()
        {
            lootGroupRequested = lootGroupChoices = lootGroupSettings = lootGroupConfirmDelete = lootGroupCreating = false;
            lootGroupName = "";
        }

        void DrawLootGroupSwitch(PlacementMirror point)
        {
            var on = lootGroupRequested || !string.IsNullOrEmpty(point.placementGroupId);
            var next = InspectorToggle("Part of a loot group", on);
            if (next != on) ToggleLootGroup(point, next);
        }

        void ToggleLootGroup(PlacementMirror point, bool active)
        {
            ResetLootGroupControls();
            lootGroupRequested = active;
            if (!active && !string.IsNullOrEmpty(point.placementGroupId))
            {
                point.placementGroupId = "";
                QueueEvent("set", point.id, "placementGroupId", "");
            }
        }

        void JoinLootGroup(PlacementMirror point, GroupMirror group)
        {
            lootGroupRequested = true;
            lootGroupChoices = lootGroupSettings = lootGroupConfirmDelete = lootGroupCreating = false;
            QueueEvent("set", point.id, "placementGroupId", group.id);
        }

        void CreateLootGroup(PlacementMirror point, string name)
        {
            QueueEvent("loot-group-create", point.id, "", name.Trim());
            lootGroupName = "";
            lootGroupCreating = false;
        }

        bool LootGroupCardOpen(PlacementMirror point) => lootGroupRequested ||
            (packMirror.groups ?? Array.Empty<GroupMirror>()).Any(group => group.id == point.placementGroupId);

        void TestLootGroup(Command command)
        {
            var point = (packMirror.points ?? Array.Empty<PlacementMirror>()).FirstOrDefault(item => item.id == selectedId && item.kind == "loot");
            if (point == null) throw new InvalidOperationException("Choose a loot point first.");
            if (command.kind == "on" || command.kind == "off") ToggleLootGroup(point, command.kind == "on");
            else if (command.kind == "create" && LootGroupCardOpen(point)) CreateLootGroup(point, command.payload);
            else if (command.kind == "join" && LootGroupCardOpen(point))
            {
                var group = (packMirror.groups ?? Array.Empty<GroupMirror>()).FirstOrDefault(item => item.name == command.payload);
                if (group == null) throw new InvalidOperationException("Group is not in the selector.");
                JoinLootGroup(point, group);
            }
            else if (command.kind != "report") throw new InvalidOperationException("Group card must be open.");
            var assigned = (packMirror.groups ?? Array.Empty<GroupMirror>()).FirstOrDefault(item => item.id == point.placementGroupId);
            var members = assigned == null ? 0 : (packMirror.points ?? Array.Empty<PlacementMirror>()).Count(member => member.placementGroupId == assigned.id);
            AddDiagnostic("LootGroup " + (LootGroupCardOpen(point) ? "open" : "closed") + " | " + (assigned?.name ?? "unassigned") + " | " + members);
        }

        void DrawLootGroupCard(PlacementMirror point)
        {
            var groups = packMirror.groups ?? Array.Empty<GroupMirror>();
            var assigned = groups.FirstOrDefault(group => group.id == point.placementGroupId);
            if (!LootGroupCardOpen(point)) return;
            BeginInspectorCard("Loot Group");
            if (groups.Length > 0)
            {
                if (InspectorAction((assigned == null ? "Choose existing group" : "Group: " + assigned.name) + (lootGroupChoices ? "  \u25B4" : "  \u25BE")))
                    lootGroupChoices = !lootGroupChoices;
                if (lootGroupChoices)
                    foreach (var group in groups.OrderBy(group => group.name, StringComparer.OrdinalIgnoreCase))
                        if (InspectorChoiceButton(group.name, group.id == assigned?.id)) JoinLootGroup(point, group);
            }
            if (assigned != null && InspectorAction(lootGroupCreating ? "Cancel new group" : "New group for this point"))
                lootGroupCreating = !lootGroupCreating;
            if (assigned == null || lootGroupCreating)
                DrawNewLootGroup(point, groups);
            if (assigned != null)
            {
                EditField(point, "Weight within group", "placementWeight", point.placementWeight.ToString(CultureInfo.InvariantCulture));
                var members = (packMirror.points ?? Array.Empty<PlacementMirror>()).Count(member => member.kind == "loot" && member.placementGroupId == assigned.id);
                if (InspectorAction("Group settings  \u2022  " + members + (members == 1 ? " point" : " points") + (lootGroupSettings ? "  \u25B4" : "  \u25BE")))
                    lootGroupSettings = !lootGroupSettings;
                if (lootGroupSettings) DrawInlineGroupSettings(assigned);
            }
            EndHierarchyCard();
        }

        bool lootGroupCreating;

        void DrawNewLootGroup(PlacementMirror point, GroupMirror[] groups)
        {
            GUILayout.Label("NEW GROUP NAME", mutedStyle);
            GUI.SetNextControlName("field-new-loot-group");
            lootGroupName = GUILayout.TextField(lootGroupName, 100, fieldStyle);
            var name = lootGroupName.Trim();
            var duplicate = groups.Any(group => string.Equals(group.name, name, StringComparison.OrdinalIgnoreCase));
            if (duplicate) GUILayout.Label("That name already exists. Choose it above.", mutedStyle);
            var wasEnabled = GUI.enabled;
            GUI.enabled = wasEnabled && name.Length > 0 && !duplicate && groups.Length < 200;
            if (ToolButton("Create and join", false, GUILayout.ExpandWidth(true))) CreateLootGroup(point, name);
            GUI.enabled = wasEnabled;
        }

        void DrawInlineGroupSettings(GroupMirror group)
        {
            var nameKey = "inline-group:" + group.id + ":name";
            var name = fieldDrafts.TryGetValue(nameKey, out var text) ? text : group.name;
            GUILayout.Label("GROUP NAME", mutedStyle);
            GUI.SetNextControlName("field-" + nameKey);
            var next = GUILayout.TextField(name ?? "", 100, fieldStyle);
            if (next != name) { fieldDrafts[nameKey] = next; QueueEvent("group-set", group.id, "name", next); }
            var enabled = InspectorToggle("Group enabled", group.enabled);
            if (enabled != group.enabled) QueueEvent("group-set", group.id, "enabled", enabled ? "true" : "false");
            GUILayout.BeginHorizontal();
            GUILayout.Label("Group activation chance", mutedStyle);
            GUILayout.FlexibleSpace();
            GUILayout.Label(group.probability.ToString("0") + "%", lootAccentStyle);
            GUILayout.EndHorizontal();
            var chance = Mathf.Round(GUILayout.HorizontalSlider(group.probability, 0, 100));
            if (!Mathf.Approximately(chance, group.probability)) QueueEvent("group-set", group.id, "probability", chance.ToString(CultureInfo.InvariantCulture));
            if (ToolButton("Test 10,000 rolls")) QueueEvent("group-simulate", group.id, "", "10000");
            if (lootGroupConfirmDelete)
            {
                GUILayout.Label("This removes the group from every member. Points will spawn independently.", mutedStyle);
                if (ToolButton("Confirm delete group")) { lootGroupConfirmDelete = false; QueueEvent("group-delete", group.id); }
                if (ToolButton("Keep group")) lootGroupConfirmDelete = false;
            }
            else if (ToolButton("Delete group")) lootGroupConfirmDelete = true;
        }
    }
}

