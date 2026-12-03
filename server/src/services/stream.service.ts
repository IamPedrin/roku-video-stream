import fs from "node:fs";
import fsp from "node:fs/promises";
import type { Request, Response } from "express";
import type { ByteRange, CatalogItem } from "../types/media.ts";
import { NotFoundError, RangeNotSatisfiableError } from "../utils/errors.ts";

/**
 * Parses a single HTTP byte Range header according to RFC 9110:
 * - "bytes=0-1023"  (explicit range)
 * - "bytes=1024-"   (open-ended range to EOF)
 * - "bytes=-4096"   (suffix range: last N bytes, used by players to inspect MKV/MP4 trailers)
 */
export function parseRangeHeader(rangeHeader: string, totalSize: number): ByteRange {
  if (totalSize <= 0) {
    throw new RangeNotSatisfiableError(totalSize);
  }

  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    throw new RangeNotSatisfiableError(totalSize);
  }

  // Only handle the first byte range spec
  const firstSpec = trimmed.slice(6).split(",")[0]?.trim() ?? "";
  const match = /^(\d*)-(\d*)$/.exec(firstSpec);
  if (!match) {
    throw new RangeNotSatisfiableError(totalSize);
  }

  const startStr = match[1] ?? "";
  const endStr = match[2] ?? "";

  if (startStr === "" && endStr === "") {
    throw new RangeNotSatisfiableError(totalSize);
  }

  let start: number;
  let end: number;

  if (startStr === "") {
    // Suffix byte range: bytes=-<suffixLength>
    const suffixLength = Number.parseInt(endStr, 10);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      throw new RangeNotSatisfiableError(totalSize);
    }
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
      throw new RangeNotSatisfiableError(totalSize);
    }

    if (endStr === "") {
      end = totalSize - 1;
    } else {
      const parsedEnd = Number.parseInt(endStr, 10);
      if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) {
        throw new RangeNotSatisfiableError(totalSize);
      }
      end = Math.min(parsedEnd, totalSize - 1);
    }
  }

  return {
    start,
    end,
    chunkSize: end - start + 1,
    totalSize,
  };
}

export class StreamService {
  async streamFile(item: CatalogItem, req: Request, res: Response): Promise<void> {
    const stat = await fsp.stat(item.filePath).catch(() => null);
    if (!stat || !stat.isFile()) {
      throw new NotFoundError(`Video file is no longer accessible: ${item.id}`);
    }

    const totalSize = stat.size;
    const rangeHeader = req.headers.range;
    const isHead = req.method === "HEAD";

    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", item.mimeType);
    res.setHeader("Cache-Control", "no-cache");

    if (rangeHeader) {
      const range = parseRangeHeader(rangeHeader, totalSize);

      res.status(206);
      res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${range.totalSize}`);
      res.setHeader("Content-Length", String(range.chunkSize));

      if (isHead) {
        res.end();
        return;
      }

      this.pipeFileStream(item.filePath, res, { start: range.start, end: range.end });
      return;
    }

    res.status(200);
    res.setHeader("Content-Length", String(totalSize));

    if (isHead) {
      res.end();
      return;
    }

    this.pipeFileStream(item.filePath, res);
  }

  private pipeFileStream(
    filePath: string,
    res: Response,
    options?: { start: number; end: number },
  ): void {
    const readStream = fs.createReadStream(filePath, options);

    const cleanup = () => {
      if (!readStream.destroyed) {
        readStream.destroy();
      }
    };

    res.on("close", cleanup);

    readStream.on("error", (err) => {
      console.error(`[StreamService] Read error for "${filePath}":`, err.message);
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: "STREAM_ERROR", message: "Failed to read media file" });
      } else if (!res.destroyed) {
        res.destroy(err);
      }
    });

    readStream.pipe(res);
  }
}
