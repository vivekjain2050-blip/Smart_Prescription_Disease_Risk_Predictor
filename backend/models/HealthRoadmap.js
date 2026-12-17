const mongoose = require('mongoose');

const TASK_STATUSES = [
  'suggested',
  'pending_clinician_approval',
  'approved',
  'scheduled',
  'due_soon',
  'overdue',
  'completed',
  'cancelled',
  'requires_reassessment'
];

const APPROVAL_STATUSES = [
  'not_required',
  'pending_clinician_approval',
  'approved'
];

const roadmapTaskSchema = new mongoose.Schema(
  {
    taskId: {
      type: String,
      required: true,
      trim: true
    },
    taskName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    category: {
      type: String,
      enum: ['immediate_review', 'lab_investigation', 'vital_monitoring', 'medication_review', 'consultation', 'lifestyle_preventive'],
      required: true
    },
    relatedCondition: {
      type: String,
      trim: true,
      default: 'General Preventive Health'
    },
    clinicalReason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500
    },
    relatedParameter: {
      type: String,
      trim: true,
      default: ''
    },
    recommendedDate: {
      type: Date,
      required: true
    },
    monitoringInterval: {
      type: String,
      required: true,
      trim: true
    },
    horizonBucket: {
      type: String,
      enum: ['immediate', 'short_term', 'three_month', 'six_month', 'twelve_month'],
      default: 'three_month'
    },
    priority: {
      type: String,
      enum: ['urgent', 'high', 'medium', 'low'],
      default: 'medium'
    },
    evidenceSource: {
      type: String,
      required: true,
      trim: true,
      maxlength: 240
    },
    patientInstructions: {
      type: String,
      trim: true,
      default: '',
      maxlength: 400
    },
    approvalStatus: {
      type: String,
      enum: APPROVAL_STATUSES,
      default: 'not_required'
    },
    completionStatus: {
      type: String,
      enum: TASK_STATUSES,
      default: 'suggested'
    },
    responsibleClinician: {
      type: String,
      trim: true,
      default: 'Primary Physician'
    },
    requiresClinicianVerification: {
      type: Boolean,
      default: false
    },
    patientNotes: {
      type: String,
      trim: true,
      default: '',
      maxlength: 400
    },
    completedAt: {
      type: Date,
      default: null
    },
    lastUpdatedDate: {
      type: Date,
      default: Date.now
    }
  },
  { _id: false }
);

const roadmapChangeEntrySchema = new mongoose.Schema(
  {
    version: { type: Number, required: true },
    changedAt: { type: Date, default: Date.now },
    trigger: { type: String, trim: true, required: true },
    summary: { type: String, trim: true, required: true },
    addedTaskIds: { type: [String], default: [] },
    modifiedTaskIds: { type: [String], default: [] },
    requiresClinicianApproval: { type: Boolean, default: false }
  },
  { _id: false }
);

const healthRoadmapSchema = new mongoose.Schema(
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
    version: {
      type: Number,
      default: 1,
      min: 1
    },
    tasks: {
      type: [roadmapTaskSchema],
      default: []
    },
    changeHistory: {
      type: [roadmapChangeEntrySchema],
      default: []
    }
  },
  {
    timestamps: true
  }
);

healthRoadmapSchema.index({ accountOwnerId: 1, patientProfileId: 1 }, { unique: true });

module.exports = mongoose.model('HealthRoadmap', healthRoadmapSchema);
module.exports.TASK_STATUSES = TASK_STATUSES;
module.exports.APPROVAL_STATUSES = APPROVAL_STATUSES;
