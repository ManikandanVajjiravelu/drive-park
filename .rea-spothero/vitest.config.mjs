// Sandbox-safe stand-in for the repo's vite.config.ts (Tailwind's native addon and Vite's
// Windows real-path probe are blocked by this session's sandbox). Plain object, no imports.
// Untracked helper for local verification only — safe to delete.
export default {
  root: "C:/Users/Manikandan/drive-park",
  resolve: { alias: { "@": "C:/Users/Manikandan/drive-park/src" } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
};
