/** The fields this app reads from a thrown value. Anything can be thrown, so all are optional. */
export interface ErrorLike {
  name?: string;
  message?: string;
  stack?: string;
  status?: number;
  code?: string | number;
  stdout?: string;
  stderr?: string;
}

/** Lets a caught `unknown` be read safely. Primitives, `null` and `undefined` yield no fields. */
export function asError(value: unknown): ErrorLike {
  return typeof value === 'object' && value !== null ? value : {};
}
