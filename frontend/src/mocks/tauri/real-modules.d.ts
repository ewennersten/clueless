// The real Tauri modules under the aliases that next.config.js defines in development
// (the public specifiers point at the shims in this folder).
declare module 'tauri-real/core' {
  export * from '@tauri-apps/api/core';
}
declare module 'tauri-real/event' {
  export * from '@tauri-apps/api/event';
}
declare module 'tauri-real/app' {
  export * from '@tauri-apps/api/app';
}
declare module 'tauri-real/path' {
  export * from '@tauri-apps/api/path';
}
declare module 'tauri-real/plugin-store' {
  export * from '@tauri-apps/plugin-store';
}
declare module 'tauri-real/plugin-os' {
  export * from '@tauri-apps/plugin-os';
}
