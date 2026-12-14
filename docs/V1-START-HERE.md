# SPT Generation Tool 1.0.0-rc.2

Private Windows x64 test candidate. This is not the stable Forge release. Verified against SPT 4.1.6. Requires a working, separately installed SPT copy; see the [SPT 4.1 installation guide](https://github.com/sp-tarkov/wiki/blob/main/SPT_41/Manual-Installation-Instructions_41.md). The archive does not contain SPT, Tarkov, or WTT.

[Read the illustrated walkthrough for all five workspaces](V1-ILLUSTRATED-TUTORIAL.md).

## Set up
1. Back up your SPT profiles and current SPT-Generation mod folders. Use a spare SPT copy for this release candidate, especially if you have running Story Encounters in a beta profile.
2. Close SPT and the game. Extract the entire ZIP into a normal writable folder, outside the SPT installation. Keep the EXE beside its resources; do not run it from inside the archive.
3. Open **SPT Generation Tool.exe** and select your SPT game folder. On the launch gallery choose **Install companion**, **Reinstall companion**, or **Update companion** as indicated.
4. Start the SPT server and game. After saving generated content, restart the SPT server and reconnect the game. An editor-only Raid Editor draft does not appear in raid: publish a supported pack and explicitly select it in the game.

For a source checkout, run `npm start`. During testing this always opens the guide after folder setup, even if you previously exited it. The packaged app still opens the guide only on first run; use **Guided tutorial** to replay it.

## Scope and safety
- Trader Gen, Item Workshop, Character Workshop, Raid Editor, and WTT Zone System are available. WTT-dependent features require the matching WTT mods, installed separately. No blanket compatibility claim for third-party mod packs.
- Story Encounters and the app’s Raid Director pack authoring are unavailable in this build. Existing beta case data is preserved, not migrated or deleted; beta cases do not run. Avoid changing companions back and forth on the same active Story profile.
- The public build uses locally installed item images/category fallbacks. It does not automatically contact the third-party item image service. Explicit links such as Examples open in the browser if selected.
- This test build is unsigned. Windows may warn or block it. Follow your organization’s security policy; do not disable Windows protections.
- Cold map extraction and 3D previews depend on the game assets, drive, available RAM, and GPU. First load can be significantly slower than a cached load. No minimum FPS guarantee.

## Removing or rolling back
Close the game and server. Back up generated definitions, packs, bundle dependencies, and player profiles before changing installed mods. Generated items/quests may already be referenced by a profile. To roll back safely, restore a matched set of the previous companion folders and a corresponding SPT profile backup. Merely deleting the desktop program does not uninstall its companions. For a spare test copy with no generated items in use, you can remove the app folder and the two dedicated SPT-Generation folders under the selected server runtime's user/mods and the game's BepInEx/plugins. Do not remove your SPT user/profiles directory.

## Reporting a problem
Include app build, exact SPT version, Windows version, whether other mods are installed, workspace, steps and expected result. For game/server failures, share the relevant error lines from the SPT server log and BepInEx/LogOutput.log after stripping personal paths, profile/account IDs, and any tokens. For map-editor startup issues, include the map and whether it was the first load.
