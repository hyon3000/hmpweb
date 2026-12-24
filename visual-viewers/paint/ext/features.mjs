// The features Paint loads: one line each, in the section of the group that owns the feature (docs/paint-extensions.md).
// Add only lines; keep the ?v=0. A feature that fails to load is left out and Paint still starts.
export const FEATURES = [
  // tools moved onto the extension points
  () => import('./tools/magnifier.mjs?v=0'),
  () => import('./tools/picker.mjs?v=0'),
  // A retouch and brushes
  // B transform and view
  // C non-destructive editing
  // D selection, paths, text and shapes
  // E colour and files
  // F app
  // G AI models
];
