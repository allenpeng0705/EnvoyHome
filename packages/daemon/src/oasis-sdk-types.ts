/**
 * Runtime bridge types — SDK wire types come from `@oasiswww/browser` via tsconfig
 * paths (harness node_modules). Do not pin that package on `@envoyhome/daemon`.
 */

export type OasisLaunchModule = {
  launch(opts: Record<string, unknown>): Promise<unknown>;
};