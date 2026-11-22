/**
 * Signs release builds with the owner's private upload key instead of Android's public debug key (anyone can sign an
 * APK with the debug key, and Android would install it over the real app and read its saved sign-in).
 * The key never lives in the repo. Gradle reads its location and passwords from the user's own
 * ~/.gradle/gradle.properties:
 *   PARADISE_UPLOAD_STORE_FILE=/absolute/path/paradise-upload.jks
 *   PARADISE_UPLOAD_STORE_PASSWORD=…
 *   PARADISE_UPLOAD_KEY_ALIAS=paradise-upload
 *   PARADISE_UPLOAD_KEY_PASSWORD=…
 * Without them, a release build fails instead of silently falling back to the debug key.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// @paradise-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (g.includes(MARK)) return c;
    g = g.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ${MARK}
        release {
            if (project.hasProperty('PARADISE_UPLOAD_STORE_FILE')) {
                storeFile file(PARADISE_UPLOAD_STORE_FILE)
                storePassword PARADISE_UPLOAD_STORE_PASSWORD
                keyAlias PARADISE_UPLOAD_KEY_ALIAS
                keyPassword PARADISE_UPLOAD_KEY_PASSWORD
            }
        }`,
    );
    // release builds use the release config (not debug); fail loudly when the key is missing.
    g = g.replace(/(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/, '$1signingConfig signingConfigs.release');
    g += `
${MARK}: never ship a release signed with the public debug key.
gradle.taskGraph.whenReady { graph ->
    if (graph.allTasks.any { it.name.toLowerCase().contains('release') } && !project.hasProperty('PARADISE_UPLOAD_STORE_FILE')) {
        throw new GradleException('Release signing key missing: set PARADISE_UPLOAD_* in ~/.gradle/gradle.properties (see plugins/withReleaseSigning.js).')
    }
}
`;
    c.modResults.contents = g;
    return c;
  });
};
