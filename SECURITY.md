# Security Policy — BitChord+ PC

## Supported versions

Only the latest release of **BitChord+ PC** receives fixes. Update from the [Releases](https://github.com/mahan-mgn/BitChord-PC/releases) page before reporting an issue.

| Version | Supported |
|---|---|
| Latest release | Yes |
| Older releases | No |

## Reporting a vulnerability

**Please don't open a public issue or pull request for a security problem.**

Report it privately through GitHub: go to this repository's **Security** tab and click **Report a vulnerability**.

Please include:
- A description of the issue and its impact
- The affected component (`app/`, `desktop/`, `extension/`, or `shared/`) and version
- Steps to reproduce or a proof of concept

## Scope

In scope:
- The desktop app, web UI, and browser extension in this repository
- How BitChord+ PC handles sign-in state (Google, SoundCloud, Spotify, Discord, scrobbling)
- GitHub Actions release workflows under `.github/workflows`

Out of scope:
- Vulnerabilities in third-party services (YouTube, SoundCloud, Spotify, Discord, Google, etc.)
- Issues requiring local administrative access to the host machine
- Unmodified upstream issues better reported directly to [TeamBitChord/BitChord-PC](https://github.com/TeamBitChord/BitChord-PC)
