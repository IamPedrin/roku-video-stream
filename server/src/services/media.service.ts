import type { Request, Response } from "express";
import type { CatalogItem, MediaProbeResult, PlaybackDescriptor } from "../types/media.ts";
import { HlsService } from "./hls.service.ts";
import { ProbeService } from "./probe.service.ts";
import { StreamService } from "./stream.service.ts";

export interface MediaServiceDeps {
  streamService: StreamService;
  probeService: ProbeService;
  hlsService: HlsService;
}

/**
 * Decoupled media orchestration layer.
 *
 * - Inspects streams via ffprobe (cached by file size + mtime).
 * - Keeps Roku-compatible files (AAC, MP3, AC-3, E-AC-3) on zero-CPU Direct Play (/stream/:id).
 * - Automatically routes incompatible audio tracks (MP2, DTS, Opus, Vorbis, TrueHD, etc.)
 *   to on-demand HLS (/hls/:id/index.m3u8) with video stream copy (-c:v copy) and AAC audio (-c:a aac).
 */
export class MediaService {
  private readonly streamService: StreamService;
  private readonly probeService: ProbeService;
  private readonly hlsService: HlsService;

  constructor(deps: MediaServiceDeps) {
    this.streamService = deps.streamService;
    this.probeService = deps.probeService;
    this.hlsService = deps.hlsService;
  }

  private buildDescriptor(
    item: CatalogItem,
    probe: MediaProbeResult,
    baseUrl: string,
  ): PlaybackDescriptor {
    if (probe.needsAudioTranscode) {
      return {
        streamUrl: `${baseUrl}/hls/${item.id}/index.m3u8`,
        streamFormat: "hls",
        playbackMode: "hls",
        videoCodec: probe.videoCodec,
        audioCodec: probe.primaryAudioCodec,
      };
    }

    return {
      streamUrl: `${baseUrl}/stream/${item.id}`,
      streamFormat: item.format,
      playbackMode: "direct",
      videoCodec: probe.videoCodec,
      audioCodec: probe.primaryAudioCodec,
    };
  }

  async resolvePlaybackDescriptor(
    item: CatalogItem,
    baseUrl: string,
  ): Promise<PlaybackDescriptor> {
    const probe = await this.probeService.probe(item);
    await this.probeService.persistCache();
    return this.buildDescriptor(item, probe, baseUrl);
  }

  async resolvePlaybackDescriptors(
    items: CatalogItem[],
    baseUrl: string,
  ): Promise<Map<string, PlaybackDescriptor>> {
    const probes = await this.probeService.probeMany(items);
    const descriptors = new Map<string, PlaybackDescriptor>();

    for (const item of items) {
      const probe = probes.get(item.id) ?? {
        videoCodec: null,
        audioCodecs: [],
        primaryAudioCodec: null,
        compatibleDirectAudio: true,
        needsAudioTranscode: false,
      };
      descriptors.set(item.id, this.buildDescriptor(item, probe, baseUrl));
    }

    return descriptors;
  }

  async warmupProbeCache(items: CatalogItem[]): Promise<{ directCount: number; hlsCount: number }> {
    const probes = await this.probeService.probeMany(items);
    let directCount = 0;
    let hlsCount = 0;

    for (const probe of probes.values()) {
      if (probe.needsAudioTranscode) {
        hlsCount += 1;
      } else {
        directCount += 1;
      }
    }

    return { directCount, hlsCount };
  }

  async serveDirectStream(item: CatalogItem, req: Request, res: Response): Promise<void> {
    await this.streamService.streamFile(item, req, res);
  }

  async serveHlsAsset(item: CatalogItem, fileName: string, res: Response): Promise<void> {
    await this.hlsService.serveAsset(item, fileName, res);
  }

  async shutdown(): Promise<void> {
    await this.hlsService.shutdown();
    await this.probeService.persistCache();
  }
}
