const { defineConfig } = require("@medusajs/framework/utils")

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    databaseDriverOptions: { connection: { ssl: false } },
    http: { storeCors: "http://localhost:8000", adminCors: "http://localhost:9000", authCors: "http://localhost:9000", jwtSecret: "only-for-this-test", cookieSecret: "only-for-this-test" },
  },
  plugins: [{ resolve: "medusa-plugin-imagera", options: { apiKey: process.env.IMAGERA_API_KEY } }],
})
