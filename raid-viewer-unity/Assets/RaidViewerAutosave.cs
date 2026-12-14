using System;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        enum AutosaveDialog { None, Offer, Interval, Saving, Error }
        static readonly int[] autosaveIntervals = { 1, 3, 5, 10, 15, 30 };
        const string AutosavePreference = "raid.editor.autosave.minutes";
        AutosaveDialog autosaveDialog;
        string autosavePack = "", autosaveRequest = "", autosaveError = "", autosavedPack = "";
        float? autosaveDirtySince;
        float autosaveStarted;
        bool autosaveOffered, autosaveReady, autosaveOK, autosaveTesting;
        int autosaveChoice = 5, autosaveTestMinutes;
        bool AutosaveModalOpen => autosaveDialog != AutosaveDialog.None;
        int AutosaveMinutes => autosaveTesting ? autosaveTestMinutes : Mathf.Clamp(PlayerPrefs.GetInt(AutosavePreference, 0), 0, 30);

        void ResetAutosave()
        {
            if (autosaveRequest.Length != 0) requestCallbacks.Remove(autosaveRequest);
            autosavePack = autosaveRequest = autosavedPack = "";
            autosaveDirtySince = null;
            autosaveOffered = autosaveReady = false;
            autosaveDialog = AutosaveDialog.None;
        }

        void UpdateAutosave()
        {
            if (state != "loaded" || !workspaceActive || string.IsNullOrEmpty(packMirror?.id))
            { if (autosavePack.Length != 0) ResetAutosave(); return; }
            if (autosavePack != packMirror.id) { ResetAutosave(); autosavePack = packMirror.id; }
            var now = Time.realtimeSinceStartup;
            if (autosaveDialog == AutosaveDialog.Saving)
            {
                var elapsed = now - autosaveStarted;
                if (!autosaveReady && autosaveRequest.Length == 0 && elapsed >= .15f)
                {
                    var id = packMirror.id;
                    autosaveRequest = Request("autosave", new RequestArgs { id = id, mapId = packMirror.mapId }, reply =>
                    {
                        if (autosaveDialog != AutosaveDialog.Saving || packMirror.id != id) return;
                        autosaveOK = reply.ok;
                        autosaveError = reply.error ?? "";
                        autosaveReady = true;
                    });
                }
                if (!autosaveReady && elapsed >= 90f)
                {
                    requestCallbacks.Remove(autosaveRequest);
                    autosaveOK = false; autosaveReady = true;
                    autosaveError = "The Generation Tool did not confirm the save. You can keep editing or use Save Pack.";
                }
                if (autosaveReady && elapsed >= .75f)
                {
                    autosaveRequest = "";
                    autosaveDialog = autosaveOK ? AutosaveDialog.None : AutosaveDialog.Error;
                    autosaveDirtySince = packMirror.dirty ? (float?)now : null;
                    if (autosaveOK)
                    {
                        autosavedPack = packMirror.id;
                        uiNotice = "Draft autosaved locally. Save Pack to publish to SPT.";
                        uiNoticeUntil = now + 4f;
                    }
                }
                return;
            }
            if (!packMirror.dirty) { autosaveDirtySince = null; return; }
            if (!autosaveDirtySince.HasValue) autosaveDirtySince = now;
            if (EditorModalOpen || requestCallbacks.Count != 0 || menuBusy.Length != 0 || openToolbarMenu.Length != 0 ||
                itemBrowserOpen || sceneBrowserOpen || interactableBrowserOpen || settingsOpen || HierarchyContextOpen ||
                dragging || Input.GetMouseButton(0) || Input.GetMouseButton(1) || (!autosaveTesting && !Application.isFocused)) return;
            var minutes = AutosaveMinutes;
            if (now - autosaveDirtySince.Value < (minutes > 0 ? minutes * 60f : 300f)) return;
            if (minutes > 0)
            {
                autosaveStarted = now; autosaveReady = false; autosaveRequest = ""; autosaveError = "";
                OpenAutosave(AutosaveDialog.Saving);
            }
            else if (!autosaveOffered) { autosaveOffered = true; OpenAutosave(AutosaveDialog.Offer); }
        }

        void OpenAutosave(AutosaveDialog dialog)
        {
            autosaveDialog = dialog;
            if (cameraControl) SetNavigation(false);
        }

        void ChooseAutosave()
        {
            autosaveChoice = AutosaveMinutes > 0 ? AutosaveMinutes : 5;
            OpenAutosave(AutosaveDialog.Interval);
        }

        void SetAutosave(int minutes)
        {
            if (autosaveTesting) autosaveTestMinutes = minutes;
            else { PlayerPrefs.SetInt(AutosavePreference, minutes); PlayerPrefs.Save(); }
            autosaveDirtySince = packMirror.dirty ? (float?)Time.realtimeSinceStartup : null;
            autosaveOffered = true;
            autosaveDialog = AutosaveDialog.None;
        }

        void DismissAutosave()
        {
            if (autosaveDialog == AutosaveDialog.Saving) return;
            if (autosaveDialog == AutosaveDialog.Error) autosaveDirtySince = Time.realtimeSinceStartup;
            autosaveDialog = AutosaveDialog.None;
        }

        void DrawAutosaveSettings()
        {
            GUILayout.Label("DRAFT AUTOSAVE", editorSectionStyle);
            GUILayout.Label(AutosaveMinutes > 0 ? "Every " + AutosaveMinutes + " min while there are unsaved edits." :
                "Off. The editor can remind you after five minutes.", mutedStyle);
            GUILayout.BeginHorizontal();
            if (ToolButton(AutosaveMinutes > 0 ? "Change interval" : "Set up AutoSave")) ChooseAutosave();
            if (AutosaveMinutes > 0 && ToolButton("Turn off")) SetAutosave(0);
            GUILayout.EndHorizontal();
            GUILayout.Space(8);
        }

        void DrawAutosaveDialog()
        {
            GUI.enabled = true;
            GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), menuShadeTexture);
            var w = Mathf.Min(520f, Screen.width - 30f);
            var h = Mathf.Min(245f, Screen.height - 22f);
            GUILayout.BeginArea(new Rect((Screen.width - w) * .5f, (Screen.height - h) * .5f, w, h), menuPanelStyle);
            switch (autosaveDialog)
            {
                case AutosaveDialog.Saving:
                    GUILayout.Label("AUTOSAVING DRAFT", titleStyle);
                    GUILayout.Label("Writing your changes locally. Editing will resume when the save finishes.", menuTextStyle);
                    GUILayout.Space(14);
                    var track = GUILayoutUtility.GetRect(1f, 7f, GUILayout.ExpandWidth(true));
                    if (Event.current.type == EventType.Repaint)
                    {
                        GUI.DrawTexture(track, editorRuleTexture);
                        var bar = track; bar.width *= .25f;
                        bar.x += (track.width - bar.width) * Mathf.PingPong((Time.realtimeSinceStartup - autosaveStarted) * 1.65f, 1f);
                        GUI.DrawTexture(bar, editorSaveTexture);
                    }
                    break;
                case AutosaveDialog.Offer:
                    GUILayout.Label("UNSAVED CHANGES", titleStyle);
                    GUILayout.Label("Hey, you haven't saved in five minutes. Would you like to enable AutoSave?", menuTextStyle);
                    GUILayout.Label("AutoSave keeps a local draft. Only Save Pack publishes to SPT.", mutedStyle);
                    GUILayout.FlexibleSpace(); GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Yes, set it up", menuSelectedStyle, GUILayout.Height(36))) ChooseAutosave();
                    if (GUILayout.Button("Not now", menuButtonStyle, GUILayout.Height(36))) DismissAutosave();
                    GUILayout.EndHorizontal();
                    break;
                case AutosaveDialog.Interval:
                    GUILayout.Label("AUTOSAVE INTERVAL", titleStyle);
                    GUILayout.Label("How often should the editor save your draft when there are unsaved changes?", menuTextStyle);
                    GUILayout.Space(5); GUILayout.BeginHorizontal();
                    foreach (var minutes in autosaveIntervals)
                        if (ToolButton(minutes + "m", autosaveChoice == minutes)) autosaveChoice = minutes;
                    GUILayout.EndHorizontal();
                    GUILayout.FlexibleSpace(); GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Save interval", menuSelectedStyle, GUILayout.Height(36))) SetAutosave(autosaveChoice);
                    if (GUILayout.Button("Cancel", menuButtonStyle, GUILayout.Height(36))) DismissAutosave();
                    GUILayout.EndHorizontal();
                    break;
                case AutosaveDialog.Error:
                    GUILayout.Label("AUTOSAVE NOT CONFIRMED", titleStyle);
                    GUILayout.Label("Your changes are still in the editor.", menuTextStyle);
                    GUILayout.Label(autosaveError.Length <= 300 ? autosaveError : autosaveError.Substring(0, 300) + "...", menuDangerStyle);
                    GUILayout.FlexibleSpace();
                    if (GUILayout.Button("Return to editor", menuSelectedStyle, GUILayout.Height(36))) DismissAutosave();
                    break;
            }
            GUILayout.EndArea();
        }

        void TestAutosave(Command command)
        {
            if (System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") != "1")
                throw new InvalidOperationException("Test input is disabled.");
            autosaveTesting = true;
            switch (command.kind)
            {
                case "elapsed": autosaveDirtySince = Time.realtimeSinceStartup - Mathf.Max(0f, command.progress); UpdateAutosave(); break;
                case "choose": if (autosaveDialog != AutosaveDialog.Offer) throw new InvalidOperationException("No AutoSave offer."); ChooseAutosave(); break;
                case "set": if (autosaveDialog != AutosaveDialog.Interval || Array.IndexOf(autosaveIntervals, (int)command.progress) < 0)
                        throw new InvalidOperationException("Choose an interval."); SetAutosave((int)command.progress); break;
                case "off": SetAutosave(0); autosaveOffered = false; break;
                case "dismiss": DismissAutosave(); break;
                default: throw new InvalidOperationException("Unknown autosave test action.");
            }
        }
    }
}
