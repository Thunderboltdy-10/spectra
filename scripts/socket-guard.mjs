/*
 * Ends a line whose other side has stopped reading. A WebSocket library answers
 * every ping by itself, and rooms and pipes send as things happen: to somebody
 * who only sends and never reads, all of that waits in this process's memory.
 * Counted on the socket, so it holds for every library that writes to one.
 */

/**
 * How a WebSocket server reads messages of at most this size. One sent in
 * thousands of tiny pieces is held whole while it arrives, each piece with the
 * buffer it came in: far more memory and work than the message is worth. The
 * library's own limits fit messages many times larger than ours.
 */
export function messageLimits(maxPayload) {
  return {
    maxPayload,
    maxFragments: Math.max(64, Math.ceil(maxPayload / (32 * 1024))),
    maxBufferedChunks: Math.max(8 * 1024, Math.ceil(maxPayload / 1024)),
  };
}

/** Two of the largest frames any path here sends. */
const MAX_UNREAD_BYTES = 128 * 1024 * 1024;
/** Small answers weigh little on the wire and a lot in memory, so they are counted too. */
const MAX_UNREAD_WRITES = 100_000;

/** @param {import("node:http").Server} httpServer */
export function guardUnreadSockets(httpServer, { maxBytes = MAX_UNREAD_BYTES, maxWrites = MAX_UNREAD_WRITES } = {}) {
  httpServer.prependListener("upgrade", (_request, socket) => {
    const write = socket.write;
    let waiting = 0;
    socket.write = function (...args) {
      waiting = socket.writableLength === 0 ? 1 : waiting + 1;
      if (waiting > maxWrites || socket.writableLength > maxBytes) {
        socket.destroy();
        return false;
      }
      return write.apply(socket, args);
    };
  });
}
