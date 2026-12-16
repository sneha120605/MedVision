import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from bson import ObjectId
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from jose import jwt

from auth_utils import (
    account_is_active,
    authorized_roles,
    is_configured_admin,
    resolve_active_portal,
    roles_after_approval,
)
from patient_routes import require_patient, require_researcher, require_user


class FakeCollection:
    def __init__(self, documents):
        self.documents = documents

    def find_one(self, query):
        return next(
            (document for document in self.documents
             if all(document.get(key) == value for key, value in query.items())),
            None,
        )


class RoleResolutionTests(unittest.TestCase):
    def test_legacy_accounts_without_status_are_active(self):
        self.assertTrue(account_is_active({"role": "patient"}))
        self.assertFalse(account_is_active({"is_active": False}))
        self.assertFalse(account_is_active({"account_status": "suspended"}))

    def test_legacy_role_remains_authorized_without_roles_array(self):
        account = {"role": "patient"}

        self.assertEqual(authorized_roles(account), ["patient"])
        self.assertEqual(resolve_active_portal(account), "patient")

    def test_dual_role_account_uses_the_requested_portal(self):
        account = {"role": "patient", "roles": ["patient", "researcher"]}

        self.assertEqual(resolve_active_portal(account, "patient"), "patient")
        self.assertEqual(resolve_active_portal(account, "researcher"), "researcher")

    def test_selection_outside_authorized_roles_is_denied(self):
        patient = {"role": "patient", "roles": ["patient"]}
        researcher = {"role": "researcher", "roles": ["researcher"]}

        self.assertIsNone(resolve_active_portal(patient, "researcher"))
        self.assertIsNone(resolve_active_portal(researcher, "patient"))

    def test_only_known_roles_are_returned(self):
        account = {
            "role": "patient",
            "roles": ["patient", "admin", "researcher", "patient"],
        }

        self.assertEqual(authorized_roles(account), ["patient", "researcher"])

    def test_approval_adds_role_without_changing_primary_role(self):
        account = {"role": "patient"}

        self.assertEqual(roles_after_approval(account, "researcher"), ["patient", "researcher"])
        self.assertEqual(account["role"], "patient")

    def test_administrator_identity_uses_configured_verified_account_email(self):
        self.assertTrue(is_configured_admin({"email": "Admin@example.com"}, "admin@example.com"))
        self.assertFalse(is_configured_admin({"email": "other@example.com"}, "admin@example.com"))
        self.assertFalse(is_configured_admin({"email": "admin@example.com"}, None))


class BackendPortalAuthorizationTests(unittest.TestCase):
    secret = "test-only-signing-secret"

    def authenticated_user(self, account, active_portal, role=None):
        token_role = role or active_portal
        token = jwt.encode(
            {
                "sub": str(account["_id"]),
                "role": token_role,
                "active_portal": active_portal,
                "ver": account.get("auth_version", 0),
                "exp": datetime.now(timezone.utc) + timedelta(minutes=5),
            },
            self.secret,
            algorithm="HS256",
        )
        database = SimpleNamespace(
            users=FakeCollection([account]),
            revoked_tokens=FakeCollection([]),
        )
        request = SimpleNamespace(
            app=SimpleNamespace(
                state=SimpleNamespace(
                    db=database,
                    jwt_secret=self.secret,
                    jwt_algorithm="HS256",
                )
            )
        )
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        return require_user(request, credentials)

    def test_both_portals_are_available_to_a_dual_role_account(self):
        account = {
            "_id": ObjectId(),
            "role": "patient",
            "roles": ["patient", "researcher"],
            "email_verified": True,
        }

        patient_session = self.authenticated_user(account, "patient")
        researcher_session = self.authenticated_user(account, "researcher")

        self.assertEqual(require_patient(patient_session)["_active_portal"], "patient")
        self.assertEqual(require_researcher(researcher_session)["_active_portal"], "researcher")

    def test_patient_portal_guard_rejects_researcher_active_session(self):
        account = {
            "_id": ObjectId(),
            "role": "patient",
            "roles": ["patient", "researcher"],
            "email_verified": True,
        }
        session = self.authenticated_user(account, "researcher")

        with self.assertRaises(HTTPException) as error:
            require_patient(session)
        self.assertEqual(error.exception.status_code, 403)

    def test_active_portal_must_remain_in_current_database_roles(self):
        account = {
            "_id": ObjectId(),
            "role": "patient",
            "roles": ["patient"],
            "email_verified": True,
        }
        token = jwt.encode(
            {
                "sub": str(account["_id"]),
                "role": "researcher",
                "active_portal": "researcher",
                "exp": datetime.now(timezone.utc) + timedelta(minutes=5),
            },
            self.secret,
            algorithm="HS256",
        )
        database = SimpleNamespace(
            users=FakeCollection([account]),
            revoked_tokens=FakeCollection([]),
        )
        request = SimpleNamespace(
            app=SimpleNamespace(
                state=SimpleNamespace(
                    db=database,
                    jwt_secret=self.secret,
                    jwt_algorithm="HS256",
                )
            )
        )

        with self.assertRaises(HTTPException) as error:
            require_user(
                request,
                HTTPAuthorizationCredentials(scheme="Bearer", credentials=token),
            )
        self.assertEqual(error.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
