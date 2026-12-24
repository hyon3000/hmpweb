// The features Paint loads: one line each, in the section of the group that owns the feature (docs/paint-extensions.md).
// Add only lines; keep the ?v=0. A feature that fails to load is left out and Paint still starts.
export const FEATURES = [
  // tools moved onto the extension points
  () => import('./tools/magnifier.mjs?v=0'),
  () => import('./tools/picker.mjs?v=0'),
  // A retouch and brushes
  // (end of A)
  // B transform and view
  () => import('./view/turn.mjs?v=0'),
  () => import('./view/navigator.mjs?v=0'),
  () => import('./view/views.mjs?v=0'),
  () => import('./transform/warp.mjs?v=0'),
  () => import('./transform/puppet.mjs?v=0'),
  () => import('./transform/cage.mjs?v=0'),
  () => import('./transform/cubism.mjs?v=0'),
  () => import('./transform/cas.mjs?v=0'),
  () => import('./transform/liquify.mjs?v=0'),
  // (end of B)
  // C non-destructive editing
  // (end of C)
  // D1 selection and paths
  () => import('./paths/from-selection.mjs?v=0'),
  () => import('./paths/direct-select.mjs?v=0'),
  () => import('./paths/combine.mjs?v=0'),
  () => import('./paths/show-path.mjs?v=0'),
  () => import('./select/paste-into.mjs?v=0'),
  () => import('./select/magnetic-lasso.mjs?v=0'),
  () => import('./select/quick-select.mjs?v=0'),
  // (end of D1)
  // D2 text and shapes
  () => import('./text/fonts.mjs?v=0'),
  () => import('./text/text-controls.mjs?v=0'),
  () => import('./shapes/shapes-ui.mjs?v=0'),
  // (end of D2)
  // E colour and files
  // (end of E)
  // F app
  () => import('./app/tabs.mjs?v=0'),
  () => import('./app/shortcuts.mjs?v=0'),
  () => import('./app/actions.mjs?v=0'),
  () => import('./app/batch.mjs?v=0'),
  () => import('./app/script.mjs?v=0'),
  () => import('./app/recovery.mjs?v=0'),
  () => import('./app/share.mjs?v=0'),
  () => import('./app/prefs.mjs?v=0'),
  () => import('./app/theme.mjs?v=0'),
  () => import('./app/measure.mjs?v=0'),
  // (end of F)
  // G AI models
  // (end of G)
];
