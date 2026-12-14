# SPT Generation Tool

A Windows desktop editor for creating custom items, NPC presets, traders, quests, and raid edits for **Single Player Tarkov (SPT)**. Generator includes a server mod and an in-game client plugin that you install from the app.

<!-- Release checklist: confirm the version, supported SPT version, matching download, and any required dependency versions before publishing. -->

![Generator's guided tutorial highlighting the SPT folder control](docs/v1-tutorial-images/00-guided-tutorial.png)

[Illustrated tutorial](docs/V1-ILLUSTRATED-TUTORIAL.md) · [Build from source](docs/BUILD-FROM-SOURCE.md) · [GitHub Releases](https://github.com/ifunsUniverse/SPT-Generation-Tool/releases)

The screenshots show the real Windows app with a sample catalog. Your item list and previews come from your own SPT installation.

## Install and get started

**Target:** Windows x64 and a working **SPT 4.1.6** installation. The download does not include SPT, Tarkov, or WTT. The in-game client plugin requires a working BepInEx setup.

1. Back up your SPT profiles and any existing Generator companion folders. Use a spare SPT install or profile for your first test.
2. Close the game and SPT server. When a Windows build is available, download its ZIP under **Assets** in GitHub **Releases**. GitHub's automatic **Source code** ZIP is for developers. Extract the entire archive to a writable folder outside SPT.
3. Open **SPT Generation Tool.exe**. Pick your SPT install with **Choose SPT Folder**, then select **Use this folder**.
4. Use the offered **Install companion** action to install both parts. If you've used Generator before, the action may be **Reinstall companion** or **Update companion**. Use **Rescan** if you've changed the install or removed a companion.
5. Start the SPT server, then launch the game. Open **Guided tutorial** in Generator for a walkthrough you can exit and replay.

## How to use each workspace

### Item Workshop

1. Browse the catalog, pick a base item, and start a clone. Give it a distinct name and short name. Keep the original model and properties for a first test.
2. Edit the settings relevant to that item type. **Model & Appearance** is where you preview or change supported assets. **Economy & Distribution** covers pricing and offers; **Loot Pool Distribution** controls where an item can roll as loot.
3. Save the clone and give players a way to get it. For a quick test, add it to a trader's **Assortment**. Saving a clone alone does not put it into your stash or into raid loot.

![Item Workshop catalog showing category filters and a sample inventory](docs/v1-tutorial-images/03-item-workshop.png)

### Character Workshop

1. Pick a base NPC and clone it into a named preset. Make one recognizable change in **Equipment** or **Appearance** so you can spot it in raid.
2. Review **Health** and use **Deployment** to choose the eligible role, map, and replacement chance. Use the **Gun Builder** for compatible weapon attachments.
3. Save, restart SPT, and test on the chosen map. A replacement preset changes an eligible NPC; it does not guarantee an extra spawn.

### Trader Gen

1. Create a trader and set their **Identity** and **Loyalty Levels**. In **Assortment**, add an offer with a price, stock amount, and required loyalty level.
2. To make a quest, open the trader's **Quests** tab. Start with one objective and one reward. Save and use **Quest Tree** to check the prerequisites before linking more quests.
3. Restart SPT and confirm the trader, offer, and quest on a test profile. For imported traders or quests, resolve missing items, zones, and prerequisites before testing.

### Raid Editor

1. Choose the map and variant, then open or create a pack. The first map load can take longer while Generator prepares the local map cache.
2. Start with one supported loot placement near a landmark. Use **Save Pack** and read the result: a draft or a placement with a deployment warning is not a verified raid change.
3. Follow the app's restart instructions, select the pack in the game's map-selection screen, and check the placement in raid. Test **Vanilla** separately to confirm the pack doesn't carry over.

The full Raid Editor tutorial will be separate. Bot zones and in-raid bot spawning are still being tested and are not listed as verified here.

### WTT Zone System

1. Install the matching WTT components separately; Generator does not bundle them. Create a named **Quest Zone** on the intended map in Raid Editor and save the pack.
2. Open **WTT Zone System**, find the zone, and confirm it is enabled and deployed.
3. In Trader Gen, assign that zone to a compatible quest objective. Save, restart SPT when prompted, and test the objective on the correct map and variant.

## Save, test, and troubleshoot

- **Changes aren't showing up:** Restart the SPT server and reconnect the game after saving generated content, then use **Refresh status** in Generator. Check the matching trader offer, NPC rules, zone, or selected raid pack.
- **Companion missing:** Close the game and server, verify the selected folder, and use **Rescan**. A reinstall can restore the companion files, but it can't recover creations deleted with the mod folder.
- **Rolling back or uninstalling:** Back up your profiles, generated definitions, raid packs, and custom bundles first. Deleting the desktop app does not remove the server and client companions. See [backup and removal instructions](docs/V1-START-HERE.md).
- **Reporting a bug:** Include your Generator and SPT versions, the workspace, the steps, and a short error excerpt with personal paths, profile IDs, and tokens removed.

**Not included in V1:** Story Encounters and Raid Director authoring. Use a separate test install if you have active content from an earlier beta.

## Source and license

- [Build from source](docs/BUILD-FROM-SOURCE.md)
- [MIT License](LICENSE). Third-party components retain their own licenses.
- AI assistance was used in development and documentation.
