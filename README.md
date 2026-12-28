# ButterGlow

ButterGlow turns the music playing in a browser tab into a light show. It is a Chrome extension that captures the
tab's audio, analyses it in real time and drives classic Milkdrop presets and its own visualizers with it, together
with an equalizer casual users and pros can work with.

![ButterGlow with the settings on the left, the equalizer curve on the right and the dock at the bottom, over a Milkdrop preset](docs/images/preview_visconf.webp)

[See more Screenshots](docs/images/)

## Features

- **Milkdrop presets** – about 490 presets rendered with [Butterchurn](https://github.com/jberg/butterchurn),
  with smooth cross-fades, favourites, collections and automatic switching.
- **Own visualizers** – for example *Neon Ring*, with shockwaves on the kick, sparks on the hi-hat and a big effect
  on the drop, plus several animated water surfaces.
- **Music analysis** – kick, snare and hi-hat detection, tempo (BPM) and song sections (calm, build-up, drop).
- **Equalizer** – drag points on a curve over the live spectrum. Simple mode draws a smooth curve through them;
  pro mode makes each point a bell or shelf with its own width, like a studio EQ. Bass boost and 13 presets;
  settings are remembered.
- **Preset editor** – edit Milkdrop presets live next to the running visualizer, with syntax help and error
  messages, and save them as `.milk` files that MilkDrop 3 and projectM can read as well.
- **Smart Overlay link** – optionally sends the picture, tempo, song section and beats to Smart Overlay, a desktop overlay on the same computer (WebSocket on 127.0.0.1 only; off by default).
- **Picture in picture** – `P` puts the visualizer in a small window that stays above all others, e.g. while you play.
- **Search everything** – `Ctrl+K` finds any action, setting, equalizer preset or Milkdrop preset by a few letters;
  switches flip right there.
- **Dock** – one bar at the bottom: play, pause and skip the tab you are listening to, see and change the preset, and
  open every tool with one click.
- **Clip export** – record the visualizer with the sound as a video, in 9:16, 16:9, 1:1 or 4:5 up to 4K, as MP4
  or WebM.
- **Quality levels** – runs on weaker graphics cards, with a debug view for frame times.
- **Clear settings** – grouped in tabs with a search over all of them, and an accent colour of your choice.

The user interface is available in English and German. It follows the browser language; you can change it in the settings
under **General › Language**.

## Installation

ButterGlow is not in the Chrome Web Store yet. It is installed as an unpacked extension.

### From a release

1. Download `butterglow-<version>.zip` from the [latest release](https://github.com/RichtigerBot/butterglow/releases/latest)
   and extract it into a folder you keep (Chrome loads the extension from there). Not "Source code": that is the
   unbuilt project and does not run as an extension.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and choose the extracted folder.
4. Play music in any tab and click the ButterGlow icon in the toolbar.

To update, extract the new release into the same folder and click the reload button on ButterGlow's card in
`chrome://extensions`. Settings, favourites and collections are kept.

**Updating from 0.1.x:** since 0.2.0 ButterGlow has a fixed extension ID, so Chrome treats it as a new extension once.
Before updating, save a backup in the old version (**General › Backup › Save everything**), then read it in the new
one. Your presets folder may ask for access again.

### From source

```bash
git clone https://github.com/RichtigerBot/butterglow.git
cd butterglow
npm install
npm run build
```

Then load the `dist/` folder as described above. `npm run package` additionally packs it into
`release/butterglow-<version>.zip`.

Requires Chrome 124 or newer. Other Chromium browsers work too; in Brave, custom presets are stored inside the
extension because Brave does not allow extensions to access folders.

### Services that stay silent

ButterGlow records the sound of the tab, not of apps. If a page only remote-controls playback elsewhere – Spotify
Web playing through the Spotify app or another device via Spotify Connect, for example – the tab itself is silent and
the visualizer does not react, whatever the volume. Switch playback to the browser (in Spotify: **This web
browser** under devices). Copy protection can also hand the recording only silence. ButterGlow notices a playing but
silent tab and shows a hint.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `V` | Next visualizer |
| `←` `→` | Previous / next preset |
| `B` | Preset browser |
| `M` | Preset editor |
| `N` | Second preset for reference |
| `Space` | Play / pause |
| `E` | Equalizer |
| `R` | Clip export |
| `F` | Full screen |
| `,` | Settings |
| `D` | Debug view |
| `Alt` | Hide the overlay |
| `P` | Picture in picture: the visualizer in a small window above all others |
| `?` | Key hints |
| `Ctrl+K` | Search everything: actions, settings, equalizer and presets |


## Contact

If you have any questions or feedback about butterglow, feel free to reach out!

Discord: `RichtigerBot`

## Development

```bash
npm run build      # build the extension into dist/
npm test           # unit tests, then browser tests (needs Chrome, see CONTRIBUTING.md)
npm run previews   # render the small preset previews
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and how to run the browser tests.
More documentation:

- [Preset editor](docs/preset-editor.md)
- [Custom presets](docs/custom-presets.md)
- [Debug view and quality levels](docs/debug.md)

## License

ButterGlow is released under the [MIT License](LICENSE).
It bundles third-party software and Milkdrop presets by many authors; see
[THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).
