import api from './api';

export const documentService = {
  uploadDocuments: async ({ patientProfileId, files, hospitalOrLabName = '', documentDate = '', category = '' }) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required');
    }
    const formData = new FormData();
    formData.append('patientProfileId', patientProfileId);
    if (hospitalOrLabName) formData.append('hospitalOrLabName', hospitalOrLabName);
    if (documentDate) formData.append('documentDate', documentDate);
    if (category) formData.append('category', category);
    for (const file of files) {
      formData.append('files', file);
    }

    const res = await api.post('/documents/upload', formData, { timeout: 45000 });
    return res.data;
  },

  getTimeline: async (patientProfileId, { signal } = {}) => {
    const res = await api.get('/documents/timeline', {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  verifyObservation: async ({ obsId, patientProfileId, value }) => {
    const res = await api.patch(`/documents/observations/${obsId}/verify`, {
      patientProfileId,
      ...(value !== undefined ? { value } : {})
    });
    return res.data;
  },

  getFiveYearRisk: async (patientProfileId, { signal } = {}) => {
    const res = await api.get('/documents/five-year-risk', {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  evaluateFiveYearRisk: async (patientProfileId) => {
    const res = await api.post('/documents/five-year-risk/evaluate', {
      patientProfileId
    });
    return res.data;
  },

  getRoadmap: async (patientProfileId, { signal } = {}) => {
    const res = await api.get('/documents/roadmap', {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  updateRoadmapTask: async ({ taskId, patientProfileId, completionStatus, patientNotes, clinicianApproved }) => {
    const res = await api.patch(`/documents/roadmap/tasks/${taskId}`, {
      patientProfileId,
      ...(completionStatus ? { completionStatus } : {}),
      ...(patientNotes !== undefined ? { patientNotes } : {}),
      ...(clinicianApproved !== undefined ? { clinicianApproved } : {})
    });
    return res.data;
  }
};
