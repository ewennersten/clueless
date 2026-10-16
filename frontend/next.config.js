const path = require('path');
const tiptapPmResolveBase = path.dirname(require.resolve('@tiptap/pm/model'));
const resolveFromTiptapPm = (pkg) =>
  require.resolve(pkg, { paths: [tiptapPmResolveBase] });

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false, // Disabled for BlockNote compatibility
  output: 'export',
  images: {
    unoptimized: true,
  },
  // Add basePath configuration
  basePath: '',
  assetPrefix: '/',

  // Lint the Clueless code during builds. Legacy Meetily screens are tracked by the
  // style ratchet (scripts/check-style.mjs) and rebuilt in later phases.
  eslint: {
    dirs: ['src/features', 'src/components/shell', 'src/lib/api', 'src/mocks', 'src/i18n'],
  },

  // Add webpack configuration for Tauri
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        os: false,
      };

      // Keep ProseMirror single-instanced for BlockNote/Tiptap.
      config.resolve.alias = {
        ...config.resolve.alias,
        '@blocknote/core$': require.resolve('@blocknote/core'),
        '@blocknote/react$': require.resolve('@blocknote/react'),
        '@blocknote/shadcn$': require.resolve('@blocknote/shadcn'),
        'prosemirror-model': resolveFromTiptapPm('prosemirror-model'),
        'prosemirror-state': resolveFromTiptapPm('prosemirror-state'),
        'prosemirror-view': resolveFromTiptapPm('prosemirror-view'),
        'prosemirror-transform': resolveFromTiptapPm('prosemirror-transform'),
        'prosemirror-tables': resolveFromTiptapPm('prosemirror-tables'),
        'prosemirror-schema-list': resolveFromTiptapPm('prosemirror-schema-list'),
        'prosemirror-keymap': resolveFromTiptapPm('prosemirror-keymap'),
        'prosemirror-commands': resolveFromTiptapPm('prosemirror-commands'),
        'prosemirror-history': resolveFromTiptapPm('prosemirror-history'),
        'prosemirror-inputrules': resolveFromTiptapPm('prosemirror-inputrules'),
        'prosemirror-gapcursor': resolveFromTiptapPm('prosemirror-gapcursor'),
        'prosemirror-dropcursor': resolveFromTiptapPm('prosemirror-dropcursor'),
      };

      // Browser mock (docs/SPEC.md): in development the Tauri modules resolve to shims
      // in src/mocks/tauri that delegate to the real module inside Tauri and answer
      // from the in-memory mock in a plain browser. The real modules stay reachable
      // as `tauri-real/*`. Production builds are untouched.
      if (process.env.NODE_ENV === 'development') {
        // The ESM build, so the shim and the other @tauri-apps modules share one copy.
        const esm = (specifier) => require.resolve(specifier).replace(/\.cjs$/, '.js');
        const shim = (name) => path.join(__dirname, 'src/mocks/tauri', `${name}.ts`);
        const tauriModules = {
          core: '@tauri-apps/api/core',
          event: '@tauri-apps/api/event',
          app: '@tauri-apps/api/app',
          path: '@tauri-apps/api/path',
          'plugin-store': '@tauri-apps/plugin-store',
          'plugin-os': '@tauri-apps/plugin-os',
        };
        for (const [name, specifier] of Object.entries(tauriModules)) {
          config.resolve.alias[`tauri-real/${name}$`] = esm(specifier);
          config.resolve.alias[`${specifier}$`] = shim(name);
        }
      }
    }
    return config;
  },
}

module.exports = nextConfig
