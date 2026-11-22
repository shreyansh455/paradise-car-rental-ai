# Brand assets

- `paradise-logo-source.png`: the owner's logo artwork (1254 × 1254), the source of every icon.
- `make_brand.py`: regenerates every derived file. Run `python3 brand/make_brand.py brand/paradise-logo-source.png <out-dir>`, which needs Pillow. Then copy:
  - **App** (`PARADISE-ANDROID/assets/`):
    - `icon.png`
    - `android-icon-foreground.png` and `android-icon-background.png`
    - `splash-icon.png`
    - `favicon.png` (from `favicon-48.png`)
    - `brand/logo-mark.png` (from `logo-mark@3x.png`)
  - **Website and web admin** (`PARADISE-WEB/public/brand/`):
    - `favicon-32.png` and `favicon-64.png`
    - `apple-touch-icon.png`
    - `icon-512.png`
    - `monogram-192.png` (from `favicon-192.png`)
    - `logo-mark.png` (from `logo-mark@3x.png`)
- **After changing app icons:** run `npx expo prebuild -p android`, then build the APK.

**Rules:**
- **Launcher icons:** the glass frame is cropped away (launchers draw their own shape), and the round mark sits inside Android's adaptive-icon safe circle.
- **Small sizes** (favicons, header tiles) use the monogram (P + car) without the name, which would be unreadable there.
