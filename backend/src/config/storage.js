const path = require("path");
const os = require("os");

// Tests never touch the network: keep uploads on disk even when Cloudinary
// credentials are present in the environment, and write into a throwaway
// temp dir so run artifacts never land in the tracked uploads/ folder.
const isTest = process.env.NODE_ENV === "test";

module.exports = {
  provider: isTest ? "local" : process.env.STORAGE_PROVIDER || "local",
  localUploadDir: isTest
    ? path.join(os.tmpdir(), "tranptech-test-uploads")
    : path.resolve(process.cwd(), "uploads"),
  maxFileSizeBytes: Number(process.env.MAX_FILE_SIZE_BYTES || 5 * 1024 * 1024),
  cloudinary: isTest
    ? { cloudName: "", apiKey: "", apiSecret: "" }
    : {
        cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
        apiKey: process.env.CLOUDINARY_API_KEY || "",
        apiSecret: process.env.CLOUDINARY_API_SECRET || "",
      },
};
