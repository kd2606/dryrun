const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

// Watch workspace packages (notably @dryrun/shared) inside the npm monorepo.
config.watchFolders = [monorepoRoot];

// Resolve packages from app first, then monorepo root so React stays deduplicated.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(monorepoRoot, "node_modules"),
];

// Force a single shared copy of React and React Native across workspace packages.
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  react: path.resolve(monorepoRoot, "node_modules/react"),
  "react-native": path.resolve(monorepoRoot, "node_modules/react-native"),
  "@dryrun/shared": path.resolve(monorepoRoot, "packages/shared"),
};

module.exports = config;
