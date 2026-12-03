// Public static pages (privacy / terms / data-deletion).
// Mounted before sanitizeRequest: no auth, no API validation — plain GET HTML.
const express = require("express");
const path = require("path");

const router = express.Router();
const PUBLIC_DIR = path.join(__dirname, "..", "..", "public");

function sendPage(file) {
  return (_req, res) => {
    res.set("Cache-Control", "public, max-age=3600");
    res.sendFile(path.join(PUBLIC_DIR, file));
  };
}

router.get("/privacy", sendPage("privacy.html"));
router.get("/terms", sendPage("terms.html"));
router.get("/data-deletion", sendPage("data-deletion.html"));

module.exports = router;
