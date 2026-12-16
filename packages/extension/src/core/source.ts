import type { Task } from './task'

export class AuthError extends Error {}
export class RejectedError extends Error {}
export class NetworkError extends Error {}

export interface TaskSource {
  listTasks(): Promise<Task[]>
  markOpened(id: string): Promise<void>
  reject(id: string, reason?: string): Promise<void>
  editText(id: string, body: string, title?: string | null): Promise<void>
  reportLink(id: string, url: string): Promise<void>
}
