const express = require('express');
const router = express.Router();
const {
  createRiskAssessment,
  getRiskAssessments,
  deleteRiskAssessment
} = require('../controllers/riskAssessmentController');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { sanitizeParams } = require('../middleware/securityMiddleware');
const {
  validateRiskAssessmentPayload,
  validateObjectIdParam
} = require('../middleware/validator');

const validateAssessmentIdParam = validateObjectIdParam('id', 'Invalid risk assessment ID');

router.post(
  '/',
  apiLimiter,
  protect,
  resolvePatientContext(),
  validateRiskAssessmentPayload,
  createRiskAssessment
);

router.get(
  '/',
  apiLimiter,
  protect,
  resolvePatientContext(),
  getRiskAssessments
);

router.delete(
  '/:id',
  apiLimiter,
  protect,
  sanitizeParams,
  validateAssessmentIdParam,
  resolvePatientContext(),
  deleteRiskAssessment
);

module.exports = router;
