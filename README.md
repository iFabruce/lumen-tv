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

At startup, Lumen uses your device language. It supports Arabic, English, French, German, Hindi, Italian, Portuguese, Simplified Chinese, and Spanish. Other languages fall back to English. Voice commands work in English and French. The screenshots below show the French interface.

![Lumen home screen with a featured series, recently added movies, and new episodes](docs/home.png)

| Live TV | TV guide | Movies |
| --- | --- | --- |
| ![Channel list with a live preview and upcoming programs](docs/live.png) | ![TV schedule by channel with controls for tonight and reminders](docs/guide.png) | ![Trending movies with ratings, category filters, and search](docs/movies.png) |

## What you need

Sign in with your own Xtream Codes account or choose **M3U / M3U8** to load live channels from a file or a playlist URL. A local playlist needs absolute HTTP or HTTPS stream URLs. For a single HLS stream, enter its URL. Playlist profiles open directly in Live TV.

For Stalker / Ministra live TV, choose **Stalker**, enter your provider’s portal endpoint and the MAC address they registered for you. This client supports portals that use a MAC session and return HTTP(S) playback links. Ask your provider for the exact API endpoint if their portal requires redirects. M3U and portal profiles support live channels, groups and favorites. The guide, replay, movies and series currently require Xtream Codes. Use Lumen only for content you have permission to watch. Lumen does not provide, sell, or recommend channels, playlists, or subscriptions.

## Installation

Download the file for your device from the [latest release](https://github.com/iFabruce/lumen-tv/releases/latest).

| Device | File |
| --- | --- |
| Windows 10 or 11 | `Lumen-Setup.exe` |
| Linux x86-64 (experimental) | `Lumen-1.9.0-x86_64.AppImage` |
| macOS (experimental) | `Lumen-1.9.0-arm64.dmg` |
| Android TV, Google TV, Android tablet or phone | `Lumen-TV.apk` |
| Android phone as a TV remote | `Lumen-Telecommande.apk` |

On Windows and Linux, versions after 1.9.0 update themselves. On macOS, Lumen tells you when a new version is available.

The Windows installer is unsigned. If Windows shows a warning, select **More info**, then **Run anyway**.

## Features

- **Live TV** — Switch channels quickly, browse the program guide, and set reminders. Lumen reconnects automatically if the stream drops.
- **Audio and subtitles** — Choose from the tracks your provider offers for live TV and movies.
- **Movies and series** — Pick up where you left off, play the next episode automatically, save favorites, and browse new releases.
- **Sports replays** — Find recent matches on sports channels that your provider archives.
- **Phone remote** — Control your TV with buttons or voice commands from your phone.
- **Android playback** — The native player balances quiet dialogue and loud action scenes.
- **Privacy** — Lumen runs without ads or analytics. Read the [privacy policy](#privacy-policy) for details.

See the [user guide in French](docs/GUIDE.md) for detailed instructions, keyboard shortcuts, and known limitations.

## Code signing policy

**The Lumen 1.9.0 Windows installer is unsigned.** Lumen TV is applying to the [SignPath Foundation](https://signpath.org/) for Windows code signing. If approved, signed releases will carry this credit:

> Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

[The Windows workflow](https://github.com/iFabruce/lumen-tv/actions/workflows/windows.yml) builds `Lumen-Setup.exe` from the public source on a GitHub-hosted runner. Only builds from reviewed release commits on `main` are eligible for signing. Each signing request requires approval before publication.

- **Committer and reviewer** — [@iFabruce](https://github.com/iFabruce) maintains the code and reviews contributions.
- **Signing approver** — [@iFabruce](https://github.com/iFabruce) checks the source commit, build run, and installer version before approving a request.

See the [privacy policy](https://github.com/iFabruce/lumen-tv#privacy-policy) for details about network requests and local storage.

## Privacy policy

Imported playlists, stream links and provider-issued portal identifiers are stored on the device. When you use Stalker, the player sends the registered MAC address to your portal to request a session. Imported playlist URLs can contain private tokens. URL imports contact the playlist host to refresh the channel list. Playing a channel sends its stream URL to the corresponding media host. Lumen stores your profiles, favorites, and playback progress on your device. On desktop, the local server saves account details in `data/accounts.json` and can fall back to browser storage. When you sign in or play content, Lumen sends credentials and requests to your chosen IPTV provider. Your provider and its media hosts can see your IP address and the content you request.

The home screen fetches public movie charts from [Apple](https://www.apple.com/legal/privacy/) and [Cinemeta](https://www.stremio.com/privacy) and matches titles against your catalog locally. Those services receive your IP address when Lumen requests the charts. Lumen does not send them your IPTV credentials or viewing history.

On Android and desktop, Lumen checks [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) for updates. The phone remote sends commands to your paired TV over the local network. When you use voice commands, your phone’s speech recognition service may process audio online under its own privacy policy.

## Desktop builds

Run these commands on the target operating system. Linux and macOS builds are experimental. The macOS disk image is unsigned.

| Platform | Command | Output |
| --- | --- | --- |
| Linux | `npm run linux` | AppImage |
| macOS | `npm run mac` | DMG |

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
