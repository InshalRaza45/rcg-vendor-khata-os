import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["node:sqlite", "pg", "pdfkit", "exceljs", "jszip"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
