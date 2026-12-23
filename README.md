# VirtAudio

Use your phone as a microphone for your Linux computer. Scan a code with the phone's camera, tap the button, and pick
the new microphone in any app. There is nothing to install on the phone: it is a web page.

<a href='https://flathub.org/apps/io.github.sigmasd.VirtAudio'>
  <img width='240' alt='Download on Flathub' src='https://dl.flathub.org/assets/badges/flathub-badge-i-en.png'/>
</a>

<img src="docs/screenshots/window.png" width="280" alt="VirtAudio's window: the QR code, the address and the code"> <img src="docs/screenshots/phone.png" width="240" alt="The page on the phone, streaming">

- Several phones at once, each its own microphone (`VirtualMic1`, `VirtualMic2`…)
- Encrypted, and only a phone that scanned your code can connect; "New Code" disconnects them all
- Reconnects by itself, and keeps the phone's screen on while it streams
- Listen to any phone on the computer

The first time, the phone's browser warns that the connection isn't private. That is expected: the computer made its own
certificate. Open the details and continue.

## Build

Needs Node 24, pnpm, GTK 4 with libadwaita, ffmpeg, and PipeWire or PulseAudio.

```bash
pnpm install
pnpm run dev
```

The Flatpak and releases: [docs/packaging.md](docs/packaging.md).

## License

MIT
