import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import { loadRepoEnv } from "../../../scripts/lib/public-config.ts";

const directory = NodeURL.fileURLToPath(new URL("..", import.meta.url));
const values = loadRepoEnv();
const mode = process.argv[2] ?? "prepare";
const bundleId = values.WRIST_BUNDLE_ID ?? "dev.iftach.wristlab";
const env = {
  ...process.env,
  ...values,
  APP_VARIANT: "development",
  T3CODE_WATCH: "1",
  WRIST_BUNDLE_ID: bundleId,
  T3CODE_IOS_PERSONAL_TEAM: values.T3CODE_IOS_PERSONAL_TEAM ?? "1",
  T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: bundleId,
  T3CODE_MOBILE_UPDATES_ENABLED: "0",
};

function run(args: string[]) {
  const result = NodeChildProcess.spawnSync("vp", ["exec", "expo", ...args], {
    cwd: directory,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

switch (mode) {
  case "prepare":
    run(["prebuild", "--clean", "--platform", "ios", "--no-install"]);
    break;
  case "metro":
    run(["start", "--dev-client", "--scheme", "wrist-lab", "--lan"]);
    break;
  case "ios":
  case "release": {
    const xcode = NodeChildProcess.spawnSync("xcodebuild", ["-version"], { encoding: "utf8" });
    if (xcode.status !== 0) {
      console.error(
        "Install full Xcode and select it in Xcode → Settings → Locations → Command Line Tools first.",
      );
      process.exit(1);
    }
    run(["prebuild", "--no-clean", "--platform", "ios"]);
    run([
      "run:ios",
      "--device",
      "--scheme",
      "WristLab",
      ...(mode === "release" ? ["--configuration", "Release", "--no-bundler"] : []),
    ]);
    break;
  }
  default:
    throw new Error("Choose prepare, metro, ios, or release.");
}
