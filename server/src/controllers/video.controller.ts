import type { Request, Response } from "express";
import type { RokuVideoDto } from "../types/media.ts";
import type { CatalogService } from "../services/catalog.service.ts";
import type { MediaService } from "../services/media.service.ts";
import { BadRequestError, NotFoundError } from "../utils/errors.ts";

export interface VideoControllerDeps {
  catalogService: CatalogService;
  mediaService: MediaService;
  baseUrl: string;
}

const VALID_ID_PATTERN = /^[a-f0-9]{12}$/i;

function extractParam(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
}

export class VideoController {
  private readonly catalogService: CatalogService;
  private readonly mediaService: MediaService;
  private readonly baseUrl: string;

  constructor(deps: VideoControllerDeps) {
    this.catalogService = deps.catalogService;
    this.mediaService = deps.mediaService;
    this.baseUrl = deps.baseUrl;
  }

  listVideos = async (_req: Request, res: Response): Promise<void> => {
    const items = await this.catalogService.listVideos();
    const descriptors = await this.mediaService.resolvePlaybackDescriptors(items, this.baseUrl);

    const videos: RokuVideoDto[] = items.map((item) => {
      const playback = descriptors.get(item.id) ?? {
        streamUrl: `${this.baseUrl}/stream/${item.id}`,
        streamFormat: item.format,
        playbackMode: "direct" as const,
        videoCodec: null,
        audioCodec: null,
      };

      return {
        id: item.id,
        title: item.title,
        folder: item.folder,
        fileName: item.fileName,
        relativePath: item.relativePath,
        streamUrl: playback.streamUrl,
        streamFormat: playback.streamFormat,
        sizeBytes: item.sizeBytes,
        playbackMode: playback.playbackMode,
        videoCodec: playback.videoCodec,
        audioCodec: playback.audioCodec,
      };
    });

    res.status(200).json({
      server: this.baseUrl,
      count: videos.length,
      videos,
    });
  };

  streamVideo = async (req: Request, res: Response): Promise<void> => {
    const id = extractParam(req.params.id);
    if (!VALID_ID_PATTERN.test(id)) {
      throw new BadRequestError("Invalid video ID format");
    }

    const item = await this.catalogService.getVideoById(id);
    if (!item) {
      throw new NotFoundError(`Video not found: ${id}`);
    }

    await this.mediaService.serveDirectStream(item, req, res);
  };

  serveHlsAsset = async (req: Request, res: Response): Promise<void> => {
    const id = extractParam(req.params.id);
    const fileName = extractParam(req.params.fileName);

    if (!VALID_ID_PATTERN.test(id)) {
      throw new BadRequestError("Invalid video ID format");
    }

    const item = await this.catalogService.getVideoById(id);
    if (!item) {
      throw new NotFoundError(`Video not found: ${id}`);
    }

    await this.mediaService.serveHlsAsset(item, fileName, res);
  };
}
