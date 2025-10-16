import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        globals: true,
        watch: false,
        environment: "node",
        include: ["packages/**/*.test.ts"],
        coverage: {
            reporter: ["text", "html"],
        },
    },
});
