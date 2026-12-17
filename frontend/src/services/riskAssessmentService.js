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

  analyzeDocument: async ({ patientProfileId, files }) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to analyze a clinical document');
    }
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('Please select or drop at least one diagnosis report or prescription file');
    }

    const formData = new FormData();
    formData.append('patientProfileId', patientProfileId);
    for (const file of files) {
      formData.append('files', file);
    }

    const res = await api.post('/risk-assessments/analyze-document', formData, {
      timeout: 35000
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
