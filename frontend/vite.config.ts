import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/auth": "http://localhost:8000",
      "/chat": "http://localhost:8000",
      "/chats": "http://localhost:8000",
      "/agents": "http://localhost:8000",
      "/approvals": "http://localhost:8000",
      "/documents": "http://localhost:8000",
      "/sandbox": "http://localhost:8000",
      "/audit": "http://localhost:8000",
      "/tokens": "http://localhost:8000",
      "/models": "http://localhost:8000",
      "/workspaces": "http://localhost:8000",
      "/features": "http://localhost:8000",
      "/code": "http://localhost:8000",
    },
  },
});
