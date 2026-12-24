import { defineConfig } from "vite";

export default defineConfig({
  base: "/",
  plugins: [{
    // A branch deployment serves public/ directly. Vite copies its contents to the root.
    name: "preview-image-path",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace("https://mono.qualisartifex.com/public/assets/", "https://mono.qualisartifex.com/assets/");
    },
  }],
});
