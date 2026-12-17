const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const MedicalDocument = require('../models/MedicalDocument');
const Observation = require('../models/Observation');
const MedicationRecord = require('../models/MedicationRecord');
const HealthRoadmap = require('../models/HealthRoadmap');
const FiveYearRiskReport = require('../models/FiveYearRiskReport');
const { ACCOUNT_CASCADE_CLEANUP_HANDLERS } = require('./authController');
const mlServiceClient = require('../services/mlServiceClient');
const { buildDesiredTasks, reconcileRoadmap, computeLatestAndTrend } = require('../services/roadmapEngine');
const { resolvePatientAge } = require('./riskAssessmentController');

const UPLOADS_ROOT = path.resolve(__dirname, '../uploads');

// Register cascade cleanup for permanent account deletion transactions
ACCOUNT_CASCADE_CLEANUP_HANDLERS.push(async ({ userId, session }) => {
  const connected = mongoose.connection?.readyState === 1;
  if (connected || MedicalDocument.deleteMany !== mongoose.Model.deleteMany) {
    await MedicalDocument.deleteMany({ accountOwnerId: userId }, { session });
  }
  if (connected || Observation.deleteMany !== mongoose.Model.deleteMany) {
    await Observation.deleteMany({ accountOwnerId: userId }, { session });
  }
  if (connected || MedicationRecord.deleteMany !== mongoose.Model.deleteMany) {
    await MedicationRecord.deleteMany({ accountOwnerId: userId }, { session });
  }
  if (connected || HealthRoadmap.deleteMany !== mongoose.Model.deleteMany) {
    await HealthRoadmap.deleteMany({ accountOwnerId: userId }, { session });
  }
  if (connected || FiveYearRiskReport.deleteMany !== mongoose.Model.deleteMany) {
    await FiveYearRiskReport.deleteMany({ accountOwnerId: userId }, { session });
  }
});

const persistUploadedFileToDisk = (accountOwnerId, patientProfileId, originalName, buffer) => {
  try {
    const safeOwner = String(accountOwnerId).replace(/[^a-fA-F0-9]/g, '');
    const safePatient = String(patientProfileId).replace(/[^a-fA-F0-9]/g, '');
    const dir = path.join(UPLOADS_ROOT, safeOwner, safePatient);
    fs.mkdirSync(dir, { recursive: true });
    const safeBase = path.basename(originalName || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeBase}`;
    const fullPath = path.join(dir, uniqueName);
    fs.writeFileSync(fullPath, buffer);
    return path.relative(UPLOADS_ROOT, fullPath);
  } catch (err) {
    return '';
  }
};

const rebuildPatientRoadmap = async ({
  accountOwnerId,
  patientProfile,
  trigger,
  fiveYearReport = null
}) => {
  const [observations, medications, docs, existingRoadmap] = await Promise.all([
    Observation.find({ accountOwnerId, patientProfileId: patientProfile._id }),
    MedicationRecord.find({ accountOwnerId, patientProfileId: patientProfile._id }),
    MedicalDocument.find({ accountOwnerId, patientProfileId: patientProfile._id }),
    HealthRoadmap.findOne({ accountOwnerId, patientProfileId: patientProfile._id })
  ]);

  const docConditions = [];
  for (const d of Array.isArray(docs) ? docs : []) {
    for (const c of Array.isArray(d.detectedConditions) ? d.detectedConditions : []) {
      if (!docConditions.includes(c)) docConditions.push(c);
    }
  }

  const desiredTasks = buildDesiredTasks({
    patientProfile,
    observations: Array.isArray(observations) ? observations : [],
    medications: Array.isArray(medications) ? medications : [],
    conditions: docConditions,
    fiveYearReport
  });

  const reconciled = reconcileRoadmap({
    existingRoadmap,
    desiredTasks,
    trigger
  });

  if (existingRoadmap) {
    existingRoadmap.version = reconciled.version;
    existingRoadmap.tasks = reconciled.tasks;
    existingRoadmap.changeHistory = [
      ...(Array.isArray(existingRoadmap.changeHistory) ? existingRoadmap.changeHistory : []),
      reconciled.changeEntry
    ];
    await existingRoadmap.save();
    return existingRoadmap;
  }

  return HealthRoadmap.create({
    accountOwnerId,
    patientProfileId: patientProfile._id,
    version: reconciled.version,
    tasks: reconciled.tasks,
    changeHistory: [reconciled.changeEntry]
  });
};

const buildPatientFiveYearState = async ({ accountOwnerId, patientProfile }) => {
  const [observations, docs, medications] = await Promise.all([
    Observation.find({ accountOwnerId, patientProfileId: patientProfile._id }),
    MedicalDocument.find({ accountOwnerId, patientProfileId: patientProfile._id }),
    MedicationRecord.find({ accountOwnerId, patientProfileId: patientProfile._id })
  ]);

  const obsList = Array.isArray(observations) ? observations : [];
  const docList = Array.isArray(docs) ? docs : [];
  const docById = new Map(docList.map((d) => [String(d._id), d]));
  const paramMap = computeLatestAndTrend(obsList);

  const conditions = [
    ...(Array.isArray(patientProfile.chronicConditions) ? patientProfile.chronicConditions : [])
  ];
  for (const d of docList) {
    for (const c of Array.isArray(d.detectedConditions) ? d.detectedConditions : []) {
      if (!conditions.includes(c)) conditions.push(c);
    }
  }

  const resolvedAge = resolvePatientAge(patientProfile, paramMap.age?.latest?.normalizedValue ?? null);

  const provenance = {};
  if (resolvedAge !== null) {
    provenance.age = {
      unit: 'years',
      observedAt: patientProfile.dateOfBirth || patientProfile.updatedAt || null,
      source: patientProfile.age !== undefined && patientProfile.age !== null ? 'PatientProfile' : 'Extracted/DOB'
    };
  }
  if (patientProfile.gender && patientProfile.gender !== 'other') {
    provenance.gender = {
      unit: '',
      observedAt: patientProfile.updatedAt || null,
      source: 'PatientProfile'
    };
  }

  const extractValAndProv = (paramKey) => {
    const entry = paramMap[paramKey]?.latest;
    if (!entry) return null;
    const srcDoc = docById.get(String(entry.documentId));
    provenance[paramKey] = {
      unit: entry.normalizedUnit || entry.unit || '',
      observedAt: entry.observedAt || null,
      source: entry.hospitalOrLabName || srcDoc?.hospitalOrLabName || srcDoc?.originalFileName || 'Uploaded Report',
      trendDirection: paramMap[paramKey]?.direction || 'single_reading',
      previousValue: paramMap[paramKey]?.previous?.normalizedValue ?? null
    };
    return entry.normalizedValue;
  };

  const extractedWeight = extractValAndProv('weightKg');
  const resolvedWeightKg = extractedWeight ?? (patientProfile.weightKg ?? null);
  const resolvedHeightCm = patientProfile.heightCm ?? extractValAndProv('heightCm') ?? null;

  let resolvedBmi = extractValAndProv('bmi');
  if (resolvedBmi === null && resolvedHeightCm && resolvedWeightKg && resolvedHeightCm > 50) {
    const hMeters = resolvedHeightCm / 100;
    resolvedBmi = Math.round((resolvedWeightKg / (hMeters * hMeters)) * 100) / 100;
    provenance.bmi = {
      unit: 'kg/m2',
      observedAt: provenance.weightKg?.observedAt || patientProfile.updatedAt || null,
      source: 'Calculated from verified height & weight'
    };
  }

  const smokingVal =
    patientProfile.smokingStatus === 'current'
      ? true
      : patientProfile.smokingStatus === 'never' || patientProfile.smokingStatus === 'former'
        ? false
        : null;

  const bpObsCount = obsList.filter((o) => o.parameterKey === 'systolicBp').length;

  return {
    age: resolvedAge,
    gender: patientProfile.gender || null,
    heightCm: resolvedHeightCm,
    weightKg: resolvedWeightKg,
    bmi: resolvedBmi,
    smoking: smokingVal,
    smokingStatus: patientProfile.smokingStatus || 'unknown',
    familyHistory: patientProfile.familyHistory || null,
    bpReadingCount: bpObsCount,
    hba1c: extractValAndProv('hba1c'),
    fastingBloodSugar: extractValAndProv('fastingBloodSugar'),
    systolicBp: extractValAndProv('systolicBp'),
    diastolicBp: extractValAndProv('diastolicBp'),
    totalCholesterol: extractValAndProv('totalCholesterol'),
    hdl: extractValAndProv('hdl'),
    ldl: extractValAndProv('ldl'),
    triglycerides: extractValAndProv('triglycerides'),
    creatinine: extractValAndProv('creatinine'),
    egfr: extractValAndProv('egfr'),
    uacr: extractValAndProv('uacr'),
    conditions,
    medications: (Array.isArray(medications) ? medications : []).map((m) => m.name),
    provenance
  };
};

const computePredictionComparison = (previousReport, nextAssessments = []) => {
  if (!previousReport || !Array.isArray(previousReport.assessments)) {
    return [];
  }
  const prevById = new Map(
    previousReport.assessments.map((a) => [a.categoryId, a])
  );
  const comparisons = [];
  for (const next of nextAssessments) {
    const prev = prevById.get(next.categoryId);
    if (!prev) continue;
    const prevY5 = prev.annualPredictions?.[4]?.cumulativeRiskPct ?? null;
    const nextY5 = next.annualPredictions?.[4]?.cumulativeRiskPct ?? null;
    if (
      prev.eligibilityStatus !== next.eligibilityStatus ||
      prev.modelVersion !== next.modelVersion ||
      (prevY5 !== null && nextY5 !== null && Math.abs(nextY5 - prevY5) >= 0.1)
    ) {
      let reason = 'Updated clinical observations or eligibility.';
      if (prev.modelVersion !== next.modelVersion) {
        reason = `Model updated from ${prev.modelVersion} to ${next.modelVersion}.`;
      } else if (prev.eligibilityStatus !== next.eligibilityStatus) {
        reason = `Eligibility changed from ${prev.eligibilityStatus} to ${next.eligibilityStatus} based on newly verified data.`;
      } else if (prevY5 !== null && nextY5 !== null) {
        const diff = Math.round((nextY5 - prevY5) * 10) / 10;
        reason = `Year-5 cumulative estimate shifted by ${diff > 0 ? `+${diff}` : diff}% reflecting updated inputs (a changed estimate may reflect new measurements rather than disease progression).`;
      }
      comparisons.push({
        categoryId: next.categoryId,
        diseaseName: next.diseaseName || next.diseaseOutcome,
        previousYear5Pct: prevY5,
        currentYear5Pct: nextY5,
        previousStatus: prev.eligibilityStatus,
        currentStatus: next.eligibilityStatus,
        reason
      });
    }
  }
  return comparisons;
};

// @desc    Upload one or multiple medical documents, extract structured observations/medications, update timeline & roadmap
// @route   POST /api/documents/upload
// @access  Private (requires active patientProfileId)
const uploadDocuments = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
    const patientProfile = req.patientProfile;

    if (!accountOwnerId || !patientProfile?._id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    if (uploadedFiles.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please select or drop at least one medical document to upload'
      });
    }

    const userHospital = typeof req.body?.hospitalOrLabName === 'string' ? req.body.hospitalOrLabName.trim() : '';
    const userDocDate = typeof req.body?.documentDate === 'string' && req.body.documentDate.trim()
      ? new Date(req.body.documentDate.trim())
      : null;
    const validUserDate = userDocDate && !Number.isNaN(userDocDate.getTime()) ? userDocDate : null;

    const resolvedAge = resolvePatientAge(patientProfile, null);
    const patientContext = {
      age: resolvedAge,
      gender: patientProfile.gender || 'other',
      allergies: patientProfile.allergies || [],
      chronicConditions: patientProfile.chronicConditions || []
    };

    const existingDocs = await MedicalDocument.find({
      accountOwnerId,
      patientProfileId: patientProfile._id
    });
    const existingByChecksum = new Map(
      (Array.isArray(existingDocs) ? existingDocs : []).map((d) => [d.checksumSha256, d])
    );

    const existingObservations = await Observation.find({
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    const existingMeds = await MedicationRecord.find({
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    const results = [];

    for (const file of uploadedFiles) {
      const checksumSha256 = crypto.createHash('sha256').update(file.buffer || '').digest('hex');
      const duplicateDoc = existingByChecksum.get(checksumSha256);

      if (duplicateDoc) {
        results.push({
          fileName: file.originalname,
          duplicate: true,
          duplicateOfDocumentId: duplicateDoc._id,
          message: `Duplicate file detected (matches '${duplicateDoc.originalFileName}' uploaded earlier).`
        });
        continue;
      }

      const packetResult = await mlServiceClient.extractDocumentPacket({ file, patientContext });
      const subdocuments = Array.isArray(packetResult?.documents) && packetResult.documents.length > 0
        ? packetResult.documents
        : [packetResult];

      // Enrich only unset PatientProfile fields from extracted patientIdentity (never overwrite verified fields)
      const identity = packetResult?.patientIdentity || {};
      let profileDirty = false;
      if ((patientProfile.age === undefined || patientProfile.age === null) && typeof identity.age === 'number') {
        patientProfile.age = identity.age;
        profileDirty = true;
      }
      if ((!patientProfile.gender || patientProfile.gender === 'other') && (identity.gender === 'male' || identity.gender === 'female')) {
        patientProfile.gender = identity.gender;
        profileDirty = true;
      }
      if ((patientProfile.heightCm === undefined || patientProfile.heightCm === null) && typeof identity.heightCm === 'number') {
        patientProfile.heightCm = identity.heightCm;
        profileDirty = true;
      }
      if ((patientProfile.weightKg === undefined || patientProfile.weightKg === null) && typeof identity.weightKg === 'number') {
        patientProfile.weightKg = identity.weightKg;
        profileDirty = true;
      }
      if ((!patientProfile.smokingStatus || patientProfile.smokingStatus === 'unknown') && typeof identity.smoking === 'boolean') {
        patientProfile.smokingStatus = identity.smoking ? 'current' : 'never';
        profileDirty = true;
      }
      if (identity.familyHistory === true && (!patientProfile.familyHistory || patientProfile.familyHistory.diabetes === null)) {
        patientProfile.familyHistory = {
          ...(patientProfile.familyHistory || {}),
          diabetes: true
        };
        profileDirty = true;
      }
      if (Array.isArray(identity.knownConditions) && identity.knownConditions.length > 0) {
        const existingConds = Array.isArray(patientProfile.chronicConditions) ? patientProfile.chronicConditions : [];
        const mergedConds = [...existingConds];
        for (const c of identity.knownConditions) {
          if (!mergedConds.includes(c) && mergedConds.length < 30) {
            mergedConds.push(c);
            profileDirty = true;
          }
        }
        patientProfile.chronicConditions = mergedConds;
      }
      if (profileDirty && typeof patientProfile.save === 'function') {
        await patientProfile.save();
      }

      const storagePath = persistUploadedFileToDisk(
        accountOwnerId,
        patientProfile._id,
        file.originalname,
        file.buffer
      );

      for (const extracted of subdocuments) {
        const subChecksum = extracted.checksumSha256 || checksumSha256;
        const subDuplicate = existingByChecksum.get(subChecksum);
        if (subDuplicate) {
          results.push({
            fileName: extracted.fileName || file.originalname,
            duplicate: true,
            duplicateOfDocumentId: subDuplicate._id,
            message: `Duplicate document detected (matches '${subDuplicate.originalFileName}' uploaded earlier).`
          });
          continue;
        }

        const extractedDateObj = extracted.documentDate ? new Date(extracted.documentDate) : null;
        const validExtractedDate =
          extractedDateObj && !Number.isNaN(extractedDateObj.getTime()) ? extractedDateObj : null;

        const finalDocDate = validUserDate || validExtractedDate || null;
        const docDateSource = validUserDate
          ? 'user_provided'
          : validExtractedDate
            ? 'extracted'
            : 'unknown';

        const savedDoc = await MedicalDocument.create({
          accountOwnerId,
          patientProfileId: patientProfile._id,
          category: req.body?.category || extracted.documentCategory || 'lab_report',
          originalFileName: extracted.fileName || file.originalname,
          mimeType: file.mimetype || extracted.mimeType || 'application/octet-stream',
          sizeBytes: file.size || file.buffer?.length || 0,
          checksumSha256: subChecksum,
          hospitalOrLabName: userHospital || extracted.hospitalOrLabName || '',
          prescribingDoctor: extracted.prescribingDoctor || '',
          documentDate: finalDocDate,
          documentDateSource: docDateSource,
          uploadDate: new Date(),
          extractionStatus:
            extracted.verificationStatus === 'requires_manual_verification'
              ? 'manual_verification_required'
              : 'analysis_complete',
          verificationStatus:
            extracted.verificationStatus === 'requires_manual_verification'
              ? 'requires_manual_verification'
              : 'unverified',
          extractionSource: extracted.extractionSource || 'deterministic-parser',
          storagePath,
          packetGroupId: packetResult?.isMultiDocumentPacket ? checksumSha256 : '',
          pageRange: extracted.pageRange || '',
          sourcePageStart: extracted.sourcePageStart ?? null,
          sourcePageEnd: extracted.sourcePageEnd ?? null,
          extractedSummary: extracted.summary || '',
          detectedConditions: extracted.detectedConditions || [],
          rawTextPreview: extracted.rawTextPreview || ''
        });

        existingByChecksum.set(subChecksum, savedDoc);

        const observedAt = finalDocDate || savedDoc.uploadDate;
        const observedDateEstimated = !finalDocDate;

        const createdObservations = [];
        for (const obs of Array.isArray(extracted.observations) ? extracted.observations : []) {
          const dayStr = new Date(observedAt).toISOString().slice(0, 10);
          const conflicting = (Array.isArray(existingObservations) ? existingObservations : []).find(
            (prev) =>
              prev.parameterKey === obs.parameterKey &&
              new Date(prev.observedAt).toISOString().slice(0, 10) === dayStr &&
              Math.abs(Number(prev.normalizedValue) - Number(obs.normalizedValue)) > 0.01
          );

          const obsDoc = await Observation.create({
            accountOwnerId,
            patientProfileId: patientProfile._id,
            documentId: savedDoc._id,
            parameterKey: obs.parameterKey,
            parameterName: obs.parameterName,
            category: obs.category || 'general',
            value: obs.value,
            unit: obs.unit,
            normalizedValue: obs.normalizedValue,
            normalizedUnit: obs.normalizedUnit,
            referenceRangeText: obs.referenceRangeText || '',
            referenceMin: obs.referenceMin ?? null,
            referenceMax: obs.referenceMax ?? null,
            status: obs.status || 'Requires manual verification',
            observedAt,
            observedDateEstimated,
            sourceType: 'uploaded_report',
            sourcePage: obs.sourcePage ?? extracted.sourcePageStart ?? null,
            hospitalOrLabName: savedDoc.hospitalOrLabName,
            confidence: obs.confidence ?? 0.9,
            hasConflict: Boolean(conflicting),
            conflictNote: conflicting
              ? `Differs from ${conflicting.value} ${conflicting.unit} (${conflicting.hospitalOrLabName || 'earlier report'}) on ${dayStr}`
              : ''
          });
          existingObservations.push(obsDoc);
          createdObservations.push(obsDoc);
        }

        const createdMedications = [];
        for (const med of Array.isArray(extracted.medications) ? extracted.medications : []) {
          const priorSameMed = (Array.isArray(existingMeds) ? existingMeds : [])
            .filter((m) => m.name.toLowerCase() === med.name.toLowerCase())
            .sort((a, b) => new Date(b.prescribedDate) - new Date(a.prescribedDate))[0];

          let changeType = 'new';
          let status = 'active';
          let reconciliationNote = '';
          if (priorSameMed) {
            const strengthChanged = priorSameMed.strength && med.strength && priorSameMed.strength.toLowerCase() !== med.strength.toLowerCase();
            const dosageChanged = priorSameMed.dosage && med.dosage && priorSameMed.dosage !== med.dosage;
            if (strengthChanged || dosageChanged) {
              changeType = 'dosage_changed';
              status = 'needs_clarification';
              const prevDesc = priorSameMed.strength || priorSameMed.dosage;
              const nextDesc = med.strength || med.dosage;
              reconciliationNote = `Regimen changed from ${prevDesc} to ${nextDesc}; confirm active regimen with clinician.`;
            } else {
              changeType = 'continued';
            }
          }

          const missingDetails = [];
          if (!med.dosage && !med.strength) missingDetails.push('dosage');
          if (!med.frequency) missingDetails.push('frequency');
          if (missingDetails.length > 0 && status === 'active') {
            status = 'needs_clarification';
          }

          const medDoc = await MedicationRecord.create({
            accountOwnerId,
            patientProfileId: patientProfile._id,
            documentId: savedDoc._id,
            name: med.name,
            genericName: med.genericName || '',
            strength: med.strength || '',
            dosage: med.dosage || '',
            route: med.route || 'Oral',
            frequency: med.frequency || '',
            duration: med.duration || '',
            prescribedDate: observedAt,
            prescribingDoctor: savedDoc.prescribingDoctor,
            hospitalOrLabName: savedDoc.hospitalOrLabName,
            associatedCondition: (extracted.detectedConditions || [])[0] || '',
            instructions: med.instructions || '',
            status,
            changeType,
            missingDetails,
            reconciliationNote
          });
          existingMeds.push(medDoc);
          createdMedications.push(medDoc);
        }

        results.push({
          fileName: extracted.fileName || file.originalname,
          duplicate: false,
          document: savedDoc,
          observationsCount: createdObservations.length,
          medicationsCount: createdMedications.length
        });
      }
    }

    // Re-evaluate 5-year annual risk and dynamic roadmap after ingesting documents
    const previousFiveYear = await FiveYearRiskReport.findOne({
      accountOwnerId,
      patientProfileId: patientProfile._id
    }).sort({ evaluatedAt: -1 });
    const fiveYearState = await buildPatientFiveYearState({ accountOwnerId, patientProfile });
    const fiveYearEval = await mlServiceClient.evaluateFiveYearRisk(fiveYearState);
    const comparisonWithPrevious = computePredictionComparison(
      previousFiveYear,
      fiveYearEval.assessments || []
    );
    const savedFiveYear = await FiveYearRiskReport.create({
      accountOwnerId,
      patientProfileId: patientProfile._id,
      evaluatedAt: new Date(),
      predictionHorizon: fiveYearEval.predictionHorizon || 'Year 1 – Year 5 (Annual Cumulative Risk)',
      disclaimer: fiveYearEval.disclaimer || '',
      aiExplanation: fiveYearEval.aiExplanation || null,
      assessments: fiveYearEval.assessments || [],
      comparisonWithPrevious
    });

    const roadmap = await rebuildPatientRoadmap({
      accountOwnerId,
      patientProfile,
      trigger: `Uploaded ${results.filter((r) => !r.duplicate).length} clinical document(s)`,
      fiveYearReport: savedFiveYear
    });

    return res.status(201).json({
      success: true,
      message: 'Documents processed and longitudinal record updated',
      data: {
        results,
        roadmapVersion: roadmap?.version || 1,
        fiveYearReport: savedFiveYear
      }
    });
  } catch (error) {
    if (error?.statusCode >= 400 && error.statusCode < 500) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
    }
    console.error('[Document Upload Error]', error?.name || 'Error', error?.message || '');
    return res.status(500).json({
      success: false,
      message: 'An error occurred while processing the uploaded clinical documents'
    });
  }
};

// @desc    Get all uploaded documents for active patient
// @route   GET /api/documents?patientProfileId=<id>
const getDocuments = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const docs = await MedicalDocument.find({
      accountOwnerId,
      patientProfileId: patientProfile._id
    }).sort({ documentDate: -1, uploadDate: -1 });

    return res.status(200).json({
      success: true,
      data: { documents: Array.isArray(docs) ? docs : [] }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve medical documents' });
  }
};

// @desc    Download an authorized patient medical document
// @route   GET /api/documents/:id/download?patientProfileId=<id>
const downloadDocument = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const doc = await MedicalDocument.findOne({
      _id: req.params.id,
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    if (!doc || !doc.storagePath) {
      return res.status(404).json({ success: false, message: 'Document file not found' });
    }

    const resolvedPath = path.resolve(UPLOADS_ROOT, doc.storagePath);
    if (!resolvedPath.startsWith(UPLOADS_ROOT) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ success: false, message: 'Stored document file not found' });
    }

    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(doc.originalFileName)}"`);
    return fs.createReadStream(resolvedPath).pipe(res);
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to download document' });
  }
};

// @desc    Get unified chronological timeline, parameter trends (previous vs latest + conflicts), and medications
// @route   GET /api/documents/timeline?patientProfileId=<id>
const getUnifiedTimeline = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const [docs, observations, medications] = await Promise.all([
      MedicalDocument.find({ accountOwnerId, patientProfileId: patientProfile._id }),
      Observation.find({ accountOwnerId, patientProfileId: patientProfile._id }),
      MedicationRecord.find({ accountOwnerId, patientProfileId: patientProfile._id })
    ]);

    const docList = (Array.isArray(docs) ? [...docs] : []).sort(
      (a, b) =>
        new Date(b.documentDate || b.uploadDate).getTime() -
        new Date(a.documentDate || a.uploadDate).getTime()
    );
    const obsList = (Array.isArray(observations) ? [...observations] : []).sort(
      (a, b) => new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime()
    );
    const medList = (Array.isArray(medications) ? [...medications] : []).sort(
      (a, b) => new Date(b.prescribedDate).getTime() - new Date(a.prescribedDate).getTime()
    );

    const docById = new Map(docList.map((d) => [String(d._id), d]));

    // Build parameter trends
    const groupedParams = new Map();
    for (const obs of obsList) {
      if (!groupedParams.has(obs.parameterKey)) {
        groupedParams.set(obs.parameterKey, []);
      }
      groupedParams.get(obs.parameterKey).push(obs);
    }

    const parameterTrends = [];
    for (const [parameterKey, entries] of groupedParams.entries()) {
      const sortedAsc = [...entries].sort(
        (a, b) => new Date(a.observedAt).getTime() - new Date(b.observedAt).getTime()
      );
      const latest = sortedAsc[sortedAsc.length - 1];
      const previous = sortedAsc.length > 1 ? sortedAsc[sortedAsc.length - 2] : null;
      const delta = previous
        ? Math.round((Number(latest.normalizedValue) - Number(previous.normalizedValue)) * 100) / 100
        : null;
      const trendDirection =
        delta === null ? 'single_reading' : Math.abs(delta) < 0.01 ? 'stable' : delta > 0 ? 'increasing' : 'decreasing';

      parameterTrends.push({
        parameterKey,
        parameterName: latest.parameterName,
        category: latest.category,
        unit: latest.normalizedUnit,
        referenceRangeText: latest.referenceRangeText,
        latestValue: latest.normalizedValue,
        latestDate: latest.observedAt,
        latestStatus: latest.status,
        previousValue: previous ? previous.normalizedValue : null,
        previousDate: previous ? previous.observedAt : null,
        delta,
        trendDirection,
        hasConflicts: entries.some((e) => e.hasConflict),
        history: sortedAsc.map((e) => {
          const srcDoc = docById.get(String(e.documentId));
          return {
            _id: e._id,
            value: e.value,
            unit: e.unit,
            normalizedValue: e.normalizedValue,
            normalizedUnit: e.normalizedUnit,
            status: e.status,
            observedAt: e.observedAt,
            hospitalOrLabName: e.hospitalOrLabName || srcDoc?.hospitalOrLabName || '',
            sourceFileName: srcDoc?.originalFileName || '',
            verifiedByUser: Boolean(e.verifiedByUser),
            hasConflict: Boolean(e.hasConflict),
            conflictNote: e.conflictNote || ''
          };
        })
      });
    }

    // Unified chronological events
    const timelineEvents = [
      ...docList.map((d) => ({
        eventType: 'document',
        eventId: d._id,
        date: d.documentDate || d.uploadDate,
        dateEstimated: !d.documentDate,
        title: d.originalFileName,
        subtitle: d.hospitalOrLabName || d.category,
        summary: d.extractedSummary,
        category: d.category,
        verificationStatus: d.verificationStatus
      })),
      ...medList.map((m) => ({
        eventType: 'medication',
        eventId: m._id,
        date: m.prescribedDate,
        dateEstimated: false,
        title: `${m.name}${m.dosage ? ` (${m.dosage})` : ''}`,
        subtitle: `${m.changeType.replace('_', ' ')} · ${m.prescribingDoctor || m.hospitalOrLabName || 'Prescription'}`,
        summary: m.reconciliationNote || m.instructions,
        status: m.status
      }))
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return res.status(200).json({
      success: true,
      data: {
        patientProfileId: patientProfile._id,
        documents: docList,
        parameterTrends,
        medications: medList,
        timelineEvents
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to build longitudinal health timeline' });
  }
};

// @desc    Verify or correct an extracted observation value/status
// @route   PATCH /api/documents/observations/:obsId/verify?patientProfileId=<id>
const verifyObservation = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const obs = await Observation.findOne({
      _id: req.params.obsId,
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    if (!obs) {
      return res.status(404).json({ success: false, message: 'Observation not found' });
    }

    if (req.body?.value !== undefined && Number.isFinite(Number(req.body.value))) {
      obs.value = Number(req.body.value);
      obs.normalizedValue = Number(req.body.value);
    }
    obs.verifiedByUser = true;
    await obs.save();

    await rebuildPatientRoadmap({
      accountOwnerId,
      patientProfile,
      trigger: `Verified observation ${obs.parameterName}`
    });

    return res.status(200).json({
      success: true,
      message: 'Observation verified',
      data: { observation: obs }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to verify observation' });
  }
};

// @desc    Get or evaluate 5-year disease progression outlook for active patient
// @route   GET /api/documents/five-year-risk?patientProfileId=<id>
const getFiveYearRisk = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const latest = await FiveYearRiskReport.findOne({
      accountOwnerId,
      patientProfileId: patientProfile._id
    }).sort({ evaluatedAt: -1 });

    return res.status(200).json({
      success: true,
      data: { report: latest || null }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve 5-year risk outlook' });
  }
};

// @desc    Evaluate & save 5-year disease progression outlook from verified longitudinal data
// @route   POST /api/documents/five-year-risk/evaluate
const evaluateFiveYearRiskForPatient = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const previousFiveYear = await FiveYearRiskReport.findOne({
      accountOwnerId,
      patientProfileId: patientProfile._id
    }).sort({ evaluatedAt: -1 });

    const state = await buildPatientFiveYearState({ accountOwnerId, patientProfile });
    const inputSignatureHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ ...state, modelVersion: '2.0.0' }))
      .digest('hex');

    if (previousFiveYear && previousFiveYear.inputSignatureHash === inputSignatureHash) {
      return res.status(200).json({
        success: true,
        deduplicated: true,
        message: 'No new clinical inputs since last evaluation; returning existing 5-year progression report.',
        data: { report: previousFiveYear }
      });
    }

    const evaluated = await mlServiceClient.evaluateFiveYearRisk(state);
    const comparisonWithPrevious = computePredictionComparison(
      previousFiveYear,
      evaluated.assessments || []
    );

    const saved = await FiveYearRiskReport.create({
      accountOwnerId,
      patientProfileId: patientProfile._id,
      evaluatedAt: new Date(),
      predictionHorizon: evaluated.predictionHorizon || 'Year 1 – Year 5 (Annual Cumulative Risk)',
      disclaimer: evaluated.disclaimer || '',
      aiExplanation: evaluated.aiExplanation || null,
      assessments: evaluated.assessments || [],
      comparisonWithPrevious,
      inputSignatureHash
    });

    await rebuildPatientRoadmap({
      accountOwnerId,
      patientProfile,
      trigger: 'Five-year disease progression evaluation',
      fiveYearReport: saved
    });

    return res.status(201).json({
      success: true,
      message: 'Five-year disease progression assessment updated',
      data: { report: saved }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to evaluate 5-year disease progression' });
  }
};

// @desc    Get dynamic personalized health roadmap for active patient
// @route   GET /api/documents/roadmap?patientProfileId=<id>
const getPatientRoadmap = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    let roadmap = await HealthRoadmap.findOne({
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    if (!roadmap) {
      roadmap = await rebuildPatientRoadmap({
        accountOwnerId,
        patientProfile,
        trigger: 'Initial personalized roadmap generation'
      });
    }

    return res.status(200).json({
      success: true,
      data: { roadmap }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve health roadmap' });
  }
};

// @desc    Update a roadmap task status or patient notes (enforces clinician approval guard)
// @route   PATCH /api/documents/roadmap/tasks/:taskId
const updateRoadmapTask = async (req, res) => {
  try {
    const accountOwnerId = req.accountOwnerId || req.user?._id;
    const patientProfile = req.patientProfile;

    const roadmap = await HealthRoadmap.findOne({
      accountOwnerId,
      patientProfileId: patientProfile._id
    });

    if (!roadmap) {
      return res.status(404).json({ success: false, message: 'Health roadmap not found' });
    }

    const task = (roadmap.tasks || []).find((t) => t.taskId === req.params.taskId);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Roadmap task not found' });
    }

    const nextStatus = req.body?.completionStatus;
    const clinicianApproved = req.body?.clinicianApproved === true;

    if (
      nextStatus === 'completed' &&
      task.requiresClinicianVerification &&
      task.approvalStatus !== 'approved' &&
      !clinicianApproved
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Clinical investigations and medication reviews require clinician approval before marking completed.'
      });
    }

    if (clinicianApproved) {
      task.approvalStatus = 'approved';
    }
    if (nextStatus) {
      task.completionStatus = nextStatus;
      if (nextStatus === 'completed') {
        task.completedAt = new Date();
      }
    }
    if (typeof req.body?.patientNotes === 'string') {
      task.patientNotes = req.body.patientNotes.trim().slice(0, 400);
    }
    task.lastUpdatedDate = new Date();

    await roadmap.save();

    return res.status(200).json({
      success: true,
      message: 'Roadmap task updated',
      data: { roadmap }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to update roadmap task' });
  }
};

module.exports = {
  uploadDocuments,
  getDocuments,
  downloadDocument,
  getUnifiedTimeline,
  verifyObservation,
  getFiveYearRisk,
  evaluateFiveYearRiskForPatient,
  getPatientRoadmap,
  updateRoadmapTask
};
