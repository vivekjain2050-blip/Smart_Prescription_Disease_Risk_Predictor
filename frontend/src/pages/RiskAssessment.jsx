import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  FlaskConical,
  HeartPulse,
  RefreshCw,
  Sparkles,
  Trash2,
  Users
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const computeAgeFromDob = (dateOfBirth) => {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 && age <= 125 ? age : null;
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

const INITIAL_METRICS = {
  age: '',
  bmi: '',
  systolicBp: '',
  diastolicBp: '',
  fastingBloodSugar: '',
  cholesterol: '',
  smoking: false,
  familyHistory: false
};

const validateMetricsForm = (form, requiresAgeInput) => {
  const errors = {};

  if (requiresAgeInput) {
    const ageNum = Number(form.age);
    if (form.age === '' || !Number.isInteger(ageNum) || ageNum < 0 || ageNum > 125) {
      errors.age = 'Enter a whole number age between 0 and 125.';
    }
  }

  const bmi = Number(form.bmi);
  if (form.bmi === '' || !Number.isFinite(bmi) || bmi < 10 || bmi > 80) {
    errors.bmi = 'BMI must be between 10 and 80.';
  }

  const sbp = Number(form.systolicBp);
  if (form.systolicBp === '' || !Number.isFinite(sbp) || sbp < 60 || sbp > 260) {
    errors.systolicBp = 'Systolic BP must be between 60 and 260 mmHg.';
  }

  const dbp = Number(form.diastolicBp);
  if (form.diastolicBp === '' || !Number.isFinite(dbp) || dbp < 40 || dbp > 160) {
    errors.diastolicBp = 'Diastolic BP must be between 40 and 160 mmHg.';
  } else if (Number.isFinite(sbp) && dbp >= sbp) {
    errors.diastolicBp = 'Diastolic BP must be lower than systolic BP.';
  }

  const sugar = Number(form.fastingBloodSugar);
  if (form.fastingBloodSugar === '' || !Number.isFinite(sugar) || sugar < 40 || sugar > 600) {
    errors.fastingBloodSugar = 'Fasting blood sugar must be between 40 and 600 mg/dL.';
  }

  const chol = Number(form.cholesterol);
  if (form.cholesterol === '' || !Number.isFinite(chol) || chol < 80 || chol > 600) {
    errors.cholesterol = 'Cholesterol must be between 80 and 600 mg/dL.';
  }

  return errors;
};

const RiskAssessment = () => {
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};

  const [formData, setFormData] = useState(INITIAL_METRICS);
  const [fieldErrors, setFieldErrors] = useState({});
  const [assessments, setAssessments] = useState([]);
  const [activeAssessment, setActiveAssessment] = useState(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const isMountedRef = useRef(true);
  const activeRequestRef = useRef({ requestId: 0, patientId: null, controller: null });

  const profileResolvedAge =
    selectedPatient?.age !== undefined && selectedPatient?.age !== null
      ? selectedPatient.age
      : computeAgeFromDob(selectedPatient?.dateOfBirth);

  const requiresAgeInput = profileResolvedAge === null;

  useEffect(() => {
    isMountedRef.current = true;
    const tracker = activeRequestRef.current;
    return () => {
      isMountedRef.current = false;
      tracker.controller?.abort();
    };
  }, []);

  const fetchAssessments = useCallback(async (targetPatientId) => {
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
    setActiveAssessment(null);
    setIsLoadingHistory(true);
    setHistoryError('');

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
        setActiveAssessment(res.data.assessments[0] || null);
      } else {
        setHistoryError('Unable to load disease risk assessments. Please try again.');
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

      setHistoryError(
        err?.response?.data?.message || 'Unable to load risk assessment history. Please try again.'
      );
    } finally {
      if (
        isMountedRef.current &&
        !controller?.signal?.aborted &&
        activeRequestRef.current.requestId === requestId &&
        activeRequestRef.current.patientId === targetPatientId
      ) {
        setIsLoadingHistory(false);
      }
    }
  }, []);

  useEffect(() => {
    setFormData(INITIAL_METRICS);
    setFieldErrors({});
    setSubmitError('');
    setSubmitSuccess('');

    if (patientLoading) {
      setIsLoadingHistory(true);
      return;
    }

    if (!selectedPatientId) {
      setAssessments([]);
      setActiveAssessment(null);
      setIsLoadingHistory(false);
      return;
    }

    fetchAssessments(selectedPatientId);
  }, [patientLoading, selectedPatientId, fetchAssessments]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: '' }));
    }
    if (submitError) setSubmitError('');
    if (submitSuccess) setSubmitSuccess('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || !selectedPatientId) return;

    const errors = validateMetricsForm(formData, requiresAgeInput);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setSubmitError('Please fix the highlighted clinical inputs.');
      return;
    }

    const inputMetrics = {
      bmi: Number(formData.bmi),
      systolicBp: Number(formData.systolicBp),
      diastolicBp: Number(formData.diastolicBp),
      fastingBloodSugar: Number(formData.fastingBloodSugar),
      cholesterol: Number(formData.cholesterol),
      smoking: Boolean(formData.smoking),
      familyHistory: Boolean(formData.familyHistory)
    };

    if (requiresAgeInput) {
      inputMetrics.age = Number(formData.age);
    }

    setIsSubmitting(true);
    setSubmitError('');
    setSubmitSuccess('');

    try {
      const res = await riskAssessmentService.createAssessment({
        patientProfileId: selectedPatientId,
        inputMetrics
      });

      if (res?.success && res?.data) {
        const created = res.data;
        setAssessments((prev) => [created, ...prev]);
        setActiveAssessment(created);
        setSubmitSuccess(
          `Risk assessment generated for ${selectedPatient?.name || 'patient'} (${created.riskCategory} Risk · ${created.riskScore}%).`
        );
      } else {
        setSubmitError('Unexpected response while saving the risk assessment.');
      }
    } catch (err) {
      setSubmitError(
        err?.response?.data?.message ||
          'Unable to generate risk assessment right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteAssessment = async (assessmentId) => {
    if (!selectedPatientId || !assessmentId) return;
    try {
      const res = await riskAssessmentService.deleteAssessment(assessmentId, selectedPatientId);
      if (res?.success) {
        setAssessments((prev) => {
          const next = prev.filter((item) => item._id !== assessmentId);
          if (activeAssessment?._id === assessmentId) {
            setActiveAssessment(next[0] || null);
          }
          return next;
        });
      }
    } catch (err) {
      setSubmitError(
        err?.response?.data?.message || 'Unable to delete assessment. Please try again.'
      );
    }
  };

  if (patientLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
        role="status"
      >
        <p className="text-sm font-medium text-forest-dark">Loading patient context...</p>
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
              <h2 className="text-sm font-semibold text-red-800">Unable to Load Patient Context</h2>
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
          Select an active patient profile in Family Management before running a disease risk assessment.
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

  const trendData = [...assessments]
    .slice(0, 10)
    .reverse()
    .map((item, idx) => ({
      date: item.assessmentDate
        ? new Date(item.assessmentDate).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric'
          })
        : `#${idx + 1}`,
      riskScore: item.riskScore
    }));

  const inputClass = (hasErr) =>
    `w-full px-3.5 py-2.5 text-sm rounded-lg border focus:outline-none focus:ring-2 focus:ring-forest bg-white transition ${
      hasErr ? 'border-red-400 focus:ring-red-500' : 'border-gray-200'
    }`;

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Patient Context Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-sage-dark uppercase tracking-wider">
              ML Disease Risk Predictor
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sage-light/30 border border-sage/60 text-forest-dark">
              {formatRelationship(selectedPatient.relationship)}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Disease Risk Assessment: {selectedPatient.name}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Age:{' '}
            <strong>
              {profileResolvedAge !== null ? `${profileResolvedAge} yrs` : 'Not set on profile'}
            </strong>{' '}
            · Gender:{' '}
            <strong className="capitalize">{selectedPatient.gender || 'other'}</strong>
            {Array.isArray(selectedPatient.chronicConditions) &&
              selectedPatient.chronicConditions.length > 0 && (
                <>
                  {' '}
                  · Conditions:{' '}
                  <strong>{selectedPatient.chronicConditions.join(', ')}</strong>
                </>
              )}
          </p>
        </div>

        <Link
          to="/roadmap"
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-ivory border border-ivory-dark hover:border-sage-dark text-xs font-semibold text-forest transition-colors shrink-0"
        >
          <CalendarCheck className="w-4 h-4" />
          <span>View Health Roadmap</span>
        </Link>
      </div>

      {/* Main Grid: Input Form + Active Result */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        {/* Form Card */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="lg:col-span-5 bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
            <HeartPulse className="w-4 h-4 text-forest" />
            <h2 className="text-sm font-semibold text-forest-dark">
              Clinical Vitals &amp; Risk Factors
            </h2>
          </div>

          {submitError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {submitSuccess && (
            <div
              role="status"
              className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{submitSuccess}</span>
            </div>
          )}

          {requiresAgeInput && (
            <div>
              <label htmlFor="risk-age" className="block text-xs font-semibold text-gray-700 mb-1">
                Patient Age (Years) <span className="text-red-600">*</span>
              </label>
              <input
                id="risk-age"
                type="number"
                name="age"
                value={formData.age}
                onChange={handleChange}
                min="0"
                max="125"
                placeholder="e.g. 45"
                className={inputClass(Boolean(fieldErrors.age))}
              />
              {fieldErrors.age ? (
                <p className="text-xs text-red-600 mt-1">{fieldErrors.age}</p>
              ) : (
                <p className="text-[11px] text-gray-400 mt-1">
                  Age is not set on this patient profile yet.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="risk-bmi" className="block text-xs font-semibold text-gray-700 mb-1">
                BMI (kg/m²) <span className="text-red-600">*</span>
              </label>
              <input
                id="risk-bmi"
                type="number"
                step="0.1"
                name="bmi"
                value={formData.bmi}
                onChange={handleChange}
                placeholder="e.g. 26.4"
                className={inputClass(Boolean(fieldErrors.bmi))}
              />
              {fieldErrors.bmi && <p className="text-xs text-red-600 mt-1">{fieldErrors.bmi}</p>}
            </div>

            <div>
              <label
                htmlFor="risk-sugar"
                className="block text-xs font-semibold text-gray-700 mb-1"
              >
                Fasting Sugar (mg/dL) <span className="text-red-600">*</span>
              </label>
              <input
                id="risk-sugar"
                type="number"
                step="1"
                name="fastingBloodSugar"
                value={formData.fastingBloodSugar}
                onChange={handleChange}
                placeholder="e.g. 114"
                className={inputClass(Boolean(fieldErrors.fastingBloodSugar))}
              />
              {fieldErrors.fastingBloodSugar && (
                <p className="text-xs text-red-600 mt-1">{fieldErrors.fastingBloodSugar}</p>
              )}
            </div>

            <div>
              <label htmlFor="risk-sbp" className="block text-xs font-semibold text-gray-700 mb-1">
                Systolic BP (mmHg) <span className="text-red-600">*</span>
              </label>
              <input
                id="risk-sbp"
                type="number"
                step="1"
                name="systolicBp"
                value={formData.systolicBp}
                onChange={handleChange}
                placeholder="e.g. 132"
                className={inputClass(Boolean(fieldErrors.systolicBp))}
              />
              {fieldErrors.systolicBp && (
                <p className="text-xs text-red-600 mt-1">{fieldErrors.systolicBp}</p>
              )}
            </div>

            <div>
              <label htmlFor="risk-dbp" className="block text-xs font-semibold text-gray-700 mb-1">
                Diastolic BP (mmHg) <span className="text-red-600">*</span>
              </label>
              <input
                id="risk-dbp"
                type="number"
                step="1"
                name="diastolicBp"
                value={formData.diastolicBp}
                onChange={handleChange}
                placeholder="e.g. 84"
                className={inputClass(Boolean(fieldErrors.diastolicBp))}
              />
              {fieldErrors.diastolicBp && (
                <p className="text-xs text-red-600 mt-1">{fieldErrors.diastolicBp}</p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="risk-chol" className="block text-xs font-semibold text-gray-700 mb-1">
              Total Cholesterol (mg/dL) <span className="text-red-600">*</span>
            </label>
            <input
              id="risk-chol"
              type="number"
              step="1"
              name="cholesterol"
              value={formData.cholesterol}
              onChange={handleChange}
              placeholder="e.g. 205"
              className={inputClass(Boolean(fieldErrors.cholesterol))}
            />
            {fieldErrors.cholesterol && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.cholesterol}</p>
            )}
          </div>

          <div className="pt-1 space-y-2.5">
            <label className="flex items-center gap-2.5 text-xs font-medium text-forest-dark cursor-pointer">
              <input
                type="checkbox"
                name="smoking"
                checked={formData.smoking}
                onChange={handleChange}
                className="w-4 h-4 rounded border-gray-300 text-forest focus:ring-forest"
              />
              <span>Current tobacco / smoking habit</span>
            </label>

            <label className="flex items-center gap-2.5 text-xs font-medium text-forest-dark cursor-pointer">
              <input
                type="checkbox"
                name="familyHistory"
                checked={formData.familyHistory}
                onChange={handleChange}
                className="w-4 h-4 rounded border-gray-300 text-forest focus:ring-forest"
              />
              <span>Family history of diabetes or cardiovascular disease</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full min-h-[44px] bg-forest hover:bg-forest-dark text-white font-medium py-2.5 px-4 rounded-lg text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4" />
            <span>{isSubmitting ? 'Analyzing Health Risk...' : 'Run Risk Assessment'}</span>
          </button>
        </form>

        {/* Active Result Panel */}
        <div className="lg:col-span-7 space-y-5">
          {isLoadingHistory ? (
            <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 text-center">
              <p className="text-sm font-medium text-forest-dark">
                Loading assessment results...
              </p>
            </div>
          ) : historyError ? (
            <div className="bg-white rounded-xl shadow-card border border-red-200 p-6" role="alert">
              <p className="text-sm font-semibold text-red-800">Failed to Load Assessments</p>
              <p className="text-xs text-red-700 mt-1">{historyError}</p>
            </div>
          ) : activeAssessment ? (
            <>
              <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-gray-100">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-sage-dark">
                      Predicted Primary Risk Focus
                    </p>
                    <h2 className="text-base sm:text-lg font-bold text-forest-dark mt-0.5">
                      {activeAssessment.predictedDisease}
                    </h2>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      Assessed{' '}
                      {activeAssessment.assessmentDate
                        ? new Date(activeAssessment.assessmentDate).toLocaleString()
                        : 'Recently'}
                      {activeAssessment.predictionSource
                        ? ` · Engine: ${activeAssessment.predictionSource}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="text-2xl sm:text-3xl font-bold text-forest-dark">
                      {activeAssessment.riskScore}%
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${getRiskBadgeStyle(
                        activeAssessment.riskCategory
                      )}`}
                    >
                      {activeAssessment.riskCategory} Risk
                    </span>
                  </div>
                </div>

                {/* Suggested Diagnostic Lab Tests */}
                <div className="mt-4">
                  <div className="flex items-center gap-2 mb-3">
                    <FlaskConical className="w-4 h-4 text-forest" />
                    <h3 className="text-sm font-semibold text-forest-dark">
                      Recommended Diagnostic Lab Tests
                    </h3>
                  </div>

                  {Array.isArray(activeAssessment.suggestedLabTests) &&
                  activeAssessment.suggestedLabTests.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {activeAssessment.suggestedLabTests.map((test, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark"
                        >
                          <p className="text-xs font-semibold text-forest-dark">{test.testName}</p>
                          <p className="text-[11px] text-gray-600 mt-1 leading-relaxed">
                            {test.purpose}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-500">No additional lab tests suggested.</p>
                  )}
                </div>

                <div className="mt-5 pt-4 border-t border-gray-100 flex items-center justify-between">
                  <p className="text-[11px] text-gray-500">
                    For educational risk screening only. Always confirm with a licensed physician.
                  </p>
                  <Link
                    to="/roadmap"
                    className="text-xs font-semibold text-forest hover:underline shrink-0 ml-3"
                  >
                    Open Full Roadmap →
                  </Link>
                </div>
              </div>

              {trendData.length > 1 && (
                <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5">
                  <h3 className="text-sm font-semibold text-forest-dark mb-3">
                    Risk Score Progression
                  </h3>
                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={trendData} margin={{ top: 8, right: 10, left: -24, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E7E2D5" vertical={false} />
                        <XAxis dataKey="date" stroke="#8E9F86" fontSize={11} tickLine={false} />
                        <YAxis domain={[0, 100]} stroke="#8E9F86" fontSize={11} tickLine={false} />
                        <Tooltip />
                        <Area
                          type="monotone"
                          dataKey="riskScore"
                          stroke="#263B36"
                          strokeWidth={2}
                          fill="#A8B8A0"
                          fillOpacity={0.25}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
              <Activity className="w-8 h-8 text-sage-dark mx-auto mb-2" />
              <h2 className="text-base font-semibold text-forest-dark">
                No Risk Assessments Recorded Yet
              </h2>
              <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto leading-relaxed">
                Enter {selectedPatient.name}&apos;s clinical vitals on the left to compute an ML-based
                disease risk index, diagnostic test recommendations, and a 1-year preventive roadmap.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Assessment History Table */}
      {assessments.length > 0 && (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-forest-dark mb-3">
            Saved Assessment History ({assessments.length})
          </h2>
          <div className="divide-y divide-gray-100">
            {assessments.map((item) => {
              const isSelected = activeAssessment?._id === item._id;
              return (
                <div
                  key={item._id}
                  className={`py-3 px-3 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isSelected ? 'bg-ivory-light' : 'hover:bg-ivory-light/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveAssessment(item)}
                    className="text-left flex-1 min-w-0"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-forest-dark">
                        {item.predictedDisease}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getRiskBadgeStyle(
                          item.riskCategory
                        )}`}
                      >
                        {item.riskCategory} · {item.riskScore}%
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      {item.assessmentDate
                        ? new Date(item.assessmentDate).toLocaleDateString()
                        : 'Recent'}{' '}
                      · BMI {item.inputMetrics?.bmi} · BP {item.inputMetrics?.systolicBp}/
                      {item.inputMetrics?.diastolicBp} · FBS {item.inputMetrics?.fastingBloodSugar} mg/dL
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteAssessment(item._id)}
                    aria-label="Delete risk assessment"
                    className="self-start sm:self-center p-2 text-gray-400 hover:text-red-600 rounded-lg transition-colors"
                    title="Delete assessment"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default RiskAssessment;
