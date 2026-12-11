const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withFinalizedMod, withXcodeProject } = require("expo/config-plugins");

const TARGET = "Wrist";

function addWatchTarget(project, { bundleIdentifier, teamId, version }) {
  const objects = project.hash.project.objects;
  const existing = Object.entries(objects.PBXNativeTarget).find(
    ([key, value]) => !key.endsWith("_comment") && value.name?.replaceAll('"', "") === TARGET,
  );
  if (existing) {
    configureWatchTarget(project, existing[1], { bundleIdentifier, teamId, version });
    return existing[0];
  }

  const parent = project.getFirstTarget();
  objects.PBXContainerItemProxy ??= {};
  objects.PBXTargetDependency ??= {};
  // A modern single-target watchOS app compiles Swift directly, without a WatchKit extension.
  const target = project.addTarget(
    TARGET,
    "application",
    TARGET,
    `${bundleIdentifier}.watchkitapp`,
  );
  const group = project.addPbxGroup([], TARGET, TARGET);
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
  for (const source of [
    "App/WristApp.swift",
    "App/WristStore.swift",
    "Shared/WristProtocol.swift",
  ]) {
    project.addSourceFile(source, { target: target.uuid }, group.uuid);
  }
  project.addResourceFile("Assets.xcassets", { target: target.uuid }, group.uuid);

  configureWatchTarget(project, target.pbxNativeTarget, { bundleIdentifier, teamId, version });

  const embed = project.addBuildPhase(
    [],
    "PBXCopyFilesBuildPhase",
    "Embed Watch Content",
    parent.uuid,
    "watch2_app",
    '"$(CONTENTS_FOLDER_PATH)/Watch"',
  );
  const buildId = project.generateUuid();
  objects.PBXBuildFile[buildId] = {
    isa: "PBXBuildFile",
    fileRef: target.pbxNativeTarget.productReference,
    fileRef_comment: "Wrist.app",
    settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] },
  };
  objects.PBXBuildFile[`${buildId}_comment`] = "Wrist.app in Embed Watch Content";
  embed.buildPhase.files.push({ value: buildId, comment: "Wrist.app in Embed Watch Content" });
  return target.uuid;
}

function configureWatchTarget(project, target, { bundleIdentifier, teamId, version }) {
  const objects = project.hash.project.objects;
  const configurations =
    objects.XCConfigurationList[target.buildConfigurationList].buildConfigurations;
  for (const entry of configurations) {
    const settings = objects.XCBuildConfiguration[entry.value].buildSettings;
    Object.assign(settings, {
      SDKROOT: "watchos",
      SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
      WATCHOS_DEPLOYMENT_TARGET: "10.0",
      TARGETED_DEVICE_FAMILY: "4",
      SWIFT_VERSION: "5.0",
      SWIFT_EMIT_LOC_STRINGS: "YES",
      CODE_SIGN_STYLE: "Automatic",
      GENERATE_INFOPLIST_FILE: "NO",
      INFOPLIST_FILE: '"Wrist/Info.plist"',
      ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon",
      PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}.watchkitapp"`,
      MARKETING_VERSION: `"${version}"`,
      CURRENT_PROJECT_VERSION: "1",
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
      SKIP_INSTALL: "YES",
    });
    if (teamId) settings.DEVELOPMENT_TEAM = teamId;
    // iOS project settings must not constrain the watch target.
    delete settings.IPHONEOS_DEPLOYMENT_TARGET;
  }
}

function withWristWatch(config) {
  const bundleIdentifier = config.ios?.bundleIdentifier;
  if (!bundleIdentifier || bundleIdentifier.startsWith("com.t3tools.")) {
    throw new Error("Wrist requires a unique iPhone bundle identifier outside com.t3tools.");
  }
  const options = {
    bundleIdentifier,
    teamId: config.ios?.appleTeamId,
    version: config.version ?? "0.1.0",
  };
  config = withDangerousMod(config, [
    "ios",
    (mod) => {
      const directory = path.join(mod.modRequest.platformProjectRoot, TARGET);
      fs.mkdirSync(directory, { recursive: true });
      for (const folder of ["App", "Shared", "Assets.xcassets"]) {
        fs.cpSync(
          path.join(mod.modRequest.projectRoot, "watch", folder),
          path.join(directory, folder),
          { recursive: true },
        );
      }
      fs.writeFileSync(
        path.join(directory, "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleDisplayName</key><string>Wrist</string>
<key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
<key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
<key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
<key>WKApplication</key><true/>
<key>WKCompanionAppBundleIdentifier</key><string>${bundleIdentifier}</string>
<key>WKRunsIndependentlyOfCompanionApp</key><false/>
</dict></plist>\n`,
      );
      return mod;
    },
  ]);
  config = withXcodeProject(config, (mod) => {
    const id = addWatchTarget(mod.modResults, options);
    const projectName = mod.modRequest.projectName;
    const schemes = path.join(
      mod.modRequest.platformProjectRoot,
      `${projectName}.xcodeproj`,
      "xcshareddata",
      "xcschemes",
    );
    fs.mkdirSync(schemes, { recursive: true });
    const reference = `<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${id}" BuildableName="Wrist.app" BlueprintName="Wrist" ReferencedContainer="container:${projectName}.xcodeproj"/>`;
    fs.writeFileSync(
      path.join(schemes, "Wrist.xcscheme"),
      `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="2600" version="1.3">
<BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries>
<BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">${reference}</BuildActionEntry>
</BuildActionEntries></BuildAction>
<LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" debugServiceExtension="internal" allowLocationSimulation="YES"><BuildableProductRunnable runnableDebuggingMode="0">${reference}</BuildableProductRunnable></LaunchAction>
<ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" savedToolIdentifier="" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES"><BuildableProductRunnable runnableDebuggingMode="0">${reference}</BuildableProductRunnable></ProfileAction>
<AnalyzeAction buildConfiguration="Debug"/>
<ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>\n`,
    );
    return mod;
  });
  config = withFinalizedMod(config, [
    "ios",
    (mod) => {
      // Xcode regenerates Expo's runtime config outside the wrapper script's environment.
      const envPath = path.join(mod.modRequest.platformProjectRoot, ".xcode.env");
      const currentEnv = fs
        .readFileSync(envPath, "utf8")
        .replace(/\n?# BEGIN WRIST ENV\n[\s\S]*?# END WRIST ENV\n?/g, "");
      fs.writeFileSync(
        envPath,
        `${currentEnv.trimEnd()}\n\n# BEGIN WRIST ENV\nexport APP_VARIANT='${config.extra.appVariant}'\nexport T3CODE_WATCH=1\nexport WRIST_BUNDLE_ID='${bundleIdentifier}'\nexport T3CODE_IOS_PERSONAL_TEAM=${config.extra?.iosPersonalTeamBuild ? "1" : "0"}\nexport T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID='${bundleIdentifier}'\nexport T3CODE_MOBILE_UPDATES_ENABLED=0\n# END WRIST ENV\n`,
      );
      if (!config.extra?.iosPersonalTeamBuild) return mod;
      // Default Expo plugins run after user plugins and can reinsert push entitlements.
      const name = mod.modRequest.projectName;
      fs.writeFileSync(
        path.join(mod.modRequest.platformProjectRoot, name, `${name}.entitlements`),
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict/></plist>\n`,
      );
      return mod;
    },
  ]);
  return config;
}

module.exports = withWristWatch;
module.exports.addWatchTarget = addWatchTarget;
