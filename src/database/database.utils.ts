export type DbProvider = 'neon' | 'local';

/**
 * Detects the database provider from the connection URL.
 *
 */
export const detectDbProvider = (databaseUrl: string): DbProvider => {
  const host = new URL(databaseUrl).hostname.toLowerCase();
  return host.endsWith('.neon.tech') ? 'neon' : 'local';
};
