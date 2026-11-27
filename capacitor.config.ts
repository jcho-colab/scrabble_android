import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.scrabblefr.game',
  appName: 'Scrabble FR',
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  }
};

export default config;
