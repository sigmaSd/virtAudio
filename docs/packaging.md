# Packaging and releasing

The app is released on Flathub only.

## Releasing

1. Raise `version` in package.json, write `docs/releases/<version>.md`, and add the version to `distro/*.metainfo.xml`
   with its screenshots at the new tag (a test fails without them). Check `vp outdated` and `vp pm audit`.
2. Commit, push, and wait for Check to pass. Tag `<version>` (no `v`, as the tags before it) and push the tag.
3. `gh release create <version> --title "VirtAudio <version>" --notes-file docs/releases/<version>.md`
4. Flathub, below.

## Flathub

The manifest is in [its own repository](https://github.com/flathub/io.github.sigmasd.VirtAudio). It builds this one at its
tag, without network: `generated-sources.json` there lists what `pnpm-lock.yaml` names. Make it again when the lock file
changes:

```bash
uvx --from "git+https://github.com/flatpak/flatpak-builder-tools.git#subdirectory=node" flatpak-node-generator \
  pnpm pnpm-lock.yaml --pnpm-store-version v11 -o generated-sources.json
```

It runs on GNOME's runtime, which has GTK, libadwaita, ffmpeg and `pactl`; Node is copied from the SDK's node24 extension.
koffi is a native library, so it is copied beside the bundled app rather than into it. The pipes the sound goes through are
in `$XDG_RUNTIME_DIR/virtual_mics`, shared with the system because the sound server opens them from outside the sandbox.
