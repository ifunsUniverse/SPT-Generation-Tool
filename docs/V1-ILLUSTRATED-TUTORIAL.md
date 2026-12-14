# SPT Generation Tool V1: Illustrated walkthrough

Tested target: **SPT 4.1.6 on Windows x64**. A working SPT installation is required. The app bundles its own server and in-game companions, not the game or WTT. These are real Windows app screenshots with a small sample catalog; actual item lists, assets, maps and previews come from your installation. No full raid or Unity map is shown in the screenshots.

## Take the in-app tour

Click **Guided tutorial** at the top of Generator. Use **Next** and **Back** or jump straight to a named step. The tour points at controls as they appear and can open the relevant workspace once you connect an SPT folder. **Exit** closes it; click **Guided tutorial** again to replay. The tour will not install, save or publish anything for you.

![Guided tutorial panel over the real Generator launch gallery](v1-tutorial-images/00-guided-tutorial.png)

## Start here

1. Make a backup of your profiles and any existing `SPT-Generation` server/client folders. Use a spare installation or profile for your first experiment.
2. Close the SPT server and game. Extract the **whole** app archive to a writable folder. Open **SPT Generation Tool.exe**.
3. In **Choose SPT Folder**, use **Browse**, or type the main SPT folder or its `SPT_Runtime` folder. Select **Use this folder**. The app checks the actual server version, not the folder name.

![Folder picker with an example SPT path](v1-tutorial-images/01-folder.png)

4. On the launch gallery, choose **Install companion**. Nothing extra needs to be downloaded. Use **Rescan** to verify the current files; the available action may be **Reinstall companion** or **Update companion** instead. BepInEx is required for the in-game companion.
5. After installing, start the SPT server, then the game. After changing generated content, restart the server and reconnect the game. **Refresh status** checks what the server last loaded; a successful editor save is not the same as in-game verification.

![Launch gallery with the Install companion and Rescan controls](v1-tutorial-images/02-companion.png)

## 1. Item Workshop: create your first item

1. Open **Item Workshop** and find a common usable item, such as a bandage. Choose the source item to start a generation based on it.
2. Give it a distinct full and short name, a description, and a handbook price. Keep the inherited model and behavior for the first test.
3. Save the item. An item definition by itself does **not** make the item appear in your stash, trader inventory or raid loot. To get the first item into the game, add it to a generated trader's assortment (below), or configure one supported distribution route.
4. Restart and verify that your created item is offered or found where configured. If you can see only its source name, check that the offer or loot rule references the generated item, not the vanilla template.

**When you need more:** Edit the visible item stats first; use advanced properties for special cases. **Model & Appearance** is for preview/export or supported replacement assets. **Economy & Distribution** controls offers and pricing; use **Loot Pool Distribution** for raid loot. Read the actual settings for the selected item type: for example, timed effects are relevant to medical items, while container grid settings are relevant to storage. Do not assume every item supports every option.

![Item Workshop catalog with category filters](v1-tutorial-images/03-item-workshop.png)

## 2. Character Workshop: make a simple NPC preset

1. Open **Character Workshop** and choose a base NPC. The role supplies the starting equipment and native behavior; inspect it before cloning.
2. Clone the NPC, name it, and make one recognizable change in **Equipment** or **Appearance**. Use **Health** for body settings and **Deployment** to control which eligible bots are replaced. A replacement preset is not a guarantee of an extra spawn.
3. Set a test map and a clear replacement chance. Save, restart, and test on that map. If you see the stock NPCs, check the selected role, map rule and chance before changing several settings at once.
4. For a loadout, use only compatible slots and, if needed, the **Gun Builder** for attachments. Preview helps inspect the appearance; it cannot verify an NPC's actual raid behavior.

![Character Workshop NPC directory](v1-tutorial-images/04-character-workshop.png)

## 3. Trader Gen: connect an item to a trader and quest

1. Create a trader based on an existing trader. Set their identity and review starting loyalty settings.
2. In **Assortment**, add the generated item from the Item Workshop exercise. Start with a normal price, finite stock and loyalty level one. Save the trader, restart SPT and check the offer with a fresh test profile.
3. Open that trader's **Quests** and add a simple quest. For a first test use one objective, such as survive and extract, and a small reward. Check the trader assignment, prerequisites and reward, then save.
4. Use **Quest Tree** to confirm the unlock order. Keep the first quest free of prerequisites; for a two-quest chain, set the first as the second quest's prerequisite and verify both locked and unlocked states in game.
5. For imported content, review migration issues instead of assuming every objective works. A missing item, inactive zone or unsupported rule needs attention before publishing. WTT-backed zone objectives require the relevant WTT dependencies.

![Trader Gen gallery](v1-tutorial-images/05-trader-gen.png)

## 4. Raid Editor: make a small, reversible raid edit

1. Open **Raid Editor**, select a map and the correct map variant, then open or create a pack. First-time extraction may take longer than subsequent loads; make sure the drive has room and let the editor finish.
2. Start with a single supported loot placement. Keep it close to a familiar landmark so you can find and verify it in a test raid. Inspect the selected object's position and loot options before saving.
3. Use **Save Pack** and check the publication result. A saved draft, unsupported placement, and published change are different states. Do not assume the raid uses the latest draft if a publication warning appeared.
4. Restart or reload as the app instructs. Select the intended pack in the game's map-selection screen and find the placement in raid. Run a separate **Vanilla** raid as a baseline; the pack's changes should not appear there.
5. Test map variants separately. The detailed [native container guide](RAID-CONTAINER-PUBLISH-FLOW.md) explains supported container sourcing, security and loot modes, plus known limitations.

![Raid Editor pack and map workspace](v1-tutorial-images/06-raid-editor.png)

## 5. WTT Zone System: make a quest objective use a map zone

1. Install the required matching WTT components separately. This workspace manages definitions from your Raid Editor packs; it does not replace WTT.
2. Create and name a **Quest Zone** in Raid Editor on the intended map, then save the pack. Choose a name that describes its location and purpose.
3. Open **WTT Zone System** and find the zone. Confirm that it is enabled and deployed before assigning it to an objective. Save and restart SPT when prompted.
4. Open your trader quest, select a compatible zone objective and choose the specific saved zone. Save, restart and attempt it in the correct map and variant.
5. Disabling a zone preserves its links, but those objectives cannot complete until it is enabled again. If a zone is marked **Not deployed**, fix that before changing the quest.

![WTT Zone System with instructions for an empty zone library](v1-tutorial-images/07-wtt-zone-system.png)

## Troubleshooting

| Symptom | First check |
|---|---|
| Companion missing or blocked | Confirm the selected folder and use **Rescan**. Close the game and server before using the offered action. Do not overwrite an unknown mod folder. |
| In-game controls missing | Confirm the client companion is installed alongside a working BepInEx installation, then restart the game. |
| Save succeeded but nothing changed | Restart the server and reconnect the game, then use **Refresh status**. For raids confirm the selected pack and map variant. For items confirm an actual availability route. |
| Quest never progresses | Verify the prerequisite, trader, map, required generated item ID, zone deployment and WTT dependency if applicable. |
| Need to undo an install or update | Use a matched backup of the original companion folders and profiles. A reinstall restores companion binaries, not creations that were deleted with the entire mod directory. |
| Need to report a bug | Include app and SPT versions, workspace, steps, whether the server/game was restarted, and a short redacted error excerpt. Do not post your profile or credentials. |

**Not included in V1:** Story Encounters and Raid Director authoring. Existing beta data is not a supported V1 workflow. See [Start Here](V1-START-HERE.md) for release scope, backup and rollback notes.
