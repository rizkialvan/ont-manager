/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#080c14",
          900: "#0c1220",
          850: "#111a2c",
          800: "#162033",
          700: "#1e2b42",
          600: "#2a3a56",
        },
        brand: {
          50: "#eafff8",
          200: "#9df0d3",
          300: "#63e2bb",
          400: "#2ecfa1",
          500: "#14b98b",
          600: "#0d9573",
          700: "#0b765c",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: { panel: "0 1px 0 rgba(255,255,255,0.03) inset, 0 18px 40px -24px rgba(0,0,0,0.7)" },
    },
  },
  plugins: [],
};
