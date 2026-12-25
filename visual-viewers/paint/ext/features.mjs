// The features Paint loads: one line each, in the section of the group that owns the feature (docs/paint-extensions.md).
// Add only lines; keep the ?v=0. A feature that fails to load is left out and Paint still starts.
export const FEATURES = [
  // tools moved onto the extension points
  () => import('./tools/magnifier.mjs?v=02f87e6f'),
  () => import('./tools/picker.mjs?v=9fd38e35'),
  // A retouch and brushes
  () => import('./retouch/content-aware.mjs?v=1f692118'),
  () => import('./brushes/tips.mjs?v=d2d99d74'),
  () => import('./brushes/dynamics.mjs?v=c1ce916c'),
  () => import('./retouch/erasers.mjs?v=b0652bdb'),
  () => import('./retouch/history-brush.mjs?v=96b21a66'),
  () => import('./retouch/persp-clone.mjs?v=d9ab240e'),
  () => import('./retouch/red-eye.mjs?v=8879ec42'),
  () => import('./retouch/patch.mjs?v=ce362d5a'),
  // (end of A)
  // B transform and view
  () => import('./view/turn.mjs?v=ac58336d'),
  () => import('./view/navigator.mjs?v=c705c14d'),
  () => import('./view/views.mjs?v=8a6658c4'),
  () => import('./transform/warp.mjs?v=5aad3d08'),
  () => import('./transform/puppet.mjs?v=61b10572'),
  () => import('./transform/cage.mjs?v=6ee2ea77'),
  () => import('./transform/cubism.mjs?v=23029bd4'),
  () => import('./transform/cas.mjs?v=721d3010'),
  () => import('./transform/liquify.mjs?v=ce90934a'),
  // (end of B)
  // C non-destructive editing
  () => import('./live/adjust.mjs?v=655093df'),
  () => import('./live/filters.mjs?v=25c0a9d5'),
  () => import('./live/smart.mjs?v=dd2345c0'),
  () => import('./live/snapshots.mjs?v=30a4bfda'),
  () => import('./live/hmpaint.mjs?v=92cab9c5'),
  () => import('./live/export.mjs?v=f3c86aae'),
  // (end of C)
  // D1 selection and paths
  () => import('./paths/from-selection.mjs?v=a3620699'),
  () => import('./paths/direct-select.mjs?v=03c98df8'),
  () => import('./paths/combine.mjs?v=433e462d'),
  () => import('./paths/show-path.mjs?v=358aa734'),
  () => import('./select/paste-into.mjs?v=af6c1fcc'),
  () => import('./select/magnetic-lasso.mjs?v=a9bc2f97'),
  () => import('./select/quick-select.mjs?v=a2a6e277'),
  // (end of D1)
  // D2 text and shapes
  () => import('./text/fonts.mjs?v=7fc111db'),
  () => import('./text/text-controls.mjs?v=9717f563'),
  () => import('./shapes/shapes-ui.mjs?v=bf25efe2'),
  // (end of D2)
  // E colour and files
  () => import('./colour/colour-to-alpha.mjs?v=f253409b'),
  () => import('./colour/selective-colour.mjs?v=2268ef40'),
  () => import('./colour/modes.mjs?v=3d7f29fc'),
  () => import('./files/raster-formats.mjs?v=1c2bc396'),
  () => import('./files/xcf-save.mjs?v=d9c904b8'),
  () => import('./files/pdf-export.mjs?v=fff45d30'),
  () => import('./files/pdf-import.mjs?v=33e59cc0'),
  () => import('./files/svg-export.mjs?v=7ecc05af'),
  () => import('./files/exr.mjs?v=ee8c3f3f'),
  () => import('./files/ico-tga.mjs?v=a38fa1c9'),
  () => import('./files/camera-raw.mjs?v=19a787cd'),
  () => import('./files/avif-heic.mjs?v=306fade5'),
  // (end of E)
  // F app
  () => import('./app/tabs.mjs?v=18c54d00'),
  () => import('./app/shortcuts.mjs?v=fb98e9f9'),
  () => import('./app/actions.mjs?v=72d87747'),
  () => import('./app/batch.mjs?v=f627d32f'),
  () => import('./app/script.mjs?v=6ffca2ae'),
  () => import('./app/recovery.mjs?v=c66bb23b'),
  () => import('./app/share.mjs?v=70887bd1'),
  () => import('./app/prefs.mjs?v=43bdf738'),
  () => import('./app/theme.mjs?v=1e2fa035'),
  () => import('./app/measure.mjs?v=fe982159'),
  // (end of F)
  // G AI models
  // (end of G)
];
