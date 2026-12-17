const mongoose = require('mongoose');

const fiveYearRiskReportSchema = new mongoose.Schema(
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
    evaluatedAt: {
      type: Date,
      default: Date.now
    },
    predictionHorizon: {
      type: String,
      default: '5 years'
    },
    disclaimer: {
      type: String,
      trim: true
    },
    aiExplanation: {
      type: String,
      trim: true,
      default: null
    },
    assessments: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    comparisonWithPrevious: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    inputSignatureHash: {
      type: String,
      trim: true,
      default: '',
      maxlength: 64
    }
  },
  {
    timestamps: true
  }
);

fiveYearRiskReportSchema.index({ accountOwnerId: 1, patientProfileId: 1, evaluatedAt: -1 });

module.exports = mongoose.model('FiveYearRiskReport', fiveYearRiskReportSchema);
