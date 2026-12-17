import io
import sys
import unittest
import zipfile
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from document_extractor import (
    DocumentExtractionError,
    extract_from_uploaded_files,
    extract_single_document,
)
from five_year_risk import INSUFFICIENT_DATA_MSG, evaluate_five_year_progression


class DocumentExtractorAndFiveYearRiskTests(unittest.TestCase):
    def test_extracts_multi_panel_lab_report_and_preserves_units(self):
        txt_bytes = (
            b"City Diagnostic Laboratory\n"
            b"Report Date: 2026-06-15\n"
            b"Patient Age: 54 Male\n"
            b"HbA1c: 7.1 %\n"
            b"Fasting Blood Sugar: 156 mg/dL\n"
            b"Total Cholesterol: 228 mg/dL\n"
            b"LDL: 145 mg/dL\n"
            b"HDL: 38 mg/dL\n"
            b"Triglycerides: 195 mg/dL\n"
            b"Serum Creatinine: 1.4 mg/dL\n"
            b"eGFR: 52 mL/min/1.73m2\n"
            b"uACR: 85 mg/g\n"
            b"Hemoglobin: 11.4 g/dL\n"
            b"TSH: 3.2 mIU/L\n"
            b"Vitamin D: 18 ng/mL\n"
            b"BP: 146/92 mmHg\n"
            b"Diagnosis: Type 2 Diabetes, Hypertension\n"
            b"Rx: Metformin 500mg BD, Amlodipine 5mg OD"
        )
        doc = extract_single_document(
            "comprehensive_june.txt", "text/plain", txt_bytes, {"age": 54, "gender": "male"}
        )
        self.assertEqual(doc["documentDate"], "2026-06-15")
        self.assertIn("City Diagnostic Laboratory", doc["hospitalOrLabName"])
        self.assertEqual(doc["metrics"]["hba1c"], 7.1)
        self.assertEqual(doc["metrics"]["egfr"], 52.0)
        self.assertEqual(doc["metrics"]["uacr"], 85.0)
        self.assertEqual(doc["metrics"]["vitaminD"], 18.0)
        self.assertEqual(doc["metrics"]["hemoglobin"], 11.4)
        self.assertGreaterEqual(len(doc["observations"]), 10)
        med_names = [m["name"] for m in doc["medications"]]
        self.assertIn("Metformin", med_names)
        self.assertIn("Amlodipine", med_names)

    def test_extracts_docx_content_without_external_deps(self):
        buf = io.BytesIO()
        xml = (
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>"
            "BMI: 29.5 BP: 138/88 FBS: 124 mg/dL Cholesterol: 210 mg/dL"
            "</w:t></w:r></w:p></w:body></w:document>"
        )
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("word/document.xml", xml)

        res = extract_from_uploaded_files(
            [
                (
                    "clinic.docx",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    buf.getvalue(),
                )
            ],
            {"age": 48, "gender": "female"},
        )
        self.assertEqual(res["metrics"]["bmi"], 29.5)
        self.assertEqual(res["metrics"]["systolicBp"], 138.0)
        self.assertEqual(res["metrics"]["diastolicBp"], 88.0)
        self.assertEqual(res["metrics"]["fastingBloodSugar"], 124.0)

    def test_rejects_unsupported_extension(self):
        with self.assertRaises(DocumentExtractionError):
            extract_from_uploaded_files([("malware.exe", "application/octet-stream", b"MZ...")])

    def test_five_year_kfre_eligible_vs_ineligible_and_missing_inputs(self):
        # 1. Eligible CKD G3-G5 (eGFR < 60, uACR present) -> Year 2 and Year 5 calculated; Years 1, 3, 4 Unavailable
        eligible = evaluate_five_year_progression(
            {"age": 58, "gender": "male", "egfr": 44, "uacr": 120, "conditions": ["Type 2 Diabetes"]}
        )
        kfre_ok = next(a for a in eligible["assessments"] if a["categoryId"] == "ckd_progression_kfre")
        self.assertEqual(kfre_ok["eligibilityStatus"], "eligible")
        self.assertEqual(len(kfre_ok["annualPredictions"]), 5)
        y1, y2, y3, y4, y5 = kfre_ok["annualPredictions"]
        self.assertEqual(y1["status"], "Unavailable")
        self.assertEqual(y2["status"], "Calculated")
        self.assertEqual(y3["status"], "Unavailable")
        self.assertEqual(y4["status"], "Unavailable")
        self.assertEqual(y5["status"], "Calculated")
        self.assertGreater(y5["cumulativeRiskPct"], y2["cumulativeRiskPct"])

        # 2. Ineligible early diabetes with preserved eGFR >= 60
        ineligible = evaluate_five_year_progression(
            {"age": 45, "gender": "female", "egfr": 88, "uacr": 20, "conditions": ["Type 2 Diabetes"]}
        )
        kfre_inelig = next(a for a in ineligible["assessments"] if a["categoryId"] == "ckd_progression_kfre")
        self.assertEqual(kfre_inelig["eligibilityStatus"], "ineligible")
        self.assertTrue(all(p["cumulativeRiskPct"] is None for p in kfre_inelig["annualPredictions"]))

        # 3. Missing uACR -> must refuse to calculate and list missing input
        missing_uacr = evaluate_five_year_progression(
            {"age": 58, "gender": "male", "egfr": 44}
        )
        kfre_missing = next(a for a in missing_uacr["assessments"] if a["categoryId"] == "ckd_progression_kfre")
        self.assertEqual(kfre_missing["eligibilityStatus"], "insufficient_data")
        self.assertEqual(kfre_missing["statusMessage"], INSUFFICIENT_DATA_MSG)
        self.assertTrue(any("uACR" in m["variable"] for m in kfre_missing["missingInputs"]))

    def test_five_year_prediabetes_vs_existing_diabetes_annual_survival(self):
        # Prediabetes eligible -> monotonic survival curve Risk(t) = 1 - exp(-lambda*t)
        pred = evaluate_five_year_progression(
            {"age": 44, "gender": "female", "hba1c": 6.1, "bmi": 27.8, "familyHistory": True}
        )
        t2d_pred = next(a for a in pred["assessments"] if a["categoryId"] == "prediabetes_to_t2d")
        self.assertEqual(t2d_pred["eligibilityStatus"], "eligible")
        pcts = [p["cumulativeRiskPct"] for p in t2d_pred["annualPredictions"]]
        self.assertEqual(len(pcts), 5)
        self.assertTrue(all(pcts[i] < pcts[i + 1] for i in range(4)))

        # Existing T2D -> ineligible for prediabetes-to-T2D, eligible for Track B (Diabetic Kidney)
        existing = evaluate_five_year_progression(
            {
                "age": 54,
                "gender": "male",
                "hba1c": 7.4,
                "systolicBp": 138,
                "egfr": 72,
                "uacr": 45,
                "bmi": 28.0,
                "conditions": ["Type 2 Diabetes"],
            }
        )
        t2d_existing = next(a for a in existing["assessments"] if a["categoryId"] == "prediabetes_to_t2d")
        self.assertEqual(t2d_existing["eligibilityStatus"], "ineligible")

        dn = next(a for a in existing["assessments"] if a["categoryId"] == "diabetes_kidney_complications")
        self.assertEqual(dn["eligibilityStatus"], "eligible")
        dn_pcts = [p["cumulativeRiskPct"] for p in dn["annualPredictions"]]
        self.assertTrue(all(dn_pcts[i] < dn_pcts[i + 1] for i in range(4)))


if __name__ == "__main__":
    unittest.main()
