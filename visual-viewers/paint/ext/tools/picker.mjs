// Paint: the colour picker (I). Click takes colour 1 from the picture, right-click colour 2. In the simple view Paint goes
// back to the tool used before, like Windows Paint.
import { parseHex } from '../../paint-ui.mjs?v=0';

export default {
  id: 'tools.picker',
  name: 'Colour picker',
  setup(paint) {
    paint.addTool({
      id: 'picker', name: 'Colour picker', icon: '💧', key: 'I', after: 'crop',
      create: () => ({
        down(p) {
          paint.pickColor(p, p.right ? 'bg' : 'fg');
          if (!paint.advanced && paint.previousTool && paint.previousTool !== 'picker') paint.setTool(paint.previousTool);
        },
      }),
      options: ui => [
        ui.choice({ label: 'Sample', opt: 'pickSize', choices: [[1, 'Point'], [3, '3 × 3 average'], [5, '5 × 5 average']] }),
        ui.check({ label: 'All layers', opt: 'sampleAll' }),
        typeof globalThis.EyeDropper === 'function' ? ui.button({ label: 'Pick from the screen', run: pickFromScreen }) : null,
      ],
    });
    async function pickFromScreen() {
      try { const r = await new globalThis.EyeDropper().open(); const c = parseHex(r.sRGBHex); if (c) paint.setColor('fg', c); } catch { /* cancelled */ }
    }
  },
};
