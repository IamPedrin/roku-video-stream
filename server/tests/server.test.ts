import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type http from "node:http";
import { createApp } from "../src/app.ts";
import { parseRangeHeader } from "../src/services/stream.service.ts";
import { RangeNotSatisfiableError } from "../src/utils/errors.ts";

describe("parseRangeHeader", () => {
  it("parses explicit start-end ranges", () => {
    const range = parseRangeHeader("bytes=0-99", 1000);
    assert.deepEqual(range, { start: 0, end: 99, chunkSize: 100, totalSize: 1000 });
  });

  it("parses open-ended ranges", () => {
    const range = parseRangeHeader("bytes=500-", 1000);
    assert.deepEqual(range, { start: 500, end: 999, chunkSize: 500, totalSize: 1000 });
  });

  it("clamps end when exceeding totalSize per RFC 9110", () => {
    const range = parseRangeHeader("bytes=900-5000", 1000);
    assert.deepEqual(range, { start: 900, end: 999, chunkSize: 100, totalSize: 1000 });
  });

  it("parses suffix byte ranges (bytes=-N)", () => {
    const range = parseRangeHeader("bytes=-128", 1000);
    assert.deepEqual(range, { start: 872, end: 999, chunkSize: 128, totalSize: 1000 });
  });

  it("throws RangeNotSatisfiableError (416) on invalid or out-of-bounds ranges", () => {
    for (const invalid of ["bytes=1000-1010", "bytes=500-100", "bytes=abc", "items=0-10", "bytes=-"]) {
      assert.throws(
        () => parseRangeHeader(invalid, 1000),
        (err: unknown) => {
          assert.ok(err instanceof RangeNotSatisfiableError);
          assert.equal(err.statusCode, 416);
          assert.equal(err.headers["Content-Range"], "bytes */1000");
          return true;
        },
      );
    }
  });
});

describe("Roku Local Video Stream API (Integration)", () => {
  let tempDir: string;
  let server: http.Server;
  let baseUrl: string;
  const mkvPayload = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", "utf-8");
  const mp4Payload = Buffer.from("MP4-SAMPLE-PAYLOAD-CONTENT-1234567890", "utf-8");

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "roku-stream-test-"));

    await fs.mkdir(path.join(tempDir, "Anime A"), { recursive: true });
    await fs.mkdir(path.join(tempDir, "Anime B"), { recursive: true });

    await fs.writeFile(path.join(tempDir, "Anime A", "Episódio 10.mkv"), mkvPayload);
    await fs.writeFile(path.join(tempDir, "Anime A", "Episódio 2.mkv"), mkvPayload);
    await fs.writeFile(path.join(tempDir, "Anime A", "bonus.mkv"), mkvPayload);
    await fs.writeFile(path.join(tempDir, "Anime B", "bonus.mkv"), mkvPayload);
    await fs.writeFile(path.join(tempDir, "Anime B", "01.mp4"), mp4Payload);
    await fs.writeFile(path.join(tempDir, "Anime A", "ignore-me.txt"), "not a video");

    const app = createApp({
      config: {
        port: 3000,
        mediaDir: tempDir,
        hostIp: "192.168.1.99",
        transcodeCacheDir: path.join(tempDir, ".cache"),
      },
      hostIp: "192.168.1.99",
      enableLogging: false,
      enableProbe: false,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("GET /health returns status and recursive video count", async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; videoCount: number; hostIp: string };
    assert.equal(body.status, "ok");
    assert.equal(body.videoCount, 5);
    assert.equal(body.hostIp, "192.168.1.99");
  });

  it("GET /videos scans subfolders recursively, filters extensions, sorts naturally, and avoids ID collisions", async () => {
    const res = await fetch(`${baseUrl}/videos`);
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      count: number;
      videos: Array<{
        id: string;
        title: string;
        folder: string;
        fileName: string;
        streamUrl: string;
        streamFormat: string;
        playbackMode: string;
      }>;
    };

    assert.equal(body.count, 5);

    // Natural sort inside Anime A: Episódio 2 before Episódio 10
    const animeA = body.videos.filter((v) => v.folder === "Anime A");
    assert.deepEqual(
      animeA.map((v) => v.title),
      ["bonus", "Episódio 2", "Episódio 10"],
    );

    // Same filename in different folders must have distinct 12-char hex IDs
    const bonusIds = body.videos.filter((v) => v.fileName === "bonus.mkv").map((v) => v.id);
    assert.equal(bonusIds.length, 2);
    assert.notEqual(bonusIds[0], bonusIds[1]);

    for (const video of body.videos) {
      assert.match(video.id, /^[a-f0-9]{12}$/);
      assert.equal(video.streamUrl, `http://192.168.1.99:3000/stream/${video.id}`);
      assert.equal(video.playbackMode, "direct");
    }
  });

  it("GET & HEAD /stream/:id support full responses, 206 Partial Content, suffix ranges, and 416/404/400", async () => {
    const listRes = await fetch(`${baseUrl}/videos`);
    const { videos } = (await listRes.json()) as {
      videos: Array<{ id: string; fileName: string; streamFormat: string }>;
    };

    const mkv = videos.find((v) => v.fileName === "Episódio 2.mkv");
    const mp4 = videos.find((v) => v.fileName === "01.mp4");
    assert.ok(mkv);
    assert.ok(mp4);

    // HEAD request
    const headRes = await fetch(`${baseUrl}/stream/${mkv.id}`, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("accept-ranges"), "bytes");
    assert.equal(headRes.headers.get("content-type"), "video/x-matroska");
    assert.equal(headRes.headers.get("content-length"), String(mkvPayload.length));
    assert.equal((await headRes.arrayBuffer()).byteLength, 0);

    // Full GET (200) for MP4
    const fullRes = await fetch(`${baseUrl}/stream/${mp4.id}`);
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers.get("content-type"), "video/mp4");
    assert.deepEqual(Buffer.from(await fullRes.arrayBuffer()), mp4Payload);

    // Explicit Range (206) for MKV
    const rangeRes = await fetch(`${baseUrl}/stream/${mkv.id}`, {
      headers: { Range: "bytes=0-15" },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("content-type"), "video/x-matroska");
    assert.equal(rangeRes.headers.get("content-range"), `bytes 0-15/${mkvPayload.length}`);
    assert.equal(rangeRes.headers.get("content-length"), "16");
    assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), mkvPayload.subarray(0, 16));

    // Suffix Range (206)
    const suffixRes = await fetch(`${baseUrl}/stream/${mkv.id}`, {
      headers: { Range: "bytes=-10" },
    });
    assert.equal(suffixRes.status, 206);
    assert.equal(
      suffixRes.headers.get("content-range"),
      `bytes ${mkvPayload.length - 10}-${mkvPayload.length - 1}/${mkvPayload.length}`,
    );
    assert.deepEqual(
      Buffer.from(await suffixRes.arrayBuffer()),
      mkvPayload.subarray(mkvPayload.length - 10),
    );

    // Out-of-bounds Range (416)
    const invalidRangeRes = await fetch(`${baseUrl}/stream/${mkv.id}`, {
      headers: { Range: "bytes=999999-" },
    });
    assert.equal(invalidRangeRes.status, 416);
    assert.equal(invalidRangeRes.headers.get("content-range"), `bytes */${mkvPayload.length}`);

    // Missing valid ID (404)
    const notFoundRes = await fetch(`${baseUrl}/stream/abcdef012345`);
    assert.equal(notFoundRes.status, 404);

    // Malformed ID (400)
    const badIdRes = await fetch(`${baseUrl}/stream/invalid-id!`);
    assert.equal(badIdRes.status, 400);
  });
});
