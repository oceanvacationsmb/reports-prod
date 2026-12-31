const pdfAssets = ["./app/globals.css", "./node_modules/@sparticuz/chromium/bin/**/*"];

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/api/sc-online": ["./assets/sc/LocationsTemplate.xls"],
    "/api/tax-test/template": ["./Horry.pdf", "./Myrtle.pdf", "./NMB.pdf", "./node_modules/@neslinesli93/qpdf-wasm/dist/**/*"],
    "/api/admin/closeout": pdfAssets,
    "/api/owner-portal/pdf": pdfAssets,
    "/api/reports": pdfAssets,
    "/api/annual-documents": pdfAssets,
    "/api/reports/pdf/*": pdfAssets,
    "/api/statement-delivery": pdfAssets,
    "/api/queue/statements": pdfAssets,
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
