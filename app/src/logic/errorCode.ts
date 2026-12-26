/**
 * The short code shown on the error screen (spec §8). Core and data-client errors carry a
 * stable `code`; anything else is `UNEXPECTED`. Only the code is shown, never a stack trace or
 * a message that might contain a value.
 */
export function errorCode(error: unknown): string {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return 'UNEXPECTED';
}

/**
 * Whether an uncaught `error` or `unhandledrejection` event should stop the app with the
 * full-screen error boundary. An event that carries no value at all (`undefined` or `null`:
 * for example `Promise.reject()` with no reason in a library, or a browser-generated error event
 * such as a ResizeObserver notice, which has no error object) gives no code and no evidence of a
 * broken state, so it is not fatal: the caller logs it as non-fatal and keeps the app running.
 * Every other value, typed or not, is fatal and shown by its code.
 */
export function isFatalUncaught(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** An uncaught `error` or `unhandledrejection` event, or an error that was caught (`reason`). */
export type Thrown =
  { readonly filename: string; readonly error: unknown } | { readonly reason: unknown };

/**
 * Whether the map library in `file` made this error. `own` is the app's code: what it throws when
 * the library calls it is its own error.
 *
 * The first place in the stack is where the error was made. The file that the browser names comes
 * second, because the library throws an error from a listener of the app again. An error from its
 * worker has no stack: the library builds it again from the message, and it is not a real error
 * object, which is how it is known. No stack alone says nothing, because the error of a failed
 * request has none in Safari. Without any hint it counts as the app's own.
 */
export function thrownIn(file: string, own: string, event: Thrown): boolean {
  const error = 'reason' in event ? event.reason : event.error;
  if (error instanceof Error) {
    if (Object.prototype.toString.call(error) === '[object Object]') return true;
    const at = (error.stack ?? '').indexOf(file);
    const ownAt = (error.stack ?? '').indexOf(own);
    if (at !== -1 || ownAt !== -1) return at !== -1 && (ownAt === -1 || at < ownAt);
  }
  return 'filename' in event && event.filename.startsWith(file);
}
