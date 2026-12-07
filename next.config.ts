import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // PGlite loads its WebAssembly and data files from its own folder at run time (store.ts): kept as packages, not bundled.
  serverExternalPackages: ["postgres", "@electric-sql/pglite", "@electric-sql/pglite-socket"],
  // The in-memory store builds its schema from the migration files at run time (migrations.ts), so every route that may open it
  // carries them, and PGlite's files with them.
  outputFileTracingIncludes: {
    "/**": ["./db/migrations/*.sql", "./node_modules/@electric-sql/pglite/dist/**/*"],
  },
};

export default config;
