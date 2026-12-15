import api from './api';

export const riskAssessmentService = {
  createAssessment: async ({ patientProfileId, inputMetrics }) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to run a risk assessment');
    }
    const res = await api.post('/risk-assessments', {
      patientProfileId,
      inputMetrics
    });
    return res.data;
  },

  getAssessments: async (patientProfileId, { signal } = {}) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to load risk assessments');
    }
    const res = await api.get('/risk-assessments', {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  deleteAssessment: async (assessmentId, patientProfileId) => {
    const res = await api.delete(`/risk-assessments/${assessmentId}`, {
      params: { patientProfileId }
    });
    return res.data;
  }
};
