import type { Configuration } from 'electron-builder';
import metadata from './package.json' with { type: 'json' };

const runtime = [
  { from: 'dist/installer/runtime', to: 'runtime' },
  // electron-builder excludes a source tree's root node_modules by default.
  { from: 'dist/installer/runtime/node_modules', to: 'runtime/node_modules' },
];

export default {
  appId: 'dev.pitchcrew.app',
  productName: 'Pitchcrew',
  directories: { app: 'dist/installer/app', output: 'dist/releases' },
  files: ['dist/**', 'assets/**', 'package.json', 'shell.json'],
  electronVersion: metadata.devDependencies.electron,
  npmRebuild: false,
  compression: 'normal',
  // Separate architecture channels avoid macOS manifests overwriting each other in Releases.
  // Runtime checks pin a full build-SHA release before downloading.
  publish: [
    {
      provider: 'generic',
      url: 'https://github.com/HitBox38/PitchCrew/releases/latest/download/',
      channel: `latest-${process.arch}`,
      useMultipleRangeRequest: false,
    },
  ],
  generateUpdatesFilesForAllChannels: false,
  artifactName: 'Pitchcrew-${version}-${os}-${arch}.${ext}',
  win: {
    target: 'nsis',
    icon: 'packages/desktop/assets/icon.png',
    signExecutable: false,
    // A stable shell, the shared Chromium and this version's payload (see versioned-layout.ts).
    extraResources: [
      { from: 'dist/installer/shell', to: 'runtime' },
      { from: 'dist/installer/browsers', to: 'browsers' },
      { from: 'dist/installer/runtime', to: `versions/${metadata.version}/runtime` },
      {
        from: 'dist/installer/runtime/node_modules',
        to: `versions/${metadata.version}/runtime/node_modules`,
      },
    ],
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    include: 'packages/desktop/installer/installer.nsh',
  },
  mac: {
    extraResources: runtime,
    target: ['dmg', 'zip'],
    category: 'public.app-category.productivity',
    identity: null,
    icon: 'packages/desktop/assets/icon.png',
  },
  linux: {
    extraResources: runtime,
    target: ['AppImage', 'deb'],
    category: 'Office',
    icon: 'packages/desktop/assets/icon.png',
    maintainer: 'Tomer Norman <HitBox38@users.noreply.github.com>',
  },
} satisfies Configuration;
