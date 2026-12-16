import asyncio
import io
import tempfile
import unittest
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace

from bson import ObjectId
from fastapi import HTTPException, Response, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from patient_routes import require_researcher, revoke_research_case, router as patient_router, stage_research_case
from researcher_routes import (
    _case_report,
    _eligible_cases,
    _filtered_cases,
    _find_eligible_case,
    _pending_review_cases,
    approve_pending_research_review,
    list_pending_research_reviews,
    require_data_reviewer,
    router,
)


class FakeCollection:
    def __init__(self, documents):
        self.documents = documents

    @staticmethod
    def matches(document, query):
        for key, expected in query.items():
            value = document.get(key)
            if isinstance(expected, dict):
                if "$exists" in expected and (key in document) != expected["$exists"]:
                    return False
                if "$ne" in expected and value == expected["$ne"]:
                    return False
            elif value != expected:
                return False
        return True

    def find(self, query=None, projection=None, session=None):
        query = query or {}
        return [item for item in self.documents if self.matches(item, query)]

    def find_one(self, query, projection=None, session=None):
        return next((item for item in self.documents if self.matches(item, query)), None)

    def update_one(self, query, update, upsert=False, session=None):
        document = self.find_one(query)
        if document is None and upsert:
            document = {key: value for key, value in query.items() if not isinstance(value, dict)}
            self.documents.append(document)
            for key, value in update.get("$setOnInsert", {}).items():
                document[key] = value
        if document is not None:
            document.update(update.get("$set", {}))
            for key in update.get("$unset", {}):
                document.pop(key, None)
        return SimpleNamespace(matched_count=1 if document else 0, modified_count=1 if document else 0)

    def replace_one(self, query, replacement, upsert=False, session=None):
        document = self.find_one(query)
        if document is None:
            if upsert:
                self.documents.append(replacement)
            return SimpleNamespace(matched_count=0)
        document.clear()
        document.update(replacement)
        return SimpleNamespace(matched_count=1)

    def insert_one(self, document, session=None):
        self.documents.append(dict(document))
        return SimpleNamespace(inserted_id=document.get("_id"))

    def delete_one(self, query, session=None):
        document = self.find_one(query)
        if document is not None:
            self.documents.remove(document)
        return SimpleNamespace(deleted_count=1 if document else 0)


class FakeDatabase:
    def __init__(self, **collections):
        self.__dict__.update(collections)


class FakeMongoSession:
    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def start_transaction(self):
        return self


class FakeMongoClient:
    def start_session(self):
        return FakeMongoSession()


class ResearchEligibilityTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.storage_dir = Path(self.temp_dir.name)
        self.image_key = f"{uuid.uuid4().hex}.png"
        (self.storage_dir / self.image_key).write_bytes(b"verified de-identified image fixture")
        self.original_image_key = f"{uuid.uuid4().hex}.png"
        (self.storage_dir / self.original_image_key).write_bytes(b"metadata-stripped private MRI fixture")
        self.patient_id = ObjectId()
        self.analysis_id = uuid.uuid4().hex
        self.consent = {
            "_id": self.analysis_id,
            "analysis_id": self.analysis_id,
            "patient_id": self.patient_id,
            "consent": True,
            "consent_given": True,
            "consent_withdrawn": False,
            "status": "active",
            "permitted_data_categories": ["mri_image", "ai_analysis_report", "scan_dimensions"],
            "deidentified": True,
            "deidentification_status": "verified",
            "deidentification_reviewed_at": datetime.now(timezone.utc),
            "research_scan_date": "2024-01-15",
            "research_eligible": True,
            "research_image_storage_key": self.image_key,
        }
        self.db = FakeDatabase(
            research_consents=FakeCollection([self.consent]),
            users=FakeCollection([{
                "_id": self.patient_id,
                "role": "patient",
                "email_verified": True,
                "name": "Private test patient",
                "email": "private@example.invalid",
            }]),
            analysis_results=FakeCollection([{
                "_id": self.analysis_id,
                "analysis_id": self.analysis_id,
                "patient_id": self.patient_id,
                "status": "completed",
                "predicted_class": "glioma",
                "confidence": 92.4,
                "created_at": datetime.now(timezone.utc),
            }]),
            mri_uploads=FakeCollection([{
                "_id": self.analysis_id,
                "patient_id": self.patient_id,
                "status": "completed",
                "image_details": {"width": 512, "height": 512},
                "file_name": "private-original-name.png",
                "storage_key": self.original_image_key,
            }]),
            research_dataset=FakeCollection([]),
            research_case_mappings=FakeCollection([]),
            audit_logs=FakeCollection([]),
        )
        self.request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(
            storage_dir=self.storage_dir,
            admin_email="admin@example.com",
            mongo_client=FakeMongoClient(),
            db=self.db,
        )))
        self.admin = {"_id": ObjectId(), "email": "admin@example.com"}

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_only_verified_active_consented_cases_are_returned_without_patient_fields(self):
        cases = _eligible_cases(self.request, self.db)

        self.assertEqual(len(cases), 1)
        summary = cases[0]["summary"]
        self.assertEqual(summary["predicted_class"], "glioma")
        self.assertEqual(summary["eligibility_status"], "eligible")
        for forbidden in ("patient_id", "name", "email", "file_name", "storage_key", "analysis_id"):
            self.assertNotIn(forbidden, summary)

    def test_withdrawal_immediately_removes_case_access(self):
        case_id = _eligible_cases(self.request, self.db)[0]["summary"]["case_id"]
        self.consent.update({"consent": False, "status": "withdrawn", "research_eligible": False})

        self.assertEqual(_eligible_cases(self.request, self.db), [])
        with self.assertRaises(HTTPException) as error:
            _find_eligible_case(self.request, self.db, case_id)
        self.assertEqual(error.exception.status_code, 404)

    def test_case_without_separate_research_image_is_not_eligible(self):
        self.consent.pop("research_image_storage_key")

        self.assertEqual(_eligible_cases(self.request, self.db), [])

    def test_explicit_consent_stages_private_copy_until_review_is_verified(self):
        analysis = self.db.analysis_results.documents[0]
        upload = self.db.mri_uploads.documents[0]

        staged = stage_research_case(self.request, self.db, analysis, upload)

        self.assertEqual(staged["status"], "pending_review")
        restaged = stage_research_case(self.request, self.db, analysis, upload)
        self.assertEqual(restaged["research_case_id"], staged["research_case_id"])
        self.assertEqual(len(self.db.research_dataset.documents), 1)
        self.assertEqual(len(self.db.research_case_mappings.documents), 1)
        record = self.db.research_dataset.documents[0]
        self.assertTrue(staged["research_case_id"].startswith("MV-RES-"))
        self.assertNotEqual(record["staged_image_storage_key"], self.original_image_key)
        for forbidden in ("patient_id", "analysis_id", "name", "email", "file_name", "original_storage_key"):
            self.assertNotIn(forbidden, record)
        self.assertEqual(
            (self.storage_dir / record["staged_image_storage_key"]).read_bytes(),
            (self.storage_dir / self.original_image_key).read_bytes(),
        )
        self.assertEqual(_eligible_cases(self.request, self.db), [])

        record.update({
            "deidentified": True,
            "deidentified_mri_path": record["staged_image_storage_key"],
            "deidentification_status": "verified",
            "deidentification_reviewed_at": datetime.now(timezone.utc),
            "research_eligible": True,
            "status": "approved",
        })
        cases = _eligible_cases(self.request, self.db)

        self.assertEqual(len(cases), 1)
        summary = cases[0]["summary"]
        self.assertEqual(summary["case_id"], staged["research_case_id"])
        self.assertNotIn("patient_id", summary)
        self.assertNotIn("analysis_id", summary)
        self.assertNotIn("email", summary)
        self.assertEqual(
            _case_report(cases[0])["generated_at"],
            analysis["created_at"].date().isoformat(),
        )

    def test_withdrawal_deletes_staged_copy_and_blocks_saved_case_links(self):
        staged = stage_research_case(
            self.request,
            self.db,
            self.db.analysis_results.documents[0],
            self.db.mri_uploads.documents[0],
        )
        image_key = self.db.research_dataset.documents[0]["staged_image_storage_key"]
        self.consent.update({"consent": False, "status": "withdrawn", "consent_withdrawn": True})

        revoke_research_case(
            self.request,
            self.db,
            self.consent,
            self.original_image_key,
        )

        self.assertFalse((self.storage_dir / image_key).exists())
        self.assertEqual(self.db.research_dataset.documents, [])
        self.assertEqual(_eligible_cases(self.request, self.db), [])
        self.assertEqual(self.db.research_case_mappings.documents, [])
        self.assertNotEqual(staged["research_case_id"], "")

    def test_no_consent_creates_no_research_record(self):
        self.consent.update({
            "consent": False,
            "consent_given": False,
            "status": "not_consented",
            "permitted_data_categories": [],
        })

        staged = stage_research_case(
            self.request,
            self.db,
            self.db.analysis_results.documents[0],
            self.db.mri_uploads.documents[0],
        )

        self.assertIsNone(staged)
        self.assertEqual(self.db.research_dataset.documents, [])

    def test_patient_account_must_be_valid_and_verified(self):
        self.db.users.documents[0]["email_verified"] = False

        self.assertEqual(_eligible_cases(self.request, self.db), [])

    def test_scan_date_and_category_filters_only_match_eligible_cases(self):
        matching = _filtered_cases(
            self.request,
            self.db,
            category="glioma",
            start_date=date(2024, 1, 1),
            end_date=date(2024, 1, 31),
        )
        excluded = _filtered_cases(self.request, self.db, category="meningioma")

        self.assertEqual(len(matching), 1)
        self.assertEqual(excluded, [])

    def stage_pending_review(self):
        case_id = f"MV-RES-{uuid.uuid4().hex[:12].upper()}"
        staged_key = f"{uuid.uuid4().hex}.png"
        (self.storage_dir / staged_key).write_bytes(b"private pending-review image")
        self.consent["research_case_id"] = case_id
        self.consent["permitted_data_categories"] = ["mri_image", "ai_analysis_report", "scan_dimensions"]
        self.db.research_dataset.documents.append({
            "research_case_id": case_id,
            "status": "pending_review",
            "deidentification_status": "pending_review",
            "research_eligible": False,
            "staged_image_storage_key": staged_key,
            "permitted_data_categories": self.consent["permitted_data_categories"],
            "permitted_scan_metadata": {"width": 512, "height": 512},
            "predicted_category": "glioma",
            "created_at": datetime.now(timezone.utc),
        })
        self.db.research_case_mappings.documents.append({
            "research_case_id": case_id,
            "patient_id": self.patient_id,
            "analysis_id": self.analysis_id,
            "staged_image_storage_key": staged_key,
        })
        return case_id, staged_key

    def test_only_configured_reviewer_can_open_queue_and_queue_has_no_identity(self):
        case_id, _ = self.stage_pending_review()
        cases = _pending_review_cases(self.request, self.db)
        self.assertEqual(len(cases), 1)
        self.assertEqual(cases[0]["record"]["research_case_id"], case_id)

        with self.assertRaises(HTTPException) as error:
            require_data_reviewer(self.request, {"email": "researcher@example.invalid"})
        self.assertEqual(error.exception.status_code, 403)
        require_data_reviewer(self.request, self.admin)

        response = list_pending_research_reviews(self.request, Response(), user=self.admin)
        self.assertEqual(response["count"], 1)
        item = response["items"][0]
        self.assertEqual(item["case_id"], case_id)
        for forbidden in ("patient_id", "analysis_id", "name", "email", "file_name", "storage_key"):
            self.assertNotIn(forbidden, item)

    def test_review_approval_publishes_only_reviewed_copy_without_identity(self):
        case_id, staged_key = self.stage_pending_review()
        source = io.BytesIO()
        Image.new("RGB", (48, 48), color=(25, 45, 65)).save(source, format="PNG")
        upload = UploadFile(
            filename="deidentified-copy.png",
            file=io.BytesIO(source.getvalue()),
            headers=Headers({"content-type": "image/png"}),
        )

        result = asyncio.run(approve_pending_research_review(
            self.request,
            case_id,
            reviewer_attestation=True,
            reviewed_image=upload,
            user=self.admin,
        ))

        self.assertEqual(result, {"case_id": case_id, "status": "approved"})
        record = self.db.research_dataset.find_one({"research_case_id": case_id})
        self.assertEqual(record["status"], "approved")
        self.assertTrue(record["research_eligible"])
        self.assertTrue(record["deidentified"])
        self.assertNotEqual(record["deidentified_mri_path"], self.original_image_key)
        self.assertTrue((self.storage_dir / record["deidentified_mri_path"]).is_file())
        self.assertFalse((self.storage_dir / staged_key).exists())
        self.assertTrue((self.storage_dir / self.original_image_key).is_file())
        self.assertEqual(self.consent["research_sync_status"], "approved")

        cases = _eligible_cases(self.request, self.db)
        self.assertEqual(len(cases), 1)
        summary = cases[0]["summary"]
        self.assertEqual(summary["case_id"], case_id)
        for forbidden in ("patient_id", "analysis_id", "name", "email", "file_name", "storage_key"):
            self.assertNotIn(forbidden, summary)
        events = [entry["event"] for entry in self.db.audit_logs.documents]
        self.assertIn("research_deidentification.approved", events)

        reviewed_key = record["deidentified_mri_path"]
        self.consent.update({"consent": False, "status": "withdrawn", "consent_withdrawn": True})
        revoke_research_case(self.request, self.db, self.consent, self.original_image_key)
        self.assertFalse((self.storage_dir / reviewed_key).exists())
        self.assertTrue((self.storage_dir / self.original_image_key).is_file())
        self.assertEqual(_eligible_cases(self.request, self.db), [])

    def test_pending_review_excludes_withdrawn_consent(self):
        self.stage_pending_review()
        self.consent.update({"consent": False, "status": "withdrawn", "consent_withdrawn": True})

        self.assertEqual(_pending_review_cases(self.request, self.db), [])

    def test_research_router_contains_no_patient_routes(self):
        self.assertTrue(router.routes)
        self.assertTrue(all(
            route.path.startswith(("/researcher/", "/admin/"))
            for route in router.routes
        ))
        self.assertFalse(any(route.path.startswith("/patient/") for route in router.routes))
        for route in router.routes:
            dependency_calls = [dependency.call for dependency in route.dependant.dependencies]
            expected_dependency = require_researcher if route.path.startswith("/researcher/") else require_data_reviewer
            self.assertIn(expected_dependency, dependency_calls, route.path)
        patient_routes = {
            (method, route.path)
            for route in patient_router.routes
            for method in route.methods
        }
        researcher_routes = {
            (method, route.path)
            for route in router.routes
            for method in route.methods
        }
        self.assertFalse(patient_routes & researcher_routes)

    def test_researcher_role_guard_rejects_patient_accounts(self):
        with self.assertRaises(HTTPException) as error:
            require_researcher({"role": "patient"})
        self.assertEqual(error.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
