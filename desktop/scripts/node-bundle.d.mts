import type { BuildOptions } from 'esbuild';

export function nodeBundleOptions(options: {
  version: string;
  testHooks: boolean;
  serverSha256: string;
  updatePublicKey?: string;
}): BuildOptions;
