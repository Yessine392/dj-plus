// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'web-build/*', 'public/react-native-audio-api/*', 'playwright-report/*', 'test-results/*'],
  },
  {
    rules: {
      // These rules only matter once the React Compiler is enabled (app.json
      // experiments.reactCompiler), which DJ + does not use: the audio decks are
      // mutable objects read every frame, and the touch controls keep their
      // latest props in refs on purpose. Kept visible as warnings.
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
    },
  },
]);
