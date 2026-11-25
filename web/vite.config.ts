import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Longhand reads everything through the public EVM RPC (it allows browser
// origins) and sends transactions through the QoreX wallet, so it needs no
// proxy and can be served as static files (GitHub Pages).
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 5173 },
});
