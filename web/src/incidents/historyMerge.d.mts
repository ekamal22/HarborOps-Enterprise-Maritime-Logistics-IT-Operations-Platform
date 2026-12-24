export function mergeHistory<T extends { id: string }>(page: T[], current: T[], position: (entry: T) => number): T[];
