const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const PatientProfile = require('../models/PatientProfile');
const FiveYearRiskReport = require('../models/FiveYearRiskReport');
const Observation = require('../models/Observation');
const MedicalDocument = require('../models/MedicalDocument');
const MedicationRecord = require('../models/MedicationRecord');
const HealthRoadmap = require('../models/HealthRoadmap');
const RiskAssessment = require('../models/RiskAssessment');
const documentController = require('../controllers/documentController');
const riskAssessmentController = require('../controllers/riskAssessmentController');
const mlServiceClient = require('../services/mlServiceClient');

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
};

test('PatientProfile supports heightCm, weightKg, smokingStatus, and familyHistory', () => {
  const profile = new PatientProfile({
    accountOwnerId: new mongoose.Types.ObjectId(),
    name: 'Ravi Kumar',
    relationship: 'self',
    age: 52,
    gender: 'male',
    heightCm: 172,
    weightKg: 79,
    smokingStatus: 'never',
    familyHistory: { diabetes: true }
  });
  const err = profile.validateSync();
  assert.equal(err, undefined);
  assert.equal(profile.heightCm, 172);
  assert.equal(profile.weightKg, 79);
  assert.equal(profile.smokingStatus, 'never');
  assert.equal(profile.familyHistory.diabetes, true);
});

test('evaluateFiveYearRiskForPatient deduplicates identical clinical inputs via inputSignatureHash', async () => {
  const origObsFind = Observation.find;
  const origDocFind = MedicalDocument.find;
  const origMedFind = MedicationRecord.find;
  const origReportFindOne = FiveYearRiskReport.findOne;
  const origReportCreate = FiveYearRiskReport.create;
  const origRoadmapFindOne = HealthRoadmap.findOne;
  const origRoadmapCreate = HealthRoadmap.create;
  const origEval = mlServiceClient.evaluateFiveYearRisk;

  try {
    const ownerId = new mongoose.Types.ObjectId();
    const patientProfile = {
      _id: new mongoose.Types.ObjectId(),
      name: 'Ravi Kumar',
      age: 52,
      gender: 'male',
      heightCm: 172,
      weightKg: 79,
      smokingStatus: 'never',
      chronicConditions: ['Type 2 Diabetes']
    };

    Observation.find = async () => [];
    MedicalDocument.find = async () => [];
    MedicationRecord.find = async () => [];
    HealthRoadmap.findOne = async () => ({
      patientProfileId: patientProfile._id,
      tasks: [],
      save: async function () {
        return this;
      }
    });
    HealthRoadmap.create = async (doc) => doc;
    mlServiceClient.evaluateFiveYearRisk = async () => ({
      predictionHorizon: 'Year 1 – Year 5',
      disclaimer: 'Clinical test',
      assessments: []
    });

    let storedReport = null;
    FiveYearRiskReport.findOne = () => ({
      sort: async () => storedReport
    });
    FiveYearRiskReport.create = async (doc) => {
      storedReport = { _id: new mongoose.Types.ObjectId(), ...doc };
      return storedReport;
    };

    const req = { accountOwnerId: ownerId, patientProfile, body: {} };
    const res1 = makeRes();
    await documentController.evaluateFiveYearRiskForPatient(req, res1);
    assert.equal(res1.statusCode, 201);
    assert.ok(storedReport.inputSignatureHash);

    const res2 = makeRes();
    await documentController.evaluateFiveYearRiskForPatient(req, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.body.deduplicated, true);
  } finally {
    Observation.find = origObsFind;
    MedicalDocument.find = origDocFind;
    MedicationRecord.find = origMedFind;
    FiveYearRiskReport.findOne = origReportFindOne;
    FiveYearRiskReport.create = origReportCreate;
    HealthRoadmap.findOne = origRoadmapFindOne;
    HealthRoadmap.create = origRoadmapCreate;
    mlServiceClient.evaluateFiveYearRisk = origEval;
  }
});

test('createRiskAssessment deduplicates repeated identical manual submissions', async () => {
  const origFindOne = RiskAssessment.findOne;
  const origCreate = RiskAssessment.create;
  const origPredict = mlServiceClient.predictDiseaseRisk;

  try {
    const ownerId = new mongoose.Types.ObjectId();
    const patientProfile = {
      _id: new mongoose.Types.ObjectId(),
      name: 'Test Patient',
      age: 45,
      gender: 'female',
      allergies: [],
      chronicConditions: []
    };

    mlServiceClient.predictDiseaseRisk = async () => ({
      disease: 'Structured Clinical Assessment',
      riskScore: null,
      riskCategory: 'Structured Assessment',
      predictionSource: 'clinical-assessment-engine',
      suggestedLabTests: ['HbA1c'],
      roadmap: { threeMonth: 'Checkup', sixMonth: 'Review', oneYear: 'Screen' }
    });

    let saved = null;
    RiskAssessment.findOne = async () => saved;
    RiskAssessment.create = async (doc) => {
      saved = { _id: new mongoose.Types.ObjectId(), ...doc };
      return saved;
    };

    const req = {
      accountOwnerId: ownerId,
      patientProfile,
      sanitizedRiskAssessment: {
        inputMetrics: {
          bmi: 24.1,
          systolicBp: 122,
          diastolicBp: 78,
          fastingBloodSugar: 94,
          cholesterol: 180,
          smoking: false,
          familyHistory: false
        }
      }
    };

    const res1 = makeRes();
    await riskAssessmentController.createRiskAssessment(req, res1);
    assert.equal(res1.statusCode, 201);

    const res2 = makeRes();
    await riskAssessmentController.createRiskAssessment(req, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.body.deduplicated, true);
  } finally {
    RiskAssessment.findOne = origFindOne;
    RiskAssessment.create = origCreate;
    mlServiceClient.predictDiseaseRisk = origPredict;
  }
});
