import fs from "node:fs/promises";
import path from "node:path";
import type { CatalogItem, VideoFormat } from "../types/media.ts";
import { generateMediaId } from "../utils/hash.ts";

interface FormatSpec {
  format: VideoFormat;
  mimeType: string;
}

const SUPPORTED_EXTENSIONS: Record<string, FormatSpec> = {
  ".mp4": { format: "mp4", mimeType: "video/mp4" },
  ".mkv": { format: "mkv", mimeType: "video/x-matroska" },
};

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export class CatalogService {
  readonly mediaDir: string;
  private itemsById: Map<string, CatalogItem>;
  private lastScanCount: number;

  constructor(mediaDir: string) {
    this.mediaDir = mediaDir;
    this.itemsById = new Map();
    this.lastScanCount = 0;
  }

  async verifyMediaDir(): Promise<void> {
    const stat = await fs.stat(this.mediaDir).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      throw new Error(`MEDIA_DIR does not exist or is not a directory: ${this.mediaDir}`);
    }
  }

  async listVideos(): Promise<CatalogItem[]> {
    const collected: CatalogItem[] = [];
    await this.scanDirectory(this.mediaDir, collected);

    collected.sort((a, b) => {
      const folderCmp = naturalCollator.compare(a.folder, b.folder);
      if (folderCmp !== 0) return folderCmp;
      return naturalCollator.compare(a.fileName, b.fileName);
    });

    const nextMap = new Map<string, CatalogItem>();
    for (const item of collected) {
      nextMap.set(item.id, item);
    }

    this.itemsById = nextMap;
    this.lastScanCount = collected.length;
    return collected;
  }

  async getVideoById(id: string): Promise<CatalogItem | undefined> {
    const cached = this.itemsById.get(id);
    if (cached) {
      return cached;
    }

    await this.listVideos();
    return this.itemsById.get(id);
  }

  getCachedCount(): number {
    return this.lastScanCount;
  }

  private async scanDirectory(currentDir: string, acc: CatalogItem[]): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch (err) {
      console.warn(`[CatalogService] Unable to read directory "${currentDir}":`, err);
      return;
    }

    for (const entry of entries) {
      // Skip hidden files/folders (e.g., .DS_Store, .transcode-cache)
      if (entry.name.startsWith(".")) {
        continue;
      }

      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        await this.scanDirectory(fullPath, acc);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      const spec = SUPPORTED_EXTENSIONS[ext];
      if (!spec) {
        continue;
      }

      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch (err) {
        console.warn(`[CatalogService] Unable to stat file "${fullPath}":`, err);
        continue;
      }

      const relativePath = path.relative(this.mediaDir, fullPath).replace(/\\/g, "/");
      const rawFolder = path.posix.dirname(relativePath);
      const folder = rawFolder === "." ? "" : rawFolder;
      const title = path.parse(entry.name).name.trim();

      acc.push({
        id: generateMediaId(relativePath),
        title,
        folder,
        fileName: entry.name,
        relativePath,
        filePath: fullPath,
        format: spec.format,
        mimeType: spec.mimeType,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
  }
}
