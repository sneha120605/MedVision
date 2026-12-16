
import os
import re
import secrets
import smtplib
import uuid
from pathlib import Path

from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from pymongo import MongoClient, ASCENDING
from pymongo.errors import DuplicateKeyError

from pwdlib import PasswordHash
from jose import jwt

from auth_utils import account_is_active, authorized_roles, is_configured_admin, resolve_active_portal, roles_after_approval
from patient_routes import require_user
from schemas import (
    PatientRegister,
    ResearcherRegister,
    VerifyRegistrationOTP,
    LoginRequest,
    VerifyLoginOTP,
    RoleAccessRequestStart,
    VerifyRoleAccessRequestOTP,
    RoleAccessRequestDecision,
)


# ==================================================
# 1. LOAD ENVIRONMENT VARIABLES
# ==================================================

load_dotenv()

MONGODB_URL = os.getenv("MONGODB_URL")

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_EMAIL = os.getenv("SMTP_EMAIL")
SMTP_APP_PASSWORD = os.getenv("SMTP_APP_PASSWORD")
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL")

JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
JWT_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "60"))

if not MONGODB_URL:
    raise ValueError("MONGODB_URL is missing in .env")

if not JWT_SECRET_KEY:
    raise ValueError("JWT_SECRET_KEY is missing in .env")


# ==================================================
# 2. MONGODB CONNECTION
# ==================================================

client = MongoClient(
    MONGODB_URL,
    tz_aware=True
)

db = client["MedVisionDB"]

users_collection = db["users"]
patient_profiles_collection = db["patient_profiles"]
researcher_profiles_collection = db["researcher_profiles"]

pending_registrations_collection = db["pending_registrations"]
pending_logins_collection = db["pending_logins"]
revoked_tokens_collection = db["revoked_tokens"]

for collection_name in (
    "mri_uploads",
    "analysis_results",
    "medical_reports",
    "research_consents",
    "audit_logs",
):
    db[collection_name].create_index([("patient_id", ASCENDING), ("created_at", -1)])

db.analysis_results.create_index([("patient_id", ASCENDING), ("analysis_id", ASCENDING)], unique=True)
db.research_consents.create_index([("consent", ASCENDING), ("status", ASCENDING), ("consent_withdrawn", ASCENDING), ("research_case_id", ASCENDING)])
db.research_dataset.create_index([("research_case_id", ASCENDING)], unique=True)
db.research_dataset.create_index([("status", ASCENDING), ("research_eligible", ASCENDING), ("created_at", -1)])
db.research_case_mappings.create_index([("research_case_id", ASCENDING)], unique=True)
db.research_case_mappings.create_index([("analysis_id", ASCENDING), ("patient_id", ASCENDING)])
db.researcher_saved_cases.create_index([("researcher_id", ASCENDING), ("case_id", ASCENDING)], unique=True)
db.role_access_requests.create_index([("user_id", ASCENDING), ("requested_role", ASCENDING)], unique=True)
db.role_access_requests.create_index([("request_status", ASCENDING), ("requested_at", -1)])
db.role_access_request_otps.create_index([("user_id", ASCENDING), ("requested_role", ASCENDING)], unique=True)
db.role_access_request_otps.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0)
revoked_tokens_collection.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0)


# ==================================================
# 3. DATABASE INDEXES
# ==================================================

users_collection.create_index(
    [("email", ASCENDING)],
    unique=True
)

pending_registrations_collection.create_index(
    [("email", ASCENDING)],
    unique=True
)

pending_registrations_collection.create_index(
    [("expires_at", ASCENDING)],
    expireAfterSeconds=0
)

pending_logins_collection.create_index(
    [("email", ASCENDING)],
    unique=True
)

pending_logins_collection.create_index(
    [("expires_at", ASCENDING)],
    expireAfterSeconds=0
)


# ==================================================
# 4. PASSWORD HASHING
# ==================================================

password_hash = PasswordHash.recommended()


# ==================================================
# 5. FASTAPI APPLICATION
# ==================================================

app = FastAPI(
    title="MedVision API",
    description="Backend API for MedVision",
    version="2.0.0"
)

storage_dir = Path(
    os.getenv("MRI_STORAGE_DIR", str(Path(__file__).with_name("private_uploads")))
).expanduser().resolve()
storage_dir.mkdir(parents=True, exist_ok=True)
app.state.db = db
app.state.mongo_client = client
app.state.jwt_secret = JWT_SECRET_KEY
app.state.jwt_algorithm = JWT_ALGORITHM
app.state.password_hash = password_hash
app.state.storage_dir = storage_dir
app.state.admin_email = ADMIN_EMAIL
app.state.prediction_api_url = os.getenv(
    "PREDICTION_API_URL",
    "http://127.0.0.1:8001/predict",
)


def require_admin(user=Depends(require_user)):
    if not ADMIN_EMAIL:
        raise HTTPException(status_code=503, detail="Role request review is not configured.")
    if not is_configured_admin(user, ADMIN_EMAIL):
        raise HTTPException(status_code=403, detail="Administrator access is required.")
    return user


# ==================================================
# 6. CORS CONFIGURATION
# ==================================================

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)


# ==================================================
# 7. EMAIL SENDING FUNCTION
# ==================================================

def send_single_email(to_email: str, subject: str, body: str):

    if not SMTP_EMAIL or not SMTP_APP_PASSWORD:
        raise RuntimeError("SMTP settings are missing in .env")

    message = EmailMessage()

    message["Subject"] = subject
    message["From"] = SMTP_EMAIL
    message["To"] = to_email

    message.set_content(body)

    with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:

        server.starttls()

        server.login(
            SMTP_EMAIL,
            SMTP_APP_PASSWORD
        )

        server.send_message(message)


# ==================================================
# 8. SEND OTP EMAIL
# ==================================================

def send_otp_email(email: str, name: str, otp: str):

    subject = "MedVision - Email Verification OTP"

    body = f"""
Hello {name},

Your MedVision verification OTP is:

{otp}

This OTP is valid for 5 minutes.

Please do not share this OTP with anyone.

If you did not request this verification, please ignore this email.

Regards,
MedVision Team
"""

    send_single_email(
        email,
        subject,
        body
    )


def send_login_mfa_email(email: str, name: str, mfa_code: str):

    subject = "MedVision - Login MFA Verification Code"

    body = f"""
Hello {name},

Your MedVision login Multi-Factor Authentication (MFA) code is:

{mfa_code}

This code is valid for 5 minutes.

Please do not share this code with anyone.

If you did not attempt to log in, please ignore this email.

Regards,
MedVision Security Team
"""

    send_single_email(
        email,
        subject,
        body
    )


def send_role_access_otp_email(email: str, name: str, role: str, otp: str):
    subject = "MedVision - Portal Access Request Verification"
    body = f"""
Hello {name},

Your one-time code to request {role} portal access is:

{otp}

This code is valid for 5 minutes. Verifying this code submits an access request; it does not grant the role.

If you did not request this, please ignore this email.

Regards,
MedVision Security Team
"""
    send_single_email(email, subject, body)


# ==================================================
# 9. REGISTRATION CONFIRMATION EMAILS
# ==================================================

def send_registration_emails(
    name: str,
    email: str,
    role: str
):

    user_email_sent = False
    admin_email_sent = False

    # Email to registered user
    try:

        subject = "MedVision - Registration Successful"

        body = f"""
Hello {name},

Your MedVision {role} account has been successfully created.

Your email address has been verified.

Thank you for joining MedVision.

Regards,
MedVision Team
"""

        send_single_email(
            email,
            subject,
            body
        )

        user_email_sent = True

    except Exception as error:
        print("User confirmation email error:", error)


    # Notification to admin
    if ADMIN_EMAIL:

        try:

            subject = "MedVision - New User Registration"

            body = f"""
Hello Admin,

A new user has registered on MedVision.

Name: {name}
Email: {email}
Role: {role}
Registration Time: {datetime.now(timezone.utc).isoformat()}

Regards,
MedVision System
"""

            send_single_email(
                ADMIN_EMAIL,
                subject,
                body
            )

            admin_email_sent = True

        except Exception as error:
            print("Admin notification email error:", error)

    return {
        "user_email_sent": user_email_sent,
        "admin_email_sent": admin_email_sent
    }


# ==================================================
# 10. START REGISTRATION AND SEND OTP
# ==================================================

def start_registration(
    name: str,
    email: str,
    password: str,
    role: str,
    institution: str = None
):

    email = email.lower().strip()

    existing_user = users_collection.find_one({
        "email": email
    })

    if existing_user:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists."
        )

    existing_pending = pending_registrations_collection.find_one({
        "email": email
    })

    now = datetime.now(timezone.utc)

    if existing_pending:

        last_sent = existing_pending.get("last_sent_at")

        if last_sent:

            elapsed = (now - last_sent).total_seconds()

            if elapsed < 60:
                raise HTTPException(
                    status_code=429,
                    detail="Please wait 60 seconds before requesting another OTP."
                )

    otp = f"{secrets.randbelow(1000000):06d}"

    pending_data = {
        "name": name,
        "email": email,
        "password": password_hash.hash(password),
        "otp_hash": password_hash.hash(otp),
        "role": role,
        "institution": institution,
        "attempts": 0,
        "created_at": now,
        "last_sent_at": now,
        "expires_at": now + timedelta(minutes=5)
    }

    pending_registrations_collection.replace_one(
        {"email": email},
        pending_data,
        upsert=True
    )

    try:

        send_otp_email(
            email,
            name,
            otp
        )

    except Exception as error:

        print("Registration OTP email error:", error)

        pending_registrations_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=502,
            detail="Unable to send registration OTP."
        )

    return {
        "message": "Registration OTP sent successfully.",
        "otp_sent": True,
        "email": email
    }


# ==================================================
# 11. PATIENT REGISTRATION
# ==================================================

@app.post("/register/patient")
def register_patient(patient: PatientRegister):

    return start_registration(
        name=patient.name.strip(),
        email=str(patient.email),
        password=patient.password,
        role="patient"
    )


# ==================================================
# 12. RESEARCHER REGISTRATION
# ==================================================

@app.post("/register/researcher")
def register_researcher(researcher: ResearcherRegister):

    return start_registration(
        name=researcher.name.strip(),
        email=str(researcher.email),
        password=researcher.password,
        role="researcher",
        institution=researcher.institution
    )


# ==================================================
# 13. VERIFY REGISTRATION OTP
# ==================================================

@app.post("/verify-registration-otp")
def verify_registration_otp(data: VerifyRegistrationOTP):

    email = str(data.email).lower().strip()

    pending = pending_registrations_collection.find_one({
        "email": email
    })

    if not pending:
        raise HTTPException(
            status_code=404,
            detail="No pending registration found. Please register again."
        )

    now = datetime.now(timezone.utc)

    if now >= pending["expires_at"]:

        pending_registrations_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=400,
            detail="Registration OTP expired. Please register again."
        )

    if pending.get("attempts", 0) >= 5:

        pending_registrations_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=429,
            detail="Maximum OTP attempts exceeded. Please register again."
        )

    if not password_hash.verify(
        data.otp,
        pending["otp_hash"]
    ):

        pending_registrations_collection.update_one(
            {
                "email": email,
                "attempts": {"$lt": 5}
            },
            {
                "$inc": {"attempts": 1}
            }
        )

        raise HTTPException(
            status_code=400,
            detail="Invalid OTP. Please try again."
        )

    if users_collection.find_one({"email": email}):

        pending_registrations_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists."
        )

    role = pending["role"]

    user_data = {
        "name": pending["name"],
        "email": email,
        "password": pending["password"],
        "role": role,
        "roles": [role],
        "email_verified": True,
        "created_at": now
    }

    user_id = None

    try:

        user_result = users_collection.insert_one(user_data)
        user_id = user_result.inserted_id

        profile_data = {
            "user_id": user_id,
            "name": pending["name"],
            "email": email,
            "created_at": now
        }

        if role == "patient":

            patient_profiles_collection.insert_one(
                profile_data
            )

        elif role == "researcher":

            profile_data["institution"] = pending.get("institution")

            researcher_profiles_collection.insert_one(
                profile_data
            )

        else:

            raise HTTPException(
                status_code=400,
                detail="Invalid registration role."
            )

    except DuplicateKeyError:

        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists."
        )

    except HTTPException:
        raise

    except Exception as error:

        print("Registration account creation error:", error)

        if user_id:
            users_collection.delete_one({
                "_id": user_id
            })

        raise HTTPException(
            status_code=500,
            detail="Account creation failed."
        )

    pending_registrations_collection.delete_one({
        "email": email
    })


    email_status = send_registration_emails(
        name=pending["name"],
        email=email,
        role=role
    )

    # Generate JWT token for automatic login after registration
    token_expiry = now + timedelta(
        minutes=JWT_EXPIRE_MINUTES
    )

    token_payload = {
        "sub": str(user_id),
        "email": email,
        "role": role,
        "active_portal": role,
        "roles": [role],
        "jti": uuid.uuid4().hex,
        "ver": 0,
        "exp": token_expiry
    }

    access_token = jwt.encode(
        token_payload,
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM
    )

    return {
        "message": "Email verified and registration completed successfully.",
        "email_verified": True,
        "access_token": access_token,
        "token_type": "bearer",
        "role": role,
        "active_portal": role,
        "authorized_roles": [role],
        "email": email,
        "expires_in": JWT_EXPIRE_MINUTES * 60,
        "user_email_sent": email_status["user_email_sent"],
        "admin_email_sent": email_status["admin_email_sent"]
    }



# ==================================================
# 14. LOGIN - VERIFY EMAIL AND PASSWORD
# ==================================================

def synchronize_approved_portal_roles(user):
    roles = authorized_roles(user)
    approved_requests = db.role_access_requests.find(
        {
            "user_id": user["_id"],
            "request_status": "approved",
        },
        {"requested_role": 1},
    )
    for access_request in approved_requests:
        requested_role = access_request.get("requested_role")
        if requested_role in {"patient", "researcher"} and requested_role not in roles:
            roles.append(requested_role)

    if roles == authorized_roles(user):
        return user

    update = users_collection.update_one(
        {"_id": user["_id"]},
        {"$set": {"roles": roles}},
    )
    if update.matched_count != 1:
        raise HTTPException(status_code=409, detail="Unable to synchronize approved portal access.")

    synchronized_user = dict(user)
    synchronized_user["roles"] = roles
    return synchronized_user


@app.post("/login")
def login(data: LoginRequest):

    email = str(data.email).lower().strip()

    user = users_collection.find_one({
        "email": email
    })

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password."
        )

    if not password_hash.verify(
        data.password,
        user["password"]
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password."
        )

    if not account_is_active(user):
        raise HTTPException(status_code=403, detail="This account is not active.")

    user = synchronize_approved_portal_roles(user)
    roles = authorized_roles(user)
    if not roles:
        raise HTTPException(
            status_code=403,
            detail="This account does not have an authorized portal."
        )

    active_portal = resolve_active_portal(user, data.active_portal)
    if active_portal is None:
        requested_portal = data.active_portal or "patient"
        message = (
            "Researcher access is not yet enabled for this account. Please request Researcher access."
            if requested_portal == "researcher"
            else "Patient access is not yet enabled for this account. Please request Patient access."
        )
        raise HTTPException(status_code=403, detail=message)

    now = datetime.now(timezone.utc)

    existing = pending_logins_collection.find_one({
        "email": email
    })

    if existing:

        last_sent = existing.get("last_sent_at")

        if last_sent:

            elapsed = (now - last_sent).total_seconds()

            if elapsed < 60:
                raise HTTPException(
                    status_code=429,
                    detail="Please wait 60 seconds before requesting another login OTP."
                )

    otp = f"{secrets.randbelow(1000000):06d}"

    pending_login = {
        "email": email,
        "user_id": str(user["_id"]),
        "role": user["role"],
        "active_portal": active_portal,
        "authorized_roles": roles,
        "otp_hash": password_hash.hash(otp),
        "attempts": 0,
        "created_at": now,
        "last_sent_at": now,
        "expires_at": now + timedelta(minutes=5)
    }

    pending_logins_collection.replace_one(
        {"email": email},
        pending_login,
        upsert=True
    )

    try:

        send_login_mfa_email(
    email,
    user.get("name", "User"),
    otp
)

    except Exception as error:

        print("Login OTP email error:", error)

        pending_logins_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=502,
            detail="Unable to send login OTP."
        )

    return {
        "message": "Login OTP sent to your registered email.",
        "otp_sent": True,
        "email": email,
        "active_portal": active_portal,
        "authorized_roles": roles,
    }


# ==================================================
# 15. VERIFY LOGIN OTP AND GENERATE JWT
# ==================================================

@app.post("/verify-login-otp")
def verify_login_otp(data: VerifyLoginOTP):

    email = str(data.email).lower().strip()

    pending = pending_logins_collection.find_one({
        "email": email
    })

    if not pending:
        raise HTTPException(
            status_code=404,
            detail="No pending login found. Please login again."
        )

    now = datetime.now(timezone.utc)

    if now >= pending["expires_at"]:

        pending_logins_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=400,
            detail="Login OTP expired. Please login again."
        )

    if pending.get("attempts", 0) >= 5:

        pending_logins_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=429,
            detail="Maximum OTP attempts exceeded. Please login again."
        )

    if not password_hash.verify(
        data.otp,
        pending["otp_hash"]
    ):

        pending_logins_collection.update_one(
            {
                "email": email,
                "attempts": {"$lt": 5}
            },
            {
                "$inc": {"attempts": 1}
            }
        )

        raise HTTPException(
            status_code=400,
            detail="Incorrect OTP. Please try again."
        )

    user = users_collection.find_one({
        "email": email
    })

    if not user or str(user["_id"]) != pending["user_id"]:

        pending_logins_collection.delete_one({
            "email": email
        })

        raise HTTPException(
            status_code=404,
            detail="User account not found."
        )

    if not account_is_active(user):
        pending_logins_collection.delete_one({"email": email})
        raise HTTPException(status_code=403, detail="This account is not active.")

    user = synchronize_approved_portal_roles(user)
    pending_portal = pending.get("active_portal", pending.get("role"))
    if data.active_portal is not None and data.active_portal != pending_portal:
        pending_logins_collection.delete_one({"email": email})
        raise HTTPException(
            status_code=400,
            detail="The selected portal changed during verification. Please sign in again."
        )

    roles = authorized_roles(user)
    active_portal = resolve_active_portal(user, pending_portal)
    if active_portal is None:
        pending_logins_collection.delete_one({"email": email})
        requested_portal = pending_portal or "patient"
        message = (
            "Researcher access is not yet enabled for this account. Please request Researcher access."
            if requested_portal == "researcher"
            else "Patient access is not yet enabled for this account. Please request Patient access."
        )
        raise HTTPException(status_code=403, detail=message)

    # Mark older verified accounts as email verified
    users_collection.update_one(
        {"_id": user["_id"]},
        {"$set": {"email_verified": True}}
    )

    token_expiry = now + timedelta(
        minutes=JWT_EXPIRE_MINUTES
    )

    token_payload = {
        "sub": str(user["_id"]),
        "email": email,
        "role": active_portal,
        "active_portal": active_portal,
        "roles": roles,
        "jti": uuid.uuid4().hex,
        "ver": user.get("auth_version", 0),
        "exp": token_expiry
    }

    access_token = jwt.encode(
        token_payload,
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM
    )

    pending_logins_collection.delete_one({
        "email": email
    })

    return {
        "message": "Login successful.",
        "access_token": access_token,
        "token_type": "bearer",
        "role": active_portal,
        "active_portal": active_portal,
        "authorized_roles": roles,
        "user": {
            "name": user.get("name", ""),
            "email": email,
        },
        "email": email,
        "expires_in": JWT_EXPIRE_MINUTES * 60
    }


@app.post("/role-access-requests")
def start_role_access_request(data: RoleAccessRequestStart):
    if not ADMIN_EMAIL:
        raise HTTPException(status_code=503, detail="Role request review is not configured.")

    email = str(data.email).lower().strip()
    user = users_collection.find_one({"email": email})
    if not user or not password_hash.verify(data.password, user.get("password", "")):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not account_is_active(user):
        raise HTTPException(status_code=403, detail="This account is not active.")

    user = synchronize_approved_portal_roles(user)
    roles = authorized_roles(user)
    if not roles:
        raise HTTPException(status_code=403, detail="This account has no active portal access.")
    if data.requested_role in roles:
        return {
            "already_authorized": True,
            "active_portal": data.requested_role,
            "message": f"{data.requested_role.title()} access is active. Sign in using that portal.",
        }

    existing_request = db.role_access_requests.find_one({
        "user_id": user["_id"],
        "requested_role": data.requested_role,
    })
    if existing_request and existing_request.get("request_status") in {"pending", "reviewing"}:
        return {
            "request_id": existing_request["_id"],
            "request_status": existing_request["request_status"],
            "message": "Your portal access request is already awaiting administrator review.",
        }

    otp_id = f"{user['_id']}:{data.requested_role}"
    existing_otp = db.role_access_request_otps.find_one({"_id": otp_id})
    now = datetime.now(timezone.utc)
    if existing_otp and existing_otp.get("last_sent_at"):
        elapsed = (now - existing_otp["last_sent_at"]).total_seconds()
        if elapsed < 60:
            raise HTTPException(
                status_code=429,
                detail="Please wait 60 seconds before requesting another verification code.",
            )

    otp = f"{secrets.randbelow(1000000):06d}"
    db.role_access_request_otps.replace_one(
        {"_id": otp_id},
        {
            "_id": otp_id,
            "user_id": user["_id"],
            "email": email,
            "requested_role": data.requested_role,
            "research_institution": (
                data.research_institution.strip()
                if data.requested_role == "researcher" and data.research_institution
                else None
            ),
            "research_interests": (
                list(dict.fromkeys(
                    interest.strip()[:120]
                    for interest in data.research_interests
                    if interest.strip()
                ))[:20]
                if data.requested_role == "researcher"
                else []
            ),
            "otp_hash": password_hash.hash(otp),
            "attempts": 0,
            "created_at": now,
            "last_sent_at": now,
            "expires_at": now + timedelta(minutes=5),
        },
        upsert=True,
    )
    try:
        send_role_access_otp_email(
            email,
            user.get("name", "MedVision user"),
            data.requested_role,
            otp,
        )
    except Exception:
        db.role_access_request_otps.delete_one({"_id": otp_id})
        raise HTTPException(status_code=502, detail="Unable to send the access request verification code.")

    return {
        "otp_sent": True,
        "email": email,
        "requested_role": data.requested_role,
        "message": "A verification code was sent to the email address on the existing account.",
    }


@app.post("/role-access-requests/verify")
def verify_role_access_request(data: VerifyRoleAccessRequestOTP):
    email = str(data.email).lower().strip()
    user = users_collection.find_one({"email": email})
    if not user or not account_is_active(user):
        raise HTTPException(status_code=401, detail="The account could not be verified.")

    user = synchronize_approved_portal_roles(user)
    otp_id = f"{user['_id']}:{data.requested_role}"
    pending = db.role_access_request_otps.find_one({"_id": otp_id, "email": email})
    if not pending:
        raise HTTPException(status_code=404, detail="No pending access verification was found. Request a new code.")

    now = datetime.now(timezone.utc)
    if now >= pending["expires_at"]:
        db.role_access_request_otps.delete_one({"_id": otp_id})
        raise HTTPException(status_code=400, detail="The verification code expired. Request a new code.")
    if pending.get("attempts", 0) >= 5:
        db.role_access_request_otps.delete_one({"_id": otp_id})
        raise HTTPException(status_code=429, detail="Maximum verification attempts exceeded. Request a new code.")
    if not password_hash.verify(data.otp, pending["otp_hash"]):
        db.role_access_request_otps.update_one(
            {"_id": otp_id, "attempts": {"$lt": 5}},
            {"$inc": {"attempts": 1}},
        )
        raise HTTPException(status_code=400, detail="Incorrect verification code.")

    if user["_id"] != pending["user_id"] or data.requested_role in authorized_roles(user):
        db.role_access_request_otps.delete_one({"_id": otp_id})
        raise HTTPException(status_code=409, detail="This access request is no longer available.")

    request_filter = {"user_id": user["_id"], "requested_role": data.requested_role}
    existing_request = db.role_access_requests.find_one(request_filter)
    if existing_request and existing_request.get("request_status") in {"pending", "reviewing"}:
        db.role_access_request_otps.delete_one({"_id": otp_id})
        return {
            "request_id": existing_request["_id"],
            "request_status": existing_request["request_status"],
            "message": "Your portal access request is awaiting administrator review.",
        }

    if existing_request and existing_request.get("request_status") == "approved":
        db.role_access_request_otps.delete_one({"_id": otp_id})
        raise HTTPException(status_code=409, detail="This access request has already been approved.")

    request_id = existing_request["_id"] if existing_request else uuid.uuid4().hex
    request_values = {
        "request_id": request_id,
        "user_id": user["_id"],
        "requested_role": data.requested_role,
        "research_institution": pending.get("research_institution"),
        "research_interests": pending.get("research_interests", []),
        "request_status": "pending",
        "requested_at": now,
        "reviewed_at": None,
        "reviewed_by": None,
    }
    if existing_request:
        reopened = db.role_access_requests.update_one(
            {**request_filter, "request_status": "rejected"},
            {
                "$push": {
                    "review_history": {
                        "request_status": "rejected",
                        "reviewed_at": existing_request.get("reviewed_at"),
                        "reviewed_by": existing_request.get("reviewed_by"),
                    }
                },
                "$set": request_values,
                "$unset": {"review_note": ""},
            },
        )
        if reopened.modified_count != 1:
            current_request = db.role_access_requests.find_one(request_filter)
            db.role_access_request_otps.delete_one({"_id": otp_id})
            if current_request and current_request.get("request_status") in {"pending", "reviewing"}:
                return {
                    "request_id": current_request["_id"],
                    "request_status": current_request["request_status"],
                    "message": "Your portal access request is awaiting administrator review.",
                }
            raise HTTPException(status_code=409, detail="This access request has already been reviewed.")
    else:
        try:
            db.role_access_requests.insert_one({"_id": request_id, **request_values})
        except DuplicateKeyError:
            current_request = db.role_access_requests.find_one(request_filter)
            db.role_access_request_otps.delete_one({"_id": otp_id})
            if current_request and current_request.get("request_status") in {"pending", "reviewing"}:
                return {
                    "request_id": current_request["_id"],
                    "request_status": current_request["request_status"],
                    "message": "Your portal access request is awaiting administrator review.",
                }
            raise HTTPException(status_code=409, detail="This access request already exists.")

    db.users.update_one({"_id": user["_id"]}, {"$set": {"email_verified": True}})
    db.audit_logs.insert_one({
        "actor_id": user["_id"],
        "event": "role_access.requested",
        "resource_id": request_id,
        "details": {"requested_role": data.requested_role},
        "created_at": now,
    })
    db.role_access_request_otps.delete_one({"_id": otp_id})

    notification_sent = False
    try:
        send_single_email(
            ADMIN_EMAIL,
            "MedVision - Portal access request",
            (
                f"A verified MedVision account has requested {data.requested_role} access.\n\n"
                f"Request ID: {request_id}\n"
                f"Account email: {email}\n"
                "Review this request from the administrator's authenticated MedVision portal."
            ),
        )
        notification_sent = True
    except Exception as error:
        print("Role access notification delivery failed:", type(error).__name__)

    return {
        "request_id": request_id,
        "request_status": "pending",
        "admin_notification_sent": notification_sent,
        "message": "Your verified access request was submitted for administrator review.",
    }


@app.get("/admin/role-access-requests")
def list_role_access_requests(user=Depends(require_admin)):
    requests = list(
        db.role_access_requests.find({"request_status": "pending"})
        .sort("requested_at", -1)
        .limit(100)
    )
    items = []
    for access_request in requests:
        account = users_collection.find_one({"_id": access_request["user_id"]})
        if not account:
            continue
        items.append({
            "request_id": access_request["request_id"],
            "name": account.get("name", ""),
            "email": account.get("email", ""),
            "requested_role": access_request["requested_role"],
            "research_institution": access_request.get("research_institution"),
            "research_interests": access_request.get("research_interests", []),
            "request_status": access_request["request_status"],
            "requested_at": access_request.get("requested_at"),
        })
    return {"items": items}


@app.post("/admin/role-access-requests/{request_id}/decision")
def decide_role_access_request(
    request_id: str,
    data: RoleAccessRequestDecision,
    user=Depends(require_admin),
):
    if not re.fullmatch(r"[a-f0-9]{32}", request_id):
        raise HTTPException(status_code=404, detail="Access request not found.")

    with client.start_session() as session:
        with session.start_transaction():
            access_request = db.role_access_requests.find_one(
                {"_id": request_id, "request_status": "pending"},
                session=session,
            )
            if not access_request:
                raise HTTPException(status_code=404, detail="Access request not found or already reviewed.")

            applicant = users_collection.find_one(
                {"_id": access_request["user_id"], "email_verified": True},
                session=session,
            )
            if not applicant or not account_is_active(applicant):
                raise HTTPException(status_code=409, detail="The requesting account is no longer eligible.")

            roles = authorized_roles(applicant)
            requested_role = access_request["requested_role"]
            if data.decision == "approved":
                updated_roles = roles_after_approval(applicant, requested_role)
                if updated_roles != roles:
                    role_update = users_collection.update_one(
                        {"_id": applicant["_id"]},
                        {"$set": {"roles": updated_roles}},
                        session=session,
                    )
                    if role_update.matched_count != 1:
                        raise HTTPException(status_code=409, detail="The requesting account changed during review.")
                profile_collection = (
                    researcher_profiles_collection if requested_role == "researcher"
                    else patient_profiles_collection
                )
                profile_set = {}
                if requested_role == "researcher":
                    if access_request.get("research_institution"):
                        profile_set["institution"] = access_request["research_institution"]
                    if access_request.get("research_interests"):
                        profile_set["interests"] = access_request["research_interests"]
                profile_collection.update_one(
                    {"user_id": applicant["_id"]},
                    {
                        "$setOnInsert": {
                            "user_id": applicant["_id"],
                            "name": applicant.get("name", ""),
                            "email": applicant.get("email", ""),
                            "created_at": datetime.now(timezone.utc),
                        },
                        **({"$set": profile_set} if profile_set else {}),
                    },
                    upsert=True,
                    session=session,
                )

            reviewed_at = datetime.now(timezone.utc)
            request_update = db.role_access_requests.update_one(
                {"_id": request_id, "request_status": "pending"},
                {
                    "$set": {
                        "request_status": data.decision,
                        "reviewed_at": reviewed_at,
                        "reviewed_by": user["_id"],
                    }
                },
                session=session,
            )
            if request_update.modified_count != 1:
                raise HTTPException(status_code=409, detail="This access request was already reviewed.")
            db.audit_logs.insert_one({
                "actor_id": user["_id"],
                "event": f"role_access.{data.decision}",
                "resource_id": request_id,
                "details": {"requested_role": requested_role},
                "created_at": reviewed_at,
            }, session=session)

    return {
        "request_id": request_id,
        "request_status": data.decision,
        "authorized_roles": (
            [*roles, requested_role]
            if data.decision == "approved" and requested_role not in roles
            else roles
        ),
    }


# ==================================================
# 16. HOME ROUTE
# ==================================================

@app.get("/")
def home():

    return {
        "message": "Welcome to MedVision API"
    }


# ==================================================
# 17. HEALTH CHECK
# ==================================================

@app.get("/health")
def health_check():

    try:

        client.admin.command("ping")

        return {
            "status": "healthy",
            "database": "connected"
        }

    except Exception as error:

        print("Database health check error:", error)

        raise HTTPException(
            status_code=503,
            detail="Database connection failed."
        )


from patient_routes import router as patient_router
from researcher_routes import router as researcher_router

app.include_router(patient_router)
app.include_router(researcher_router)
