// The features Paint loads: one line each, in the section of the group that owns the feature (docs/paint-extensions.md).
// Add only lines; keep the ?v=0. A feature that fails to load is left out and Paint still starts.
export const FEATURES = [
  // tools moved onto the extension points
  () => import('./tools/magnifier.mjs?v=0'),
  () => import('./tools/picker.mjs?v=0'),
  // A retouch and brushes
  // (end of A)
  // B transform and view
  // (end of B)
  // C non-destructive editing
  () => import('./live/adjust.mjs?v=0'),
  () => import('./live/filters.mjs?v=0'),
  () => import('./live/smart.mjs?v=0'),
  () => import('./live/snapshots.mjs?v=0'),
  () => import('./live/hmpaint.mjs?v=0'),
  () => import('./live/export.mjs?v=0'),
  // (end of C)
  // D1 selection and paths
  // (end of D1)
  // D2 text and shapes
  () => import('./text/fonts.mjs?v=0'),
  () => import('./text/text-controls.mjs?v=0'),
  () => import('./shapes/shapes-ui.mjs?v=0'),
  // (end of D2)
  // E colour and files
  // (end of E)
  // F app
  // (end of F)
  // G AI models
  // (end of G)
];
