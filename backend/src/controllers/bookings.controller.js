const bookingsService = require("../services/bookings.service");
const damageService = require("../services/damage.service");
const Settings = require("../models/Settings");

async function list(req, res, next) {
  try {
    const items = await bookingsService.listBookings(req.query);
    return res.status(200).json({ data: items });
  } catch (err) {
    return next(err);
  }
}

async function detail(req, res, next) {
  try {
    const result = await bookingsService.getBookingDetail(req.params.id);
    return res.status(200).json({ data: result });
  } catch (err) {
    return next(err);
  }
}

async function create(req, res, next) {
  try {
    const result = await bookingsService.createBooking(req.body, req.user, req);
    return res.status(201).json({ data: result });
  } catch (err) {
    return next(err);
  }
}

async function pickup(req, res, next) {
  try {
    const booking = await bookingsService.pickupBooking(
      req.params.id,
      req.body,
      req.user,
      req,
    );
    return res.status(200).json({ data: booking });
  } catch (err) {
    return next(err);
  }
}

async function returnChairs(req, res, next) {
  try {
    const booking = await bookingsService.returnBooking(
      req.params.id,
      req.body,
      req.user,
      req,
    );
    return res.status(200).json({ data: booking });
  } catch (err) {
    return next(err);
  }
}

async function extend(req, res, next) {
  try {
    const result = await bookingsService.extendBooking(
      req.params.id,
      req.body,
      req.user,
      req,
    );
    return res.status(200).json({ data: result });
  } catch (err) {
    return next(err);
  }
}

async function cancel(req, res, next) {
  try {
    const result = await bookingsService.cancelBooking(
      req.params.id,
      req.body,
      req.user,
      req,
    );
    return res.status(200).json({ data: result });
  } catch (err) {
    return next(err);
  }
}

// GET /bookings/:id/damage — the assessment rows plus the settings defaults
// the portal prefills new rows with (replacement price / repair cost).
async function getDamage(req, res, next) {
  try {
    const [assessment, settings] = await Promise.all([
      damageService.getAssessmentForBooking(req.params.id),
      Settings.findOne({ key: "default" }).lean(),
    ]);
    return res.status(200).json({
      data: {
        assessment,
        defaults: {
          brokenPrice: Number(settings?.brokenChairPriceDefault) || 0,
          repairCost: Number(settings?.repairCostPerChairDefault) || 0,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

// PUT /bookings/:id/damage — replace the assessment; the ledger mirrors it
// so the statement, balances and reports all recalculate immediately.
async function putDamage(req, res, next) {
  try {
    const { assessment, summary } = await damageService.saveAssessment(
      req.params.id,
      req.body.items,
      req.user,
      req,
      { note: "Assessment edited" },
    );
    return res.status(200).json({ data: { assessment, summary } });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  list,
  detail,
  create,
  pickup,
  returnChairs,
  extend,
  cancel,
  getDamage,
  putDamage,
};
