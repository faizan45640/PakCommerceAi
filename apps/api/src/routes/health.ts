import { Router } from "express";

import { getQueueStatus } from "../queue/store-sync-queue.js";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.json({ status: "ok", service: "api", queue: getQueueStatus() });
});
