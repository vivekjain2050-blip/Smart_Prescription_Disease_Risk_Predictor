const express = require('express');
const multer = require('multer');
const path = require('path');
const router = express.Router();
const {
  createRiskAssessment,
  analyzeDocumentRisk,
  getRiskAssessments,
  deleteRiskAssessment
} = require('../controllers/riskAssessmentController');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { noSqlSanitizer, sanitizeParams } = require('../middleware/securityMiddleware');
const {
  validateRiskAssessmentPayload,
  validateObjectIdParam
} = require('../middleware/validator');

const validateAssessmentIdParam = validateObjectIdParam('id', 'Invalid risk assessment ID');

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

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/csv',
  'text/markdown',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'application/octet-stream'
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB per file
    files: 5
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (ALLOWED_EXTENSIONS.has(ext) && (!mime || ALLOWED_MIME_TYPES.has(mime))) {
      return cb(null, true);
    }
    const err = new Error(
      `Unsupported file format '${file.originalname || 'unknown'}'. Allowed: PDF, DOCX, DOC, JPEG, PNG, WEBP, TXT.`
    );
    err.statusCode = 400;
    return cb(err);
  }
});

const handleDocumentUpload = (req, res, next) => {
  upload.array('files', 5)(req, res, (err) => {
    if (!err) {
      return next();
    }
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'Each uploaded file must be 10 MB or smaller'
          : err.code === 'LIMIT_FILE_COUNT'
            ? 'You can upload up to 5 files per assessment'
            : err.message || 'Invalid file upload';
      return res.status(400).json({ success: false, message });
    }
    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Invalid file upload'
    });
  });
};

router.post(
  '/analyze-document',
  apiLimiter,
  protect,
  handleDocumentUpload,
  noSqlSanitizer,
  resolvePatientContext(),
  analyzeDocumentRisk
);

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
