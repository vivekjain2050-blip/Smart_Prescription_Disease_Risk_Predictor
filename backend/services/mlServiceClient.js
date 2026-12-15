const http = require('http');
const https = require('https');

const DEFAULT_ML_SERVICE_URL = 'http://localhost:8000';
const ML_REQUEST_TIMEOUT_MS = 10000;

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

  const riskScore = Math.max(2, Math.min(98, Math.round(score * 10) / 10));
  const riskCategory = scoreToCategory(riskScore);

  const diabetesSignal = (sugar - 95) / 30 + (bmi - 25) / 10;
  const cardioSignal = (systolicBp - 120) / 20 + (diastolicBp - 80) / 12 + (cholesterol - 190) / 40;

  let disease = 'Cardiometabolic Wellness Profile';
  if (diabetesSignal >= 1.2 && cardioSignal >= 1.2) {
    disease = 'Type 2 Diabetes & Cardiovascular Risk';
  } else if (diabetesSignal > cardioSignal && sugar >= 100) {
    disease = 'Type 2 Diabetes & Glycemic Risk';
  } else if (systolicBp >= 130 || diastolicBp >= 85 || cholesterol >= 200) {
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

const postJson = (targetUrl, bodyPayload, timeoutMs = ML_REQUEST_TIMEOUT_MS) =>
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
    const serialized = JSON.stringify(bodyPayload);

    const req = transport.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(serialized)
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(`ML service responded with status ${res.statusCode}`);
            err.statusCode = res.statusCode;
            return reject(err);
          }
          try {
            const parsed = JSON.parse(raw);
            return resolve(parsed);
          } catch (parseErr) {
            return reject(new Error('Invalid JSON response from ML service'));
          }
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('ML service request timed out'));
    });

    req.on('error', (err) => reject(err));
    req.write(serialized);
    req.end();
  });

const normalizeMlResponse = (raw) => {
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.disease !== 'string' ||
    typeof raw.riskScore !== 'number' ||
    !['Low', 'Moderate', 'High'].includes(raw.riskCategory) ||
    !raw.roadmap ||
    typeof raw.roadmap.threeMonth !== 'string' ||
    typeof raw.roadmap.sixMonth !== 'string' ||
    typeof raw.roadmap.oneYear !== 'string'
  ) {
    throw new Error('Malformed prediction payload from ML service');
  }

  return {
    disease: raw.disease.trim(),
    riskScore: Math.max(0, Math.min(100, Math.round(raw.riskScore * 10) / 10)),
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

module.exports = {
  predictDiseaseRisk,
  computeClinicalFallback,
  normalizeMlResponse
};
