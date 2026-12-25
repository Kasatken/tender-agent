export type Logger = {
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
};

export type Sleep = (milliseconds: number, signal: AbortSignal) => Promise<void>;

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
