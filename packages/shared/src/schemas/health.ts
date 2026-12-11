import { z } from "zod";
import { API_SERVICE_NAME } from "../types/health.js";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal(API_SERVICE_NAME),
  timestamp: z.string().min(1),
});
