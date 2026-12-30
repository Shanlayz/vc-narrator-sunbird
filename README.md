# VC Narrator for Sunbird Phoenix

**Windows x86-64** · JavaScript and C++ · Sunbird for Discord Phoenix

Hear who joins or leaves your voice channel while Discord is in the background. VC Narrator uses Windows text-to-speech and can summarize a burst of arrivals as “4 people joined.”

[Install](#install) · [Download v1.0.1](https://github.com/Shanlayz/vc-narrator-sunbird/releases/tag/v1.0.1) · [Report an issue](https://github.com/Shanlayz/vc-narrator-sunbird/issues) · [More Sunbird projects](https://github.com/Shanlayz/sunbird#projects-by-shanlayz)

## Install

For updates, add `Shanlayz/sunbird-plugins` in **Sunbird → Plugin Catalog → Add Repository** and install VC Narrator there. The manual alternative is below. Version 1.0.1 uses numeric fields for volume, speed and burst size. Press Enter to save each edit.

> [!IMPORTANT]
> The JavaScript plugin loads a native Windows speech helper. Native code runs outside the plugin sandbox. Only approve it if you trust the [helper source](native/vc_narrator_speech.cpp) and build.

1. Open **Settings → Sunbird → Plugins → + URL** and paste:

   ```text
   https://raw.githubusercontent.com/Shanlayz/vc-narrator-sunbird/refs/tags/v1.0.1/vc-narrator.js
   ```

2. Enable **VC Narrator** and approve its native-code permission. Sunbird downloads the DLL and verifies its pinned SHA-256. If permission still appears missing, reload the plugin.
3. Open the plugin settings and press **Test narrator**. Leave **Windows voice** empty for the default voice, or press **Copy installed voice names** and paste one exact name.

For a file installation, download `vc-narrator.js` from the release and use **+ File**. Sunbird fetches the helper separately.

## Features

- Announces people joining or leaving your current voice channel.
- Announces your own channel joins and moves.
- Announces your mute/deafen changes and stream/camera starts. Other people's mute/deafen changes are deliberately ignored, as in Vencord.
- Optional stream/camera announcements for your own events.
- Custom messages with `{{USER}}`, `{{DISPLAY_NAME}}`, `{{NICKNAME}}`, and `{{CHANNEL}}`; legacy `{user}` and `{channel}` also work.
- Configurable voice, volume, speed, unknown-user name, and Latin-only name cleanup.
- Collapses bursts into summaries such as `4 people joined`.
- Example buttons and `/narrator-test`.
- Uses existing READY/GUILD_CREATE voice states to avoid replaying every current participant as a new join.

Stage channels and your own departure are silent. Camera and stream stops are not announced. The camera message is empty by default.

## Files

- `vc-narrator.js`: the plugin to install in Sunbird.
- `dist/vc-narrator-speech.dll`: prebuilt Windows x86-64 SAPI helper.
- `dist/vc-narrator-speech.sha256`: the hash pinned in the JavaScript file.
- `native/vc_narrator_speech.cpp`: native helper source.
- `native/build.sh` and `native/build.ps1`: Linux cross-build and Windows MSVC build scripts.
- `test/vc-narrator.test.js`: mocked Sunbird gateway/cache behavior tests.

## Permissions

The plugin declares `gateway` and `native`. The DLL uses Windows SAPI for speech. It contains no networking or Discord session code.

### Use your own helper build

Sunbird requires native helpers to be downloaded from an **HTTPS URL** and checked against a pinned SHA-256. It cannot load the DLL directly from a local plugin file. If you rebuild or host the helper elsewhere, upload `dist/vc-narrator-speech.dll` to a direct HTTPS URL and update both values near the top of `vc-narrator.js`:

- `SPEECH_URL`: your direct download URL, not a GitHub `blob` webpage.
- `SPEECH_SHA256`: the contents of `dist/vc-narrator-speech.sha256`.

The included DLL has this SHA-256:

```text
7b728344199626a85bd38c4894a76cbbc50fd9a3c82e4a35820db750c3102ad5
```

## Rebuild the native helper

On Linux, either install MinGW-w64 or use Zig:

```sh
sh native/build.sh
```

Or point the script at a Zig executable:

```sh
ZIG=/path/to/zig sh native/build.sh
```

On Windows, open an **x64 Native Tools Command Prompt for Visual Studio** and run:

```powershell
powershell -ExecutionPolicy Bypass -File native/build.ps1
```

The scripts rebuild the DLL and its `.sha256` file. Update `SPEECH_SHA256` in `vc-narrator.js` whenever the DLL changes, and upload that exact DLL to the configured HTTPS URL.

## Verify

Run the JavaScript tests with Node.js:

```sh
node --test test/vc-narrator.test.js
```

The current workspace passes all 12 tests, and the DLL cross-compiles as a PE32+ Windows x86-64 library with the required `sunbird_native_init`, `sunbird_native_unload`, `speak`, and `voices` exports. Live Phoenix event delivery and actual SAPI audio have not been tested on Windows yet.

If narration does not work, open **Settings → Sunbird → Console** and check for URL/hash, native-permission, gateway-event, or SAPI errors.

## Attribution and license

- Original Vencord plugin: [VcNarrator](https://github.com/Vendicated/Vencord/tree/main/src/plugins/vcNarrator), by **Ven**, GPL-3.0-or-later.
- Behavior reference and added options: [6gah/yapfast-plugin-ports](https://github.com/6gah/yapfast-plugin-ports/tree/main/plugins/vc-narrator), GPL-3.0-or-later.
- Sunbird API: [sunbird-tools/sunbird](https://github.com/sunbird-tools/sunbird).

This port is distributed under **GPL-3.0-or-later**. See `LICENSE`.
