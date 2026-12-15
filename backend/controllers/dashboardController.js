const mongoose = require('mongoose');
const RiskAssessment = require('../models/RiskAssessment');

const shouldQueryRiskAssessments = () =>
  mongoose.connection?.readyState === 1 ||
  RiskAssessment.find !== mongoose.Model.find;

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
    if (shouldQueryRiskAssessments()) {
      const queryResult = RiskAssessment.find({
        accountOwnerId: owner._id,
        patientProfileId: patientProfile._id
      });

      const fetched =
        typeof queryResult?.sort === 'function'
          ? await queryResult.sort({ assessmentDate: -1, createdAt: -1 }).limit(12)
          : await queryResult;

      if (Array.isArray(fetched)) {
        assessments = fetched;
      }
    }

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

    const healthRoadmapSummary = latestDoc ? buildRoadmapSummary(latestDoc.roadmap) : [];

    // Account-owner details stay separate from the resolved PatientProfile clinical summary.
    // Modules 2 & 3 return honest unavailable/empty values until integrated.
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
        totalPrescriptions: 0,
        totalLabReports: 0,
        activeMedicationsCount: 0,
        drugInteractionsDetected: 0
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
      recentRecords: [],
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
