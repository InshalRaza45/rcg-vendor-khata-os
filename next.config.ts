import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["node:sqlite", "pdfkit", "exceljs", "jszip"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
