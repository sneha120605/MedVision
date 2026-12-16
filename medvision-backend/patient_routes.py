import io
import logging
import re
import uuid
import warnings
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Optional
from xml.sax.saxutils import escape

import requests
from bson import ObjectId
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from PIL import Image as PILImage
from PIL import ImageOps
from pydantic import BaseModel, Field
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import Image as PDFImage
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
from starlette.concurrency import run_in_threadpool

from auth_utils import account_is_active, authorized_roles, is_configured_admin


logger = logging.getLogger("medvision.patient_api")
router = APIRouter()
bearer_scheme = HTTPBearer(auto_error=False)
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
CONSENT_VERSION = "2.0"
RESEARCH_DATA_CATEGORIES = ["mri_image", "ai_analysis_report", "scan_dimensions"]
ALLOWED_CLASSES = {"glioma", "meningioma", "pituitary", "notumor"}
ALLOWED_CATEGORIES = {
    "glioma": "Glioma",
    "meningioma": "Meningioma",
    "pituitary": "Pituitary",
    "notumor": "No Tumor",
}


class ProfileUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    phone: Optional[str] = Field(default=None, max_length=30)


class SettingsUpdate(BaseModel):
    notifications: Optional[dict[str, bool]] = None


class ConsentUpdate(BaseModel):
    consent: bool


class PasswordUpdate(BaseModel):
    current_password: str = Field(min_length=8, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


def utc_now():
    return datetime.now(timezone.utc)


def get_collections(request: Request):
    return request.app.state.db


def require_user(request: Request, credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)):
    if not credentials:
        raise HTTPException(status_code=401, detail="Sign in to access this portal.")

    try:
        payload = jwt.decode(
            credentials.credentials,
            request.app.state.jwt_secret,
            algorithms=[request.app.state.jwt_algorithm],
        )
    except JWTError:
        raise HTTPException(status_code=401, detail="Your session is invalid or has expired.")

    subject = payload.get("sub")
    if not subject or not ObjectId.is_valid(subject):
        raise HTTPException(status_code=401, detail="Your session is invalid or has expired.")

    db = get_collections(request)
    user = db.users.find_one({"_id": ObjectId(subject)})
    if not user or not user.get("email_verified", False):
        raise HTTPException(status_code=401, detail="Your account is unavailable or unverified.")
    if not account_is_active(user):
        raise HTTPException(status_code=403, detail="This account is not active.")

    roles = authorized_roles(user)
    active_portal = payload.get("active_portal", payload.get("role"))
    if active_portal != payload.get("role") or active_portal not in roles:
        raise HTTPException(status_code=403, detail="Your account role does not permit this request.")

    if payload.get("ver", 0) != user.get("auth_version", 0):
        raise HTTPException(status_code=401, detail="Your session has been revoked. Sign in again.")

    token_id = payload.get("jti")
    if token_id and db.revoked_tokens.find_one({"_id": token_id}):
        raise HTTPException(status_code=401, detail="Your session has been revoked. Sign in again.")

    return {
        **user,
        "_active_portal": active_portal,
        "_authorized_roles": roles,
    }


@router.get("/auth/session")
def auth_session(request: Request, user=Depends(require_user)):
    admin_email = getattr(request.app.state, "admin_email", None)
    return {
        "active_portal": user["_active_portal"],
        "authorized_roles": user["_authorized_roles"],
        "is_admin": is_configured_admin(user, admin_email),
        "user": {
            "name": user.get("name", ""),
            "email": user.get("email", ""),
        },
    }


def require_patient(user=Depends(require_user)):
    if user.get("_active_portal", user.get("role")) != "patient":
        raise HTTPException(status_code=403, detail="Patient access is required.")
    return user


def require_researcher(user=Depends(require_user)):
    if user.get("_active_portal", user.get("role")) != "researcher":
        raise HTTPException(status_code=403, detail="Researcher access is required.")
    return user


def audit_event(db, user_id, event, resource_id=None, details=None):
    db.audit_logs.insert_one({
        "patient_id": user_id,
        "actor_id": user_id,
        "event": event,
        "resource_id": resource_id,
        "details": details or {},
        "created_at": utc_now(),
    })


def patient_id(user):
    return user["_id"]


def claim_analysis_operation(db, scope, operation, statuses=None):
    query = {**scope, "operation": {"$exists": False}}
    if statuses is not None:
        query["status"] = {"$in": statuses}
    result = db.mri_uploads.update_one(
        query,
        {"$set": {"operation": operation}},
    )
    return result.modified_count == 1


def release_analysis_operation(db, scope, operation, status=None):
    update = {"$unset": {"operation": ""}}
    if status is not None:
        update["$set"] = {"status": status}
    db.mri_uploads.update_one(
        {**scope, "operation": operation},
        update,
    )


def private_file(request: Request, key: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{32}\.(?:png|jpg|webp|pdf)", key):
        raise HTTPException(status_code=404, detail="File not found.")
    path = (request.app.state.storage_dir / key).resolve()
    if path.parent != request.app.state.storage_dir.resolve() or not path.is_file():
        raise HTTPException(status_code=404, detail="File not found.")
    return path


async def validate_and_sanitize_image(upload: UploadFile):
    media_type = (upload.content_type or "").lower()
    if media_type not in {"image/jpeg", "image/png"}:
        raise HTTPException(status_code=415, detail="Upload a JPG or PNG MRI image.")

    contents = await upload.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        raise HTTPException(status_code=400, detail="The selected image is empty.")
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Choose an image smaller than 20 MB.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", PILImage.DecompressionBombWarning)
            source = PILImage.open(io.BytesIO(contents))
            if source.format not in {"JPEG", "PNG"}:
                raise HTTPException(status_code=415, detail="The uploaded file is not a supported JPG or PNG image.")
            if source.width * source.height > MAX_IMAGE_PIXELS:
                raise HTTPException(status_code=413, detail="The image dimensions exceed the supported limit.")
            expected_format = "JPEG" if media_type == "image/jpeg" else "PNG"
            if source.format != expected_format:
                raise HTTPException(status_code=415, detail="The uploaded file type does not match its image data.")
            image = ImageOps.exif_transpose(source).convert("RGB")
            width, height = image.size
            output = io.BytesIO()
            extension = "jpg" if source.format == "JPEG" else "png"
            if extension == "jpg":
                image.save(output, format="JPEG", quality=95, optimize=True)
            else:
                image.save(output, format="PNG", optimize=True)
    except HTTPException:
        raise
    except (PILImage.UnidentifiedImageError, PILImage.DecompressionBombError, PILImage.DecompressionBombWarning, OSError, ValueError):
        raise HTTPException(status_code=400, detail="The uploaded file is not a valid, readable MRI image.")

    sanitized = output.getvalue()
    if len(sanitized) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The processed image exceeds the 20 MB storage limit.")
    safe_name = Path(upload.filename or "brain-mri").name
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", safe_name)[:120] or "brain-mri"
    return sanitized, extension, width, height, safe_name


def write_private_file(request: Request, key: str, contents: bytes):
    path = private_file_path(request, key)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(contents)
    temporary.replace(path)
    return path


def private_file_path(request: Request, key: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{32}\.(?:png|jpg|webp|pdf)", key):
        raise ValueError("Invalid generated storage key.")
    return request.app.state.storage_dir / key


async def validate_and_sanitize_avatar(upload: UploadFile):
    media_types = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
    media_type = (upload.content_type or "").lower()
    if media_type not in media_types:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG, or WEBP profile image.")

    contents = await upload.read(MAX_AVATAR_UPLOAD_BYTES + 1)
    if not contents:
        raise HTTPException(status_code=400, detail="The selected profile image is empty.")
    if len(contents) > MAX_AVATAR_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Choose a profile image smaller than 5 MB.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", PILImage.DecompressionBombWarning)
            source = PILImage.open(io.BytesIO(contents))
            if source.format not in {"JPEG", "PNG", "WEBP"}:
                raise HTTPException(status_code=415, detail="The uploaded file is not a supported profile image.")
            if source.width * source.height > MAX_IMAGE_PIXELS:
                raise HTTPException(status_code=413, detail="The profile image dimensions exceed the supported limit.")
            if source.format != media_types[media_type]:
                raise HTTPException(status_code=415, detail="The uploaded file type does not match its image data.")
            image = ImageOps.exif_transpose(source).convert("RGB")
            output = io.BytesIO()
            extension = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[source.format]
            if extension == "jpg":
                image.save(output, format="JPEG", quality=95, optimize=True)
            elif extension == "png":
                image.save(output, format="PNG", optimize=True)
            else:
                image.save(output, format="WEBP", quality=90, method=6)
    except HTTPException:
        raise
    except (PILImage.UnidentifiedImageError, PILImage.DecompressionBombError, PILImage.DecompressionBombWarning, OSError, ValueError):
        raise HTTPException(status_code=400, detail="The uploaded file is not a valid, readable profile image.")

    sanitized = output.getvalue()
    if len(sanitized) > MAX_AVATAR_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The processed profile image exceeds the 5 MB storage limit.")
    return sanitized, extension


def build_report(request: Request, analysis: dict, image_key: str, image_details: dict):
    output = io.BytesIO()
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(
        name="MedVisionTitle",
        parent=styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=19,
        leading=23,
        textColor=colors.HexColor("#193653"),
        alignment=TA_CENTER,
        spaceAfter=12,
    ))
    styles.add(ParagraphStyle(
        name="MedVisionBody",
        parent=styles["BodyText"],
        fontSize=9,
        leading=13,
        textColor=colors.HexColor("#40566d"),
        spaceAfter=8,
    ))
    category = ALLOWED_CATEGORIES[analysis["predicted_class"]]
    score = analysis["confidence"]
    disclaimer = (
        "Research prototype output, not a medical diagnosis. Confidence is the model's "
        "score for its selected class, not the probability that a person has a disease. "
        "A qualified radiologist must review the full MRI and clinical context."
    )
    summaries = {
        "glioma": "Glioma is a group of tumors that begin in supportive cells of the brain or spinal cord. The model category does not confirm a tumor.",
        "meningioma": "Meningioma begins in the protective membranes around the brain or spinal cord. The model category does not confirm a tumor.",
        "pituitary": "The pituitary is a hormone-producing gland at the base of the brain. The model category does not confirm a pituitary tumor.",
        "notumor": "The model assigned this image to its No Tumor category. This does not prove that the MRI is normal or rule out other conditions.",
    }
    education = {
        "glioma": [
            ("Types and classification", "Gliomas include several tumor types. WHO CNS grade depends on the exact confirmed type and specialist review, often including tissue and molecular tests."),
            ("Causes and risk factors", "The cause is often unknown. Prior high-dose radiation and rare inherited conditions can increase risk; this model cannot assess a person's risk."),
            ("Symptoms and complications", "Possible symptoms vary and may include seizures, headache or changes in movement, speech or vision. The model does not detect these complications."),
            ("Diagnosis", "Clinicians may use complete MRI studies, neurological examination and, when indicated, biopsy with molecular testing."),
            ("General treatment and outlook", "Depending on confirmed findings, options may include monitoring, surgery, radiation or medicines. Outlook varies by tumor type, grade, molecular markers and overall health."),
        ],
        "meningioma": [
            ("Types and classification", "Meningiomas are classified by specialist tissue examination. WHO CNS grades 1–3 describe different tumor features; this classifier cannot determine a grade."),
            ("Causes and risk factors", "The cause is often unknown. Age, prior head radiation and some inherited conditions can be associated with risk."),
            ("Symptoms and complications", "Many cause no symptoms. Pressure on nearby structures can affect vision, hearing, movement or balance; no such finding is available from this model."),
            ("Diagnosis", "Clinical review and MRI may be followed by monitoring or tissue analysis when appropriate."),
            ("General treatment and outlook", "Monitoring, surgery or radiation may be considered depending on confirmed location, growth, symptoms and grade. Outlook varies."),
        ],
        "pituitary": [
            ("Types and classification", "Pituitary tumors may be described by hormone activity and measured size. Clinicians use 10 mm to distinguish microadenomas from macroadenomas; this model does not measure size or hormones."),
            ("Causes and risk factors", "The cause is usually unknown. Some rare inherited syndromes can increase risk."),
            ("Symptoms and complications", "Possible effects include hormone changes, headaches or vision changes, depending on actual findings."),
            ("Diagnosis", "Evaluation may include hormone tests, dedicated pituitary MRI, visual-field testing and specialist review."),
            ("General treatment and outlook", "Depending on confirmed results, options may include monitoring, clinician-prescribed medicines, surgery or radiation. Outlook depends on type, hormone effects and response."),
        ],
        "notumor": [
            ("What this category means", "The model selected its No Tumor class. It does not prove the MRI is normal or rule out other diseases."),
            ("Symptoms and follow-up", "Symptoms should be assessed independently. A radiologist reviews the complete MRI and clinical history and may recommend other tests."),
            ("General care", "This model output does not recommend or rule out treatment. Follow the advice of the clinician responsible for the scan."),
        ],
    }

    document = SimpleDocTemplate(
        output,
        pagesize=letter,
        rightMargin=0.65 * inch,
        leftMargin=0.65 * inch,
        topMargin=0.55 * inch,
        bottomMargin=0.55 * inch,
        title="MedVision Brain MRI Analysis Report",
    )
    elements = [
        Paragraph("MedVision Brain MRI Analysis Report", styles["MedVisionTitle"]),
        Paragraph("AI classification output and patient education", styles["Heading2"]),
        Paragraph(f"<b>Analysis ID:</b> {escape(analysis['analysis_id'])}", styles["MedVisionBody"]),
        Paragraph(f"<b>Created:</b> {escape(analysis['created_at'].strftime('%Y-%m-%d %H:%M UTC'))}", styles["MedVisionBody"]),
        Paragraph(f"<b>Model prediction:</b> {escape(category)}", styles["MedVisionBody"]),
        Paragraph(f"<b>Model confidence:</b> {score:.2f}%", styles["MedVisionBody"]),
        Paragraph(f"<b>Image dimensions:</b> {image_details['width']} × {image_details['height']} pixels", styles["MedVisionBody"]),
        Paragraph(f"<b>General education:</b> {escape(summaries[analysis['predicted_class']])}", styles["MedVisionBody"]),
        Paragraph("Disease education (general, not image-specific)", styles["Heading2"]),
    ]
    for heading, text in education[analysis["predicted_class"]]:
        elements.append(Paragraph(f"<b>{escape(heading)}:</b> {escape(text)}", styles["MedVisionBody"]))
    elements.extend([
        Paragraph(f"<b>Grade and stage:</b> Not established. The four-class classifier does not determine tumor grade or cancer stage. Additional clinical evidence is required.", styles["MedVisionBody"]),
        Paragraph("<b>Image-specific findings:</b> No localization, size, segmentation, orientation or image-quality output is provided by this model.", styles["MedVisionBody"]),
        Paragraph(f"<b>General follow-up:</b> Discuss the complete MRI and its radiology report with the clinician who requested the scan. Treatment decisions require a confirmed diagnosis and individual medical assessment.", styles["MedVisionBody"]),
        Paragraph(f"<b>Medical terms:</b> A classifier sorts an input into learned categories. A radiologist is a doctor trained to interpret medical images. Segmentation marks image boundaries; no segmentation output is available here.", styles["MedVisionBody"]),
    ]
    )

    image_path = private_file(request, image_key)
    with PILImage.open(image_path) as image:
        image_width, image_height = image.size
    display_width = 6.7 * inch
    display_height = min(3.2 * inch, display_width * image_height / image_width)
    elements.extend([
        Paragraph("Uploaded image", styles["Heading2"]),
        PDFImage(str(image_path), width=display_width, height=display_height, kind="proportional"),
        Spacer(1, 8),
        Paragraph(f"<b>Medical disclaimer:</b> {escape(disclaimer)} Do not delay care because of this result.", styles["MedVisionBody"]),
        Paragraph('Educational references: <link href="https://www.ninds.nih.gov/health-information/disorders/brain-and-spinal-cord-tumors" color="#2874c8">NINDS brain and spinal cord tumors</link>; <link href="https://www.cancer.gov/types/brain/hp/adult-brain-treatment-pdq" color="#2874c8">NCI adult CNS tumor treatment</link>; <link href="https://www.niddk.nih.gov/health-information/endocrine-diseases/pituitary-tumors" color="#2874c8">NIDDK pituitary tumors</link>.', styles["MedVisionBody"]),
    ])
    document.build(elements)
    return output.getvalue()


def report_for_analysis(request: Request, db, analysis: dict, upload: dict):
    pdf_bytes = build_report(request, analysis, upload["storage_key"], upload["image_details"])
    report_id = uuid.uuid4().hex
    storage_key = f"{report_id}.pdf"
    write_private_file(request, storage_key, pdf_bytes)
    report = {
        "_id": report_id,
        "report_id": report_id,
        "analysis_id": analysis["analysis_id"],
        "patient_id": analysis["patient_id"],
        "name": f"MedVision MRI report {analysis['analysis_id'][:8]}.pdf",
        "storage_key": storage_key,
        "created_at": utc_now(),
    }
    db.medical_reports.insert_one(report)
    audit_event(db, analysis["patient_id"], "report.created", analysis["analysis_id"])
    return report


def stage_research_case(request: Request, db, analysis: dict, upload: dict) -> Optional[dict]:
    analysis_id = analysis["analysis_id"]
    owner_id = analysis["patient_id"]
    consent = db.research_consents.find_one({"_id": analysis_id, "patient_id": owner_id})
    if (
        not consent
        or consent.get("consent") is not True
        or consent.get("status") != "active"
        or consent.get("consent_withdrawn") is True
    ):
        return None
    if analysis.get("status") != "completed" or upload.get("status") != "completed":
        db.research_consents.update_one(
            {"_id": analysis_id, "patient_id": owner_id},
            {"$set": {"research_sync_status": "waiting_for_analysis", "updated_at": utc_now()}},
        )
        return None

    permitted_categories = [
        category for category in consent.get("permitted_data_categories", [])
        if category in RESEARCH_DATA_CATEGORIES
    ]
    if not {"mri_image", "ai_analysis_report"}.issubset(permitted_categories):
        db.research_consents.update_one(
            {"_id": analysis_id, "patient_id": owner_id},
            {"$set": {"research_sync_status": "missing_permission", "updated_at": utc_now()}},
        )
        return None

    case_id = consent.get("research_case_id")
    mapping_by_case = (
        db.research_case_mappings.find_one({"research_case_id": case_id})
        if isinstance(case_id, str)
        else None
    )
    mapping_by_analysis = db.research_case_mappings.find_one({
        "analysis_id": analysis_id,
        "patient_id": owner_id,
    })
    mapping = mapping_by_analysis or mapping_by_case
    mapping_is_valid = bool(
        mapping
        and mapping.get("patient_id") == owner_id
        and mapping.get("analysis_id") == analysis_id
        and isinstance(mapping.get("research_case_id"), str)
    )
    if mapping_is_valid:
        case_id = mapping["research_case_id"]
    existing = db.research_dataset.find_one({"research_case_id": case_id}) if isinstance(case_id, str) else None
    if mapping and not mapping_is_valid:
        case_id = f"MV-RES-{uuid.uuid4().hex[:12].upper()}"
        existing = None
        mapping = None
    elif not mapping and not existing:
        case_id = f"MV-RES-{uuid.uuid4().hex[:12].upper()}"
        existing = None

    image_key = (
        existing.get("deidentified_mri_path") or existing.get("staged_image_storage_key")
        if existing
        else mapping.get("staged_image_storage_key") if mapping else None
    )
    image_is_reusable = (
        isinstance(image_key, str)
        and image_key != upload.get("storage_key")
        and re.fullmatch(r"[a-f0-9]{32}\.(?:png|jpg)", image_key) is not None
    )
    if image_is_reusable:
        try:
            private_file(request, image_key)
        except HTTPException:
            image_is_reusable = False

    if not image_is_reusable:
        extension = Path(upload["storage_key"]).suffix.lower().lstrip(".")
        if extension not in {"png", "jpg"}:
            raise ValueError("Unsupported source image extension for research staging.")
        image_key = f"{uuid.uuid4().hex}.{extension}"
        source_contents = private_file(request, upload["storage_key"]).read_bytes()
        write_private_file(request, image_key, source_contents)

    now = utc_now()
    predicted_category = analysis.get("predicted_class")
    confidence = analysis.get("confidence")
    if not isinstance(predicted_category, str) or predicted_category not in ALLOWED_CLASSES:
        predicted_category = None
    if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not 0 <= confidence <= 100:
        confidence = None
    image_details = upload.get("image_details")
    image_details = image_details if isinstance(image_details, dict) else {}

    deidentification_verified = bool(
        existing
        and image_is_reusable
        and existing.get("deidentified_mri_path") == image_key
        and existing.get("deidentified") is True
        and existing.get("deidentification_status") == "verified"
        and isinstance(existing.get("deidentification_reviewed_at"), datetime)
    )
    research_record = {
        "_id": case_id,
        "research_case_id": case_id,
        "staged_image_storage_key": image_key,
        "deidentified_mri_path": image_key if deidentification_verified else None,
        "deidentified_report": {
            "research_case_id": case_id,
            "generated_at": analysis.get("created_at"),
            "predicted_category": predicted_category,
            "confidence_score": float(confidence) if confidence is not None else None,
            "disclaimer": "AI research output only; not a diagnosis or a measure of clinical certainty.",
        },
        "predicted_category": predicted_category,
        "confidence_score": float(confidence) if confidence is not None else None,
        "permitted_scan_metadata": (
            {
                key: image_details.get(key)
                for key in ("width", "height")
                if isinstance(image_details.get(key), int)
                and not isinstance(image_details.get(key), bool)
            }
            if "scan_dimensions" in permitted_categories
            else {}
        ),
        "permitted_data_categories": permitted_categories,
        "consent_status": "active",
        "consent_version": consent.get("consent_version", CONSENT_VERSION),
        "deidentified": deidentification_verified,
        "deidentification_status": "verified" if deidentification_verified else "pending_review",
        "deidentification_reviewed_at": existing.get("deidentification_reviewed_at") if deidentification_verified else None,
        "research_eligible": deidentification_verified,
        "status": "approved" if deidentification_verified else "pending_review",
        "created_at": existing.get("created_at", now) if existing else now,
        "last_updated_at": now,
    }
    db.research_case_mappings.update_one(
        {"research_case_id": case_id},
        {"$set": {
            "research_case_id": case_id,
            "patient_id": owner_id,
            "analysis_id": analysis_id,
            "staged_image_storage_key": image_key,
            "updated_at": now,
        }},
        upsert=True,
    )
    db.research_dataset.replace_one(
        {"research_case_id": case_id},
        research_record,
        upsert=True,
    )
    db.research_consents.update_one(
        {"_id": analysis_id, "patient_id": owner_id},
        {"$set": {
            "research_case_id": case_id,
            "research_sync_status": research_record["status"],
            "updated_at": now,
        }},
    )
    current_consent = db.research_consents.find_one({
        "_id": analysis_id,
        "patient_id": owner_id,
    })
    if (
        not current_consent
        or current_consent.get("consent") is not True
        or current_consent.get("status") != "active"
        or current_consent.get("consent_withdrawn") is True
        or current_consent.get("research_case_id") != case_id
    ):
        revoke_research_case(
            request,
            db,
            {"research_case_id": case_id},
            upload.get("storage_key"),
        )
        return {"research_case_id": case_id, "status": "withdrawn"}
    return {"research_case_id": case_id, "status": research_record["status"]}


def revoke_research_case(
    request: Request,
    db,
    consent: Optional[dict],
    original_image_key: Optional[str] = None,
) -> None:
    if not consent:
        return
    case_ids = set()
    case_id = consent.get("research_case_id")
    if isinstance(case_id, str):
        case_ids.add(case_id)
    analysis_id = consent.get("analysis_id") or consent.get("_id")
    owner_id = consent.get("patient_id")
    mappings = []
    if isinstance(analysis_id, str) and owner_id is not None:
        mappings = list(db.research_case_mappings.find({
            "analysis_id": analysis_id,
            "patient_id": owner_id,
        }))
        case_ids.update(
            mapping["research_case_id"]
            for mapping in mappings
            if isinstance(mapping.get("research_case_id"), str)
        )
    image_keys = {consent.get("research_image_storage_key")}
    for research_case_id in case_ids:
        research_record = db.research_dataset.find_one({"research_case_id": research_case_id})
        if research_record:
            image_keys.update({
                research_record.get("deidentified_mri_path"),
                research_record.get("staged_image_storage_key"),
            })
        mapping = db.research_case_mappings.find_one({"research_case_id": research_case_id})
        if mapping:
            image_keys.add(mapping.get("staged_image_storage_key"))
        db.research_dataset.delete_one({"research_case_id": research_case_id})
        db.research_case_mappings.delete_one({"research_case_id": research_case_id})
    for image_key in image_keys:
        if (
            isinstance(image_key, str)
            and image_key != original_image_key
            and re.fullmatch(r"[a-f0-9]{32}\.(?:png|jpg|webp)", image_key)
        ):
            try:
                private_file_path(request, image_key).unlink(missing_ok=True)
            except OSError:
                logger.exception("Unable to remove a revoked research image copy for case %s", case_id)


def public_analysis(analysis: dict, upload: dict, report: Optional[dict] = None):
    return {
        "analysis_id": analysis["analysis_id"],
        "upload_id": analysis["upload_id"],
        "predicted_class": analysis["predicted_class"],
        "confidence": analysis["confidence"],
        "disclaimer": analysis["disclaimer"],
        "status": analysis["status"],
        "created_at": analysis["created_at"],
        "file_name": upload["file_name"],
        "image_details": upload["image_details"],
        "image_url": f"/patient/analyses/{analysis['analysis_id']}/image",
        "report_id": report["report_id"] if report else None,
    }


def run_prediction(request: Request, contents: bytes, filename: str, media_type: str):
    try:
        response = requests.post(
            request.app.state.prediction_api_url,
            files={"file": (filename, contents, media_type)},
            timeout=(10, 120),
        )
        response.raise_for_status()
        prediction = response.json()
    except (requests.RequestException, ValueError):
        logger.exception("Prediction service request failed")
        raise HTTPException(status_code=503, detail="The prediction service is unavailable.")

    if not isinstance(prediction, dict):
        raise HTTPException(status_code=502, detail="The prediction service returned an invalid response.")

    predicted_class = str(prediction.get("predicted_class", "")).lower().replace("_", "").replace(" ", "")
    try:
        confidence = float(prediction["confidence"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=502, detail="The prediction service returned an invalid response.")
    if predicted_class not in ALLOWED_CLASSES or not 0 <= confidence <= 100:
        raise HTTPException(status_code=502, detail="The prediction service returned an invalid category or confidence score.")
    return {
        "predicted_class": predicted_class,
        "confidence": confidence,
        "disclaimer": str(prediction.get("disclaimer") or "Research prototype output, not a medical diagnosis."),
    }


@router.post("/patient/analyses", status_code=201)
async def create_analysis(
    request: Request,
    file: UploadFile = File(...),
    research_consent: bool = Form(False),
    user=Depends(require_patient),
):
    db = get_collections(request)
    contents, extension, width, height, safe_name = await validate_and_sanitize_image(file)
    analysis_id = uuid.uuid4().hex
    storage_key = f"{analysis_id}.{extension}"
    now = utc_now()
    image_details = {
        "width": width,
        "height": height,
        "quality_assessment": "not_available",
        "anatomical_orientation": "not_available",
    }
    upload_record = {
        "_id": analysis_id,
        "upload_id": analysis_id,
        "analysis_id": analysis_id,
        "patient_id": patient_id(user),
        "file_name": safe_name,
        "media_type": file.content_type,
        "file_size": len(contents),
        "storage_key": storage_key,
        "image_details": image_details,
        "status": "processing",
        "created_at": now,
    }
    consent_record = {
        "_id": analysis_id,
        "analysis_id": analysis_id,
        "patient_id": patient_id(user),
        "consent": bool(research_consent),
        "consent_given": bool(research_consent),
        "consent_date": now if research_consent else None,
        "consent_withdrawn": False,
        "withdrawal_date": None,
        "permitted_data_categories": RESEARCH_DATA_CATEGORIES.copy() if research_consent else [],
        "status": "active" if research_consent else "not_consented",
        "consent_timestamp": now,
        "consent_version": CONSENT_VERSION,
        "deidentified": False,
        "research_eligible": False,
        "research_sync_status": "waiting_for_analysis" if research_consent else "not_consented",
        "created_at": now,
        "updated_at": now,
    }

    write_private_file(request, storage_key, contents)
    try:
        db.mri_uploads.insert_one(upload_record)
        db.research_consents.insert_one(consent_record)
        analysis = {
            "_id": analysis_id,
            "analysis_id": analysis_id,
            "upload_id": analysis_id,
            "patient_id": patient_id(user),
            "predicted_class": None,
            "confidence": None,
            "disclaimer": "No prediction is available yet.",
            "status": "processing",
            "created_at": now,
            "model": "MobileNetV2",
        }
        db.analysis_results.insert_one(analysis)
        audit_event(
            db,
            patient_id(user),
            "analysis.uploaded",
            analysis_id,
            {"research_consent": bool(research_consent), "consent_version": CONSENT_VERSION},
        )
        audit_event(
            db,
            patient_id(user),
            "research_consent.granted" if research_consent else "research_consent.not_consented",
            analysis_id,
            {"consent_version": CONSENT_VERSION},
        )
    except Exception:
        private_file_path(request, storage_key).unlink(missing_ok=True)
        raise

    try:
        prediction = await run_in_threadpool(run_prediction, request, contents, safe_name, file.content_type)
    except HTTPException as prediction_error:
        db.mri_uploads.update_one({"_id": analysis_id, "patient_id": patient_id(user)}, {"$set": {"status": "failed"}})
        db.analysis_results.update_one({"_id": analysis_id}, {"$set": {"status": "failed"}})
        audit_event(db, patient_id(user), "analysis.prediction_failed", analysis_id)
        raise HTTPException(
            status_code=prediction_error.status_code,
            detail={"message": f"Image saved securely, but analysis failed: {prediction_error.detail}. You can retry from analysis history.", "analysis_id": analysis_id},
        )

    analysis.update({
        **prediction,
        "status": "completed",
    })
    db.analysis_results.update_one(
        {"_id": analysis_id, "patient_id": patient_id(user)},
        {"$set": {key: value for key, value in analysis.items() if key != "_id"}},
    )
    audit_event(db, patient_id(user), "analysis.completed", analysis_id, {"predicted_class": analysis["predicted_class"]})
    upload_record["status"] = "completed"
    upload_record["image_details"] = image_details

    report = None
    try:
        report = await run_in_threadpool(report_for_analysis, request, db, analysis, upload_record)
    except Exception:
        logger.exception("PDF generation failed for analysis %s", analysis_id)
        db.audit_logs.insert_one({
            "patient_id": patient_id(user),
            "actor_id": patient_id(user),
            "event": "report.generation_failed",
            "resource_id": analysis_id,
            "details": {},
            "created_at": utc_now(),
        })
    finally:
        db.mri_uploads.update_one(
            {"_id": analysis_id, "patient_id": patient_id(user)},
            {"$set": {"status": "completed"}},
        )
    research_sync = None
    if research_consent:
        research_sync = await run_in_threadpool(
            stage_research_case,
            request,
            db,
            analysis,
            upload_record,
        )
    db.research_consents.update_one({"_id": analysis_id}, {"$set": {"analysis_id": analysis_id, "updated_at": utc_now()}})
    return {
        **public_analysis(analysis, upload_record, report),
        "report_status": "available" if report else "generation_failed",
        "research_sync_status": research_sync["status"] if research_sync else "not_consented",
    }


@router.get("/patient/dashboard")
def patient_dashboard(
    request: Request,
    upload_status: Optional[str] = Query(default=None, pattern="^(processing|completed|failed)$"),
    user=Depends(require_patient),
):
    db = get_collections(request)
    scope = {"patient_id": patient_id(user)}
    upload_query = dict(scope)
    if upload_status:
        upload_query["status"] = upload_status
    uploads = list(db.mri_uploads.find(upload_query).sort("created_at", -1).limit(5))
    recent_uploads = []
    for upload in uploads:
        analysis_id = upload.get("analysis_id", upload["_id"])
        analysis = db.analysis_results.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
        report = db.medical_reports.find_one({"analysis_id": analysis_id, "patient_id": patient_id(user)})
        recent_uploads.append({
            "analysis_id": analysis_id,
            "file_name": upload.get("file_name", "MRI image"),
            "created_at": upload.get("created_at"),
            "status": upload.get("status", "processing"),
            "file_size": upload.get("file_size", 0),
            "image_details": upload.get("image_details"),
            "image_url": f"/patient/analyses/{analysis_id}/image",
            "predicted_class": analysis.get("predicted_class") if analysis else None,
            "confidence": analysis.get("confidence") if analysis else None,
            "report_id": report.get("report_id") if report else None,
        })

    completed = list(
        db.analysis_results.find({**scope, "status": "completed"}).sort("created_at", -1).limit(5)
    )
    recent_analyses = []
    for analysis in completed:
        upload = db.mri_uploads.find_one({
            "_id": analysis.get("upload_id", analysis["_id"]),
            "patient_id": patient_id(user),
        })
        if upload:
            report = db.medical_reports.find_one({
                "analysis_id": analysis["analysis_id"],
                "patient_id": patient_id(user),
            })
            recent_analyses.append(public_analysis(analysis, upload, report))

    recent_reports = [{
        "report_id": report["report_id"],
        "analysis_id": report["analysis_id"],
        "name": report["name"],
        "created_at": report["created_at"],
    } for report in db.medical_reports.find(scope).sort("created_at", -1).limit(3)]

    upload_groups = list(db.mri_uploads.aggregate([
        {"$match": scope},
        {"$group": {
            "_id": "$status",
            "count": {"$sum": 1},
            "total_bytes": {"$sum": {"$ifNull": ["$file_size", 0]}},
        }},
    ]))
    upload_status_counts = {"processing": 0, "completed": 0, "failed": 0}
    total_bytes = 0
    for group in upload_groups:
        status = group.get("_id")
        if status in upload_status_counts:
            upload_status_counts[status] = group["count"]
        total_bytes += group["total_bytes"]

    consent_records = list(db.research_consents.find(scope))
    total_consents = len(consent_records)
    withdrawn = sum(1 for consent in consent_records if consent.get("status") == "withdrawn")
    active_consents = [
        consent for consent in consent_records
        if consent.get("consent") is True and consent.get("status") == "active"
    ]
    approved = 0
    waiting_for_deidentification = 0
    for consent in active_consents:
        research_record = (
            db.research_dataset.find_one({"research_case_id": consent.get("research_case_id")})
            if consent.get("research_case_id")
            else None
        )
        if research_record:
            is_approved = (
                research_record.get("status") == "approved"
                and research_record.get("deidentified") is True
                and research_record.get("deidentification_status") == "verified"
                and isinstance(research_record.get("deidentification_reviewed_at"), datetime)
                and bool(research_record.get("deidentified_mri_path"))
                and research_record.get("research_eligible") is True
            )
        else:
            is_approved = (
                consent.get("deidentified") is True
                and consent.get("research_eligible") is True
                and consent.get("deidentification_status") == "verified"
                and isinstance(consent.get("deidentification_reviewed_at"), datetime)
                and bool(consent.get("research_image_storage_key"))
            )
        if is_approved:
            approved += 1
        else:
            waiting_for_deidentification += 1
    latest = recent_analyses[0] if recent_analyses else None
    return {
        "name": user.get("name", "Patient"),
        "total_uploads": db.mri_uploads.count_documents(scope),
        "completed_analyses": db.analysis_results.count_documents({**scope, "status": "completed"}),
        "saved_reports": db.medical_reports.count_documents(scope),
        "recent_uploads": recent_uploads,
        "recent_analyses": recent_analyses,
        "latest_analysis": latest,
        "recent_reports": recent_reports,
        "consent_summary": {
            "approved": approved,
            "not_approved": max(total_consents - approved - withdrawn, 0),
            "withdrawn": withdrawn,
            "waiting_for_deidentification": waiting_for_deidentification,
            "consented": len(active_consents),
            "not_consented": db.research_consents.count_documents({**scope, "consent": False}),
        },
        "storage_summary": {
            "total_files": db.mri_uploads.count_documents(scope),
            "total_bytes": total_bytes,
            **upload_status_counts,
        },
    }


@router.get("/patient/analyses")
def patient_analyses(
    request: Request,
    q: Optional[str] = Query(default=None, max_length=64),
    category: Optional[str] = Query(default=None),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
    order: str = Query(default="newest", pattern="^(newest|oldest)$"),
    limit: int = Query(default=50, ge=1, le=100),
    user=Depends(require_patient),
):
    db = get_collections(request)
    query = {"patient_id": patient_id(user)}
    if q:
        query["analysis_id"] = {"$regex": re.escape(q.strip()), "$options": "i"}
    if category:
        normalized = category.lower().replace(" ", "").replace("_", "")
        if normalized not in ALLOWED_CLASSES:
            raise HTTPException(status_code=422, detail="Unsupported prediction category.")
        query["predicted_class"] = normalized
    created_filter = {}
    try:
        if date_from:
            created_filter["$gte"] = datetime.combine(date.fromisoformat(date_from), time.min, tzinfo=timezone.utc)
        if date_to:
            created_filter["$lt"] = datetime.combine(date.fromisoformat(date_to) + timedelta(days=1), time.min, tzinfo=timezone.utc)
    except ValueError:
        raise HTTPException(status_code=422, detail="Dates must use ISO format (YYYY-MM-DD).")
    if created_filter:
        query["created_at"] = created_filter
    sort_direction = -1 if order == "newest" else 1
    results = []
    for analysis in db.analysis_results.find(query).sort("created_at", sort_direction).limit(limit):
        upload = db.mri_uploads.find_one({"_id": analysis["upload_id"], "patient_id": patient_id(user)})
        report = db.medical_reports.find_one({"analysis_id": analysis["analysis_id"], "patient_id": patient_id(user)})
        if upload:
            results.append(public_analysis(analysis, upload, report))
    return {"items": results, "count": len(results)}


@router.get("/patient/analyses/{analysis_id}")
def patient_analysis_detail(request: Request, analysis_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    analysis = db.analysis_results.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
    upload = db.mri_uploads.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
    if not analysis or not upload:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    report = db.medical_reports.find_one({"analysis_id": analysis_id, "patient_id": patient_id(user)})
    consent = db.research_consents.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
    research_record = (
        db.research_dataset.find_one({"research_case_id": consent.get("research_case_id")})
        if consent and consent.get("research_case_id")
        else None
    )
    return {
        **public_analysis(analysis, upload, report),
        "consent": {
            "consent": bool(consent and consent.get("consent")),
            "status": consent.get("status", "not_consented") if consent else "not_consented",
            "consent_timestamp": consent.get("consent_timestamp") if consent else None,
            "consent_version": consent.get("consent_version") if consent else CONSENT_VERSION,
            "research_sync_status": research_record.get("status") if research_record else consent.get("research_sync_status", "not_consented") if consent else "not_consented",
        },
    }


@router.delete("/patient/analyses/{analysis_id}", status_code=204)
def delete_patient_analysis(request: Request, analysis_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    owner_id = patient_id(user)
    scope = {"_id": analysis_id, "patient_id": owner_id}
    upload = db.mri_uploads.find_one(scope)
    if not upload:
        raise HTTPException(status_code=404, detail="MRI record not found.")

    if not claim_analysis_operation(
        db,
        scope,
        "deleting",
        statuses=["completed", "failed"],
    ):
        if not db.mri_uploads.find_one(scope):
            raise HTTPException(status_code=404, detail="MRI record not found.")
        raise HTTPException(
            status_code=409,
            detail="This MRI record is still being processed. Try again when it is complete.",
        )

    try:
        report_scope = {"analysis_id": analysis_id, "patient_id": owner_id}
        reports = list(db.medical_reports.find(report_scope))
        analysis_scope = {
            "patient_id": owner_id,
            "$or": [
                {"_id": analysis_id},
                {"analysis_id": analysis_id},
                {"upload_id": analysis_id},
            ],
        }
        consent_scope = {
            "patient_id": owner_id,
            "$or": [
                {"_id": analysis_id},
                {"analysis_id": analysis_id},
            ],
        }
        consent = db.research_consents.find_one(consent_scope)
        revoke_research_case(request, db, consent, upload.get("storage_key"))
        storage_keys = [
            upload.get("storage_key"),
            *(report.get("storage_key") for report in reports),
        ]
        for storage_key in storage_keys:
            if storage_key:
                private_file_path(request, storage_key).unlink(missing_ok=True)

        db.medical_reports.delete_many(report_scope)
        db.analysis_results.delete_many(analysis_scope)
        db.research_consents.delete_many(consent_scope)
        audit_event(
            db,
            owner_id,
            "analysis.deleted",
            analysis_id,
            {"research_consent": bool(consent and consent.get("consent"))},
        )

        result = db.mri_uploads.delete_one({**scope, "operation": "deleting"})
        if result.deleted_count != 1:
            raise RuntimeError("The MRI record changed during deletion.")
    except Exception as error:
        logger.exception("MRI record deletion failed for analysis %s", analysis_id)
        release_analysis_operation(db, scope, "deleting")
        raise HTTPException(
            status_code=500,
            detail="Unable to delete this MRI record completely. Please try again.",
        ) from error


@router.post("/patient/analyses/{analysis_id}/retry")
async def retry_failed_analysis(request: Request, analysis_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    scope = {"_id": analysis_id, "patient_id": patient_id(user)}
    analysis = db.analysis_results.find_one(scope)
    upload = db.mri_uploads.find_one(scope)
    if not analysis or not upload:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    if analysis.get("status") != "failed":
        raise HTTPException(status_code=409, detail="Only failed analyses can be retried.")

    if not claim_analysis_operation(db, scope, "retry", statuses=["failed"]):
        raise HTTPException(status_code=409, detail="This MRI record is already being updated.")

    try:
        image_path = private_file(request, upload["storage_key"])
        image_contents = await run_in_threadpool(image_path.read_bytes)
        prediction = await run_in_threadpool(
            run_prediction,
            request,
            image_contents,
            upload["file_name"],
            upload["media_type"],
        )
    except HTTPException as prediction_error:
        try:
            audit_event(db, patient_id(user), "analysis.retry_failed", analysis_id)
        finally:
            release_analysis_operation(db, scope, "retry", status="failed")
        raise HTTPException(
            status_code=prediction_error.status_code,
            detail=f"Retry failed: {prediction_error.detail}",
        )
    except Exception:
        logger.exception("Analysis retry failed for %s", analysis_id)
        release_analysis_operation(db, scope, "retry", status="failed")
        raise

    now = utc_now()
    analysis.update({**prediction, "status": "completed", "created_at": now})
    analysis_saved = False
    try:
        result = db.analysis_results.update_one(
            scope,
            {"$set": {key: value for key, value in analysis.items() if key != "_id"}},
        )
        if result.matched_count != 1:
            raise RuntimeError("The analysis record changed during retry.")
        analysis_saved = True
        audit_event(db, patient_id(user), "analysis.retry_succeeded", analysis_id)
        report = db.medical_reports.find_one({"analysis_id": analysis_id, "patient_id": patient_id(user)})
        if not report:
            report = await run_in_threadpool(report_for_analysis, request, db, analysis, upload)
        upload["status"] = "completed"
        await run_in_threadpool(stage_research_case, request, db, analysis, upload)
        return public_analysis(analysis, upload, report)
    finally:
        release_analysis_operation(
            db,
            scope,
            "retry",
            status="completed" if analysis_saved else "failed",
        )


@router.post("/patient/analyses/{analysis_id}/report", status_code=201)
async def create_analysis_report(request: Request, analysis_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    scope = {"_id": analysis_id, "patient_id": patient_id(user)}
    analysis = db.analysis_results.find_one({**scope, "status": "completed"})
    upload = db.mri_uploads.find_one(scope)
    if not analysis or not upload:
        raise HTTPException(status_code=404, detail="Completed analysis not found.")
    if not claim_analysis_operation(db, scope, "report", statuses=["completed"]):
        raise HTTPException(status_code=409, detail="This MRI record is being updated. Try again shortly.")
    try:
        existing = db.medical_reports.find_one({"analysis_id": analysis_id, "patient_id": patient_id(user)})
        if existing:
            return {"report_id": existing["report_id"], "name": existing["name"], "created_at": existing["created_at"]}
        report = await run_in_threadpool(report_for_analysis, request, db, analysis, upload)
        return {"report_id": report["report_id"], "name": report["name"], "created_at": report["created_at"]}
    finally:
        release_analysis_operation(db, scope, "report")


@router.get("/patient/analyses/{analysis_id}/image")
def patient_analysis_image(request: Request, analysis_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    upload = db.mri_uploads.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
    if not upload:
        raise HTTPException(status_code=404, detail="Image not found.")
    path = private_file(request, upload["storage_key"])
    return FileResponse(path, media_type=upload["media_type"], filename=upload["file_name"], content_disposition_type="inline")


@router.get("/patient/reports")
def patient_reports(request: Request, user=Depends(require_patient)):
    db = get_collections(request)
    reports = list(db.medical_reports.find({"patient_id": patient_id(user)}).sort("created_at", -1).limit(100))
    return {"items": [{
        "report_id": report["report_id"],
        "analysis_id": report["analysis_id"],
        "name": report["name"],
        "created_at": report["created_at"],
        "download_url": f"/patient/reports/{report['report_id']}/download",
    } for report in reports]}


@router.get("/patient/reports/{report_id}/download")
def download_patient_report(request: Request, report_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    report = db.medical_reports.find_one({"_id": report_id, "patient_id": patient_id(user)})
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")
    audit_event(db, patient_id(user), "report.downloaded", report["analysis_id"], {"report_id": report_id})
    return FileResponse(
        private_file(request, report["storage_key"]),
        media_type="application/pdf",
        filename=report["name"],
    )


@router.delete("/patient/reports/{report_id}", status_code=204)
def delete_patient_report(request: Request, report_id: str, user=Depends(require_patient)):
    db = get_collections(request)
    report = db.medical_reports.find_one({"_id": report_id, "patient_id": patient_id(user)})
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")
    private_file(request, report["storage_key"]).unlink(missing_ok=True)
    db.medical_reports.delete_one({"_id": report_id, "patient_id": patient_id(user)})
    audit_event(db, patient_id(user), "report.deleted", report["analysis_id"], {"report_id": report_id})


@router.get("/patient/consents")
def patient_consents(request: Request, user=Depends(require_patient)):
    db = get_collections(request)
    items = list(db.research_consents.find({"patient_id": patient_id(user)}).sort("created_at", -1).limit(200))
    results = []
    for item in items:
        analysis_id = item["analysis_id"]
        analysis = db.analysis_results.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
        research_record = (
            db.research_dataset.find_one({"research_case_id": item.get("research_case_id")})
            if item.get("research_case_id")
            else None
        )
        history = list(db.audit_logs.find(
            {
                "patient_id": patient_id(user),
                "resource_id": analysis_id,
                "event": {"$in": ["research_consent.granted", "research_consent.withdrawn", "research_consent.not_consented"]},
            },
            {"event": 1, "created_at": 1, "_id": 0},
        ).sort("created_at", -1).limit(50))
        results.append({
            "analysis_id": analysis_id,
            "predicted_class": analysis.get("predicted_class") if analysis else None,
            "consent": bool(item.get("consent")),
            "status": item.get("status", "not_consented"),
            "consent_timestamp": item.get("consent_timestamp"),
            "consent_version": item.get("consent_version", CONSENT_VERSION),
            "consent_given": item.get("consent_given", item.get("consent") is True),
            "consent_date": item.get("consent_date"),
            "consent_withdrawn": bool(item.get("consent_withdrawn")),
            "withdrawal_date": item.get("withdrawal_date"),
            "permitted_data_categories": item.get("permitted_data_categories", []),
            "research_case_id": item.get("research_case_id"),
            "research_sync_status": research_record.get("status") if research_record else item.get("research_sync_status", "not_consented"),
            "updated_at": item.get("updated_at"),
            "history": history,
        })
    return {"items": results}


@router.put("/patient/analyses/{analysis_id}/consent")
def update_analysis_consent(request: Request, analysis_id: str, data: ConsentUpdate, user=Depends(require_patient)):
    db = get_collections(request)
    scope = {"_id": analysis_id, "patient_id": patient_id(user)}
    upload = db.mri_uploads.find_one(scope)
    if not upload:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    if not claim_analysis_operation(db, scope, "consent"):
        raise HTTPException(status_code=409, detail="This MRI record is being updated. Try again shortly.")

    now = utc_now()
    try:
        previous = db.research_consents.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
        if not previous:
            previous = {
                "_id": analysis_id,
                "analysis_id": analysis_id,
                "patient_id": patient_id(user),
                "created_at": now,
                "deidentified": False,
                "research_eligible": False,
            }
        was_consented = (
            previous.get("consent_given") is True
            or previous.get("consent") is True
            or previous.get("status") in {"active", "withdrawn"}
        )
        status = "active" if data.consent else "withdrawn" if was_consented else "not_consented"
        consent_date = now if data.consent else previous.get("consent_date")
        consent_withdrawn = False if data.consent else was_consented
        withdrawal_date = (
            None if data.consent
            else now if was_consented and not previous.get("consent_withdrawn")
            else previous.get("withdrawal_date")
        )
        permitted_categories = (
            RESEARCH_DATA_CATEGORIES.copy()
            if data.consent
            else previous.get("permitted_data_categories", []) if was_consented else []
        )
        db.research_consents.replace_one(
            {"_id": analysis_id, "patient_id": patient_id(user)},
            {
                **previous,
                "consent": data.consent,
                "consent_given": previous.get("consent_given", was_consented) or data.consent,
                "consent_date": consent_date,
                "consent_withdrawn": consent_withdrawn,
                "withdrawal_date": withdrawal_date,
                "permitted_data_categories": permitted_categories,
                "status": status,
                "consent_timestamp": now,
                "consent_version": CONSENT_VERSION,
                "updated_at": now,
                "research_eligible": False,
                "research_sync_status": "waiting_for_analysis" if data.consent else "withdrawn" if was_consented else "not_consented",
            },
            upsert=True,
        )
        event = "research_consent.granted" if data.consent else "research_consent.withdrawn" if was_consented else "research_consent.not_consented"
        audit_event(db, patient_id(user), event, analysis_id, {"consent_version": CONSENT_VERSION})
        if data.consent:
            analysis = db.analysis_results.find_one({"_id": analysis_id, "patient_id": patient_id(user)})
            research_sync = stage_research_case(request, db, analysis, upload) if analysis else None
        else:
            revoke_research_case(request, db, previous, upload.get("storage_key"))
            research_sync = None
        return {
            "analysis_id": analysis_id,
            "consent": data.consent,
            "status": status,
            "consent_timestamp": now,
            "consent_version": CONSENT_VERSION,
            "research_case_id": research_sync["research_case_id"] if research_sync else previous.get("research_case_id"),
            "research_sync_status": research_sync["status"] if research_sync else "waiting_for_analysis" if data.consent else "withdrawn" if was_consented else "not_consented",
        }
    finally:
        release_analysis_operation(db, scope, "consent")


@router.get("/patient/profile")
def patient_profile(request: Request, user=Depends(require_patient)):
    db = get_collections(request)
    profile = db.patient_profiles.find_one({"user_id": patient_id(user)}) or {}
    return {
        "name": profile.get("name", user.get("name", "")),
        "email": user.get("email", ""),
        "phone": profile.get("phone", ""),
        "created_at": profile.get("created_at", user.get("created_at")),
        "avatar_url": "/patient/profile/avatar" if profile.get("avatar_storage_key") else None,
    }


@router.put("/patient/profile")
def update_patient_profile(request: Request, data: ProfileUpdate, user=Depends(require_patient)):
    db = get_collections(request)
    updates = {key: value.strip() if value is not None else "" for key, value in data.model_dump(exclude_unset=True).items()}
    if "name" in updates:
        db.users.update_one({"_id": patient_id(user)}, {"$set": {"name": updates["name"]}})
    db.patient_profiles.update_one(
        {"user_id": patient_id(user)},
        {"$set": updates, "$setOnInsert": {"user_id": patient_id(user), "email": user.get("email"), "created_at": user.get("created_at", utc_now())}},
        upsert=True,
    )
    audit_event(db, patient_id(user), "profile.updated", details={"fields": sorted(updates)})
    return patient_profile(request, user)


@router.put("/patient/profile/avatar")
async def update_patient_avatar(request: Request, file: UploadFile = File(...), user=Depends(require_patient)):
    db = get_collections(request)
    contents, extension = await validate_and_sanitize_avatar(file)
    profile = db.patient_profiles.find_one({"user_id": patient_id(user)}) or {}
    old_key = profile.get("avatar_storage_key")
    avatar_id = uuid.uuid4().hex
    storage_key = f"{avatar_id}.{extension}"
    try:
        write_private_file(request, storage_key, contents)
        db.patient_profiles.update_one(
            {"user_id": patient_id(user)},
            {"$set": {"avatar_storage_key": storage_key}, "$setOnInsert": {"user_id": patient_id(user), "created_at": utc_now()}},
            upsert=True,
        )
    except Exception:
        logger.exception("Could not save uploaded profile avatar for user %s", patient_id(user))
        for path in (
            request.app.state.storage_dir / storage_key,
            request.app.state.storage_dir / f"{storage_key}.tmp",
        ):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                logger.exception("Could not remove incomplete profile avatar file for user %s", patient_id(user))
        raise HTTPException(status_code=500, detail="Could not save the profile image.") from None
    if old_key:
        try:
            private_file(request, old_key).unlink(missing_ok=True)
        except HTTPException:
            logger.warning("Stored profile avatar key was invalid for user %s", patient_id(user))
        except OSError:
            logger.exception("Could not remove previous profile avatar for user %s", patient_id(user))
    audit_event(db, patient_id(user), "profile.avatar_updated")
    return {"avatar_url": "/patient/profile/avatar"}


@router.get("/patient/profile/avatar")
def patient_avatar(request: Request, user=Depends(require_patient)):
    db = get_collections(request)
    profile = db.patient_profiles.find_one({"user_id": patient_id(user)})
    if not profile or not profile.get("avatar_storage_key"):
        raise HTTPException(status_code=404, detail="Profile image not found.")
    path = private_file(request, profile["avatar_storage_key"])
    media_type = {".png": "image/png", ".webp": "image/webp"}.get(path.suffix, "image/jpeg")
    return FileResponse(
        path,
        media_type=media_type,
        content_disposition_type="inline",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/patient/settings")
def patient_settings(request: Request, user=Depends(require_patient)):
    profile = get_collections(request).patient_profiles.find_one({"user_id": patient_id(user)}) or {}
    return {
        "notifications": profile.get("notification_preferences", {"analysis_updates": True, "research_updates": False}),
        "account_deletion_requested": bool(user.get("deletion_requested_at")),
    }


@router.put("/patient/settings")
def update_patient_settings(request: Request, data: SettingsUpdate, user=Depends(require_patient)):
    db = get_collections(request)
    if data.notifications is not None:
        db.patient_profiles.update_one(
            {"user_id": patient_id(user)},
            {"$set": {"notification_preferences": data.notifications}, "$setOnInsert": {"user_id": patient_id(user), "created_at": utc_now()}},
            upsert=True,
        )
    audit_event(db, patient_id(user), "settings.updated", details={"notifications_updated": data.notifications is not None})
    return patient_settings(request, user)


@router.post("/patient/account/password")
def update_patient_password(request: Request, data: PasswordUpdate, user=Depends(require_patient)):
    db = get_collections(request)
    password_hash = request.app.state.password_hash
    if not password_hash.verify(data.current_password, user["password"]):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if data.current_password == data.new_password:
        raise HTTPException(status_code=422, detail="Choose a new password different from your current password.")
    db.users.update_one(
        {"_id": patient_id(user)},
        {"$set": {"password": password_hash.hash(data.new_password)}, "$inc": {"auth_version": 1}},
    )
    audit_event(db, patient_id(user), "account.password_changed")
    return {"message": "Password changed. Sign in again on your other devices."}


@router.post("/patient/account/delete-request", status_code=202)
def request_account_deletion(request: Request, user=Depends(require_patient)):
    db = get_collections(request)
    now = utc_now()
    db.users.update_one({"_id": patient_id(user)}, {"$set": {"deletion_requested_at": now}})
    audit_event(db, patient_id(user), "account.deletion_requested")
    return {"status": "requested", "requested_at": now, "message": "Your request was recorded. Your medical records were not deleted."}


@router.get("/patient/export")
def export_patient_data(request: Request, user=Depends(require_patient)):
    db = get_collections(request)
    uid = patient_id(user)
    records = {
        "profile": db.patient_profiles.find_one({"user_id": uid}, {"_id": 0, "user_id": 0, "avatar_storage_key": 0}),
        "uploads": list(db.mri_uploads.find({"patient_id": uid}, {"_id": 0, "patient_id": 0, "storage_key": 0})),
        "analyses": list(db.analysis_results.find({"patient_id": uid}, {"_id": 0, "patient_id": 0})),
        "reports": list(db.medical_reports.find({"patient_id": uid}, {"_id": 0, "patient_id": 0, "storage_key": 0})),
        "research_consents": list(db.research_consents.find({"patient_id": uid}, {"_id": 0, "patient_id": 0})),
    }
    for rows in records.values():
        if isinstance(rows, list):
            for row in rows:
                for key, value in list(row.items()):
                    if isinstance(value, ObjectId):
                        row[key] = str(value)
    audit_event(db, uid, "patient_data.exported")
    return JSONResponse(content=jsonable_encoder({
        "user": {"name": user.get("name"), "email": user.get("email"), "created_at": user.get("created_at")},
        "records": records,
        "exported_at": utc_now().isoformat(),
    }), headers={"Content-Disposition": 'attachment; filename="medvision-personal-data.json"'})


@router.post("/patient/logout", status_code=204)
def logout(request: Request, credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme), user=Depends(require_patient)):
    if credentials:
        try:
            payload = jwt.decode(
                credentials.credentials,
                request.app.state.jwt_secret,
                algorithms=[request.app.state.jwt_algorithm],
            )
        except JWTError:
            payload = {}
        token_id = payload.get("jti")
        expires_at = payload.get("exp")
        if token_id and expires_at:
            get_collections(request).revoked_tokens.update_one(
                {"_id": token_id},
                {"$setOnInsert": {"expires_at": datetime.fromtimestamp(expires_at, timezone.utc)}},
                upsert=True,
            )
    audit_event(get_collections(request), patient_id(user), "account.logged_out")
