export const SESSION_EXPIRED_TEXT: string;
export const UNAVAILABLE_TEXT: string;
export const CODE_TEXT: Readonly<Record<string, string>>;
export function requestErrorText(status: number, code?: string, message?: string): string;
export function clientErrorText(error: unknown): string;
export function transientStatus(status: number): boolean;
