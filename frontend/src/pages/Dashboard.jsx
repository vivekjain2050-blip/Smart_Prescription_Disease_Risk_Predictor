import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../services/AuthContext';
import { usePatient } from '../services/PatientContext';
import { dashboardService } from '../services/authService';
import {
  FileText,
  AlertTriangle,
  Activity,
  CalendarCheck,
  Clock,
  HeartPulse,
  User,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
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

const formatGender = (gender) => {
  if (!gender || typeof gender !== 'string') return 'Not specified';
  return gender.charAt(0).toUpperCase() + gender.slice(1);
};

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const Dashboard = () => {
  const { user } = useAuth();
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};
  const location = useLocation();
  const statusBanner = location?.state?.successMessage || '';
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const isMountedRef = useRef(true);
  const activeRequestRef = useRef({ requestId: 0, patientId: null, controller: null });

  useEffect(() => {
    isMountedRef.current = true;
    const requestTracker = activeRequestRef.current;
    return () => {
      isMountedRef.current = false;
      requestTracker.controller?.abort();
    };
  }, []);

  const fetchSummaryForPatient = useCallback(
    async (targetPatientId) => {
      if (!targetPatientId) {
        return;
      }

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

      setSummary(null);
      setIsLoading(true);
      setError('');

      try {
        const data = await dashboardService.getSummary(
          targetPatientId,
          controller ? { signal: controller.signal } : {}
        );

        const isStale =
          !isMountedRef.current ||
          controller?.signal?.aborted ||
          activeRequestRef.current.requestId !== requestId ||
          activeRequestRef.current.patientId !== targetPatientId;

        if (isStale) {
          return;
        }

        if (data?.success && data?.data) {
          const responsePatientId = data.data?.patient?._id;
          if (responsePatientId && String(responsePatientId) !== String(targetPatientId)) {
            return;
          }
          setSummary(data.data);
        } else {
          setError('Unable to load dashboard summary. Please try again.');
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

        if (isCanceledOrStale) {
          return;
        }

        if (err?.response?.status === 404 && typeof refreshPatients === 'function') {
          refreshPatients();
          return;
        }

        setError(
          err.response?.data?.message || 'Unable to load dashboard summary. Please try again.'
        );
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
    },
    [refreshPatients]
  );

  useEffect(() => {
    if (patientLoading) {
      setSummary(null);
      setError('');
      setIsLoading(true);
      return;
    }

    if (!selectedPatientId) {
      if (activeRequestRef.current.controller) {
        activeRequestRef.current.controller.abort();
      }
      activeRequestRef.current = {
        requestId: activeRequestRef.current.requestId + 1,
        patientId: null,
        controller: null
      };
      setSummary(null);
      setIsLoading(false);
      return;
    }

    fetchSummaryForPatient(selectedPatientId);
  }, [patientLoading, selectedPatientId, fetchSummaryForPatient]);

  if (patientLoading || isLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-forest-dark">Loading patient dashboard...</p>
        <p className="text-xs text-gray-500 mt-1">
          Retrieving profile summary and health overview for the active patient.
        </p>
      </div>
    );
  }

  if (patientError && !selectedPatientId) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">Failed to Load Dashboard</h2>
              <p className="text-xs text-red-700 mt-1">{patientError}</p>
            </div>
          </div>
          {typeof refreshPatients === 'function' && (
            <button
              type="button"
              onClick={() => refreshPatients()}
              className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">Failed to Load Dashboard</h2>
              <p className="text-xs text-red-700 mt-1">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => fetchSummaryForPatient(selectedPatientId)}
            className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  if (!selectedPatientId || !summary) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
        <Users className="w-8 h-8 text-forest mx-auto mb-2" />
        <h2 className="text-base font-semibold text-forest-dark">No Active Patient Profile Selected</h2>
        <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
          Please select or restore an active family profile in Family Management to view dashboard health data.
        </p>
        <Link
          to="/family"
          className="inline-flex items-center gap-2 mt-4 bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2 px-4 rounded-lg transition-colors"
        >
          <span>Go to Family Management</span>
        </Link>
      </div>
    );
  }

  // Strictly source clinical identity & demographics from resolved PatientProfile (never account owner User).
  const activePatient = summary?.patient || {};
  const ownerSummary = summary?.user || user || {};
  const displayPatientName = activePatient.name || selectedPatient?.name || 'Patient';
  const displayRelationship = activePatient.relationship || selectedPatient?.relationship || 'other';
  const recentRecords = Array.isArray(summary?.recentRecords) ? summary.recentRecords : [];
  const latestRecordDate = recentRecords[0]?.recordDate
    ? new Date(recentRecords[0].recordDate).toLocaleDateString()
    : null;

  const hasAssessment =
    summary?.latestAssessment !== null &&
    summary?.latestAssessment !== undefined &&
    summary?.latestAssessment?.riskScore !== null &&
    summary?.latestAssessment?.riskScore !== undefined;

  const trendData = Array.isArray(summary?.riskTrend) ? summary.riskTrend : [];
  const roadmapItems = Array.isArray(summary?.healthRoadmapSummary)
    ? summary.healthRoadmapSummary
    : [];

  const statCards = [
    {
      title: 'Prescriptions Stored',
      value: summary?.stats?.totalPrescriptions ?? 0,
      label: 'Digital medical records',
      icon: FileText
    },
    {
      title: 'Lab Reports',
      value: summary?.stats?.totalLabReports ?? 0,
      label: 'Diagnostic results logged',
      icon: Activity
    },
    {
      title: 'Active Interactions',
      value: summary?.stats?.drugInteractionsDetected ?? 0,
      label: 'Medication alerts checked',
      icon: AlertTriangle
    },
    {
      title: 'Disease Risk Index',
      value: hasAssessment ? `${summary.latestAssessment.riskScore}%` : 'N/A',
      label: hasAssessment
        ? `${summary.latestAssessment.riskCategory || 'Assessed'} progression risk`
        : (summary?.assessmentStatus?.message || 'No assessment generated yet'),
      icon: HeartPulse
    }
  ];

  const allergiesText =
    Array.isArray(activePatient.allergies) && activePatient.allergies.length > 0
      ? activePatient.allergies.join(', ')
      : 'None recorded';

  const chronicText =
    Array.isArray(activePatient.chronicConditions) && activePatient.chronicConditions.length > 0
      ? activePatient.chronicConditions.join(', ')
      : 'None recorded';

  const formattedAgeOrDob =
    activePatient.age !== undefined && activePatient.age !== null
      ? `${activePatient.age} years`
      : activePatient.dateOfBirth
        ? new Date(activePatient.dateOfBirth).toLocaleDateString()
        : 'Not set';

  return (
    <div className="space-y-4 sm:space-y-6">
      {statusBanner && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm flex items-center gap-2.5 shadow-sm"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{statusBanner}</span>
        </div>
      )}

      {/* Welcome Banner */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
              Patient Overview
            </span>
            <span
              data-testid="dashboard-patient-relationship"
              className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sage-light/30 border border-sage/60 text-forest-dark"
            >
              {formatRelationship(displayRelationship)}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Welcome back, {displayPatientName}
          </h1>
          <p className="text-xs text-gray-500 mt-1 max-w-2xl leading-relaxed">
            Viewing health summary for <strong>{displayPatientName}</strong>
            {ownerSummary?.name ? ` (managed under account ${ownerSummary.name})` : ''}. Track medical history, drug safety checks, and preventive risk metrics.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 self-start sm:self-auto shrink-0 w-full sm:w-auto">
          <div className="px-3 py-1.5 rounded-lg bg-ivory text-xs font-medium text-forest-dark border border-ivory-dark flex items-center justify-center sm:justify-start gap-1.5">
            <Clock className="w-3.5 h-3.5 text-sage-dark shrink-0" />
            <span>
              {latestRecordDate
                ? `Latest record: ${latestRecordDate}`
                : 'No medical records uploaded yet'}
            </span>
          </div>
          <Link
            to="/family"
            className="px-3 py-1.5 rounded-lg bg-ivory-light hover:bg-ivory text-xs font-semibold text-forest border border-ivory-dark text-center transition-colors"
          >
            Switch Patient
          </Link>
        </div>
      </div>

      {/* Patient Profile Summary Card */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 mb-4 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-forest shrink-0" />
            <h2 className="text-sm font-semibold text-forest-dark">Patient Profile Summary</h2>
          </div>
          <Link
            to="/family"
            className="text-xs font-semibold text-forest hover:text-forest-dark hover:underline self-start sm:self-auto"
          >
            Manage Family Profiles
          </Link>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <div>
            <p className="text-[11px] font-medium text-gray-500">
              {activePatient.age !== undefined && activePatient.age !== null
                ? 'Age'
                : activePatient.dateOfBirth
                  ? 'Date of Birth'
                  : 'Age'}
            </p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5">
              {formattedAgeOrDob}
            </p>
          </div>

          <div>
            <p className="text-[11px] font-medium text-gray-500">Gender</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5">
              {formatGender(activePatient.gender)}
            </p>
          </div>

          <div>
            <p className="text-[11px] font-medium text-gray-500">Blood Group</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5">
              {activePatient.bloodGroup || 'Not set'}
            </p>
          </div>

          <div className="col-span-2 sm:col-span-1">
            <p className="text-[11px] font-medium text-gray-500">Allergies</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5 truncate" title={allergiesText}>
              {allergiesText}
            </p>
          </div>

          <div className="col-span-2 sm:col-span-2 lg:col-span-1">
            <p className="text-[11px] font-medium text-gray-500">Chronic Conditions</p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-0.5 truncate" title={chronicText}>
              {chronicText}
            </p>
          </div>
        </div>
      </div>

      {/* KPI Cards: 1 col on mobile, 2 col on tablet, 4 col on desktop */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {statCards.map((card, i) => {
          const Icon = card.icon;
          return (
            <div
              key={i}
              className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-5 flex flex-col justify-between min-h-[110px]"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-gray-600 truncate mr-2">{card.title}</span>
                <div className="w-8 h-8 rounded-lg bg-ivory flex items-center justify-center text-forest shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div>
                <p className="text-xl sm:text-2xl font-bold text-forest-dark tracking-tight">{card.value}</p>
                <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">{card.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Two Column Section: Health Risk Chart & Roadmap */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Risk Trend Chart */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 min-w-0 overflow-hidden flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4 pb-3 border-b border-gray-100">
            <div>
              <h2 className="text-sm font-semibold text-forest-dark">Health Risk Trend Indicator</h2>
              <p className="text-[11px] sm:text-xs text-gray-400">Assessed longitudinal disease risk</p>
            </div>
            <span
              className={`self-start sm:self-auto text-xs font-medium px-2.5 py-1 rounded-md border shrink-0 ${
                hasAssessment
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-ivory text-forest-dark border-ivory-dark'
              }`}
            >
              {hasAssessment
                ? `${summary.latestAssessment.riskCategory || 'Assessed'} Risk`
                : 'Assessment Pending'}
            </span>
          </div>

          <div className="h-60 sm:h-64 w-full min-w-0">
            {trendData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 10, right: 10, left: -22, bottom: 0 }}>
                  <defs>
                    <linearGradient id="riskGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#263B36" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#263B36" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E7E2D5" vertical={false} />
                  <XAxis dataKey="month" stroke="#8E9F86" fontSize={11} tickLine={false} />
                  <YAxis domain={[0, 100]} stroke="#8E9F86" fontSize={11} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '8px',
                      border: '1px solid #E7E2D5',
                      fontSize: '12px'
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="riskScore"
                    stroke="#263B36"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#riskGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full rounded-lg border border-dashed border-ivory-dark bg-ivory-light/50 flex flex-col items-center justify-center p-6 text-center">
                <Activity className="w-8 h-8 text-sage-dark mb-2" />
                <p className="text-sm font-medium text-forest-dark">
                  No Disease Risk Assessment Available
                </p>
                <p className="text-xs text-gray-500 mt-1 max-w-sm leading-relaxed">
                  {summary?.assessmentStatus?.message ||
                    'An actual risk prediction has not yet been generated. Longitudinal trends will appear once an ML assessment is completed.'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Health Monitoring Roadmap Preview */}
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-gray-100">
              <h2 className="text-sm font-semibold text-forest-dark">Monitoring Roadmap</h2>
              <CalendarCheck className="w-4 h-4 text-forest shrink-0" />
            </div>

            {roadmapItems.length > 0 ? (
              <div className="space-y-3.5 sm:space-y-4">
                {roadmapItems.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <span className="w-16 shrink-0 text-[10px] sm:text-[11px] font-semibold text-forest bg-sage-light/30 px-2 py-1 rounded text-center">
                      {item.interval}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-forest-dark">{item.task}</p>
                      {item.status && (
                        <p className="text-[11px] text-gray-500">{item.status}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-ivory-dark bg-ivory-light/50 p-5 text-center my-2">
                <CalendarCheck className="w-7 h-7 text-sage-dark mx-auto mb-2" />
                <p className="text-xs font-medium text-forest-dark">
                  No Personalized Roadmap Available
                </p>
                <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
                  {summary?.roadmapStatus?.message ||
                    'Preventive follow-up milestones will appear once a risk assessment is generated.'}
                </p>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-gray-100 mt-4 flex items-center justify-between gap-2">
            <Link
              to="/risk-assessment"
              className="text-[11px] font-semibold text-forest hover:underline"
            >
              Run Risk Assessment →
            </Link>
            <Link
              to="/roadmap"
              className="text-[11px] font-semibold text-forest hover:underline"
            >
              Full Roadmap →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
