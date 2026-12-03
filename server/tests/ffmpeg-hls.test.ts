import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { createApp } from "../src/app.ts";
import { CatalogService } from "../src/services/catalog.service.ts";
import { HlsService, isValidHlsFileName } from "../src/services/hls.service.ts";
import { MediaService } from "../src/services/media.service.ts";
import { evaluateRokuCompatibility, ProbeService } from "../src/services/probe.service.ts";
import { StreamService } from "../src/services/stream.service.ts";

const execFileAsync = promisify(execFile);

describe("Phase 3 Unit Tests (Codec Compatibility & HLS Asset Validation)", () => {
  it("classifies Roku-native audio codecs as Direct Play", () => {
    assert.equal(evaluateRokuCompatibility("h264", ["mp3", "aac"]).needsAudioTranscode, false);
    assert.equal(evaluateRokuCompatibility("h264", ["aac"]).needsAudioTranscode, false);
    assert.equal(evaluateRokuCompatibility("hevc", ["ac3"]).needsAudioTranscode, false);
    assert.equal(evaluateRokuCompatibility("h264", ["eac3"]).needsAudioTranscode, false);
    assert.equal(evaluateRokuCompatibility("h264", []).needsAudioTranscode, false);
  });

  it("classifies incompatible primary audio codecs as needing HLS AAC transcoding", () => {
    for (const codec of ["mp2", "dts", "opus", "vorbis", "truehd", "flac"]) {
      const result = evaluateRokuCompatibility("h264", [codec]);
      assert.equal(result.compatibleDirectAudio, false);
      assert.equal(result.needsAudioTranscode, true);
      assert.equal(result.primaryAudioCodec, codec);
    }
  });

  it("strictly validates HLS asset filenames against path traversal", () => {
    assert.equal(isValidHlsFileName("index.m3u8"), true);
    assert.equal(isValidHlsFileName("seg_00000.ts"), true);
    assert.equal(isValidHlsFileName("seg_12345.ts"), true);

    assert.equal(isValidHlsFileName("../secret.txt"), false);
    assert.equal(isValidHlsFileName("seg_1.ts"), false);
    assert.equal(isValidHlsFileName("other.m3u8"), false);
    assert.equal(isValidHlsFileName("seg_00000.ts/extra"), false);
  });
});

describe("Phase 3 End-to-End (ffprobe + FFmpeg On-Demand HLS)", () => {
  let tempDir: string;
  let cacheDir: string;
  let server: http.Server;
  let mediaService: MediaService;
  let baseUrl: string;

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "roku-hls-e2e-"));
    cacheDir = path.join(tempDir, ".transcode-cache");

    const compatPath = path.join(tempDir, "compat-aac.mkv");
    const incompatPath = path.join(tempDir, "incompat-mp2.mkv");

    // Generate two tiny real 3-second H.264 MKV test clips (one AAC, one MP2)
    await execFileAsync("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=3:size=320x240:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=3",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "ultrafast",
      "-c:a",
      "aac",
      "-ac",
      "2",
      compatPath,
    ]);

    await execFileAsync("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=3:size=320x240:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=660:duration=3",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "ultrafast",
      "-c:a",
      "mp2",
      "-ac",
      "2",
      incompatPath,
    ]);

    const catalogService = new CatalogService(tempDir);
    mediaService = new MediaService({
      streamService: new StreamService(),
      probeService: new ProbeService({ cacheDir }),
      hlsService: new HlsService({ cacheDir, segmentDurationSec: 2 }),
    });

    const app = createApp({
      config: {
        port: 3000,
        mediaDir: tempDir,
        hostIp: "192.168.1.99",
        transcodeCacheDir: cacheDir,
      },
      hostIp: "192.168.1.99",
      catalogService,
      mediaService,
      enableLogging: false,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await mediaService.shutdown();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("routes AAC MKV to Direct Play and MP2 MKV to on-demand HLS with transcoded AAC audio", async () => {
    const listRes = await fetch(`${baseUrl}/videos`);
    assert.equal(listRes.status, 200);

    const body = (await listRes.json()) as {
      videos: Array<{
        id: string;
        fileName: string;
        streamUrl: string;
        streamFormat: string;
        playbackMode: string;
        videoCodec: string | null;
        audioCodec: string | null;
      }>;
    };

    const aacVideo = body.videos.find((v) => v.fileName === "compat-aac.mkv");
    const mp2Video = body.videos.find((v) => v.fileName === "incompat-mp2.mkv");
    assert.ok(aacVideo);
    assert.ok(mp2Video);

    // Compatible file stays on Direct Play
    assert.equal(aacVideo.videoCodec, "h264");
    assert.equal(aacVideo.audioCodec, "aac");
    assert.equal(aacVideo.playbackMode, "direct");
    assert.equal(aacVideo.streamFormat, "mkv");
    assert.equal(aacVideo.streamUrl, `http://192.168.1.99:3000/stream/${aacVideo.id}`);

    // Incompatible MP2 file is automatically routed to HLS
    assert.equal(mp2Video.videoCodec, "h264");
    assert.equal(mp2Video.audioCodec, "mp2");
    assert.equal(mp2Video.playbackMode, "hls");
    assert.equal(mp2Video.streamFormat, "hls");
    assert.equal(mp2Video.streamUrl, `http://192.168.1.99:3000/hls/${mp2Video.id}/index.m3u8`);

    // Request HLS playlist -> triggers ffmpeg on-demand
    const playlistRes = await fetch(`${baseUrl}/hls/${mp2Video.id}/index.m3u8`);
    assert.equal(playlistRes.status, 200);
    assert.match(playlistRes.headers.get("content-type") ?? "", /application\/vnd\.apple\.mpegurl/i);

    const playlistText = await playlistRes.text();
    assert.ok(playlistText.includes("#EXTM3U"));
    assert.ok(playlistText.includes("seg_00000.ts"));

    // Request first HLS segment -> valid MPEG-TS starting with sync byte 0x47
    const segRes = await fetch(`${baseUrl}/hls/${mp2Video.id}/seg_00000.ts`);
    assert.equal(segRes.status, 200);
    assert.equal(segRes.headers.get("content-type"), "video/mp2t");

    const segBuffer = Buffer.from(await segRes.arrayBuffer());
    assert.ok(segBuffer.length > 1000);
    assert.equal(segBuffer[0], 0x47);

    // Probe generated segment with ffprobe to prove video=h264 (copied) and audio=aac (transcoded)
    const segDiskPath = path.join(cacheDir, mp2Video.id, "seg_00000.ts");
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_entries",
      "stream=codec_type,codec_name",
      segDiskPath,
    ]);
    const segProbe = JSON.parse(stdout) as { streams: Array<{ codec_type: string; codec_name: string }> };
    const videoStream = segProbe.streams.find((s) => s.codec_type === "video");
    const audioStream = segProbe.streams.find((s) => s.codec_type === "audio");

    assert.equal(videoStream?.codec_name, "h264");
    assert.equal(audioStream?.codec_name, "aac");

    // Reject invalid HLS asset names
    const badAssetRes = await fetch(`${baseUrl}/hls/${mp2Video.id}/evil.txt`);
    assert.equal(badAssetRes.status, 400);
  });
});
