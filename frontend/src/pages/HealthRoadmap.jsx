import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  FlaskConical,
  RefreshCw,
  Users
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const getRiskBadgeStyle = (category) => {
  if (category === 'High') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  if (category === 'Moderate') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-emerald-50 text-emerald-800 border-emerald-200';
};

const HealthRoadmap = () => {
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};

  const [assessments, setAssessments] = useState([]);
  const [selectedAssessment, setSelectedAssessment] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const isMountedRef = useRef(true);
  const activeRequestRef = useRef({ requestId: 0, patientId: null, controller: null });

  useEffect(() => {
    isMountedRef.current = true;
    const tracker = activeRequestRef.current;
    return () => {
      isMountedRef.current = false;
      tracker.controller?.abort();
    };
  }, []);

  const loadRoadmap = useCallback(async (targetPatientId) => {
    if (!targetPatientId) return;

    if (activeRequestRef.current.controller) {
      activeRequestRef.current.controller.abort();
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const requestId = activeRequestRef.current.requestId + 1;
    activeRequestRef.current = {
      requestId,
      patientId: targetPatientId,
      controller
    };

    setAssessments([]);
    setSelectedAssessment(null);
    setIsLoading(true);
    setError('');

    try {
      const res = await riskAssessmentService.getAssessments(
        targetPatientId,
        controller ? { signal: controller.signal } : {}
      );

      const isStale =
        !isMountedRef.current ||
        controller?.signal?.aborted ||
        activeRequestRef.current.requestId !== requestId ||
        activeRequestRef.current.patientId !== targetPatientId;

      if (isStale) return;

      if (res?.success && Array.isArray(res?.data?.assessments)) {
        setAssessments(res.data.assessments);
        setSelectedAssessment(res.data.assessments[0] || null);
      } else {
        setError('Unable to load health monitoring roadmap.');
      }
    } catch (err) {
      const isCanceledOrStale =
        !isMountedRef.current ||
        err?.name === 'AbortError' ||
        err?.name === 'CanceledError' ||
        err?.code === 'ERR_CANCELED' ||
        controller?.signal?.aborted ||
        activeRequestRef.current.requestId !== requestId ||
        activeRequestRef.current.patientId !== targetPatientId;

      if (isCanceledOrStale) return;

      setError(err?.response?.data?.message || 'Unable to load health monitoring roadmap.');
    } finally {
      if (
        isMountedRef.current &&
        !controller?.signal?.aborted &&
        activeRequestRef.current.requestId === requestId &&
        activeRequestRef.current.patientId === targetPatientId
      ) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (patientLoading) {
      setIsLoading(true);
      return;
    }

    if (!selectedPatientId) {
      setAssessments([]);
      setSelectedAssessment(null);
      setIsLoading(false);
      return;
    }

    loadRoadmap(selectedPatientId);
  }, [patientLoading, selectedPatientId, loadRoadmap]);

  if (patientLoading || isLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
        role="status"
      >
        <p className="text-sm font-medium text-forest-dark">Loading monitoring roadmap...</p>
      </div>
    );
  }

  if (patientError && !selectedPatientId) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8" role="alert">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">Failed to Load Roadmap</h2>
              <p className="text-xs text-red-700 mt-1">{patientError}</p>
            </div>
          </div>
          {typeof refreshPatients === 'function' && (
            <button
              type="button"
              onClick={() => refreshPatients()}
              className="bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!selectedPatientId || !selectedPatient) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
        <Users className="w-8 h-8 text-forest mx-auto mb-2" />
        <h2 className="text-base font-semibold text-forest-dark">No Active Patient Selected</h2>
        <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
          Select an active patient profile in Family Management to view their monitoring roadmap.
        </p>
        <Link
          to="/family"
          className="inline-flex items-center gap-2 mt-4 bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2 px-4 rounded-lg"
        >
          Go to Family Management
        </Link>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8" role="alert">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">Failed to Load Roadmap</h2>
              <p className="text-xs text-red-700 mt-1">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => loadRoadmap(selectedPatientId)}
            className="bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  const milestones = selectedAssessment?.roadmap
    ? [
        {
          horizon: '3 Months',
          subtitle: 'Immediate Habit & Metric Stabilization',
          action: selectedAssessment.roadmap.threeMonth,
          badge: 'Priority Phase'
        },
        {
          horizon: '6 Months',
          subtitle: 'Mid-Term Clinical Re-Evaluation',
          action: selectedAssessment.roadmap.sixMonth,
          badge: 'Follow-Up Lab Window'
        },
        {
          horizon: '1 Year',
          subtitle: 'Annual Longitudinal Preventive Review',
          action: selectedAssessment.roadmap.oneYear,
          badge: 'Annual Milestone'
        }
      ]
    : [];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-sage-dark uppercase tracking-wider">
              Preventive Care Plan
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sage-light/30 border border-sage/60 text-forest-dark">
              {formatRelationship(selectedPatient.relationship)}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Health Monitoring Roadmap: {selectedPatient.name}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Structured 3-month, 6-month, and 1-year preventive milestones tied to risk assessments.
          </p>
        </div>

        <Link
          to="/risk-assessment"
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-forest hover:bg-forest-dark text-white text-xs font-semibold transition-colors shrink-0"
        >
          <Activity className="w-4 h-4" />
          <span>New Risk Assessment</span>
        </Link>
      </div>

      {!selectedAssessment ? (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-10 text-center">
          <CalendarCheck className="w-9 h-9 text-sage-dark mx-auto mb-2.5" />
          <h2 className="text-base font-semibold text-forest-dark">
            No Personalized Roadmap Available Yet
          </h2>
          <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto leading-relaxed">
            Run a disease risk assessment for {selectedPatient.name} to generate a tailored
            3-month, 6-month, and 1-year preventive monitoring plan.
          </p>
          <Link
            to="/risk-assessment"
            className="inline-flex items-center gap-2 mt-4 bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2 px-4 rounded-lg"
          >
            Go to Disease Risk Assessment
          </Link>
        </div>
      ) : (
        <>
          {/* Assessment Context Switcher if multiple assessments */}
          <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-forest-dark">
                {selectedAssessment.predictedDisease}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Generated{' '}
                {selectedAssessment.assessmentDate
                  ? new Date(selectedAssessment.assessmentDate).toLocaleDateString()
                  : 'Recently'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${getRiskBadgeStyle(
                  selectedAssessment.riskCategory
                )}`}
              >
                {selectedAssessment.riskCategory} Risk · {selectedAssessment.riskScore}%
              </span>

              {assessments.length > 1 && (
                <select
                  aria-label="Select assessment snapshot"
                  value={selectedAssessment._id}
                  onChange={(e) => {
                    const found = assessments.find((a) => a._id === e.target.value);
                    if (found) setSelectedAssessment(found);
                  }}
                  className="px-3 py-1.5 text-xs rounded-lg border border-ivory-dark bg-ivory-light text-forest-dark focus:outline-none focus:ring-2 focus:ring-forest"
                >
                  {assessments.map((a, idx) => (
                    <option key={a._id} value={a._id}>
                      {idx === 0 ? 'Latest · ' : ''}
                      {a.assessmentDate
                        ? new Date(a.assessmentDate).toLocaleDateString()
                        : `Assessment #${idx + 1}`}{' '}
                      ({a.riskCategory} · {a.riskScore}%)
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* 3 / 6 / 12-Month Milestone Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            {milestones.map((m) => (
              <div
                key={m.horizon}
                className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-forest text-ivory text-xs font-semibold">
                      <Clock className="w-3.5 h-3.5" />
                      <span>{m.horizon}</span>
                    </span>
                    <span className="text-[11px] font-medium text-forest bg-sage-light/30 px-2 py-0.5 rounded">
                      {m.badge}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-forest-dark">{m.subtitle}</h2>
                  <p className="text-xs text-gray-600 mt-2 leading-relaxed">{m.action}</p>
                </div>

                <div className="pt-4 mt-4 border-t border-gray-100 flex items-center gap-1.5 text-[11px] text-sage-dark font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 text-forest" />
                  <span>Scheduled preventive milestone</span>
                </div>
              </div>
            ))}
          </div>

          {/* Recommended Lab Tests */}
          <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6">
            <div className="flex items-center gap-2 mb-3 pb-2.5 border-b border-gray-100">
              <FlaskConical className="w-4 h-4 text-forest" />
              <h2 className="text-sm font-semibold text-forest-dark">
                Diagnostic Lab Tests Tied to This Roadmap
              </h2>
            </div>

            {Array.isArray(selectedAssessment.suggestedLabTests) &&
            selectedAssessment.suggestedLabTests.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {selectedAssessment.suggestedLabTests.map((test, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark"
                  >
                    <p className="text-xs font-semibold text-forest-dark">{test.testName}</p>
                    <p className="text-[11px] text-gray-600 mt-1">{test.purpose}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-500">No diagnostic tests logged for this assessment.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default HealthRoadmap;
