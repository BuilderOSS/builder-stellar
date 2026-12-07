// The boot script sets [data-theme] on <html> before first paint, so `_dark` and
// `_light` follow the reader's choice rather than only the OS preference.
export const conditions = {
  dark: '[data-theme=dark] &',
  light: '[data-theme=light] &'
} as const;

// 30rem is 480px. Panda's other breakpoints are in rem, and Panda 2 asks for one unit.
export const breakpoints = { sm: '30rem' } as const;
