using System;
using System.Collections;
using System.Runtime.InteropServices;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        [StructLayout(LayoutKind.Sequential)] struct WinRect { public int left, top, right, bottom; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)] struct MonitorInfo
        {
            public int size; public WinRect monitor, work; public int flags;
        }
        [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern IntPtr FindWindow(string className, string windowName);
        [DllImport("user32.dll")] static extern IntPtr GetActiveWindow();
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out WinRect rect);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);

        string windowMode;
        int requestedWidth, requestedHeight;
        IntPtr ViewerWindow() => FindWindow(null, Application.productName) is var found && found != IntPtr.Zero ? found : GetActiveWindow();

        WinRect WorkArea(IntPtr window)
        {
            var info = new MonitorInfo { size = Marshal.SizeOf<MonitorInfo>() };
            if (window != IntPtr.Zero && GetMonitorInfo(MonitorFromWindow(window, 2), ref info)) return info.work;
            return new WinRect { left = 0, top = 0, right = Display.main.systemWidth, bottom = Display.main.systemHeight };
        }

        void ConfigureWindow()
        {
            windowMode = PlayerPrefs.GetString("raid.window.mode", "borderless");
            requestedWidth = PlayerPrefs.GetInt("raid.window.width", 1600);
            requestedHeight = PlayerPrefs.GetInt("raid.window.height", 900);
            ApplyWindowMode(remember: false);
        }

        void ApplyWindowMode(bool remember = true)
        {
            if (remember)
            {
                SaveViewerString("raid.window.mode", windowMode);
                SaveViewerInt("raid.window.width", requestedWidth);
                SaveViewerInt("raid.window.height", requestedHeight);
            }
            if (windowMode == "borderless")
            {
                Screen.SetResolution(Display.main.systemWidth, Display.main.systemHeight, FullScreenMode.FullScreenWindow);
                return;
            }
            var work = WorkArea(ViewerWindow());
            var width = Mathf.Clamp(requestedWidth, 960, Mathf.Max(960, work.right - work.left - 32));
            var height = Mathf.Clamp(requestedHeight, 600, Mathf.Max(600, work.bottom - work.top - 72));
            Screen.SetResolution(width, height, FullScreenMode.Windowed);
            StartCoroutine(PlaceWindowAfterResolution());
        }

        IEnumerator PlaceWindowAfterResolution()
        {
            yield return null; yield return null;
            var window = ViewerWindow();
            if (window == IntPtr.Zero) yield break;
            if (windowMode == "maximized") { ShowWindow(window, 3); yield break; }
            ShowWindow(window, 9);
            var work = WorkArea(window);
            GetWindowRect(window, out var rect);
            var width = rect.right - rect.left; var height = rect.bottom - rect.top;
            var x = Mathf.Clamp(PlayerPrefs.GetInt("raid.window.x", work.left + 40), work.left, Mathf.Max(work.left, work.right - width));
            var y = Mathf.Clamp(PlayerPrefs.GetInt("raid.window.y", work.top + 40), work.top, Mathf.Max(work.top, work.bottom - height));
            SetWindowPos(window, IntPtr.Zero, x, y, 0, 0, 0x0001 | 0x0004);
        }

        void SaveWindow()
        {
            if (windowMode == "windowed")
            {
                requestedWidth = Screen.width; requestedHeight = Screen.height;
                var window = ViewerWindow();
                if (window != IntPtr.Zero && GetWindowRect(window, out var rect))
                { PlayerPrefs.SetInt("raid.window.x", rect.left); PlayerPrefs.SetInt("raid.window.y", rect.top); }
            }
            PlayerPrefs.SetInt("raid.window.width", requestedWidth);
            PlayerPrefs.SetInt("raid.window.height", requestedHeight);
            PlayerPrefs.SetString("raid.window.mode", windowMode);
            PlayerPrefs.Save();
        }
    }
}
