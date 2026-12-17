const crypto = require('crypto');
const mongoose = require('mongoose');
const RiskAssessment = require('../models/RiskAssessment');
const { ACCOUNT_CASCADE_CLEANUP_HANDLERS } = require('./authController');
const mlServiceClient = require('../services/mlServiceClient');

// Register patient-scoped RiskAssessment cleanup for permanent account deletion transactions
ACCOUNT_CASCADE_CLEANUP_HANDLERS.push(async ({ userId, session }) => {
  const shouldRunCleanup =
    mongoose.connection?.readyState === 1 ||
    RiskAssessment.deleteMany !== mongoose.Model.deleteMany;

  if (!shouldRunCleanup) {
    return;
  }

  await RiskAssessment.deleteMany({ accountOwnerId: userId }, { session });
});

const logSafeRiskError = (context, error) => {
  const errorName = error?.name || 'RiskAssessmentError';
  const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
  console.error(`[Risk Assessment Error] ${context}: ${errorName}${errorCode}`);
};

const calculateAgeFromDob = (dateOfBirth) => {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;

  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 && age <= 125 ? age : null;
};

const resolvePatientAge = (patientProfile, fallbackInputAge) => {
  if (
    patientProfile?.age !== undefined &&
    patientProfile?.age !== null &&
    Number.isInteger(Number(patientProfile.age))
  ) {
    return Number(patientProfile.age);
  }

  const derivedFromDob = calculateAgeFromDob(patientProfile?.dateOfBirth);
  if (derivedFromDob !== null) {
    return derivedFromDob;
  }

  if (
    fallbackInputAge !== undefined &&
    fallbackInputAge !== null &&
    Number.isInteger(Number(fallbackInputAge))
  ) {
    return Number(fallbackInputAge);
  }

  return null;
};

// @desc    Run ML disease risk prediction and save assessment for resolved patient profile
// @route   POST /api/risk-assessments
// @access  Private (requires active patientProfileId)
const createRiskAssessment = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
    const patientProfile = req.patientProfile;

    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const inputMetrics = req.sanitizedRiskAssessment?.inputMetrics || {};
    const resolvedAge = resolvePatientAge(patientProfile, inputMetrics.age);

    if (resolvedAge === null) {
      return res.status(400).json({
        success: false,
        message:
          'Patient age is required for risk assessment. Update the patient profile age or include age in inputMetrics.'
      });
    }

    const resolvedGender = ['male', 'female', 'other'].includes(patientProfile.gender)
      ? patientProfile.gender
      : 'other';

    const mlPayload = {
      age: resolvedAge,
      gender: resolvedGender,
      bmi: inputMetrics.bmi,
      systolicBp: inputMetrics.systolicBp,
      diastolicBp: inputMetrics.diastolicBp,
      fastingBloodSugar: inputMetrics.fastingBloodSugar,
      cholesterol: inputMetrics.cholesterol,
      smoking: Boolean(inputMetrics.smoking),
      familyHistory: Boolean(inputMetrics.familyHistory),
      allergies: Array.isArray(patientProfile.allergies) ? patientProfile.allergies : [],
      chronicConditions: Array.isArray(patientProfile.chronicConditions)
        ? patientProfile.chronicConditions
        : []
    };

    const inputSignatureHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ source: 'manual', mlPayload }))
      .digest('hex');

    const canQueryExisting =
      mongoose.connection?.readyState === 1 ||
      RiskAssessment.findOne !== mongoose.Model.findOne;

    if (canQueryExisting) {
      const existing = await RiskAssessment.findOne({
        accountOwnerId,
        patientProfileId: patientProfile._id,
        inputSignatureHash
      });
      if (existing) {
        return res.status(200).json({
          success: true,
          deduplicated: true,
          message: 'Identical clinical inputs already assessed; returning existing assessment.',
          data: existing
        });
      }
    }

    const prediction = await mlServiceClient.predictDiseaseRisk(mlPayload);

    const savedAssessment = await RiskAssessment.create({
      accountOwnerId,
      patientProfileId: patientProfile._id,
      assessmentDate: new Date(),
      assessmentSource: 'manual',
      inputSignatureHash,
      inputMetrics: {
        age: resolvedAge,
        gender: resolvedGender,
        bmi: inputMetrics.bmi,
        systolicBp: inputMetrics.systolicBp,
        diastolicBp: inputMetrics.diastolicBp,
        fastingBloodSugar: inputMetrics.fastingBloodSugar,
        cholesterol: inputMetrics.cholesterol,
        smoking: Boolean(inputMetrics.smoking),
        familyHistory: Boolean(inputMetrics.familyHistory)
      },
      predictedDisease: prediction.disease,
      riskScore: prediction.riskScore,
      riskCategory: prediction.riskCategory,
      predictionSource: prediction.predictionSource,
      suggestedLabTests: prediction.suggestedLabTests,
      roadmap: prediction.roadmap
    });

    return res.status(201).json({
      success: true,
      message: 'Risk assessment saved successfully',
      data: savedAssessment
    });
  } catch (error) {
    if (error?.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid risk assessment data'
      });
    }

    logSafeRiskError('Create risk assessment failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while generating the disease risk assessment'
    });
  }
};

// @desc    Analyze uploaded diagnosis report(s) / prescription(s) and save risk assessment
// @route   POST /api/risk-assessments/analyze-document
// @access  Private (requires active patientProfileId + multipart files)
const analyzeDocumentRisk = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
    const patientProfile = req.patientProfile;

    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    if (uploadedFiles.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please upload at least one diagnosis report or prescription file'
      });
    }

    const resolvedAge = resolvePatientAge(patientProfile, null);
    const resolvedGender = ['male', 'female', 'other'].includes(patientProfile.gender)
      ? patientProfile.gender
      : 'other';

    const prediction = await mlServiceClient.predictRiskFromDocuments({
      files: uploadedFiles,
      patientContext: {
        age: resolvedAge,
        gender: resolvedGender,
        allergies: Array.isArray(patientProfile.allergies) ? patientProfile.allergies : [],
        chronicConditions: Array.isArray(patientProfile.chronicConditions)
          ? patientProfile.chronicConditions
          : []
      }
    });

    const metrics = prediction.extractedMetrics || {};
    const docMeta = prediction.documentMetadata || {};

    const savedAssessment = await RiskAssessment.create({
      accountOwnerId,
      patientProfileId: patientProfile._id,
      assessmentDate: new Date(),
      assessmentSource: 'document_upload',
      inputMetrics: {
        age: metrics.age ?? resolvedAge ?? null,
        gender: ['male', 'female', 'other'].includes(metrics.gender)
          ? metrics.gender
          : resolvedGender,
        bmi: metrics.bmi ?? null,
        systolicBp: metrics.systolicBp ?? null,
        diastolicBp: metrics.diastolicBp ?? null,
        fastingBloodSugar: metrics.fastingBloodSugar ?? null,
        cholesterol: metrics.cholesterol ?? null,
        smoking: typeof metrics.smoking === 'boolean' ? metrics.smoking : null,
        familyHistory: typeof metrics.familyHistory === 'boolean' ? metrics.familyHistory : null
      },
      predictedDisease: prediction.disease,
      riskScore: prediction.riskScore ?? null,
      riskCategory: prediction.riskCategory,
      predictionSource: prediction.predictionSource,
      documentMetadata: {
        files: Array.isArray(docMeta.files)
          ? docMeta.files
          : uploadedFiles.map((f) => ({
              fileName: f.originalname,
              mimeType: f.mimetype,
              sizeBytes: f.size || f.buffer?.length || 0
            })),
        extractedMedications: Array.isArray(docMeta.extractedMedications)
          ? docMeta.extractedMedications
          : [],
        detectedConditions: Array.isArray(docMeta.detectedConditions)
          ? docMeta.detectedConditions
          : [],
        extractedFields: Array.isArray(docMeta.extractedFields)
          ? docMeta.extractedFields
          : [],
        assumedBaselineFields: Array.isArray(docMeta.assumedBaselineFields)
          ? docMeta.assumedBaselineFields
          : [],
        summary: typeof docMeta.summary === 'string' ? docMeta.summary : '',
        extractionSource:
          typeof docMeta.extractionSource === 'string' ? docMeta.extractionSource : 'document-parser'
      },
      suggestedLabTests: prediction.suggestedLabTests,
      roadmap: prediction.roadmap
    });

    return res.status(201).json({
      success: true,
      message: 'Document analyzed and risk assessment saved successfully',
      data: savedAssessment
    });
  } catch (error) {
    if (error?.statusCode >= 400 && error.statusCode < 500) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message || 'Unable to extract clinical data from uploaded file(s)'
      });
    }
    if (error?.statusCode === 503) {
      return res.status(503).json({
        success: false,
        message: error.message
      });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid extracted clinical metrics'
      });
    }

    logSafeRiskError('Analyze document risk failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while analyzing the uploaded clinical document(s)'
    });
  }
};

// @desc    Get disease risk assessments and roadmaps for resolved patient profile
// @route   GET /api/risk-assessments?patientProfileId=<id>
// @access  Private (requires active patientProfileId)
const getRiskAssessments = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
    const patientProfile = req.patientProfile;

    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const queryResult = RiskAssessment.find({
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    const assessments =
      typeof queryResult?.sort === 'function'
        ? await queryResult.sort({ assessmentDate: -1, createdAt: -1 }).limit(25)
        : await queryResult;

    const list = Array.isArray(assessments) ? assessments : [];

    return res.status(200).json({
      success: true,
      data: {
        patientProfileId: patientProfile._id,
        assessments: list,
        latestAssessment: list[0] || null
      }
    });
  } catch (error) {
    logSafeRiskError('List risk assessments failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while retrieving risk assessments'
    });
  }
};

// @desc    Delete a single risk assessment owned by authenticated user and active patient profile
// @route   DELETE /api/risk-assessments/:id?patientProfileId=<id>
// @access  Private
const deleteRiskAssessment = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
    const patientProfile = req.patientProfile;

    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfile?._id) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const deleted = await RiskAssessment.findOneAndDelete({
      _id: req.params.id,
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Risk assessment not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Risk assessment deleted successfully'
    });
  } catch (error) {
    logSafeRiskError('Delete risk assessment failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while deleting the risk assessment'
    });
  }
};

module.exports = {
  createRiskAssessment,
  analyzeDocumentRisk,
  getRiskAssessments,
  deleteRiskAssessment,
  resolvePatientAge
};
