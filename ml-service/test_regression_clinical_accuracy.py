import os
import unittest

from clinical_validator import validate_clinical_value, validate_observations
from document_extractor import extract_document_packet, extract_from_uploaded_files
from five_year_risk import evaluate_five_year_progression
from predict import predict_disease_risk

FIXTURES_DIR = os.path.join(os.path.dirname(__file__), "tests", "fixtures")


class ClinicalAccuracyRegressionTests(unittest.TestCase):
    def test_no_fabricated_percentage_in_predict(self):
        result = predict_disease_risk(
            {
                "age": 52,
                "gender": "male",
                "bmi": 26.7,
                "systolicBp": 140,
                "diastolicBp": 88,
                "fastingBloodSugar": 148,
                "cholesterol": 178,
                "smoking": False,
                "familyHistory": True,
                "chronicConditions": ["Type 2 Diabetes", "Hypertension"],
            }
        )
        self.assertIsNone(result["riskScore"])
        self.assertEqual(result["riskCategory"], "Structured Assessment")
        self.assertTrue(len(result["suggestedLabTests"]) > 0)

    def test_no_hardcoded_defaults_for_blank_text_report(self):
        res = extract_from_uploaded_files(
            [("blank_note.txt", "text/plain", b"Patient seen for routine follow-up. No labs attached.")],
            patient_context={},
        )
        metrics = res["metrics"]
        self.assertIsNone(metrics["age"])
        self.assertIsNone(metrics["bmi"])
        self.assertIsNone(metrics["systolicBp"])
        self.assertIsNone(metrics["diastolicBp"])
        self.assertIsNone(metrics["fastingBloodSugar"])
        self.assertIsNone(metrics["cholesterol"])
        self.assertIsNone(metrics["smoking"])
        self.assertIsNone(metrics["familyHistory"])

    def test_scenario_b_seven_document_packet_and_annual_risk(self):
        pdf_path = os.path.join(FIXTURES_DIR, "synthetic_multi_document_health_packet_02.pdf")
        with open(pdf_path, "rb") as f:
            pdf_bytes = f.read()

        packet = extract_document_packet("synthetic_multi_document_health_packet_02.pdf", "application/pdf", pdf_bytes)
        self.assertTrue(packet["isMultiDocumentPacket"])
        self.assertEqual(packet["documentCount"], 7)

        identity = packet["patientIdentity"]
        self.assertEqual(identity["age"], 52)
        self.assertEqual(identity["gender"], "male")
        self.assertEqual(identity["externalPatientId"], "SYN-2002")
        self.assertEqual(identity["heightCm"], 172.0)
        self.assertEqual(identity["weightKg"], 79.0)
        self.assertFalse(identity["smoking"])
        self.assertTrue(identity["familyHistory"])

        # Verify December 15, 2026 lab report (Doc 6)
        dec_doc = [d for d in packet["documents"] if d["documentDate"] == "2026-12-15"][0]
        m = dec_doc["metrics"]
        self.assertEqual(m["hba1c"], 7.6)
        self.assertEqual(m["fastingBloodSugar"], 148.0)
        self.assertEqual(m["creatinine"], 1.47)
        self.assertEqual(m["egfr"], 53.0)
        self.assertEqual(m["uacr"], 190.0)
        self.assertEqual(m["ldl"], 105.0)
        self.assertEqual(m["hdl"], 44.0)
        self.assertEqual(m["triglycerides"], 145.0)
        self.assertEqual(m["systolicBp"], 140.0)
        self.assertEqual(m["diastolicBp"], 88.0)
        self.assertEqual(m["weightKg"], 79.0)

        # Verify Jan & Jul prescriptions preserved with strength changes
        jan_rx = [d for d in packet["documents"] if d["documentDate"] == "2026-01-16"][0]
        jul_rx = [d for d in packet["documents"] if d["documentDate"] == "2026-07-16"][0]
        self.assertEqual(jan_rx["documentCategory"], "prescription")
        self.assertEqual(jul_rx["documentCategory"], "prescription")
        jan_losartan = [x for x in jan_rx["medications"] if x["name"].lower() == "losartan"][0]
        jul_losartan = [x for x in jul_rx["medications"] if x["name"].lower() == "losartan"][0]
        self.assertEqual(jan_losartan["strength"], "50 mg")
        self.assertEqual(jul_losartan["strength"], "100 mg")

        # Evaluate 6-track Year 1-5 risk on December longitudinal state
        risk_report = evaluate_five_year_progression(
            {
                "age": 52,
                "gender": "male",
                "bmi": 26.7,
                "hba1c": 7.6,
                "fastingBloodSugar": 148.0,
                "systolicBp": 140.0,
                "diastolicBp": 88.0,
                "totalCholesterol": 178.0,
                "ldl": 105.0,
                "hdl": 44.0,
                "triglycerides": 145.0,
                "creatinine": 1.47,
                "egfr": 53.0,
                "uacr": 190.0,
                "bpReadingCount": 4,
                "conditions": ["Type 2 Diabetes", "Hypertension"],
            }
        )
        by_id = {a["categoryId"]: a for a in risk_report["assessments"]}
        self.assertEqual(by_id["prediabetes_to_t2d"]["eligibilityStatus"], "ineligible")
        self.assertEqual(by_id["diabetes_kidney_complications"]["eligibilityStatus"], "risk_factor_summary_only")

        kfre = by_id["ckd_progression_kfre"]
        self.assertEqual(kfre["eligibilityStatus"], "eligible")
        rows = {r["year"]: r for r in kfre["annualPredictions"]}
        self.assertEqual(rows[1]["status"], "Unavailable")
        self.assertEqual(rows[2]["status"], "Calculated")
        self.assertIsNotNone(rows[2]["cumulativeRiskPct"])
        self.assertEqual(rows[3]["status"], "Unavailable")
        self.assertEqual(rows[4]["status"], "Unavailable")
        self.assertEqual(rows[5]["status"], "Calculated")
        self.assertGreater(rows[5]["cumulativeRiskPct"], rows[2]["cumulativeRiskPct"])

    def test_scenario_c_prediabetes_and_missing_data(self):
        missing_res = evaluate_five_year_progression({"age": 41, "gender": "female"})
        by_id = {a["categoryId"]: a for a in missing_res["assessments"]}
        self.assertEqual(by_id["prediabetes_to_t2d"]["eligibilityStatus"], "insufficient_data")

        prediab_res = evaluate_five_year_progression(
            {"age": 41, "gender": "female", "bmi": 25.4, "hba1c": 6.1, "fastingBloodSugar": 112.0, "conditions": []}
        )
        by_id2 = {a["categoryId"]: a for a in prediab_res["assessments"]}
        self.assertEqual(by_id2["prediabetes_to_t2d"]["eligibilityStatus"], "risk_factor_summary_only")
        for r in by_id2["prediabetes_to_t2d"]["annualPredictions"]:
            self.assertIsNone(r["cumulativeRiskPct"])

    def test_clinical_validator_flags_impossible_and_critical(self):
        self.assertEqual(validate_clinical_value("hba1c", 45.0)["flag"], "impossible")
        self.assertEqual(validate_clinical_value("egfr", 12.0)["flag"], "critical")
        self.assertTrue(validate_clinical_value("systolicBp", 195.0)["requiresUrgentReview"])
        obs = validate_observations([{"parameterKey": "potassium", "value": 6.8, "normalizedValue": 6.8}])
        self.assertEqual(obs[0]["status"], "Critical result requiring urgent review")


if __name__ == "__main__":
    unittest.main()
