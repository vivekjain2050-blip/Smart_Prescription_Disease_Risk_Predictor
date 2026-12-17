import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  FileText,
  FlaskConical,
  HeartPulse,
  Image as ImageIcon,
  Pill,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  Users,
  X
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';
import { documentService } from '../services/documentService';

const ALLOWED_FILE_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'txt',
  'csv',
  'md',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'bmp'
]);
const MAX_UPLOAD_FILES = 5;
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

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

const formatFileSize = (bytes) => {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getFileKindInfo = (filename = '') => {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'webp', 'bmp'].includes(ext)) {
    return { label: ext.toUpperCase(), isImage: true };
  }
  return { label: ext ? ext.toUpperCase() : 'FILE', isImage: false };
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

  const [inputMode, setInputMode] = useState('upload'); // 'upload' | 'manual'
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);

  const [formData, setFormData] = useState(INITIAL_METRICS);
  const [fieldErrors, setFieldErrors] = useState({});
  const [assessments, setAssessments] = useState([]);
  const [activeAssessment, setActiveAssessment] = useState(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [fiveYearReport, setFiveYearReport] = useState(null);
  const [isEvaluatingFiveYear, setIsEvaluatingFiveYear] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const fileInputRef = useRef(null);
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
    setSelectedFiles([]);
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
    if (typeof documentService?.getFiveYearRisk === 'function') {
      documentService
        .getFiveYearRisk(selectedPatientId)
        .then((res) => {
          if (isMountedRef.current && res?.success) {
            setFiveYearReport(res.data?.report || null);
          }
        })
        .catch(() => {});
    }
  }, [patientLoading, selectedPatientId, fetchAssessments]);

  const handleEvaluateFiveYear = async () => {
    if (!selectedPatientId || isEvaluatingFiveYear) return;
    setIsEvaluatingFiveYear(true);
    try {
      const res = await documentService.evaluateFiveYearRisk(selectedPatientId);
      if (res?.success && res?.data?.report) {
        setFiveYearReport(res.data.report);
      }
    } catch (err) {
      setSubmitError(err?.response?.data?.message || 'Unable to evaluate 5-year disease progression.');
    } finally {
      setIsEvaluatingFiveYear(false);
    }
  };

  const addCandidateFiles = (incomingFileList) => {
    const incoming = Array.from(incomingFileList || []);
    if (incoming.length === 0) return;

    setSubmitError('');
    setSubmitSuccess('');

    const validAdditions = [];
    for (const file of incoming) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (!ALLOWED_FILE_EXTENSIONS.has(ext)) {
        setSubmitError(
          `Unsupported file '${file.name}'. Allowed: PDF, DOCX, DOC, JPEG, PNG, WEBP, TXT.`
        );
        return;
      }
      if (file.size === 0) {
        setSubmitError(`File '${file.name}' is empty.`);
        return;
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        setSubmitError(`File '${file.name}' exceeds the 10 MB limit.`);
        return;
      }
      validAdditions.push(file);
    }

    setSelectedFiles((prev) => {
      const combined = [...prev];
      for (const file of validAdditions) {
        const duplicate = combined.some(
          (existing) => existing.name === file.name && existing.size === file.size
        );
        if (!duplicate) {
          combined.push(file);
        }
      }
      if (combined.length > MAX_UPLOAD_FILES) {
        setSubmitError(`You can upload up to ${MAX_UPLOAD_FILES} files per analysis.`);
        return combined.slice(0, MAX_UPLOAD_FILES);
      }
      return combined;
    });
  };

  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      addCandidateFiles(e.dataTransfer.files);
    }
  };

  const handleFileInputChange = (e) => {
    if (e.target.files?.length) {
      addCandidateFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleRemoveFile = (indexToRemove) => {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    setSubmitError('');
  };

  const handleAnalyzeDocuments = async (e) => {
    e.preventDefault();
    if (isSubmitting || !selectedPatientId) return;

    if (selectedFiles.length === 0) {
      setSubmitError('Please drag and drop or browse at least one diagnosis report or prescription.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError('');
    setSubmitSuccess('');

    try {
      const res = await riskAssessmentService.analyzeDocument({
        patientProfileId: selectedPatientId,
        files: selectedFiles
      });

      if (res?.success && res?.data) {
        const created = res.data;
        setAssessments((prev) => [created, ...prev]);
        setActiveAssessment(created);
        setSelectedFiles([]);
        const scoreSummary =
          created.riskScore !== null && created.riskScore !== undefined
            ? `${created.riskCategory} Risk · ${created.riskScore}%`
            : created.riskCategory;
        setSubmitSuccess(
          `Report analyzed for ${selectedPatient?.name || 'patient'} (${scoreSummary}).`
        );
      } else {
        setSubmitError('Unexpected response while analyzing the uploaded report.');
      }
    } catch (err) {
      setSubmitError(
        err?.response?.data?.message ||
          'Unable to analyze the uploaded document(s). Please check the file format and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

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

  const handleManualSubmit = async (e) => {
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
        const scoreSummary =
          created.riskScore !== null && created.riskScore !== undefined
            ? `${created.riskCategory} Risk · ${created.riskScore}%`
            : created.riskCategory;
        setSubmitSuccess(
          `Risk assessment generated for ${selectedPatient?.name || 'patient'} (${scoreSummary}).`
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
    .filter((item) => typeof item.riskScore === 'number' && Number.isFinite(item.riskScore))
    .sort((a, b) => new Date(a.assessmentDate || 0) - new Date(b.assessmentDate || 0))
    .slice(-10)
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

  const docMeta = activeAssessment?.documentMetadata;
  const extractedFieldsSet = new Set(docMeta?.extractedFields || []);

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
              {profileResolvedAge !== null ? `${profileResolvedAge} yrs` : 'Auto-read from report'}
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

      {/* Main Grid: Input Panel (Upload or Manual) + Active Result */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        <div className="lg:col-span-5 bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6 space-y-4">
          {/* Mode Switcher Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-ivory border border-ivory-dark">
            <button
              type="button"
              onClick={() => {
                setInputMode('upload');
                setSubmitError('');
                setSubmitSuccess('');
              }}
              className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                inputMode === 'upload'
                  ? 'bg-forest text-ivory shadow-sm'
                  : 'text-forest-dark hover:bg-white/70'
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Upload Report / Rx</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setInputMode('manual');
                setSubmitError('');
                setSubmitSuccess('');
              }}
              className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                inputMode === 'manual'
                  ? 'bg-forest text-ivory shadow-sm'
                  : 'text-forest-dark hover:bg-white/70'
              }`}
            >
              <HeartPulse className="w-3.5 h-3.5" />
              <span>Manual Vitals</span>
            </button>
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

          {inputMode === 'upload' ? (
            <form onSubmit={handleAnalyzeDocuments} className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-forest-dark">
                  Upload Diagnosis Report or Prescription
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">
                  Drag and drop lab reports or prescriptions from your computer. Supports{' '}
                  <strong>PDF, DOCX, DOC, JPEG/PNG photos, and TXT</strong> (up to 5 files, 10 MB each).
                </p>
              </div>

              {/* Drag-and-Drop Zone */}
              <div
                data-testid="report-dropzone"
                role="button"
                tabIndex={0}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-forest bg-sage-light/25'
                    : 'border-sage hover:border-forest bg-ivory-light/70 hover:bg-ivory'
                }`}
              >
                <input
                  ref={fileInputRef}
                  data-testid="report-file-input"
                  type="file"
                  multiple
                  accept=".pdf,.doc,.docx,.txt,.csv,.md,.jpg,.jpeg,.png,.webp,.bmp,application/pdf,image/*"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
                <div className="w-11 h-11 rounded-full bg-white border border-ivory-dark flex items-center justify-center mx-auto mb-3 text-forest shadow-subtle">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <p className="text-xs sm:text-sm font-semibold text-forest-dark">
                  {isDragging
                    ? 'Drop your medical files here'
                    : 'Drag & drop diagnosis reports or prescriptions here'}
                </p>
                <p className="text-[11px] text-gray-500 mt-1">
                  or <span className="text-forest font-semibold underline">browse from device</span>
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                  {['PDF', 'DOCX / DOC', 'JPEG / PNG Photo', 'TXT'].map((fmt) => (
                    <span
                      key={fmt}
                      className="px-2 py-0.5 rounded bg-white border border-ivory-dark text-[10px] font-medium text-gray-600"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>
              </div>

              {/* Queued Files List */}
              {selectedFiles.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-forest-dark">
                    Ready to Analyze ({selectedFiles.length}/{MAX_UPLOAD_FILES})
                  </p>
                  <ul className="space-y-2">
                    {selectedFiles.map((file, idx) => {
                      const info = getFileKindInfo(file.name);
                      return (
                        <li
                          key={`${file.name}-${file.size}-${idx}`}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-ivory-light border border-ivory-dark"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-md bg-white border border-ivory-dark flex items-center justify-center text-forest shrink-0">
                              {info.isImage ? (
                                <ImageIcon className="w-4 h-4" />
                              ) : (
                                <FileText className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-forest-dark truncate">
                                {file.name}
                              </p>
                              <p className="text-[10px] text-gray-500">
                                {info.label} · {formatFileSize(file.size)}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(idx)}
                            aria-label={`Remove ${file.name}`}
                            className="p-1.5 text-gray-400 hover:text-red-600 rounded transition-colors"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || selectedFiles.length === 0}
                className="w-full min-h-[44px] bg-forest hover:bg-forest-dark text-white font-medium py-2.5 px-4 rounded-lg text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {isSubmitting
                    ? 'Extracting & Predicting Risk...'
                    : 'Analyze Report & Predict Risk'}
                </span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleManualSubmit} noValidate className="space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-gray-100">
                <HeartPulse className="w-4 h-4 text-forest" />
                <h2 className="text-sm font-semibold text-forest-dark">
                  Clinical Vitals &amp; Risk Factors
                </h2>
              </div>

              {requiresAgeInput && (
                <div>
                  <label
                    htmlFor="risk-age"
                    className="block text-xs font-semibold text-gray-700 mb-1"
                  >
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
                  <label
                    htmlFor="risk-bmi"
                    className="block text-xs font-semibold text-gray-700 mb-1"
                  >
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
                  {fieldErrors.bmi && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.bmi}</p>
                  )}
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
                  <label
                    htmlFor="risk-sbp"
                    className="block text-xs font-semibold text-gray-700 mb-1"
                  >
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
                  <label
                    htmlFor="risk-dbp"
                    className="block text-xs font-semibold text-gray-700 mb-1"
                  >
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
                <label
                  htmlFor="risk-chol"
                  className="block text-xs font-semibold text-gray-700 mb-1"
                >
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
          )}
        </div>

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
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-sage-dark">
                        Predicted Primary Risk Focus
                      </p>
                      <span className="px-2 py-0.5 rounded bg-ivory border border-ivory-dark text-[10px] font-semibold text-forest-dark">
                        {activeAssessment.assessmentSource === 'document_upload'
                          ? 'From Uploaded Report'
                          : 'Manual Vitals'}
                      </span>
                    </div>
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
                    {activeAssessment.riskScore !== null && activeAssessment.riskScore !== undefined && (
                      <span className="text-2xl sm:text-3xl font-bold text-forest-dark">
                        {activeAssessment.riskScore}%
                      </span>
                    )}
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${getRiskBadgeStyle(
                        activeAssessment.riskCategory
                      )}`}
                    >
                      {activeAssessment.riskCategory} Risk
                    </span>
                  </div>
                </div>

                {/* Document Extraction Insights */}
                {activeAssessment.assessmentSource === 'document_upload' && docMeta && (
                  <div className="mt-4 p-4 rounded-xl bg-ivory-light border border-ivory-dark space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-forest" />
                        <h3 className="text-xs font-semibold text-forest-dark">
                          Extracted Report &amp; Prescription Insights
                        </h3>
                      </div>
                      {Array.isArray(docMeta.files) && docMeta.files.length > 0 && (
                        <span className="text-[11px] text-gray-500">
                          {docMeta.files.map((f) => f.fileName).join(', ')}
                        </span>
                      )}
                    </div>

                    {docMeta.summary && (
                      <p className="text-xs text-gray-700 leading-relaxed">{docMeta.summary}</p>
                    )}

                    {/* Extracted vs Baseline Vitals */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {[
                        { key: 'bmi', label: 'BMI', val: activeAssessment.inputMetrics?.bmi },
                        {
                          key: 'systolicBp',
                          label: 'BP (mmHg)',
                          val:
                            activeAssessment.inputMetrics?.systolicBp != null &&
                            activeAssessment.inputMetrics?.diastolicBp != null
                              ? `${activeAssessment.inputMetrics.systolicBp}/${activeAssessment.inputMetrics.diastolicBp}`
                              : null
                        },
                        {
                          key: 'fastingBloodSugar',
                          label: 'FBS (mg/dL)',
                          val: activeAssessment.inputMetrics?.fastingBloodSugar
                        },
                        {
                          key: 'cholesterol',
                          label: 'Cholesterol',
                          val: activeAssessment.inputMetrics?.cholesterol
                        },
                        {
                          key: 'age',
                          label: 'Age',
                          val: activeAssessment.inputMetrics?.age
                        }
                      ].map((metric) => {
                        const hasVal = metric.val !== null && metric.val !== undefined && metric.val !== '';
                        const wasExtracted =
                          extractedFieldsSet.has(metric.key) ||
                          (metric.key === 'age' && profileResolvedAge !== null);
                        return (
                          <div
                            key={metric.key}
                            className="p-2 rounded-lg bg-white border border-ivory-dark"
                          >
                            <p className="text-[10px] text-gray-500">{metric.label}</p>
                            <p className="text-xs font-bold text-forest-dark">
                              {hasVal ? metric.val : 'Not supplied'}
                            </p>
                            <p className="text-[9px] text-sage-dark font-medium">
                              {!hasVal ? 'Missing' : wasExtracted ? 'Extracted' : 'Verified profile'}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    {/* Medications & Conditions */}
                    {(docMeta.extractedMedications?.length > 0 ||
                      docMeta.detectedConditions?.length > 0) && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(docMeta.detectedConditions || []).map((cond, i) => (
                          <span
                            key={`cond-${i}`}
                            className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 border border-amber-200 text-amber-900"
                          >
                            {cond}
                          </span>
                        ))}
                        {(docMeta.extractedMedications || []).map((med, i) => (
                          <span
                            key={`med-${i}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sage-light/30 border border-sage/60 text-forest-dark"
                          >
                            <Pill className="w-3 h-3" />
                            <span>{med}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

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
                Drag and drop {selectedPatient.name}&apos;s diagnosis report or prescription (PDF,
                DOCX, JPEG/PNG photo, or TXT) on the left to extract clinical indicators and generate
                a personalized risk assessment and 1-year preventive roadmap.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Year-by-Year (Year 1 - Year 5) Annual Disease Progression Outlook */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-sage-dark">
              Annual Survival &amp; Clinical Progression Engine (Year 1 – Year 5)
            </span>
            <h2 className="text-base sm:text-lg font-bold text-forest-dark">
              Year-by-Year Disease Risk Predictions
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Evaluated strictly from verified longitudinal records using survival models (Risk(t) = 1 - S(t)). Missing variables or unvalidated horizons are never interpolated.
            </p>
          </div>
          <button
            type="button"
            disabled={isEvaluatingFiveYear}
            onClick={handleEvaluateFiveYear}
            className="bg-forest hover:bg-forest-dark text-white text-xs font-semibold px-4 py-2 rounded-lg disabled:opacity-50 shrink-0"
          >
            {isEvaluatingFiveYear ? 'Evaluating Year 1–5...' : 'Evaluate Year 1–5 Progression'}
          </button>
        </div>

        {!fiveYearReport ? (
          <p className="text-xs text-gray-500">
            Upload medical reports in Medical Timeline or click &ldquo;Evaluate Year 1–5 Progression&rdquo; to assess all 6 independent disease tracks (Prediabetes, Diabetic Kidney, CKD KFRE, Cardiovascular, Hypertension, Dyslipidemia).
          </p>
        ) : (
          <div className="space-y-4">
            {fiveYearReport.disclaimer && (
              <p className="text-[11px] text-gray-600 bg-ivory-light p-3 rounded-lg border border-ivory-dark">
                {fiveYearReport.disclaimer}
              </p>
            )}

            {fiveYearReport.aiExplanation && (
              <div className="p-3.5 rounded-xl bg-sage-light/20 border border-sage text-xs text-forest-dark space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-forest" />
                  <span>AI Clinical Summary (Gemini)</span>
                </p>
                <p className="leading-relaxed">{fiveYearReport.aiExplanation}</p>
              </div>
            )}

            {/* Dynamic Reassessment Comparison with Previous Evaluation */}
            {Array.isArray(fiveYearReport.comparisonWithPrevious) &&
              fiveYearReport.comparisonWithPrevious.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1.5">
                  <p className="text-xs font-bold text-amber-900">
                    Changes Since Previous Assessment
                  </p>
                  {fiveYearReport.comparisonWithPrevious.map((c, idx) => (
                    <p key={idx} className="text-[11px] text-amber-900">
                      <strong>{c.diseaseName}:</strong> {c.reason}
                    </p>
                  ))}
                </div>
              )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {(fiveYearReport.assessments || []).map((item, idx) => {
                const rows = Array.isArray(item.annualPredictions) ? item.annualPredictions : [];
                const hasCalculatedPoints = rows.some(
                  (r) => r.status === 'Calculated' && r.cumulativeRiskPct !== null
                );

                return (
                  <article
                    key={item.categoryId || idx}
                    data-testid={`annual-card-${item.categoryId || idx}`}
                    className="p-4 sm:p-5 rounded-xl bg-ivory-light/60 border border-ivory-dark flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-sage-dark">
                            Track {item.trackCode || idx + 1} · {item.riskMeasureType || 'Clinical Assessment'}
                          </span>
                          <h3 className="text-sm font-bold text-forest-dark">
                            {item.diseaseName || item.diseaseOutcome}
                          </h3>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-ivory-dark text-forest-dark capitalize shrink-0">
                          {item.eligibilityStatus?.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="text-[11px] text-gray-600 space-y-0.5">
                        <p>
                          <strong>Current Status:</strong> {item.currentPatientStatus || item.riskBand}
                        </p>
                        <p>
                          <strong>Model:</strong> {item.modelName} ({item.modelVersion})
                        </p>
                        {item.evidenceSource && (
                          <p>
                            <strong>Evidence:</strong> {item.evidenceSource}
                          </p>
                        )}
                        {fiveYearReport.evaluatedAt && (
                          <p>
                            <strong>Prediction Date:</strong>{' '}
                            {new Date(fiveYearReport.evaluatedAt).toLocaleDateString()}
                          </p>
                        )}
                      </div>

                      <p className="text-xs text-gray-800 bg-white p-2.5 rounded-lg border border-ivory-dark">
                        {item.statusMessage}
                      </p>

                      {/* Year 1 - Year 5 Cumulative Risk Table */}
                      {rows.length > 0 && (
                        <div className="overflow-x-auto bg-white rounded-lg border border-ivory-dark">
                          <table className="w-full text-left text-[11px]">
                            <thead className="bg-ivory text-forest-dark border-b border-ivory-dark">
                              <tr>
                                <th className="py-1.5 px-2.5 font-semibold">Horizon</th>
                                <th className="py-1.5 px-2.5 font-semibold">Cumulative Risk</th>
                                <th className="py-1.5 px-2.5 font-semibold">Uncertainty</th>
                                <th className="py-1.5 px-2.5 font-semibold">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {rows.map((r) => (
                                <tr key={r.year}>
                                  <td className="py-1.5 px-2.5 font-medium text-forest-dark">
                                    {r.label}
                                  </td>
                                  <td className="py-1.5 px-2.5 font-bold text-forest-dark">
                                    {r.cumulativeRiskPct !== null && r.cumulativeRiskPct !== undefined
                                      ? `${r.cumulativeRiskPct}%`
                                      : '—'}
                                  </td>
                                  <td className="py-1.5 px-2.5 text-gray-500">
                                    {r.uncertaintyInterval || '—'}
                                  </td>
                                  <td className="py-1.5 px-2.5">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                        r.status === 'Calculated'
                                          ? 'bg-emerald-50 text-emerald-800'
                                          : 'bg-gray-100 text-gray-600'
                                      }`}
                                      title={r.note || ''}
                                    >
                                      {r.status}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Year 1 - Year 5 Line Chart (only real calculated outputs, no interpolation) */}
                      {hasCalculatedPoints && (
                        <div className="bg-white rounded-lg border border-ivory-dark p-3">
                          <p className="text-[10px] font-semibold text-gray-500 mb-1.5">
                            5-Year Cumulative Risk Trajectory (%)
                          </p>
                          <div className="h-32 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart
                                data={rows.map((r) => ({
                                  label: r.label,
                                  cumulativeRiskPct: r.cumulativeRiskPct
                                }))}
                                margin={{ top: 5, right: 10, left: -24, bottom: 0 }}
                              >
                                <CartesianGrid strokeDasharray="3 3" stroke="#E7E2D5" />
                                <XAxis dataKey="label" fontSize={10} />
                                <YAxis domain={[0, 'auto']} fontSize={10} />
                                <Tooltip />
                                <Line
                                  type="monotone"
                                  dataKey="cumulativeRiskPct"
                                  stroke="#263B36"
                                  strokeWidth={2}
                                  dot={{ r: 3 }}
                                  connectNulls={false}
                                />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      )}

                      {/* Risk Factors */}
                      {Array.isArray(item.riskFactors) && item.riskFactors.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {item.riskFactors.map((rf, rfIdx) => (
                            <span
                              key={rfIdx}
                              className="px-2 py-0.5 rounded-full bg-white border border-ivory-dark text-[10px] text-forest-dark"
                            >
                              {rf}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Provided Variables with Source & Date */}
                      {Array.isArray(item.providedVariables) && item.providedVariables.length > 0 && (
                        <div className="text-[10px] text-gray-600">
                          <strong>Verified Inputs:</strong>{' '}
                          {item.providedVariables
                            .map(
                              (pv) =>
                                `${pv.variable}=${pv.value}${pv.unit ? ` ${pv.unit}` : ''} (${pv.source}${
                                  pv.observedAt
                                    ? `, ${new Date(pv.observedAt).toLocaleDateString()}`
                                    : ''
                                })`
                            )
                            .join(' · ')}
                        </div>
                      )}

                      {/* Missing Variables */}
                      {Array.isArray(item.missingInputs) && item.missingInputs.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                          <p className="font-semibold">Missing Required Information:</p>
                          {item.missingInputs.map((m, mIdx) => (
                            <p key={mIdx}>
                              • <strong>{typeof m === 'string' ? m : m.variable}</strong>
                              {m.reason ? ` — ${m.reason}` : ''}
                              {m.action ? ` (${m.action})` : ''}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border-t border-ivory-dark pt-2.5 space-y-1 text-[10px] text-gray-600">
                      <p>
                        <strong>Clinical Interpretation:</strong> {item.clinicalInterpretation}
                      </p>
                      {Array.isArray(item.limitations) && item.limitations.length > 0 && (
                        <p className="text-gray-500">
                          <strong>Limitations:</strong> {item.limitations.join(' ')}
                        </p>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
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
                      <span className="px-2 py-0.5 rounded bg-ivory border border-ivory-dark text-[10px] text-gray-600">
                        {item.assessmentSource === 'document_upload' ? 'Document' : 'Manual'}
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
