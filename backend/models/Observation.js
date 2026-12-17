const mongoose = require('mongoose');

const OBSERVATION_STATUSES = [
  'Within reference range',
  'Below reference range',
  'Above reference range',
  'Critical result requiring urgent review',
  'Inconclusive',
  'Not available',
  'Requires manual verification'
];

const observationSchema = new mongoose.Schema(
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
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MedicalDocument',
      required: true
    },
    parameterKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80
    },
    parameterName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    category: {
      type: String,
      trim: true,
      default: 'general',
      maxlength: 60
    },
    value: {
      type: Number,
      required: true
    },
    unit: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40
    },
    normalizedValue: {
      type: Number,
      required: true
    },
    normalizedUnit: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40
    },
    referenceRangeText: {
      type: String,
      trim: true,
      default: '',
      maxlength: 120
    },
    referenceMin: {
      type: Number,
      default: null
    },
    referenceMax: {
      type: Number,
      default: null
    },
    status: {
      type: String,
      enum: OBSERVATION_STATUSES,
      default: 'Requires manual verification'
    },
    observedAt: {
      type: Date,
      required: true
    },
    observedDateEstimated: {
      type: Boolean,
      default: false
    },
    sourceType: {
      type: String,
      enum: ['uploaded_report', 'patient_entered', 'clinician_entered', 'connected_device'],
      default: 'uploaded_report'
    },
    hospitalOrLabName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 150
    },
    confidence: {
      type: Number,
      min: 0,
      max: 1,
      default: 0.9
    },
    verifiedByUser: {
      type: Boolean,
      default: false
    },
    hasConflict: {
      type: Boolean,
      default: false
    },
    conflictNote: {
      type: String,
      trim: true,
      default: '',
      maxlength: 300
    }
  },
  {
    timestamps: true
  }
);

observationSchema.index({ accountOwnerId: 1, patientProfileId: 1, parameterKey: 1, observedAt: -1 });
observationSchema.index({ accountOwnerId: 1, patientProfileId: 1, documentId: 1 });

module.exports = mongoose.model('Observation', observationSchema);
module.exports.OBSERVATION_STATUSES = OBSERVATION_STATUSES;
