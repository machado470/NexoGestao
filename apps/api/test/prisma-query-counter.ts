import type { PrismaClient } from "@prisma/client";

/** Prisma's own check of a pooled connection: it depends on how long the connection was idle, not on the operation. */
const CONNECTION_CHECK = "SELECT 1";

/**
 * Counts the SQL statements of one operation. Prisma delivers "query" events through a queue of its own, so an operation
 * can resolve before its last event arrives: read right away, that event is missing here and added to the next count.
 * Events keep their order, so once the event of a marker query sent afterwards arrives, every earlier one has arrived too.
 */
export function prismaQueryCounter(db: PrismaClient) {
  let queries = 0;
  let marks = 0;
  const waiting = new Map<string, () => void>();
  (db as any).$on("query", (event: { query: string }) => {
    const mark = /query_counter_\d+/.exec(event.query)?.[0];
    if (mark) waiting.get(mark)?.();
    else if (event.query !== CONNECTION_CHECK) queries += 1;
  });
  const settle = async () => {
    const mark = `query_counter_${(marks += 1)}`;
    const arrived = new Promise<void>((resolve) => waiting.set(mark, resolve));
    await db.$queryRawUnsafe(`SELECT 1 AS "${mark}"`);
    await arrived;
    waiting.delete(mark);
  };
  return async <T>(run: () => Promise<T>) => {
    await settle();
    queries = 0;
    const result = await run();
    await settle();
    return { result, queries };
  };
}
