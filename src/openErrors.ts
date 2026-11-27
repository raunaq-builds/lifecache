/**
 * Classify why handing a file to a system viewer failed, so the user gets
 * the truth: "no app can open this" is very different from "the file could
 * not be shared". Pure module so it can be unit-tested without expo.
 */
export function classifyOpenError(message: string): 'no-viewer' | 'other' {
  return /No Activity found|ActivityNotFound/i.test(message)
    ? 'no-viewer'
    : 'other';
}
