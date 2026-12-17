import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RiskAssessment from './RiskAssessment';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';
import { documentService } from '../services/documentService';

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

jest.mock('../services/riskAssessmentService', () => ({
  riskAssessmentService: {
    getAssessments: jest.fn(),
    createAssessment: jest.fn(),
    analyzeDocument: jest.fn(),
    deleteAssessment: jest.fn()
  }
}));

jest.mock('../services/documentService', () => ({
  documentService: {
    getFiveYearRisk: jest.fn(),
    evaluateFiveYearRisk: jest.fn()
  }
}));

const SELF_ID = '673cf9010000000000000011';

describe('RiskAssessment Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    documentService.getFiveYearRisk.mockResolvedValue({
      success: true,
      data: { report: null }
    });
    usePatient.mockReturnValue({
      selectedPatientId: SELF_ID,
      selectedPatient: {
        _id: SELF_ID,
        name: 'Aarav Patel',
        relationship: 'self',
        age: 42,
        gender: 'male',
        chronicConditions: []
      },
      loading: false,
      error: '',
      refreshPatients: jest.fn()
    });
  });

  test('supports drag-and-drop / file upload diagnosis analysis and displays extracted insights', async () => {
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: { patientProfileId: SELF_ID, assessments: [], latestAssessment: null }
    });

    const samplePdf = new File(['BP: 146/92 FBS: 152 Metformin'], 'diagnosis-report.pdf', {
      type: 'application/pdf'
    });

    riskAssessmentService.analyzeDocument.mockResolvedValue({
      success: true,
      data: {
        _id: '673cf9010000000000000888',
        assessmentSource: 'document_upload',
        predictedDisease: 'Type 2 Diabetes & Cardiovascular Risk',
        riskScore: 74.0,
        riskCategory: 'High',
        predictionSource: 'scikit-learn+clinical-rules',
        assessmentDate: '2026-12-16T12:00:00.000Z',
        inputMetrics: {
          age: 42,
          bmi: 24.5,
          systolicBp: 146,
          diastolicBp: 92,
          fastingBloodSugar: 152,
          cholesterol: 185
        },
        documentMetadata: {
          files: [{ fileName: 'diagnosis-report.pdf', mimeType: 'application/pdf', sizeBytes: 32 }],
          extractedMedications: ['Metformin'],
          detectedConditions: ['Type 2 Diabetes'],
          extractedFields: ['systolicBp', 'diastolicBp', 'fastingBloodSugar'],
          assumedBaselineFields: ['bmi', 'cholesterol'],
          summary: 'Conditions noted: Type 2 Diabetes. Medications noted: Metformin.'
        },
        suggestedLabTests: [
          { testName: 'HbA1c (Glycated Hemoglobin)', purpose: 'Check 3-month glucose average.' }
        ],
        roadmap: {
          threeMonth: 'Weekly fasting glucose logs.',
          sixMonth: 'Repeat HbA1c.',
          oneYear: 'Annual metabolic checkup.'
        }
      }
    });

    render(
      <MemoryRouter>
        <RiskAssessment />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('No Risk Assessments Recorded Yet')).toBeInTheDocument();
    });

    const dropzone = screen.getByTestId('report-dropzone');
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [samplePdf] }
    });

    expect(screen.getByText('diagnosis-report.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Analyze Report & Predict Risk/i }));

    await waitFor(() => {
      expect(screen.getByText('74%')).toBeInTheDocument();
    });
    expect(screen.getByText('Metformin')).toBeInTheDocument();
    expect(screen.getByText('Type 2 Diabetes')).toBeInTheDocument();
    expect(riskAssessmentService.analyzeDocument).toHaveBeenCalledWith({
      patientProfileId: SELF_ID,
      files: [samplePdf]
    });
  });

  test('supports manual vitals entry tab submission', async () => {
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: { patientProfileId: SELF_ID, assessments: [], latestAssessment: null }
    });
    riskAssessmentService.createAssessment.mockResolvedValue({
      success: true,
      data: {
        _id: '673cf9010000000000000999',
        assessmentSource: 'manual',
        predictedDisease: 'Type 2 Diabetes & Cardiovascular Risk',
        riskScore: 68.5,
        riskCategory: 'High',
        predictionSource: 'scikit-learn+gemini',
        assessmentDate: '2026-12-15T12:00:00.000Z',
        inputMetrics: {
          bmi: 28.4,
          systolicBp: 142,
          diastolicBp: 90,
          fastingBloodSugar: 134,
          cholesterol: 220
        },
        suggestedLabTests: [
          { testName: 'HbA1c', purpose: 'Check 3-month glucose average.' }
        ],
        roadmap: {
          threeMonth: 'Weekly fasting glucose logs.',
          sixMonth: 'Repeat HbA1c.',
          oneYear: 'Annual metabolic checkup.'
        }
      }
    });

    render(
      <MemoryRouter>
        <RiskAssessment />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('No Risk Assessments Recorded Yet')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Manual Vitals/i }));

    fireEvent.change(screen.getByLabelText(/BMI/i), { target: { value: '28.4' } });
    fireEvent.change(screen.getByLabelText(/Fasting Sugar/i), { target: { value: '134' } });
    fireEvent.change(screen.getByLabelText(/Systolic BP/i), { target: { value: '142' } });
    fireEvent.change(screen.getByLabelText(/Diastolic BP/i), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText(/Total Cholesterol/i), { target: { value: '220' } });

    fireEvent.click(screen.getByRole('button', { name: /Run Risk Assessment/i }));

    await waitFor(() => {
      expect(screen.getByText('68.5%')).toBeInTheDocument();
    });
    expect(screen.getByText('HbA1c')).toBeInTheDocument();
  });

  test('renders Year 1-5 annual disease risk cards with calculated and unavailable horizons', async () => {
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: { patientProfileId: SELF_ID, assessments: [], latestAssessment: null }
    });
    documentService.getFiveYearRisk.mockResolvedValue({
      success: true,
      data: {
        report: {
          evaluatedAt: '2026-12-17T10:00:00.000Z',
          disclaimer: 'Absolute cumulative risk estimate only.',
          assessments: [
            {
              trackCode: 'A',
              categoryId: 'prediabetes_to_t2d',
              diseaseName: 'Prediabetes Progressing to Type 2 Diabetes',
              currentPatientStatus: 'Prediabetes Range',
              eligibilityStatus: 'eligible',
              modelName: 'ICMR-INDIAB / DPP Survival',
              modelVersion: 'T2D-Surv-2025-v2',
              riskMeasureType: 'Absolute Cumulative Risk (Risk(t) = 1 - S(t))',
              statusMessage: 'Calculated Year 1–5 cumulative risk.',
              annualPredictions: [
                { year: 1, label: 'Year 1', cumulativeRiskPct: 7.4, uncertaintyInterval: '5.9% – 8.9%', status: 'Calculated' },
                { year: 2, label: 'Year 2', cumulativeRiskPct: 14.2, uncertaintyInterval: '11.4% – 17.0%', status: 'Calculated' },
                { year: 3, label: 'Year 3', cumulativeRiskPct: 20.6, uncertaintyInterval: '16.5% – 24.7%', status: 'Calculated' },
                { year: 4, label: 'Year 4', cumulativeRiskPct: 26.5, uncertaintyInterval: '21.2% – 31.8%', status: 'Calculated' },
                { year: 5, label: 'Year 5', cumulativeRiskPct: 31.9, uncertaintyInterval: '25.5% – 38.3%', status: 'Calculated' }
              ],
              missingInputs: [],
              clinicalInterpretation: 'Cumulative risk increases over 5 years.'
            },
            {
              trackCode: 'C',
              categoryId: 'ckd_progression_kfre',
              diseaseName: 'Chronic Kidney Disease (CKD) Progression',
              currentPatientStatus: 'CKD G3–G5',
              eligibilityStatus: 'eligible',
              modelName: 'KFRE 4-Variable',
              modelVersion: 'Tangri-2016-4var-2yr-5yr',
              statusMessage: 'KFRE Year 2 = 3.2%, Year 5 = 9.8%.',
              annualPredictions: [
                { year: 1, label: 'Year 1', cumulativeRiskPct: null, status: 'Unavailable' },
                { year: 2, label: 'Year 2', cumulativeRiskPct: 3.2, status: 'Calculated' },
                { year: 3, label: 'Year 3', cumulativeRiskPct: null, status: 'Unavailable' },
                { year: 4, label: 'Year 4', cumulativeRiskPct: null, status: 'Unavailable' },
                { year: 5, label: 'Year 5', cumulativeRiskPct: 9.8, status: 'Calculated' }
              ],
              missingInputs: [],
              clinicalInterpretation: 'Intermediate years intentionally withheld.'
            }
          ]
        }
      }
    });

    render(
      <MemoryRouter>
        <RiskAssessment />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Year-by-Year Disease Risk Predictions')).toBeInTheDocument();
    });
    expect(screen.getByText('7.4%')).toBeInTheDocument();
    expect(screen.getByText('31.9%')).toBeInTheDocument();
    expect(screen.getByText('3.2%')).toBeInTheDocument();
    expect(screen.getByText('9.8%')).toBeInTheDocument();
    expect(screen.getAllByText('Unavailable').length).toBe(3);
  });
});
