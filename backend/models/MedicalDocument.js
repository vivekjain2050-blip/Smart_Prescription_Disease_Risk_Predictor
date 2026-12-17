const mongoose = require('mongoose');

const DOCUMENT_CATEGORIES = [
  'lab_report',
  'prescription',
  'discharge_summary',
  'consultation_note',
  'diagnostic_report',
  'imaging_report',
  'ecg_report',
  'health_checkup',
  'follow_up_report'
];

const EXTRACTION_STATUSES = [
  'uploaded',
  'processing',
  'extraction_complete',
  'validation_pending',
  'analysis_complete',
  'manual_verification_required',
  'failed'
];

const VERIFICATION_STATUSES = [
  'unverified',
  'requires_manual_verification',
  'verified',
  'conflicting'
];

const medicalDocumentSchema = new mongoose.Schema(
  {
    accountOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true
    },
    patientProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PatientProfile',
      required: true,
      immutable: true
    },
    category: {
      type: String,
      enum: DOCUMENT_CATEGORIES,
      default: 'lab_report'
    },
    originalFileName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 0
    },
    checksumSha256: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64
    },
    hospitalOrLabName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 150
    },
    prescribingDoctor: {
      type: String,
      trim: true,
      default: '',
      maxlength: 120
    },
    documentDate: {
      type: Date,
      default: null
    },
    documentDateSource: {
      type: String,
      enum: ['extracted', 'user_provided', 'unknown'],
      default: 'unknown'
    },
    uploadDate: {
      type: Date,
      default: Date.now
    },
    reportStatus: {
      type: String,
      enum: ['active', 'superseded', 'archived'],
      default: 'active'
    },
    extractionStatus: {
      type: String,
      enum: EXTRACTION_STATUSES,
      default: 'uploaded'
    },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      default: 'unverified'
    },
    extractionSource: {
      type: String,
      trim: true,
      default: 'deterministic-parser'
    },
    storagePath: {
      type: String,
      trim: true,
      default: ''
    },
    packetGroupId: {
      type: String,
      trim: true,
      default: '',
      maxlength: 64
    },
    pageRange: {
      type: String,
      trim: true,
      default: '',
      maxlength: 32
    },
    sourcePageStart: {
      type: Number,
      default: null
    },
    sourcePageEnd: {
      type: Number,
      default: null
    },
    extractedSummary: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000
    },
    detectedConditions: {
      type: [String],
      default: []
    },
    isDuplicateOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MedicalDocument',
      default: null
    },
    rawTextPreview: {
      type: String,
      default: '',
      maxlength: 5000
    }
  },
  {
    timestamps: true
  }
);

medicalDocumentSchema.index({ accountOwnerId: 1, patientProfileId: 1, documentDate: -1, uploadDate: -1 });
medicalDocumentSchema.index({ accountOwnerId: 1, patientProfileId: 1, checksumSha256: 1 });

module.exports = mongoose.model('MedicalDocument', medicalDocumentSchema);
module.exports.DOCUMENT_CATEGORIES = DOCUMENT_CATEGORIES;
module.exports.EXTRACTION_STATUSES = EXTRACTION_STATUSES;
module.exports.VERIFICATION_STATUSES = VERIFICATION_STATUSES;
