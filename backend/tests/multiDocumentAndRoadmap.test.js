const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const MedicalDocument = require('../models/MedicalDocument');
const Observation = require('../models/Observation');
const MedicationRecord = require('../models/MedicationRecord');
const HealthRoadmap = require('../models/HealthRoadmap');
const FiveYearRiskReport = require('../models/FiveYearRiskReport');
const { generateToken } = require('../controllers/authController');
const mlServiceClient = require('../services/mlServiceClient');
const { buildDesiredTasks, reconcileRoadmap } = require('../services/roadmapEngine');

const VALID_TEST_SECRET = 'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

const sendMultipartUpload = (port, { token, patientProfileId, files }) =>
  new Promise((resolve, reject) => {
    const boundary = '----MultiDocBoundary98765';
    const chunks = [
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="patientProfileId"\r\n\r\n${patientProfileId}\r\n`,
        'utf8'
      )
    ];

    for (const f of files) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`,
          'utf8'
        )
      );
      chunks.push(Buffer.from(f.content, 'utf8'));
      chunks.push(Buffer.from('\r\n', 'utf8'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));

    const bodyBuf = Buffer.concat(chunks);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/documents/upload',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': bodyBuf.length
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
      }
    );
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });

const makeJsonRequest = (port, { method = 'GET', path, headers = {}, body = null }) =>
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
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });

describe('Module 1-10 Regression: Multi-Document Intelligence, Longitudinal Trends, 5-Year Risk & Dynamic Roadmap', () => {
  it('handles multi-document upload, duplicate detection, conflicting labs, rising HbA1c/declining eGFR, prescription reconciliation, and dynamic roadmap preservation', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerId = '673cf9010000000000000111';
    const patientId = '673cf9010000000000000222';

    const docsStore = [];
    const obsStore = [];
    const medStore = [];
    const fiveYearStore = [];
    let roadmapDoc = null;

    const originals = {
      userFindById: User.findById,
      profileFindOne: PatientProfile.findOne,
      docFind: MedicalDocument.find,
      docCreate: MedicalDocument.create,
      obsFind: Observation.find,
      obsCreate: Observation.create,
      medFind: MedicationRecord.find,
      medCreate: MedicationRecord.create,
      roadmapFindOne: HealthRoadmap.findOne,
      roadmapCreate: HealthRoadmap.create,
      fyFindOne: FiveYearRiskReport.findOne,
      fyCreate: FiveYearRiskReport.create,
      extractSingle: mlServiceClient.extractSingleDocument,
      evalFiveYear: mlServiceClient.evaluateFiveYearRisk
    };

    User.findById = (id) => ({
      select: async () =>
        String(id) === ownerId
          ? { _id: ownerId, name: 'Test Owner', email: 'owner@test.com', isActive: true, tokenVersion: 0 }
          : null
    });

    PatientProfile.findOne = async (filter) =>
      String(filter._id) === patientId && String(filter.accountOwnerId) === ownerId && filter.isActive
        ? {
            _id: patientId,
            accountOwnerId: ownerId,
            name: 'Ramesh Kumar',
            relationship: 'self',
            age: 56,
            gender: 'male',
            allergies: [],
            chronicConditions: ['Type 2 Diabetes'],
            isActive: true
          }
        : null;

    MedicalDocument.find = (filter) => {
      const list = docsStore.filter(
        (d) =>
          String(d.accountOwnerId) === String(filter.accountOwnerId) &&
          String(d.patientProfileId) === String(filter.patientProfileId)
      );
      list.sort = () => list;
      return list;
    };
    MedicalDocument.create = async (doc) => {
      const saved = { _id: `doc-${docsStore.length + 1}`, ...doc };
      docsStore.push(saved);
      return saved;
    };

    Observation.find = async (filter) =>
      obsStore.filter(
        (o) =>
          String(o.accountOwnerId) === String(filter.accountOwnerId) &&
          String(o.patientProfileId) === String(filter.patientProfileId)
      );
    Observation.create = async (obs) => {
      const saved = { _id: `obs-${obsStore.length + 1}`, ...obs };
      obsStore.push(saved);
      return saved;
    };

    MedicationRecord.find = async (filter) =>
      medStore.filter(
        (m) =>
          String(m.accountOwnerId) === String(filter.accountOwnerId) &&
          String(m.patientProfileId) === String(filter.patientProfileId)
      );
    MedicationRecord.create = async (med) => {
      const saved = { _id: `med-${medStore.length + 1}`, ...med };
      medStore.push(saved);
      return saved;
    };

    HealthRoadmap.findOne = async () => roadmapDoc;
    HealthRoadmap.create = async (doc) => {
      roadmapDoc = {
        ...doc,
        save: async function () {
          return this;
        }
      };
      return roadmapDoc;
    };

    FiveYearRiskReport.findOne = () => ({
      sort: async () => fiveYearStore[fiveYearStore.length - 1] || null
    });
    FiveYearRiskReport.create = async (doc) => {
      const saved = { _id: `fy-${fiveYearStore.length + 1}`, ...doc };
      fiveYearStore.push(saved);
      return saved;
    };

    mlServiceClient.extractSingleDocument = async ({ file }) => {
      if (file.originalname === 'jan-lab.txt') {
        return {
          fileName: 'jan-lab.txt',
          mimeType: 'text/plain',
          documentCategory: 'lab_report',
          documentDate: '2026-01-10',
          hospitalOrLabName: 'City Diagnostics',
          prescribingDoctor: 'Dr. Rao',
          observations: [
            { parameterKey: 'hba1c', parameterName: 'HbA1c', category: 'diabetes_metabolic', value: 6.2, unit: '%', normalizedValue: 6.2, normalizedUnit: '%', status: 'Above reference range' },
            { parameterKey: 'egfr', parameterName: 'eGFR', category: 'kidney_function', value: 68, unit: 'mL/min/1.73m2', normalizedValue: 68, normalizedUnit: 'mL/min/1.73m2', status: 'Within reference range' }
          ],
          medications: [{ name: 'Metformin', dosage: '500mg', frequency: 'OD' }],
          detectedConditions: ['Type 2 Diabetes'],
          summary: 'Jan report: HbA1c 6.2%, eGFR 68.'
        };
      }
      return {
        fileName: file.originalname,
        mimeType: 'text/plain',
        documentCategory: 'lab_report',
        documentDate: '2026-06-15',
        hospitalOrLabName: 'Metro Hospital',
        prescribingDoctor: 'Dr. Mehta',
        observations: [
          { parameterKey: 'hba1c', parameterName: 'HbA1c', category: 'diabetes_metabolic', value: 7.4, unit: '%', normalizedValue: 7.4, normalizedUnit: '%', status: 'Above reference range' },
          { parameterKey: 'egfr', parameterName: 'eGFR', category: 'kidney_function', value: 52, unit: 'mL/min/1.73m2', normalizedValue: 52, normalizedUnit: 'mL/min/1.73m2', status: 'Below reference range' },
          { parameterKey: 'uacr', parameterName: 'uACR', category: 'kidney_function', value: 90, unit: 'mg/g', normalizedValue: 90, normalizedUnit: 'mg/g', status: 'Above reference range' }
        ],
        medications: [{ name: 'Metformin', dosage: '1000mg', frequency: 'BD' }],
        detectedConditions: ['Type 2 Diabetes', 'Chronic Kidney Disease'],
        summary: 'June report: HbA1c 7.4%, eGFR 52, uACR 90.'
      };
    };

    mlServiceClient.evaluateFiveYearRisk = async (state) => ({
      predictionHorizon: '5 years',
      disclaimer: 'Validated for eligible populations only.',
      assessments: [
        {
          categoryId: 'ckd_progression_kfre',
          diseaseOutcome: '5-Year Kidney Failure Risk',
          modelName: 'KFRE 4-Variable',
          modelVersion: 'Tangri-2016-4var-5yr',
          eligibilityStatus: state.egfr < 60 && state.uacr ? 'eligible' : 'ineligible',
          estimatedFiveYearRiskPct: state.egfr < 60 && state.uacr ? 8.4 : null,
          riskBand: state.egfr < 60 && state.uacr ? 'Moderate' : 'Not Applicable',
          statusMessage: 'Evaluated'
        }
      ]
    });

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();
    const token = generateToken(ownerId, 0);

    try {
      // 1. Upload 2 reports chronologically
      const up1 = await sendMultipartUpload(port, {
        token,
        patientProfileId: patientId,
        files: [
          { name: 'jan-lab.txt', type: 'text/plain', content: 'Jan report HbA1c 6.2 eGFR 68' },
          { name: 'jun-lab.txt', type: 'text/plain', content: 'Jun report HbA1c 7.4 eGFR 52 uACR 90' }
        ]
      });
      assert.strictEqual(up1.status, 201);
      assert.strictEqual(up1.body.data.results.length, 2);

      // 2. Re-uploading identical jan-lab.txt is flagged as duplicate
      const upDup = await sendMultipartUpload(port, {
        token,
        patientProfileId: patientId,
        files: [{ name: 'jan-lab.txt', type: 'text/plain', content: 'Jan report HbA1c 6.2 eGFR 68' }]
      });
      assert.strictEqual(upDup.status, 201);
      assert.strictEqual(upDup.body.data.results[0].duplicate, true);

      // 3. Unified timeline reflects upward HbA1c, declining eGFR, and Metformin dosage change
      const tlRes = await makeJsonRequest(port, {
        path: `/api/documents/timeline?patientProfileId=${patientId}`,
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(tlRes.status, 200);
      const hba1cTrend = tlRes.body.data.parameterTrends.find((t) => t.parameterKey === 'hba1c');
      const egfrTrend = tlRes.body.data.parameterTrends.find((t) => t.parameterKey === 'egfr');
      assert.strictEqual(hba1cTrend.trendDirection, 'increasing');
      assert.strictEqual(hba1cTrend.previousValue, 6.2);
      assert.strictEqual(hba1cTrend.latestValue, 7.4);
      assert.strictEqual(egfrTrend.trendDirection, 'decreasing');

      const metforminChanges = tlRes.body.data.medications.map((m) => m.changeType);
      assert.ok(metforminChanges.includes('dosage_changed'));

      // 4. Roadmap task guard: clinical tasks cannot be marked completed without clinician approval
      const rmRes = await makeJsonRequest(port, {
        path: `/api/documents/roadmap?patientProfileId=${patientId}`,
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(rmRes.status, 200);
      assert.ok(rmRes.body.data.roadmap.tasks.some((t) => t.taskId === 'glycemic-hba1c-followup'));

      const blockedComplete = await makeJsonRequest(port, {
        method: 'PATCH',
        path: '/api/documents/roadmap/tasks/glycemic-hba1c-followup',
        headers: { Authorization: `Bearer ${token}` },
        body: { patientProfileId: patientId, completionStatus: 'completed' }
      });
      assert.strictEqual(blockedComplete.status, 400);

      // Self-care task CAN be completed directly, and survives future reconciliation
      const selfComplete = await makeJsonRequest(port, {
        method: 'PATCH',
        path: '/api/documents/roadmap/tasks/annual-preventive-wellness',
        headers: { Authorization: `Bearer ${token}` },
        body: { patientProfileId: patientId, completionStatus: 'completed' }
      });
      assert.strictEqual(selfComplete.status, 200);

      const reconciled = reconcileRoadmap({
        existingRoadmap: roadmapDoc,
        desiredTasks: buildDesiredTasks({
          patientProfile: { chronicConditions: ['Type 2 Diabetes'] },
          observations: obsStore,
          medications: medStore
        }),
        trigger: 'Follow-up recheck'
      });
      const preserved = reconciled.tasks.find((t) => t.taskId === 'annual-preventive-wellness');
      assert.strictEqual(preserved.completionStatus, 'completed');
    } finally {
      server.close();
      User.findById = originals.userFindById;
      PatientProfile.findOne = originals.profileFindOne;
      MedicalDocument.find = originals.docFind;
      MedicalDocument.create = originals.docCreate;
      Observation.find = originals.obsFind;
      Observation.create = originals.obsCreate;
      MedicationRecord.find = originals.medFind;
      MedicationRecord.create = originals.medCreate;
      HealthRoadmap.findOne = originals.roadmapFindOne;
      HealthRoadmap.create = originals.roadmapCreate;
      FiveYearRiskReport.findOne = originals.fyFindOne;
      FiveYearRiskReport.create = originals.fyCreate;
      mlServiceClient.extractSingleDocument = originals.extractSingle;
      mlServiceClient.evaluateFiveYearRisk = originals.evalFiveYear;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});
