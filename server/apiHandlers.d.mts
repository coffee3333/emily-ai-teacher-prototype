import type { IncomingMessage, ServerResponse } from 'node:http'

export function sendJson(res: ServerResponse, status: number, data: unknown): void
export function handleFunctionsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  env?: Record<string, string | undefined>,
): boolean
