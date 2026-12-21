# VC Narrator for Sunbird Phoenix

A Windows x86-64 port of [Vencord's VcNarrator](https://github.com/Vendicated/Vencord/tree/main/src/plugins/vcNarrator), following the behavior and added options in the supplied [Yapfast port](https://github.com/6gah/yapfast-plugin-ports/tree/main/plugins/vc-narrator).

The installable plugin is JavaScript. A small native DLL provides Windows SAPI text-to-speech because Sunbird's QuickJS sandbox has no speech-synthesis or general audio-playback API.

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

Stage channels and your own departure are silent. Camera and stream stops are not announced. The camera message is empty by default, matching the supplied Yapfast port.

## Files

- `vc-narrator.js`: the plugin to install in Sunbird.
- `dist/vc-narrator-speech.dll`: prebuilt Windows x86-64 SAPI helper.
- `dist/vc-narrator-speech.sha256`: the hash pinned in the JavaScript file.
- `native/vc_narrator_speech.cpp`: native helper source.
- `native/build.sh` and `native/build.ps1`: Linux cross-build and Windows MSVC build scripts.
- `test/vc-narrator.test.js`: mocked Sunbird gateway/cache behavior tests.

## Install

The download URL and SHA-256 are already configured for the `v1.0.0` release in [Shanlayz/vc-narrator-sunbird](https://github.com/Shanlayz/vc-narrator-sunbird).

1. In Discord Phoenix, open **Settings → Sunbird → Plugins**, choose **+ File**, and install `vc-narrator.js`.
2. Allow the plugin's native-code permission when Sunbird asks. If the console says the permission is still missing, reload the plugin after approving it.
3. Open the plugin's settings and press **Test narrator**. Leave **Windows voice** empty for the default voice, or press **Copy installed voice names** and paste one exact name into that setting.

Sunbird downloads `dist/vc-narrator-speech.dll` from the pinned GitHub release and verifies it before loading. The plugin declares only `gateway` and `native`. It does not request Discord API, HTTP, message-write, or gateway-send permissions. The DLL itself contains no networking or Discord session code. Native permission is still highly privileged, so only install a DLL you built or verified.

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

- Original Vencord plugin: **VcNarrator**, by **Ven**, GPL-3.0-or-later.
- Supplied behavior reference and added options: **6gah/yapfast-plugin-ports**, GPL-3.0-or-later.
- Sunbird API: [sunbird-tools/sunbird](https://github.com/sunbird-tools/sunbird).

This port is distributed under **GPL-3.0-or-later**. See `LICENSE`.
