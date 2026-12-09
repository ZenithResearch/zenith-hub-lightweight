import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.ZENITH_MESSAGING_BUILD_CHECK === "1" ? ".next-messaging-check" : process.env.ZENITH_PREVIEW_BUILD === "1" ? ".next-preview" : ".next",
  allowedDevOrigins: ["127.0.0.1"],
  reactStrictMode: true,
  // Owner approval controls must not be framed by another page.
  async headers() {
    return [{source: "/:path*", headers: [
      {key: "Content-Security-Policy", value: "frame-ancestors 'none'"},
      {key: "X-Frame-Options", value: "DENY"},
      {key: "X-Content-Type-Options", value: "nosniff"},
    ]}];
  },
  output: "standalone",
  serverExternalPackages: ["jsonld", "rdf-canonize", "ajv", "ajv-formats", "ajv-formats-draft2019", "@vector-im/matrix-bot-sdk", "@matrix-org/matrix-sdk-crypto-nodejs"],
  outputFileTracingIncludes: {
    "/api/cases": ["./src/lib/cases/*.mjs", "./profiles/cases/**/*", "./profiles/application-db/**/*", "./profiles/object-store/**/*", "./profiles/setup/**/*", "./src/lib/application/*.mjs", "./src/lib/objects/codec-worker.mjs"],
    "/api/procedures": ["./profiles/process-macos/procedure_workspace.py"],
    "/*": ["./src/lib/requests/*.mjs", "./src/lib/objects/file-witness.mjs", "./profiles/request-intake/**/*", "./profiles/cases/**/*", "./cms/**/*", "./src/lib/catalog/*.mjs", "./profiles/catalog/**/*", "./profiles/setup/component-contracts.json", "./profiles/process-macos/release.v1.json"],
    "/api/requests": ["./profiles/request-intake/**/*", "./profiles/process-example/existing.py", "./profiles/process-macos/{installer.v1.json,release.v1.json,installer_bundle.py,process_mac.py}", "./profiles/application-db/**/*", "./profiles/object-store/**/*", "./profiles/setup/**/*", "./src/lib/matrix/*.mjs", "./src/lib/setup/*.mjs", "./src/lib/application/*.mjs", "./src/lib/objects/codec-worker.mjs", "./node_modules/@vector-im/matrix-bot-sdk/**/*", "./node_modules/@matrix-org/matrix-sdk-crypto-nodejs/**/*"],
    "/api/requests/inboxes": ["./profiles/request-intake/**/*", "./profiles/process-example/existing.py", "./profiles/process-macos/{installer.v1.json,release.v1.json,installer_bundle.py,process_mac.py}", "./profiles/application-db/**/*", "./profiles/object-store/**/*", "./profiles/setup/**/*", "./src/lib/matrix/*.mjs", "./src/lib/setup/*.mjs", "./src/lib/application/*.mjs", "./src/lib/objects/codec-worker.mjs", "./node_modules/@vector-im/matrix-bot-sdk/**/*", "./node_modules/@matrix-org/matrix-sdk-crypto-nodejs/**/*"],
    "/api/hub/inspections": ["./profiles/application-db/**/*", "./profiles/setup/**/*", "./profiles/object-store/**/*", "./src/lib/application/*.mjs", "./src/lib/objects/codec-worker.mjs"],
    "/api/hub/inventory": ["./profiles/application-db/**/*", "./profiles/setup/**/*", "./profiles/object-store/**/*", "./src/lib/application/*.mjs", "./src/lib/objects/codec-worker.mjs"],
    "/api/database": ["./profiles/application-db/**/*", "./profiles/object-store/**/*", "./src/lib/objects/codec-worker.mjs"],
    "/api/objects": ["./profiles/application-db/**/*", "./profiles/object-store/**/*", "./src/lib/objects/codec-worker.mjs"],
    "/api/hub": ["./profiles/process-example/**/*","./profiles/process-macos/{installer.v1.json,release.v1.json,installer_bundle.py,process_mac.py}","./profiles/application-db/**/*","./profiles/setup/**/*", "./scripts/setup/**/*", "./src/lib/setup/*.mjs", "./profiles/object-store/**/*", "./src/lib/objects/codec-worker.mjs"],
    "/api/matrix/conversation": ["./profiles/request-intake/**/*", "./src/lib/requests/*.mjs", "./profiles/matrix-chat/**/*", "./node_modules/@vector-im/matrix-bot-sdk/**/*", "./profiles/application-db/**/*", "./profiles/setup/**/*", "./profiles/object-store/**/*", "./src/lib/application/*.mjs", "./src/lib/setup/*.mjs", "./src/lib/matrix/*.mjs", "./src/lib/objects/codec-worker.mjs", "./node_modules/@matrix-org/matrix-sdk-crypto-nodejs/**/*"],
    "/api/matrix/devices": ["./profiles/matrix-chat/**/*", "./node_modules/@vector-im/matrix-bot-sdk/**/*", "./profiles/application-db/**/*", "./profiles/setup/**/*", "./profiles/object-store/**/*", "./src/lib/application/*.mjs", "./src/lib/setup/*.mjs", "./src/lib/matrix/*.mjs", "./src/lib/objects/codec-worker.mjs", "./node_modules/@matrix-org/matrix-sdk-crypto-nodejs/**/*"],
    "/api/matrix/admin": ["./profiles/application-db/**/*", "./profiles/object-store/**/*", "./src/lib/matrix/*.mjs", "./src/lib/setup/*.mjs", "./src/lib/application/*.mjs", "./src/lib/objects/codec-worker.mjs"],
    "/api/matrix": ["./profiles/application-db/**/*", "./profiles/setup/**/*", "./profiles/object-store/**/*", "./src/lib/application/*.mjs", "./src/lib/setup/*.mjs", "./scripts/setup/**/*", "./src/lib/objects/codec-worker.mjs"],
    "/api/setup": [
      "./src/lib/application/*.mjs",
      "./profiles/application-db/**/*",
      "./profiles/setup/**/*",
      "./scripts/setup/**/*",
      "./src/lib/setup/*.mjs",
      "./profiles/object-store/**/*",
      "./src/lib/objects/codec-worker.mjs",
      "./profiles/process-macos/**/*",
    ],
  },
  outputFileTracingExcludes: {
    "/*": [
      "./profiles/**/__pycache__/**",
      "./profiles/**/*.pyc",
      "./.next-preview/**",
      "./.next-messaging-check/**",
      "./docs/guided-setup/evidence/**",
      "./.native-sources/**",
      "./.native-npm-cache/**",
      "./profiles/*/context/**",
    ],
  },
  // This small local operator builds on the same Mac as its native services.
  experimental: { cpus: 1 },
};

export default nextConfig;
