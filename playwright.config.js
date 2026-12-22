// Points at a running dev instance of the app (npm start), not the unit test suite.
// Run with: BASE_URL=http://localhost:3001 npx playwright test
// Requires `npx playwright install chromium` once, to fetch the browser binary.
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
    testDir: './tests/e2e',
    timeout: 30000,
    fullyParallel: false,
    reporter: 'list',
    use: {
        baseURL: process.env.BASE_URL || 'http://localhost:3001',
        trace: 'retain-on-failure'
    },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
