import type { IncomingMessage, ServerResponse } from 'node:http'

export function accessAllowed(req: IncomingMessage, env?: Record<string, string | undefined>): Promise<boolean>
export function sendLocked(res: ServerResponse): void
