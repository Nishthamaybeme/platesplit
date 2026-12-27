import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.nishthamaybeme.platesplit',
  appName: 'PlateSplit',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  backgroundColor: '#151918',
};

export default config;
