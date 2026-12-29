module.exports = {
  testEnvironment: "node",
  testTimeout: 30000,
  moduleDirectories: ["node_modules", "<rootDir>"],
  projects: [
    {
      displayName: "unit",
      testMatch: ["<rootDir>/tests/unit/**/*.test.js"],
      testEnvironment: "node",
      moduleDirectories: ["node_modules", "<rootDir>"],
    },
    {
      displayName: "integration",
      testMatch: ["<rootDir>/tests/integration/**/*.test.js"],
      testEnvironment: "node",
      moduleDirectories: ["node_modules", "<rootDir>"],
    }
  ],
};
