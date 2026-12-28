// The minimum of `process` that Prisma and the app read. The only variables choose
// the simulated services.
export const env: Record<string, string | undefined> = {
  NODE_ENV: "production",
  RECALL_MODE: "simulated",
  ANTHROPIC_MODE: "simulated",
};
export const versions = {};
export const platform = "browser";
export const cwd = () => "/";
export const nextTick = (task: (...args: unknown[]) => void, ...args: unknown[]) =>
  queueMicrotask(() => task(...args));
const process = { env, versions, platform, cwd, nextTick, version: "" };
export default process;
