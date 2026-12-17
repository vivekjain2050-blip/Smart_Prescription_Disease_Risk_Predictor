const mongoose = require('mongoose');

const RISK_CATEGORIES = ['Low', 'Moderate', 'High'];

const suggestedLabTestSchema = new mongoose.Schema(
  {
    testName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    purpose: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300
    }
  },
  { _id: false }
);

const riskAssessmentSchema = new mongoose.Schema(
  {
    accountOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Account owner ID is required'],
      immutable: true
    },
    patientProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PatientProfile',
      required: [true, 'Patient profile ID is required'],
      immutable: true
    },
    assessmentDate: {
      type: Date,
      default: Date.now
    },
    inputMetrics: {
      age: { type: Number, default: null, min: 0, max: 125 },
      gender: { type: String, enum: ['male', 'female', 'other', null], default: null },
      heightCm: { type: Number, default: null, min: 30, max: 260 },
      weightKg: { type: Number, default: null, min: 1, max: 400 },
      bmi: { type: Number, default: null, min: 10, max: 80 },
      systolicBp: { type: Number, default: null, min: 40, max: 300 },
      diastolicBp: { type: Number, default: null, min: 20, max: 200 },
      fastingBloodSugar: { type: Number, default: null, min: 20, max: 900 },
      cholesterol: { type: Number, default: null, min: 40, max: 900 },
      smoking: { type: Boolean, default: null },
      familyHistory: { type: Boolean, default: null }
    },
    predictedDisease: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160
    },
    riskScore: {
      type: Number,
      default: null,
      min: 0,
      max: 100
    },
    riskCategory: {
      type: String,
      enum: {
        values: ['Low', 'Moderate', 'High', 'Structured Assessment', 'Insufficient Data'],
        message: '{VALUE} is not a valid risk category'
      },
      required: true
    },
    inputSignatureHash: {
      type: String,
      trim: true,
      default: ''
    },
    sourceDocumentIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'MedicalDocument' }],
      default: []
    },
    predictionSource: {
      type: String,
      trim: true,
      default: 'scikit-learn+clinical-rules'
    },
    assessmentSource: {
      type: String,
      enum: ['manual', 'document_upload'],
      default: 'manual'
    },
    documentMetadata: {
      files: [
        {
          _id: false,
          fileName: { type: String, trim: true, maxlength: 200 },
          mimeType: { type: String, trim: true, maxlength: 120 },
          sizeBytes: { type: Number, min: 0 }
        }
      ],
      extractedMedications: { type: [String], default: [] },
      detectedConditions: { type: [String], default: [] },
      extractedFields: { type: [String], default: [] },
      assumedBaselineFields: { type: [String], default: [] },
      summary: { type: String, trim: true, maxlength: 600 },
      extractionSource: { type: String, trim: true, maxlength: 80 }
    },
    suggestedLabTests: {
      type: [suggestedLabTestSchema],
      default: []
    },
    roadmap: {
      threeMonth: { type: String, required: true, trim: true, maxlength: 600 },
      sixMonth: { type: String, required: true, trim: true, maxlength: 600 },
      oneYear: { type: String, required: true, trim: true, maxlength: 600 }
    }
  },
  {
    timestamps: true
  }
);

riskAssessmentSchema.index({ accountOwnerId: 1, patientProfileId: 1, assessmentDate: -1 });

module.exports = mongoose.model('RiskAssessment', riskAssessmentSchema);
module.exports.RISK_CATEGORIES = RISK_CATEGORIES;
