# SPT Generation Companion

This C# mod loads schema version 1 of `content/generations.json`. Its schema consists of `schemaVersion`, `revision`, `updatedAt`, and the `items`, `bots`, `traders`, and `quests` collections. The desktop tool owns editing, ID generation, disk persistence, backups, and deployment.

Each definition has `id`, `name`, `description`, `revision`, `createdAt`, and `updatedAt`. Definitions and nested offers/objectives/item rewards have globally unique IDs. The IDs must survive edits because the game and profiles can store them.

`Definitions.cs` defines the file contract. `ContentCompiler` performs validation and constructs native item, trader, and quest candidates without modifying the database. `GenerationLoader` registers the candidates before profiles are loaded and writes a status containing the document revision and SHA-256 hash. `BotPresetPatch` clones each selected generated bot's template, applies equipment pools, and customizes the resulting profile while preserving its stock game role.

The in-raid editor stores old map points under `content/raid-points/<map>.json`; these files are no longer applied automatically. Standalone Raid Editor editable packs live under `content/raid-editor-packs`. Saving a valid pack also publishes its runtime copy to `content/raid-published`. The server indexes published packs without changing native locations. The client lets the player choose a pack or Vanilla on the map selection screen; the server resolves one selection for the cloned location of that raid. Runtime reports are written under `raid-reports`. Bot placements, activity zones, and patrol movement are still blocked from publication because exact NPC deployment has not been verified.

The bundled mod targets SPT 4.1.6–4.1.x. It has no external mod dependency and ships no SPT binaries. Compilation requires the .NET 10 SDK and the user's SPT server libraries; normal use does not require the SDK.

Use the root README for installation, editor capabilities, and verification commands. Do not copy a starter generation file over an existing one during an upgrade.
