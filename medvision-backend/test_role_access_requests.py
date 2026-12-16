import os
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError


class FakeCursor(list):
    def sort(self, key, direction):
        super().sort(key=lambda item: item.get(key), reverse=direction < 0)
        return self

    def limit(self, count):
        return FakeCursor(self[:count])


class FakeCollection:
    def __init__(self):
        self.documents = []
        self.unique_indexes = []

    def create_index(self, keys, unique=False, **kwargs):
        if unique:
            self.unique_indexes.append([key for key, _ in keys])

    @staticmethod
    def _matches(document, query):
        for key, expected in query.items():
            value = document.get(key)
            if isinstance(expected, dict):
                if "$lt" in expected and not value < expected["$lt"]:
                    return False
                if "$exists" in expected and (key in document) != expected["$exists"]:
                    return False
            elif value != expected:
                return False
        return True

    def find_one(self, query, projection=None, session=None):
        return next((doc for doc in self.documents if self._matches(doc, query)), None)

    def find(self, query=None, projection=None, session=None):
        query = query or {}
        return FakeCursor([doc for doc in self.documents if self._matches(doc, query)])

    def _ensure_unique(self, document, current=None):
        for fields in self.unique_indexes:
            if any(
                other is not current and all(other.get(field) == document.get(field) for field in fields)
                for other in self.documents
            ):
                raise DuplicateKeyError("duplicate key")

    def insert_one(self, document, session=None):
        self._ensure_unique(document)
        self.documents.append(dict(document))
        return SimpleNamespace(inserted_id=document.get("_id"))

    def replace_one(self, query, replacement, upsert=False, session=None):
        current = self.find_one(query)
        if current is None:
            if upsert:
                self._ensure_unique(replacement)
                self.documents.append(dict(replacement))
                return SimpleNamespace(matched_count=0, modified_count=0)
            return SimpleNamespace(matched_count=0, modified_count=0)
        self._ensure_unique(replacement, current)
        current.clear()
        current.update(replacement)
        return SimpleNamespace(matched_count=1, modified_count=1)

    def update_one(self, query, update, upsert=False, session=None):
        current = self.find_one(query)
        if current is None:
            if not upsert:
                return SimpleNamespace(matched_count=0, modified_count=0)
            current = {key: value for key, value in query.items() if not isinstance(value, dict)}
            for key, value in update.get("$setOnInsert", {}).items():
                current[key] = value
            self._ensure_unique(current)
            self.documents.append(current)

        before = dict(current)
        for key, value in update.get("$set", {}).items():
            current[key] = value
        for key, value in update.get("$inc", {}).items():
            current[key] = current.get(key, 0) + value
        for key, value in update.get("$push", {}).items():
            current.setdefault(key, []).append(value)
        for key in update.get("$unset", {}):
            current.pop(key, None)
        self._ensure_unique(current, current)
        return SimpleNamespace(
            matched_count=1,
            modified_count=1 if before != current else 0,
        )

    def delete_one(self, query):
        current = self.find_one(query)
        if current is None:
            return SimpleNamespace(deleted_count=0)
        self.documents.remove(current)
        return SimpleNamespace(deleted_count=1)


class FakeDatabase:
    def __init__(self):
        self.collections = {}

    def __getitem__(self, name):
        if name not in self.collections:
            self.collections[name] = FakeCollection()
        return self.collections[name]

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]


class FakeSession:
    @contextmanager
    def start_transaction(self):
        yield self

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False


class FakeClient:
    def __init__(self):
        self.database = FakeDatabase()

    def __getitem__(self, name):
        return self.database

    def start_session(self):
        return FakeSession()


_fake_client = FakeClient()
with patch.dict(os.environ, {
    "MONGODB_URL": "mongodb://role-access-tests",
    "JWT_SECRET_KEY": "role-access-test-secret",
    "ADMIN_EMAIL": "admin@example.com",
}), patch("pymongo.MongoClient", return_value=_fake_client):
    import main


class RoleAccessRequestTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDatabase()
        main.db = self.db
        main.client = FakeClient()
        main.client.database = self.db
        main.users_collection = self.db.users
        main.patient_profiles_collection = self.db.patient_profiles
        main.researcher_profiles_collection = self.db.researcher_profiles
        main.pending_logins_collection = self.db.pending_logins
        main.role_access_requests = self.db.role_access_requests
        main.ADMIN_EMAIL = "admin@example.com"
        main.password_hash = main.PasswordHash.recommended()
        self.user_id = ObjectId()
        self.user = {
            "_id": self.user_id,
            "name": "Existing account",
            "email": "existing@example.com",
            "password": main.password_hash.hash("a-valid-password"),
            "role": "patient",
            "email_verified": True,
            "created_at": datetime.now(timezone.utc),
        }
        self.db.users.insert_one(self.user)
        self.patient_profile = {
            "user_id": self.user_id,
            "name": self.user["name"],
            "email": self.user["email"],
            "medical_preferences": {"keep": True},
        }
        self.db.patient_profiles.insert_one(self.patient_profile)
        self.db.mri_uploads.insert_one({"_id": "existing-mri", "patient_id": self.user_id})
        self.db.medical_reports.insert_one({"_id": "existing-report", "patient_id": self.user_id})
        self.db.research_consents.insert_one({"_id": "existing-consent", "patient_id": self.user_id})

    def start_verified_request(self, requested_role="researcher"):
        start = main.RoleAccessRequestStart(
            email=self.user["email"],
            password="a-valid-password",
            requested_role=requested_role,
            research_institution="Example Institute" if requested_role == "researcher" else None,
            research_interests=["MRI analysis"] if requested_role == "researcher" else [],
        )
        with patch.object(main, "secrets") as secrets_mock, \
                patch.object(main, "send_role_access_otp_email") as send_otp, \
                patch.object(main, "send_single_email"):
            secrets_mock.randbelow.return_value = 123456
            result = main.start_role_access_request(start)
            self.assertTrue(result["otp_sent"])
            send_otp.assert_called_once()

        verification = main.VerifyRoleAccessRequestOTP(
            email=self.user["email"],
            otp="123456",
            requested_role=requested_role,
        )
        with patch.object(main, "send_single_email"):
            result = main.verify_role_access_request(verification)
        return result

    def test_only_the_configured_admin_identity_can_review_requests(self):
        self.assertEqual(main.require_admin({"email": main.ADMIN_EMAIL})["email"], main.ADMIN_EMAIL)
        with self.assertRaises(HTTPException) as error:
            main.require_admin({"email": "other@example.com"})
        self.assertEqual(error.exception.status_code, 403)

    def test_request_requires_the_existing_account_password(self):
        request = main.RoleAccessRequestStart(
            email=self.user["email"],
            password="wrong-password",
            requested_role="researcher",
        )
        with self.assertRaises(HTTPException) as error:
            main.start_role_access_request(request)
        self.assertEqual(error.exception.status_code, 401)
        self.assertEqual(self.db.role_access_request_otps.documents, [])
        self.assertEqual(self.db.role_access_requests.documents, [])

    def test_existing_email_uses_otp_request_without_duplicating_or_granting_user(self):
        patient_data_before = dict(self.patient_profile)
        request = self.start_verified_request()

        self.assertEqual(request["request_status"], "pending")
        self.assertEqual(len(self.db.users.documents), 1)
        self.assertNotIn("researcher", main.authorized_roles(self.db.users.documents[0]))
        self.assertEqual(len(self.db.role_access_requests.documents), 1)
        self.assertEqual(self.db.patient_profiles.documents[0], patient_data_before)
        self.assertEqual(self.db.mri_uploads.documents[0]["_id"], "existing-mri")
        self.assertEqual(self.db.medical_reports.documents[0]["_id"], "existing-report")
        self.assertEqual(self.db.research_consents.documents[0]["_id"], "existing-consent")

        duplicate_start = main.RoleAccessRequestStart(
            email=self.user["email"],
            password="a-valid-password",
            requested_role="researcher",
        )
        duplicate = main.start_role_access_request(duplicate_start)
        self.assertEqual(duplicate["request_status"], "pending")
        self.assertEqual(len(self.db.role_access_requests.documents), 1)

    def test_approval_adds_researcher_to_same_user_and_keeps_patient_profile_and_records(self):
        request = self.start_verified_request()
        admin = {"_id": ObjectId(), "email": main.ADMIN_EMAIL}

        result = main.decide_role_access_request(
            request["request_id"],
            main.RoleAccessRequestDecision(decision="approved"),
            user=admin,
        )

        self.assertEqual(result["authorized_roles"], ["patient", "researcher"])
        self.assertEqual(len(self.db.users.documents), 1)
        self.assertEqual(self.db.users.documents[0]["_id"], self.user_id)
        self.assertEqual(self.db.users.documents[0]["role"], "patient")
        self.assertEqual(self.db.users.documents[0]["roles"], ["patient", "researcher"])
        self.assertEqual(main.resolve_active_portal(self.db.users.documents[0], "patient"), "patient")
        self.assertEqual(main.resolve_active_portal(self.db.users.documents[0], "researcher"), "researcher")
        self.assertEqual(self.db.patient_profiles.documents[0], self.patient_profile)
        self.assertEqual(self.db.researcher_profiles.documents[0]["institution"], "Example Institute")
        self.assertEqual(self.db.mri_uploads.documents[0]["_id"], "existing-mri")
        self.assertEqual(self.db.medical_reports.documents[0]["_id"], "existing-report")
        self.assertEqual(self.db.research_consents.documents[0]["_id"], "existing-consent")
        self.assertEqual(self.db.role_access_requests.documents[0]["request_status"], "approved")

    def test_login_synchronizes_an_approved_request_into_legacy_user_roles(self):
        request = self.start_verified_request()
        admin = {"_id": ObjectId(), "email": main.ADMIN_EMAIL}
        main.decide_role_access_request(
            request["request_id"],
            main.RoleAccessRequestDecision(decision="approved"),
            user=admin,
        )
        self.db.users.update_one({"_id": self.user_id}, {"$unset": {"roles": ""}})

        with patch.object(main, "secrets") as secrets_mock, \
                patch.object(main, "send_login_mfa_email"):
            secrets_mock.randbelow.return_value = 123456
            result = main.login(main.LoginRequest(
                email=self.user["email"],
                password="a-valid-password",
                active_portal="researcher",
            ))
        verified = main.verify_login_otp(main.VerifyLoginOTP(
            email=self.user["email"],
            otp="123456",
            active_portal="researcher",
        ))

        self.assertEqual(result["active_portal"], "researcher")
        self.assertEqual(result["authorized_roles"], ["patient", "researcher"])
        self.assertEqual(verified["active_portal"], "researcher")
        self.assertEqual(verified["authorized_roles"], ["patient", "researcher"])
        self.assertEqual(self.db.users.documents[0]["roles"], ["patient", "researcher"])
        self.assertEqual(self.db.role_access_requests.documents[0]["request_status"], "approved")

    def test_rejection_does_not_change_existing_authorized_roles(self):
        request = self.start_verified_request()
        admin = {"_id": ObjectId(), "email": main.ADMIN_EMAIL}

        result = main.decide_role_access_request(
            request["request_id"],
            main.RoleAccessRequestDecision(decision="rejected"),
            user=admin,
        )

        self.assertEqual(result["request_status"], "rejected")
        self.assertNotIn("roles", self.db.users.documents[0])
        self.assertEqual(self.db.users.documents[0]["role"], "patient")
        self.assertEqual(self.db.patient_profiles.documents[0], self.patient_profile)
        self.assertEqual(self.db.researcher_profiles.documents, [])


if __name__ == "__main__":
    unittest.main()
