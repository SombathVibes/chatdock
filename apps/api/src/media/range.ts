import type { FastifyReply } from 'fastify';

/** Sends a file, honouring a Range header so audio/video players can seek. */
export function sendFile(reply: FastifyReply, body: Buffer, contentType: string, range: string | undefined) {
  reply
    .header('Content-Type', contentType)
    .header('Accept-Ranges', 'bytes')
    // Stored files never change, so the browser can cache them for a long time.
    .header('Cache-Control', 'private, max-age=604800, immutable');

  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    const size = body.length;
    const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
    const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return reply.status(416).header('Content-Range', `bytes */${size}`).send();
    }
    return reply
      .status(206)
      .header('Content-Range', `bytes ${start}-${end}/${size}`)
      .send(body.subarray(start, end + 1));
  }
  return reply.send(body);
}
