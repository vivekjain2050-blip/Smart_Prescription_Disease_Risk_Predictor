/**
 * Dynamic Personalized Health Monitoring Roadmap Engine
 *
 * Rules:
 * - Generates individualized tasks from verified observations, longitudinal trends,
 *   existing conditions, medications, and 5-year risk assessments.
 * - Preserves completed tasks and historical roadmap versions.
 * - Records explicit changeHistory explaining what changed and why.
 * - Never schedules arbitrary intervals without clinical justification/evidence source.
 */

const addDays = (baseDate, days) => {
  const d = new Date(baseDate);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

const computeLatestAndTrend = (observations) => {
  const byParam = new Map();
  for (const obs of observations) {
    if (!obs || !obs.parameterKey) continue;
    if (!byParam.has(obs.parameterKey)) {
      byParam.set(obs.parameterKey, []);
    }
    byParam.get(obs.parameterKey).push(obs);
  }

  const summary = {};
  for (const [key, list] of byParam.entries()) {
    const sorted = [...list].sort(
      (a, b) => new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime()
    );
    const latest = sorted[0];
    const previous = sorted[1] || null;
    let direction = 'single_reading';
    if (previous) {
      const diff = Number(latest.normalizedValue) - Number(previous.normalizedValue);
      if (Math.abs(diff) < 0.01) direction = 'stable';
      else direction = diff > 0 ? 'increasing' : 'decreasing';
    }
    summary[key] = { latest, previous, direction, count: sorted.length };
  }
  return summary;
};

const buildDesiredTasks = ({
  patientProfile,
  observations = [],
  medications = [],
  conditions = [],
  fiveYearReport = null
}) => {
  const now = new Date();
  const tasks = [];
  const paramMap = computeLatestAndTrend(observations);
  const conditionText = [
    ...(Array.isArray(patientProfile?.chronicConditions) ? patientProfile.chronicConditions : []),
    ...conditions
  ]
    .join(' ')
    .toLowerCase();

  const hasDiabetes = /diabetes|t2dm/.test(conditionText);
  const hasHypertension = /hypertension|htn/.test(conditionText);

  // 1. Immediate / Urgent tasks for critical observations
  const criticalObs = observations.filter(
    (o) => o.status === 'Critical result requiring urgent review'
  );
  if (criticalObs.length > 0) {
    const names = [...new Set(criticalObs.map((o) => o.parameterName))].join(', ');
    tasks.push({
      taskId: 'urgent-critical-review',
      taskName: `Urgent Physician Review: Critical ${names}`,
      category: 'immediate_review',
      relatedCondition: 'Critical Laboratory / Vital Finding',
      clinicalReason: `Critical value detected (${names}). Prompt clinical evaluation is required.`,
      relatedParameter: criticalObs[0].parameterKey,
      recommendedDate: addDays(now, 1),
      monitoringInterval: 'Immediate (24-48 hours)',
      horizonBucket: 'immediate',
      priority: 'urgent',
      evidenceSource: 'Institutional Critical Value Escalation Policy (ICMR/WHO)',
      patientInstructions:
        'Contact your physician or urgent care promptly. This platform is not an emergency service.',
      approvalStatus: 'pending_clinician_approval',
      completionStatus: 'pending_clinician_approval',
      requiresClinicianVerification: true
    });
  }

  // 2. Diabetes / Rising HbA1c or Prediabetes
  const hba1cInfo = paramMap.hba1c;
  const fbsInfo = paramMap.fastingBloodSugar;
  if (
    hasDiabetes ||
    (hba1cInfo && hba1cInfo.latest.normalizedValue >= 5.7) ||
    (fbsInfo && fbsInfo.latest.normalizedValue >= 100)
  ) {
    const risingHba1c = hba1cInfo && hba1cInfo.direction === 'increasing';
    const highHba1c = hba1cInfo && hba1cInfo.latest.normalizedValue >= 7.0;

    tasks.push({
      taskId: 'glycemic-hba1c-followup',
      taskName: risingHba1c
        ? 'Repeat HbA1c & Glycemic Therapy Review (Upward Trend)'
        : 'Routine HbA1c Follow-Up Assessment',
      category: 'lab_investigation',
      relatedCondition: hasDiabetes ? 'Type 2 Diabetes' : 'Prediabetes / Glycemic Risk',
      clinicalReason: risingHba1c
        ? `HbA1c increased from ${hba1cInfo.previous.normalizedValue}% to ${hba1cInfo.latest.normalizedValue}%.`
        : highHba1c
          ? `Latest HbA1c (${hba1cInfo.latest.normalizedValue}%) is above target.`
          : 'Monitor glycemic trajectory per ADA / ICMR diabetes guidelines.',
      relatedParameter: 'hba1c',
      recommendedDate: addDays(now, highHba1c || risingHba1c ? 90 : 180),
      monitoringInterval: highHba1c || risingHba1c ? 'Every 3 months' : 'Every 6 months',
      horizonBucket: highHba1c || risingHba1c ? 'three_month' : 'six_month',
      priority: highHba1c || risingHba1c ? 'high' : 'medium',
      evidenceSource: 'ICMR Guidelines for Management of Type 2 Diabetes / ADA Standards of Care',
      patientInstructions:
        'Discuss target HbA1c and repeat testing schedule with your treating clinician.',
      approvalStatus: 'pending_clinician_approval',
      completionStatus: 'pending_clinician_approval',
      requiresClinicianVerification: true
    });
  }

  // 3. Kidney Function / Declining eGFR or Albuminuria
  const egfrInfo = paramMap.egfr;
  const uacrInfo = paramMap.uacr;
  const decliningEgfr = egfrInfo && egfrInfo.direction === 'decreasing';
  const lowEgfr = egfrInfo && egfrInfo.latest.normalizedValue < 60;
  const highUacr = uacrInfo && uacrInfo.latest.normalizedValue >= 30;

  if (lowEgfr || decliningEgfr || highUacr || hasDiabetes || hasHypertension) {
    const urgentRenal = (egfrInfo && egfrInfo.latest.normalizedValue < 45) || decliningEgfr;
    tasks.push({
      taskId: 'renal-egfr-uacr-monitoring',
      taskName: urgentRenal
        ? 'Kidney Function (eGFR & uACR) & Nephrology Review'
        : 'Annual Kidney Screening (Serum Creatinine, eGFR & uACR)',
      category: 'lab_investigation',
      relatedCondition: lowEgfr ? 'Chronic Kidney Disease' : 'Renal Preventive Screening',
      clinicalReason: decliningEgfr
        ? `eGFR decreased from ${egfrInfo.previous.normalizedValue} to ${egfrInfo.latest.normalizedValue} mL/min/1.73m2.`
        : highUacr
          ? `Elevated urine albumin-creatinine ratio (${uacrInfo.latest.normalizedValue} mg/g).`
          : 'Recommended annual renal screening for diabetes/hypertension.',
      relatedParameter: egfrInfo ? 'egfr' : 'uacr',
      recommendedDate: addDays(now, urgentRenal ? 90 : 365),
      monitoringInterval: urgentRenal ? 'Every 3 months (clinician confirmation)' : 'Every 12 months',
      horizonBucket: urgentRenal ? 'three_month' : 'twelve_month',
      priority: urgentRenal ? 'high' : 'medium',
      evidenceSource: 'KDIGO 2024 Clinical Practice Guideline for CKD Evaluation & Management',
      patientInstructions: 'Bring prior kidney reports so your clinician can evaluate eGFR slope.',
      approvalStatus: 'pending_clinician_approval',
      completionStatus: 'pending_clinician_approval',
      requiresClinicianVerification: true
    });
  }

  // 4. Blood Pressure & Cardiovascular Monitoring
  const sbpInfo = paramMap.systolicBp;
  const elevatedBp = sbpInfo && sbpInfo.latest.normalizedValue >= 130;
  if (hasHypertension || elevatedBp) {
    const stage2 = sbpInfo && sbpInfo.latest.normalizedValue >= 140;
    tasks.push({
      taskId: 'bp-home-monitoring',
      taskName: stage2
        ? 'Home Blood Pressure Log & 1-Month Physician Review'
        : 'Blood Pressure Trend Verification',
      category: 'vital_monitoring',
      relatedCondition: 'Hypertension / Cardiovascular Risk',
      clinicalReason: sbpInfo
        ? `Latest systolic BP is ${sbpInfo.latest.normalizedValue} mmHg; repeated standardized readings are required.`
        : 'Ongoing blood pressure monitoring for documented hypertension.',
      relatedParameter: 'systolicBp',
      recommendedDate: addDays(now, stage2 ? 30 : 90),
      monitoringInterval: stage2 ? 'Monthly review (weekly home log)' : 'Every 3 months',
      horizonBucket: stage2 ? 'short_term' : 'three_month',
      priority: stage2 ? 'high' : 'medium',
      evidenceSource: 'Indian Guidelines on Hypertension (IGH-IV) / WHO HEARTS',
      patientInstructions:
        'Record seated resting blood pressure twice weekly after 5 minutes of rest.',
      approvalStatus: 'not_required',
      completionStatus: 'scheduled',
      requiresClinicianVerification: false
    });
  }

  // 5. Lipids
  const ldlInfo = paramMap.ldl;
  const cholInfo = paramMap.totalCholesterol;
  if (
    (ldlInfo && ldlInfo.latest.normalizedValue > 100) ||
    (cholInfo && cholInfo.latest.normalizedValue >= 200)
  ) {
    tasks.push({
      taskId: 'lipid-profile-followup',
      taskName: 'Fasting Lipid Profile & Dietary Progress Review',
      category: 'lab_investigation',
      relatedCondition: 'Dyslipidemia / Cardiovascular Prevention',
      clinicalReason: ldlInfo
        ? `LDL cholesterol recorded at ${ldlInfo.latest.normalizedValue} mg/dL.`
        : `Total cholesterol recorded at ${cholInfo.latest.normalizedValue} mg/dL.`,
      relatedParameter: ldlInfo ? 'ldl' : 'totalCholesterol',
      recommendedDate: addDays(now, 180),
      monitoringInterval: 'Every 6 months',
      horizonBucket: 'six_month',
      priority: 'medium',
      evidenceSource: 'CSI / ACC-AHA Lipid Management Guidance',
      patientInstructions: 'Maintain heart-healthy diet and review lipid targets with your doctor.',
      approvalStatus: 'pending_clinician_approval',
      completionStatus: 'pending_clinician_approval',
      requiresClinicianVerification: true
    });
  }

  // 6. Micronutrients (Vitamin D / B12 / Hemoglobin)
  const vitDInfo = paramMap.vitaminD;
  if (vitDInfo && vitDInfo.latest.normalizedValue < 30) {
    tasks.push({
      taskId: 'vitamin-d-recheck',
      taskName: 'Vitamin D Status Review & Clinician Consultation',
      category: 'consultation',
      relatedCondition: 'Vitamin D Insufficiency / Deficiency',
      clinicalReason: `Vitamin D is ${vitDInfo.latest.normalizedValue} ${vitDInfo.latest.normalizedUnit} (below 30 ng/mL reference).`,
      relatedParameter: 'vitaminD',
      recommendedDate: addDays(now, 90),
      monitoringInterval: '3-month clinical follow-up',
      horizonBucket: 'three_month',
      priority: 'medium',
      evidenceSource: 'Endocrine Society / ICMR Micronutrient Guidance',
      patientInstructions: 'Consult your clinician before starting any high-dose supplementation.',
      approvalStatus: 'not_required',
      completionStatus: 'suggested',
      requiresClinicianVerification: false
    });
  }

  // 7. Medication Reconciliation if conflicts or missing details exist
  const needsMedReconcile = medications.some(
    (m) => m.status === 'needs_clarification' || (m.missingDetails && m.missingDetails.length > 0)
  );
  if (needsMedReconcile) {
    tasks.push({
      taskId: 'medication-reconciliation-review',
      taskName: 'Prescription Reconciliation & Dosage Verification',
      category: 'medication_review',
      relatedCondition: 'Medication Safety',
      clinicalReason:
        'Multiple prescriptions or incomplete dosage/frequency details require clinician confirmation.',
      relatedParameter: 'medications',
      recommendedDate: addDays(now, 7),
      monitoringInterval: 'Within 1 week',
      horizonBucket: 'short_term',
      priority: 'high',
      evidenceSource: 'WHO Medication Safety in Polypharmacy',
      patientInstructions:
        'Do not stop or alter prescribed medicines without confirming with your prescribing doctor.',
      approvalStatus: 'pending_clinician_approval',
      completionStatus: 'pending_clinician_approval',
      requiresClinicianVerification: true
    });
  }

  // 8. General Preventive Annual Wellness Check (always included for continuity)
  tasks.push({
    taskId: 'annual-preventive-wellness',
    taskName: 'Annual Comprehensive Preventive Health Review',
    category: 'lifestyle_preventive',
    relatedCondition: 'General Preventive Care',
    clinicalReason:
      'Periodic preventive checkup for vitals, immunization review, and age-appropriate screening.',
    relatedParameter: '',
    recommendedDate: addDays(now, 365),
    monitoringInterval: 'Every 12 months',
    horizonBucket: 'twelve_month',
    priority: 'low',
    evidenceSource: 'MoHFW / ICMR Preventive Healthcare Guidance',
    patientInstructions: 'Review family history, lifestyle goals, and preventive screenings annually.',
    approvalStatus: 'not_required',
    completionStatus: 'scheduled',
    requiresClinicianVerification: false
  });

  // Annotate if 5-year KFRE risk is High (either via legacy riskBand or annualPredictions Year 5 >= 15%)
  const kfreTrack = (fiveYearReport?.assessments || []).find(
    (a) => a.categoryId === 'ckd_progression_kfre'
  );
  const kfreY5 = kfreTrack?.annualPredictions?.[4]?.cumulativeRiskPct ?? null;
  if (kfreTrack && (kfreTrack.riskBand === 'High' || (kfreY5 !== null && kfreY5 >= 15.0))) {
    const pctText = kfreY5 !== null ? kfreY5 : kfreTrack.estimatedFiveYearRiskPct;
    tasks.push({
      taskId: 'kfre-high-nephrology-referral',
      taskName: 'Nephrology Specialist Follow-Up (5-Year KFRE High Risk)',
      category: 'consultation',
      relatedCondition: 'CKD Progression',
      clinicalReason: `5-year KFRE estimated at ${pctText}% (High).`,
      relatedParameter: 'egfr',
      recommendedDate: addDays(now, 14),
      monitoringInterval: 'Within 2 weeks (clinician confirmation)',
      horizonBucket: 'short_term',
      priority: 'urgent',
      evidenceSource: 'KDIGO CKD Risk-Based Referral Criteria (KFRE)',
      patientInstructions: 'Schedule specialist nephrology consultation with your recent lab reports.',
      approvalStatus: 'pending_clinician_approval',
      completionStatus: 'pending_clinician_approval',
      requiresClinicianVerification: true
    });
  }

  // Year 1 - Year 5 Multi-Year Preventive Reassessment Milestones for eligible tracks
  const eligibleTracks = (fiveYearReport?.assessments || []).filter(
    (a) => a.eligibilityStatus === 'eligible'
  );
  if (eligibleTracks.length > 0) {
    tasks.push({
      taskId: 'multiyear-year2-biomarker-reassessment',
      taskName: 'Year 2 Longitudinal Biomarker & Risk Reassessment',
      category: 'lab_investigation',
      relatedCondition: eligibleTracks.map((t) => t.diseaseName || t.diseaseOutcome).slice(0, 2).join(', '),
      clinicalReason: 'Reassess longitudinal biomarker trends and recalculate Year 2–5 cumulative disease risk.',
      relatedParameter: '',
      recommendedDate: addDays(now, 730),
      monitoringInterval: 'Year 2 planning horizon (clinician confirmation)',
      horizonBucket: 'twelve_month',
      priority: 'low',
      evidenceSource: 'ICMR / KDIGO Longitudinal Preventive Care Framework',
      patientInstructions: 'Review updated HbA1c, eGFR, uACR, and BP trends at your Year 2 check-in.',
      approvalStatus: 'not_required',
      completionStatus: 'scheduled',
      requiresClinicianVerification: false
    });
  }

  return tasks;
};

/**
 * Reconciles desired tasks with an existing HealthRoadmap without deleting completed tasks
 * or overwriting historical changeHistory.
 */
const reconcileRoadmap = ({
  existingRoadmap,
  desiredTasks,
  trigger = 'Document or clinical data update'
}) => {
  const existingTasks = Array.isArray(existingRoadmap?.tasks) ? existingRoadmap.tasks : [];
  const existingById = new Map(existingTasks.map((t) => [t.taskId, t]));

  const nextTasks = [];
  const addedTaskIds = [];
  const modifiedTaskIds = [];
  let requiresClinicianApproval = false;

  for (const desired of desiredTasks) {
    const prev = existingById.get(desired.taskId);
    if (!prev) {
      nextTasks.push({ ...desired, lastUpdatedDate: new Date() });
      addedTaskIds.push(desired.taskId);
      if (desired.requiresClinicianVerification) requiresClinicianApproval = true;
      continue;
    }

    // Preserve completed or cancelled tasks untouched
    if (prev.completionStatus === 'completed' || prev.completionStatus === 'cancelled') {
      nextTasks.push(prev);
      continue;
    }

    const reasonChanged = prev.clinicalReason !== desired.clinicalReason;
    const priorityChanged = prev.priority !== desired.priority;
    if (reasonChanged || priorityChanged) {
      modifiedTaskIds.push(desired.taskId);
      if (desired.requiresClinicianVerification) requiresClinicianApproval = true;
      nextTasks.push({
        ...(typeof prev.toObject === 'function' ? prev.toObject() : prev),
        taskName: desired.taskName,
        clinicalReason: desired.clinicalReason,
        priority: desired.priority,
        recommendedDate: desired.recommendedDate,
        monitoringInterval: desired.monitoringInterval,
        horizonBucket: desired.horizonBucket,
        lastUpdatedDate: new Date()
      });
    } else {
      nextTasks.push(prev);
    }
  }

  // Keep any completed/cancelled tasks that are no longer in desiredTasks
  for (const prev of existingTasks) {
    if (
      (prev.completionStatus === 'completed' || prev.completionStatus === 'cancelled') &&
      !nextTasks.some((t) => t.taskId === prev.taskId)
    ) {
      nextTasks.push(prev);
    }
  }

  const nextVersion = (existingRoadmap?.version || 0) + 1;
  const changeSummaryParts = [];
  if (addedTaskIds.length > 0) {
    changeSummaryParts.push(`Added ${addedTaskIds.length} new task(s): ${addedTaskIds.join(', ')}`);
  }
  if (modifiedTaskIds.length > 0) {
    changeSummaryParts.push(`Updated ${modifiedTaskIds.length} task(s): ${modifiedTaskIds.join(', ')}`);
  }
  if (changeSummaryParts.length === 0) {
    changeSummaryParts.push('Re-evaluated clinical state; existing monitoring plan remains aligned.');
  }

  const changeEntry = {
    version: nextVersion,
    changedAt: new Date(),
    trigger,
    summary: changeSummaryParts.join('. '),
    addedTaskIds,
    modifiedTaskIds,
    requiresClinicianApproval
  };

  return {
    version: nextVersion,
    tasks: nextTasks,
    changeEntry
  };
};

module.exports = {
  buildDesiredTasks,
  reconcileRoadmap,
  computeLatestAndTrend
};
