/** Run `worker` over `items` with at most `limit` promises in flight. */
export async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) return results;

  let next = 0;
  const size = Math.max(1, Math.min(Math.floor(limit), items.length));

  const runners: Promise<void>[] = [];
  for (let i = 0; i < size; i += 1) {
    runners.push(
      (async () => {
        for (;;) {
          const index = next;
          next += 1;
          if (index >= items.length) return;
          results[index] = await worker(items[index] as T, index);
        }
      })(),
    );
  }

  await Promise.all(runners);
  return results;
}
