<div align="center">

<br/>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="Logo-light.png" />
  <source media="(prefers-color-scheme: dark)" srcset="Logo.png" />
  <img src="Logo.png" alt="BitChord+ PC logo" width="460" />
</picture>

<br/>

**Personalized desktop edition of BitChord — with native SoundCloud browsing, comments, media tagging, and automated upstream sync.**

<br/>

[![Latest release](https://img.shields.io/github/v/release/mahan-mgn/BitChord-PC?style=for-the-badge&color=ff5500&labelColor=0d1117)](https://github.com/mahan-mgn/BitChord-PC/releases)
[![Downloads](https://img.shields.io/github/downloads/mahan-mgn/BitChord-PC/total?style=for-the-badge&color=ff3b5c&labelColor=0d1117)](https://github.com/mahan-mgn/BitChord-PC/releases)
[![License](https://img.shields.io/github/license/mahan-mgn/BitChord-PC?style=for-the-badge&color=3b82f6&labelColor=0d1117)](LICENSE)
[![Upstream Sync](https://img.shields.io/github/actions/workflow/status/mahan-mgn/BitChord-PC/upstream-sync.yml?label=upstream%20sync&style=for-the-badge&labelColor=0d1117)](https://github.com/mahan-mgn/BitChord-PC/actions/workflows/upstream-sync.yml)

<br/>

[**What's Different**](#whats-different) · [**Download**](#download) · [**Core Features**](#core-features) · [**Development**](#development) · [**Attribution**](#attribution)

</div>

<br/>

<div align="center">
  <img src="Banner.png" alt="BitChord+ PC — SoundCloud Edition banner" width="100%" />
</div>

<br/>

> [!NOTE]
> **BitChord+ PC** is a personalized, independently maintained fork of [TeamBitChord/BitChord-PC](https://github.com/TeamBitChord/BitChord-PC) by [@mahan-mgn](https://github.com/mahan-mgn). It is not affiliated with, endorsed by, or connected to Google, YouTube, SoundCloud, Apple, or the upstream BitChord team.

---

## <a id="whats-different"></a>What's Different in BitChord+ PC

| Area | Additions & Enhancements |
| :--- | :--- |
| **Native SoundCloud Experience** | Dedicated **Catalog Switcher** plus full SoundCloud pages — Home/Explore, Stream, Library, Artist, Playlist, Genre, Related Tracks, and **Behind the Track** views — backed by a dedicated SoundCloud API & query layer. |
| **Comments & Account Bridge** | Slide-out **SoundCloud Comments Panel**, account status banner, desktop built-in sign-in window & `desktop/src/soundcloudBridge.ts` (hidden session bridge for writes & silent JWT refresh), plus browser extension compatibility (`useSoundCloudAuth` / `extension/lib/soundcloud.ts`). |
| **Offline Media Tagging** | Custom `mediaTagger` and desktop `mediaTags` pipeline so downloaded tracks preserve clean metadata and cover artwork. |
| **Performance & UX Refinements** | Improved window management, history reporting, scrubber responsiveness, and playback engine integration across both YouTube Music and SoundCloud queues. |
| **Automated Sync & Windows Releases** | Daily GitHub Actions workflow (`upstream-sync.yml`) merges new upstream releases while preserving SoundCloud & performance changes, and publishes Windows installers with SHA-256 checksums via `custom-release.yml`. |
| **In-App Fork Updater** | `desktop/src/updateRelease.ts` checks this repository's releases so updates stay on the BitChord+ track. |

---

## <a id="download"></a>Download

Get the latest release installer from [**Releases**](https://github.com/mahan-mgn/BitChord-PC/releases).

- Windows installers (`.exe`) are published alongside `SHA256SUMS`.
- Looking for Android? Check out [**BitChord+ for Android**](https://github.com/mahan-mgn/BitChord).

---

## <a id="core-features"></a>Core Features

Inherited from upstream BitChord-PC and kept up to date automatically:

<table>
  <tr>
    <td width="50%" valign="top">

#### Playback & Audio
- **YouTube Music + SoundCloud** unified browsing, search, and playback.
- **Bit-Perfect output** — lossless tracks sent unchanged to your DAC at native sample rate and bit depth (Windows).
- **Equal-power crossfade** and **Automix** — beat-matched transitions with tempo & key analysis.
- **Karaoke [Beta]** — reduce vocals with a slider on any song.
- **Offline downloads** with embedded tags and artwork.
- **Sleep timer**, version switching, and Lossless / Hi-Res / Dolby quality badges.

    </td>
    <td width="50%" valign="top">

#### Desktop & Connectivity
- **Apple Music-inspired glass UI** — frosted sidebar, artist-tinted pages, animated artwork, light & dark themes.
- **Word-synced lyrics** in a side panel or full-screen player with per-song offset.
- **System tray / menu bar popup**, Windows taskbar thumbnail controls, media keys, and keyboard shortcuts.
- **Google & SoundCloud sign-in**, Spotify playlists/Liked Songs, Discord Rich Presence, Last.fm & ListenBrainz scrobbling.
- **Listen Together** & **BitChord Connect** for synced listening and phone ↔ PC handoff.

    </td>
  </tr>
</table>

---

## <a id="development"></a>Development

Requires **Node.js >= 22** and **pnpm**.

```bash
git clone https://github.com/mahan-mgn/BitChord-PC.git
cd BitChord-PC
pnpm install
pnpm start
```

> **Production builds:** Copy `app/.env.example` to `app/.env.local` and set `VITE_PARTY_SERVER_URL` (required for `pnpm build` / `vite build`). Optional desktop build variables in `app/.env.local`: `BITCHORD_ADDON_AUTH_URL`, `BITCHORD_LASTFM_API_KEY`, and `BITCHORD_LASTFM_SECRET`.

Common workspace commands:

```bash
pnpm typecheck                       # Type-check all packages
pnpm test                            # Run test suites
pnpm --filter @bitchord/desktop dist # Build desktop installer locally
```

---

## <a id="attribution"></a>Upstream Attribution & Credits

This fork builds directly on [**TeamBitChord/BitChord-PC**](https://github.com/TeamBitChord/BitChord-PC), created by [@kushagrasinghx](https://github.com/kushagrasinghx) and the [BitChord community contributors](MAINTAINERS.md). All upstream work remains credited to its original authors under GPLv3.

---

## <a id="disclaimer"></a>Disclaimer & License

BitChord+ PC is an independent third-party desktop audio client and is **not** affiliated with Google LLC, YouTube Music, SoundCloud, Spotify, Discord, Apple, or any of their parent companies.

- **No Media Hosting:** BitChord+ PC does not host, upload, or store copyrighted music files. It only streams directly from public or user-authenticated APIs or plays files you downloaded locally.
- **User Responsibility:** Users are responsible for complying with local copyright laws and the Terms of Service of any connected platform.
- **Copyleft License:** Licensed under the **GNU General Public License v3.0 (GPLv3)**. See [LICENSE](LICENSE) for full terms.
