const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const RiskAssessment = require('../models/RiskAssessment');
const { generateToken } = require('../controllers/authController');
const { validateRiskAssessmentPayload } = require('../middleware/validator');
const mlServiceClient = require('../services/mlServiceClient');

const VALID_TEST_SECRET = 'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

const makeHttpRequest = (port, { method = 'GET', path, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      { hostname: '127.0.0.1', port, path, method, headers: reqHeaders },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch (_) {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });

describe('Module 4: Risk Assessments API & Patient Scoping', () => {
  it('validates clinical inputMetrics strictly (bounds, diastolic < systolic, unknown fields)', () => {
    const mk = (body) => {
      const req = { body };
      const res = {
        statusCode: 200,
        jsonData: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(data) {
          this.jsonData = data;
          return this;
        }
      };
      let nextCalled = false;
      validateRiskAssessmentPayload(req, res, () => {
        nextCalled = true;
      });
      return { req, res, nextCalled };
    };

    const badOrder = mk({
      patientProfileId: '673cf9010000000000000e01',
      inputMetrics: {
        bmi: 25,
        systolicBp: 100,
        diastolicBp: 110,
        fastingBloodSugar: 100,
        cholesterol: 180
      }
    });
    assert.strictEqual(badOrder.nextCalled, false);
    assert.strictEqual(badOrder.res.statusCode, 400);

    const extraField = mk({
      patientProfileId: '673cf9010000000000000e01',
      accountOwnerId: '673cf9010000000000000001',
      inputMetrics: {
        bmi: 25,
        systolicBp: 120,
        diastolicBp: 80,
        fastingBloodSugar: 100,
        cholesterol: 180
      }
    });
    assert.strictEqual(extraField.nextCalled, false);
    assert.strictEqual(extraField.res.statusCode, 400);

    const valid = mk({
      patientProfileId: '673cf9010000000000000e01',
      inputMetrics: {
        bmi: 27.4,
        systolicBp: 136,
        diastolicBp: 86,
        fastingBloodSugar: 128,
        cholesterol: 215,
        smoking: false,
        familyHistory: true
      }
    });
    assert.strictEqual(valid.nextCalled, true);
    assert.strictEqual(valid.req.sanitizedRiskAssessment.inputMetrics.bmi, 27.4);
  });

  it('POST and GET /api/risk-assessments enforce PatientContext ownership and update dashboard summary', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerAId = '673cf9010000000000000a01';
    const selfProfileId = '673cf9010000000000000b01';
    const foreignProfileId = '673cf9010000000000000b99';

    const store = [];

    const originalUserFindById = User.findById;
    const originalProfileFindOne = PatientProfile.findOne;
    const originalAssessmentCreate = RiskAssessment.create;
    const originalAssessmentFind = RiskAssessment.find;
    const originalPredict = mlServiceClient.predictDiseaseRisk;

    User.findById = (id) => ({
      select: async () =>
        String(id) === ownerAId
          ? { _id: ownerAId, name: 'Owner A', email: 'a@example.com', isActive: true, tokenVersion: 0 }
          : null
    });

    PatientProfile.findOne = async (filter) => {
      if (
        String(filter._id) === selfProfileId &&
        String(filter.accountOwnerId) === ownerAId &&
        filter.isActive === true
      ) {
        return {
          _id: selfProfileId,
          accountOwnerId: ownerAId,
          name: 'Aarav Patel',
          relationship: 'self',
          age: 46,
          gender: 'male',
          allergies: [],
          chronicConditions: ['Pre-diabetes'],
          isActive: true
        };
      }
      return null;
    };

    mlServiceClient.predictDiseaseRisk = async (payload) => {
      assert.strictEqual(payload.age, 46);
      assert.strictEqual(payload.gender, 'male');
      return {
        disease: 'Type 2 Diabetes & Glycemic Risk',
        riskScore: 72.5,
        riskCategory: 'High',
        predictionSource: 'scikit-learn+gemini',
        suggestedLabTests: [
          { testName: 'HbA1c', purpose: 'Assess 3-month glycemic control.' }
        ],
        roadmap: {
          threeMonth: 'Monitor fasting glucose weekly.',
          sixMonth: 'Repeat HbA1c test.',
          oneYear: 'Annual metabolic panel.'
        }
      };
    };

    RiskAssessment.create = async (doc) => {
      const saved = {
        _id: `673cf9010000000000000c0${store.length + 1}`,
        ...doc,
        createdAt: new Date().toISOString()
      };
      store.unshift(saved);
      return saved;
    };

    RiskAssessment.find = (filter) => {
      const matched = store.filter(
        (d) =>
          String(d.accountOwnerId) === String(filter.accountOwnerId) &&
          String(d.patientProfileId) === String(filter.patientProfileId)
      );
      return {
        sort: () => ({
          limit: async () => matched
        })
      };
    };

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();
    const tokenA = generateToken(ownerAId, 0);

    try {
      // Cross-owner profile -> 404
      const crossRes = await makeHttpRequest(port, {
        method: 'POST',
        path: '/api/risk-assessments',
        headers: { Authorization: `Bearer ${tokenA}` },
        body: {
          patientProfileId: foreignProfileId,
          inputMetrics: {
            bmi: 28,
            systolicBp: 138,
            diastolicBp: 88,
            fastingBloodSugar: 132,
            cholesterol: 215
          }
        }
      });
      assert.strictEqual(crossRes.status, 404);

      // Valid POST -> 201
      const createRes = await makeHttpRequest(port, {
        method: 'POST',
        path: '/api/risk-assessments',
        headers: { Authorization: `Bearer ${tokenA}` },
        body: {
          patientProfileId: selfProfileId,
          inputMetrics: {
            bmi: 28.4,
            systolicBp: 138,
            diastolicBp: 88,
            fastingBloodSugar: 132,
            cholesterol: 215,
            smoking: false,
            familyHistory: true
          }
        }
      });
      assert.strictEqual(createRes.status, 201);
      assert.strictEqual(createRes.body.data.riskCategory, 'High');
      assert.strictEqual(createRes.body.data.riskScore, 72.5);

      // GET list -> 200
      const listRes = await makeHttpRequest(port, {
        method: 'GET',
        path: `/api/risk-assessments?patientProfileId=${selfProfileId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(listRes.status, 200);
      assert.strictEqual(listRes.body.data.assessments.length, 1);

      // Dashboard summary reflects newly saved assessment & roadmap
      const dashRes = await makeHttpRequest(port, {
        method: 'GET',
        path: `/api/dashboard/summary?patientProfileId=${selfProfileId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(dashRes.status, 200);
      assert.strictEqual(dashRes.body.data.assessmentStatus.available, true);
      assert.strictEqual(dashRes.body.data.latestAssessment.riskScore, 72.5);
      assert.strictEqual(dashRes.body.data.riskTrend.length, 1);
      assert.strictEqual(dashRes.body.data.roadmapStatus.available, true);
      assert.strictEqual(dashRes.body.data.healthRoadmapSummary.length, 3);
    } finally {
      server.close();
      User.findById = originalUserFindById;
      PatientProfile.findOne = originalProfileFindOne;
      RiskAssessment.create = originalAssessmentCreate;
      RiskAssessment.find = originalAssessmentFind;
      mlServiceClient.predictDiseaseRisk = originalPredict;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});
