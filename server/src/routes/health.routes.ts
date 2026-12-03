import { Router } from "express";
import type { CatalogService } from "../services/catalog.service.ts";

export interface HealthRouteDeps {
  hostIp: string;
  port: number;
  mediaDir: string;
  catalogService: CatalogService;
}

export function createHealthRoutes(deps: HealthRouteDeps): Router {
  const router = Router();

  router.get("/health", async (_req, res) => {
    const videos = await deps.catalogService.listVideos();
    res.status(200).json({
      status: "ok",
      hostIp: deps.hostIp,
      port: deps.port,
      baseUrl: `http://${deps.hostIp}:${deps.port}`,
      mediaDir: deps.mediaDir,
      videoCount: videos.length,
    });
  });

  return router;
}
