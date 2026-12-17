import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  FileText,
  History,
  RefreshCw,
  ShieldAlert,
  Users
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import { documentService } from '../services/documentService';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const HORIZON_LABELS = {
  immediate: 'A. Immediate Attention',
  short_term: 'B. Short-Term Monitoring (1–4 Weeks)',
  three_month: 'C. Three-Month Plan',
  six_month: 'D. Six-Month Plan',
  twelve_month: 'E. Twelve-Month Preventive Care'
};

const PRIORITY_BADGE = {
  urgent: 'bg-red-50 text-red-800 border-red-200',
  high: 'bg-amber-50 text-amber-800 border-amber-200',
  medium: 'bg-ivory text-forest-dark border-ivory-dark',
  low: 'bg-emerald-50 text-emerald-800 border-emerald-200'
};

const HealthRoadmap = () => {
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};

  const [roadmap, setRoadmap] = useState(null);
  const [filter, setFilter] = useState('all'); // 'all' | 'upcoming' | 'completed' | 'overdue' | 'awaiting_approval'
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [updatingTaskId, setUpdatingTaskId] = useState(null);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadRoadmap = useCallback(async (targetPatientId) => {
    if (!targetPatientId) return;
    setIsLoading(true);
    setError('');
    setActionError('');
    try {
      const res = await documentService.getRoadmap(targetPatientId);
      if (!isMountedRef.current) return;
      if (res?.success && res?.data?.roadmap) {
        setRoadmap(res.data.roadmap);
      } else {
        setError('Unable to load dynamic health monitoring roadmap.');
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(err?.response?.data?.message || 'Unable to load health monitoring roadmap.');
    } finally {
      if (isMountedRef.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (patientLoading) {
      setIsLoading(true);
      return;
    }
    if (!selectedPatientId) {
      setRoadmap(null);
      setIsLoading(false);
      return;
    }
    loadRoadmap(selectedPatientId);
  }, [patientLoading, selectedPatientId, loadRoadmap]);

  const handleTaskAction = async (task, nextStatus, clinicianApproved = false) => {
    if (!selectedPatientId || !task?.taskId) return;
    setUpdatingTaskId(task.taskId);
    setActionError('');
    try {
      const res = await documentService.updateRoadmapTask({
        taskId: task.taskId,
        patientProfileId: selectedPatientId,
        completionStatus: nextStatus,
        clinicianApproved
      });
      if (res?.success && res?.data?.roadmap) {
        setRoadmap(res.data.roadmap);
      }
    } catch (err) {
      setActionError(err?.response?.data?.message || 'Failed to update roadmap task.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  if (patientLoading || isLoading) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-8 text-center" role="status">
        <p className="text-sm font-medium text-forest-dark">Loading dynamic monitoring roadmap...</p>
      </div>
    );
  }

  if (patientError && !selectedPatientId) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-red-200 p-6" role="alert">
        <p className="text-sm font-semibold text-red-800">{patientError}</p>
        {typeof refreshPatients === 'function' && (
          <button
            type="button"
            onClick={() => refreshPatients()}
            className="mt-3 bg-forest text-white text-xs px-4 py-2 rounded-lg"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  if (!selectedPatientId || !selectedPatient) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-8 text-center">
        <Users className="w-8 h-8 text-forest mx-auto mb-2" />
        <h2 className="text-base font-semibold text-forest-dark">No Active Patient Selected</h2>
        <p className="text-xs text-gray-500 mt-1">Select a patient profile in Family Management first.</p>
        <Link to="/family" className="inline-block mt-4 bg-forest text-white text-xs px-4 py-2 rounded-lg">
          Go to Family Management
        </Link>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-red-200 p-6 flex items-center justify-between" role="alert">
        <span className="text-xs text-red-700">{error}</span>
        <button
          type="button"
          onClick={() => loadRoadmap(selectedPatientId)}
          className="bg-forest text-white text-xs px-4 py-2 rounded-lg flex items-center gap-1"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      </div>
    );
  }

  const allTasks = Array.isArray(roadmap?.tasks) ? roadmap.tasks : [];
  const filteredTasks = allTasks.filter((t) => {
    if (filter === 'completed') return t.completionStatus === 'completed';
    if (filter === 'overdue') return t.completionStatus === 'overdue';
    if (filter === 'awaiting_approval') return t.approvalStatus === 'pending_clinician_approval';
    if (filter === 'upcoming') {
      return !['completed', 'cancelled'].includes(t.completionStatus);
    }
    return true;
  });

  const changeHistory = Array.isArray(roadmap?.changeHistory) ? [...roadmap.changeHistory].reverse() : [];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-sage-dark uppercase tracking-wider">
              Dynamic Preventive Care Plan · Version {roadmap?.version || 1}
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sage-light/30 border border-sage/60 text-forest-dark">
              {formatRelationship(selectedPatient.relationship)}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Health Monitoring Roadmap: {selectedPatient.name}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Automatically updates as new reports, lab trends, and prescriptions are added while preserving completed history.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/timeline"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-ivory border border-ivory-dark hover:border-sage-dark text-xs font-semibold text-forest"
          >
            <FileText className="w-4 h-4" />
            <span>Upload Report</span>
          </Link>
          <Link
            to="/risk-assessment"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-forest hover:bg-forest-dark text-white text-xs font-semibold"
          >
            <Activity className="w-4 h-4" />
            <span>5-Year Outlook</span>
          </Link>
        </div>
      </div>

      {actionError && (
        <div role="alert" className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'all', label: `All Activities (${allTasks.length})` },
          { id: 'upcoming', label: 'Upcoming' },
          { id: 'awaiting_approval', label: 'Awaiting Approval' },
          { id: 'completed', label: 'Completed' },
          { id: 'overdue', label: 'Overdue' }
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              filter === f.id
                ? 'bg-forest text-ivory border-forest'
                : 'bg-white text-forest-dark border-ivory-dark hover:bg-ivory'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Grouped Tasks by Horizon */}
      {filteredTasks.length === 0 ? (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-8 text-center">
          <CalendarCheck className="w-8 h-8 text-sage-dark mx-auto mb-2" />
          <p className="text-sm font-semibold text-forest-dark">No tasks match this filter</p>
        </div>
      ) : (
        Object.entries(HORIZON_LABELS).map(([bucket, heading]) => {
          const bucketTasks = filteredTasks.filter((t) => t.horizonBucket === bucket);
          if (bucketTasks.length === 0) return null;

          return (
            <section key={bucket} className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-forest-dark px-1">
                {heading}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {bucketTasks.map((task) => {
                  const isCompleted = task.completionStatus === 'completed';
                  const needsApproval =
                    task.requiresClinicianVerification && task.approvalStatus !== 'approved';

                  return (
                    <div
                      key={task.taskId}
                      className={`bg-white rounded-xl shadow-card border p-5 flex flex-col justify-between ${
                        isCompleted ? 'border-emerald-200 bg-emerald-50/20' : 'border-ivory-dark'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border uppercase ${
                              PRIORITY_BADGE[task.priority] || PRIORITY_BADGE.medium
                            }`}
                          >
                            {task.priority} · {task.monitoringInterval}
                          </span>
                          <span className="text-[11px] font-medium text-gray-500 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Due {new Date(task.recommendedDate).toLocaleDateString()}
                          </span>
                        </div>

                        <h3 className="text-sm font-bold text-forest-dark">{task.taskName}</h3>
                        <p className="text-xs text-gray-700 leading-relaxed">{task.clinicalReason}</p>
                        {task.patientInstructions && (
                          <p className="text-[11px] text-gray-600 bg-ivory-light p-2.5 rounded-lg border border-ivory-dark">
                            {task.patientInstructions}
                          </p>
                        )}
                        <p className="text-[10px] text-sage-dark">
                          Evidence: {task.evidenceSource}
                        </p>
                      </div>

                      <div className="pt-4 mt-4 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-forest-dark capitalize">
                          Status: {task.completionStatus.replace(/_/g, ' ')}
                        </span>

                        {!isCompleted && (
                          <div className="flex items-center gap-2">
                            {needsApproval && (
                              <button
                                type="button"
                                disabled={updatingTaskId === task.taskId}
                                onClick={() => handleTaskAction(task, 'approved', true)}
                                className="text-[11px] font-semibold px-2.5 py-1 rounded border border-sage text-forest hover:bg-ivory"
                              >
                                Confirm Clinician Approval
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={updatingTaskId === task.taskId}
                              onClick={() => handleTaskAction(task, 'completed', false)}
                              className="text-[11px] font-semibold px-3 py-1 rounded bg-forest hover:bg-forest-dark text-white flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Mark Completed</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}

      {/* Roadmap Change History */}
      {changeHistory.length > 0 && (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-gray-100">
            <History className="w-4 h-4 text-forest" />
            <h2 className="text-sm font-semibold text-forest-dark">Roadmap Version &amp; Change Log</h2>
          </div>
          <div className="space-y-2">
            {changeHistory.slice(0, 6).map((entry) => (
              <div key={entry.version} className="p-3 rounded-lg bg-ivory-light border border-ivory-dark text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-forest-dark">
                    v{entry.version} · {entry.trigger}
                  </span>
                  <span className="text-[11px] text-gray-500">
                    {new Date(entry.changedAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-gray-700 mt-1">{entry.summary}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default HealthRoadmap;
