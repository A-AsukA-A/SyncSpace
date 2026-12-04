import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Builds a single self-contained HTML bundle (`dist-mcp/mcp-app.html`)
 * conforming to the MCP Apps specification (SEP-1865, text/html;profile=mcp-app).
 * All JS, CSS, and assets are inlined so the app runs cleanly under default-src 'none' CSP.
 */
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: 'dist-mcp',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    reportCompressedSize: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'mcp-app.html'),
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
