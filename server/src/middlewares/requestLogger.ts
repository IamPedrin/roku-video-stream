import type { Request, Response, NextFunction } from "express";

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();
  const rangeHeader = req.headers.range;

  res.on("finish", () => {
    const durationMs = Date.now() - startedAt;
    const rangeInfo = rangeHeader ? ` [Range: ${rangeHeader}]` : "";
    console.log(
      `[${new Date().toISOString()}] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)${rangeInfo}`,
    );
  });

  next();
}
