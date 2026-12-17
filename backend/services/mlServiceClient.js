const crypto = require('crypto');
const http = require('http');
const https = require('https');
const path = require('path');

const DEFAULT_ML_SERVICE_URL = 'http://localhost:8000';
const ML_REQUEST_TIMEOUT_MS = 10000;
const ML_DOCUMENT_TIMEOUT_MS = 30000;

const scoreToCategory = (score) => {
  if (score >= 65) return 'High';
  if (score >= 35) return 'Moderate';
  return 'Low';
};

/**
 * Deterministic clinical fallback used ONLY when the FastAPI ml-service
 * is unreachable and ALLOW_ML_FALLBACK is not set to 'false'.
 */
const computeClinicalFallback = (metrics) => {
  let score = 8;
  const age = Number(metrics.age);
  const bmi = Number(metrics.bmi);
  const systolicBp = Number(metrics.systolicBp);
  const diastolicBp = Number(metrics.diastolicBp);
  const sugar = Number(metrics.fastingBloodSugar);
  const cholesterol = Number(metrics.cholesterol);

  if (age >= 65) score += 18;
  else if (age >= 50) score += 13;
  else if (age >= 35) score += 6;

  if (sugar >= 160) score += 28;
  else if (sugar >= 126) score += 22;
  else if (sugar >= 100) score += 12;

  if (systolicBp >= 160 || diastolicBp >= 100) score += 24;
  else if (systolicBp >= 140 || diastolicBp >= 90) score += 18;
  else if (systolicBp >= 130 || diastolicBp >= 80) score += 10;
  else if (systolicBp >= 120) score += 4;

  if (bmi >= 35) score += 14;
  else if (bmi >= 30) score += 11;
  else if (bmi >= 25) score += 6;

  if (cholesterol >= 240) score += 14;
  else if (cholesterol >= 200) score += 8;

  if (metrics.smoking) score += 10;
  if (metrics.familyHistory) score += 8;

  const docConditions = Array.isArray(metrics.detectedConditions) ? metrics.detectedConditions : [];
  const docMeds = Array.isArray(metrics.detectedMedications) ? metrics.detectedMedications : [];
  if (docConditions.length > 0 || docMeds.length > 0) {
    score += Math.min(18, docConditions.length * 6 + docMeds.length * 2.5);
  }

  const riskScore = Math.max(2, Math.min(98, Math.round(score * 10) / 10));
  const riskCategory = scoreToCategory(riskScore);

  const contextText = [
    ...docConditions,
    ...docMeds,
    ...(Array.isArray(metrics.chronicConditions) ? metrics.chronicConditions : [])
  ]
    .join(' ')
    .toLowerCase();

  let diabetesSignal = (sugar - 95) / 30 + (bmi - 25) / 10;
  let cardioSignal = (systolicBp - 120) / 20 + (diastolicBp - 80) / 12 + (cholesterol - 190) / 40;
  if (/(diabetes|t2dm|metformin|insulin|glimepiride)/.test(contextText)) diabetesSignal += 1.3;
  if (/(hypertension|cardio|amlodipine|telmisartan|losartan|atorvastatin|aspirin)/.test(contextText)) {
    cardioSignal += 1.3;
  }

  let disease = 'Cardiometabolic Wellness Profile';
  if (diabetesSignal >= 1.2 && cardioSignal >= 1.2) {
    disease = 'Type 2 Diabetes & Cardiovascular Risk';
  } else if (diabetesSignal > cardioSignal && (sugar >= 100 || diabetesSignal >= 1.0)) {
    disease = 'Type 2 Diabetes & Glycemic Risk';
  } else if (systolicBp >= 130 || diastolicBp >= 85 || cholesterol >= 200 || cardioSignal >= 1.0) {
    disease = 'Hypertension & Cardiovascular Risk';
  }

  const suggestedLabTests = [
    sugar >= 100
      ? {
          testName: 'HbA1c (Glycated Hemoglobin)',
          purpose: 'Assess 3-month average blood glucose control given elevated fasting glucose.'
        }
      : {
          testName: 'Fasting Blood Glucose & HbA1c Baseline',
          purpose: 'Confirm baseline glycemic stability during routine preventive screening.'
        },
    cholesterol >= 200 || bmi >= 25
      ? {
          testName: 'Complete Lipid Profile (LDL, HDL, Triglycerides)',
          purpose: 'Evaluate cholesterol fractions to guide dietary or medical lipid management.'
        }
      : {
          testName: 'Standard Lipid Panel',
          purpose: 'Monitor baseline cholesterol balance for preventive cardiovascular care.'
        }
  ];

  if (systolicBp >= 130 || diastolicBp >= 85) {
    suggestedLabTests.push({
      testName: 'Renal Function Panel & Serum Electrolytes',
      purpose: 'Check kidney function and screen for blood-pressure-related strain.'
    });
  }

  const roadmap =
    riskCategory === 'High'
      ? {
          threeMonth:
            'Schedule a physician consultation within 2-4 weeks; monitor blood pressure and fasting glucose regularly.',
          sixMonth:
            'Repeat HbA1c and fasting lipid panel to evaluate response to clinical and lifestyle interventions.',
          oneYear:
            'Complete a comprehensive cardiometabolic evaluation and annual preventive screening.'
        }
      : riskCategory === 'Moderate'
        ? {
            threeMonth:
              'Aim for 150 minutes/week of moderate aerobic exercise and reduce refined sugars and excess sodium.',
            sixMonth:
              'Re-check BMI, resting blood pressure, fasting glucose, and lipids with your healthcare provider.',
            oneYear:
              'Complete an annual metabolic panel and recalculate longitudinal disease risk.'
          }
        : {
            threeMonth:
              'Maintain balanced nutrition, regular physical activity, and monthly resting blood pressure checks.',
            sixMonth:
              'Review weight, sleep, and preventive wellness habits during a mid-year health check-in.',
            oneYear:
              'Complete an annual preventive blood panel (fasting glucose and lipid profile).'
          };

  return {
    disease,
    riskScore,
    riskCategory,
    predictionSource: 'gateway-clinical-fallback',
    suggestedLabTests,
    roadmap
  };
};

const sendHttpRequest = (targetUrl, { headers, bodyBuffer, timeoutMs }) =>
  new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(targetUrl);
    } catch (err) {
      return reject(new Error('Invalid ML_SERVICE_URL configuration'));
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return reject(new Error('Unsupported ML_SERVICE_URL protocol'));
    }

    const transport = parsedUrl.protocol === 'https:' ? https : http;

    const req = transport.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': bodyBuffer.length
        }
      },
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
            parsed = null;
          }

          if (res.statusCode < 200 || res.statusCode >= 300) {
            const detail = parsed?.detail || parsed?.message || `ML service responded with status ${res.statusCode}`;
            const err = new Error(detail);
            err.statusCode = res.statusCode;
            return reject(err);
          }

          if (!parsed) {
            return reject(new Error('Invalid JSON response from ML service'));
          }
          return resolve(parsed);
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('ML service request timed out'));
    });

    req.on('error', (err) => reject(err));
    req.write(bodyBuffer);
    req.end();
  });

const postJson = (targetUrl, bodyPayload, timeoutMs = ML_REQUEST_TIMEOUT_MS) =>
  sendHttpRequest(targetUrl, {
    headers: { 'Content-Type': 'application/json' },
    bodyBuffer: Buffer.from(JSON.stringify(bodyPayload), 'utf8'),
    timeoutMs
  });

const buildMultipartBody = (files, fields = {}) => {
  const boundary = `----SmartRxBoundary${crypto.randomBytes(12).toString('hex')}`;
  const chunks = [];

  for (const [fieldName, fieldValue] of Object.entries(fields)) {
    if (fieldValue === undefined || fieldValue === null) continue;
    const strVal = typeof fieldValue === 'string' ? fieldValue : JSON.stringify(fieldValue);
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"\r\n\r\n${strVal}\r\n`,
        'utf8'
      )
    );
  }

  for (const file of files) {
    const safeName = (file.originalname || 'document').replace(/[\r\n"]/g, '_');
    const mimeType = file.mimetype || 'application/octet-stream';
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
        'utf8'
      )
    );
    chunks.push(Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));

  return {
    boundary,
    bodyBuffer: Buffer.concat(chunks)
  };
};

const normalizeMlResponse = (raw) => {
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.disease !== 'string' ||
    !['Low', 'Moderate', 'High', 'Structured Assessment', 'Insufficient Data'].includes(raw.riskCategory) ||
    !raw.roadmap ||
    typeof raw.roadmap.threeMonth !== 'string' ||
    typeof raw.roadmap.sixMonth !== 'string' ||
    typeof raw.roadmap.oneYear !== 'string'
  ) {
    throw new Error('Malformed prediction payload from ML service');
  }

  return {
    disease: raw.disease.trim(),
    riskScore:
      typeof raw.riskScore === 'number'
        ? Math.max(0, Math.min(100, Math.round(raw.riskScore * 10) / 10))
        : null,
    riskCategory: raw.riskCategory,
    predictionSource:
      typeof raw.predictionSource === 'string' && raw.predictionSource.trim()
        ? raw.predictionSource.trim()
        : 'ml-service',
    suggestedLabTests: Array.isArray(raw.suggestedLabTests)
      ? raw.suggestedLabTests
          .filter(
            (t) =>
              t &&
              typeof t.testName === 'string' &&
              t.testName.trim() &&
              typeof t.purpose === 'string' &&
              t.purpose.trim()
          )
          .map((t) => ({
            testName: t.testName.trim(),
            purpose: t.purpose.trim()
          }))
      : [],
    roadmap: {
      threeMonth: raw.roadmap.threeMonth.trim(),
      sixMonth: raw.roadmap.sixMonth.trim(),
      oneYear: raw.roadmap.oneYear.trim()
    }
  };
};

const extractTextMetricsGatewayFallback = (files, patientContext = {}) => {
  const textSnippets = [];
  for (const file of files) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (['.txt', '.csv', '.md'].includes(ext) && Buffer.isBuffer(file.buffer)) {
      textSnippets.push(file.buffer.toString('utf8'));
    }
  }

  const combined = textSnippets.join('\n').trim();
  if (!combined) {
    const err = new Error(
      'ML document service is unavailable. Start ml-service (python main.py) to analyze PDF, DOCX, or image reports.'
    );
    err.statusCode = 503;
    throw err;
  }

  const lower = combined.toLowerCase();
  const extracted = {};
  const bpMatch = lower.match(/(?:blood\s*pressure|\bbp\b)\s*[:=\-]?\s*(\d{2,3})\s*\/\s*(\d{2,3})/);
  if (bpMatch) {
    const sbp = Number(bpMatch[1]);
    const dbp = Number(bpMatch[2]);
    if (sbp >= 60 && sbp <= 260 && dbp >= 40 && dbp <= 160 && dbp < sbp) {
      extracted.systolicBp = sbp;
      extracted.diastolicBp = dbp;
    }
  }
  const fbsMatch = lower.match(/(?:fasting\s*blood\s*(?:sugar|glucose)|\bfbs\b)\s*[:=\-]?\s*(\d{2,3}(?:\.\d+)?)/);
  if (fbsMatch) extracted.fastingBloodSugar = Number(fbsMatch[1]);
  const cholMatch = lower.match(/(?:total\s*cholesterol|cholesterol)\s*[:=\-]?\s*(\d{2,3}(?:\.\d+)?)/);
  if (cholMatch) extracted.cholesterol = Number(cholMatch[1]);
  const bmiMatch = lower.match(/\bbmi\b\s*[:=\-]?\s*(\d{2}(?:\.\d+)?)/);
  if (bmiMatch) extracted.bmi = Number(bmiMatch[1]);

  const detectedMedications = ['Metformin', 'Amlodipine', 'Atorvastatin', 'Insulin', 'Losartan', 'Aspirin'].filter(
    (m) => lower.includes(m.toLowerCase())
  );
  const detectedConditions = [];
  if (/diabetes|t2dm/.test(lower)) detectedConditions.push('Type 2 Diabetes');
  if (/hypertension|high blood pressure/.test(lower)) detectedConditions.push('Hypertension');

  const extractedFields = Object.keys(extracted);
  const assumedBaselineFields = [];

  const metrics = {
    age: patientContext.age ?? null,
    gender: patientContext.gender || null,
    bmi: extracted.bmi ?? null,
    systolicBp: extracted.systolicBp ?? null,
    diastolicBp: extracted.diastolicBp ?? null,
    fastingBloodSugar: extracted.fastingBloodSugar ?? null,
    cholesterol: extracted.cholesterol ?? null,
    smoking: null,
    familyHistory: null,
    detectedMedications,
    detectedConditions,
    chronicConditions: patientContext.chronicConditions || []
  };

  return {
    disease: detectedConditions.join(' & ') || 'General Preventive Health Assessment',
    riskScore: null,
    riskCategory: 'Structured Assessment',
    predictionSource: 'gateway-structured-fallback',
    suggestedLabTests: [
      {
        testName: 'Clinician Review of Extracted Report',
        purpose: 'Confirm extracted measurements and determine appropriate follow-up investigations.'
      }
    ],
    roadmap: {
      threeMonth: 'Review extracted findings with your clinician.',
      sixMonth: 'Reassess longitudinal trends.',
      oneYear: 'Annual preventive health review.'
    },
    extractedMetrics: {
      age: metrics.age,
      gender: metrics.gender,
      bmi: metrics.bmi,
      systolicBp: metrics.systolicBp,
      diastolicBp: metrics.diastolicBp,
      fastingBloodSugar: metrics.fastingBloodSugar,
      cholesterol: metrics.cholesterol,
      smoking: metrics.smoking,
      familyHistory: metrics.familyHistory
    },
    documentMetadata: {
      files: files.map((f) => ({
        fileName: f.originalname,
        mimeType: f.mimetype,
        sizeBytes: f.size || f.buffer?.length || 0
      })),
      extractedMedications,
      detectedConditions,
      extractedFields,
      assumedBaselineFields,
      summary: 'Text report analyzed via gateway fallback parser.',
      extractionSource: 'gateway-text-fallback'
    }
  };
};

const predictDiseaseRisk = async (metrics) => {
  const baseUrl = (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/predict`;

  try {
    const rawResponse = await postJson(endpoint, metrics);
    return normalizeMlResponse(rawResponse);
  } catch (error) {
    if (process.env.ALLOW_ML_FALLBACK === 'false') {
      throw error;
    }
    const reason = error?.message || 'ML service unavailable';
    console.warn(`[ML Client] Falling back to gateway clinical engine (${reason})`);
    return computeClinicalFallback(metrics);
  }
};

const predictRiskFromDocuments = async ({ files, patientContext = {} }) => {
  const baseUrl = (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/predict-from-documents`;

  const { boundary, bodyBuffer } = buildMultipartBody(files, {
    patientContext: JSON.stringify(patientContext)
  });

  try {
    const rawResponse = await sendHttpRequest(endpoint, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      bodyBuffer,
      timeoutMs: ML_DOCUMENT_TIMEOUT_MS
    });

    const normalized = normalizeMlResponse(rawResponse);
    return {
      ...normalized,
      extractedMetrics: rawResponse.extractedMetrics,
      documentMetadata: rawResponse.documentMetadata || {}
    };
  } catch (error) {
    // Propagate client/validation/OCR errors (4xx) directly instead of masking them
    if (error?.statusCode >= 400 && error.statusCode < 500) {
      throw error;
    }
    if (process.env.ALLOW_ML_FALLBACK === 'false') {
      throw error;
    }
    console.warn(`[ML Client] Document analysis fallback triggered (${error?.message || 'unavailable'})`);
    return extractTextMetricsGatewayFallback(files, patientContext);
  }
};

const extractSingleDocument = async ({ file, patientContext = {} }) => {
  const baseUrl = (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/extract-document`;

  const boundary = `----SmartRxDoc${crypto.randomBytes(12).toString('hex')}`;
  const safeName = (file.originalname || 'document').replace(/[\r\n"]/g, '_');
  const mimeType = file.mimetype || 'application/octet-stream';
  const contextStr = JSON.stringify(patientContext);

  const chunks = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="patientContext"\r\n\r\n${contextStr}\r\n`,
      'utf8'
    ),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
      'utf8'
    ),
    Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  ];

  try {
    return await sendHttpRequest(endpoint, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      bodyBuffer: Buffer.concat(chunks),
      timeoutMs: ML_DOCUMENT_TIMEOUT_MS
    });
  } catch (error) {
    if (error?.statusCode >= 400 && error.statusCode < 500) {
      throw error;
    }
    if (process.env.ALLOW_ML_FALLBACK === 'false') {
      throw error;
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!['.txt', '.csv', '.md'].includes(ext)) {
      const err = new Error(
        'ML document extraction service is unavailable. Start ml-service (python main.py) to parse PDF, DOCX, or image reports.'
      );
      err.statusCode = 503;
      throw err;
    }
    const text = (file.buffer || Buffer.alloc(0)).toString('utf8');
    const fallback = extractTextMetricsGatewayFallback([file], patientContext);
    const observations = [];
    for (const key of fallback.documentMetadata.extractedFields || []) {
      const val = fallback.extractedMetrics[key];
      if (typeof val === 'number') {
        observations.push({
          parameterKey: key,
          parameterName: key,
          category: 'general',
          value: val,
          unit: key.includes('Bp') ? 'mmHg' : 'mg/dL',
          normalizedValue: val,
          normalizedUnit: key.includes('Bp') ? 'mmHg' : 'mg/dL',
          status: 'Requires manual verification',
          confidence: 0.7
        });
      }
    }
    return {
      fileName: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size || file.buffer?.length || 0,
      checksumSha256: crypto.createHash('sha256').update(file.buffer || '').digest('hex'),
      documentCategory: 'lab_report',
      documentDate: null,
      hospitalOrLabName: '',
      prescribingDoctor: '',
      rawTextPreview: text.slice(0, 4000),
      metrics: fallback.extractedMetrics,
      observations,
      medications: (fallback.documentMetadata.extractedMedications || []).map((name) => ({
        name,
        genericName: '',
        strength: '',
        dosage: '',
        route: 'Oral',
        frequency: '',
        duration: '',
        instructions: ''
      })),
      detectedConditions: fallback.documentMetadata.detectedConditions || [],
      summary: fallback.documentMetadata.summary,
      extractionSource: 'gateway-text-fallback',
      verificationStatus: observations.length > 0 ? 'extracted' : 'requires_manual_verification'
    };
  }
};

const extractDocumentPacket = async ({ file, patientContext = {} }) => {
  const ext = path.extname(file?.originalname || '').toLowerCase();
  const isPdf = ext === '.pdf' || String(file?.mimetype || '').toLowerCase().includes('pdf');
  if (!isPdf) {
    const single = await module.exports.extractSingleDocument({ file, patientContext });
    return {
      isMultiDocumentPacket: false,
      packetChecksumSha256: single.checksumSha256,
      patientIdentity: {},
      documentCount: 1,
      documents: [single]
    };
  }

  const baseUrl = (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/extract-packet`;
  const boundary = `----SmartRxPacket${crypto.randomBytes(12).toString('hex')}`;
  const contextStr = JSON.stringify(patientContext || {});
  const safeName = String(file.originalname || 'report.pdf').replace(/["\r\n]/g, '_');
  const mimeType = file.mimetype || 'application/octet-stream';

  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="patientContext"\r\n\r\n${contextStr}\r\n`,
      'utf8'
    ),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
      'utf8'
    ),
    file.buffer || Buffer.alloc(0),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  ]);

  try {
    return await sendHttpRequest(endpoint, {
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`
      },
      bodyBuffer: body,
      timeoutMs: Math.max(ML_REQUEST_TIMEOUT_MS, 25000)
    });
  } catch (error) {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      throw error;
    }
    const single = await module.exports.extractSingleDocument({ file, patientContext });
    return {
      isMultiDocumentPacket: false,
      packetChecksumSha256: single.checksumSha256,
      patientIdentity: {},
      documentCount: 1,
      documents: [single]
    };
  }
};

const evaluateFiveYearRisk = async (patientState) => {
  const baseUrl = (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/five-year-risk`;

  try {
    return await postJson(endpoint, patientState, ML_REQUEST_TIMEOUT_MS);
  } catch (error) {
    if (process.env.ALLOW_ML_FALLBACK === 'false') {
      throw error;
    }
    // Safe fallback that never invents numbers when ml-service is unreachable
    return {
      predictionHorizon: '5 years',
      disclaimer:
        'ML five-year risk service is currently offline; missing or unverified clinical inputs are never estimated.',
      assessments: [
        {
          categoryId: 'service_unavailable',
          diseaseOutcome: '5-Year Disease Progression Assessment',
          modelName: 'Gateway Safe Mode',
          modelVersion: '1.0',
          eligibilityStatus: 'insufficient_data',
          statusMessage: 'Insufficient verified clinical information to calculate a reliable five-year risk.',
          estimatedFiveYearRiskPct: null,
          riskBand: 'Service Offline',
          missingInputs: ['Start ml-service on port 8000 to run validated 5-year progression models'],
          limitations: ['Offline fallback does not calculate numerical progression probabilities.'],
          clinicalInterpretation: 'Review longitudinal laboratory trends directly with a clinician.'
        }
      ]
    };
  }
};

module.exports = {
  predictDiseaseRisk,
  predictRiskFromDocuments,
  extractSingleDocument,
  extractDocumentPacket,
  evaluateFiveYearRisk,
  computeClinicalFallback,
  normalizeMlResponse
};
