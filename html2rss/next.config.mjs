/** @type {import('next').NextConfig} */
import { fileURLToPath } from "node:url";
import path from "node:path";

const dirname = path.dirname(fileURLToPath(import.meta.url));

const nextConfig = {
  output: "standalone",
  serverExternalPackages: ["playwright"],
  // Pin the workspace root to this directory. Without this, Next.js/Turbopack
  // may walk up and detect a parent lockfile (~/package-lock.json) and emit the
  // standalone output under a deep nested path (standalone/git/ple/html2rss/),
  // which breaks the deploy step that expects .next/standalone/server.js.
  turbopack: {
    root: dirname,
  },
};

export default nextConfig;
