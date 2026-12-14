# Companion updates: private implementation checkpoint

Generator and the companion pair have independent versions. Both companion DLLs share the companion version and publish together. A new workspace may change the app version without changing either DLL.

## Implemented

- Reads a signed release descriptor from a pinned public GitHub repository. Version checks require the selected SPT patch, a compatible app version, and a newer stable companion release.
- The check downloads only the descriptor and its detached signature. The separate download routine verifies both DLL sizes and SHA-256 hashes against the signed descriptor. It does not write to disk or execute anything.
- Online checks are off by default, with an explicit one-time check and an optional launch/folder-change preference. The request goes to GitHub (and its release asset hosting); it reveals the requested SPT patch through the release tag plus ordinary connection metadata and the Generator updater user agent. Profiles, paths and installed app/companion versions are not sent.
- Production checks stay disabled with no official GitHub repository and release verification key configured. The bundled offline installer is unchanged. No public release was created.

## Release format

Use tag `companion-spt-4.1.6` as the channel for 4.1.6. Publish these four assets together:

1. `spt-gen-companion-update.json`, with schemaVersion 1, modGuid and clientGuid both `com.sptgeneration.server`, channel `public`, storyEncountersEnabled false, version (stable companion SemVer), sptVersion (exact tested patch), minimumAppVersion, optional maximumAppVersionExclusive, and files (for each DLL, sha256 and bytes).
2. `spt-gen-companion-update.sig`, the raw 64-byte detached Ed25519 signature over the exact descriptor bytes. The signing private key stays with the publisher; only its public verification key is bundled in Generator.
3. `SPT.Generation.dll`.
4. `SPT.Generation.Client.dll`.

Do not reuse an old companion version for different bytes. All downloads fail closed if assets are inconsistent while the channel is being updated. Retain versioned immutable copies for support and rollback.

## Before enabling in production

- Choose the official repository and generate/store the release signing key privately; verify actual GitHub delivery with a test release.
- Wire only validated downloads into a paired installer. Refuse updates during a running server or game. Stage both DLLs and manifests in the selected install, preserve existing definitions, record previous state before replacing it, and roll back both sides on interruption or failure. Ensure offline Repair never overwrites a good newer verified installation with the bundled version.
- Verify corrupt files, incompatible versions, a changed install folder, read-only/locked files, interrupted installation, reopening with a remote pair, and a real SPT 4.1.6 client restart. Revisit The Forge disclosure and final acceptance before submission.
