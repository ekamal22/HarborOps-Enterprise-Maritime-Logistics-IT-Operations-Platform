export type ConnectionState = "online" | "unreachable";
export const UNREACHABLE_TEXT: string;
export class ServiceUnreachableError extends Error {}
export function connectionState(): ConnectionState;
export function reportConnection(next: ConnectionState): void;
export function subscribeConnection(listener: () => void): () => void;
export function apiFetch(input: string, init?: RequestInit): Promise<Response>;
export function failureReference(): string;
export function reportFailure(value: string | null | undefined): void;
export function dismissFailure(): void;
export function subscribeFailure(listener: () => void): () => void;
