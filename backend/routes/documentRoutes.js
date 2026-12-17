const express = require('express');
const multer = require('multer');
const path = require('path');
const router = express.Router();

const {
  uploadDocuments,
  getDocuments,
  downloadDocument,
  getUnifiedTimeline,
  verifyObservation,
  getFiveYearRisk,
  evaluateFiveYearRiskForPatient,
  getPatientRoadmap,
  updateRoadmapTask
} = require('../controllers/documentController');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { noSqlSanitizer, sanitizeParams } = require('../middleware/securityMiddleware');
const { validateObjectIdParam } = require('../middleware/validator');

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.csv',
  '.md',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp'
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 10
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_EXTENSIONS.has(ext)) {
      return cb(null, true);
    }
    const err = new Error(
      `Unsupported file format '${file.originalname || 'unknown'}'. Allowed: PDF, DOCX, DOC, JPEG, PNG, WEBP, TXT.`
    );
    err.statusCode = 400;
    return cb(err);
  }
});

const handleBulkUpload = (req, res, next) => {
  upload.array('files', 10)(req, res, (err) => {
    if (!err) return next();
    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Invalid file upload'
    });
  });
};

router.post(
  '/upload',
  apiLimiter,
  protect,
  handleBulkUpload,
  noSqlSanitizer,
  resolvePatientContext(),
  uploadDocuments
);

router.get('/', apiLimiter, protect, resolvePatientContext(), getDocuments);

router.get('/timeline', apiLimiter, protect, resolvePatientContext(), getUnifiedTimeline);

router.get('/five-year-risk', apiLimiter, protect, resolvePatientContext(), getFiveYearRisk);

router.post(
  '/five-year-risk/evaluate',
  apiLimiter,
  protect,
  resolvePatientContext(),
  evaluateFiveYearRiskForPatient
);

router.get('/roadmap', apiLimiter, protect, resolvePatientContext(), getPatientRoadmap);

router.patch(
  '/roadmap/tasks/:taskId',
  apiLimiter,
  protect,
  sanitizeParams,
  resolvePatientContext(),
  updateRoadmapTask
);

router.patch(
  '/observations/:obsId/verify',
  apiLimiter,
  protect,
  sanitizeParams,
  validateObjectIdParam('obsId', 'Invalid observation ID'),
  resolvePatientContext(),
  verifyObservation
);

router.get(
  '/:id/download',
  apiLimiter,
  protect,
  sanitizeParams,
  validateObjectIdParam('id', 'Invalid document ID'),
  resolvePatientContext(),
  downloadDocument
);

module.exports = router;
