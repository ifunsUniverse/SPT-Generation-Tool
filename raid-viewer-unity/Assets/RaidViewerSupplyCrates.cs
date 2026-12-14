using System;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        static readonly (string key, string label, string template)[] SupplyCrateTypes = {
            ("medical", "Medical", "5d6fe50986f77449d97f7463"),
            ("technical", "Technical", "5d6fd45b86f774317075ed43"),
            ("ration", "Ration", "5d6fd13186f77424ad2a8c69")
        };

        string SupplyCrateType(AddedEnvironmentMirror entry)
        {
            if (entry == null || !HasContainerSettings(entry.container) ||
                !nativeObjects.TryGetValue(NativeKey(entry.sceneIndex, entry.transform), out var source)) return "";
            var root = ContainerVisualRoot(source);
            if (root == null || root.info.transform != entry.visualTransform ||
                !string.Equals(InstanceSuffix.Replace(root.info.name ?? "", ""), "container_supplyBox_opened", StringComparison.OrdinalIgnoreCase))
                return "";
            var part = LootContainerComponent(source);
            if (part == null || part.pathId != entry.container.componentPathId) return "";
            var original = Array.Find(SupplyCrateTypes, type => type.template == part.container?.template);
            if (original.key == null) return "";
            return Array.Exists(SupplyCrateTypes, type => type.key == entry.container.crateType) ? entry.container.crateType : original.key;
        }

        bool SetSupplyCrateType(AddedEnvironmentMirror entry, string type)
        {
            if (SupplyCrateType(entry).Length == 0 || !Array.Exists(SupplyCrateTypes, option => option.key == type)) return false;
            if (entry.container.crateType == type) return true;
            entry.container.crateType = type;
            UpdateAddedEnvironment(entry);
            return true;
        }

        void DrawSupplyCrateType(AddedEnvironmentMirror entry)
        {
            var current = SupplyCrateType(entry);
            if (current.Length == 0) return;
            BeginInspectorCard("Supply crate type");
            foreach (var type in SupplyCrateTypes)
                if (InspectorChoiceButton(type.label, current == type.key)) SetSupplyCrateType(entry, type.key);
            GUILayout.Label("The type sets the native loot pool for Vanilla and Hybrid. Custom uses your item list.", mutedStyle);
            EndHierarchyCard();
        }

        void TestSupplyCrateType(Command command)
        {
            if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1")
                throw new InvalidOperationException("Test input is disabled.");
            var id = string.IsNullOrEmpty(command.id) ? selectedAddedId : command.id;
            if (string.IsNullOrEmpty(id) || !addedObjects.TryGetValue(id, out var added) || SupplyCrateType(added.data).Length == 0)
                throw new InvalidOperationException("Select a placed supply crate.");
            if (!string.IsNullOrEmpty(command.kind) && !SetSupplyCrateType(added.data, command.kind))
                throw new InvalidOperationException("Unknown supply crate type.");
            SelectAdded(id);
        }

        string SelectedSupplyCrateType() => !string.IsNullOrEmpty(selectedAddedId) &&
            addedObjects.TryGetValue(selectedAddedId, out var added) ? SupplyCrateType(added.data) : "";
    }
}
