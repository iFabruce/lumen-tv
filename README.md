<p align="center"><img src="docs/social.png" alt="Lumen" width="720" /></p>

<p align="center">
  An open-source IPTV player for Xtream Codes accounts.<br />
  Watch live TV, movies, and series on Windows, Android TV, phones, and the web.
</p>

<p align="center">
  <a href="https://github.com/iFabruce/lumen-tv/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/iFabruce/lumen-tv?color=6a4dff" /></a>
  <a href="https://github.com/iFabruce/lumen-tv/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/iFabruce/lumen-tv/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6a4dff" /></a>
</p>

Lumen follows your device language at startup. It uses French on French-speaking devices and English everywhere else. The screenshots below show the French interface.

![Lumen home screen with a featured series, recently added movies, and new episodes](docs/home.png)

| Live TV | TV guide | Movies |
| --- | --- | --- |
| ![Channel list with a live preview and upcoming programs](docs/live.png) | ![TV schedule by channel with controls for tonight and reminders](docs/guide.png) | ![Trending movies with ratings, category filters, and search](docs/movies.png) |

## What you need

Lumen plays content from your own Xtream Codes account. Use it only for content you have permission to watch. Lumen does not provide, sell, or recommend channels, playlists, or subscriptions.

## Installation

Download the file for your device from the [latest release](https://github.com/iFabruce/lumen-tv/releases/latest).

| Device | File |
| --- | --- |
| Windows 10 or 11 | `Lumen-Setup.exe` |
| Android TV, Google TV, Android tablet or phone | `Lumen-TV.apk` |
| Android phone as a TV remote | `Lumen-Telecommande.apk` |

The Windows installer is unsigned. If Windows shows a warning, select **More info**, then **Run anyway**.

## Features

- **Live TV** — Switch channels quickly, browse the program guide, and set reminders. Lumen reconnects automatically if the stream drops.
- **Audio and subtitles** — Choose from the tracks your provider offers for live TV and movies.
- **Movies and series** — Pick up where you left off, play the next episode automatically, save favorites, and browse new releases.
- **Sports replays** — Find recent matches on sports channels that your provider archives.
- **Phone remote** — Control your TV with buttons or voice commands from your phone.
- **Android playback** — The native player balances quiet dialogue and loud action scenes.
- **Privacy** — Your credentials stay on your device. Lumen requires no separate account and runs without ads or analytics.

See the [user guide in French](docs/GUIDE.md) for detailed instructions, keyboard shortcuts, and known limitations.

## Development

Install [Node.js](https://nodejs.org) 22.12 or later. Clone the repository and start the demo server to try Lumen without a subscription.

```bash
git clone https://github.com/iFabruce/lumen-tv.git
cd lumen-tv
npm install
npm run demo
```

In a second terminal, run `npm run dev` from the same directory. Open [Lumen](http://127.0.0.1:5173) and sign in with these demo credentials.

| Field | Value |
| --- | --- |
| Hostname | `http://127.0.0.1:8099` |
| Username | `demo` |
| Password | `demo` |

| Command | Purpose |
| --- | --- |
| `npm run desktop` | Run the Windows app without installing it |
| `npm run exe` | Build the Windows installer |
| `npm run apk:debug` | Build a test APK without a release signing key |
| `npm run logo` | Regenerate all logo variants |

## Contributing

We welcome bug reports, ideas, translations, and code contributions. Start with [CONTRIBUTING.md](CONTRIBUTING.md). To report a security issue, follow [SECURITY.md](SECURITY.md).

## License

Lumen uses the [MIT License](LICENSE). The [Onest](https://github.com/simpals/onest) typeface uses the [SIL Open Font License](public/fonts/OFL.txt). Other dependencies retain their respective licenses.
