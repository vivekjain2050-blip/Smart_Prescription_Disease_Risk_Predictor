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
      age: { type: Number, required: true, min: 0, max: 125 },
      gender: { type: String, enum: ['male', 'female', 'other'], default: 'other' },
      bmi: { type: Number, required: true, min: 10, max: 80 },
      systolicBp: { type: Number, required: true, min: 60, max: 260 },
      diastolicBp: { type: Number, required: true, min: 40, max: 160 },
      fastingBloodSugar: { type: Number, required: true, min: 40, max: 600 },
      cholesterol: { type: Number, required: true, min: 80, max: 600 },
      smoking: { type: Boolean, default: false },
      familyHistory: { type: Boolean, default: false }
    },
    predictedDisease: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160
    },
    riskScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100
    },
    riskCategory: {
      type: String,
      enum: {
        values: RISK_CATEGORIES,
        message: '{VALUE} is not a valid risk category'
      },
      required: true
    },
    predictionSource: {
      type: String,
      trim: true,
      default: 'scikit-learn+clinical-rules'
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
