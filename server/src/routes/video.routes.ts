import { Router } from "express";
import type { VideoController } from "../controllers/video.controller.ts";

export function createVideoRoutes(controller: VideoController): Router {
  const router = Router();

  router.get("/videos", controller.listVideos);
  router.head("/stream/:id", controller.streamVideo);
  router.get("/stream/:id", controller.streamVideo);
  router.get("/hls/:id/:fileName", controller.serveHlsAsset);

  return router;
}
