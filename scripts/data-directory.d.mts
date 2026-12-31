export function withPrivateUmask<T>(work: () => T): T;
export function restrictFilePermissions(filename: string): void;
export function ensurePrivateFile(filename: string): void;
export function protectSqliteFiles(filename: string): void;
export function dataDirectory(env?: NodeJS.ProcessEnv, cwd?: string): string;
