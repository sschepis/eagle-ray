import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Two self-contained Three.js apps share one codebase:
//   index.html     → the Eagle Ray airframe (Manta wing ports / circulation control)
//   kenodyne.html  → the KENODYNE void-force motor (regenerative dual-motor)
export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        kenodyne: resolve(__dirname, 'kenodyne.html'),
        kenodyneMotor: resolve(__dirname, 'kenodyne-motor.html'),
        drone: resolve(__dirname, 'drone.html'),
      },
    },
    target: 'es2020',
  },
});
