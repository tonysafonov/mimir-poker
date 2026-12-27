/**
 * The parts of Vercel's Node.js function request/response the landing's functions use. Local so the
 * `@vercel/node` package (and its old undici) is not a dependency. The `_` prefix keeps Vercel
 * from deploying this file as a function.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface VercelRequest extends IncomingMessage {
  query: Partial<Record<string, string | string[]>>;
  /** Parsed by Content-Type: an object for JSON, a string for text/plain, undefined without a body. */
  body?: unknown;
}

export interface VercelResponse extends ServerResponse {
  status(statusCode: number): VercelResponse;
  send(body: unknown): VercelResponse;
  json(body: unknown): VercelResponse;
}
