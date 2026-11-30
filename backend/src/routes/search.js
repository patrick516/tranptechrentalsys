const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { requireRoles } = require("../middleware/roles");
const searchController = require("../controllers/search.controller");

const router = express.Router();

router.use(requireAuth);

router.get(
  "/",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  searchController.search,
);

module.exports = router;
