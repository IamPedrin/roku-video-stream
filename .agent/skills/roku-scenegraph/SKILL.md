---
name: roku-scenegraph
description: >-
  Critical rules, architecture patterns, packaging requirements, focus management,
  and debugging procedures for Roku BrightScript and SceneGraph (XML) apps.
  Use when creating, editing, packaging, sideloading, or debugging any Roku channel
  or SceneGraph component.
---

# Roku BrightScript & SceneGraph Development Guide

This skill captures the non-negotiable platform rules for building, packaging, sideloading, and debugging Roku channels with BrightScript and SceneGraph (RSG).

---

## 1. Mandatory `.zip` Structure for Sideloading

Roku's Developer Installer (`http://<ROKU_IP>`) strictly requires the channel files to live at the **root** of the `.zip` archive — **never** wrapped inside a parent folder (e.g., `roku-app/manifest` will fail with a missing manifest error).

```text
channel.zip (archive root)
├── manifest              # REQUIRED at root
├── source/               # REQUIRED: entry point main.brs and global helpers
│   └── main.brs
├── components/           # SceneGraph XML and companion .brs files
│   ├── MainScene.xml
│   ├── MainScene.brs
│   ├── VideoFetchTask.xml
│   └── VideoFetchTask.brs
└── images/               # Optional: splash screens and channel icons referenced in manifest
```

### Packaging Guardrails (Especially on Windows)
- **POSIX forward slashes (`/`) only:** Some older PowerShell `Compress-Archive` / .NET builds write Windows backslashes (`\`) into ZIP entry headers, which Roku OS rejects. Prefer a Node.js zip script (`archiver` / `yazl`) or `.NET System.IO.Compression.ZipArchive` normalizing entry names with `/` separators, or `tar -a -c -f` / `7z` run from inside `roku-app/`.
- **Exclude junk files:** Never include `.git/`, `.DS_Store`, `Thumbs.db`, `node_modules/`, or `*.zip` inside the channel archive.
- **Required `manifest` fields:** Include `title`, `major_version`, `minor_version`, `build_version`, `ui_resolutions=fhd` (or `hd,fhd`), and icon paths if provided (only reference image paths that actually exist inside the zip).

---

## 2. Threading Model & Mandatory `Task` Component for HTTP

SceneGraph enforces strict thread separation:
- **Render Thread:** Executes XML component scripts (`MainScene.brs`, UI callbacks, `onKeyEvent`). **Blocking I/O and `roUrlTransfer` are forbidden on the Render thread** and will fail or freeze the UI.
- **Task Thread:** Every network request (`roUrlTransfer`), JSON download, or blocking operation **must** run inside a `<Task>` component (`extends="Task"`).

### Standard `Task` Pattern (`roUrlTransfer`)
1. Define `<interface>` fields on the `<Task>` XML:
   - Input fields (e.g., `url` as `string`)
   - Output fields (e.g., `content` as `node`, `errorMessage` as `string`, `status` as `string`)
2. In `init()`, set `m.top.functionName = "executeFetch"`.
3. In `executeFetch()`:
   - Instantiate `transfer = CreateObject("roUrlTransfer")` and `port = CreateObject("roMessagePort")`.
   - Call `transfer.SetMessagePort(port)`, `transfer.SetUrl(m.top.url)`, `transfer.EnableEncodings(true)`.
   - If using HTTPS, call `transfer.SetCertificatesFile("common:/certs/ca-bundle.crt")` and `transfer.InitClientCertificates()`.
   - Use asynchronous transfer with timeout (`transfer.AsyncGetToString()` + `msg = Wait(10000, port)`) so the task never hangs indefinitely when the local server is unreachable or blocked by a firewall.
   - Verify `type(msg) = "roUrlEvent"`, check `code = msg.GetResponseCode()` (`200`), parse with `ParseJson(msg.GetString())`, and validate `<> invalid` before building nodes.
   - Assign the resulting `ContentNode` tree to `m.top.content` (or set `m.top.errorMessage` on failure).
4. Start the task from the Render thread via `m.fetchTask.control = "RUN"`.

---

## 3. Proper `ContentNode` Population (`LabelList` & `<Video>`)

Both `LabelList` and the native `<Video>` node consume `ContentNode` instances.

### Building the List Tree
```brightscript
rootNode = CreateObject("roSGNode", "ContentNode")
for each item in videosArray
    videoNode = rootNode.CreateChild("ContentNode")
    videoNode.title = item.title
    videoNode.url = item.streamUrl
    videoNode.streamFormat = item.streamFormat ' e.g. "mp4", "mkv", "hls"
    ' Optional custom fields must be added explicitly before assigning:
    videoNode.addFields({ videoId: item.id })
end for
```

### Key Rules
- **Standard fields:** `title`, `url`, `streamFormat`, `description`, `length` are built-in `ContentNode` fields. Any custom field (like `videoId`) **must** be registered with `addFields({ ... })` first — setting an undeclared field silently fails or causes errors.
- **`streamFormat` values:** Must be lowercase strings recognized by Roku OS: `"mp4"`, `"mkv"`, `"hls"`, `"dash"`.
- **Starting playback:**
  ```brightscript
  m.video.content = selectedNode
  m.video.visible = true
  m.video.setFocus(true)
  m.video.control = "play"
  ```
- **Stopping and cleaning up playback:**
  ```brightscript
  m.video.control = "stop"
  m.video.content = invalid
  m.video.visible = false
  m.videoList.setFocus(true)
  ```
  Setting `m.video.content = invalid` releases the previous stream state cleanly.

---

## 4. Explicit Focus Management & `onKeyEvent`

Roku SceneGraph does **not** automatically transfer remote-control focus when showing, hiding, or creating nodes. Lost focus leaves the app completely unresponsive to the remote.

### Rules
1. **Initial focus:** Always call `m.videoList.setFocus(true)` once the scene initializes or after data loads.
2. **Focus handoff to `<Video>`:** Always call `m.video.setFocus(true)` when entering playback so Play/Pause, FF/RW, and trick-play keys reach the `<Video>` node.
3. **Handling `back` in `onKeyEvent(key as String, press as Boolean) as Boolean`:**
   - Always guard with `if not press then return false`.
   - When `key = "back"` and `m.video.visible` is `true`:
     - Stop playback, clear `content`, hide `m.video`, restore focus via `m.videoList.setFocus(true)`, and **return `true`** (consuming the event so Roku OS does not exit the channel).
   - When `key = "back"` on the main list screen: return `false` so Roku OS exits cleanly to the Home screen.
4. **Observing `<Video>` state:** Always observe `m.video.observeField("state", "onVideoStateChanged")`:
   - On `"finished"`: stop, hide player, restore focus to `m.videoList`.
   - On `"error"`: log `m.video.errorCode`, `m.video.errorMsg`, and `m.video.errorStr`, show a readable error banner/label on `MainScene`, hide player, and restore focus to `m.videoList`.

---

## 5. Media & Codec Compatibility (Direct Play vs. FFmpeg Fallback)

- **HTTP Range Requests (`206 Partial Content`):** Required for progressive Direct Play (`.mp4` / `.mkv`) so the Roku `<Video>` player can probe container headers (e.g., `moov` atom / Matroska cues) and support pause, seek, fast-forward, and rewind.
- **Supported codecs (typical Roku devices):**
  - **Video:** H.264 (AVC), HEVC (H.265 on 4K models).
  - **Audio:** AAC (LC), AC-3, E-AC-3, MP3.
- **Known pitfalls:**
  - **MP2 (`mpga` / MPEG Audio Layer 1/2)** and **DTS** tracks inside `.mkv` commonly play **silent** or trigger a playback error on Roku.
  - **Remux/audio-only transcode fix:** Copy the video stream untouched (`-c:v copy`) and transcode only audio to stereo AAC (`-c:a aac -b:a 192k -ac 2`), served as fragmented MP4 or HLS (`.m3u8` + `.ts`/`.m4s` with `streamFormat = "hls"`).

---

## 6. Debugging via Telnet Console (Port `8085`)

Roku exposes live BrightScript stdout (`print`), XML parse errors, and runtime crash stack traces over Telnet on port **`8085`**.

### Connecting from Windows
- **Telnet client (if enabled):** `telnet <ROKU_IP> 8085`
- **PuTTY:** Connection type `Telnet` (or `Raw`), Host `<ROKU_IP>`, Port `8085`.
- **PowerShell (no extra tools required):**
  ```powershell
  $client = New-Object System.Net.Sockets.TcpClient("<ROKU_IP>", 8085)
  $reader = New-Object System.IO.StreamReader($client.GetStream())
  while ($client.Connected) { $line = $reader.ReadLine(); if ($null -ne $line) { Write-Host $line } }
  ```
- **Useful ports on Roku in Developer Mode:**
  - `80`: Web Installer UI (`http://<ROKU_IP>`) for uploading `.zip` packages (user: `rokudev`).
  - `8085`: BrightScript debug console (stdout, compile errors, runtime debugger).
  - `8080`: SceneGraph inspection console (e.g., `sgnodes all`, `sgnodes roots`, `fps_display 1`).

### Debugging Checklist
- Add structured `print "[MainScene] ..."` and `print "[VideoFetchTask] ..."` statements at every state transition.
- If the `<Video>` screen flashes black and exits, immediately inspect `8085` for `errorCode`, `errorMsg`, `errorStr`, and HTTP response status.
- If the app cannot reach the PC server, test `http://<PC_LAN_IP>:<PORT>/videos` from a phone on the same Wi-Fi to isolate Windows Defender Firewall vs. Roku code issues.
