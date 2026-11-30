const searchService = require("../services/search.service");

async function search(req, res, next) {
  try {
    const data = await searchService.globalSearch(req.query.q);
    return res.status(200).json({ data });
  } catch (err) {
    return next(err);
  }
}

module.exports = { search };
