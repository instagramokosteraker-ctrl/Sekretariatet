export function isAtomicLogicalReadoutKeysEnabled(
  environment: NodeJS.ProcessEnv = process.env
): boolean {
  return environment.ENABLE_ATOMIC_LOGICAL_READOUT_KEYS === 'true';
}

export function isRetryableLogicalReadoutTransactionError(
  error: unknown
): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return false;
  }
  const code = error.code;
  return (
    code === 4 ||
    code === 8 ||
    code === 10 ||
    code === 14 ||
    code === 'deadline-exceeded' ||
    code === 'resource-exhausted' ||
    code === 'aborted' ||
    code === 'unavailable'
  );
}
