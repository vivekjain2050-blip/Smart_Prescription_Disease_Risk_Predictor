const mongoose = require('mongoose');

const RELATIONSHIPS = ['self', 'spouse', 'son', 'daughter', 'parent', 'sibling', 'other'];
const GENDERS = ['male', 'female', 'other'];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const MAX_HEALTH_ARRAY_ITEMS = 30;
const MAX_HEALTH_ITEM_LENGTH = 60;
const SELF_DEACTIVATION_ERROR = 'Self patient profile cannot be deactivated or archived';

const getUpdatedFieldValue = (update, field) => {
  if (!update || typeof update !== 'object') {
    return undefined;
  }
  if (update.$set && Object.prototype.hasOwnProperty.call(update.$set, field)) {
    return update.$set[field];
  }
  if (Object.prototype.hasOwnProperty.call(update, field)) {
    return update[field];
  }
  return undefined;
};

const sanitizeHealthArray = (arr) => {
  if (!Array.isArray(arr)) return arr;
  return arr
    .map((item) => (typeof item === 'string' ? item.trim() : item))
    .filter((item) => item !== '');
};

const validateHealthArray = (arr) => {
  if (!Array.isArray(arr) || arr.length > MAX_HEALTH_ARRAY_ITEMS) {
    return false;
  }
  return arr.every(
    (item) => typeof item === 'string' && item.trim().length > 0 && item.trim().length <= MAX_HEALTH_ITEM_LENGTH
  );
};

const validateDateOfBirth = (val) => {
  if (val === undefined || val === null) {
    return true;
  }
  if (!(val instanceof Date) || Number.isNaN(val.getTime())) {
    return false;
  }
  const now = new Date();
  if (val > now) {
    return false;
  }
  const oldestAllowed = new Date(now);
  oldestAllowed.setFullYear(oldestAllowed.getFullYear() - 125);
  return val >= oldestAllowed;
};

const patientProfileSchema = new mongoose.Schema(
  {
    accountOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Account owner ID is required'],
      immutable: true
    },
    name: {
      type: String,
      required: [true, 'Please provide a patient name'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters long'],
      maxlength: [70, 'Name cannot exceed 70 characters']
    },
    relationship: {
      type: String,
      enum: {
        values: RELATIONSHIPS,
        message: '{VALUE} is not a supported relationship'
      },
      default: 'other',
      lowercase: true,
      trim: true
    },
    dateOfBirth: {
      type: Date,
      validate: {
        validator: validateDateOfBirth,
        message: 'Date of birth must be a valid past date within the last 125 years'
      }
    },
    age: {
      type: Number,
      min: [0, 'Age cannot be negative'],
      max: [125, 'Age cannot exceed 125']
    },
    gender: {
      type: String,
      enum: {
        values: GENDERS,
        message: '{VALUE} is not a supported gender'
      },
      default: 'other',
      lowercase: true,
      trim: true
    },
    bloodGroup: {
      type: String,
      enum: {
        values: BLOOD_GROUPS,
        message: '{VALUE} is not a valid blood group'
      },
      uppercase: true,
      trim: true
    },
    contactNumber: {
      type: String,
      trim: true,
      maxlength: [25, 'Contact number cannot exceed 25 characters']
    },
    address: {
      type: String,
      trim: true,
      maxlength: [200, 'Address cannot exceed 200 characters']
    },
    allergies: {
      type: [String],
      default: [],
      set: sanitizeHealthArray,
      validate: {
        validator: validateHealthArray,
        message: `Allergies must contain at most ${MAX_HEALTH_ARRAY_ITEMS} items, each under ${MAX_HEALTH_ITEM_LENGTH} characters`
      }
    },
    chronicConditions: {
      type: [String],
      default: [],
      set: sanitizeHealthArray,
      validate: {
        validator: validateHealthArray,
        message: `Chronic conditions must contain at most ${MAX_HEALTH_ARRAY_ITEMS} items, each under ${MAX_HEALTH_ITEM_LENGTH} characters`
      }
    },
    heightCm: {
      type: Number,
      min: [50, 'Height must be at least 50 cm'],
      max: [260, 'Height cannot exceed 260 cm'],
      default: null
    },
    weightKg: {
      type: Number,
      min: [15, 'Weight must be at least 15 kg'],
      max: [350, 'Weight cannot exceed 350 kg'],
      default: null
    },
    smokingStatus: {
      type: String,
      enum: ['never', 'former', 'current', 'unknown'],
      default: 'unknown',
      lowercase: true,
      trim: true
    },
    familyHistory: {
      diabetes: { type: Boolean, default: null },
      hypertension: { type: Boolean, default: null },
      cardiovascular: { type: Boolean, default: null },
      kidneyDisease: { type: Boolean, default: null },
      notes: { type: String, trim: true, maxlength: 200, default: '' }
    },
    isActive: {
      type: Boolean,
      default: true,
      validate: {
        validator(value) {
          return !(this.relationship === 'self' && value === false);
        },
        message: SELF_DEACTIVATION_ERROR
      }
    }
  },
  {
    timestamps: true
  }
);

// Fast lookup for an account owner's active patient profiles
patientProfileSchema.index({ accountOwnerId: 1, isActive: 1 });

// Enforce at most one active 'self' profile per account owner
patientProfileSchema.index(
  { accountOwnerId: 1, relationship: 1 },
  {
    unique: true,
    partialFilterExpression: { relationship: 'self', isActive: true }
  }
);

// Prevent deactivating or archiving a 'self' profile via update queries
patientProfileSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], async function () {
  const update = this.getUpdate();
  const nextIsActive = getUpdatedFieldValue(update, 'isActive');

  if (nextIsActive !== false) {
    return;
  }

  const filter = this.getFilter() || {};
  const nextRelationship = getUpdatedFieldValue(update, 'relationship');

  if (nextRelationship === 'self' || filter.relationship === 'self') {
    throw new Error(SELF_DEACTIVATION_ERROR);
  }

  const targetsSelfProfile = await this.model.exists({ ...filter, relationship: 'self' });
  if (targetsSelfProfile) {
    throw new Error(SELF_DEACTIVATION_ERROR);
  }
});

module.exports = mongoose.model('PatientProfile', patientProfileSchema);
