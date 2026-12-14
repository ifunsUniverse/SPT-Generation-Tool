using UnityEngine;
using Comfort.Common;
using EFT;

namespace SptGeneration.Client;

// In-raid placement authoring. Saved points are separate from native map data;
// server-side spawn registration is a later phase.
public partial class Plugin
{
    bool raidEditor;
    Camera? raidCamera;
    Vector3 savedCameraPosition;
    Quaternion savedCameraRotation;
    Vector3 editorCameraPosition;
    Vector3 lockedCameraPosition;
    Quaternion lockedCameraRotation;
    ShadowQuality savedShadows;
    bool savedFog;
    float savedAmbient;
    float yaw, pitch;

    void Update()
    {
        var start = ProfileBegin();
        var current = Singleton<GameWorld>.Instantiated ? Singleton<GameWorld>.Instance : null;
        if (current != null && current != profileWorld) LogRuntimeProfile("Before raid");
        profileWorld = current;
        if (duskWorld != null || duskCamera != null) Safely(TickDuskline);
        if (Input.GetKeyDown(KeyCode.F8)) ToggleRaidEditor();
        if (raidEditor) UpdateRaidPlacement();
        UpdateRaidWorldOverrides();
        UpdateStory();
        Safely(() => UpdateFriendlyAid(current));
        ProfileEnd(profileUpdate, start);
    }

    void LateUpdate()
    {
        if (!raidEditor || raidCamera == null) return;
        Cursor.visible = raidCursorVisible;
        Cursor.lockState = raidCursorVisible ? CursorLockMode.None : CursorLockMode.Locked;
        if (raidCursorVisible)
        {
            raidCamera.transform.position = lockedCameraPosition;
            raidCamera.transform.rotation = lockedCameraRotation;
            return;
        }
        var camera = raidCamera;
        var speed = (Input.GetKey(KeyCode.LeftShift) ? 18f : 6f) * Time.unscaledDeltaTime;
        var movement = new Vector3(Input.GetAxisRaw("Horizontal"), Input.GetKey(KeyCode.E) ? 1 : Input.GetKey(KeyCode.Q) ? -1 : Input.GetAxisRaw("Vertical"));
        yaw += Input.GetAxis("Mouse X") * 3f;
        pitch = Mathf.Clamp(pitch - Input.GetAxis("Mouse Y") * 3f, -85f, 85f);
        var rotation = Quaternion.Euler(pitch, yaw, 0);
        editorCameraPosition += rotation * movement.normalized * speed;
        camera.transform.position = editorCameraPosition;
        camera.transform.rotation = rotation;
    }

    void ToggleRaidEditor()
    {
        if (raidEditor) { ExitRaidEditor(); return; }
        var camera = Camera.main;
        if (camera == null || !Singleton<GameWorld>.Instantiated || string.IsNullOrWhiteSpace(Singleton<GameWorld>.Instance.LocationId))
        {
            Logger.LogInfo("Raid Editor is available after a raid has loaded."); return;
        }
        raidEditor = true; raidCamera = camera;
        savedCameraPosition = camera.transform.position; savedCameraRotation = camera.transform.rotation;
        editorCameraPosition = savedCameraPosition;
        yaw = camera.transform.eulerAngles.y; pitch = camera.transform.eulerAngles.x;
        savedShadows = QualitySettings.shadows; savedFog = RenderSettings.fog; savedAmbient = RenderSettings.ambientIntensity;
        QualitySettings.shadows = ShadowQuality.Disable;
        RenderSettings.fog = false;
        RenderSettings.ambientIntensity = Mathf.Max(savedAmbient, 1.15f);
        BeginRaidPoints(Singleton<GameWorld>.Instance);
        Logger.LogInfo("Raid Editor opened on " + raidMapId + ". Middle mouse toggles cursor and free camera; F8 exits.");
    }

    void ExitRaidEditor()
    {
        if (!raidEditor) return;
        if (raidDirty) Logger.LogWarning("Raid Editor closed with unsaved placement changes on " + raidMapId + ".");
        DisposeRaidGizmo();
        raidEditor = false;
        if (raidCamera != null) { raidCamera.transform.position = savedCameraPosition; raidCamera.transform.rotation = savedCameraRotation; }
        QualitySettings.shadows = savedShadows; RenderSettings.fog = savedFog; RenderSettings.ambientIntensity = savedAmbient;
        Cursor.visible = savedCursorVisible; Cursor.lockState = savedCursorLock;
        raidCamera = null; raidWorld = null;
        Logger.LogInfo("Raid Editor closed; camera, cursor and visual settings restored.");
    }

    void OnGUI() { var start = ProfileBegin(); DrawRaidEditor(); DrawStoryMessage(); Safely(DrawFriendlyAid); DrawRaidPackSelector(); ProfileEnd(profileGui, start); }
}
