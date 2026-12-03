export type VideoFormat = "mp4" | "mkv";

export type StreamFormat = "mp4" | "mkv" | "hls";

export type PlaybackMode = "direct" | "hls";

export interface CatalogItem {
  id: string;
  title: string;
  folder: string;
  fileName: string;
  relativePath: string;
  filePath: string;
  format: VideoFormat;
  mimeType: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface MediaProbeResult {
  videoCodec: string | null;
  audioCodecs: string[];
  primaryAudioCodec: string | null;
  compatibleDirectAudio: boolean;
  needsAudioTranscode: boolean;
}

export interface PlaybackDescriptor {
  streamUrl: string;
  streamFormat: StreamFormat;
  playbackMode: PlaybackMode;
  videoCodec: string | null;
  audioCodec: string | null;
}

export interface RokuVideoDto {
  id: string;
  title: string;
  folder: string;
  fileName: string;
  relativePath: string;
  streamUrl: string;
  streamFormat: StreamFormat;
  sizeBytes: number;
  playbackMode: PlaybackMode;
  videoCodec: string | null;
  audioCodec: string | null;
}

export interface ByteRange {
  start: number;
  end: number;
  chunkSize: number;
  totalSize: number;
}
