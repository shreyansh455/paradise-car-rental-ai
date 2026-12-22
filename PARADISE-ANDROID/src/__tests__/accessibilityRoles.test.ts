import fs from 'node:fs';
import path from 'node:path';

// Exact entries from React Native's Android ReactAccessibilityDelegate.AccessibilityRole enum.
// Values outside this set (e.g. "status") throw IllegalArgumentException on Android at mount time.
const ANDROID_VALID_ACCESSIBILITY_ROLES = new Set([
  'none',
  'button',
  'dropdownlist',
  'togglebutton',
  'link',
  'search',
  'image',
  'imagebutton',
  'keyboardkey',
  'text',
  'adjustable',
  'summary',
  'header',
  'alert',
  'checkbox',
  'combobox',
  'menu',
  'menubar',
  'menuitem',
  'progressbar',
  'radio',
  'radiogroup',
  'scrollbar',
  'spinbutton',
  'switch',
  'tab',
  'tabbar',
  'tablist',
  'timer',
  'list',
  'grid',
  'pager',
  'scrollview',
  'horizontalscrollview',
  'viewgroup',
  'webview',
  'drawerlayout',
  'slidingdrawer',
  'iconmenu',
  'toolbar',
]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('Android accessibilityRole safety', () => {
  test('every literal accessibilityRole in src/ is valid on Android', () => {
    const srcDir = path.resolve(__dirname, '..');
    const invalid: string[] = [];
    for (const file of walk(srcDir)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const match of content.matchAll(/accessibilityRole="([^"]+)"/g)) {
        const role = match[1]!.toLowerCase();
        if (!ANDROID_VALID_ACCESSIBILITY_ROLES.has(role)) {
          invalid.push(`${path.relative(srcDir, file)}: "${match[1]}"`);
        }
      }
    }
    expect(invalid).toEqual([]);
  });
});
