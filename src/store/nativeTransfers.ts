/** JS owns the retry schedule. The native PUT may continue while iOS
 * suspends JS. On resume an expired deadline hands control back to the queue. */
const uploads = new Map<string, { owner: string; stop: () => void }>();

export function trackUpload(id: string, owner: string, task: { cancelAsync(): Promise<void> }) {
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    void task.cancelAsync().catch(() => undefined);
  };
  const timer = setTimeout(stop, 180_000);
  uploads.set(id, { owner, stop });
  return () => {
    clearTimeout(timer);
    uploads.delete(id);
  };
}

export function stopUploads(owner: string, id?: string) {
  for (const [key, task] of uploads) {
    if (task.owner === owner && (!id || key === id)) task.stop();
  }
}
