const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const config = getDefaultConfig(__dirname);
config.resolver.blockList = [
  ...[config.resolver.blockList].flat().filter(Boolean),
  /[/\\]apps[/\\]desktop[/\\]src-tauri[/\\]target[/\\]/,
];

module.exports = withUniwindConfig(config, {
  cssEntryFile: './global.css',
  dtsFile: './uniwind-types.d.ts',
});
