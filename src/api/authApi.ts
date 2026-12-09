/* The access code (backend: /api/v1/auth). The backend keeps the unlock in an HttpOnly session cookie,
 * so this code never sees or stores it. */
import { api, postJson } from './client'

export interface AccessStatus {
  unlocked: boolean
  configured: boolean
}

export const accessStatus = (): Promise<AccessStatus> => api<AccessStatus>('/auth/status')

export const unlock = (code: string): Promise<AccessStatus> => postJson<AccessStatus>('/auth/unlock', { code })

export const lock = (): Promise<AccessStatus> => postJson<AccessStatus>('/auth/lock', {})
