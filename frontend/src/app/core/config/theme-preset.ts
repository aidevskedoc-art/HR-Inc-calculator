import { definePreset } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';

/**
 * PrimeNG preset, kept only while the Dashboard charts still use PrimeNG (p-chart). It is removed together
 * with PrimeNG when the charts move to ECharts (see docs/DESIGN-SPEC.md). Colours follow the design tokens
 * in src/tailwind.css (accent #4c8dff / button #2f6bff); our own CSS styles everything we show.
 */
export function electricPreset() {
  return definePreset(Aura, {
    semantic: {
      primary: {
        50: '#eef4ff', 100: '#dbe7ff', 200: '#bcd2ff', 300: '#8db6ff', 400: '#4c8dff', 500: '#2f6bff',
        600: '#1d4fd6', 700: '#1a42b0', 800: '#18388c', 900: '#162f6e', 950: '#0e1d45',
      },
      colorScheme: {
        light: {
          primary: { color: '{primary.500}', contrastColor: '#ffffff', hoverColor: '{primary.600}', activeColor: '{primary.700}' },
          surface: {
            0: '#ffffff', 50: '#f4f6fb', 100: '#eef1f7', 200: '#dfe4ee', 300: '#cdd5e3', 400: '#b5c0d4',
            500: '#5d6780', 600: '#3c465c', 700: '#1c2333', 800: '#141a28', 900: '#0b1020', 950: '#05060a',
          },
        },
        dark: {
          primary: { color: '{primary.400}', contrastColor: '#ffffff', hoverColor: '{primary.300}', activeColor: '{primary.200}' },
          surface: {
            0: '#ffffff', 50: '#f5f7ff', 100: '#e6e9f2', 200: '#b9c0d0', 300: '#858da0', 400: '#565e72',
            500: '#353d52', 600: '#262c3b', 700: '#1a1e29', 800: '#0c0e14', 900: '#07080d', 950: '#05060a',
          },
        },
      },
    },
  });
}
