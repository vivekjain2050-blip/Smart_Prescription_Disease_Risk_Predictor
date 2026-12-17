/**
 * Server-Side Input Validation & Sanitization Middleware
 * Enforces strict typing, field allowlists, length bounds, and formats.
 */

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const ALLOWED_RELATIONSHIPS = ['self', 'spouse', 'son', 'daughter', 'parent', 'sibling', 'other'];
const ALLOWED_GENDERS = ['male', 'female', 'other'];
const ALLOWED_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const ALLOWED_PATIENT_FIELDS = new Set([
  'name',
  'relationship',
  'dateOfBirth',
  'age',
  'gender',
  'bloodGroup',
  'contactNumber',
  'address',
  'allergies',
  'chronicConditions',
  'heightCm',
  'weightKg',
  'smokingStatus',
  'familyHistory'
]);

const isPlainObject = (val) => Boolean(val && typeof val === 'object' && !Array.isArray(val));

const parseHealthStringList = (value, { pluralLabel, singularLabel }) => {
  let arr = value;
  if (typeof arr === 'string') {
    arr = arr.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(arr)) {
    return { errorMessage: `${pluralLabel} must be a list or comma-separated string` };
  }
  if (arr.length > 30) {
    return { errorMessage: `${pluralLabel} list cannot exceed 30 items` };
  }
  const sanitizedArr = [];
  for (const item of arr) {
    if (typeof item !== 'string' || item.trim().length > 60) {
      return { errorMessage: `Each ${singularLabel} item must be text under 60 characters` };
    }
    if (item.trim()) sanitizedArr.push(item.trim());
  }
  return { value: sanitizedArr };
};

const validateCommonPatientFields = (body, { requireName = false } = {}) => {
  const {
    name,
    age,
    gender,
    bloodGroup,
    contactNumber,
    address,
    allergies,
    chronicConditions
  } = body;

  const sanitized = {};

  if (requireName && name === undefined) {
    return { errorMessage: 'Patient name is required' };
  }

  if (name !== undefined) {
    if (typeof name !== 'string') {
      return { errorMessage: 'Name must be a string' };
    }
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 70) {
      return { errorMessage: 'Name must be between 2 and 70 characters' };
    }
    sanitized.name = trimmed;
  }

  if (age !== undefined && age !== null && age !== '') {
    if (typeof age !== 'number' && (typeof age !== 'string' || age.trim() === '')) {
      return { errorMessage: 'Age must be an integer between 0 and 125' };
    }
    const numAge = Number(age);
    if (!Number.isInteger(numAge) || numAge < 0 || numAge > 125) {
      return { errorMessage: 'Age must be an integer between 0 and 125' };
    }
    sanitized.age = numAge;
  }

  if (gender !== undefined && gender !== '') {
    if (typeof gender !== 'string' || !ALLOWED_GENDERS.includes(gender.toLowerCase())) {
      return { errorMessage: `Gender must be one of: ${ALLOWED_GENDERS.join(', ')}` };
    }
    sanitized.gender = gender.toLowerCase();
  }

  if (bloodGroup !== undefined && bloodGroup !== '') {
    if (typeof bloodGroup !== 'string' || !ALLOWED_BLOOD_GROUPS.includes(bloodGroup.toUpperCase())) {
      return { errorMessage: `Blood group must be one of: ${ALLOWED_BLOOD_GROUPS.join(', ')}` };
    }
    sanitized.bloodGroup = bloodGroup.toUpperCase();
  }

  if (contactNumber !== undefined) {
    if (typeof contactNumber !== 'string') {
      return { errorMessage: 'Contact number must be a string' };
    }
    const trimmed = contactNumber.trim();
    if (trimmed.length > 25) {
      return { errorMessage: 'Contact number cannot exceed 25 characters' };
    }
    sanitized.contactNumber = trimmed;
  }

  if (address !== undefined) {
    if (typeof address !== 'string') {
      return { errorMessage: 'Address must be a string' };
    }
    const trimmed = address.trim();
    if (trimmed.length > 200) {
      return { errorMessage: 'Address cannot exceed 200 characters' };
    }
    sanitized.address = trimmed;
  }

  if (allergies !== undefined) {
    const parsedAllergies = parseHealthStringList(allergies, {
      pluralLabel: 'Allergies',
      singularLabel: 'allergy'
    });
    if (parsedAllergies.errorMessage) {
      return { errorMessage: parsedAllergies.errorMessage };
    }
    sanitized.allergies = parsedAllergies.value;
  }

  if (chronicConditions !== undefined) {
    const parsedConditions = parseHealthStringList(chronicConditions, {
      pluralLabel: 'Chronic conditions',
      singularLabel: 'chronic condition'
    });
    if (parsedConditions.errorMessage) {
      return { errorMessage: parsedConditions.errorMessage };
    }
    sanitized.chronicConditions = parsedConditions.value;
  }

  const { heightCm, weightKg, smokingStatus, familyHistory } = body;
  if (heightCm !== undefined && heightCm !== null && heightCm !== '') {
    const h = Number(heightCm);
    if (!Number.isFinite(h) || h < 50 || h > 260) {
      return { errorMessage: 'Height must be between 50 and 260 cm' };
    }
    sanitized.heightCm = Math.round(h * 10) / 10;
  } else if (heightCm === null) {
    sanitized.heightCm = null;
  }

  if (weightKg !== undefined && weightKg !== null && weightKg !== '') {
    const w = Number(weightKg);
    if (!Number.isFinite(w) || w < 15 || w > 350) {
      return { errorMessage: 'Weight must be between 15 and 350 kg' };
    }
    sanitized.weightKg = Math.round(w * 10) / 10;
  } else if (weightKg === null) {
    sanitized.weightKg = null;
  }

  if (smokingStatus !== undefined) {
    const normalizedSmoking = String(smokingStatus).trim().toLowerCase();
    if (!['never', 'former', 'current', 'unknown'].includes(normalizedSmoking)) {
      return { errorMessage: 'Smoking status must be never, former, current, or unknown' };
    }
    sanitized.smokingStatus = normalizedSmoking;
  }

  if (familyHistory !== undefined && familyHistory !== null) {
    if (!isPlainObject(familyHistory)) {
      return { errorMessage: 'Family history must be an object' };
    }
    sanitized.familyHistory = {
      diabetes: typeof familyHistory.diabetes === 'boolean' ? familyHistory.diabetes : null,
      hypertension: typeof familyHistory.hypertension === 'boolean' ? familyHistory.hypertension : null,
      cardiovascular: typeof familyHistory.cardiovascular === 'boolean' ? familyHistory.cardiovascular : null,
      kidneyDisease: typeof familyHistory.kidneyDisease === 'boolean' ? familyHistory.kidneyDisease : null,
      notes: typeof familyHistory.notes === 'string' ? familyHistory.notes.trim().slice(0, 200) : ''
    };
  }

  return { sanitized };
};

/**
 * Validates registration payload
 */
const validateRegistration = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  const { name, email, password } = req.body;

  if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Invalid input format. Name, email, and password must be text strings.'
    });
  }

  const trimmedName = name.trim();
  const trimmedEmail = email.trim();

  if (!trimmedName || !trimmedEmail || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide name, email, and password'
    });
  }

  if (trimmedName.length < 2 || trimmedName.length > 70) {
    return res.status(400).json({
      success: false,
      message: 'Name must be between 2 and 70 characters'
    });
  }

  if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a valid email address'
    });
  }

  // Healthcare-grade password complexity (min 8 chars, max 72 UTF-8 bytes for bcrypt compatibility, letter + digit)
  if (password.length < 8) {
    return res.status(400).json({
      success: false,
      message: 'Password must be at least 8 characters long'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return res.status(400).json({
      success: false,
      message: 'Password must contain at least one letter and one number'
    });
  }

  // Store sanitized values for controller use
  req.body.name = trimmedName;
  req.body.email = trimmedEmail.toLowerCase();
  next();
};

/**
 * Validates login payload
 */
const validateLogin = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  const { email, password } = req.body;

  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Invalid input format. Email and password must be text strings.'
    });
  }

  const trimmedEmail = email.trim();

  if (!trimmedEmail || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide email and password'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email or password'
    });
  }

  req.body.email = trimmedEmail.toLowerCase();
  next();
};

/**
 * Validates and sanitizes patient profile updates
 */
const validateProfileUpdate = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  // Protect against forbidden field modifications
  const forbiddenFields = ['_id', 'id', 'role', 'password', 'email', 'createdAt', 'updatedAt', '__v'];
  for (const field of forbiddenFields) {
    if (req.body[field] !== undefined) {
      delete req.body[field]; // Strip unauthorized fields
    }
  }

  const { errorMessage, sanitized } = validateCommonPatientFields(req.body);
  if (errorMessage) {
    return res.status(400).json({
      success: false,
      message: errorMessage
    });
  }

  req.sanitizedProfile = sanitized;
  next();
};

const validatePatientPayload = (req, res, next, { isCreate = false } = {}) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (key === 'accountOwnerId') {
      return res.status(400).json({
        success: false,
        message: 'accountOwnerId cannot be supplied in the request body'
      });
    }
    if (!ALLOWED_PATIENT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { errorMessage, sanitized } = validateCommonPatientFields(req.body, {
    requireName: isCreate
  });
  if (errorMessage) {
    return res.status(400).json({
      success: false,
      message: errorMessage
    });
  }

  const { relationship, dateOfBirth } = req.body;

  if (relationship !== undefined) {
    if (
      typeof relationship !== 'string' ||
      !ALLOWED_RELATIONSHIPS.includes(relationship.trim().toLowerCase())
    ) {
      return res.status(400).json({
        success: false,
        message: `Relationship must be one of: ${ALLOWED_RELATIONSHIPS.join(', ')}`
      });
    }
    sanitized.relationship = relationship.trim().toLowerCase();
  }

  if (dateOfBirth !== undefined) {
    if (dateOfBirth === null || dateOfBirth === '') {
      if (!isCreate) {
        sanitized.dateOfBirth = null;
      }
    } else if (typeof dateOfBirth !== 'string' && !(dateOfBirth instanceof Date)) {
      return res.status(400).json({
        success: false,
        message: 'Date of birth must be a valid date string'
      });
    } else {
      const dateInput = typeof dateOfBirth === 'string' ? dateOfBirth.trim() : dateOfBirth;
      const parsedDate = new Date(dateInput);
      const now = new Date();
      const oldestAllowed = new Date(now);
      oldestAllowed.setFullYear(oldestAllowed.getFullYear() - 125);

      if (Number.isNaN(parsedDate.getTime()) || parsedDate > now || parsedDate < oldestAllowed) {
        return res.status(400).json({
          success: false,
          message: 'Date of birth must be a valid past date within the last 125 years'
        });
      }
      sanitized.dateOfBirth = parsedDate;
    }
  }

  if (!isCreate && Object.keys(sanitized).length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Please provide at least one valid field to update'
    });
  }

  req.sanitizedPatient = sanitized;
  next();
};

const validateCreatePatient = (req, res, next) =>
  validatePatientPayload(req, res, next, { isCreate: true });

const validateUpdatePatient = (req, res, next) =>
  validatePatientPayload(req, res, next, { isCreate: false });

const validateObjectIdParam =
  (paramName = 'id', errorMessage = 'Invalid patient profile ID') =>
  (req, res, next) => {
    const idValue = req.params?.[paramName];
    if (typeof idValue !== 'string' || !OBJECT_ID_HEX_REGEX.test(idValue)) {
      return res.status(400).json({
        success: false,
        message: errorMessage
      });
    }
    next();
  };

const validatePatientIdParam = validateObjectIdParam('id');

const ALLOWED_DELETE_ACCOUNT_FIELDS = new Set(['currentPassword', 'confirmation']);

/**
 * Validates permanent account deletion payload.
 * Requires exact case-sensitive DELETE confirmation and current password within bcrypt limits,
 * rejecting any unexpected fields.
 */
const validateDeleteAccount = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (!ALLOWED_DELETE_ACCOUNT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { currentPassword, confirmation } = req.body;

  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({
      success: false,
      message: 'Current password is required to delete your account'
    });
  }

  if (Buffer.byteLength(currentPassword, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (typeof confirmation !== 'string' || confirmation !== 'DELETE') {
    return res.status(400).json({
      success: false,
      message: 'Please type DELETE in uppercase to confirm permanent account deletion'
    });
  }

  req.sanitizedDeleteAccount = {
    currentPassword,
    confirmation
  };
  next();
};

const ALLOWED_ARCHIVE_ACCOUNT_FIELDS = new Set(['currentPassword']);

/**
 * Validates archive-account payload: requires only currentPassword (<= 72 UTF-8 bytes)
 */
const validateArchiveAccount = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (!ALLOWED_ARCHIVE_ACCOUNT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { currentPassword } = req.body;

  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({
      success: false,
      message: 'Current password is required to archive your account'
    });
  }

  if (Buffer.byteLength(currentPassword, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  req.sanitizedArchiveAccount = {
    currentPassword
  };
  next();
};

const ALLOWED_REACTIVATE_ACCOUNT_FIELDS = new Set(['email', 'password']);

/**
 * Validates account self-reactivation payload: email + password only
 */
const validateReactivateAccount = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (!ALLOWED_REACTIVATE_ACCOUNT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { email, password } = req.body;

  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Invalid input format. Email and password must be text strings.'
    });
  }

  const trimmedEmail = email.trim();

  if (!trimmedEmail || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide email and password'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email or password'
    });
  }

  const normalizedEmail = trimmedEmail.toLowerCase();
  req.body.email = normalizedEmail;
  req.sanitizedReactivateAccount = {
    email: normalizedEmail,
    password
  };
  next();
};

const ALLOWED_RISK_ASSESSMENT_ROOT_FIELDS = new Set(['patientProfileId', 'inputMetrics']);
const ALLOWED_RISK_METRIC_FIELDS = new Set([
  'age',
  'bmi',
  'systolicBp',
  'diastolicBp',
  'fastingBloodSugar',
  'cholesterol',
  'smoking',
  'familyHistory'
]);

const parseBoundedNumber = (rawValue, { label, min, max, integer = false }) => {
  if (rawValue === undefined || rawValue === null || rawValue === '' || typeof rawValue === 'boolean') {
    return { errorMessage: `${label} is required and must be a valid number` };
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num)) {
    return { errorMessage: `${label} must be a valid number` };
  }
  if (integer && !Number.isInteger(num)) {
    return { errorMessage: `${label} must be a whole number` };
  }
  if (num < min || num > max) {
    return { errorMessage: `${label} must be between ${min} and ${max}` };
  }
  return { value: Math.round(num * 100) / 100 };
};

/**
 * Validates disease risk assessment payload (POST /api/risk-assessments).
 */
const validateRiskAssessmentPayload = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (key === 'accountOwnerId') {
      return res.status(400).json({
        success: false,
        message: 'accountOwnerId cannot be supplied in the request body'
      });
    }
    if (!ALLOWED_RISK_ASSESSMENT_ROOT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { inputMetrics } = req.body;
  if (!isPlainObject(inputMetrics)) {
    return res.status(400).json({
      success: false,
      message: 'inputMetrics object is required'
    });
  }

  for (const key of Object.keys(inputMetrics)) {
    if (!ALLOWED_RISK_METRIC_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in inputMetrics: ${key}`
      });
    }
  }

  const bmiCheck = parseBoundedNumber(inputMetrics.bmi, { label: 'BMI', min: 10, max: 80 });
  if (bmiCheck.errorMessage) {
    return res.status(400).json({ success: false, message: bmiCheck.errorMessage });
  }

  const sbpCheck = parseBoundedNumber(inputMetrics.systolicBp, {
    label: 'Systolic blood pressure',
    min: 60,
    max: 260
  });
  if (sbpCheck.errorMessage) {
    return res.status(400).json({ success: false, message: sbpCheck.errorMessage });
  }

  const dbpCheck = parseBoundedNumber(inputMetrics.diastolicBp, {
    label: 'Diastolic blood pressure',
    min: 40,
    max: 160
  });
  if (dbpCheck.errorMessage) {
    return res.status(400).json({ success: false, message: dbpCheck.errorMessage });
  }

  if (dbpCheck.value >= sbpCheck.value) {
    return res.status(400).json({
      success: false,
      message: 'Diastolic blood pressure must be lower than systolic blood pressure'
    });
  }

  const sugarCheck = parseBoundedNumber(inputMetrics.fastingBloodSugar, {
    label: 'Fasting blood sugar',
    min: 40,
    max: 600
  });
  if (sugarCheck.errorMessage) {
    return res.status(400).json({ success: false, message: sugarCheck.errorMessage });
  }

  const cholCheck = parseBoundedNumber(inputMetrics.cholesterol, {
    label: 'Cholesterol',
    min: 80,
    max: 600
  });
  if (cholCheck.errorMessage) {
    return res.status(400).json({ success: false, message: cholCheck.errorMessage });
  }

  const sanitizedMetrics = {
    bmi: bmiCheck.value,
    systolicBp: sbpCheck.value,
    diastolicBp: dbpCheck.value,
    fastingBloodSugar: sugarCheck.value,
    cholesterol: cholCheck.value,
    smoking: Boolean(inputMetrics.smoking),
    familyHistory: Boolean(inputMetrics.familyHistory)
  };

  if (
    inputMetrics.age !== undefined &&
    inputMetrics.age !== null &&
    inputMetrics.age !== ''
  ) {
    const ageCheck = parseBoundedNumber(inputMetrics.age, {
      label: 'Age',
      min: 0,
      max: 125,
      integer: true
    });
    if (ageCheck.errorMessage) {
      return res.status(400).json({ success: false, message: ageCheck.errorMessage });
    }
    sanitizedMetrics.age = ageCheck.value;
  }

  if (
    inputMetrics.smoking !== undefined &&
    typeof inputMetrics.smoking !== 'boolean'
  ) {
    return res.status(400).json({
      success: false,
      message: 'Smoking flag must be a boolean'
    });
  }

  if (
    inputMetrics.familyHistory !== undefined &&
    typeof inputMetrics.familyHistory !== 'boolean'
  ) {
    return res.status(400).json({
      success: false,
      message: 'Family history flag must be a boolean'
    });
  }

  req.sanitizedRiskAssessment = { inputMetrics: sanitizedMetrics };
  next();
};

module.exports = {
  validateRegistration,
  validateLogin,
  validateProfileUpdate,
  validateCreatePatient,
  validateUpdatePatient,
  validateObjectIdParam,
  validatePatientIdParam,
  validateDeleteAccount,
  validateArchiveAccount,
  validateReactivateAccount,
  validateRiskAssessmentPayload
};
