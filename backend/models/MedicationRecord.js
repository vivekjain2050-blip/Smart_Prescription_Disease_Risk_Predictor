const mongoose = require('mongoose');

const MEDICATION_STATUSES = ['active', 'discontinued', 'completed', 'needs_clarification'];
const MEDICATION_CHANGE_TYPES = [
  'new',
  'continued',
  'dosage_changed',
  'discontinued',
  'potential_duplicate',
  'conflict'
];

const medicationRecordSchema = new mongoose.Schema(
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
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    genericName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 120
    },
    strength: {
      type: String,
      trim: true,
      default: '',
      maxlength: 60
    },
    dosage: {
      type: String,
      trim: true,
      default: '',
      maxlength: 80
    },
    route: {
      type: String,
      trim: true,
      default: 'Oral',
      maxlength: 40
    },
    frequency: {
      type: String,
      trim: true,
      default: '',
      maxlength: 60
    },
    duration: {
      type: String,
      trim: true,
      default: '',
      maxlength: 60
    },
    prescribedDate: {
      type: Date,
      required: true
    },
    prescribingDoctor: {
      type: String,
      trim: true,
      default: '',
      maxlength: 120
    },
    hospitalOrLabName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 150
    },
    associatedCondition: {
      type: String,
      trim: true,
      default: '',
      maxlength: 120
    },
    instructions: {
      type: String,
      trim: true,
      default: '',
      maxlength: 300
    },
    status: {
      type: String,
      enum: MEDICATION_STATUSES,
      default: 'active'
    },
    changeType: {
      type: String,
      enum: MEDICATION_CHANGE_TYPES,
      default: 'new'
    },
    missingDetails: {
      type: [String],
      default: []
    },
    reconciliationNote: {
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

medicationRecordSchema.index({ accountOwnerId: 1, patientProfileId: 1, prescribedDate: -1 });
medicationRecordSchema.index({ accountOwnerId: 1, patientProfileId: 1, name: 1 });

module.exports = mongoose.model('MedicationRecord', medicationRecordSchema);
module.exports.MEDICATION_STATUSES = MEDICATION_STATUSES;
module.exports.MEDICATION_CHANGE_TYPES = MEDICATION_CHANGE_TYPES;
