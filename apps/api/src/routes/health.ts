import { API_SERVICE_NAME, healthResponseSchema } from "@virallens/shared";
import type { HealthResponse } from "@virallens/shared";
import { Router } from "express";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  const body: HealthResponse = healthResponseSchema.parse({
    status: "ok",
    service: API_SERVICE_NAME,
    timestamp: new Date().toISOString(),
  });

  res.status(200).json(body);
});
