import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Pill,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  UploadCloud,
  Users,
  X
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import { usePatient } from '../services/PatientContext';
import { documentService } from '../services/documentService';

const ALLOWED_EXTS = new Set(['pdf', 'doc', 'docx', 'txt', 'csv', 'md', 'jpg', 'jpeg', 'png', 'webp', 'bmp']);

const MedicalTimeline = () => {
  const { selectedPatientId, selectedPatient, loading: patientLoading } = usePatient() || {};

  const [activeTab, setActiveTab] = useState('timeline'); // 'timeline' | 'trends' | 'medications'
  const [timelineData, setTimelineData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const [queuedFiles, setQueuedFiles] = useState([]);
  const [hospitalOrLabName, setHospitalOrLabName] = useState('');
  const [documentDate, setDocumentDate] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [selectedTrendKey, setSelectedTrendKey] = useState(null);

  const fileInputRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadTimeline = useCallback(async (patientId) => {
    if (!patientId) return;
    setIsLoading(true);
    setError('');
    try {
      const res = await documentService.getTimeline(patientId);
      if (!isMountedRef.current) return;
      if (res?.success && res?.data) {
        setTimelineData(res.data);
        if (res.data.parameterTrends?.length > 0) {
          setSelectedTrendKey((prev) => prev || res.data.parameterTrends[0].parameterKey);
        }
      } else {
        setError('Unable to load longitudinal medical timeline.');
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(err?.response?.data?.message || 'Unable to load longitudinal medical timeline.');
    } finally {
      if (isMountedRef.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (patientLoading) return;
    if (!selectedPatientId) {
      setTimelineData(null);
      setIsLoading(false);
      return;
    }
    setSelectedTrendKey(null);
    loadTimeline(selectedPatientId);
  }, [patientLoading, selectedPatientId, loadTimeline]);

  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    setUploadError('');
    setUploadNotice('');
    const valid = [];
    for (const f of incoming) {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      if (!ALLOWED_EXTS.has(ext)) {
        setUploadError(`Unsupported file '${f.name}'. Allowed: PDF, DOCX, DOC, JPEG, PNG, TXT.`);
        return;
      }
      valid.push(f);
    }
    setQueuedFiles((prev) => [...prev, ...valid].slice(0, 10));
  };

  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (isUploading || !selectedPatientId || queuedFiles.length === 0) return;

    setIsUploading(true);
    setUploadError('');
    setUploadNotice('');

    try {
      const res = await documentService.uploadDocuments({
        patientProfileId: selectedPatientId,
        files: queuedFiles,
        hospitalOrLabName,
        documentDate
      });

      if (res?.success && res?.data) {
        const results = res.data.results || [];
        const dupCount = results.filter((r) => r.duplicate).length;
        const newCount = results.length - dupCount;
        setUploadNotice(
          `Processed ${newCount} new document(s)${dupCount > 0 ? ` (${dupCount} duplicate skipped)` : ''}. Roadmap updated to v${res.data.roadmapVersion || 1}.`
        );
        setQueuedFiles([]);
        setHospitalOrLabName('');
        setDocumentDate('');
        await loadTimeline(selectedPatientId);
      }
    } catch (err) {
      setUploadError(err?.response?.data?.message || 'Failed to process uploaded documents.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleVerifyObservation = async (obsId) => {
    if (!selectedPatientId || !obsId) return;
    try {
      await documentService.verifyObservation({ obsId, patientProfileId: selectedPatientId });
      await loadTimeline(selectedPatientId);
    } catch (err) {
      setUploadError(err?.response?.data?.message || 'Unable to verify observation.');
    }
  };

  if (patientLoading || isLoading) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-8 text-center" role="status">
        <p className="text-sm font-medium text-forest-dark">Loading longitudinal medical record...</p>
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

  const documents = timelineData?.documents || [];
  const trends = timelineData?.parameterTrends || [];
  const medications = timelineData?.medications || [];
  const timelineEvents = timelineData?.timelineEvents || [];
  const activeTrend = trends.find((t) => t.parameterKey === selectedTrendKey) || trends[0] || null;

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold text-sage-dark uppercase tracking-wider">
            Unified Longitudinal Health Record
          </span>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Medical Timeline &amp; Multi-Report Intelligence: {selectedPatient.name}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            {documents.length} Document(s) · {trends.length} Tracked Parameter(s) · {medications.length} Medication Entry(s)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/risk-assessment"
            className="px-3.5 py-2 rounded-lg bg-ivory border border-ivory-dark hover:border-sage-dark text-xs font-semibold text-forest"
          >
            5-Year Risk Outlook
          </Link>
          <Link
            to="/roadmap"
            className="px-3.5 py-2 rounded-lg bg-forest hover:bg-forest-dark text-white text-xs font-semibold"
          >
            Dynamic Roadmap
          </Link>
        </div>
      </div>

      {/* Multi-Document Bulk Drag & Drop Uploader */}
      <form
        onSubmit={handleUploadSubmit}
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-forest-dark">
              Upload Multiple Reports &amp; Prescriptions
            </h2>
            <p className="text-[11px] text-gray-500">
              Drag &amp; drop up to 10 reports from different hospitals/dates (PDF, DOCX, DOC, JPEG/PNG, TXT). Duplicates are automatically detected.
            </p>
          </div>
        </div>

        {uploadError && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}
        {uploadNotice && (
          <div role="status" className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{uploadNotice}</span>
          </div>
        )}

        <div
          data-testid="timeline-dropzone"
          role="button"
          tabIndex={0}
          onDragEnter={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`rounded-xl border-2 border-dashed p-5 text-center cursor-pointer transition-colors ${
            isDragging ? 'border-forest bg-sage-light/25' : 'border-sage hover:border-forest bg-ivory-light/60'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.txt,.csv,.md,.jpg,.jpeg,.png,.webp,.bmp"
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <UploadCloud className="w-6 h-6 text-forest mx-auto mb-1.5" />
          <p className="text-xs font-semibold text-forest-dark">
            Drag &amp; drop medical reports or prescriptions here, or click to browse
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
              Hospital / Laboratory Name (Optional)
            </label>
            <input
              type="text"
              value={hospitalOrLabName}
              onChange={(e) => setHospitalOrLabName(e.target.value)}
              placeholder="e.g. Apollo Diagnostics"
              className="w-full px-3 py-2 text-xs rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
              Examination / Report Date (Optional — extracted if present)
            </label>
            <input
              type="date"
              value={documentDate}
              onChange={(e) => setDocumentDate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest"
            />
          </div>
        </div>

        {queuedFiles.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {queuedFiles.map((f, idx) => (
              <span
                key={`${f.name}-${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ivory border border-ivory-dark text-xs text-forest-dark"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{f.name}</span>
                <button
                  type="button"
                  onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-gray-400 hover:text-red-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isUploading || queuedFiles.length === 0}
            className="bg-forest hover:bg-forest-dark text-white text-xs font-semibold px-5 py-2.5 rounded-lg disabled:opacity-50"
          >
            {isUploading ? 'Processing Documents...' : `Upload & Analyze (${queuedFiles.length})`}
          </button>
        </div>
      </form>

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between">
          <span className="text-xs text-red-700">{error}</span>
          <button type="button" onClick={() => loadTimeline(selectedPatientId)} className="text-xs font-semibold text-forest flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'timeline', label: `Chronological Timeline (${timelineEvents.length})` },
          { id: 'trends', label: `Lab Trends & Conflicts (${trends.length})` },
          { id: 'medications', label: `Prescription Reconciliation (${medications.length})` }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              activeTab === tab.id
                ? 'bg-forest text-ivory border-forest'
                : 'bg-white text-forest-dark border-ivory-dark hover:bg-ivory'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Chronological Timeline */}
      {activeTab === 'timeline' && (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 space-y-3">
          {timelineEvents.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-6">
              No medical documents or prescriptions uploaded yet. Upload reports above to build the longitudinal timeline.
            </p>
          ) : (
            timelineEvents.map((ev) => (
              <div key={`${ev.eventType}-${ev.eventId}`} className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-white border border-ivory-dark flex items-center justify-center text-forest shrink-0">
                    {ev.eventType === 'medication' ? <Pill className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-forest-dark">{ev.title}</p>
                    <p className="text-[11px] text-gray-500">{ev.subtitle}</p>
                    {ev.summary && <p className="text-xs text-gray-700 mt-1">{ev.summary}</p>}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-forest-dark">
                    <Clock className="w-3 h-3" />
                    {ev.date ? new Date(ev.date).toLocaleDateString() : 'Date unknown'}
                  </span>
                  {ev.dateEstimated && (
                    <p className="text-[10px] text-amber-700">Upload date used (report date missing)</p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 2: Lab Trends & Conflict Detection */}
      {activeTab === 'trends' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white rounded-xl shadow-card border border-ivory-dark p-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 px-1">
              Tracked Clinical Parameters
            </h3>
            {trends.length === 0 ? (
              <p className="text-xs text-gray-500 py-4 text-center">No lab parameters extracted yet.</p>
            ) : (
              trends.map((t) => (
                <button
                  key={t.parameterKey}
                  type="button"
                  onClick={() => setSelectedTrendKey(t.parameterKey)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    activeTrend?.parameterKey === t.parameterKey
                      ? 'bg-ivory border-forest'
                      : 'bg-ivory-light/50 border-ivory-dark hover:bg-ivory-light'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-forest-dark">{t.parameterName}</span>
                    <span className="text-xs font-bold text-forest">
                      {t.latestValue} {t.unit}
                    </span>
                  </div>
                  <div className="flex items-center justify-between mt-1 text-[11px] text-gray-500">
                    <span>{t.latestStatus}</span>
                    <span className="inline-flex items-center gap-1">
                      {t.trendDirection === 'increasing' && <TrendingUp className="w-3 h-3 text-amber-700" />}
                      {t.trendDirection === 'decreasing' && <TrendingDown className="w-3 h-3 text-emerald-700" />}
                      {t.previousValue !== null ? `Prev: ${t.previousValue}` : 'Single reading'}
                    </span>
                  </div>
                  {t.hasConflicts && (
                    <p className="text-[10px] text-red-700 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Conflicting values detected across reports
                    </p>
                  )}
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-7 bg-white rounded-xl shadow-card border border-ivory-dark p-5 space-y-4">
            {activeTrend ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-forest-dark">{activeTrend.parameterName}</h3>
                    <p className="text-[11px] text-gray-500">
                      Reference: {activeTrend.referenceRangeText || 'Not specified'} · Trend: {activeTrend.trendDirection}
                    </p>
                  </div>
                  <span className="text-lg font-bold text-forest-dark">
                    {activeTrend.latestValue} {activeTrend.unit}
                  </span>
                </div>

                {activeTrend.history.length > 1 && (
                  <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={activeTrend.history.map((h) => ({
                          date: new Date(h.observedAt).toLocaleDateString(),
                          value: h.normalizedValue
                        }))}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E7E2D5" />
                        <XAxis dataKey="date" fontSize={11} />
                        <YAxis fontSize={11} />
                        <Tooltip />
                        <Line type="monotone" dataKey="value" stroke="#263B36" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}

                <div className="space-y-2">
                  {activeTrend.history.map((entry) => (
                    <div key={entry._id} className="p-3 rounded-lg bg-ivory-light border border-ivory-dark flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-forest-dark">
                          {entry.value} {entry.unit} · <span className="font-normal">{entry.status}</span>
                        </p>
                        <p className="text-[11px] text-gray-500">
                          {new Date(entry.observedAt).toLocaleDateString()} · {entry.hospitalOrLabName || entry.sourceFileName}
                        </p>
                        {entry.hasConflict && (
                          <p className="text-[11px] text-red-700 mt-0.5">{entry.conflictNote}</p>
                        )}
                      </div>
                      {entry.verifiedByUser ? (
                        <span className="text-[11px] font-semibold text-emerald-700">Verified</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleVerifyObservation(entry._id)}
                          className="text-[11px] font-semibold text-forest border border-sage px-2.5 py-1 rounded hover:bg-white"
                        >
                          Verify Value
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-xs text-gray-500 text-center py-8">Select a parameter to view longitudinal history.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Prescription Reconciliation */}
      {activeTab === 'medications' && (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 space-y-3">
          {medications.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-6">No prescriptions extracted yet.</p>
          ) : (
            medications.map((med) => (
              <div key={med._id} className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-forest-dark">{med.name}</span>
                    {med.dosage && <span className="text-xs text-gray-700">{med.dosage}</span>}
                    {med.frequency && <span className="text-[11px] text-gray-500">{med.frequency}</span>}
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-ivory-dark text-forest-dark capitalize">
                      {med.changeType?.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    {new Date(med.prescribedDate).toLocaleDateString()} · {med.prescribingDoctor || med.hospitalOrLabName || 'Prescription'}
                  </p>
                  {med.reconciliationNote && (
                    <p className="text-[11px] text-amber-800 mt-1">{med.reconciliationNote}</p>
                  )}
                  {med.missingDetails?.length > 0 && (
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      Missing details: {med.missingDetails.join(', ')} (requires clinician/patient confirmation)
                    </p>
                  )}
                </div>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white border border-sage text-forest-dark capitalize shrink-0">
                  {med.status?.replace('_', ' ')}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default MedicalTimeline;
