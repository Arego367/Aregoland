/**
 * 4222g — at most ONE run of a room's chained flush at a time.
 *
 * Every trigger (connected, online, wake, recheck) started the whole chain of
 * queued kinds anew, while the last run still worked through it. On #163
 * (01.11.2026) four copies of the same moment's photo transfer ran at once,
 * fought for one send buffer, were each accepted only after minutes, and the
 * line stalled. Only text had a guard of its own (`flushingRooms`).
 *
 * A trigger during a run does not start a second one: it asks for ONE more run
 * after the current one ends, so what was queued meanwhile does not wait for
 * the next trigger. Several triggers during a run still mean one more run.
 * `again` decides whether that run is still worth it (the line may be gone —
 * then the next 'connected' triggers it anyway).
 */
export interface RoomChainGuard {
  /** Run the chain for this room, or note that it should run once more. `true` = a run started now. */
  trigger(roomId: string): boolean;
  /** Whether a run for this room is going on. */
  running(roomId: string): boolean;
}

export function createRoomChainGuard(
  run: (roomId: string) => Promise<void>,
  again: (roomId: string) => boolean = () => true,
): RoomChainGuard {
  /** Rooms whose chain runs; `true` = a trigger came during the run. */
  const rooms = new Map<string, boolean>();
  return {
    trigger(roomId) {
      if (rooms.has(roomId)) { rooms.set(roomId, true); return false; }
      rooms.set(roomId, false);
      void (async () => {
        try {
          do {
            rooms.set(roomId, false);
            try { await run(roomId); } catch (err) { console.warn('[p2p] chained flush failed', err); }
          } while (rooms.get(roomId) === true && again(roomId));
        } finally {
          rooms.delete(roomId);
        }
      })();
      return true;
    },
    running: (roomId) => rooms.has(roomId),
  };
}
