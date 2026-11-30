/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/api/tax-test/template": ["./Horry.pdf", "./Myrtle.pdf", "./NMB.pdf", "./node_modules/@neslinesli93/qpdf-wasm/dist/**/*"],
    "/api/reports/pdf/*": ["./node_modules/@sparticuz/chromium/bin/**/*"],
    "/api/tax-forms": ["./node_modules/@neslinesli93/qpdf-wasm/dist/**/*", "./GTC.pdf", "./ssb.pdf"],
    "/api/tax-forms/pdf": ["./node_modules/@neslinesli93/qpdf-wasm/dist/**/*", "./GTC.pdf", "./ssb.pdf"],
    "/api/tax-jurisdictions/*/template": ["./node_modules/@neslinesli93/qpdf-wasm/dist/**/*"]
  },
  serverExternalPackages: [
    "mongoose",
    "bcryptjs",
    "jsonwebtoken",
    "cloudinary",
    "@sparticuz/chromium",
    "puppeteer-core",
    "@neslinesli93/qpdf-wasm",
    "pdf-lib"
  ]
};

export default nextConfig;
