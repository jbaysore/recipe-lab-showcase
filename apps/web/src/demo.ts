export function isDemoBuild() {
  return import.meta.env.VITE_RECIPE_LAB_DEMO === '1';
}
