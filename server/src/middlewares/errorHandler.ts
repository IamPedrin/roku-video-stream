import type { Request, Response, NextFunction } from "express";
import { AppError, NotFoundError } from "../utils/errors.ts";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (res.headersSent) {
    return;
  }

  if (err instanceof AppError) {
    for (const [header, value] of Object.entries(err.headers)) {
      res.setHeader(header, value);
    }
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
    });
    return;
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  console.error("[ServerError]", err);

  res.status(500).json({
    error: "INTERNAL_SERVER_ERROR",
    message,
  });
}
