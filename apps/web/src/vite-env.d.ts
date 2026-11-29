/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_RECIPE_LAB_DEMO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
