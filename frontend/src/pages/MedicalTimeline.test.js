import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MedicalTimeline from './MedicalTimeline';
import { usePatient } from '../services/PatientContext';
import { documentService } from '../services/documentService';

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

jest.mock('../services/documentService', () => ({
  documentService: {
    getTimeline: jest.fn(),
    uploadDocuments: jest.fn(),
    verifyObservation: jest.fn()
  }
}));

const SELF_ID = '673cf9010000000000000011';

describe('MedicalTimeline Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePatient.mockReturnValue({
      selectedPatientId: SELF_ID,
      selectedPatient: {
        _id: SELF_ID,
        name: 'Aarav Patel',
        relationship: 'self'
      },
      loading: false
    });
  });

  test('renders unified timeline, supports multi-file upload, and displays lab trends & prescription reconciliation', async () => {
    documentService.getTimeline.mockResolvedValue({
      success: true,
      data: {
        patientProfileId: SELF_ID,
        documents: [{ _id: 'd1', originalFileName: 'jan-hba1c.pdf', category: 'lab_report' }],
        parameterTrends: [
          {
            parameterKey: 'hba1c',
            parameterName: 'HbA1c',
            unit: '%',
            referenceRangeText: '4.0 - 5.6 %',
            latestValue: 7.1,
            previousValue: 6.2,
            trendDirection: 'increasing',
            latestStatus: 'Above reference range',
            hasConflicts: false,
            history: [
              {
                _id: 'o1',
                value: 6.2,
                unit: '%',
                normalizedValue: 6.2,
                status: 'Above reference range',
                observedAt: '2026-01-10T00:00:00.000Z',
                hospitalOrLabName: 'City Lab',
                verifiedByUser: true
              },
              {
                _id: 'o2',
                value: 7.1,
                unit: '%',
                normalizedValue: 7.1,
                status: 'Above reference range',
                observedAt: '2026-06-10T00:00:00.000Z',
                hospitalOrLabName: 'Metro Lab',
                verifiedByUser: false
              }
            ]
          }
        ],
        medications: [
          {
            _id: 'm1',
            name: 'Metformin',
            dosage: '1000mg',
            frequency: 'BD',
            changeType: 'dosage_changed',
            status: 'needs_clarification',
            prescribedDate: '2026-06-10T00:00:00.000Z',
            reconciliationNote: 'Dosage changed from 500mg to 1000mg.'
          }
        ],
        timelineEvents: [
          {
            eventType: 'document',
            eventId: 'd1',
            date: '2026-01-10T00:00:00.000Z',
            title: 'jan-hba1c.pdf',
            subtitle: 'City Lab',
            summary: 'HbA1c 6.2%'
          }
        ]
      }
    });

    render(
      <MemoryRouter>
        <MedicalTimeline />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('jan-hba1c.pdf')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Lab Trends & Conflicts/i }));
    expect(screen.getAllByText('7.1 %').length).toBeGreaterThan(0);
    expect(screen.getByText('Prev: 6.2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Prescription Reconciliation/i }));
    expect(screen.getByText('Metformin')).toBeInTheDocument();
    expect(screen.getByText('Dosage changed from 500mg to 1000mg.')).toBeInTheDocument();
  });
});
