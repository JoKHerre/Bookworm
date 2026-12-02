import type { Response } from "express";

export function withDisconnectSignal<T>(
  res: Response,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  // A normal response also emits close; only an unfinished response means the
  // caller disconnected and no longer needs upstream work to continue.
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);
  return run(controller.signal).finally(() => {
    res.off("close", onClose);
  });
}
