export const API_SERVICE_NAME = "virallens-api" as const;

export type HealthStatus = "ok";

export type HealthResponse = {
  status: HealthStatus;
  service: typeof API_SERVICE_NAME;
  timestamp: string;
};
