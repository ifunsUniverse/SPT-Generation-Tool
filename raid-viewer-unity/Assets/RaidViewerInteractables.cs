using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    // Browser for native interactable loot containers discovered in the loaded map. Types come from
    // the map's own LootableContainer components, not a fixed list; thumbnails render lazily.
    public sealed partial class RaidViewer
    {
        sealed class InteractableType
        {
            public string key, name, category, sceneName, componentPathId;
            public NativeObjectRuntime container, visual;
            public int instances, renderers, drawers;
            public Texture2D thumbnail;
            public bool thumbnailFailed;
        }

        static readonly string[] InteractableCategories = { "All", "Bags", "Safes", "Weapon crates", "Ammo & grenades", "Medical", "Technical & tools",
            "Filing cabinets & drawers", "Jackets & clothing", "Cash registers", "Computers", "Rations & supplies", "Crates & boxes", "Bodies", "Supply drops", "Other" };
        readonly List<InteractableType> interactableTypes = new List<InteractableType>();
        bool interactableBrowserOpen;
        string interactableSearch = "", interactableCategory = "All";
        InteractableType selectedInteractable;
        Vector2 interactableScroll;
        Camera thumbnailCamera;
        RenderTexture thumbnailTarget;
        const int ThumbnailLayer = 30;
        static readonly Regex InstanceSuffix = new Regex(@"(\s*\(\d+\))+$|[_ ]\d+$", RegexOptions.Compiled);

        static string InteractableCategory(string name)
        {
            var n = name.ToLowerInvariant();
            if (n.Contains("corpse") || n.Contains("body")) return "Bodies";
            if (n.Contains("airdrop") || n.Contains("air_drop")) return "Supply drops";
            if (n.Contains("safe")) return "Safes";
            if (n.Contains("jacket") || n.Contains("cloth") || n.Contains("coat")) return "Jackets & clothing";
            if (n.Contains("cash") || n.Contains("cush") || n.Contains("register")) return "Cash registers";
            if (n.Contains("weapon") || n.Contains("wpn") || n.Contains("gun") || n.Contains("rifle")) return "Weapon crates";
            if (n.Contains("ammo") || n.Contains("grenade")) return "Ammo & grenades";
            if (n.Contains("med") || n.Contains("medic") || n.Contains("first_aid") || n.Contains("aid")) return "Medical";
            if (n.Contains("tool") || n.Contains("tech") || n.Contains("electr")) return "Technical & tools";
            if (n.Contains("drawer") || n.Contains("file") || n.Contains("filing") || n.Contains("cabinet")) return "Filing cabinets & drawers";
            if (n.Contains("pc") || n.Contains("computer") || n.Contains("server")) return "Computers";
            if (n.Contains("ration") || n.Contains("food") || n.Contains("supply")) return "Rations & supplies";
            if (n.Contains("bag") || n.Contains("duffle") || n.Contains("duffel") || n.Contains("sport")) return "Bags";
            if (n.Contains("crate") || n.Contains("box") || n.Contains("case")) return "Crates & boxes";
            return "Other";
        }

        // Called after loot container verification; groups every cloneable container instance by native type.
        void IndexInteractableTypes()
        {
            foreach (var type in interactableTypes) if (type.thumbnail != null) Destroy(type.thumbnail);
            interactableTypes.Clear(); selectedInteractable = null;
            foreach (var group in lootContainerByRoot.Select(entry => (visual: nativeObjects.TryGetValue(entry.Key, out var v) ? v : null, container: entry.Value))
                         .Where(pair => pair.visual?.transform != null)
                         .GroupBy(pair => InstanceSuffix.Replace(pair.visual.info.name ?? "", ""), StringComparer.OrdinalIgnoreCase))
            {
                var first = group.First();
                var label = string.IsNullOrWhiteSpace(group.Key) ? first.visual.info.name : group.Key;
                var drawerCount = cabinetDrawersByRoot.TryGetValue(first.visual.key, out var drawers) ? drawers.Length : 0;
                if (drawerCount > 0) label = "Filing cabinet (" + drawerCount + " drawers)";
                interactableTypes.Add(new InteractableType
                {
                    key = first.container.key, name = label, category = InteractableCategory(label + " " + first.container.info.name),
                    sceneName = first.visual.sceneName, componentPathId = LootContainerComponent(first.container)?.pathId ?? "",
                    container = first.container, visual = first.visual, instances = group.Count(), drawers = drawerCount,
                    renderers = first.visual.transform.GetComponentsInChildren<MeshRenderer>(true).Length
                });
            }
            interactableTypes.Sort((a, b) => string.Compare(a.name, b.name, StringComparison.OrdinalIgnoreCase));
            AddDiagnostic("Discovered " + interactableTypes.Count + " native interactable container types (" + lootContainerByRoot.Count + " instances) on this map.");
        }

        void OpenInteractableBrowser()
        {
            SetInteractionMode(true);
            interactableBrowserOpen = true; sceneBrowserOpen = false;
        }

        // Renders one thumbnail by briefly cloning the visual onto an isolated layer far from the map.
        void RenderThumbnail(InteractableType type)
        {
            if (type.thumbnail != null || type.thumbnailFailed) return;
            GameObject clone = null;
            try
            {
                if (thumbnailCamera == null)
                {
                    thumbnailCamera = new GameObject("Interactable thumbnail camera").AddComponent<Camera>();
                    thumbnailCamera.enabled = false;
                    thumbnailCamera.cullingMask = 1 << ThumbnailLayer;
                    thumbnailCamera.clearFlags = CameraClearFlags.SolidColor;
                    thumbnailCamera.backgroundColor = new Color(.09f, .11f, .12f);
                    thumbnailCamera.fieldOfView = 30f;
                    thumbnailTarget = new RenderTexture(128, 128, 16);
                    thumbnailCamera.targetTexture = thumbnailTarget;
                }
                clone = Instantiate(type.visual.transform.gameObject, new Vector3(0, -20000, 0), type.visual.transform.rotation);
                foreach (var part in clone.GetComponentsInChildren<Transform>(true)) part.gameObject.layer = ThumbnailLayer;
                var renderers = clone.GetComponentsInChildren<Renderer>();
                if (renderers.Length == 0) { type.thumbnailFailed = true; return; }
                var bounds = renderers[0].bounds;
                foreach (var renderer in renderers.Skip(1)) bounds.Encapsulate(renderer.bounds);
                var radius = Mathf.Max(.1f, bounds.extents.magnitude);
                var direction = new Vector3(-1f, .7f, -1f).normalized;
                thumbnailCamera.transform.position = bounds.center + direction * radius / Mathf.Sin(15f * Mathf.Deg2Rad);
                thumbnailCamera.transform.LookAt(bounds.center);
                thumbnailCamera.nearClipPlane = .05f; thumbnailCamera.farClipPlane = radius * 10f + 10f;
                thumbnailCamera.Render();
                var previous = RenderTexture.active;
                RenderTexture.active = thumbnailTarget;
                type.thumbnail = new Texture2D(128, 128, TextureFormat.RGB24, false);
                type.thumbnail.ReadPixels(new Rect(0, 0, 128, 128), 0, 0);
                type.thumbnail.Apply(false, true);
                RenderTexture.active = previous;
            }
            catch (Exception error) { type.thumbnailFailed = true; AddDiagnostic("Thumbnail unavailable for " + type.name + ": " + error.Message); }
            finally { if (clone != null) DestroyImmediate(clone); }
        }

        IEnumerable<InteractableType> FilteredInteractables() => interactableTypes.Where(type =>
            (interactableCategory == "All" || type.category == interactableCategory) &&
            (string.IsNullOrEmpty(interactableSearch) || type.name.IndexOf(interactableSearch, StringComparison.OrdinalIgnoreCase) >= 0 ||
             type.category.IndexOf(interactableSearch, StringComparison.OrdinalIgnoreCase) >= 0));

        void SpawnInteractable(InteractableType type)
        {
            if (type == null) return;
            CloneLootContainer(type.container);
            interactableBrowserOpen = false;
            AddDiagnostic("Spawned " + type.name + " as an added environment container.");
        }

        GUIStyle interactableChip, interactableChipSelected, interactableSearchField, interactableTile, interactableTileSelected;
        GUIStyle interactableScrollTrack, interactableScrollThumb;

        void EnsureInteractableStyles()
        {
            if (interactableChip != null) return;
            interactableChip = new GUIStyle(editorButtonStyle)
            {
                padding = new RectOffset(5, 5, 1, 1), border = new RectOffset(), wordWrap = true,
            };
            interactableChipSelected = new GUIStyle(interactableChip) { fontStyle = FontStyle.Bold };
            interactableChipSelected.normal.background = hierarchyActiveTexture;
            interactableChipSelected.normal.textColor = EditorGreen;
            interactableChipSelected.hover.background = ColorTexture(new Color32(69, 87, 63, 255));
            interactableChipSelected.hover.textColor = EditorGreen;
            interactableChipSelected.active.background = interactableChipSelected.hover.background;
            interactableChipSelected.active.textColor = EditorGreen;
            interactableChipSelected.focused.background = hierarchyActiveTexture;
            interactableChipSelected.focused.textColor = EditorGreen;
            interactableTile = new GUIStyle(editorButtonStyle);
            interactableTileSelected = new GUIStyle(interactableChipSelected);
            interactableSearchField = new GUIStyle(hierarchySearchStyle)
            {
                padding = new RectOffset(10, 10, 7, 4), alignment = TextAnchor.MiddleLeft,
            };
            interactableScrollTrack = new GUIStyle { fixedWidth = 9 };
            interactableScrollTrack.normal.background = editorFieldTexture;
            interactableScrollThumb = new GUIStyle { fixedWidth = 7, fixedHeight = 36 };
            interactableScrollThumb.normal.background = ColorTexture(new Color32(87, 108, 83, 255));
            interactableScrollThumb.hover.background = ColorTexture(new Color32(123, 147, 113, 255));
            interactableScrollThumb.active.background = editorSaveTexture;
        }

        void DrawInteractableBrowser()
        {
            if (!interactableBrowserOpen) return;
            EnsureInteractableStyles();
            const float margin = 16f, footerHeight = 63f, chipHeight = 28f, gap = 6f;
            var width = Mathf.Min(820f, Screen.width - margin * 2);
            var height = Mathf.Min(720f, Screen.height - 145f);
            var rect = new Rect((Screen.width - width) / 2f, 108, width, height);
            var footerTop = rect.yMax - footerHeight;
            var left = rect.x + margin;
            var innerWidth = width - margin * 2;
            GUI.Box(rect, GUIContent.none, editorDockStyle);
            GUI.DrawTexture(new Rect(rect.x, rect.y, width, 1), hierarchyActiveTexture);
            GUI.Label(new Rect(left, rect.y + 12, innerWidth - 84, 28), "Interactable Objects", titleStyle);
            GUI.Label(new Rect(left, rect.y + 41, innerWidth, 19),
                interactableTypes.Count + " native types on this map  /  Spawned copies are editor drafts", editorLabelStyle);
            if (GUI.Button(new Rect(rect.xMax - margin - 70, rect.y + 15, 70, 27), "Close", interactableChip))
                interactableBrowserOpen = false;

            var searchRect = new Rect(left, rect.y + 69, innerWidth, 31);
            GUI.SetNextControlName("interactable-browser-search");
            var search = GUI.TextField(searchRect, interactableSearch, interactableSearchField);
            if (search.Length == 0 && GUI.GetNameOfFocusedControl() != "interactable-browser-search")
                GUI.Label(new Rect(searchRect.x + 8, searchRect.y + 6, searchRect.width - 16, 18), "Search objects...", editorLabelStyle);

            var chipCols = Mathf.Clamp(Mathf.FloorToInt((innerWidth + gap) / (120f + gap)), 2, 6);
            var chipWidth = Mathf.Floor((innerWidth - (chipCols - 1) * gap) / chipCols);
            const string shortCabinets = "Cabinets & drawers";
            var category = interactableCategory;
            var chipsTop = searchRect.yMax + 10f;
            for (var i = 0; i < InteractableCategories.Length; i++)
            {
                var value = InteractableCategories[i];
                var chip = new Rect(left + i % chipCols * (chipWidth + gap), chipsTop + i / chipCols * (chipHeight + gap), chipWidth, chipHeight);
                var label = value == "Filing cabinets & drawers" ? shortCabinets : value;
                if (GUI.Button(chip, new GUIContent(label, value), value == category ? interactableChipSelected : interactableChip))
                    category = value;
            }
            if (search != interactableSearch || category != interactableCategory)
            {
                interactableSearch = search;
                interactableCategory = category;
                interactableScroll = Vector2.zero;
                selectedInteractable = null;
            }
            var matches = FilteredInteractables().ToList();
            var gridTop = chipsTop + Mathf.CeilToInt(InteractableCategories.Length / (float)chipCols) * (chipHeight + gap) + 7;
            var scrollRect = new Rect(left, gridTop, innerWidth - 16, Mathf.Max(1f, footerTop - gridTop - 10));
            const float gridGap = 10f;
            var columns = Mathf.Clamp(Mathf.FloorToInt((scrollRect.width + gridGap) / (125f + gridGap)), 2, 5);
            var tileWidth = Mathf.Floor((scrollRect.width - (columns - 1) * gridGap) / columns);
            var tileHeight = Mathf.Min(153f, tileWidth + 18f);
            var rows = Mathf.CeilToInt(matches.Count / (float)columns);
            var contentHeight = Mathf.Max(0f, rows * (tileHeight + gridGap) - gridGap);
            var maxScroll = Mathf.Max(0f, contentHeight - scrollRect.height);
            // The content is exactly the viewport width; scroll only on the vertical axis.
            interactableScroll.x = 0;
            interactableScroll.y = Mathf.Clamp(interactableScroll.y, 0, maxScroll);
            if (maxScroll > 0)
            {
                interactableScroll.y = GUI.VerticalSlider(
                    new Rect(scrollRect.xMax + 7, scrollRect.y, 9, scrollRect.height),
                    interactableScroll.y, 0, maxScroll, interactableScrollTrack, interactableScrollThumb);
            }
            interactableScroll = GUI.BeginScrollView(scrollRect, interactableScroll,
                new Rect(0, 0, scrollRect.width, Mathf.Max(scrollRect.height, contentHeight)),
                false, false, GUIStyle.none, GUIStyle.none);
            var rendered = false;
            for (var i = 0; i < matches.Count; i++)
            {
                var type = matches[i];
                var tile = new Rect(i % columns * (tileWidth + gridGap), i / columns * (tileHeight + gridGap), tileWidth, tileHeight);
                if (!rendered && Event.current.type == EventType.Repaint && type.thumbnail == null && !type.thumbnailFailed &&
                    tile.yMax >= interactableScroll.y && tile.y <= interactableScroll.y + scrollRect.height)
                {
                    RenderThumbnail(type);
                    rendered = true;
                }
                var selected = selectedInteractable == type;
                if (GUI.Button(tile, new GUIContent(string.Empty, type.name), selected ? interactableTileSelected : interactableTile))
                    selectedInteractable = type;
                const float inset = 6f;
                var picture = new Rect(tile.x + inset, tile.y + inset, tile.width - 2 * inset, tile.height - 42);
                if (type.thumbnail != null) GUI.DrawTexture(picture, type.thumbnail, ScaleMode.ScaleToFit);
                else GUI.Label(picture, type.thumbnailFailed ? "No preview" : "Loading preview...", editorLabelStyle);
                if (selected) GUI.DrawTexture(new Rect(tile.x + 2, tile.y + 2, tile.width - 4, 2), editorSaveTexture);
                GUI.Label(new Rect(tile.x + inset, tile.yMax - 34, tile.width - 2 * inset, 30), type.name, mutedStyle);
            }
            if (matches.Count == 0) GUI.Label(new Rect(0, 12, scrollRect.width, 25), "No objects match your filters.", editorLabelStyle);
            GUI.EndScrollView();

            GUI.DrawTexture(new Rect(rect.x, footerTop, rect.width, 1), editorRuleTexture);
            var typeToSpawn = selectedInteractable;
            var buttonWidth = Mathf.Min(148f, width / 3f);
            var spawnRect = new Rect(rect.xMax - margin - buttonWidth, footerTop + 12, buttonWidth, 38);
            var detailWidth = spawnRect.x - left - margin;
            GUI.Label(new Rect(left, footerTop + 6, detailWidth, 26), typeToSpawn?.name ?? "Select an object", editorBrandStyle);
            GUI.Label(new Rect(left, footerTop + 33, detailWidth, 17), typeToSpawn == null
                ? "Choose a card to enable spawning."
                : typeToSpawn.drawers > 0 ? "Spawns the complete filing cabinet, including all drawers."
                : typeToSpawn.category + "  /  Spawns a copy in front of the camera", editorLabelStyle);
            var wasEnabled = GUI.enabled;
            GUI.enabled = wasEnabled && typeToSpawn != null;
            var spawn = GUI.Button(spawnRect, "Spawn Object", typeToSpawn == null ? interactableChip : editorSaveStyle);
            GUI.enabled = wasEnabled;
            if (spawn) SpawnInteractable(typeToSpawn);
        }

        void ClearInteractables()
        {
            foreach (var type in interactableTypes) if (type.thumbnail != null) Destroy(type.thumbnail);
            interactableTypes.Clear(); selectedInteractable = null; interactableBrowserOpen = false;
        }
    }
}
