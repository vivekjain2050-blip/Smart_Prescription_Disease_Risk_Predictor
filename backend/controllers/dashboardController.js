const mongoose = require('mongoose');
const RiskAssessment = require('../models/RiskAssessment');
const MedicalDocument = require('../models/MedicalDocument');
const MedicationRecord = require('../models/MedicationRecord');
const HealthRoadmap = require('../models/HealthRoadmap');
const Observation = require('../models/Observation');

const shouldQueryModel = (Model) =>
  mongoose.connection?.readyState === 1 || Model.find !== mongoose.Model.find;

const formatTrendLabel = (dateVal, index) => {
  const parsed = dateVal ? new Date(dateVal) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) {
    return `#${index + 1}`;
  }
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

const buildRoadmapSummary = (roadmap) => {
  if (!roadmap || typeof roadmap !== 'object') {
    return [];
  }

  const items = [];
  if (typeof roadmap.threeMonth === 'string' && roadmap.threeMonth.trim()) {
    items.push({
      interval: '3 Months',
      task: roadmap.threeMonth.trim(),
      status: 'Upcoming'
    });
  }
  if (typeof roadmap.sixMonth === 'string' && roadmap.sixMonth.trim()) {
    items.push({
      interval: '6 Months',
      task: roadmap.sixMonth.trim(),
      status: 'Scheduled'
    });
  }
  if (typeof roadmap.oneYear === 'string' && roadmap.oneYear.trim()) {
    items.push({
      interval: '1 Year',
      task: roadmap.oneYear.trim(),
      status: 'Annual Review'
    });
  }
  return items;
};

// @desc    Get dashboard summary metrics for resolved patient profile
// @route   GET /api/dashboard/summary
// @access  Private
const getDashboardSummary = async (req, res) => {
  try {
    const owner = req.user;
    const patientProfile = req.patientProfile;

    if (!owner?._id) {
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

    let assessments = [];
    if (shouldQueryModel(RiskAssessment)) {
      const queryResult = RiskAssessment.find({
        accountOwnerId: owner._id,
        patientProfileId: patientProfile._id
      });
      const fetched =
        typeof queryResult?.sort === 'function'
          ? await queryResult.sort({ assessmentDate: -1, createdAt: -1 }).limit(12)
          : await queryResult;
      if (Array.isArray(fetched)) assessments = fetched;
    }

    let documents = [];
    if (shouldQueryModel(MedicalDocument)) {
      const docQuery = MedicalDocument.find({
        accountOwnerId: owner._id,
        patientProfileId: patientProfile._id
      });
      const fetchedDocs =
        typeof docQuery?.sort === 'function'
          ? await docQuery.sort({ documentDate: -1, uploadDate: -1 }).limit(20)
          : await docQuery;
      if (Array.isArray(fetchedDocs)) documents = fetchedDocs;
    }

    let medications = [];
    if (shouldQueryModel(MedicationRecord)) {
      const medQuery = MedicationRecord.find({
        accountOwnerId: owner._id,
        patientProfileId: patientProfile._id
      });
      const fetchedMeds = await medQuery;
      if (Array.isArray(fetchedMeds)) medications = fetchedMeds;
    }

    let observations = [];
    if (shouldQueryModel(Observation)) {
      const obsQuery = Observation.find({
        accountOwnerId: owner._id,
        patientProfileId: patientProfile._id
      });
      const fetchedObs = await obsQuery;
      if (Array.isArray(fetchedObs)) observations = fetchedObs;
    }

    let dynamicRoadmap = null;
    if (
      mongoose.connection?.readyState === 1 ||
      HealthRoadmap.findOne !== mongoose.Model.findOne
    ) {
      dynamicRoadmap = await HealthRoadmap.findOne({
        accountOwnerId: owner._id,
        patientProfileId: patientProfile._id
      });
    }

    const totalPrescriptions = documents.filter((d) => d.category === 'prescription').length;
    const totalLabReports = documents.filter((d) => d.category !== 'prescription').length;
    const activeMedicationsCount = medications.filter((m) => m.status === 'active').length;
    const abnormalFindingsCount = observations.filter(
      (o) =>
        o.status === 'Above reference range' ||
        o.status === 'Below reference range' ||
        o.status === 'Critical result requiring urgent review'
    ).length;

    const recentRecords = documents.slice(0, 5).map((d) => ({
      _id: d._id,
      title: d.originalFileName,
      recordType: d.category,
      recordDate: d.documentDate || d.uploadDate,
      hospitalOrLabName: d.hospitalOrLabName || ''
    }));

    const latestDoc = assessments[0] || null;
    const latestAssessment = latestDoc
      ? {
          _id: latestDoc._id,
          predictedDisease: latestDoc.predictedDisease,
          riskScore: latestDoc.riskScore,
          riskCategory: latestDoc.riskCategory,
          assessmentDate: latestDoc.assessmentDate || latestDoc.createdAt || null,
          suggestedLabTests: Array.isArray(latestDoc.suggestedLabTests)
            ? latestDoc.suggestedLabTests
            : []
        }
      : null;

    const riskTrend = [...assessments]
      .reverse()
      .map((item, idx) => ({
        month: formatTrendLabel(item.assessmentDate || item.createdAt, idx),
        riskScore: item.riskScore,
        riskCategory: item.riskCategory,
        predictedDisease: item.predictedDisease
      }));

    let healthRoadmapSummary = [];
    if (dynamicRoadmap && Array.isArray(dynamicRoadmap.tasks) && dynamicRoadmap.tasks.length > 0) {
      healthRoadmapSummary = dynamicRoadmap.tasks.slice(0, 4).map((t) => ({
        interval: t.monitoringInterval,
        task: t.taskName,
        status: t.completionStatus.replace(/_/g, ' ')
      }));
    } else if (latestDoc) {
      healthRoadmapSummary = buildRoadmapSummary(latestDoc.roadmap);
    }

    const summaryData = {
      user: {
        id: owner._id,
        name: owner.name,
        email: owner.email
      },
      patient: {
        _id: patientProfile._id,
        name: patientProfile.name,
        relationship: patientProfile.relationship,
        age: patientProfile.age ?? null,
        dateOfBirth: patientProfile.dateOfBirth || null,
        gender: patientProfile.gender || null,
        bloodGroup: patientProfile.bloodGroup || null,
        allergies: Array.isArray(patientProfile.allergies) ? patientProfile.allergies : [],
        chronicConditions: Array.isArray(patientProfile.chronicConditions)
          ? patientProfile.chronicConditions
          : []
      },
      stats: {
        totalPrescriptions,
        totalLabReports,
        activeMedicationsCount,
        drugInteractionsDetected: abnormalFindingsCount
      },
      latestAssessment,
      assessmentStatus: latestAssessment
        ? {
            available: true,
            message: `Latest assessment: ${latestAssessment.predictedDisease} (${latestAssessment.riskCategory} Risk)`
          }
        : {
            available: false,
            message: 'No disease risk assessment has been generated yet.'
          },
      riskTrend,
      recentRecords,
      healthRoadmapSummary,
      roadmapStatus:
        healthRoadmapSummary.length > 0
          ? {
              available: true,
              message: 'Personalized preventive monitoring roadmap is active.'
            }
          : {
              available: false,
              message: 'No personalized health roadmap has been generated yet.'
            }
    };

    res.status(200).json({
      success: true,
      data: summaryData
    });
  } catch (error) {
    const errorName = error?.name || 'DashboardError';
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
    console.error(`[Dashboard Error] Summary retrieval failure: ${errorName}${errorCode}`);
    res.status(500).json({
      success: false,
      message: 'Server error retrieving dashboard summary'
    });
  }
};

module.exports = {
  getDashboardSummary
};
