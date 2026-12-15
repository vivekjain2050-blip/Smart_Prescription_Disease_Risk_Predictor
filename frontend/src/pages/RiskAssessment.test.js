import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RiskAssessment from './RiskAssessment';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

jest.mock('../services/riskAssessmentService', () => ({
  riskAssessmentService: {
    getAssessments: jest.fn(),
    createAssessment: jest.fn(),
    deleteAssessment: jest.fn()
  }
}));

const SELF_ID = '673cf9010000000000000011';

describe('RiskAssessment Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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

  test('renders empty state when no prior assessments exist and submits new assessment', async () => {
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: { patientProfileId: SELF_ID, assessments: [], latestAssessment: null }
    });
    riskAssessmentService.createAssessment.mockResolvedValue({
      success: true,
      data: {
        _id: '673cf9010000000000000999',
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
    expect(riskAssessmentService.createAssessment).toHaveBeenCalledWith({
      patientProfileId: SELF_ID,
      inputMetrics: {
        bmi: 28.4,
        systolicBp: 142,
        diastolicBp: 90,
        fastingBloodSugar: 134,
        cholesterol: 220,
        smoking: false,
        familyHistory: false
      }
    });
  });
});
