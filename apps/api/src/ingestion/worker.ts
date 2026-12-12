import { publicIngestionMessage } from "./errors.js";
import { claimNextIngestionJob, markJobFinished, markJobRetryable } from "./jobs.js";
import { ingestVersion, type IngestionDeps } from "./pipeline.js";

export async function processNextIngestionJob(deps: IngestionDeps): Promise<boolean> {
  const job = await claimNextIngestionJob();
  if (!job) {
    return false;
  }

  try {
    await ingestVersion(job.documentVersionId, deps);
    await markJobFinished(job.id, job.documentVersionId);
  } catch (error) {
    await markJobRetryable(job, publicIngestionMessage(error), deps.maxAttempts);
  }
  return true;
}

export function startIngestionWorker(deps: IngestionDeps & { pollMs: number }): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const schedule = (delayMs: number) => {
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      void tick();
    }, delayMs);
  };

  const tick = async () => {
    if (stopped) {
      return;
    }
    try {
      const worked = await processNextIngestionJob(deps);
      schedule(worked ? 0 : deps.pollMs);
    } catch {
      console.error("Ingestion worker failed.");
      schedule(deps.pollMs);
    }
  };

  void tick();

  return () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
    }
  };
}
