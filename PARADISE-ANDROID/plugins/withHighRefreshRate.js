/**
 * Asks Android for the display's highest refresh rate (e.g. 120 Hz on a Galaxy Z Fold) at the same resolution, so
 * the launch film and the rest of the UI animate at the full rate the screen supports. Phones with a single 60 Hz
 * mode (e.g. Pixel 4a) are unaffected. Android may still lower the rate to save power (battery saver).
 */
const { withMainActivity } = require('expo/config-plugins');

const MARK = '@paradise-high-refresh';
const SNIPPET = `
    // ${MARK}: prefer the highest refresh rate at the current resolution.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      @Suppress("DEPRECATION")
      val shown = windowManager.defaultDisplay
      val current = shown.mode
      val best = shown.supportedModes
        .filter { it.physicalWidth == current.physicalWidth && it.physicalHeight == current.physicalHeight }
        .maxByOrNull { it.refreshRate }
      if (best != null && best.modeId != current.modeId) {
        window.attributes = window.attributes.apply { preferredDisplayModeId = best.modeId }
      }
    }`;

module.exports = function withHighRefreshRate(config) {
  return withMainActivity(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes(MARK)) {
      if (!src.includes('super.onCreate(null)')) throw new Error('withHighRefreshRate: MainActivity.onCreate not found');
      src = src.replace('super.onCreate(null)', `super.onCreate(null)${SNIPPET}`);
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
