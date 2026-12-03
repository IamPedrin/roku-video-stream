import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { CatalogItem, MediaProbeResult } from "../types/media.ts";

const execFileAsync = promisify(execFile);

/**
 * Audio codecs natively supported by Roku OS in Direct Play (.mp4 / .mkv).
 * Codecs outside this set (e.g., mp2, dts, opus, vorbis, truehd, flac) are
 * routed to on-demand HLS with audio-only AAC transcoding (-c:v copy -c:a aac).
 */
export const ROKU_NATIVE_AUDIO_CODECS = new Set([
  "aac",
  "mp3",
  "ac3",
  "eac3",
]);

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
}

interface DiskCacheEntry {
  fingerprint: string;
  result: MediaProbeResult;
}

export function evaluateRokuCompatibility(
  videoCodec: string | null,
  audioCodecs: string[],
): MediaProbeResult {
  const normalizedAudio = audioCodecs
    .map((codec) => codec.trim().toLowerCase())
    .filter((codec) => codec.length > 0);
  const primaryAudioCodec = normalizedAudio[0] ?? null;

  if (primaryAudioCodec === null) {
    // Video-only file: no audio stream to transcode
    return {
      videoCodec,
      audioCodecs: normalizedAudio,
      primaryAudioCodec: null,
      compatibleDirectAudio: true,
      needsAudioTranscode: false,
    };
  }

  const compatibleDirectAudio = ROKU_NATIVE_AUDIO_CODECS.has(primaryAudioCodec);

  return {
    videoCodec,
    audioCodecs: normalizedAudio,
    primaryAudioCodec,
    compatibleDirectAudio,
    needsAudioTranscode: !compatibleDirectAudio,
  };
}

export interface ProbeServiceOptions {
  cacheDir?: string;
  ffprobeBin?: string;
  concurrency?: number;
  enabled?: boolean;
}

export class ProbeService {
  private readonly cacheFilePath: string | null;
  private readonly ffprobeBin: string;
  private readonly concurrency: number;
  private readonly enabled: boolean;
  private readonly memoryCache: Map<string, DiskCacheEntry>;
  private readonly inFlight: Map<string, Promise<MediaProbeResult>>;
  private cacheLoaded: boolean;
  private dirty: boolean;

  constructor(options: ProbeServiceOptions = {}) {
    this.cacheFilePath = options.cacheDir
      ? path.join(options.cacheDir, "probe-cache.json")
      : null;
    this.ffprobeBin = options.ffprobeBin ?? "ffprobe";
    this.concurrency = Math.max(1, options.concurrency ?? 6);
    this.enabled = options.enabled ?? true;
    this.memoryCache = new Map();
    this.inFlight = new Map();
    this.cacheLoaded = false;
    this.dirty = false;
  }

  private getFingerprint(item: CatalogItem): string {
    return `${item.sizeBytes}:${Math.trunc(item.mtimeMs)}`;
  }

  private async ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;

    if (!this.cacheFilePath) return;

    try {
      const raw = await fs.readFile(this.cacheFilePath, "utf-8");
      const parsed = JSON.parse(raw) as Record<string, DiskCacheEntry>;
      for (const [key, entry] of Object.entries(parsed)) {
        if (entry && typeof entry.fingerprint === "string" && entry.result) {
          this.memoryCache.set(key, entry);
        }
      }
    } catch {
      // Cache file does not exist yet or is unreadable — start fresh
    }
  }

  async persistCache(): Promise<void> {
    if (!this.cacheFilePath || !this.dirty) return;
    this.dirty = false;

    try {
      await fs.mkdir(path.dirname(this.cacheFilePath), { recursive: true });
      const payload = Object.fromEntries(this.memoryCache.entries());
      await fs.writeFile(this.cacheFilePath, JSON.stringify(payload, null, 2), "utf-8");
    } catch (err) {
      console.warn("[ProbeService] Unable to persist probe cache:", err);
    }
  }

  async probe(item: CatalogItem): Promise<MediaProbeResult> {
    if (!this.enabled) {
      return evaluateRokuCompatibility(null, []);
    }

    await this.ensureCacheLoaded();

    const fingerprint = this.getFingerprint(item);
    const cached = this.memoryCache.get(item.id);
    if (cached && cached.fingerprint === fingerprint) {
      return cached.result;
    }

    const pending = this.inFlight.get(item.id);
    if (pending) {
      return pending;
    }

    const promise = this.runFfprobe(item)
      .then((result) => {
        this.memoryCache.set(item.id, { fingerprint, result });
        this.dirty = true;
        return result;
      })
      .finally(() => {
        this.inFlight.delete(item.id);
      });

    this.inFlight.set(item.id, promise);
    return promise;
  }

  async probeMany(items: CatalogItem[]): Promise<Map<string, MediaProbeResult>> {
    await this.ensureCacheLoaded();

    const results = new Map<string, MediaProbeResult>();
    if (items.length === 0) {
      return results;
    }

    let cursor = 0;
    const workerCount = Math.min(this.concurrency, items.length);

    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        const item = items[index];
        if (!item) continue;

        const probeResult = await this.probe(item);
        results.set(item.id, probeResult);
      }
    });

    await Promise.all(workers);
    await this.persistCache();

    return results;
  }

  private async runFfprobe(item: CatalogItem): Promise<MediaProbeResult> {
    try {
      const { stdout } = await execFileAsync(
        this.ffprobeBin,
        [
          "-v",
          "quiet",
          "-print_format",
          "json",
          "-show_entries",
          "stream=codec_type,codec_name",
          item.filePath,
        ],
        {
          timeout: 10000,
          maxBuffer: 1024 * 1024,
        },
      );

      const parsed = JSON.parse(stdout) as FfprobeOutput;
      const streams = Array.isArray(parsed.streams) ? parsed.streams : [];

      let videoCodec: string | null = null;
      const audioCodecs: string[] = [];

      for (const stream of streams) {
        const codecType = stream.codec_type?.toLowerCase();
        const codecName = stream.codec_name?.toLowerCase();
        if (!codecName) continue;

        if (codecType === "video" && videoCodec === null) {
          videoCodec = codecName;
        } else if (codecType === "audio") {
          audioCodecs.push(codecName);
        }
      }

      return evaluateRokuCompatibility(videoCodec, audioCodecs);
    } catch (err) {
      console.warn(
        `[ProbeService] ffprobe failed for "${item.relativePath}", falling back to Direct Play:`,
        err instanceof Error ? err.message : err,
      );
      return evaluateRokuCompatibility(null, []);
    }
  }
}
